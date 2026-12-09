import { INDUSTRIAL_OUTFALLS, INDUSTRIAL_UNITS_GEO } from "@/lib/digital-twin/industrial";
import { ENVIRONMENTAL_SENSOR_REGISTRY } from "@/lib/digital-twin/sensors";
import type { CanonicalOutputProvenance, CanonicalProvenance } from "@/lib/provenance/types";
import { buildCanonicalProvenance, normalizeOutputProvenance } from "@/lib/provenance/adapters";
import { parseStrictIsoTimestamp } from "@/lib/provenance/timestamps";

export type RiverPoint = [number, number]; // longitude, latitude
export type AttributionProvenance = CanonicalOutputProvenance;

export interface RiverSegment {
  id: string;
  from: RiverPoint;
  to: RiverPoint;
  lengthMeters: number;
  downstream: string | null;
}

export interface Candidate {
  unitId: string;
  unitName: string;
  score: number;
  distanceMeters: number;
  travelTimeHours: number;
  breakdown: {
    distance: number;
    timing: number | null;
    load: number | null;
    complaints: number | null;
  };
  confidence: number | null;
  provenance: AttributionProvenance;
  observedAt: string | null;
  isVerifiedCausalProof: false;
  caveat: string;
}

export interface AttributionStationInput {
  sensor_id: string;
  name: string;
  lat: number;
  lon: number;
  measurementsAvailable?: boolean;
  sourceType?: AttributionProvenance | string;
  authority?: string | null;
  license?: string | null;
}

export interface AttributionSourceRecord {
  name: string;
  authority: string | null;
  license: string | null;
  hasTelemetryReadings: boolean;
}

export interface UpstreamRankingResponse {
  status: "AVAILABLE" | "SIMULATED" | "UNAVAILABLE";
  provenance: AttributionProvenance;
  inputBasis: string;
  method: string;
  observedAt: string | null;
  candidates: Candidate[];
  sourceAttribution: AttributionSourceRecord[];
  canonicalProvenance: CanonicalProvenance;
}

export interface RankUpstreamSourcesOptions {
  allowSyntheticInputs?: boolean;
  station?: AttributionStationInput | null;
  sourceTimestamps?: Record<string, string>;
}

export const DEFAULT_FLOW_VELOCITY_MPS = 0.25;
export const FLOW_VELOCITY_UNCERTAINTY = "±50%; uncalibrated heuristic velocity assumption";

const distance = (a: RiverPoint, b: RiverPoint) => {
  const r = 6371000;
  const p = Math.PI / 180;
  const dLat = (b[1] - a[1]) * p;
  const dLon = (b[0] - a[0]) * p;
  const x = dLon * Math.cos(((a[1] + b[1]) * p) / 2);
  return r * Math.hypot(dLat, x);
};

export function buildRiverGraph(geojson: {
  features?: Array<{ geometry?: { type?: string; coordinates?: RiverPoint[] }; properties?: { id?: string | number } }>;
}): RiverSegment[] {
  const segments: RiverSegment[] = [];
  geojson.features?.forEach((feature, featureIndex) => {
    if (feature.geometry?.type !== "LineString") return;
    const points = feature.geometry.coordinates || [];
    for (let i = 1; i < points.length; i++) {
      segments.push({
        id: `${feature.properties?.id ?? featureIndex}-${i - 1}`,
        from: points[i - 1],
        to: points[i],
        lengthMeters: distance(points[i - 1], points[i]),
        downstream: null,
      });
    }
  });
  return segments.map((segment) => ({
    ...segment,
    downstream:
      segments.find((other) => other.id !== segment.id && distance(segment.to, other.from) < 15)?.id ?? null,
  }));
}

function nearest(point: RiverPoint, segments: RiverSegment[]) {
  return segments.reduce(
    (best, segment) => {
      const d = Math.min(distance(point, segment.from), distance(point, segment.to));
      return d < best.d ? { segment, d } : { segment: best.segment, d: best.d };
    },
    { segment: segments[0], d: Infinity },
  );
}

function parseOptionalTimestampMs(value?: string | null): number | null {
  if (!value) return null;
  return parseStrictIsoTimestamp(value)?.epochMs ?? null;
}

/**
 * Ranks upstream industrial candidate units using river-segment snap distance,
 * relative outfall load proxy, and (only when both observation & source release
 * timestamps are genuinely supplied) temporal travel-time compatibility.
 *
 * - Never fabricates missing timestamps (`observedAt` defaults to `null`).
 * - Never fabricates fixed `confidence` scores (`confidence` stays `null` without empirical error calibration).
 * - Fails closed unless verified measured station inputs exist or `allowSyntheticInputs: true` is passed.
 */
