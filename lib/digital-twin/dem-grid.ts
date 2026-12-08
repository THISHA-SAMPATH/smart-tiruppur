import type { GeographicBounds, TerrainGrid, TerrainSourceType } from "./types";
import type { CanonicalProvenance } from "../provenance/types";
import { buildCanonicalProvenance } from "../provenance/adapters";
import {
  MAX_VALID_ELEVATION_METERS,
  MIN_VALID_ELEVATION_METERS,
  vector3DToGeo,
} from "../geo/projection";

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

export interface TerrainSourceSummary {
  sourceType: TerrainSourceType;
  badgeType: "OPEN_DATA" | "SIMULATED";
  shortLabel: string;
  datasetName: string;
  resolutionLabel: string;
  surfaceModelLabel: string;
  verticalDatumLabel: string;
  limitation: string;
  nodataCount: number;
  canonicalProvenance?: CanonicalProvenance;
}

export function describeTerrainSource(grid?: TerrainGrid | null): TerrainSourceSummary {
  if (grid && grid.sourceType === "REAL") {
    const arcSec = grid.metadata?.gridResolutionArcSec;
    const spacingLat = grid.metadata?.approxGroundSpacingMeters?.northSouth;
    const resLabel =
      typeof arcSec === "number" && typeof spacingLat === "number"
        ? `${arcSec}-arc-sec (~${Math.round(spacingLat)} m)`
        : "3-arc-sec (~92 m)";
    const datasetName =
      grid.datasetName || "Copernicus DEM GLO-30 (Tiruppur Basin 3-arc-sec Grid, m ASL)";
    const limitation =
      "Copernicus GLO-30 is a radar Digital Surface Model (includes buildings and tree canopy, not a bare-earth DTM or surveyed benchmark).";
    return {
      sourceType: "REAL",
      badgeType: "OPEN_DATA",
      shortLabel: `Copernicus GLO-30 DSM (${resLabel})`,
      datasetName,
      resolutionLabel: resLabel,
      surfaceModelLabel: "Digital Surface Model (DSM)",
      verticalDatumLabel: String(grid.metadata?.verticalDatum || "EPSG:3855 (EGM2008 m ASL)"),
      limitation,
      nodataCount: Number(grid.metadata?.validatedNodataCount ?? grid.metadata?.nodataCount ?? 0),
      canonicalProvenance: buildCanonicalProvenance({
        outputProvenance: "OPEN_DATA",
        inputProvenance: "OPEN_DATA_GEOMETRY",
        measurementAvailability: "AVAILABLE",
        sources: [
          {
            name: datasetName,
            authority: "ESA / Copernicus",
            datasetStage: "validated_raster_grid",
            spatialResolutionMeters: typeof spacingLat === "number" ? Math.round(spacingLat) : 92,
            observedAt: null,
            hasTelemetryReadings: false,
            caveats: [limitation],
          },
        ],
        methodology: {
          name: "Copernicus GLO-30 DSM Grid Elevation Sampling",
          version: "COP-DEM_GLO-30-DGED",
          isValidatedAgainstObservations: null,
          assumptions: ["Grid elevations referenced to EGM2008 m ASL."],
          limitations: [limitation],
        },
        uncertainty: {
          supported: false,
          basis: "UNAVAILABLE",
          note: "Global DSM error variance is not computed against local field surveys.",
        },
      }),
    };
  }

  const fallbackDatasetName =
    grid?.datasetName || "Tiruppur Synthetic Topographic Model (Fallback, m ASL)";
  const fallbackLimitation =
    "Procedural fallback is synthetic simulated elevation, not Copernicus DEM open-data or surveyed measurements.";
  return {
    sourceType: "PROCEDURAL_FALLBACK",
    badgeType: "SIMULATED",
    shortLabel: "Synthetic Procedural Fallback",
    datasetName: fallbackDatasetName,
    resolutionLabel: "Mathematical fallback surface",
    surfaceModelLabel: "Synthetic Procedural Fallback (Not a real DEM)",
    verticalDatumLabel: "Nominal 288 m local fallback datum",
    limitation: fallbackLimitation,
    nodataCount: 0,
    canonicalProvenance: buildCanonicalProvenance({
      outputProvenance: "SIMULATED",
      inputProvenance: "SYNTHETIC_DEMO",
      measurementAvailability: "UNAVAILABLE",
      sources: [
        {
          name: fallbackDatasetName,
          authority: null,
          datasetStage: "procedural_fallback",
          spatialResolutionMeters: null,
          observedAt: null,
          hasTelemetryReadings: false,
          caveats: [fallbackLimitation],
        },
      ],
      uncertainty: { supported: false, basis: "UNVALIDATED_SYNTHETIC" },
    }),
  };
}

let cachedRealTerrainGrid: TerrainGrid | null = null;
let cachedRealTerrainGridPromise: Promise<TerrainGrid | null> | null = null;

export function clearCachedRealTerrainGrid(): void {
  cachedRealTerrainGrid = null;
  cachedRealTerrainGridPromise = null;
}

export function getCachedRealTerrainGrid(): TerrainGrid | null {
  return cachedRealTerrainGrid;
}

export interface LoadRealTerrainGridOptions {
  endpoint?: string;
  fetcher?: typeof fetch;
  forceReload?: boolean;
  allowNoData?: boolean;
  requiredBounds?: GeographicBounds;
}

function getDefaultTiruppurCanvasBounds(): GeographicBounds {
  const sw = vector3DToGeo(-70, 70);
  const ne = vector3DToGeo(70, -70);
  return { minLat: sw.lat, maxLat: ne.lat, minLon: sw.lon, maxLon: ne.lon };
}

/**
 * Loads, validates, and caches the validated Copernicus GLO-30 TerrainGrid once per session
 * so repeated renders and mode switches avoid re-fetching or re-parsing the DEM payload.
 * Returns null cleanly when unavailable so callers can enter an explicit fallback policy.
 */
export async function loadRealTiruppurTerrainGrid(
  options: LoadRealTerrainGridOptions = {},
): Promise<TerrainGrid | null> {
  const endpoint = options.endpoint ?? "/api/terrain/dem";
  const fetcher = options.fetcher ?? globalThis.fetch;

  if (!options.forceReload) {
    if (cachedRealTerrainGrid) {
      return cachedRealTerrainGrid;
    }
    if (cachedRealTerrainGridPromise) {
      return cachedRealTerrainGridPromise;
    }
  }

  if (typeof fetcher !== "function") {
    return null;
  }

  const requiredBounds = options.requiredBounds ?? getDefaultTiruppurCanvasBounds();

  let currentPromise: Promise<TerrainGrid | null> | null = null;
  const runLoad = async (): Promise<TerrainGrid | null> => {
    try {
      const response = await fetcher(endpoint, { credentials: "same-origin" });
      if (!response.ok) {
        return null;
      }
      const payload = await response.json();
      const validated = parseValidatedTerrainGrid(payload, {
        allowNoData: options.allowNoData ?? false,
      });
      if (!terrainGridCoversBounds(validated, requiredBounds)) {
        return null;
      }
      cachedRealTerrainGrid = validated;
      return validated;
    } catch {
      return null;
    } finally {
      if (cachedRealTerrainGridPromise === currentPromise) {
        cachedRealTerrainGridPromise = null;
      }
    }
  };

  currentPromise = runLoad();
  cachedRealTerrainGridPromise = currentPromise;
  return currentPromise;
}
