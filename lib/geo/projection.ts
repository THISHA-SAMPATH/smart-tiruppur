import * as THREE from "three";
import type { TerrainGrid } from "../digital-twin/types";

// ---------------------------------------------------------------------------
// GEOREFERENCE SYSTEM FOR TIRUPPUR DISTRICT, TAMIL NADU
// Origin: 11.1085° N, 77.3411° E (Tiruppur City Hall / Noyyal Basin)
// Horizontal scale: WORLD_SCALE = 0.0035 world units / meter (1 unit ≈ 285.71 m)
// Vertical scale: WORLD_SCALE * verticalExaggeration around 288 m ASL datum
// ---------------------------------------------------------------------------
export const TIRUPPUR_CENTER_LAT = 11.1085;
export const TIRUPPUR_CENTER_LON = 77.3411;

export const METERS_PER_DEG_LAT = 111000;
export const METERS_PER_DEG_LON = 111000 * Math.cos((TIRUPPUR_CENTER_LAT * Math.PI) / 180);
export const WORLD_SCALE = 0.0035;

/** Reference local datum in meters above sea level (ASL) corresponding to world Y = 0. */
export const TIRUPPUR_REFERENCE_ELEVATION_METERS = 288;
/** Default vertical exaggeration factor relative to horizontal WORLD_SCALE (10x -> 0.035 units/m). */
export const DEFAULT_VERTICAL_EXAGGERATION = 10;

export const MIN_VALID_ELEVATION_METERS = -500;
export const MAX_VALID_ELEVATION_METERS = 9000;
export const MAX_VERTICAL_EXAGGERATION = 1000;

let activeTerrainGrid: TerrainGrid | null = null;
let activeVerticalExaggeration = DEFAULT_VERTICAL_EXAGGERATION;

function assertValidLatitude(lat: number): void {
  if (typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new RangeError(`Invalid latitude: ${String(lat)}. Expected finite number in [-90, 90].`);
  }
}

function assertValidLongitude(lon: number): void {
  if (typeof lon !== "number" || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new RangeError(`Invalid longitude: ${String(lon)}. Expected finite number in [-180, 180].`);
  }
}

function assertValidElevationMeters(elevationMeters: number): void {
  if (
    typeof elevationMeters !== "number" ||
    !Number.isFinite(elevationMeters) ||
    elevationMeters < MIN_VALID_ELEVATION_METERS ||
    elevationMeters > MAX_VALID_ELEVATION_METERS
  ) {
    throw new RangeError(
      `Invalid elevation (m ASL): ${String(elevationMeters)}. Expected finite number in [${MIN_VALID_ELEVATION_METERS}, ${MAX_VALID_ELEVATION_METERS}].`,
    );
  }
}

function assertValidVerticalExaggeration(verticalExaggeration: number): void {
  if (
    typeof verticalExaggeration !== "number" ||
    !Number.isFinite(verticalExaggeration) ||
    verticalExaggeration <= 0 ||
    verticalExaggeration > MAX_VERTICAL_EXAGGERATION
  ) {
    throw new RangeError(
      `Invalid vertical exaggeration: ${String(verticalExaggeration)}. Expected finite number in (0, ${MAX_VERTICAL_EXAGGERATION}].`,
    );
  }
}

function assertValidWorldCoordinate(value: number, axis: string): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`Invalid world coordinate ${axis}: ${String(value)}. Expected finite number.`);
  }
}

export function setActiveTerrainGrid(grid: TerrainGrid | null): void {
  activeTerrainGrid = grid;
}

export function getActiveTerrainGrid(): TerrainGrid | null {
  return activeTerrainGrid;
}

export function setVerticalExaggeration(verticalExaggeration: number): void {
  assertValidVerticalExaggeration(verticalExaggeration);
  activeVerticalExaggeration = verticalExaggeration;
}

export function getVerticalExaggeration(): number {
  return activeVerticalExaggeration;
}

export function getVerticalScaleUnitsPerMeter(
  verticalExaggeration: number = activeVerticalExaggeration,
): number {
  assertValidVerticalExaggeration(verticalExaggeration);
  return WORLD_SCALE * verticalExaggeration;
}

/**
 * Converts elevation in meters ASL to Three.js world Y units relative to
 * TIRUPPUR_REFERENCE_ELEVATION_METERS using WORLD_SCALE * verticalExaggeration.
 * Guarantees zero Y offset at the reference elevation regardless of exaggeration.
 */
export function elevationMetersToWorldY(
  elevationMeters: number,
  verticalExaggeration: number = activeVerticalExaggeration,
): number {
  assertValidElevationMeters(elevationMeters);
  assertValidVerticalExaggeration(verticalExaggeration);
  const y =
    (elevationMeters - TIRUPPUR_REFERENCE_ELEVATION_METERS) *
    WORLD_SCALE *
    verticalExaggeration;
  return y === 0 ? 0 : y;
}

