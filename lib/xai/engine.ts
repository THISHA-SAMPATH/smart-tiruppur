import { ExplanationResult, FeatureContribution, XaiProvenanceType } from "./types";
import { SpatialRiskUnit } from "@/lib/steri/types";

/**
 * Generates an Explainable Risk Factor Contribution breakdown for STERI Spatial Units.
 * Fails closed to an explicit UNAVAILABLE explanation when required STERI components
 * or aggregate score are missing, and never invents confidence or uncertainty intervals.
 */
export function generateSteriExplanation(unit: SpatialRiskUnit): ExplanationResult {
  if (unit.outputProvenance === "UNAVAILABLE" || unit.steriScore === null) {
    return {
      id: `xai_steri_${unit.id}`,
      targetName: unit.name,
      targetType: "steri_risk",
      provenance: "UNAVAILABLE",
      explanationType: "UNAVAILABLE",
      explanationTitle: "Risk Factor Contribution Unavailable",
      overallScore: null,
      overallCategory: "UNAVAILABLE",
      inputBasis: "Measurement-backed STERI inputs are unavailable (fail-closed).",
      methodDescription:
        "Deterministic weighted-sum multi-criteria factor decomposition (withheld because required pollutant, water-quality, or complaint inputs are missing).",
      contributions: [],
      calculationVersion: "STERI-MultiCriteria v1.4",
      timestamp: unit.timestamp || null,
      inputDataSources: [],
      confidence: null,
      uncertaintyMargin: null,
    };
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
            obs: `${(cs.pollution * 100).toFixed(0)}% (${provMap?.pollution?.sourceType ?? "SIMULATED"})`,
            srcProv: (provMap?.pollution?.sourceType === "MEASURED" ? "MEASURED" : "SIMULATED") as XaiProvenanceType,
          },
        ]
      : []),
    ...(cs.waterQuality !== null
      ? [
          {
            key: "Noyyal Water Quality Risk",
            val: cs.waterQuality,
            obs: `${(cs.waterQuality * 100).toFixed(0)}% (${provMap?.waterQuality?.sourceType ?? "SIMULATED"})`,
            srcProv: (provMap?.waterQuality?.sourceType === "MEASURED" ? "MEASURED" : "SIMULATED") as XaiProvenanceType,
          },
        ]
      : []),
    {
      key: "Flood Screening Risk",
      val: cs.flood,
      obs: `${(cs.flood * 100).toFixed(0)}% flood screening (ESTIMATED params)`,
      srcProv: "MODELLED",
    },
    {
      key: "Groundwater Extraction Stress",
      val: cs.groundwater,
      obs: `${unit.metrics.groundwaterStagePct}% CGWB Draft`,
      srcProv: "ESTIMATED",
    },
    ...(cs.industrialPressure !== null
      ? [
          {
            key: "Industrial Pressure",
            val: cs.industrialPressure,
            obs: `${unit.metrics.industrialUnits ?? 0} Cluster Units (${provMap?.industrialPressure?.sourceType ?? "SIMULATED"})`,
            srcProv: "SIMULATED" as XaiProvenanceType,
          },
        ]
      : []),
    ...(cs.complaintIntensity !== null
      ? [
          {
            key: "Citizen Complaint Intensity",
            val: cs.complaintIntensity,
            obs: `${unit.metrics.recentComplaints ?? 0} Reports (${provMap?.complaintIntensity?.sourceType ?? "SIMULATED"})`,
            srcProv: (provMap?.complaintIntensity?.sourceType === "DERIVED" ? "ESTIMATED" : "SIMULATED") as XaiProvenanceType,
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
    inputDataSources: [
      ...unit.provenance.realDataSources,
      ...(unit.provenance.openDataMetadataSources ?? []),
      ...unit.provenance.simulatedDataSources,
      ...unit.provenance.derivedDataSources,
    ],
    confidence: unit.confidence ?? null,
    uncertaintyMargin: null,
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

  const hasValidBreakdown =
    breakdown !== null &&
    typeof score === "number" &&
    Number.isFinite(score) &&
    provenance !== "UNAVAILABLE" &&
    (typeof breakdown.distance === "number" ||
      typeof breakdown.timing === "number" ||
      typeof breakdown.load === "number");

  if (!hasValidBreakdown) {
    return {
      id: `xai_attr_${unitId}`,
      targetName: unitName,
      targetType: "industrial_attribution",
      provenance: "UNAVAILABLE",
      explanationType: "UNAVAILABLE",
      explanationTitle: "Upstream Inspection Ranking Unavailable",
      overallScore: null,
      overallCategory: "UNAVAILABLE",
      inputBasis:
        "Required monitoring station measurements or candidate ranking inputs are unavailable.",
      methodDescription:
        "Heuristic river-snap distance & outfall-load ranking (withheld when evidence is unavailable).",
      contributions: [],
      calculationVersion: "Heuristic-Proximity-Load-Ranking v1.0",
      timestamp: observedAt ?? null,
      inputDataSources: [],
      confidence: null,
      uncertaintyMargin: null,
    };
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
      srcProv: provenance,
    });
  }

  if (typeof breakdown.load === "number" && Number.isFinite(breakdown.load)) {
    rawContribs.push({
      key: "Relative Outfall Load Proxy",
      val: breakdown.load,
      obs: `normalized proxy ${breakdown.load.toFixed(3)}`,
      srcProv: provenance,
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
          provenance === "SIMULATED"
            ? "Synthetic demonstration outfalls and sensor locations (SIMULATED)"
            : "Supplied monitoring station coordinates and river-network LineStrings",
        ];

  return {
    id: `xai_attr_${unitId}`,
    targetName: unitName,
    targetType: "industrial_attribution",
    provenance,
    explanationType: "HEURISTIC_RANKING",
    explanationTitle: "Upstream Inspection-Priority Ranking Breakdown",
    overallScore: Number(score.toFixed(3)),
    overallCategory: "INSPECTION PRIORITY CANDIDATE",
    inputBasis:
      provenance === "SIMULATED"
        ? "Heuristic ranking over explicit synthetic demonstration inputs; not observed evidence or causal proof."
        : "Heuristic ranking over supplied station telemetry and river geometry; correlation/proximity does not prove causal discharge.",
    methodDescription:
      "Weighted proximity-decay and relative source-load heuristic ranking (correlation or proximity does not prove causal discharge).",
    contributions,
    calculationVersion: "Heuristic-Proximity-Load-Ranking v1.0",
    timestamp: observedAt ?? null,
    inputDataSources: normalizedInputs,
    confidence: typeof confidence === "number" && Number.isFinite(confidence) ? confidence : null,
    uncertaintyMargin: null,
  };
}

export interface WaterQualityExplanationOptions {
  provenance?: XaiProvenanceType;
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
  const provenance: XaiProvenanceType = options.provenance ?? "ESTIMATED";
  const timestamp = options.timestamp ?? null;

  const hasEc = typeof ec === "number" && Number.isFinite(ec);
  const hasPh = typeof ph === "number" && Number.isFinite(ph);
  const hasTurb = typeof turbidity === "number" && Number.isFinite(turbidity);

  if (provenance === "UNAVAILABLE" || (!hasEc && !hasPh && !hasTurb)) {
    return {
      id: `xai_wq_${stationName.toLowerCase().replace(/\s+/g, "_")}`,
      targetName: stationName,
      targetType: "water_quality",
      provenance: "UNAVAILABLE",
      explanationType: "UNAVAILABLE",
      explanationTitle: "Water Quality Factor Contribution Unavailable",
      overallScore: null,
      overallCategory: "UNAVAILABLE",
      inputBasis: "No finite water-quality parameters (EC, pH, turbidity) supplied.",
      methodDescription: "Normalized deterministic threshold scaling (withheld when inputs are unavailable).",
      contributions: [],
      calculationVersion: "Noyyal-WQI-Formula v1.1",
      timestamp,
      inputDataSources: [],
      confidence: null,
      uncertaintyMargin: null,
    };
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
    confidence:
      typeof options.confidence === "number" && Number.isFinite(options.confidence)
        ? options.confidence
        : null,
    uncertaintyMargin: null,
  };
}
