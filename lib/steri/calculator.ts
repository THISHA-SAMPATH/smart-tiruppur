import {
  RiskCategory,
  SteriWeights,
  SteriComponentScores,
  SpatialRiskUnit,
  SteriCityOverview,
  SteriModelComparison,
  SteriScenarioInput,
  SteriCalculationOptions,
  SteriInputBasis,
} from "./types";
import type { CanonicalInputProvenance, MeasurementAvailability } from "@/lib/provenance/types";
import { buildCanonicalProvenance } from "@/lib/provenance/adapters";
import {
  calculateDynamicSectorInputs,
  DEFAULT_DYNAMIC_SCENARIO,
  resolveDynamicScenario,
  STERI_SECTORS,
  SteriComplaintPoint,
} from "./dynamic";

export const DEFAULT_STERI_WEIGHTS: SteriWeights = {
  pollution: 0.20,
  waterQuality: 0.20,
  flood: 0.15,
  groundwater: 0.15,
  industrialPressure: 0.15,
  complaintIntensity: 0.15,
};

export function classifyRiskCategory(score: number | null): RiskCategory {
  if (score === null || !Number.isFinite(score)) return "UNAVAILABLE";
  if (score < 0.20) return "LOW";
  if (score < 0.40) return "MODERATE";
  if (score < 0.60) return "HIGH";
  if (score < 0.80) return "VERY HIGH";
  return "CRITICAL";
}

export const COMPONENT_LABELS: Record<keyof SteriComponentScores, string> = {
  pollution: "Pollution Influence",
  waterQuality: "Water-Quality Risk",
  flood: "Flood Screening Risk (Modelled)",
  groundwater: "Groundwater Depletion Stress",
  industrialPressure: "Industrial Pressure",
  complaintIntensity: "Citizen Complaint Intensity",
};

export function normalizeWeights(weights: Partial<SteriWeights>): SteriWeights {
  const merged: SteriWeights = { ...DEFAULT_STERI_WEIGHTS, ...weights };
  const total = Object.values(merged).reduce((sum, value) => sum + value, 0);
  if (total <= 0) return DEFAULT_STERI_WEIGHTS;
  return Object.fromEntries(Object.entries(merged).map(([key, value]) => [key, Number((value / total).toFixed(4))])) as unknown as SteriWeights;
}

function recommendation(dominant: keyof SteriComponentScores | null, name: string): string {
  if (!dominant) {
    return `Verified water-quality, outfall, and complaint measurements are currently unavailable for ${name}. Acquire field telemetry or enable explicit demonstration mode to explore hypothetical scenarios.`;
  }
  const entries: Record<keyof SteriComponentScores, string> = {
    pollution: `Review modelled source-to-sensor influence and prioritize field verification near ${name}.`,
    waterQuality: `Review water-quality inputs and confirm conditions with field monitoring near ${name}.`,
    flood: `Review drainage preparedness near ${name}; the flood component remains a screening model over static estimated parameters.`,
    groundwater: `Review groundwater extraction conditions and the underlying CGWB assessment baseline for ${name}.`,
    industrialPressure: `Review relative industrial loading and CETP capacity assumptions near ${name}.`,
    complaintIntensity: `Review complaint evidence and verify submitted citizen reports near ${name}.`,
  };
  return entries[dominant];
}