export function rankUpstreamSources(
  graph: RiverSegment[],
  stationId: string,
  observedAt: string | null = null,
  velocityMps = DEFAULT_FLOW_VELOCITY_MPS,
  options: RankUpstreamSourcesOptions = {},
): Candidate[] {
  if (!graph.length || !Number.isFinite(velocityMps) || velocityMps <= 0) return [];

  const allowSynthetic = options.allowSyntheticInputs === true;
  const providedStation = options.station ?? null;
  const syntheticStation = allowSynthetic
    ? ENVIRONMENTAL_SENSOR_REGISTRY.find((sensor) => sensor.sensor_id === stationId) ?? null
    : null;

  const activeStation =
    providedStation &&
    providedStation.measurementsAvailable === true &&
    normalizeOutputProvenance(providedStation.sourceType ?? "MEASURED") !== "SIMULATED"
      ? providedStation
      : allowSynthetic
        ? providedStation ?? syntheticStation
        : null;

  if (!activeStation) {
    return [];
  }

  const normalizedObservedMs = parseOptionalTimestampMs(observedAt);
  const normalizedObservedAt =
    normalizedObservedMs !== null ? new Date(normalizedObservedMs).toISOString() : null;
  const stationHasMeasuredTelemetry =
    providedStation?.measurementsAvailable === true && !allowSynthetic;
  const provenance: AttributionProvenance = stationHasMeasuredTelemetry
    ? "MODELLED"
    : allowSynthetic
      ? "SIMULATED"
      : "UNAVAILABLE";
  if (provenance === "UNAVAILABLE") {
    return [];
  }
  const stationSnap = nearest([activeStation.lon, activeStation.lat], graph);
  const maxLoadProduct = Math.max(
    ...INDUSTRIAL_OUTFALLS.map((item) => item.flow_rate * item.concentration),
  );

  const candidates: Candidate[] = [];
  for (const outfall of INDUSTRIAL_OUTFALLS) {
    const unit = INDUSTRIAL_UNITS_GEO.find((item) => item.unit_id === outfall.unit_id);
    if (!unit) continue;

    const sourceSnap = nearest([outfall.lon, outfall.lat], graph);
    const directMeters = distance(sourceSnap.segment.to, stationSnap.segment.from);
    const totalDistanceMeters = sourceSnap.d + directMeters;
    const travelHours = (sourceSnap.segment.lengthMeters + directMeters) / velocityMps / 3600;
    const distanceScore = Math.exp(-totalDistanceMeters / 10000);
    const load = Math.min(1, (outfall.flow_rate * outfall.concentration) / maxLoadProduct);

    const dischargeMs = parseOptionalTimestampMs(options.sourceTimestamps?.[unit.unit_id]);
    const timingScore =
      normalizedObservedMs !== null && dischargeMs !== null
        ? Math.exp(-Math.abs((normalizedObservedMs - dischargeMs) / 36e5 - travelHours) / 24)
        : null;

    const rawScore =
      timingScore !== null
        ? 0.45 * distanceScore + 0.25 * timingScore + 0.3 * load
        : (0.45 * distanceScore + 0.3 * load) / 0.75;

    candidates.push({
      unitId: unit.unit_id,
      unitName: unit.name,
      score: Number(rawScore.toFixed(3)),
      distanceMeters: Math.round(totalDistanceMeters),
      travelTimeHours: Number(travelHours.toFixed(2)),
      breakdown: {
        distance: Number(distanceScore.toFixed(3)),
        timing: timingScore !== null ? Number(timingScore.toFixed(3)) : null,
        load: Number(load.toFixed(3)),
        complaints: null,
      },
      confidence: null,
      provenance,
      observedAt: normalizedObservedAt,
      isVerifiedCausalProof: false,
      caveat: `${provenance} heuristic inspection-priority ranking (river-snap distance & outfall proxy, ${FLOW_VELOCITY_UNCERTAINTY}); correlation or proximity is not proof of discharge or causal attribution.`,
    });
  }

  return candidates.sort((a, b) => b.score - a.score);
}

/**
 * Structured wrapper that distinguishes missing telemetry (UNAVAILABLE) from
 * explicit synthetic inspection-priority demonstrations (SIMULATED) or measured evaluations (MODELLED).
 */
