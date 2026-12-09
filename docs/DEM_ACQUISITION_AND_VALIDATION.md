# Tiruppur Real DEM Acquisition & Validation Record (Phase 3A.2B)

This document records the source provenance, metadata inspection, validation checks, and reproducible conversion workflow for the Tiruppur basin Digital Elevation Model (DEM).

> **Scope Note:** Phase 3A.2B acquires, validates, and packages the `REAL` `TerrainGrid` artifact and parser (`lib/digital-twin/dem-grid.ts`). It is **not** wired into the live `/terrain` Three.js renderer yet (deferred to Phase 3A.2C).

---

## 1. Source Dataset & Licensing

- **Dataset:** Copernicus DEM GLO-30 (`COP-DEM_GLO-30-DGED`, 1 arc-second Cloud Optimized GeoTIFF)
- **Access Channel:** AWS Open Data Public S3 Registry (`https://copernicus-dem-30m.s3.eu-central-1.amazonaws.com/`)
- **Acquisition Date:** `2026-12-05`
- **License & Attribution:**
  - Licensed under the **Copernicus DEM Open License** (`INFO/eula_F.pdf` inside each tile prefix).
  - Attribution: *Produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA.*

### Source Files Preserved Separately (`data/dem/raw/`)

Large binary `.tif` / `.xml` downloads are stored locally in `data/dem/raw/` (excluded from Git via `.gitignore`, verified by SHA-256 in `data/dem/raw/MANIFEST.json`):

| Tile ID | Coverage | File | Size (bytes) | SHA-256 |
| :--- | :--- | :--- | ---: | :--- |
| `N11_00_E077_00` | `11.0°–12.0° N`, `77.0°–78.0° E` | `Copernicus_DSM_COG_10_N11_00_E077_00_DEM.tif` | 42,605,112 | `5caf316924a4c68c18982e33f6fd4c8a3993a15261e9984b81238b7ce3f2b9a5` |
| `N10_00_E077_00` | `10.0°–11.0° N`, `77.0°–78.0° E` | `Copernicus_DSM_COG_10_N10_00_E077_00_DEM.tif` | 42,762,947 | `22f72ddef70a2e847764b971ed0c0087bf02772ed0b3c99643cd9e7eb3b059f7` |

Companion ESA quality masks (`*_EDM.tif`, `*_FLM.tif`) and INSPIRE ISO-19115 metadata (`*.xml`) are also verified in `data/dem/raw/MANIFEST.json`. Because the Tiruppur study area crosses `11.0° N`, **both** adjacent 1° × 1° tiles are required for gap-free coverage.

---

## 2. Coordinate Reference System & Raster Metadata

Inspected directly from GeoTIFF IFD tags and ESA XML metadata:

- **Horizontal CRS:** `EPSG:4326` (`WGS84-G1150`, geographic decimal degrees)
- **Vertical Datum & Units:** `EPSG:3855` (`WGS 84 Geoid EGM08`, orthometric height in **metres ASL**) — **not** ellipsoidal height and **not** Three.js world-space `Y`
- **Grid Alignment:** `RasterPixelIsPoint` (`GTRasterTypeGeoKey = 2`), pixel tiepoints at exact `(77.0, 12.0)` and `(77.0, 11.0)`
- **Native Dimensions & Spacing:** `3600 × 3600` pixels per tile at `1 arc-second` (`1/3600° = 0.0002777777777777778°`), equivalent to `~30.83 m` (N–S) × `~30.26 m` (E–W) at `11.1085° N`
- **Encoding:** `32-bit IEEE-754 float32` (`BitsPerSample=32`, `SampleFormat=3`), `DEFLATE` compression (`Compression=8`) with floating-point horizontal differencing (`Predictor=3`)
- **Seam Continuity (`11.0000° N`):** Median cross-tile step `0.517 m`, `0` missing rows/columns

---

## 3. Study Area Coverage & Derived `TerrainGrid`

- **Study Area Bounds:**
  - `minLat: 10.92`, `maxLat: 11.30` (`0.38° ≈ 42.18 km` N–S)
  - `minLon: 77.14`, `maxLon: 77.61` (`0.47° ≈ 51.19 km` E–W)
- **Coverage Verification:** Completely covers:
  - The full `140 × 140` unit (`40 km × 40 km`) Three.js terrain canvas (`10.9283°..11.2887° N`, `77.1575°..77.5247° E`)
  - Default `createProceduralTerrainGrid` bounds (`11.00°..11.22° N`, `77.20°..77.55° E`)
  - OSM urban roads (`public/geo/tiruppur-urban-roads.geojson`), buildings, urban extents, industrial areas, and TNPCB Noyyal monitoring stations. The regional TNGIS road export is retained separately at `data/restricted/tiruppur-roads.tngis.geojson` and is not a public static asset because redistribution permission is undocumented.
