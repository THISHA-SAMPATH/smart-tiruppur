import type {
  CgwbBaseline,
  GroundwaterAssessment,
  GroundwaterProvenance,
  GroundwaterRisk,
  GroundwaterSimulation,
  GroundwaterZone,
} from "./types";
import {
  CGWB_TIRUPPUR_FIRKAS,
  getFallbackGroundwaterZones,
} from "./groundwater/firka-registry";
import {
  DEFAULT_MAX_UPSTREAM_RESPONSE_BYTES,
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  fetchSafeUpstreamJson,
  isValidUpstreamSafeId,
  resolveSafeUpstreamBaseUrl,
  type SafeUpstreamFetchResult,
} from "./upstream-proxy";
import type { ServerServiceResult } from "./ledger-proxy";
import { buildCanonicalProvenance } from "./provenance/adapters";
import type { CanonicalProvenance } from "./provenance/types";
import { calculateGroundwaterDataCompleteness } from "./groundwater/firka-registry";

export const GROUNDWATER_ALLOWED_ROLES = [
  "ADMIN",
  "REGULATOR",
  "GROUNDWATER_OFFICER",
] as const;

export const MIN_EXTRACTION_MULTIPLIER = 0.1;
export const MAX_EXTRACTION_MULTIPLIER = 5.0;
export const MAX_BATCH_ZONE_IDS = CGWB_TIRUPPUR_FIRKAS.length;
export const MAX_BATCH_CONCURRENCY = 5;

const KNOWN_GROUNDWATER_ZONE_IDS = new Set<string>(
  CGWB_TIRUPPUR_FIRKAS.map((firka) => firka.zone_id),
);

export function isKnownGroundwaterZoneId(zoneId: string): boolean {
  return KNOWN_GROUNDWATER_ZONE_IDS.has(zoneId);
}

const VALID_GROUNDWATER_RISKS = new Set<GroundwaterRisk>([
  "Safe",
  "Semi Critical",
  "Critical",
  "Over Exploited",
]);

const GROUNDWATER_PROVENANCE_LIMITATION =
  "The groundwater response schema carries no per-reading sensor timestamps or piezometer station identifiers; source identity and validation are not established unless supplied by the upstream provenance metadata.";

