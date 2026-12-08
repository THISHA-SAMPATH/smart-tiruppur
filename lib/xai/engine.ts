import { ExplanationResult, FeatureContribution, XaiProvenanceType } from "./types";
import { SpatialRiskUnit } from "@/lib/steri/types";
import {
  adaptUncertainty,
  buildCanonicalProvenance,
  normalizeOutputProvenance,
} from "@/lib/provenance/adapters";

function buildXaiMethodUnavailable(
  id: string,
  targetName: string,
  targetType: ExplanationResult["targetType"],
  title: string,
  inputBasis: string,
  methodDescription: string,
  calculationVersion: string,
  timestamp: string | null,
): ExplanationResult {
  return {
    id,
    targetName,
    targetType,
    provenance: "UNAVAILABLE",
    explanationType: "UNAVAILABLE",
    explanationTitle: title,
    overallScore: null,
    overallCategory: "UNAVAILABLE",
    inputBasis,
    methodDescription,
    contributions: [],
    calculationVersion,
    timestamp,
    inputDataSources: [],
    confidence: null,
    uncertaintyMargin: null,
    canonicalProvenance: buildCanonicalProvenance({
      outputProvenance: "UNAVAILABLE",
      inputProvenance: "UNAVAILABLE",
      measurementAvailability: "UNAVAILABLE",
      methodology: {
        name: title,
        version: calculationVersion,
        isValidatedAgainstObservations: false,
      },
      uncertainty: { supported: false, basis: "UNAVAILABLE" },
      timestamp,
    }),
  };
}

/**
 * Generates an Explainable Risk Factor Contribution breakdown for STERI Spatial Units.
 * Fails closed to an explicit UNAVAILABLE explanation when required STERI components
 * or aggregate score are missing, and never invents confidence or uncertainty intervals.
 */