- **Derived Artifact:** `data/dem/derived/tiruppur-copernicus-glo30-grid.json`
  - **Dimensions:** `width = 565`, `height = 457` (`258,205` grid samples)
  - **Sample Spacing:** `3 arc-seconds` (`3/3600° ≈ 0.000833333°`, `~92.5 m` N–S × `~90.77 m` E–W), sampled 1-to-3 directly on exact `RasterPixelIsPoint` pixel centers (`sourceType: "REAL"`)
  - **Storage Convention:** Elevations stored in **metres ASL** (`metadata.verticalUnits = "meters_asl"`), north-to-south rows, west-to-east columns; converted to world `Y` only at runtime via `elevationMetersToWorldY`

---

## 4. Elevation Statistics & Landmark Spot Checks

### Native `1 arc-second` Slice (`1369 × 1693 = 2,317,717` pixels)

- **Valid / NoData Pixels:** `2,317,717` valid / **`0` NoData** (`NaN=0`, `Inf=0`, `EDM==0: 0`)
- **Distribution (m ASL):**
  - `min`: `215.49 m` | `p5`: `259.47 m` | `p25`: `294.23 m` | `median`: `326.63 m`
  - `mean`: `326.74 m` | `p75`: `356.29 m` | `p95`: `402.48 m` | `max`: `531.28 m`

### Derived `3 arc-second` `TerrainGrid` (`565 × 457 = 258,205` cells)

- **`minElevation`:** `216.81 m ASL` | **`maxElevation`:** `521.99 m ASL` | **`nodataCount`:** `0`
- **Landmark Check (Native 1-arcsec point -> West-to-East Noyyal Gradient):**
  - Mangalam Station (`11.10651° N, 77.26001° E`): `316.56 m`
  - Tiruppur City Hall (`11.10850° N, 77.34110° E`): `305.94 m`
  - Angeripalayam (`11.14200° N, 77.33100° E`): `303.50 m`
  - Kasipalayam Bridge (`11.11975° N, 77.39716° E`): `276.71 m`
  - Orathapalayam Dam (`11.11084° N, 77.53981° E`): `242.74 m`

---

## 5. Quality Masks, NoData Policy & Known Limitations

1. **NoData & Quality Mask (`EDM` / `FLM`) Findings:**
   - Zero voids (`EDM = 0` count is `0`) exist in the Tiruppur study area.
   - `2,312,944` pixels (`99.794%`) are unedited, unfilled original TanDEM-X observations (`EDM = 1`, `FLM = 2`).
   - `4,295` pixels (`0.185%`) underwent Copernicus internal hydro/terrain editing (`EDM` lakes/rivers/smoothing/interpolation/airport/shoreline, `FLM = 1`), and `478` pixels (`0.021%`) were pre-filled with `SRTM30` during Copernicus production (`EDM = 2`, `FLM = 5`).
   - Both the Python generator (`scripts/dem/build_terrain_grid.py`) and TypeScript validator (`lib/digital-twin/dem-grid.ts`) fail closed on unexpected NoData (`strict_nodata` / `allowNoData: false`) and preserve explicit `NaN` markers when `allowNoData: true` so `sampleTerrainGridMeters` returns `null` instead of interpolating over missing data.
2. **DSM vs. Bare-Earth DTM:** Copernicus GLO-30 is a Digital **Surface** Model (radar first-return surface including dense urban building roofs and tree canopies), so street-level hydraulic modeling inside Tiruppur town must account for building/canopy positive elevation bias.
3. **Derived Grid Spacing:** The committed runtime-sized `TerrainGrid` uses `3 arc-second` (`~92.5 m`) sampling rather than full `30 m` native pixels (`~22 MB` JSON) to keep repository and browser payloads bounded while preserving exact coordinate alignment.

---

## 6. Reproducibility Instructions

```powershell
# Re-download raw Copernicus GLO-30 tiles + masks + XML (optional if data/dem/raw already exists) and rebuild:
python scripts/dem/build_terrain_grid.py --fetch

# Rebuild TerrainGrid deterministically from preserved data/dem/raw/ files:
python scripts/dem/build_terrain_grid.py

# Verify SHA-256 checksums of raw tiles and derived TerrainGrid against MANIFEST.json:
python scripts/dem/build_terrain_grid.py --verify-only
```
