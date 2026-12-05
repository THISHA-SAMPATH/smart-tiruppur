import type { GeographicBounds, TerrainGrid } from "./types";
import { MAX_VALID_ELEVATION_METERS, MIN_VALID_ELEVATION_METERS } from "../geo/projection";

export interface ParseTerrainGridOptions {
  /**
   * When false (default), any null / NaN / non-finite NoData cell causes validation to fail closed.
   * When true, explicit null/NaN cells are preserved as NaN in the resulting Float32Array
   * so downstream bilinear sampling returns null instead of interpolating across missing data.
   */
  allowNoData?: boolean;
}

export interface TerrainGridValidationSummary {
  width: number;
  height: number;
  cellCount: number;
  validCount: number;
  nodataCount: number;
  minElevation: number;
  maxElevation: number;
  bounds: GeographicBounds;
  sourceType: TerrainGrid["sourceType"];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertValidBounds(rawBounds: unknown): GeographicBounds {
  if (!isPlainObject(rawBounds)) {
    throw new Error("TerrainGrid bounds must be an object");
  }
  const { minLat, maxLat, minLon, maxLon } = rawBounds;
  if (
    typeof minLat !== "number" ||
    typeof maxLat !== "number" ||
    typeof minLon !== "number" ||
    typeof maxLon !== "number" ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLat) ||
    !Number.isFinite(minLon) ||
    !Number.isFinite(maxLon)
  ) {
    throw new Error("TerrainGrid bounds must contain finite numeric coordinates");
  }
  if (minLat < -90 || maxLat > 90 || minLat >= maxLat) {
    throw new RangeError(`Invalid TerrainGrid latitude bounds: [${minLat}, ${maxLat}]`);
  }
  if (minLon < -180 || maxLon > 180 || minLon >= maxLon) {
    throw new RangeError(`Invalid TerrainGrid longitude bounds: [${minLon}, ${maxLon}]`);
  }
  return { minLat, maxLat, minLon, maxLon };
}

/**
 * Validates and normalizes an external/derived REAL TerrainGrid payload whose elevations
 * are stored in metres ASL (orthometric EGM2008 / WGS84), NOT Three.js world-space Y units.
 */