export function generateSteriExplanation(unit: SpatialRiskUnit): ExplanationResult {
  if (unit.outputProvenance === "UNAVAILABLE" || unit.steriScore === null) {
    return buildXaiMethodUnavailable(
      `xai_steri_${unit.id}`,
      unit.name,
      "steri_risk",
      "Risk Factor Contribution Unavailable",
      "Measurement-backed STERI inputs are unavailable (fail-closed).",
      "Deterministic weighted-sum multi-criteria factor decomposition (withheld because required pollutant, water-quality, or complaint inputs are missing).",
      "STERI-MultiCriteria v1.4",
      unit.timestamp || null,
    );
  }

  const cs = unit.componentScores;
  const provMap = unit.componentProvenance;

  const rawContribs: Array<{
    key: string;
    val: number;
    obs: string;
    srcProv: XaiProvenanceType;
  }> = [
    ...(cs.pollution !== null
      ? [
          {
            key: "Pollution Influence",
            val: cs.pollution,
            obs: `${(cs.pollution * 100).toFixed(0)}% (${normalizeOutputProvenance(provMap?.pollution?.sourceType)})`,
            srcProv: normalizeOutputProvenance(provMap?.pollution?.sourceType),
          },
        ]
      : []),
    ...(cs.waterQuality !== null
      ? [
          {
            key: "Noyyal Water Quality Risk",
            val: cs.waterQuality,
            obs: `${(cs.waterQuality * 100).toFixed(0)}% (${normalizeOutputProvenance(provMap?.waterQuality?.sourceType)})`,
            srcProv: normalizeOutputProvenance(provMap?.waterQuality?.sourceType),
          },
        ]
      : []),
    ...(cs.flood !== null
      ? [
          {
            key: "Flood Screening Risk",
            val: cs.flood,
            obs: `${(cs.flood * 100).toFixed(0)}% flood screening (ESTIMATED params)`,
            srcProv: normalizeOutputProvenance(provMap?.flood?.sourceType),
          },
        ]
      : []),
    {
      key: "Groundwater Extraction Stress",
      val: cs.groundwater,
      obs: `${unit.metrics.groundwaterStagePct}% CGWB Draft`,
      srcProv: normalizeOutputProvenance(provMap?.groundwater?.sourceType),
    },
    ...(cs.industrialPressure !== null
      ? [
          {
            key: "Industrial Pressure",
            val: cs.industrialPressure,
            obs:
              typeof unit.metrics.industrialUnits === "number"
                ? `${unit.metrics.industrialUnits} Cluster Units (${normalizeOutputProvenance(provMap?.industrialPressure?.sourceType)})`
                : `Unit count unavailable (${normalizeOutputProvenance(provMap?.industrialPressure?.sourceType)})`,
            srcProv: normalizeOutputProvenance(provMap?.industrialPressure?.sourceType),
          },
        ]
      : []),
    ...(cs.complaintIntensity !== null
      ? [
          {
            key: "Citizen Complaint Intensity",
            val: cs.complaintIntensity,
            obs:
              typeof unit.metrics.recentComplaints === "number"
                ? `${unit.metrics.recentComplaints} Reports (${normalizeOutputProvenance(provMap?.complaintIntensity?.sourceType)})`
                : `Report count unavailable (${normalizeOutputProvenance(provMap?.complaintIntensity?.sourceType)})`,
            srcProv: normalizeOutputProvenance(provMap?.complaintIntensity?.sourceType),
          },
        ]
      : []),
  ];

  const totalRaw = rawContribs.reduce((acc, c) => acc + c.val, 0) || 1;

  const contributions: FeatureContribution[] = rawContribs
    .map((c) => ({
      feature: c.key,
      contribution: Number(c.val.toFixed(3)),
      direction: c.val > 0.3 ? ("positive" as const) : ("negative" as const),
      value: c.obs,
      normalizedContribution: Math.round((c.val / totalRaw) * 100),
      sourceProvenance: c.srcProv,
    }))
    .sort((a, b) => b.normalizedContribution - a.normalizedContribution);

  const inputBasis = unit.hasSyntheticInputs
    ? "Modelled STERI score driven by explicit synthetic sensor/outfall & estimated sector parameters (not measured field validation)."
    : "Modelled STERI score over supplied observations and estimated sector screening baselines.";

  const inputDataSources = [
    ...unit.provenance.realDataSources,
    ...(unit.provenance.openDataMetadataSources ?? []),
    ...unit.provenance.simulatedDataSources,
    ...unit.provenance.derivedDataSources,
  ];
  const steriUncertainty = adaptUncertainty({
    confidence: unit.confidence,
    supported: Boolean(unit.hasMeasuredSensorInputs && !unit.hasSyntheticInputs && typeof unit.confidence === "number"),
    basis: unit.hasMeasuredSensorInputs && !unit.hasSyntheticInputs ? "OBSERVED_VARIANCE" : unit.hasSyntheticInputs ? "UNVALIDATED_SYNTHETIC" : "UNAVAILABLE",
  });

  return {
    id: `xai_steri_${unit.id}`,
    targetName: unit.name,
    targetType: "steri_risk",
    provenance: "MODELLED",
    explanationType: "DETERMINISTIC_RISK_FACTOR",
    explanationTitle: "Risk Factor Contribution Breakdown",
    overallScore: unit.steriScore,
    overallCategory: unit.riskCategory,
    inputBasis,
    methodDescription:
      "Deterministic weighted-sum multi-criteria factor decomposition (heuristic linear index).",
    contributions,
    calculationVersion: "STERI-MultiCriteria v1.4",
    timestamp: unit.timestamp || null,
    inputDataSources,
    confidence: steriUncertainty.confidence,
    uncertaintyMargin: steriUncertainty.uncertaintyMargin,
    canonicalProvenance: buildCanonicalProvenance({
      outputProvenance: "MODELLED",
      inputProvenance: unit.canonicalProvenance?.inputProvenance ?? (unit.hasSyntheticInputs ? "SYNTHETIC_DEMO" : "MIXED"),
      measurementAvailability: unit.canonicalProvenance?.measurementAvailability ?? (unit.hasMeasuredSensorInputs ? "PARTIAL" : "UNAVAILABLE"),
      sources: inputDataSources.map((src) => ({ name: src, hasTelemetryReadings: unit.hasMeasuredSensorInputs === true && unit.provenance.realDataSources.includes(src) })),
      methodology: {
        name: "Deterministic weighted-sum multi-criteria factor decomposition",
        version: "STERI-MultiCriteria v1.4",
        isValidatedAgainstObservations: false,
      },
      uncertainty: {
        supported: steriUncertainty.available,
        confidence: steriUncertainty.confidence,
        uncertaintyMargin: steriUncertainty.uncertaintyMargin,
        basis: steriUncertainty.basis,
      },
      timestamp: unit.timestamp || null,
    }),
  };
}