function calculateOverview(
  customWeights: Partial<SteriWeights> = {},
  scenarioInput: SteriScenarioInput = DEFAULT_DYNAMIC_SCENARIO,
  realComplaintPoints?: SteriComplaintPoint[],
  options: SteriCalculationOptions = {},
): SteriCityOverview {
  const weights = normalizeWeights(customWeights);
  const scenario = resolveDynamicScenario(scenarioInput);
  const componentKeys = Object.keys(DEFAULT_STERI_WEIGHTS) as Array<keyof SteriComponentScores>;

  const units: SpatialRiskUnit[] = STERI_SECTORS.map((sector) => {
    const dynamic = calculateDynamicSectorInputs(sector, scenario, realComplaintPoints, options);
    const scores = dynamic.componentScores;

    const unavailableComponents = componentKeys.filter((k) => scores[k] === null);
    const weightedUnavailable = componentKeys.filter((k) => weights[k] > 0 && scores[k] === null);

    let steriScore: number | null = null;
    let dominantFactor: keyof SteriComponentScores | null = null;
    let dominantFactorLabel = "Unavailable (Required inputs missing)";
    let outputProvenance: "MODELLED" | "UNAVAILABLE" = "UNAVAILABLE";

    if (weightedUnavailable.length === 0) {
      let weightedSum = 0;
      for (const k of componentKeys) {
        weightedSum += weights[k] * (scores[k] ?? 0);
      }
      steriScore = Number(weightedSum.toFixed(3));
      dominantFactor = componentKeys.reduce(
        (current, key) =>
          (scores[key] ?? -1) * weights[key] > (scores[current] ?? -1) * weights[current]
            ? key
            : current,
        componentKeys.find((k) => scores[k] !== null) ?? "flood",
      );
      dominantFactorLabel = COMPONENT_LABELS[dominantFactor];
      outputProvenance = "MODELLED";
    }

    const inputBasis: SteriInputBasis = dynamic.hasSyntheticInputs
      ? "SYNTHETIC_DEMO"
      : dynamic.hasMeasuredSensorInputs
        ? "VERIFIED_MEASUREMENTS"
        : "UNAVAILABLE_MEASUREMENTS";

    const realDataSources: string[] = [];
    if (dynamic.hasMeasuredSensorInputs) {
      realDataSources.push("Verified observed monitoring station parameters");
    }
    if (dynamic.hasObservedComplaints) {
      realDataSources.push("Persisted geocoded citizen reports (excluding rejected)");
    }

    const simulatedDataSources: string[] = [];
    if (options.allowSyntheticInputs === true && !dynamic.hasMeasuredSensorInputs) {
      simulatedDataSources.push(
        "Synthetic demonstration sensor constants (ENVIRONMENTAL_SENSOR_REGISTRY)",
        "Synthetic demonstration industrial units and outfall proxies",
      );
    }
    if (dynamic.complaintInputSource === "DEMO_HOTSPOTS") {
      simulatedDataSources.push("Seeded demonstration complaint hotspots (DEMO_GEOSPATIAL_COMPLAINTS)");
    }

    const openDataMetadataSources = [
      "public/geo/tnpcb-noyyal-stations.json (station coordinates & metadata only; zero measured readings)",
      "public/geo/tiruppur-buildings*.geojson (partial OpenStreetMap mapped building footprint extracts; non-survey geometry)",
      "data/restricted/tiruppur-roads.tngis.geojson (regional TNGIS road geometry; omitted from public deployments unless locally authorized)",
    ];

    const unitInputProvenance: CanonicalInputProvenance =
      dynamic.hasMeasuredSensorInputs && (dynamic.hasSyntheticInputs || dynamic.hasObservedComplaints)
        ? "MIXED"
        : dynamic.hasSyntheticInputs
          ? "SYNTHETIC_DEMO"
          : dynamic.hasMeasuredSensorInputs
            ? "VERIFIED_OBSERVATIONS"
            : dynamic.hasObservedComplaints
              ? "MIXED"
              : "UNAVAILABLE";

    const unitMeasurementAvailability: MeasurementAvailability =
      dynamic.hasMeasuredSensorInputs && dynamic.hasObservedComplaints
        ? "AVAILABLE"
        : dynamic.hasMeasuredSensorInputs || dynamic.hasObservedComplaints
          ? "PARTIAL"
          : "UNAVAILABLE";

    const unitCanonicalProvenance = buildCanonicalProvenance({
      outputProvenance,
      inputProvenance: unitInputProvenance,
      measurementAvailability: unitMeasurementAvailability,
      sources: [
        ...realDataSources.map((src) => ({
          name: src,
          authority: dynamic.hasMeasuredSensorInputs ? "Monitoring Station / Persisted DB" : "Persisted Citizen Reports",
          hasTelemetryReadings: src.includes("monitoring station"),
        })),
        ...simulatedDataSources.map((src) => ({
          name: src,
          hasTelemetryReadings: false,
          caveats: ["Synthetic demonstration dataset; not live telemetry."],
        })),
        ...openDataMetadataSources.map((src) => ({
          name: src,
          hasTelemetryReadings: false,
          caveats: ["Metadata/open-data geometry only; no pollutant readings."],
        })),
      ],
      methodology: {
        name: "Smart Tiruppur Environmental Risk Index (STERI)",
        version: "v1.4-Provenance-Aware",
        isValidatedAgainstObservations: false,
        assumptions: ["STERI_i = Σ (w_k × S_{k,i}); fails closed to UNAVAILABLE when weighted measurement inputs are missing."],
        limitations: [
          outputProvenance === "UNAVAILABLE"
            ? "Required telemetry or persisted reports unavailable."
            : "Unvalidated multi-criteria decision index; not calibrated against physical field monitoring.",
        ],
      },
      uncertainty: {
        supported: typeof dynamic.confidence === "number" && dynamic.hasMeasuredSensorInputs && !dynamic.hasSyntheticInputs,
        confidence: dynamic.confidence,
        basis: dynamic.hasMeasuredSensorInputs && !dynamic.hasSyntheticInputs
          ? "OBSERVED_VARIANCE"
          : dynamic.hasSyntheticInputs
            ? "UNVALIDATED_SYNTHETIC"
            : "UNAVAILABLE",
        note: dynamic.confidence === null ? "Confidence unavailable unless supplied by verified monitoring observations." : null,
      },
      timestamp: null,
    });

    return {
      ...sector,
      componentScores: scores,
      componentProvenance: dynamic.componentProvenance,
      metrics: dynamic.metrics,
      buildingExposure: dynamic.buildingExposure,
      confidence: dynamic.confidence,
      steriScore,
      riskCategory: classifyRiskCategory(steriScore),
      dominantFactor,
      dominantFactorLabel,
      recommendation: recommendation(dominantFactor, sector.name),
      outputProvenance,
      inputBasis,
      hasSyntheticInputs: dynamic.hasSyntheticInputs,
      hasMeasuredSensorInputs: dynamic.hasMeasuredSensorInputs,
      hasObservedComplaints: dynamic.hasObservedComplaints,
      complaintInputSource: dynamic.complaintInputSource,
      unavailableComponents,
      timestamp: new Date().toISOString(),
      provenance: {
        realDataSources,
        openDataMetadataSources,
        simulatedDataSources,
        derivedDataSources: [
          "Spatial normalization and sector aggregation",
          options.buildingSummary
            ? `Deduplicated OSM building-count indicator (${options.buildingSummary.deduplicatedFootprintCount} deduplicated footprints across local extracts)`
            : "OSM building-count indicator (pipeline summary unavailable)",
        ],
        historicalDataSources: [
          "CGWB FIRKA centroid reference metadata (tiruppur-firka-boundaries.geojson contains no boundary polygons)",
          "Groundwater category baseline represented by existing sector metadata",
        ],
      },
      canonicalProvenance: unitCanonicalProvenance,
    };
  });

  const allScored = units.length > 0 && units.every((u) => typeof u.steriScore === "number" && Number.isFinite(u.steriScore));
  const citywideScore = allScored
    ? Number((units.reduce((sum, unit) => sum + (unit.steriScore ?? 0), 0) / units.length).toFixed(3))
    : null;

  const dominantCitywideFactor = allScored
    ? COMPONENT_LABELS[
        componentKeys.reduce(
          (current, key) =>
            units.reduce((sum, unit) => sum + (unit.componentScores[key] ?? 0) * weights[key], 0) >
            units.reduce((sum, unit) => sum + (unit.componentScores[current] ?? 0) * weights[current], 0)
              ? key
              : current,
          "flood",
        )
      ]
    : "Unavailable (Verified sensor or explicit demo inputs required)";

  const firstUnit = units[0];
  const anySynthetic = units.some((u) => u.hasSyntheticInputs);
  const anyMeasuredSensors = units.some((u) => u.hasMeasuredSensorInputs);
  const anyRealComplaints = units.some((u) => u.hasObservedComplaints);
  const unavailableUnion = Array.from(new Set(units.flatMap((u) => u.unavailableComponents ?? [])));
  const overviewOutputProvenance: "MODELLED" | "UNAVAILABLE" = allScored ? "MODELLED" : "UNAVAILABLE";
  const overviewInputBasis: SteriInputBasis = anySynthetic
    ? "SYNTHETIC_DEMO"
    : anyMeasuredSensors
      ? "VERIFIED_MEASUREMENTS"
      : "UNAVAILABLE_MEASUREMENTS";

  const complaintCountTotal = anyRealComplaints
    ? realComplaintPoints?.length ?? 0
    : options.allowDemoComplaints === true
      ? firstUnit?.metrics.recentComplaints ?? null
      : null;

  const complaintInputProvenance = {
    sourceType: (anyRealComplaints
      ? "DERIVED"
      : options.allowDemoComplaints === true
        ? "SIMULATED"
        : "UNAVAILABLE") as "DERIVED" | "SIMULATED" | "UNAVAILABLE",
    source: anyRealComplaints
      ? "Persisted geocoded citizen reports"
      : options.allowDemoComplaints === true
        ? "Seeded demonstration complaint hotspots (explicit opt-in)"
        : "Unavailable — no persisted citizen complaints supplied",
    count: complaintCountTotal,
  };

  const overviewCanonicalProvenance = buildCanonicalProvenance({
    outputProvenance: overviewOutputProvenance,
    inputProvenance:
      anyMeasuredSensors && (anySynthetic || anyRealComplaints)
        ? "MIXED"
        : anySynthetic
          ? "SYNTHETIC_DEMO"
          : anyMeasuredSensors
            ? "VERIFIED_OBSERVATIONS"
            : anyRealComplaints
              ? "MIXED"
              : "UNAVAILABLE",
    measurementAvailability:
      anyMeasuredSensors && anyRealComplaints
        ? "AVAILABLE"
        : anyMeasuredSensors || anyRealComplaints
          ? "PARTIAL"
          : "UNAVAILABLE",
    sources: [
      ...(anyMeasuredSensors ? [{ name: "Verified Monitoring Station Observations", hasTelemetryReadings: true }] : []),
      ...(anyRealComplaints ? [{ name: "Persisted Geocoded Citizen Reports", hasTelemetryReadings: false }] : []),
      ...(anySynthetic ? [{ name: "Explicit Synthetic Demonstration Inputs", hasTelemetryReadings: false }] : []),
      {
        name: "TNPCB / CPCB NWMP Station Metadata",
        authority: "TNPCB",
        hasTelemetryReadings: false,
        caveats: ["Coordinates & metadata only; zero measured readings supplied."],
      },
    ],
    methodology: {
      name: "Smart Tiruppur Environmental Risk Index (STERI)",
      version: "v1.4-Provenance-Aware",
      isValidatedAgainstObservations: false,
    },
    uncertainty: {
      supported: anyMeasuredSensors && !anySynthetic,
      confidence: null,
      basis: anySynthetic ? "UNVALIDATED_SYNTHETIC" : "UNAVAILABLE",
      note: "Citywide aggregate does not fabricate statistical confidence without empirical validation.",
    },
    timestamp: null,
  });

  return {
    citywideScore,
    citywideCategory: classifyRiskCategory(citywideScore),
    totalSpatialUnits: units.length,
    dominantCitywideFactor,
    weights,
    units,
    timestamp: new Date().toISOString(),
    scenario,
    baselineCitywideScore: citywideScore,
    scenarioDelta: allScored ? 0 : null,
    outputProvenance: overviewOutputProvenance,
    inputBasis: overviewInputBasis,
    allowSyntheticInputs: options.allowSyntheticInputs === true,
    allowDemoComplaints: options.allowDemoComplaints === true,
    hasSyntheticInputs: anySynthetic,
    hasMeasuredSensorInputs: anyMeasuredSensors,
    hasObservedComplaints: anyRealComplaints,
    unavailableComponents: unavailableUnion,
    complaintInputProvenance,
    buildingSummary: options.buildingSummary ?? null,
    canonicalProvenance: overviewCanonicalProvenance,
    modelInfo: {
      name: "Smart Tiruppur Environmental Risk Index (STERI)",
      version: "v1.4-Provenance-Aware",
      formula: "STERI_i = Σ (w_k × S_{k,i})",
      description:
        overviewOutputProvenance === "UNAVAILABLE"
          ? "Fail-closed: required measurement-backed inputs (sensor water quality, outfall loading, industrial compliance, and/or citizen complaints) are unavailable. Enable explicit demonstration/scenario inputs to run exploratory simulations."
          : anySynthetic
            ? "Modelled scenario score computed from explicit synthetic demonstration sensor/industrial inputs and estimated sector parameters. Not validated against measured field observations."
            : "Modelled multi-criteria risk index over supplied observations and modelled screening components. Not an externally validated environmental forecast.",
    },
  };
}

