# Smart Tiruppur 3D Digital Twin — Coordinate & Vertical Scale Reference

This document defines the geographic projection and vertical elevation convention used by the Three.js digital twin (`/terrain`, `lib/geo/projection.ts`, and `lib/digital-twin/*`).

## 1. Local Tangent-Plane Coordinate Origin

All spatial features in WGS84 decimal degrees (`lat`, `lon`) are projected onto a right-handed Three.js Cartesian frame (`X` East, `Y` Up, `-Z` North) centered on downtown Tiruppur:

- `TIRUPPUR_CENTER_LAT = 11.1085` (°N)
- `TIRUPPUR_CENTER_LON = 77.3411` (°E)

Approximate tangent-plane metric factors at `11.1085° N`:

- `METERS_PER_DEG_LAT = 111000` m/°
- `METERS_PER_DEG_LON = 111000 * cos(11.1085° * pi / 180) ≈ 108921.954` m/°

## 2. Horizontal Scale (`X`, `Z`)

Horizontal meters map to Three.js world units via `WORLD_SCALE`:

- `WORLD_SCALE = 0.0035` world units per horizontal meter (`1` world unit `≈ 285.7143 m`)
- The `140 × 140` world-unit terrain canvas corresponds to `40 km × 40 km` centered on Tiruppur.

Forward (`geoTo3D`) and inverse (`vector3DToGeo`) horizontal equations:

```text
x   = (lon - TIRUPPUR_CENTER_LON) * METERS_PER_DEG_LON * WORLD_SCALE
z   = -(lat - TIRUPPUR_CENTER_LAT) * METERS_PER_DEG_LAT * WORLD_SCALE

lon = TIRUPPUR_CENTER_LON + x / (METERS_PER_DEG_LON * WORLD_SCALE)
lat = TIRUPPUR_CENTER_LAT - z / (METERS_PER_DEG_LAT * WORLD_SCALE)
```

## 3. Vertical Scale & Reference Datum (`Y`)

All terrain elevation sources — both `REAL` `TerrainGrid` rasters and `sampleProceduralElevationMeters(lat, lon)` — express heights in **meters above sea level (m ASL)**.

World `Y` elevation uses the shared horizontal scale multiplied by an explicit vertical exaggeration factor relative to Tiruppur's low Noyyal basin reference datum:

- `TIRUPPUR_REFERENCE_ELEVATION_METERS = 288` m ASL (world `Y = 0`)
- `DEFAULT_VERTICAL_EXAGGERATION = 10` (vertical scale `= 10 * 0.0035 = 0.035` world units/meter)

Forward (`elevationMetersToWorldY`) and exact inverse (`worldYToElevationMeters`) vertical equations:

```text
verticalScale = WORLD_SCALE * verticalExaggeration
y             = (elevationMeters - TIRUPPUR_REFERENCE_ELEVATION_METERS) * verticalScale
elevationMeters = TIRUPPUR_REFERENCE_ELEVATION_METERS + y / verticalScale
```

Key properties:

- **Zero exaggeration offset at datum:** When `elevationMeters === 288`, `y === 0` for every valid `verticalExaggeration` (`0 < factor <= 1000`).
- **Configurable exaggeration:** Callers may pass an explicit `verticalExaggeration` argument or configure the active session scale via `setVerticalExaggeration(factor)` (`factor = 1` gives strict `1:1` metric relief).
- **Consistent ASL reporting:** `sampleRealElevationMeters(lat, lon)` inverts the active scaled world `Y` through `worldYToElevationMeters`, ensuring inspector readouts match `TerrainGrid` / procedural meters ASL.

## 4. Synthetic Fallback & Current Scope Note

Until Phase 3A.2B integrates quantized Copernicus GLO-30 / SRTM 30 m DEM tiles into `TerrainGrid` (`sourceType: "REAL"`), `/terrain` uses the synthetic basin mathematical surface in `sampleProceduralElevationMeters` (`sourceType: "PROCEDURAL_FALLBACK"`).