export interface AttributionExplanationInput {
  unitId: string;
  unitName: string;
  score?: number | null;
  distanceMeters?: number | null;
  travelTimeHours?: number | null;
  breakdown?: {
    distance?: number | null;
    timing?: number | null;
    load?: number | null;
    complaints?: number | null;
  } | null;
  confidence?: number | null;
  provenance?: XaiProvenanceType;
  observedAt?: string | null;
  inputDataSources?: string[];
}

/**
 * Generates an honest factor breakdown for upstream source ranking candidates.
 * Returns an explicit UNAVAILABLE explanation when candidate ranking evidence is missing;
 * never fabricates sensor spikes, hardware telemetry claims, Bayesian inference, or fixed confidences.
 */
export function generateAttributionExplanation(
  input: AttributionExplanationInput,
): ExplanationResult {
  const {
    unitId,
    unitName,
    score = null,
    distanceMeters = null,
    travelTimeHours = null,
    breakdown = null,
    confidence = null,
    provenance = "UNAVAILABLE",
    observedAt = null,
    inputDataSources = [],
  } = input;

  const resolvedProvenance = normalizeOutputProvenance(provenance);
  const hasValidBreakdown =
    breakdown !== null &&
    typeof score === "number" &&
    Number.isFinite(score) &&
    resolvedProvenance !== "UNAVAILABLE" &&
    (typeof breakdown.distance === "number" ||
      typeof breakdown.timing === "number" ||
      typeof breakdown.load === "number");

  if (!hasValidBreakdown) {
    return buildXaiMethodUnavailable(
      `xai_attr_${unitId}`,
      unitName,
      "industrial_attribution",
      "Upstream Inspection Ranking Unavailable",
      "Required monitoring station measurements or candidate ranking inputs are unavailable.",
      "Heuristic river-snap distance & outfall-load ranking (withheld when evidence is unavailable).",
      "Heuristic-Proximity-Load-Ranking v1.0",
      observedAt ?? null,
    );
  }

  const rawContribs: Array<{
    key: string;
    val: number;
    obs: string;
    srcProv: XaiProvenanceType;
  }> = [];

  if (typeof breakdown.distance === "number" && Number.isFinite(breakdown.distance)) {
    rawContribs.push({
      key: "River-Segment Snap Proximity",
      val: breakdown.distance,
      obs:
        typeof distanceMeters === "number"
          ? `${distanceMeters} m snapped path${typeof travelTimeHours === "number" ? ` (~${travelTimeHours} h @ 0.25 m/s)` : ""}`
          : `score ${breakdown.distance.toFixed(3)}`,
      srcProv: "ESTIMATED",
    });
  }

  if (typeof breakdown.timing === "number" && Number.isFinite(breakdown.timing)) {
    rawContribs.push({
      key: "Discharge-to-Observation Timing Match",
      val: breakdown.timing,
      obs: `compatibility ${breakdown.timing.toFixed(3)}`,
      srcProv: resolvedProvenance,
    });
  }

  if (typeof breakdown.load === "number" && Number.isFinite(breakdown.load)) {
    rawContribs.push({
      key: "Relative Outfall Load Proxy",
      val: breakdown.load,
      obs: `normalized proxy ${breakdown.load.toFixed(3)}`,
      srcProv: resolvedProvenance,
    });
  }

  const total = rawContribs.reduce((sum, item) => sum + item.val, 0) || 1;
  const contributions: FeatureContribution[] = rawContribs
    .map((c) => ({
      feature: c.key,
      contribution: Number(c.val.toFixed(3)),
      direction: c.val > 0.3 ? ("positive" as const) : ("negative" as const),
      value: c.obs,
      normalizedContribution: Math.round((c.val / total) * 100),
      sourceProvenance: c.srcProv,
    }))
    .sort((a, b) => b.normalizedContribution - a.normalizedContribution);

  const normalizedInputs =
    inputDataSources.length > 0
      ? inputDataSources
      : [
          resolvedProvenance === "SIMULATED"
            ? "Synthetic demonstration outfalls and sensor locations (SIMULATED)"
            : "Supplied monitoring station coordinates and river-network LineStrings",
        ];

  const attrUncertainty = adaptUncertainty({
    confidence,
    supported:
      resolvedProvenance === "MODELLED" || resolvedProvenance === "MEASURED",
    basis:
      resolvedProvenance === "SIMULATED"
        ? "UNVALIDATED_SYNTHETIC"
        : typeof confidence === "number"
          ? "EMPIRICAL_HEURISTIC"
          : "UNAVAILABLE",
  });

  return {
    id: `xai_attr_${unitId}`,
    targetName: unitName,
    targetType: "industrial_attribution",
    provenance: resolvedProvenance,
    explanationType: "HEURISTIC_RANKING",
    explanationTitle: "Upstream Inspection-Priority Ranking Breakdown",
    overallScore: Number(score.toFixed(3)),
    overallCategory: "INSPECTION PRIORITY CANDIDATE",
    inputBasis:
      resolvedProvenance === "SIMULATED"
        ? "Heuristic ranking over explicit synthetic demonstration inputs; not observed evidence or causal proof."
        : "Heuristic ranking over supplied station telemetry and river geometry; correlation/proximity does not prove causal discharge.",
    methodDescription:
      "Weighted proximity-decay and relative source-load heuristic ranking (correlation or proximity does not prove causal discharge).",
    contributions,
    calculationVersion: "Heuristic-Proximity-Load-Ranking v1.0",
    timestamp: observedAt ?? null,
    inputDataSources: normalizedInputs,
    confidence: attrUncertainty.confidence,
    uncertaintyMargin: attrUncertainty.uncertaintyMargin,
    canonicalProvenance: buildCanonicalProvenance({
      outputProvenance: resolvedProvenance,
      inputProvenance: resolvedProvenance === "SIMULATED" ? "SYNTHETIC_DEMO" : "MIXED",
      measurementAvailability: resolvedProvenance === "MEASURED" || resolvedProvenance === "MODELLED" ? "PARTIAL" : "UNAVAILABLE",
      sources: normalizedInputs.map((src) => ({ name: src, hasTelemetryReadings: false })),
      methodology: {
        name: "Weighted proximity-decay and relative source-load heuristic ranking",
        version: "Heuristic-Proximity-Load-Ranking v1.0",
        isValidatedAgainstObservations: false,
      },
      uncertainty: {
        supported: attrUncertainty.available,
        confidence: attrUncertainty.confidence,
        uncertaintyMargin: attrUncertainty.uncertaintyMargin,
        basis: attrUncertainty.basis,
      },
      timestamp: observedAt ?? null,
    }),
  };
}