/**
 * Exact inverse of elevationMetersToWorldY: converts Three.js world Y back to meters ASL.
 */
export function worldYToElevationMeters(
  worldY: number,
  verticalExaggeration: number = activeVerticalExaggeration,
): number {
  assertValidWorldCoordinate(worldY, "Y");
  assertValidVerticalExaggeration(verticalExaggeration);
  const elevationMeters =
    TIRUPPUR_REFERENCE_ELEVATION_METERS + worldY / (WORLD_SCALE * verticalExaggeration);
  assertValidElevationMeters(elevationMeters);
  return elevationMeters;
}

/**
 * Procedural topographic elevation model for Tiruppur in meters ASL.
 * Preserved as synthetic fallback until real DEM tiles are integrated in Phase 3A.2B.
 */
export function sampleProceduralElevationMeters(lat: number, lon: number): number {
  assertValidLatitude(lat);
  assertValidLongitude(lon);

  const dLat = (lat - TIRUPPUR_CENTER_LAT) * 100;
  const dLon = (lon - TIRUPPUR_CENTER_LON) * 100;

  const nwHigh = Math.max(0, (-dLon + dLat + 8) * 0.7);
  const eastSlope = -dLon * 0.35;
  const riverLat = 11.108 + 0.008 * Math.sin((lon - 77.25) * 12);
  const distToRiver = Math.abs(lat - riverLat);
  const riverDepression = Math.exp(-Math.pow(distToRiver / 0.012, 2)) * 3.8;

  const elevMeters = 300 + nwHigh * 7.5 + eastSlope * 5 - riverDepression * 4;
  return Math.max(TIRUPPUR_REFERENCE_ELEVATION_METERS, elevMeters);
}

/**
 * Bilinearly samples a REAL TerrainGrid (elevations in meters ASL).
 * Returns null if no valid REAL grid covers (lat, lon) or corner samples are non-finite.
 */
export function sampleTerrainGridMeters(
  lat: number,
  lon: number,
  grid?: TerrainGrid | null,
): number | null {
  assertValidLatitude(lat);
  assertValidLongitude(lon);

  if (
    !grid ||
    grid.sourceType !== "REAL" ||
    grid.width < 2 ||
    grid.height < 2 ||
    lat < grid.bounds.minLat ||
    lat > grid.bounds.maxLat ||
    lon < grid.bounds.minLon ||
    lon > grid.bounds.maxLon
  ) {
    return null;
  }

  const { bounds, width, height, elevations } = grid;
  const spanLon = bounds.maxLon - bounds.minLon;
  const spanLat = bounds.maxLat - bounds.minLat;
  if (spanLon <= 0 || spanLat <= 0) {
    return null;
  }

  const colFrac = ((lon - bounds.minLon) / spanLon) * (width - 1);
  const rowFrac = ((bounds.maxLat - lat) / spanLat) * (height - 1);

  const c0 = Math.min(width - 1, Math.max(0, Math.floor(colFrac)));
  const c1 = Math.min(width - 1, c0 + 1);
  const r0 = Math.min(height - 1, Math.max(0, Math.floor(rowFrac)));
  const r1 = Math.min(height - 1, r0 + 1);

  const u = colFrac - c0;
  const v = rowFrac - r0;

  const e00 = elevations[r0 * width + c0];
  const e10 = elevations[r0 * width + c1];
  const e01 = elevations[r1 * width + c0];
  const e11 = elevations[r1 * width + c1];

  if (
    !Number.isFinite(e00) ||
    !Number.isFinite(e10) ||
    !Number.isFinite(e01) ||
    !Number.isFinite(e11)
  ) {
    return null;
  }

  const top = e00 * (1 - u) + e10 * u;
  const bottom = e01 * (1 - u) + e11 * u;
  const interpolated = top * (1 - v) + bottom * v;
  if (
    !Number.isFinite(interpolated) ||
    interpolated < MIN_VALID_ELEVATION_METERS ||
    interpolated > MAX_VALID_ELEVATION_METERS
  ) {
    return null;
  }

  return interpolated;
}

export interface TerrainElevationInspection {
  available: boolean;
  elevationMeters: number | null;
  exactElevationMeters: number | null;
  worldY: number | null;
  sourceType: "REAL" | "PROCEDURAL_FALLBACK" | "UNAVAILABLE";
  datasetName?: string;
  nodata: boolean;
}

/**
 * Samples terrain elevation in metres ASL and Three.js world Y without silently
 * substituting synthetic procedural values into a REAL TerrainGrid on NoData or out-of-bounds.
 */
