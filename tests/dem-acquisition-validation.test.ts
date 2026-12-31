import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import zlib from "node:zlib";
import {
  DEFAULT_VERTICAL_EXAGGERATION,
  elevationMetersToWorldY,
  sampleTerrainGridMeters,
  vector3DToGeo,
  worldYToElevationMeters,
} from "../lib/geo/projection";
import {
  parseValidatedTerrainGrid,
  summarizeTerrainGrid,
  terrainGridCoversBounds,
} from "../lib/digital-twin/dem-grid";
import { createProceduralTerrainGrid } from "../lib/digital-twin/terrain";
import { INDUSTRIAL_UNITS_GEO } from "../lib/digital-twin/industrial";
import { ENVIRONMENTAL_SENSOR_REGISTRY } from "../lib/digital-twin/sensors";

const ROOT_DIR = process.cwd();
const DERIVED_GRID_PATH = path.join(ROOT_DIR, "data", "dem", "derived", "tiruppur-copernicus-glo30-grid.json");
const MANIFEST_PATH = path.join(ROOT_DIR, "data", "dem", "raw", "MANIFEST.json");
const BUILD_SCRIPT_PATH = path.join(ROOT_DIR, "scripts", "dem", "build_terrain_grid.py");

function sha256File(filePath: string): string {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function writeFixtureGeoTiff(options: {
  filePath: string;
  width: number;
  height: number;
  tieLon: number;
  tieLat: number;
  scaleDeg: number;
  values: Float32Array;
  nodata?: number;
  predictor?: 1 | 3;
}): void {
  const { width, height, tieLon, tieLat, scaleDeg, values, nodata, predictor = 1 } = options;
  assert.equal(values.length, width * height);

  let rawImageBytes: Buffer;
  if (predictor === 1) {
    rawImageBytes = Buffer.alloc(width * height * 4);
    for (let i = 0; i < values.length; i++) {
      rawImageBytes.writeFloatLE(values[i], i * 4);
    }
  } else {
    // TIFF Predictor=3 stores MSB..LSB byte planes per row and horizontally differences bytes
    rawImageBytes = Buffer.alloc(width * height * 4);
    const beBuf = Buffer.alloc(4);
    for (let r = 0; r < height; r++) {
      const rowOffset = r * width * 4;
      const planeBuf = Buffer.alloc(width * 4);
      for (let c = 0; c < width; c++) {
        beBuf.writeFloatBE(values[r * width + c], 0);
        planeBuf[0 * width + c] = beBuf[0];
        planeBuf[1 * width + c] = beBuf[1];
        planeBuf[2 * width + c] = beBuf[2];
        planeBuf[3 * width + c] = beBuf[3];
      }
      rawImageBytes[rowOffset] = planeBuf[0];
      for (let i = 1; i < width * 4; i++) {
        rawImageBytes[rowOffset + i] = (planeBuf[i] - planeBuf[i - 1]) & 0xff;
      }
    }
  }

  const compressed = zlib.deflateSync(rawImageBytes);
  const pixelScaleBuf = Buffer.alloc(24);
  pixelScaleBuf.writeDoubleLE(scaleDeg, 0);
  pixelScaleBuf.writeDoubleLE(scaleDeg, 8);
  pixelScaleBuf.writeDoubleLE(0, 16);

  const tiepointBuf = Buffer.alloc(48);
  tiepointBuf.writeDoubleLE(0, 0);
  tiepointBuf.writeDoubleLE(0, 8);
  tiepointBuf.writeDoubleLE(0, 16);
  tiepointBuf.writeDoubleLE(tieLon, 24);
  tiepointBuf.writeDoubleLE(tieLat, 32);
  tiepointBuf.writeDoubleLE(0, 40);

  // Header + 4 keys: RasterPixelIsPoint(1025)=2, GeographicType(2048)=4326
  const geoKeys = [1, 1, 0, 2, 1025, 0, 1, 2, 2048, 0, 1, 4326];
  const geoKeyBuf = Buffer.alloc(geoKeys.length * 2);
  geoKeys.forEach((v, idx) => geoKeyBuf.writeUInt16LE(v, idx * 2));

  const nodataBuf = nodata !== undefined ? Buffer.from(`${nodata}\0`, "ascii") : null;

  interface TagDef {
    tag: number;
    type: number;
    count: number;
    inlineValue?: number;
    extraBuf?: Buffer;
  }

  const stripDataOffset = 8;
  const ifdOffset = stripDataOffset + compressed.length;

  const tags: TagDef[] = [
    { tag: 256, type: 4, count: 1, inlineValue: width },
    { tag: 257, type: 4, count: 1, inlineValue: height },
    { tag: 258, type: 3, count: 1, inlineValue: 32 },
    { tag: 259, type: 3, count: 1, inlineValue: 8 },
    { tag: 262, type: 3, count: 1, inlineValue: 1 },
    { tag: 273, type: 4, count: 1, inlineValue: stripDataOffset },
    { tag: 277, type: 3, count: 1, inlineValue: 1 },
    { tag: 278, type: 4, count: 1, inlineValue: height },
    { tag: 279, type: 4, count: 1, inlineValue: compressed.length },
    { tag: 317, type: 3, count: 1, inlineValue: predictor },
    { tag: 339, type: 3, count: 1, inlineValue: 3 },
    { tag: 33550, type: 12, count: 3, extraBuf: pixelScaleBuf },
    { tag: 33922, type: 12, count: 6, extraBuf: tiepointBuf },
    { tag: 34735, type: 3, count: geoKeys.length, extraBuf: geoKeyBuf },
  ];
  if (nodataBuf) {
    tags.push({ tag: 42113, type: 2, count: nodataBuf.length, extraBuf: nodataBuf });
  }
  tags.sort((a, b) => a.tag - b.tag);

  const ifdSize = 2 + tags.length * 12 + 4;
  let extraCursor = ifdOffset + ifdSize;
  const ifdBuf = Buffer.alloc(ifdSize);
  ifdBuf.writeUInt16LE(tags.length, 0);

  const extraChunks: Buffer[] = [];
  tags.forEach((t, idx) => {
    const off = 2 + idx * 12;
    ifdBuf.writeUInt16LE(t.tag, off);
    ifdBuf.writeUInt16LE(t.type, off + 2);
    ifdBuf.writeUInt32LE(t.count, off + 4);
    if (t.extraBuf) {
      ifdBuf.writeUInt32LE(extraCursor, off + 8);
      extraChunks.push(t.extraBuf);
      extraCursor += t.extraBuf.length;
    } else {
      ifdBuf.writeUInt32LE(t.inlineValue ?? 0, off + 8);
    }
  });
  ifdBuf.writeUInt32LE(0, 2 + tags.length * 12);

  const header = Buffer.alloc(8);
  header.write("II", 0, "ascii");
  header.writeUInt16LE(42, 2);
  header.writeUInt32LE(ifdOffset, 4);

  fs.writeFileSync(options.filePath, Buffer.concat([header, compressed, ifdBuf, ...extraChunks]));
}

describe("Phase 3A.2B: Real Copernicus DEM GLO-30 Acquisition & TerrainGrid Validation", () => {
  const rawJson = JSON.parse(fs.readFileSync(DERIVED_GRID_PATH, "utf8"));
  const grid = parseValidatedTerrainGrid(rawJson);
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));

  it("verifies full geographic bounds and coverage of Tiruppur study area and GIS assets", () => {
    // 1. Covers the entire 140 x 140 unit (40 km x 40 km) Three.js terrain canvas
    const sw = vector3DToGeo(-70, 70);
    const ne = vector3DToGeo(70, -70);
    assert.equal(
      terrainGridCoversBounds(grid, {
        minLat: sw.lat,
        maxLat: ne.lat,
        minLon: sw.lon,
        maxLon: ne.lon,
      }),
      true,
    );

    // 2. Covers legacy procedural terrain bounds
    const procedural = createProceduralTerrainGrid(10, 10);
    assert.equal(terrainGridCoversBounds(grid, procedural.bounds), true);

    // 3. Covers Tiruppur roads, industrial units, and monitoring stations
    // (the restricted road extract is not tracked in git, so a fresh clone skips the road check)
    const roadsPath = path.join(ROOT_DIR, "data", "restricted", "tiruppur-roads.tngis.geojson");
    const roadsGeo = fs.existsSync(roadsPath)
      ? JSON.parse(fs.readFileSync(roadsPath, "utf8"))
      : { features: [] };
    let minLat = 90;
    let maxLat = -90;
    let minLon = 180;
    let maxLon = -180;
    for (const feat of roadsGeo.features) {
      const lines =
        feat.geometry.type === "MultiLineString"
          ? feat.geometry.coordinates
          : [feat.geometry.coordinates];
      for (const line of lines) {
        for (const [lon, lat] of line) {
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
          if (lon < minLon) minLon = lon;
          if (lon > maxLon) maxLon = lon;
        }
      }
    }
    if (roadsGeo.features.length > 0) {
      assert.equal(terrainGridCoversBounds(grid, { minLat, maxLat, minLon, maxLon }), true);
    }

    for (const unit of INDUSTRIAL_UNITS_GEO) {
      assert.notEqual(sampleTerrainGridMeters(unit.lat, unit.lon, grid), null);
    }
    for (const sensor of ENVIRONMENTAL_SENSOR_REGISTRY) {
      assert.notEqual(sampleTerrainGridMeters(sensor.lat, sensor.lon, grid), null);
    }
  });

  it("verifies raster-to-grid coordinate alignment and Tiruppur West-to-East river gradient", () => {
    assert.equal(grid.metadata?.rowOrder, "north_to_south");
    assert.equal(grid.metadata?.colOrder, "west_to_east");
    assert.equal(grid.metadata?.rasterAlignment, "RasterPixelIsPoint");

    const { width, height, bounds, elevations } = grid;
    const nwSample = sampleTerrainGridMeters(bounds.maxLat, bounds.minLon, grid);
    const neSample = sampleTerrainGridMeters(bounds.maxLat, bounds.maxLon, grid);
    const swSample = sampleTerrainGridMeters(bounds.minLat, bounds.minLon, grid);
    const seSample = sampleTerrainGridMeters(bounds.minLat, bounds.maxLon, grid);

    assert.ok(nwSample !== null && Math.abs(nwSample - elevations[0]) < 1e-4);
    assert.ok(neSample !== null && Math.abs(neSample - elevations[width - 1]) < 1e-4);
    assert.ok(swSample !== null && Math.abs(swSample - elevations[(height - 1) * width]) < 1e-4);
    assert.ok(seSample !== null && Math.abs(seSample - elevations[height * width - 1]) < 1e-4);

    // Physical topography along Noyyal River (Mangalam -> City Hall -> Kasipalayam -> Orathapalayam)
    const mangalam = sampleTerrainGridMeters(11.10651, 77.26001, grid)!;
    const cityHall = sampleTerrainGridMeters(11.1085, 77.3411, grid)!;
    const kasipalayam = sampleTerrainGridMeters(11.11975, 77.39716, grid)!;
    const orathapalayam = sampleTerrainGridMeters(11.11084, 77.53981, grid)!;

    assert.ok(mangalam > cityHall && cityHall > kasipalayam && kasipalayam > orathapalayam,
      `Expected downhill Noyyal profile, got ${mangalam}, ${cityHall}, ${kasipalayam}, ${orathapalayam}`);
  });

  it("verifies elevation units in metres ASL, valid ranges, and world-Y non-confusion", () => {
    assert.equal(grid.sourceType, "REAL");
    assert.equal(grid.metadata?.verticalUnits, "meters_asl");
    assert.ok(String(grid.metadata?.verticalDatum).includes("EPSG:3855"));
    assert.ok(String(grid.metadata?.horizontalCrs).includes("EPSG:4326"));

    const summary = summarizeTerrainGrid(grid);
    assert.ok(summary.minElevation >= 200 && summary.minElevation <= 250);
    assert.ok(summary.maxElevation >= 480 && summary.maxElevation <= 600);
    assert.ok(Math.abs(summary.minElevation - grid.minElevation) < 0.02);
    assert.ok(Math.abs(summary.maxElevation - grid.maxElevation) < 0.02);

    // Verify metric ASL values map cleanly to world Y and back without distortion
    const centerMeters = sampleTerrainGridMeters(11.1085, 77.3411, grid)!;
    const worldY = elevationMetersToWorldY(centerMeters, DEFAULT_VERTICAL_EXAGGERATION);
    const recoveredMeters = worldYToElevationMeters(worldY, DEFAULT_VERTICAL_EXAGGERATION);
    assert.ok(Math.abs(recoveredMeters - centerMeters) < 1e-5);

    // Must reject grids missing meters_asl provenance or with corrupted min/max headers
    assert.throws(
      () =>
        parseValidatedTerrainGrid({
          ...rawJson,
          metadata: { ...rawJson.metadata, verticalUnits: "world_y" },
        }),
      /verticalUnits/i,
    );
    assert.throws(
      () =>
        parseValidatedTerrainGrid({
          ...rawJson,
          minElevation: elevationMetersToWorldY(rawJson.minElevation),
        }),
      /do not match/i,
    );
  });

  it("handles NoData explicitly and refuses silent interpolation", () => {
    const summary = summarizeTerrainGrid(grid);
    assert.equal(summary.nodataCount, 0);
    assert.equal(summary.validCount, grid.width * grid.height);
    assert.equal(grid.metadata?.nodataCount, 0);

    const sparsePayload = {
      width: 2,
      height: 2,
      bounds: { minLat: 11.0, maxLat: 11.1, minLon: 77.3, maxLon: 77.4 },
      sourceType: "REAL",
      metadata: { verticalUnits: "meters_asl" },
      minElevation: 300,
      maxElevation: 315,
      elevations: [300, null, 310, 315],
    };

    // Strict mode fails closed on null NoData
    assert.throws(() => parseValidatedTerrainGrid(sparsePayload), /NoData/i);

    // Permissive mode converts null -> NaN (never 0) and prevents bilinear interpolation
    const parsedSparse = parseValidatedTerrainGrid(sparsePayload, { allowNoData: true });
    assert.equal(Number.isNaN(parsedSparse.elevations[1]), true);
    assert.equal(sampleTerrainGridMeters(11.05, 77.35, parsedSparse), null);
  });

  it("verifies grid dimensions, sample spacing, and manifest integrity", () => {
    assert.equal(grid.width, 565);
    assert.equal(grid.height, 457);
    assert.equal(grid.elevations.length, 565 * 457);

    const dLon = (grid.bounds.maxLon - grid.bounds.minLon) / (grid.width - 1);
    const dLat = (grid.bounds.maxLat - grid.bounds.minLat) / (grid.height - 1);
    const threeArcSec = 3 / 3600;
    assert.ok(Math.abs(dLon - threeArcSec) < 1e-12);
    assert.ok(Math.abs(dLat - threeArcSec) < 1e-12);

    assert.equal(manifest.tiles.length, 2);
    assert.equal(manifest.derivedArtifact.sha256, sha256File(DERIVED_GRID_PATH));
    assert.equal(manifest.derivedArtifact.width, grid.width);
    assert.equal(manifest.derivedArtifact.height, grid.height);
    assert.equal(manifest.nativeStudyAreaStats.nodataPixelCount, 0);
  });

  it("reproduces identical TerrainGrid outputs deterministically via build_terrain_grid.py and rejects NoData tiles", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "smart-tiruppur-dem-test-"));
    try {
      const rawDir = path.join(tmpDir, "raw");
      fs.mkdirSync(rawDir);

      // Build two adjacent 10x10 synthetic GeoTIFF tiles (N11 and N10) with Predictor=3 & Predictor=1
      const scale = 0.01;
      const w = 10;
      const h = 10;
      const valsN11 = new Float32Array(w * h);
      const valsN10 = new Float32Array(w * h);
      for (let r = 0; r < h; r++) {
        for (let c = 0; c < w; c++) {
          valsN11[r * w + c] = 320 - r * 2 + c * 0.5;
          valsN10[r * w + c] = 300 - r * 2 + c * 0.5;
        }
      }

      writeFixtureGeoTiff({
        filePath: path.join(rawDir, "Copernicus_DSM_COG_10_N11_00_E077_00_DEM.tif"),
        width: w,
        height: h,
        tieLon: 77.0,
        tieLat: 11.09,
        scaleDeg: scale,
        values: valsN11,
        predictor: 3,
      });
      writeFixtureGeoTiff({
        filePath: path.join(rawDir, "Copernicus_DSM_COG_10_N10_00_E077_00_DEM.tif"),
        width: w,
        height: h,
        tieLon: 77.0,
        tieLat: 10.99,
        scaleDeg: scale,
        values: valsN10,
        predictor: 1,
      });

      const outA = path.join(tmpDir, "grid-a.json");
      const outB = path.join(tmpDir, "grid-b.json");
      const commonArgs = [
        BUILD_SCRIPT_PATH,
        "--raw-dir",
        rawDir,
        "--min-lat",
        "10.95",
        "--max-lat",
        "11.05",
        "--min-lon",
        "77.01",
        "--max-lon",
        "77.07",
        "--step-pixels",
        "2",
        "--skip-manifest-write",
      ];

      const runA = spawnSync("python", [...commonArgs, "--output-grid", outA], { encoding: "utf8" });
      assert.equal(runA.status, 0, runA.stderr);
      const runB = spawnSync("python", [...commonArgs, "--output-grid", outB], { encoding: "utf8" });
      assert.equal(runB.status, 0, runB.stderr);

      assert.equal(sha256File(outA), sha256File(outB));
      const parsedOut = parseValidatedTerrainGrid(JSON.parse(fs.readFileSync(outA, "utf8")));
      assert.equal(parsedOut.width, 4);
      assert.equal(parsedOut.height, 6);
      assert.equal(sampleTerrainGridMeters(11.05, 77.01, parsedOut), 312.5);
      assert.equal(sampleTerrainGridMeters(10.95, 77.07, parsedOut), 295.5);

      // Inject a GDAL_NODATA pixel and verify strict mode refuses to interpolate/build
      const valsWithNoData = new Float32Array(valsN11);
      valsWithNoData[5 * w + 3] = -32767;
      writeFixtureGeoTiff({
        filePath: path.join(rawDir, "Copernicus_DSM_COG_10_N11_00_E077_00_DEM.tif"),
        width: w,
        height: h,
        tieLon: 77.0,
        tieLat: 11.09,
        scaleDeg: scale,
        values: valsWithNoData,
        nodata: -32767,
        predictor: 3,
      });
      const outFail = path.join(tmpDir, "grid-fail.json");
      const runFail = spawnSync("python", [...commonArgs, "--output-grid", outFail], { encoding: "utf8" });
      assert.notEqual(runFail.status, 0);
      assert.equal(fs.existsSync(outFail), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