export interface WaterQualityExplanationOptions {
  provenance?: XaiProvenanceType | string;
  timestamp?: string | null;
  inputDataSources?: string[];
  confidence?: number | null;
}

/**
 * Generates deterministic factor breakdown for water quality indicators without
 * fabricating station hardware telemetry or fixed 95% confidence claims.
 */
export function generateWaterQualityExplanation(
  stationName: string,
  ec: number | null,
  ph: number | null,
  turbidity: number | null,
  options: WaterQualityExplanationOptions = {},
): ExplanationResult {
  const provenance: XaiProvenanceType =
    options.provenance === undefined
      ? "ESTIMATED"
      : normalizeOutputProvenance(options.provenance);
  const timestamp = options.timestamp ?? null;

  const hasEc = typeof ec === "number" && Number.isFinite(ec);
  const hasPh = typeof ph === "number" && Number.isFinite(ph);
  const hasTurb = typeof turbidity === "number" && Number.isFinite(turbidity);

  if (provenance === "UNAVAILABLE" || (!hasEc && !hasPh && !hasTurb)) {
    return buildXaiMethodUnavailable(
      `xai_wq_${stationName.toLowerCase().replace(/\s+/g, "_")}`,
      stationName,
      "water_quality",
      "Water Quality Factor Contribution Unavailable",
      provenance === "UNAVAILABLE"
        ? "Water-quality provenance is UNAVAILABLE or unknown (fail-closed)."
        : "No finite water-quality parameters (EC, pH, turbidity) supplied.",
      "Normalized deterministic threshold scaling (withheld when inputs are unavailable).",
      "Noyyal-WQI-Formula v1.1",
      timestamp,
    );
  }

  const raw: Array<{ key: string; val: number; obs: string }> = [];
  if (hasEc) {
    raw.push({
      key: "Electrical Conductivity (EC)",
      val: Math.min(1, ec / 4000),
      obs: `${ec} µS/cm`,
    });
  }
  if (hasPh) {
    raw.push({
      key: "pH Deviation from Neutral",
      val: Math.min(1, Math.abs(ph - 7.0) / 2.0),
      obs: `${ph} pH`,
    });
  }
  if (hasTurb) {
    raw.push({
      key: "Turbidity & Suspended Solids",
      val: Math.min(1, turbidity / 100),
      obs: `${turbidity} NTU`,
    });
  }

  const total = raw.reduce((a, b) => a + b.val, 0) || 1;
  const contributions: FeatureContribution[] = raw.map((c) => ({
    feature: c.key,
    contribution: Number(c.val.toFixed(3)),
    direction: c.val > 0.4 ? "positive" : "negative",
    value: c.obs,
    normalizedContribution: Math.round((c.val / total) * 100),
    sourceProvenance: provenance,
  }));

  const overallScore = Number((raw.reduce((a, b) => a + b.val, 0) / raw.length).toFixed(3));
  const sources =
    options.inputDataSources && options.inputDataSources.length > 0
      ? options.inputDataSources
      : [
          provenance === "MEASURED"
            ? "Observed monitoring station measurements"
            : provenance === "SIMULATED"
              ? "Simulated scenario/research inputs (not live station hardware)"
              : "Estimated parameter inputs",
        ];

  const wqUncertainty = adaptUncertainty({
    confidence: options.confidence,
    supported: provenance === "MEASURED",
    basis:
      provenance === "MEASURED" && typeof options.confidence === "number"
        ? "OBSERVED_VARIANCE"
        : provenance === "SIMULATED"
          ? "UNVALIDATED_SYNTHETIC"
          : "UNAVAILABLE",
  });

  return {
    id: `xai_wq_${stationName.toLowerCase().replace(/\s+/g, "_")}`,
    targetName: stationName,
    targetType: "water_quality",
    provenance,
    explanationType: "DETERMINISTIC_RISK_FACTOR",
    explanationTitle: "Water Quality Risk Factor Contribution",
    overallScore,
    overallCategory: overallScore > 0.6 ? "DEGRADED" : "ACCEPTABLE",
    inputBasis: `${provenance} water-quality parameters supplied by caller.`,
    methodDescription: "Deterministic threshold normalization across supplied water-quality indicators.",
    contributions,
    calculationVersion: "Noyyal-WQI-Formula v1.1",
    timestamp,
    inputDataSources: sources,
    confidence: wqUncertainty.confidence,
    uncertaintyMargin: wqUncertainty.uncertaintyMargin,
    canonicalProvenance: buildCanonicalProvenance({
      outputProvenance: provenance,
      inputProvenance:
        provenance === "MEASURED"
          ? "VERIFIED_OBSERVATIONS"
          : provenance === "SIMULATED"
            ? "SYNTHETIC_DEMO"
            : provenance === "DERIVED"
              ? "PERSISTED_REPORTS"
              : "STATIC_ESTIMATED_PARAMS",
      measurementAvailability:
        provenance === "MEASURED"
          ? hasEc && hasPh && hasTurb
            ? "AVAILABLE"
            : "PARTIAL"
          : "UNAVAILABLE",
      sources: sources.map((src) => ({ name: src, observedAt: timestamp, hasTelemetryReadings: provenance === "MEASURED" })),
      methodology: {
        name: "Deterministic threshold normalization",
        version: "Noyyal-WQI-Formula v1.1",
        isValidatedAgainstObservations: null,
      },
      uncertainty: {
        supported: wqUncertainty.available,
        confidence: wqUncertainty.confidence,
        uncertaintyMargin: wqUncertainty.uncertaintyMargin,
        basis: wqUncertainty.basis,
      },
      timestamp,
    }),
  };
}