export function parseValidatedTerrainGrid(
  raw: unknown,
  options: ParseTerrainGridOptions = {},
): TerrainGrid {
  const allowNoData = options.allowNoData ?? false;
  if (!isPlainObject(raw)) {
    throw new Error("TerrainGrid payload must be a JSON object");
  }

  if (raw.sourceType !== "REAL") {
    throw new Error(`Expected REAL TerrainGrid sourceType, got ${String(raw.sourceType)}`);
  }

  const width = raw.width;
  const height = raw.height;
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 2 ||
    height < 2
  ) {
    throw new Error(`TerrainGrid width and height must be integers >= 2 (got ${String(width)}x${String(height)})`);
  }

  const bounds = assertValidBounds(raw.bounds);

  const metadata = isPlainObject(raw.metadata) ? raw.metadata : undefined;
  if (!metadata || metadata.verticalUnits !== "meters_asl") {
    throw new Error(
      `TerrainGrid metadata.verticalUnits must be "meters_asl" (got ${String(metadata?.verticalUnits)})`,
    );
  }

  const rawElevations = raw.elevations;
  const isFloat32 = rawElevations instanceof Float32Array;
  if (!Array.isArray(rawElevations) && !isFloat32) {
    throw new Error("TerrainGrid elevations must be an Array or Float32Array");
  }

  const expectedLen = width * height;
  if (rawElevations.length !== expectedLen) {
    throw new Error(
      `TerrainGrid elevations length mismatch: expected ${expectedLen}, got ${rawElevations.length}`,
    );
  }

  const elevations = new Float32Array(expectedLen);
  let validCount = 0;
  let nodataCount = 0;
  let observedMin = Infinity;
  let observedMax = -Infinity;

  for (let i = 0; i < expectedLen; i++) {
    const cell = rawElevations[i];
    if (cell === null || cell === undefined || (typeof cell === "number" && !Number.isFinite(cell))) {
      if (!allowNoData) {
        throw new Error(`TerrainGrid contains NoData/non-finite value at cell index ${i}`);
      }
      // Explicitly encode missing values as NaN so Float32Array never coerces null -> 0.
      elevations[i] = Number.NaN;
      nodataCount++;
      continue;
    }

    if (typeof cell !== "number") {
      throw new Error(`TerrainGrid cell ${i} has invalid type ${typeof cell}`);
    }

    if (cell < MIN_VALID_ELEVATION_METERS || cell > MAX_VALID_ELEVATION_METERS) {
      throw new RangeError(
        `TerrainGrid cell ${i} elevation ${cell} m ASL is outside valid range [${MIN_VALID_ELEVATION_METERS}, ${MAX_VALID_ELEVATION_METERS}]`,
      );
    }

    elevations[i] = cell;
    validCount++;
    if (cell < observedMin) observedMin = cell;
    if (cell > observedMax) observedMax = cell;
  }

  if (validCount === 0) {
    throw new Error("TerrainGrid contains zero valid elevation cells");
  }

  const declaredMin = raw.minElevation;
  const declaredMax = raw.maxElevation;
  if (
    typeof declaredMin !== "number" ||
    typeof declaredMax !== "number" ||
    !Number.isFinite(declaredMin) ||
    !Number.isFinite(declaredMax)
  ) {
    throw new Error("TerrainGrid minElevation and maxElevation must be finite numbers");
  }

  // Float32 representation + rounding tolerance (0.02 m)
  if (Math.abs(declaredMin - observedMin) > 0.02 || Math.abs(declaredMax - observedMax) > 0.02) {
    throw new Error(
      `TerrainGrid declared elevation bounds (${declaredMin}..${declaredMax}) do not match data (${observedMin}..${observedMax})`,
    );
  }

  return {
    width,
    height,
    elevations,
    minElevation: declaredMin,
    maxElevation: declaredMax,
    bounds,
    sourceType: "REAL",
    datasetName: typeof raw.datasetName === "string" ? raw.datasetName : undefined,
    metadata: {
      ...metadata,
      validatedNodataCount: nodataCount,
      validatedValidCount: validCount,
    },
  };
}

/**
 * Checks whether a TerrainGrid covers a target geographic bounding box completely.
 */
export function terrainGridCoversBounds(
  grid: Pick<TerrainGrid, "bounds">,
  target: GeographicBounds,
  toleranceDeg = 1e-9,
): boolean {
  return (
    grid.bounds.minLat <= target.minLat + toleranceDeg &&
    grid.bounds.maxLat >= target.maxLat - toleranceDeg &&
    grid.bounds.minLon <= target.minLon + toleranceDeg &&
    grid.bounds.maxLon >= target.maxLon - toleranceDeg
  );
}

/**
 * Summarizes elevation cell counts and range for a validated TerrainGrid.
 */
export function summarizeTerrainGrid(grid: TerrainGrid): TerrainGridValidationSummary {
  const cellCount = grid.width * grid.height;
  let validCount = 0;
  let nodataCount = 0;
  let minElevation = Infinity;
  let maxElevation = -Infinity;

  for (let i = 0; i < grid.elevations.length; i++) {
    const val = grid.elevations[i];
    if (typeof val !== "number" || !Number.isFinite(val)) {
      nodataCount++;
      continue;
    }
    validCount++;
    if (val < minElevation) minElevation = val;
    if (val > maxElevation) maxElevation = val;
  }

  return {
    width: grid.width,
    height: grid.height,
    cellCount,
    validCount,
    nodataCount,
    minElevation: validCount > 0 ? minElevation : Number.NaN,
    maxElevation: validCount > 0 ? maxElevation : Number.NaN,
    bounds: grid.bounds,
    sourceType: grid.sourceType,
  };
}
