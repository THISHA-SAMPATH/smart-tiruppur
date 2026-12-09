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

## 4. Active Terrain Source, Bounds & Fallback

The default `/terrain` path requests the validated grid through `/api/terrain/dem` (`loadRealTiruppurTerrainGrid()` in `lib/digital-twin/dem-grid.ts`). The packaged runtime grid is derived from Copernicus DEM GLO-30 at 3-arc-second spacing (approximately 90.8 m east-west by 92.5 m north-south near Tiruppur). The native source is a Digital Surface Model: it may include buildings and canopy and is not a bare-earth DTM, a photogrammetric mesh, or a surveyed elevation surface. Mesh interpolation uses this grid and does not create additional source detail.

The `140 × 140` world-unit terrain canvas spans `x,z = -70..+70`, or approximately `40 km × 40 km` at the configured horizontal scale. Its inverse-projected geographic bounds are approximately west `77.1575° E`, south `10.9283° N`, east `77.5247° E`, and north `11.2887° N`. The local tangent-plane projection is centered at `11.1085° N, 77.3411° E`; the horizontal axes and conversion equations are specified above.

The DEM uses EGM2008 orthometric heights in metres above sea level. World `Y` is referenced to `288 m ASL` and scaled by `WORLD_SCALE × verticalExaggeration`; the default vertical exaggeration is `10` (`lib/geo/projection.ts`). This exaggerates relief and should not be interpreted as an unscaled physical cross-section. The terrain source inspector reports the active DSM and its limitations.

The synthetic mathematical surface from `sampleProceduralElevationMeters()` is used when `terrainSourceMode` explicitly selects `PROCEDURAL_FALLBACK`, or when the real grid cannot be loaded and the renderer's documented fallback path is reached. It is labelled simulated and is never substituted into a real grid's NoData or out-of-bounds samples. The fallback is not the default terrain source.