export function inspectTerrainElevation(
  lat: number,
  lon: number,
  grid?: TerrainGrid | null,
  verticalExaggeration: number = activeVerticalExaggeration,
): TerrainElevationInspection {
  assertValidLatitude(lat);
  assertValidLongitude(lon);
  assertValidVerticalExaggeration(verticalExaggeration);

  const targetGrid = grid !== undefined ? grid : activeTerrainGrid;
  if (targetGrid && targetGrid.sourceType === "REAL") {
    const gridMeters = sampleTerrainGridMeters(lat, lon, targetGrid);
    if (gridMeters === null) {
      return {
        available: false,
        elevationMeters: null,
        exactElevationMeters: null,
        worldY: null,
        sourceType: "UNAVAILABLE",
        datasetName: targetGrid.datasetName,
        nodata: true,
      };
    }

    const worldY = elevationMetersToWorldY(gridMeters, verticalExaggeration);
    return {
      available: true,
      elevationMeters: Math.round(worldYToElevationMeters(worldY, verticalExaggeration)),
      exactElevationMeters: gridMeters,
      worldY,
      sourceType: "REAL",
      datasetName: targetGrid.datasetName,
      nodata: false,
    };
  }

  const procMeters = sampleProceduralElevationMeters(lat, lon);
  const worldY = elevationMetersToWorldY(procMeters, verticalExaggeration);
  return {
    available: true,
    elevationMeters: Math.round(worldYToElevationMeters(worldY, verticalExaggeration)),
    exactElevationMeters: procMeters,
    worldY,
    sourceType: "PROCEDURAL_FALLBACK",
    datasetName: targetGrid?.datasetName ?? "Tiruppur Synthetic Topographic Model (Fallback, m ASL)",
    nodata: false,
  };
}

/**
 * Returns authoritative (if active REAL TerrainGrid covers coordinate) or procedural elevation in meters ASL.
 */
export function sampleTiruppurElevationMeters(lat: number, lon: number): number {
  return sampleTerrainGridMeters(lat, lon, activeTerrainGrid) ?? sampleProceduralElevationMeters(lat, lon);
}

/**
 * Topographic elevation sampling in Three.js world Y units.
 * Uses active REAL TerrainGrid when registered; otherwise uses procedural Tiruppur fallback.
 */
export function sampleTiruppurElevation(
  lat: number,
  lon: number,
  verticalExaggeration: number = activeVerticalExaggeration,
): number {
  const elevMeters = sampleTiruppurElevationMeters(lat, lon);
  return elevationMetersToWorldY(elevMeters, verticalExaggeration);
}

/**
 * Returns terrain elevation in rounded meters above sea level (ASL),
 * computed consistently via inverse conversion from Three.js world Y.
 */
export function sampleRealElevationMeters(
  lat: number,
  lon: number,
  verticalExaggeration: number = activeVerticalExaggeration,
): number {
  const elev3D = sampleTiruppurElevation(lat, lon, verticalExaggeration);
  return Math.round(worldYToElevationMeters(elev3D, verticalExaggeration));
}

/**
 * Converts Geographic Latitude/Longitude coordinates to Three.js 3D Vector3 position.
 */
export function geoTo3D(
  lat: number,
  lon: number,
  elevOffset: number = 0,
  verticalExaggeration: number = activeVerticalExaggeration,
): THREE.Vector3 {
  assertValidLatitude(lat);
  assertValidLongitude(lon);
  assertValidWorldCoordinate(elevOffset, "elevOffset");
  const x = (lon - TIRUPPUR_CENTER_LON) * METERS_PER_DEG_LON * WORLD_SCALE;
  const z = -(lat - TIRUPPUR_CENTER_LAT) * METERS_PER_DEG_LAT * WORLD_SCALE;
  const y = sampleTiruppurElevation(lat, lon, verticalExaggeration) + elevOffset;
  return new THREE.Vector3(x === 0 ? 0 : x, y, z === 0 ? 0 : z);
}

/**
 * Converts Three.js 3D (x, z) coordinates back to Geographic (lat, lon).
 */
export function vector3DToGeo(x: number, z: number): { lat: number; lon: number } {
  assertValidWorldCoordinate(x, "X");
  assertValidWorldCoordinate(z, "Z");
  const lon = TIRUPPUR_CENTER_LON + x / (METERS_PER_DEG_LON * WORLD_SCALE);
  const lat = TIRUPPUR_CENTER_LAT - z / (METERS_PER_DEG_LAT * WORLD_SCALE);
  assertValidLatitude(lat);
  assertValidLongitude(lon);
  return { lat, lon };
}