export function evaluateUpstreamInspectionPriority(
  graph: RiverSegment[],
  stationId: string,
  observedAt: string | null = null,
  velocityMps = DEFAULT_FLOW_VELOCITY_MPS,
  options: RankUpstreamSourcesOptions = {},
): UpstreamRankingResponse {
  const allowSynthetic = options.allowSyntheticInputs === true;
  const providedStation = options.station ?? null;
  const stationHasMeasurements =
    providedStation?.measurementsAvailable === true &&
    normalizeOutputProvenance(providedStation.sourceType ?? "MEASURED") !== "SIMULATED";
  const normalizedObservedMs = parseOptionalTimestampMs(observedAt);
  const normalizedObservedAt =
    normalizedObservedMs !== null ? new Date(normalizedObservedMs).toISOString() : null;

  const osmRiverSource: AttributionSourceRecord = {
    name: "OpenStreetMap Noyyal River LineString geometry",
    authority: "OpenStreetMap contributors",
    license: "ODbL (Open Database License)",
    hasTelemetryReadings: false,
  };
  const stationSource: AttributionSourceRecord | null = providedStation
    ? {
        name: providedStation.name,
        authority: providedStation.authority ?? null,
        license: providedStation.license ?? null,
        hasTelemetryReadings: stationHasMeasurements,
      }
    : null;
  const sourceAttribution = [
    ...(graph.length > 0 ? [osmRiverSource] : []),
    ...(stationSource ? [stationSource] : []),
  ];
  const method =
    "Heuristic river-snap distance & relative outfall-load screening (proximity does not establish causality)";

  if (!graph.length || (!stationHasMeasurements && !allowSynthetic)) {
    const unavailableReason = !graph.length
      ? "River network geometry unavailable."
      : "No verified monitoring station observations supplied (station metadata and open-data geometry alone do not establish telemetry); synthetic candidate ranking requires explicit demonstration opt-in.";
    return {
      status: "UNAVAILABLE",
      provenance: "UNAVAILABLE",
      inputBasis: unavailableReason,
      method,
      observedAt: normalizedObservedAt,
      candidates: [],
      sourceAttribution,
      canonicalProvenance: buildCanonicalProvenance({
        outputProvenance: "UNAVAILABLE",
        inputProvenance: graph.length > 0 ? "OPEN_DATA_GEOMETRY" : "UNAVAILABLE",
        measurementAvailability: providedStation ? "METADATA_ONLY" : "UNAVAILABLE",
        sources: sourceAttribution.map((s) => ({
          name: s.name,
          authority: s.authority,
          observedAt: s.hasTelemetryReadings ? normalizedObservedAt : null,
          hasTelemetryReadings: s.hasTelemetryReadings,
          caveats: s.license ? [`License: ${s.license}`] : [],
        })),
        methodology: {
          name: method,
          isValidatedAgainstObservations: false,
          limitations: ["Candidate ranking withheld because observed station telemetry is unavailable."],
        },
        uncertainty: { supported: false, basis: "UNAVAILABLE" },
        timestamp: normalizedObservedAt,
      }),
    };
  }

  const candidates = rankUpstreamSources(graph, stationId, normalizedObservedAt, velocityMps, options);
  const provenance: AttributionProvenance = stationHasMeasurements ? "MODELLED" : "SIMULATED";
  const inputBasis = stationHasMeasurements
    ? "Verified monitoring station parameters paired with OpenStreetMap Noyyal LineString geometry."
    : "Explicit synthetic demonstration sensors, outfalls, and unit proxies paired with OpenStreetMap Noyyal LineString geometry.";

  return {
    status: stationHasMeasurements ? "AVAILABLE" : "SIMULATED",
    provenance,
    inputBasis,
    method,
    observedAt: normalizedObservedAt,
    candidates,
    sourceAttribution,
    canonicalProvenance: buildCanonicalProvenance({
      outputProvenance: provenance,
      inputProvenance: stationHasMeasurements ? "MIXED" : "SYNTHETIC_DEMO",
      measurementAvailability: stationHasMeasurements ? "AVAILABLE" : "UNAVAILABLE",
      sources: sourceAttribution.map((s) => ({
        name: s.name,
        authority: s.authority,
        observedAt: s.hasTelemetryReadings ? normalizedObservedAt : null,
        hasTelemetryReadings: s.hasTelemetryReadings,
        caveats: s.license ? [`License: ${s.license}`] : [],
      })),
      methodology: {
        name: method,
        isValidatedAgainstObservations: false,
        assumptions: [`Flow velocity heuristic ${velocityMps} m/s (${FLOW_VELOCITY_UNCERTAINTY}).`],
        limitations: ["Proximity/load heuristic only; does not establish causal discharge proof."],
      },
      uncertainty: {
        supported: false,
        basis: stationHasMeasurements ? "UNAVAILABLE" : "UNVALIDATED_SYNTHETIC",
        note: `Confidence unavailable (${FLOW_VELOCITY_UNCERTAINTY}).`,
      },
      timestamp: normalizedObservedAt,
    }),
  };
}
