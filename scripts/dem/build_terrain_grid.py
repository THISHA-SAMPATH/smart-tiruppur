#!/usr/bin/env python3
"""
Acquire, inspect, validate, and convert Copernicus DEM GLO-30 GeoTIFF tiles
into a bounded, provenance-documented TerrainGrid (elevations in meters ASL).

Usage:
  # Build from existing verified raw files in data/dem/raw (default):
  python scripts/dem/build_terrain_grid.py

  # Download missing raw tiles from Copernicus AWS Open Data and build:
  python scripts/dem/build_terrain_grid.py --fetch

  # Check integrity + metadata of raw files & generated TerrainGrid:
  python scripts/dem/build_terrain_grid.py --verify-only
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import math
import os
import struct
import sys
import xml.etree.ElementTree as ET
import zlib
from dataclasses import dataclass
from typing import Any

import numpy as np

COPERNICUS_S3_BASE = "https://copernicus-dem-30m.s3.eu-central-1.amazonaws.com"
DEFAULT_TILES = ("N11_00_E077_00", "N10_00_E077_00")

# Covers the 40km x 40km Three.js terrain canvas (10.9283..11.2887 N, 77.1575..77.5247 E)
# as well as Tiruppur roads, buildings, industrial polygons, and TNPCB monitoring stations.
DEFAULT_BOUNDS = {
    "minLat": 10.92,
    "maxLat": 11.30,
    "minLon": 77.14,
    "maxLon": 77.61,
}

# Sentinel/physical bounds for terrestrial orthometric elevation (m ASL)
MIN_VALID_ELEVATION_METERS = -500.0
MAX_VALID_ELEVATION_METERS = 9000.0
KNOWN_NODATA_SENTINELS = (-32767.0, -32768.0, -9999.0, -99999.0)

TIFF_TYPES: dict[int, tuple[str, int]] = {
    1: ("B", 1),   # BYTE
    2: ("s", 1),   # ASCII
    3: ("H", 2),   # SHORT
    4: ("I", 4),   # LONG
    5: ("II", 8),  # RATIONAL
    11: ("f", 4),  # FLOAT
    12: ("d", 8),  # DOUBLE
}

TAG_NAMES = {
    256: "ImageWidth",
    257: "ImageLength",
    258: "BitsPerSample",
    259: "Compression",
    262: "PhotometricInterpretation",
    273: "StripOffsets",
    277: "SamplesPerPixel",
    278: "RowsPerStrip",
    279: "StripByteCounts",
    284: "PlanarConfiguration",
    317: "Predictor",
    322: "TileWidth",
    323: "TileLength",
    324: "TileOffsets",
    325: "TileByteCounts",
    339: "SampleFormat",
    33550: "ModelPixelScaleTag",
    33922: "ModelTiepointTag",
    34735: "GeoKeyDirectoryTag",
    34736: "GeoDoubleParamsTag",
    34737: "GeoAsciiParamsTag",
    42113: "GDAL_NODATA",
}


@dataclass(frozen=True)
class GeoTiffData:
    width: int
    height: int
    scale_x: float
    scale_y: float
    tie_lon: float
    tie_lat: float
    bits_per_sample: int
    sample_format: int
    compression: int
    predictor: int
    nodata_value: float | None
    geokeys: dict[int, tuple[int, int, int]]
    geo_ascii: str | None
    data: np.ndarray


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _decompress_chunk(raw_chunk: bytes, compression: int) -> bytes:
    if compression == 1:
        return raw_chunk
    if compression == 8:
        return zlib.decompress(raw_chunk)
    raise ValueError(f"Unsupported TIFF compression code: {compression}")


def _decode_block_array(
    raw_bytes: bytes,
    block_w: int,
    block_h: int,
    bits_per_sample: int,
    sample_format: int,
    predictor: int,
    bo: str,
) -> np.ndarray:
    bytes_per_sample = bits_per_sample // 8
    expected_len = block_w * block_h * bytes_per_sample
    if len(raw_bytes) != expected_len:
        raise ValueError(
            f"Decoded TIFF block length mismatch: got {len(raw_bytes)}, expected {expected_len}"
        )

    if predictor == 3 and bits_per_sample == 32 and sample_format == 3:
        # Adobe TIFF Technical Note 3 floating-point horizontal differencing predictor:
        # bytes are stored row-by-row as B byte-planes ordered MSB..LSB and differenced across the row.
        arr = np.frombuffer(raw_bytes, dtype=np.uint8).reshape((block_h, block_w * 4)).copy()
        arr = np.cumsum(arr, axis=1, dtype=np.uint8)
        planes = arr.reshape((block_h, 4, block_w)).transpose(0, 2, 1).copy()
        return planes.view(">f4").reshape((block_h, block_w)).astype(np.float32)

    if bits_per_sample == 8 and sample_format == 1:
        arr = np.frombuffer(raw_bytes, dtype=np.uint8).reshape((block_h, block_w)).copy()
        if predictor == 2:
            arr = np.cumsum(arr, axis=1, dtype=np.uint8)
        return arr

    if bits_per_sample == 16 and sample_format == 2:
        dtype = "<i2" if bo == "<" else ">i2"
        arr = np.frombuffer(raw_bytes, dtype=dtype).reshape((block_h, block_w)).copy()
        if predictor == 2:
            arr = np.cumsum(arr, axis=1, dtype=np.int16)
        return arr

    if bits_per_sample == 32 and sample_format == 3 and predictor == 1:
        dtype = "<f4" if bo == "<" else ">f4"
        return np.frombuffer(raw_bytes, dtype=dtype).reshape((block_h, block_w)).copy().astype(np.float32)

    raise ValueError(
        f"Unsupported TIFF pixel format (bits={bits_per_sample}, format={sample_format}, predictor={predictor})"
    )


def read_geotiff(path: str) -> GeoTiffData:
    with open(path, "rb") as f:
        endian = f.read(2)
        if endian == b"II":
            bo = "<"
        elif endian == b"MM":
            bo = ">"
        else:
            raise ValueError(f"Not a valid TIFF header in {path}")

        magic, ifd_off = struct.unpack(bo + "HI", f.read(6))
        if magic != 42:
            raise ValueError(f"Unsupported TIFF magic number {magic} in {path}")

        f.seek(ifd_off)
        (tag_count,) = struct.unpack(bo + "H", f.read(2))
        tags: dict[int, tuple[int, int, bytes]] = {}
        for _ in range(tag_count):
            tag, typ, cnt, val_or_off = struct.unpack(bo + "HHII", f.read(12))
            if typ not in TIFF_TYPES:
                continue
            _, sz = TIFF_TYPES[typ]
            total = cnt * sz
            pos = f.tell()
            if total <= 4:
                raw = struct.pack(bo + "I", val_or_off)[:total]
            else:
                f.seek(val_or_off)
                raw = f.read(total)
            f.seek(pos)
            tags[tag] = (typ, cnt, raw)

        def unpack_tag(tag: int, default: Any = None) -> Any:
            if tag not in tags:
                return default
            typ, cnt, raw = tags[tag]
            if typ == 2:
                return raw.rstrip(b"\x00").decode("utf-8", errors="replace")
            fmt, _ = TIFF_TYPES[typ]
            vals = struct.unpack(bo + fmt * cnt, raw)
            return vals[0] if cnt == 1 else vals

        width = int(unpack_tag(256))
        height = int(unpack_tag(257))
        bits_per_sample = int(unpack_tag(258))
        compression = int(unpack_tag(259, 1))
        samples_per_pixel = int(unpack_tag(277, 1))
        if samples_per_pixel != 1:
            raise ValueError(f"Expected single-band DEM raster, got SamplesPerPixel={samples_per_pixel}")
        predictor = int(unpack_tag(317, 1))
        sample_format = int(unpack_tag(339, 1))

        pixel_scale = unpack_tag(33550)
        tiepoint = unpack_tag(33922)
        if not pixel_scale or len(pixel_scale) < 2 or not tiepoint or len(tiepoint) < 6:
            raise ValueError(f"Missing GeoTIFF ModelPixelScale or ModelTiepoint tags in {path}")
        if tiepoint[0] != 0.0 or tiepoint[1] != 0.0:
            raise ValueError(f"Unexpected non-origin ModelTiepoint raster anchor {tiepoint[:2]} in {path}")

        scale_x = float(pixel_scale[0])
        scale_y = float(pixel_scale[1])
        tie_lon = float(tiepoint[3])
        tie_lat = float(tiepoint[4])

        geokeys_raw = unpack_tag(34735, ())
        geokeys: dict[int, tuple[int, int, int]] = {}
        if geokeys_raw and len(geokeys_raw) >= 4:
            for i in range(4, len(geokeys_raw), 4):
                geokeys[int(geokeys_raw[i])] = (
                    int(geokeys_raw[i + 1]),
                    int(geokeys_raw[i + 2]),
                    int(geokeys_raw[i + 3]),
                )

        geo_ascii = unpack_tag(34737, None)
        nodata_raw = unpack_tag(42113, None)
        nodata_value: float | None = None
        if nodata_raw is not None:
            nodata_str = str(nodata_raw).strip()
            if nodata_str:
                nodata_value = float(nodata_str)

        out_dtype = np.float32 if sample_format == 3 else (np.int16 if bits_per_sample == 16 else np.uint8)
        img = np.empty((height, width), dtype=out_dtype)

        if 324 in tags and 325 in tags:
            tw = int(unpack_tag(322))
            th = int(unpack_tag(323))
            offs = unpack_tag(324)
            cnts = unpack_tag(325)
            if isinstance(offs, int):
                offs = (offs,)
            if isinstance(cnts, int):
                cnts = (cnts,)
            tiles_x = (width + tw - 1) // tw
            tiles_y = (height + th - 1) // th
            if len(offs) != tiles_x * tiles_y:
                raise ValueError(f"Tile offset count mismatch in {path}")
            for ty in range(tiles_y):
                for tx in range(tiles_x):
                    idx = ty * tiles_x + tx
                    f.seek(int(offs[idx]))
                    decomp = _decompress_chunk(f.read(int(cnts[idx])), compression)
                    block = _decode_block_array(decomp, tw, th, bits_per_sample, sample_format, predictor, bo)
                    y0, x0 = ty * th, tx * tw
                    y1, x1 = min(height, y0 + th), min(width, x0 + tw)
                    img[y0:y1, x0:x1] = block[: y1 - y0, : x1 - x0]
        elif 273 in tags and 279 in tags:
            rows_per_strip = int(unpack_tag(278, height))
            offs = unpack_tag(273)
            cnts = unpack_tag(279)
            if isinstance(offs, int):
                offs = (offs,)
            if isinstance(cnts, int):
                cnts = (cnts,)
            y0 = 0
            for idx, (off, cnt) in enumerate(zip(offs, cnts)):
                strip_h = min(rows_per_strip, height - y0)
                f.seek(int(off))
                decomp = _decompress_chunk(f.read(int(cnt)), compression)
                block = _decode_block_array(decomp, width, strip_h, bits_per_sample, sample_format, predictor, bo)
                img[y0 : y0 + strip_h, :] = block
                y0 += strip_h
        else:
            raise ValueError(f"GeoTIFF {path} uses neither tiles nor strips")

    return GeoTiffData(
        width=width,
        height=height,
        scale_x=scale_x,
        scale_y=scale_y,
        tie_lon=tie_lon,
        tie_lat=tie_lat,
        bits_per_sample=bits_per_sample,
        sample_format=sample_format,
        compression=compression,
        predictor=predictor,
        nodata_value=nodata_value,
        geokeys=geokeys,
        geo_ascii=geo_ascii,
        data=img,
    )


def parse_copernicus_xml(xml_path: str) -> dict[str, Any]:
    if not os.path.exists(xml_path):
        return {}
    tree = ET.parse(xml_path)
    root = tree.getroot()
    gmd = "{http://www.isotc211.org/2005/gmd}"
    gco = "{http://www.isotc211.org/2005/gco}"
    codes = [
        (e.text or "").strip()
        for e in root.findall(f".//{gmd}RS_Identifier/{gmd}code/{gco}CharacterString")
        if (e.text or "").strip()
    ]
    titles = [
        (e.text or "").strip()
        for e in root.findall(f".//{gmd}title/{gco}CharacterString")
        if (e.text or "").strip()
    ]
    use_limits = [
        (e.text or "").strip()
        for e in root.findall(f".//{gmd}useLimitation/{gco}CharacterString")
        if (e.text or "").strip()
    ]
    return {"codes": codes, "titles": titles, "useLimitations": use_limits}


def fetch_copernicus_tiles(raw_dir: str, tiles: tuple[str, ...]) -> None:
    import requests

    os.makedirs(raw_dir, exist_ok=True)
    for tile in tiles:
        prefix = f"{COPERNICUS_S3_BASE}/Copernicus_DSM_COG_10_{tile}_DEM"
        targets = [
            (f"{prefix}/Copernicus_DSM_COG_10_{tile}_DEM.tif", os.path.join(raw_dir, f"Copernicus_DSM_COG_10_{tile}_DEM.tif")),
            (f"{prefix}/AUXFILES/Copernicus_DSM_COG_10_{tile}_EDM.tif", os.path.join(raw_dir, f"Copernicus_DSM_COG_10_{tile}_EDM.tif")),
            (f"{prefix}/AUXFILES/Copernicus_DSM_COG_10_{tile}_FLM.tif", os.path.join(raw_dir, f"Copernicus_DSM_COG_10_{tile}_FLM.tif")),
            (f"{prefix}/Copernicus_DSM_10_{tile}.xml", os.path.join(raw_dir, f"Copernicus_DSM_10_{tile}.xml")),
        ]
        for url, dest in targets:
            with requests.get(url, stream=True, timeout=120) as r:
                r.raise_for_status()
                with open(dest, "wb") as f:
                    for chunk in r.iter_content(chunk_size=1024 * 1024):
                        if chunk:
                            f.write(chunk)


def _find_invalid_mask(
    dem_vals: np.ndarray,
    nodata_value: float | None,
    edm_vals: np.ndarray | None = None,
) -> np.ndarray:
    invalid = ~np.isfinite(dem_vals)
    invalid |= (dem_vals < MIN_VALID_ELEVATION_METERS) | (dem_vals > MAX_VALID_ELEVATION_METERS)
    if nodata_value is not None and math.isfinite(nodata_value):
        invalid |= dem_vals == np.float32(nodata_value)
    for sentinel in KNOWN_NODATA_SENTINELS:
        invalid |= dem_vals == np.float32(sentinel)
    if edm_vals is not None:
        invalid |= edm_vals == 0
    return invalid


def build_mosaic_from_tiles(
    dem_tiffs: list[GeoTiffData],
    edm_tiffs: list[GeoTiffData | None] | None = None,
    flm_tiffs: list[GeoTiffData | None] | None = None,
) -> tuple[np.ndarray, np.ndarray | None, np.ndarray | None, float, float, float, float]:
    """
    Assemble 1 or more RasterPixelIsPoint GeoTIFF tiles sharing identical pixel scale
    into a contiguous North-to-South, West-to-East mosaic without fabricating gaps.
    """
    if not dem_tiffs:
        raise ValueError("At least one GeoTIFF DEM tile is required")

    scale_x = dem_tiffs[0].scale_x
    scale_y = dem_tiffs[0].scale_y
    for t in dem_tiffs:
        if not (math.isclose(t.scale_x, scale_x, rel_tol=1e-9) and math.isclose(t.scale_y, scale_y, rel_tol=1e-9)):
            raise ValueError("Mismatched pixel scale across DEM tiles")
        crs_code = t.geokeys.get(2048, (0, 0, 0))[2]
        if crs_code and crs_code != 4326:
            raise ValueError(f"Expected EPSG:4326 geographic CRS, got GeoKey 2048={crs_code}")

    # Sort North-to-South then West-to-East
    indexed = list(enumerate(dem_tiffs))
    indexed.sort(key=lambda item: (-item[1].tie_lat, item[1].tie_lon))

    sorted_dem = [item[1] for item in indexed]
    sorted_edm = [edm_tiffs[item[0]] for item in indexed] if edm_tiffs else None
    sorted_flm = [flm_tiffs[item[0]] for item in indexed] if flm_tiffs else None

    if len(sorted_dem) == 1:
        t0 = sorted_dem[0]
        edm0 = sorted_edm[0].data if sorted_edm and sorted_edm[0] else None
        flm0 = sorted_flm[0].data if sorted_flm and sorted_flm[0] else None
        return t0.data, edm0, flm0, t0.tie_lat, t0.tie_lon, scale_x, scale_y

    # Verify vertical contiguous stacking along identical tie_lon and width
    tie_lon = sorted_dem[0].tie_lon
    width = sorted_dem[0].width
    for idx in range(1, len(sorted_dem)):
        prev_t = sorted_dem[idx - 1]
        cur_t = sorted_dem[idx]
        if not math.isclose(cur_t.tie_lon, tie_lon, abs_tol=1e-9) or cur_t.width != width:
            raise ValueError("Tiles must share west longitude tiepoint and pixel width")
        expected_lat = prev_t.tie_lat - prev_t.height * scale_y
        if not math.isclose(cur_t.tie_lat, expected_lat, abs_tol=1e-6):
            raise ValueError(
                f"Latitude discontinuity between tiles: expected {expected_lat}, got {cur_t.tie_lat}"
            )

    mosaic_dem = np.vstack([t.data for t in sorted_dem])
    mosaic_edm = (
        np.vstack([t.data for t in sorted_edm])
        if sorted_edm and all(x is not None for x in sorted_edm)
        else None
    )
    mosaic_flm = (
        np.vstack([t.data for t in sorted_flm])
        if sorted_flm and all(x is not None for x in sorted_flm)
        else None
    )
    return mosaic_dem, mosaic_edm, mosaic_flm, sorted_dem[0].tie_lat, tie_lon, scale_x, scale_y


def build_terrain_grid_from_raw(
    raw_dir: str,
    tiles: tuple[str, ...],
    bounds: dict[str, float],
    step_pixels: int,
    strict_nodata: bool = True,
) -> tuple[dict[str, Any], dict[str, Any]]:
    dem_tiffs: list[GeoTiffData] = []
    edm_tiffs: list[GeoTiffData | None] = []
    flm_tiffs: list[GeoTiffData | None] = []
    tile_records: list[dict[str, Any]] = []

    for tile in tiles:
        dem_path = os.path.join(raw_dir, f"Copernicus_DSM_COG_10_{tile}_DEM.tif")
        if not os.path.exists(dem_path):
            raise FileNotFoundError(
                f"Missing raw Copernicus DEM tile {dem_path}. Re-run with --fetch to download."
            )
        dem_gt = read_geotiff(dem_path)
        dem_tiffs.append(dem_gt)

        edm_path = os.path.join(raw_dir, f"Copernicus_DSM_COG_10_{tile}_EDM.tif")
        flm_path = os.path.join(raw_dir, f"Copernicus_DSM_COG_10_{tile}_FLM.tif")
        xml_path = os.path.join(raw_dir, f"Copernicus_DSM_10_{tile}.xml")

        edm_gt = read_geotiff(edm_path) if os.path.exists(edm_path) else None
        flm_gt = read_geotiff(flm_path) if os.path.exists(flm_path) else None
        xml_meta = parse_copernicus_xml(xml_path)
        edm_tiffs.append(edm_gt)
        flm_tiffs.append(flm_gt)

        files_info = {
            "dem": {
                "filename": os.path.basename(dem_path),
                "bytes": os.path.getsize(dem_path),
                "sha256": sha256_file(dem_path),
                "url": f"{COPERNICUS_S3_BASE}/Copernicus_DSM_COG_10_{tile}_DEM/Copernicus_DSM_COG_10_{tile}_DEM.tif",
            }
        }
        if os.path.exists(edm_path):
            files_info["edm"] = {
                "filename": os.path.basename(edm_path),
                "bytes": os.path.getsize(edm_path),
                "sha256": sha256_file(edm_path),
                "url": f"{COPERNICUS_S3_BASE}/Copernicus_DSM_COG_10_{tile}_DEM/AUXFILES/Copernicus_DSM_COG_10_{tile}_EDM.tif",
            }
        if os.path.exists(flm_path):
            files_info["flm"] = {
                "filename": os.path.basename(flm_path),
                "bytes": os.path.getsize(flm_path),
                "sha256": sha256_file(flm_path),
                "url": f"{COPERNICUS_S3_BASE}/Copernicus_DSM_COG_10_{tile}_DEM/AUXFILES/Copernicus_DSM_COG_10_{tile}_FLM.tif",
            }
        if os.path.exists(xml_path):
            files_info["xml"] = {
                "filename": os.path.basename(xml_path),
                "bytes": os.path.getsize(xml_path),
                "sha256": sha256_file(xml_path),
                "url": f"{COPERNICUS_S3_BASE}/Copernicus_DSM_COG_10_{tile}_DEM/Copernicus_DSM_10_{tile}.xml",
            }

        tile_records.append(
            {
                "tileId": tile,
                "dimensions": {"width": dem_gt.width, "height": dem_gt.height},
                "pixelScaleDeg": [dem_gt.scale_x, dem_gt.scale_y],
                "tiepointLonLat": [dem_gt.tie_lon, dem_gt.tie_lat],
                "bitsPerSample": dem_gt.bits_per_sample,
                "sampleFormat": "IEEE754_FLOAT32" if dem_gt.sample_format == 3 else dem_gt.sample_format,
                "compression": "DEFLATE" if dem_gt.compression == 8 else dem_gt.compression,
                "predictor": dem_gt.predictor,
                "nodataTag": dem_gt.nodata_value,
                "crsGeoKey": dem_gt.geokeys.get(2048, (0, 0, 0))[2],
                "rasterType": "RasterPixelIsPoint" if dem_gt.geokeys.get(1025, (0, 0, 0))[2] == 2 else dem_gt.geokeys.get(1025),
                "geoAscii": dem_gt.geo_ascii,
                "xmlMetadata": xml_meta,
                "files": files_info,
            }
        )

    mosaic_dem, mosaic_edm, mosaic_flm, top_lat, left_lon, scale_x, scale_y = build_mosaic_from_tiles(
        dem_tiffs, edm_tiffs, flm_tiffs
    )

    mosaic_h, mosaic_w = mosaic_dem.shape
    bottom_lat = top_lat - (mosaic_h - 1) * scale_y
    right_lon = left_lon + (mosaic_w - 1) * scale_x

    min_lat, max_lat = float(bounds["minLat"]), float(bounds["maxLat"])
    min_lon, max_lon = float(bounds["minLon"]), float(bounds["maxLon"])
    if not (min_lat >= bottom_lat - 1e-9 and max_lat <= top_lat + 1e-9 and min_lon >= left_lon - 1e-9 and max_lon <= right_lon + 1e-9):
        raise ValueError(
            f"Requested bounds {bounds} exceed mosaic coverage "
            f"[{bottom_lat:.6f}..{top_lat:.6f} N, {left_lon:.6f}..{right_lon:.6f} E]"
        )

    r_top_f = (top_lat - max_lat) / scale_y
    r_bot_f = (top_lat - min_lat) / scale_y
    c_left_f = (min_lon - left_lon) / scale_x
    c_right_f = (max_lon - left_lon) / scale_x

    r_top = int(round(r_top_f))
    r_bot = int(round(r_bot_f))
    c_left = int(round(c_left_f))
    c_right = int(round(c_right_f))

    if (
        abs(r_top - r_top_f) > 1e-5
        or abs(r_bot - r_bot_f) > 1e-5
        or abs(c_left - c_left_f) > 1e-5
        or abs(c_right - c_right_f) > 1e-5
    ):
        raise ValueError("Requested bounds must align with source RasterPixelIsPoint pixel centers")

    native_sub = mosaic_dem[r_top : r_bot + 1, c_left : c_right + 1]
    native_edm = mosaic_edm[r_top : r_bot + 1, c_left : c_right + 1] if mosaic_edm is not None else None
    native_flm = mosaic_flm[r_top : r_bot + 1, c_left : c_right + 1] if mosaic_flm is not None else None

    nodata_tag = dem_tiffs[0].nodata_value
    native_invalid = _find_invalid_mask(native_sub, nodata_tag, native_edm)
    native_invalid_count = int(native_invalid.sum())

    if strict_nodata and native_invalid_count > 0:
        raise ValueError(
            f"Found {native_invalid_count} NoData/void/out-of-range pixels inside study bounds; aborting without silent interpolation"
        )

    if step_pixels < 1:
        raise ValueError("step_pixels must be >= 1")
    if (native_sub.shape[0] - 1) % step_pixels != 0 or (native_sub.shape[1] - 1) % step_pixels != 0:
        raise ValueError(
            f"Native region {native_sub.shape} minus 1 is not evenly divisible by step_pixels={step_pixels}"
        )

    grid_dem = native_sub[::step_pixels, ::step_pixels]
    grid_edm = native_edm[::step_pixels, ::step_pixels] if native_edm is not None else None
    grid_invalid = _find_invalid_mask(grid_dem, nodata_tag, grid_edm)
    grid_invalid_count = int(grid_invalid.sum())

    if strict_nodata and grid_invalid_count > 0:
        raise ValueError(f"Found {grid_invalid_count} invalid cells in output TerrainGrid")

    flat_elevs: list[float | None] = []
    valid_values: list[float] = []
    for val, bad in zip(grid_dem.ravel(), grid_invalid.ravel()):
        if bad:
            flat_elevs.append(None)
        else:
            rounded = round(float(val), 2)
            flat_elevs.append(rounded)
            valid_values.append(rounded)

    if not valid_values:
        raise ValueError("Derived TerrainGrid contains zero valid elevation samples")

    valid_native = native_sub[~native_invalid]
    native_stats = {
        "pixelCount": int(native_sub.size),
        "validPixelCount": int(valid_native.size),
        "nodataPixelCount": native_invalid_count,
        "minElevationMeters": round(float(valid_native.min()), 2),
        "p5ElevationMeters": round(float(np.percentile(valid_native, 5)), 2),
        "p25ElevationMeters": round(float(np.percentile(valid_native, 25)), 2),
        "medianElevationMeters": round(float(np.median(valid_native)), 2),
        "meanElevationMeters": round(float(valid_native.mean()), 2),
        "p75ElevationMeters": round(float(np.percentile(valid_native, 75)), 2),
        "p95ElevationMeters": round(float(np.percentile(valid_native, 95)), 2),
        "maxElevationMeters": round(float(valid_native.max()), 2),
    }

    if native_edm is not None:
        u_vals, u_cnts = np.unique(native_edm, return_counts=True)
        native_stats["edmCounts"] = {str(int(k)): int(v) for k, v in zip(u_vals, u_cnts)}
    if native_flm is not None:
        u_vals, u_cnts = np.unique(native_flm, return_counts=True)
        native_stats["flmCounts"] = {str(int(k)): int(v) for k, v in zip(u_vals, u_cnts)}

    out_h, out_w = grid_dem.shape
    step_deg_lon = scale_x * step_pixels
    step_deg_lat = scale_y * step_pixels
    center_lat = 0.5 * (min_lat + max_lat)
    approx_m_lat = round(step_deg_lat * 111000.0, 2)
    approx_m_lon = round(step_deg_lon * 111000.0 * math.cos(math.radians(center_lat)), 2)

    terrain_grid = {
        "width": int(out_w),
        "height": int(out_h),
        "bounds": {
            "minLat": min_lat,
            "maxLat": max_lat,
            "minLon": min_lon,
            "maxLon": max_lon,
        },
        "sourceType": "REAL",
        "datasetName": "Copernicus DEM GLO-30 (DGED COG, Tiruppur Basin 3-arc-sec Grid, m ASL)",
        "metadata": {
            "schemaVersion": "1.0.0",
            "sourceDataset": "Copernicus DEM GLO-30 (COP-DEM_GLO-30-DGED)",
            "attribution": "Copernicus WorldDEM-30 (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA",
            "license": "Copernicus DEM Open License (INFO/eula_F.pdf)",
            "sourceTiles": list(tiles),
            "sourceChecksumsSha256": {
                rec["tileId"]: rec["files"]["dem"]["sha256"] for rec in tile_records
            },
            "horizontalCrs": "EPSG:4326 (WGS 84-G1150)",
            "verticalDatum": "EPSG:3855 (EGM2008 geoid height)",
            "verticalUnits": "meters_asl",
            "worldSpaceCoordinateNote": "Values are meters ASL (orthometric EGM2008), NOT Three.js world-space Y units.",
            "rasterAlignment": "RasterPixelIsPoint",
            "nativeResolutionArcSec": round(scale_x * 3600.0, 4),
            "gridStepPixels": int(step_pixels),
            "gridResolutionArcSec": round(step_deg_lon * 3600.0, 4),
            "sampleSpacingDeg": {"lat": step_deg_lat, "lon": step_deg_lon},
            "approxGroundSpacingMeters": {"northSouth": approx_m_lat, "eastWest": approx_m_lon},
            "rowOrder": "north_to_south",
            "colOrder": "west_to_east",
            "nodataHandling": "explicit_strict_fail_closed",
            "nodataCount": grid_invalid_count,
            "nativeStudyAreaStats": native_stats,
        },
        "minElevation": min(valid_values),
        "maxElevation": max(valid_values),
        "elevations": flat_elevs,
    }

    manifest = {
        "schemaVersion": "1.0.0",
        "dataset": "Copernicus DEM GLO-30 (1 arc-second COG)",
        "acquiredDate": dt.date.today().isoformat(),
        "license": "Copernicus DEM Open License (https://spacedata.copernicus.eu / INFO/eula_F.pdf)",
        "attribution": "Produced using Copernicus WorldDEM-30 (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA.",
        "horizontalCrs": "EPSG:4326 (WGS 84-G1150)",
        "verticalCrs": "EPSG:3855 (EGM2008 orthometric height, meters ASL)",
        "studyAreaBounds": terrain_grid["bounds"],
        "tiles": tile_records,
        "nativeStudyAreaStats": native_stats,
        "derivedArtifact": {
            "path": "data/dem/derived/tiruppur-copernicus-glo30-grid.json",
            "width": int(out_w),
            "height": int(out_h),
            "stepArcSec": round(step_deg_lon * 3600.0, 4),
            "minElevation": terrain_grid["minElevation"],
            "maxElevation": terrain_grid["maxElevation"],
            "nodataCount": grid_invalid_count,
        },
    }

    return terrain_grid, manifest


def verify_against_manifest(raw_dir: str, manifest_path: str, derived_path: str) -> None:
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest = json.load(f)

    for tile_rec in manifest["tiles"]:
        for kind, finfo in tile_rec["files"].items():
            fpath = os.path.join(raw_dir, finfo["filename"])
            if not os.path.exists(fpath):
                raise FileNotFoundError(f"Missing raw file for verification: {fpath}")
            actual_sha = sha256_file(fpath)
            if actual_sha != finfo["sha256"]:
                raise ValueError(
                    f"SHA-256 mismatch for {fpath} ({kind}): expected {finfo['sha256']}, got {actual_sha}"
                )

    with open(derived_path, "r", encoding="utf-8") as f:
        grid = json.load(f)

    if grid["sourceType"] != "REAL":
        raise ValueError("Derived TerrainGrid sourceType must be REAL")
    if len(grid["elevations"]) != grid["width"] * grid["height"]:
        raise ValueError("Derived TerrainGrid dimensions do not match elevation array length")
    print(
        f"Verified {len(manifest['tiles'])} raw tile manifests and derived TerrainGrid "
        f"({grid['width']}x{grid['height']}, {grid['minElevation']}..{grid['maxElevation']} m ASL)."
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Build validated Tiruppur Copernicus GLO-30 TerrainGrid")
    parser.add_argument("--raw-dir", default="data/dem/raw")
    parser.add_argument("--output-grid", default="data/dem/derived/tiruppur-copernicus-glo30-grid.json")
    parser.add_argument("--manifest", default="data/dem/raw/MANIFEST.json")
    parser.add_argument("--tiles", nargs="+", default=list(DEFAULT_TILES))
    parser.add_argument("--min-lat", type=float, default=DEFAULT_BOUNDS["minLat"])
    parser.add_argument("--max-lat", type=float, default=DEFAULT_BOUNDS["maxLat"])
    parser.add_argument("--min-lon", type=float, default=DEFAULT_BOUNDS["minLon"])
    parser.add_argument("--max-lon", type=float, default=DEFAULT_BOUNDS["maxLon"])
    parser.add_argument("--step-pixels", type=int, default=3)
    parser.add_argument("--allow-nodata-null", action="store_true")
    parser.add_argument("--fetch", action="store_true")
    parser.add_argument("--verify-only", action="store_true")
    parser.add_argument("--skip-manifest-write", action="store_true")
    args = parser.parse_args()

    tiles = tuple(args.tiles)
    if args.verify_only:
        verify_against_manifest(args.raw_dir, args.manifest, args.output_grid)
        return 0

    if args.fetch:
        fetch_copernicus_tiles(args.raw_dir, tiles)

    bounds = {
        "minLat": args.min_lat,
        "maxLat": args.max_lat,
        "minLon": args.min_lon,
        "maxLon": args.max_lon,
    }
    terrain_grid, manifest = build_terrain_grid_from_raw(
        raw_dir=args.raw_dir,
        tiles=tiles,
        bounds=bounds,
        step_pixels=args.step_pixels,
        strict_nodata=not args.allow_nodata_null,
    )

    os.makedirs(os.path.dirname(args.output_grid), exist_ok=True)
    with open(args.output_grid, "w", encoding="utf-8", newline="\n") as f:
        json.dump(terrain_grid, f, separators=(",", ":"))
        f.write("\n")

    if not args.skip_manifest_write:
        os.makedirs(os.path.dirname(args.manifest), exist_ok=True)
        manifest["derivedArtifact"]["sha256"] = sha256_file(args.output_grid)
        manifest["derivedArtifact"]["bytes"] = os.path.getsize(args.output_grid)
        with open(args.manifest, "w", encoding="utf-8", newline="\n") as f:
            json.dump(manifest, f, indent=2)
            f.write("\n")

    print(
        f"Generated {args.output_grid}: {terrain_grid['width']}x{terrain_grid['height']} "
        f"({terrain_grid['minElevation']}..{terrain_grid['maxElevation']} m ASL, "
        f"nodata={terrain_grid['metadata']['nodataCount']})"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