function sanitizeJsonMetadata(value: unknown, depth = 0): unknown {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return value.length <= 2048 ? value : undefined;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (depth >= 4) return undefined;
  if (Array.isArray(value)) {
    return value.slice(0, 100).flatMap((item) => {
      const safe = sanitizeJsonMetadata(item, depth + 1);
      return safe === undefined ? [] : [safe];
    });
  }
  if (!isPlainRecord(value)) return undefined;
  const clean: Record<string, unknown> = Object.create(null);
  for (const [key, item] of Object.entries(value).slice(0, 100)) {
    if (key.length === 0 || key.length > 128 || key === "__proto__") continue;
    const safe = sanitizeJsonMetadata(item, depth + 1);
    if (safe !== undefined) clean[key] = safe;
  }
  return clean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function asNonEmptyString(value: unknown, maxLen = 128): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function hasKnownUpstreamProvenance(raw: Record<string, unknown>): boolean {
  if (!isPlainRecord(raw.provenance)) return false;
  return (
    raw.provenance.source === "external_groundwater_service" ||
    raw.provenance.source === "local_cgwb_baseline"
  );
}

function validateGroundwaterProvenance(raw: unknown): GroundwaterProvenance {
  const safeRecord = isPlainRecord(raw)
    ? (sanitizeJsonMetadata(raw) as Record<string, unknown> | undefined) ?? {}
    : {};
  const upstreamMetadata: Record<string, unknown> = Object.create(null);
  for (const [key, value] of Object.entries(safeRecord)) {
    if (key !== "source") {
      upstreamMetadata[key] = value;
    }
  }
  return {
    source: asNonEmptyString(safeRecord.source, 128),
    // The validated proxy schema has neither per-reading timestamps nor station ids.
    has_live_observation_timestamps: false,
    has_station_provenance: false,
    limitation: GROUNDWATER_PROVENANCE_LIMITATION,
    ...(Object.keys(upstreamMetadata).length > 0 ? { upstream_metadata: upstreamMetadata } : {}),
  };
}

function aggregateGroundwaterProvenance(
  assessments: Record<string, GroundwaterAssessment>,
): GroundwaterProvenance {
  const provenances = Object.values(assessments).flatMap((assessment) =>
    assessment.provenance ? [assessment.provenance] : [],
  );
  if (provenances.length === 0) {
    return {
      source: null,
      has_live_observation_timestamps: null,
      has_station_provenance: null,
      limitation: GROUNDWATER_PROVENANCE_LIMITATION,
    };
  }
  const first = provenances[0];
  if (provenances.every((item) => JSON.stringify(item) === JSON.stringify(first))) return first;
  return {
    source: null,
    has_live_observation_timestamps: false,
    has_station_provenance: false,
    limitation: GROUNDWATER_PROVENANCE_LIMITATION,
    upstream_metadata: { sources: provenances },
  };
}

function buildZoneCanonicalProvenance(knownSource: boolean): CanonicalProvenance {
  return buildCanonicalProvenance({
    outputProvenance: knownSource ? "OPEN_DATA" : "UNAVAILABLE",
    inputProvenance: knownSource ? "OPEN_DATA_GEOMETRY" : "UNAVAILABLE",
    measurementAvailability: knownSource ? "METADATA_ONLY" : "UNAVAILABLE",
    sources: knownSource
      ? [
          {
            name: "Upstream groundwater zone metadata",
            hasTelemetryReadings: false,
            caveats: [GROUNDWATER_PROVENANCE_LIMITATION],
          },
        ]
      : [],
    uncertainty: { supported: false, basis: "UNAVAILABLE" },
    timestamp: null,
  });
}

function buildAssessmentCanonicalProvenance(knownSource: boolean): CanonicalProvenance {
  return buildCanonicalProvenance({
    outputProvenance: knownSource ? "MODELLED" : "UNAVAILABLE",
    inputProvenance: knownSource ? "HISTORICAL_ASSESSMENT" : "UNAVAILABLE",
    measurementAvailability: "UNAVAILABLE",
    sources: knownSource
      ? [
          {
            name: "CGWB 2024 FIRKA groundwater baseline and upstream assessment",
            hasTelemetryReadings: false,
            caveats: [GROUNDWATER_PROVENANCE_LIMITATION],
          },
        ]
      : [],
    methodology: knownSource
      ? {
          name: "Upstream groundwater extraction stress assessment",
          isValidatedAgainstObservations: null,
          limitations: [GROUNDWATER_PROVENANCE_LIMITATION],
        }
      : null,
    uncertainty: { supported: false, basis: "UNAVAILABLE" },
    timestamp: null,
  });
}

export function resolveUpstreamGroundwaterBaseUrl(): string | null {
  return resolveSafeUpstreamBaseUrl({
    envKeys: ["GROUNDWATER_INTERNAL_URL"],
    prodDefaultUrl: null,
    devDefaultUrl: "http://localhost:8002",
    allowedHostsEnvKey: "GROUNDWATER_ALLOWED_HOSTS",
  });
}

function getOptionalGroundwaterBearerToken(): string | null {
  const raw = process.env.GROUNDWATER_INTERNAL_TOKEN;
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

export function parseExtractionMultiplier(
  raw: string | null,
): { ok: true; value: number } | { ok: false; error: string } {
  if (raw === null || raw.trim().length === 0) {
    return { ok: true, value: 1.0 };
  }
  const trimmed = raw.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return {
      ok: false,
      error: `extraction_multiplier must be a finite number between ${MIN_EXTRACTION_MULTIPLIER} and ${MAX_EXTRACTION_MULTIPLIER}.`,
    };
  }
  const parsed = Number(trimmed);
  if (
    !Number.isFinite(parsed) ||
    parsed < MIN_EXTRACTION_MULTIPLIER ||
    parsed > MAX_EXTRACTION_MULTIPLIER
  ) {
    return {
      ok: false,
      error: `extraction_multiplier must be between ${MIN_EXTRACTION_MULTIPLIER} and ${MAX_EXTRACTION_MULTIPLIER}.`,
    };
  }
  return { ok: true, value: parsed };
}

export function validateGroundwaterZone(raw: unknown): GroundwaterZone | null {
  if (!isPlainRecord(raw)) return null;
  const zone_id = asNonEmptyString(raw.zone_id, 64);
  const name = asNonEmptyString(raw.name, 128);
  const assessment_year = asFiniteNumber(raw.assessment_year);
  const num_piezometers = asFiniteNumber(raw.num_piezometers);

  if (
    !zone_id ||
    !isValidUpstreamSafeId(zone_id) ||
    !name ||
    assessment_year === null ||
    !Number.isInteger(assessment_year) ||
    assessment_year < 1990 ||
    assessment_year > 2100 ||
    num_piezometers === null ||
    !Number.isInteger(num_piezometers) ||
    num_piezometers < 0 ||
    num_piezometers > 1000
  ) {
    return null;
  }

  return {
    zone_id,
    name,
    assessment_year,
    num_piezometers,
    provenance: validateGroundwaterProvenance(raw.provenance),
    canonicalProvenance: buildZoneCanonicalProvenance(hasKnownUpstreamProvenance(raw)),
  };
}

export function validateGroundwaterZoneArray(raw: unknown): GroundwaterZone[] | null {
  if (!Array.isArray(raw) || raw.length > 200) return null;
  const zones: GroundwaterZone[] = [];
  for (const item of raw) {
    const valid = validateGroundwaterZone(item);
    if (!valid) return null;
    zones.push(valid);
  }
  return zones;
}

function validateCgwbBaseline(raw: unknown): CgwbBaseline | null {
  if (!isPlainRecord(raw)) return null;
  const annual = asFiniteNumber(raw.annual_extractable_resource_ham);
  const total = asFiniteNumber(raw.total_extraction_ham);
  const stage = asFiniteNumber(raw.stage_percent);
  const category = raw.category;

  if (
    annual === null ||
    annual < 0 ||
    total === null ||
    total < 0 ||
    stage === null ||
    stage < 0 ||
    typeof category !== "string" ||
    !VALID_GROUNDWATER_RISKS.has(category as GroundwaterRisk)
  ) {
    return null;
  }

  return {
    annual_extractable_resource_ham: annual,
    total_extraction_ham: total,
    stage_percent: stage,
    category: category as GroundwaterRisk,
  };
}

function validateGroundwaterSimulation(raw: unknown): GroundwaterSimulation | null {
  if (!isPlainRecord(raw)) return null;
  if (raw.status !== "assessed") return null;

  const estimated_extraction_ham = asFiniteNumber(raw.estimated_extraction_ham);
  const resource_ham = asFiniteNumber(raw.resource_ham);
  const estimated_stage_percent = asFiniteNumber(raw.estimated_stage_percent);
  const confidence = raw.confidence === undefined || raw.confidence === null
    ? null
    : asFiniteNumber(raw.confidence);
  const risk = raw.risk;
  const valid_observations = asFiniteNumber(raw.valid_observations);
  const total_observations = asFiniteNumber(raw.total_observations);

  if (
    estimated_extraction_ham === null ||
    estimated_extraction_ham < 0 ||
    resource_ham === null ||
    resource_ham < 0 ||
    estimated_stage_percent === null ||
    estimated_stage_percent < 0 ||
    (raw.confidence !== undefined && raw.confidence !== null && confidence === null) ||
    (confidence !== null && (confidence < 0 || confidence > 1)) ||
    typeof risk !== "string" ||
    !VALID_GROUNDWATER_RISKS.has(risk as GroundwaterRisk) ||
    valid_observations === null ||
    !Number.isInteger(valid_observations) ||
    valid_observations < 0 ||
    total_observations === null ||
    !Number.isInteger(total_observations) ||
    total_observations < 0 ||
    total_observations > 200 ||
    !Array.isArray(raw.observations) ||
    raw.observations.length > 200 ||
    raw.observations.length !== total_observations
  ) {
    return null;
  }

  const observations: Array<number | null> = [];
  for (const obs of raw.observations) {
    if (obs === null) {
      observations.push(null);
    } else {
      const n = asFiniteNumber(obs);
      if (n === null) return null;
      observations.push(n);
    }
  }

  const actual_valid_observations = observations.filter((obs) => obs !== null).length;
  if (actual_valid_observations !== valid_observations) return null;

  return {
    status: "assessed",
    estimated_extraction_ham,
    resource_ham,
    estimated_stage_percent,
    confidence,
    data_completeness: calculateGroundwaterDataCompleteness(
      actual_valid_observations,
      observations.length,
    ),
    risk: risk as GroundwaterRisk,
    observations,
    valid_observations,
    total_observations,
  };
}

export function validateGroundwaterAssessment(
  raw: unknown,
  expectedZoneId?: string,
): GroundwaterAssessment | null {
  const baseZone = validateGroundwaterZone(raw);
  if (!baseZone || !isPlainRecord(raw)) return null;
  if (expectedZoneId && baseZone.zone_id !== expectedZoneId) {
    return null;
  }

  const cgwb_baseline = validateCgwbBaseline(raw.cgwb_baseline);
  const simulation = validateGroundwaterSimulation(raw.simulation);
  if (!cgwb_baseline || !simulation) return null;

  return {
    ...baseZone,
    cgwb_baseline,
    simulation,
    provenance: validateGroundwaterProvenance(raw.provenance),
    canonicalProvenance: buildAssessmentCanonicalProvenance(hasKnownUpstreamProvenance(raw)),
  };
}

export async function proxyGroundwaterGetZones(
  fetchFn: typeof fetch = fetch,
): Promise<SafeUpstreamFetchResult<GroundwaterZone[]>> {
  return fetchSafeUpstreamJson({
    serviceLabel: "groundwater",
    baseUrl: resolveUpstreamGroundwaterBaseUrl(),
    pathAndQuery: "/zones",
    method: "GET",
    bearerToken: getOptionalGroundwaterBearerToken(),
    timeoutMs: DEFAULT_UPSTREAM_TIMEOUT_MS,
    maxBytes: DEFAULT_MAX_UPSTREAM_RESPONSE_BYTES,
    validate: validateGroundwaterZoneArray,
    fetchFn,
  });
}

export async function proxyGroundwaterGetAssessment(
  zoneId: string,
  extractionMultiplier: number,
  fetchFn: typeof fetch = fetch,
): Promise<SafeUpstreamFetchResult<GroundwaterAssessment>> {
  const params = new URLSearchParams({
    extraction_multiplier: String(extractionMultiplier),
  });
  return fetchSafeUpstreamJson({
    serviceLabel: "groundwater",
    baseUrl: resolveUpstreamGroundwaterBaseUrl(),
    pathAndQuery: `/zones/${encodeURIComponent(zoneId)}/assess?${params.toString()}`,
    method: "GET",
    bearerToken: getOptionalGroundwaterBearerToken(),
    passthroughErrorStatuses: [404],
    timeoutMs: DEFAULT_UPSTREAM_TIMEOUT_MS,
    maxBytes: DEFAULT_MAX_UPSTREAM_RESPONSE_BYTES,
    validate: (raw) => validateGroundwaterAssessment(raw, zoneId),
    fetchFn,
  });
}

export async function proxyGroundwaterBatchAssessments(
  zoneIds: readonly string[],
  extractionMultiplier: number,
  fetchFn: typeof fetch = fetch,
): Promise<{
  assessments: Record<string, GroundwaterAssessment>;
  partialErrors: number;
  status: number;
  error?: string;
  provenance: GroundwaterProvenance;
}> {
  const baseUrl = resolveUpstreamGroundwaterBaseUrl();
  if (!baseUrl) {
    return {
      assessments: {},
      partialErrors: zoneIds.length,
      status: 503,
      error: "Upstream groundwater service is unavailable or misconfigured.",
      provenance: {
        source: null,
        has_live_observation_timestamps: null,
        has_station_provenance: null,
        limitation: GROUNDWATER_PROVENANCE_LIMITATION,
      },
    };
  }

  const assessments: Record<string, GroundwaterAssessment> = {};
  let partialErrors = 0;
  let lastErrorStatus = 502;
  let lastErrorMsg = "Upstream groundwater service is unavailable.";

  // Bound server-side fan-out concurrency to MAX_BATCH_CONCURRENCY zones at a time
  for (let i = 0; i < zoneIds.length; i += MAX_BATCH_CONCURRENCY) {
    const chunk = zoneIds.slice(i, i + MAX_BATCH_CONCURRENCY);
    const results = await Promise.all(
      chunk.map(async (zoneId) => ({
        zoneId,
        res: await proxyGroundwaterGetAssessment(zoneId, extractionMultiplier, fetchFn),
      })),
    );
    for (const item of results) {
      if (item.res.ok) {
        assessments[item.zoneId] = item.res.data;
      } else {
        partialErrors += 1;
        lastErrorStatus = item.res.status;
        lastErrorMsg = item.res.error;
      }
    }
  }

  if (Object.keys(assessments).length === 0) {
    return {
      assessments: {},
      partialErrors,
      status: lastErrorStatus,
      error: lastErrorMsg,
      provenance: {
        source: null,
        has_live_observation_timestamps: null,
        has_station_provenance: null,
        limitation: GROUNDWATER_PROVENANCE_LIMITATION,
      },
    };
  }

  return {
    assessments,
    partialErrors,
    status: 200,
    provenance: aggregateGroundwaterProvenance(assessments),
  };
}

export function getKnownGroundwaterZoneIds(): string[] {
  return CGWB_TIRUPPUR_FIRKAS.map((f) => f.zone_id);
}

export async function fetchServerGroundwaterZones(): Promise<
  ServerServiceResult<GroundwaterZone[]>
> {
  const res = await proxyGroundwaterGetZones();
  if (res.ok && res.data.length > 0) {
    return {
      data: res.data,
      stale: false,
      error: null,
      fetchedAt: new Date().toISOString(),
    };
  }
  return {
    data: getFallbackGroundwaterZones(),
    stale: true,
    error: res.ok ? "Upstream groundwater service returned no zones." : res.error,
    fetchedAt: new Date().toISOString(),
  };
}