/** Calculates STERI components; fails closed on unavailable measurements unless explicit synthetic/demo opt-in is passed. */
export function calculateSteri(
  customWeights: Partial<SteriWeights> = {},
  scenarioInput: SteriScenarioInput = DEFAULT_DYNAMIC_SCENARIO,
  realComplaintPoints?: SteriComplaintPoint[],
  options: SteriCalculationOptions = {},
): SteriCityOverview {
  const overview = calculateOverview(customWeights, scenarioInput, realComplaintPoints, options);
  const isBaseline = Object.entries(overview.scenario).every(([key, value]) => value === DEFAULT_DYNAMIC_SCENARIO[key as keyof SteriScenarioInput]);
  if (isBaseline || overview.citywideScore === null) return overview;
  const baseline = calculateOverview(customWeights, DEFAULT_DYNAMIC_SCENARIO, realComplaintPoints, options);
  const baselineScore = baseline.citywideScore;
  const scenarioDelta =
    baselineScore !== null ? Number((overview.citywideScore - baselineScore).toFixed(3)) : null;
  return { ...overview, baselineCitywideScore: baselineScore, scenarioDelta };
}

export function evaluateSteriModels(
  customWeights: Partial<SteriWeights> = {},
  scenarioInput: SteriScenarioInput = DEFAULT_DYNAMIC_SCENARIO,
  realComplaintPoints?: SteriComplaintPoint[],
  options: SteriCalculationOptions = {},
): SteriModelComparison {
  const steriWeighted = calculateSteri(customWeights, scenarioInput, realComplaintPoints, options);
  const equalWeights: SteriWeights = { pollution: 1 / 6, waterQuality: 1 / 6, flood: 1 / 6, groundwater: 1 / 6, industrialPressure: 1 / 6, complaintIntensity: 1 / 6 };
  const baselineEqualWeight = calculateSteri(equalWeights, scenarioInput, realComplaintPoints, options);

  const maxRiskUnits = steriWeighted.units.map((unit) => {
    const numericVals = Object.values(unit.componentScores).filter(
      (v): v is number => typeof v === "number" && Number.isFinite(v),
    );
    const hasUnavailable = (unit.unavailableComponents?.length ?? 0) > 0;
    const score =
      !hasUnavailable && numericVals.length > 0 ? Number(Math.max(...numericVals).toFixed(3)) : null;
    return {
      ...unit,
      steriScore: score,
      riskCategory: classifyRiskCategory(score),
      outputProvenance: (score !== null ? "MODELLED" : "UNAVAILABLE") as "MODELLED" | "UNAVAILABLE",
    };
  });

  const maxAllScored = maxRiskUnits.every((u) => typeof u.steriScore === "number");
  const maxRiskScore = maxAllScored
    ? Number((maxRiskUnits.reduce((sum, unit) => sum + (unit.steriScore ?? 0), 0) / maxRiskUnits.length).toFixed(3))
    : null;

  const maxRiskConservative: SteriCityOverview = {
    ...steriWeighted,
    citywideScore: maxRiskScore,
    citywideCategory: classifyRiskCategory(maxRiskScore),
    units: maxRiskUnits,
    outputProvenance: maxAllScored ? "MODELLED" : "UNAVAILABLE",
    canonicalProvenance: buildCanonicalProvenance({
      outputProvenance: maxAllScored ? "MODELLED" : "UNAVAILABLE",
      inputProvenance: steriWeighted.canonicalProvenance?.inputProvenance ?? "UNAVAILABLE",
      measurementAvailability: steriWeighted.canonicalProvenance?.measurementAvailability ?? "UNAVAILABLE",
      sources: steriWeighted.canonicalProvenance?.sources ?? [],
      methodology: {
        name: "Conservative Max-Risk Baseline",
        version: "v1.1-Max",
        isValidatedAgainstObservations: false,
      },
      uncertainty: {
        supported: false,
        basis: steriWeighted.hasSyntheticInputs ? "UNVALIDATED_SYNTHETIC" : "UNAVAILABLE",
      },
    }),
    modelInfo: {
      name: "Conservative Max-Risk Baseline",
      version: "v1.1-Max",
      formula: "STERI_i = max_k (S_{k,i})",
      description: maxAllScored
        ? "Worst-case single-factor vulnerability evaluation across modelled/simulated inputs."
        : "Unavailable — required measurement-backed components are missing.",
    },
  };

  let maxDelta = -1;
  let maxDeltaUnitId = "";
  let maxDeltaUnitName = "";
  steriWeighted.units.forEach((unit) => {
    const comparison = baselineEqualWeight.units.find((candidate) => candidate.id === unit.id);
    if (unit.steriScore === null || comparison?.steriScore === null || comparison === undefined) {
      return;
    }
    const delta = Math.abs(unit.steriScore - comparison.steriScore);
    if (delta > maxDelta) {
      maxDelta = delta;
      maxDeltaUnitId = unit.id;
      maxDeltaUnitName = unit.name;
    }
  });

  const scoreDelta = maxDelta >= 0 ? Number(maxDelta.toFixed(3)) : null;
  return {
    steriWeighted,
    baselineEqualWeight,
    maxRiskConservative,
    comparisonMetrics: {
      maxDeltaUnitId,
      maxDeltaUnitName,
      scoreDelta,
      explanation:
        scoreDelta !== null
          ? `The greatest weighting variance occurs in ${maxDeltaUnitName} (Δ = ${scoreDelta.toFixed(3)}).`
          : "Weighting variance is unavailable while required measurement-backed components are missing.",
    },
  };
}
