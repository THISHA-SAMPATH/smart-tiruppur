import {
  IPredictionModelProvider,
  TimeSeriesPrediction,
  PredictionInputs,
  PredictionHorizon,
  PredictionOptions,
  TargetMetricType,
  TimeSeriesPoint,
  PredictionRiskCategory,
} from "../types";
import { buildCanonicalProvenance } from "../../provenance/adapters";
import { parseStrictIsoTimestamp } from "../../provenance/timestamps";

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function getTargetMetadata(targetType: TargetMetricType): {
  parameterName: string;
  unitOfMeasure: string;
  requiredInputKey: keyof PredictionInputs;
  trendFactor: number;
} {
  switch (targetType) {
    case "pollution":
      return {
        parameterName: "Chemical Effluent Anomaly Index",
        unitOfMeasure: "Index (0-100)",
        requiredInputKey: "industrialActivityLoadPct",
        trendFactor: 0.12,
      };
    case "flood":
      return {
        parameterName: "Monsoon River Stage & Inundation",
        unitOfMeasure: "m ASL (modelled stage index)",
        requiredInputKey: "rainfallMmDay",
        trendFactor: 0.05,
      };
    case "groundwater":
      return {
        parameterName: "CGWB Aquifer Draft Ratio",
        unitOfMeasure: "% Draft",
        requiredInputKey: "groundwaterStagePct",
        trendFactor: 0.03,
      };
    case "water_quality":
    default:
      return {
        parameterName: "Electrical Conductivity (EC)",
        unitOfMeasure: "µS/cm",
        requiredInputKey: "ec",
        trendFactor: 0.08,
      };
  }
}

function classifyPredictionRisk(
  targetType: TargetMetricType,
  currentValue: number,
  predictedValue: number,
): PredictionRiskCategory {
  if (targetType === "water_quality") {
    if (predictedValue > 3500) return "CRITICAL";
    if (predictedValue > 2500) return "HIGH";
    if (predictedValue > 1500) return "MODERATE";
    return "LOW";
  }
  const ratio = currentValue > 0 ? predictedValue / currentValue : 1;
  if (ratio > 1.25 || (targetType === "groundwater" && predictedValue >= 110)) return "CRITICAL";
  if (ratio > 1.15 || (targetType === "groundwater" && predictedValue >= 95)) return "VERY HIGH";
  if (ratio > 1.05) return "HIGH";
  if (ratio < 0.95) return "LOW";
  return "MODERATE";
}

function formatOffsetLabel(observedAtIso: string | null, offsetHours: number, isSimulation: boolean): string {
  if (isSimulation && !observedAtIso) {
    return offsetHours === 0 ? "Sim T+0h" : offsetHours > 0 ? `Sim +${offsetHours}h` : `Sim ${offsetHours}h`;
  }
  if (observedAtIso) {
    const parsed = parseStrictIsoTimestamp(observedAtIso);
    if (parsed) {
      return new Date(parsed.epochMs + offsetHours * 3600_000).toISOString();
    }
  }
  return offsetHours === 0 ? "Input anchor" : `+${offsetHours}h forecast`;
}

export class HeuristicTimePointProvider implements IPredictionModelProvider {
  name = "Statistical Trend & Heuristic Forecasting Provider";
  version = "v1.5-Provenance-Aware";

  async predict(
    targetId: string,
    targetType: TargetMetricType,
    inputs: PredictionInputs,
    horizon: PredictionHorizon,
    options: PredictionOptions = {},
  ): Promise<TimeSeriesPrediction> {
    const hoursAhead = parseInt(horizon.replace("+", "").replace("h", ""), 10) || 1;
    const isSimulation = options.allowSimulation === true;
    const observedAt = parseStrictIsoTimestamp(options.observedAt)?.normalizedIso ?? null;

    const meta = getTargetMetadata(targetType);
    const rawDriver = inputs[meta.requiredInputKey];
    const targetName =
      inputs.spatialContextName?.trim() || `${targetId} (${meta.parameterName})`;

    // Fail closed if required driver metric is missing/null/non-finite
    if (!isFiniteNumber(rawDriver)) {
      const reason = `Required input '${String(meta.requiredInputKey)}' is unavailable. Enable explicit simulation mode or provide finite observed measurements.`;
      return {
        id: `pred_${targetId}_${targetType}_${horizon}`,
        targetId,
        targetName,
        targetType,
        status: "UNAVAILABLE",
        parameterName: meta.parameterName,
        unitOfMeasure: meta.unitOfMeasure,
        currentValue: null,
        predictionHorizon: horizon,
        predictedValue: null,
        confidenceLower95: null,
        confidenceUpper95: null,
        confidence: null,
        riskCategory: "UNAVAILABLE",
        mode: "UNAVAILABLE (INSUFFICIENT INPUTS)",
        unavailableReason: reason,
        modelProviderName: this.name,
        modelVersion: this.version,
        series: [],
        inputs,
        timestamp: observedAt,
        canonicalProvenance: buildCanonicalProvenance({
          outputProvenance: "UNAVAILABLE",
          inputProvenance: "UNAVAILABLE",
          measurementAvailability: "UNAVAILABLE",
          sources: [],
          methodology: {
            name: this.name,
            version: this.version,
            isValidatedAgainstObservations: false,
            limitations: [reason],
          },
          uncertainty: {
            supported: false,
            basis: "UNAVAILABLE",
            note: "Prediction withheld due to missing required inputs.",
          },
          timestamp: observedAt,
        }),
      };
    }

    const baseVal =
      targetType === "flood"
        ? Number((290.4 + rawDriver * 0.02).toFixed(2))
        : Number(rawDriver.toFixed(1));
    const currentValue = Number(baseVal.toFixed(1));

    const series: TimeSeriesPoint[] = [];

    // Grounded historical series if genuinely provided; synthetic lookback ONLY under explicit simulation opt-in
    if (Array.isArray(inputs.historicalSeries) && inputs.historicalSeries.length > 0) {
      const histProv =
        options.inputProvenance === "VERIFIED_OBSERVATIONS" ? "MEASURED" : "ESTIMATED";
      for (const pt of inputs.historicalSeries) {
        const historicalTimestamp = parseStrictIsoTimestamp(pt?.timestamp);
        if (historicalTimestamp && isFiniteNumber(pt?.value)) {
          series.push({
            timestamp: historicalTimestamp.normalizedIso,
            observedValue: Number(pt.value.toFixed(1)),
            isForecast: false,
            pointProvenance: isSimulation ? "SIMULATED" : histProv,
            isSynthetic: isSimulation,
          });
        }
      }
    } else if (isSimulation) {
      for (let i = 6; i >= 1; i--) {
        const simHistVal = Number(
          (baseVal * (1 - i * 0.015 + Math.sin(i * 0.5) * 0.02)).toFixed(1),
        );
        series.push({
          timestamp: formatOffsetLabel(observedAt, -i, true),
          observedValue: simHistVal,
          isForecast: false,
          pointProvenance: "SIMULATED",
          isSynthetic: true,
        });
      }
    }

    // Current anchor point (supplied measurement/parameter or simulation start)
    series.push({
      timestamp: formatOffsetLabel(observedAt, 0, isSimulation),
      observedValue: currentValue,
      isForecast: false,
      pointProvenance: isSimulation
        ? "SIMULATED"
        : options.inputProvenance === "VERIFIED_OBSERVATIONS"
          ? "MEASURED"
          : "ESTIMATED",
      isSynthetic: isSimulation,
    });

    const predictedVal = Number((baseVal * (1 + meta.trendFactor * (hoursAhead / 3))).toFixed(1));

    for (let f = 1; f <= hoursAhead; f++) {
      const stepPred = Number((baseVal * (1 + meta.trendFactor * (f / 3))).toFixed(1));
      series.push({
        timestamp: formatOffsetLabel(observedAt, f, isSimulation),
        predictedValue: stepPred,
        confidenceLower95: null,
        confidenceUpper95: null,
        isForecast: true,
        pointProvenance: isSimulation ? "SIMULATED" : "MODELLED",
        isSynthetic: isSimulation,
      });
    }

    const inputProvenance = isSimulation
      ? "SYNTHETIC_DEMO"
      : options.inputProvenance ?? "STATIC_ESTIMATED_PARAMS";
    const outputProvenance = isSimulation ? "SIMULATED" : "MODELLED";
    const measurementAvailability =
      !isSimulation && inputProvenance === "VERIFIED_OBSERVATIONS" ? "AVAILABLE" : "UNAVAILABLE";

    const sourceLabel =
      options.sourceName?.trim() ||
      (isSimulation
        ? "Synthetic demonstration scenario inputs (allowSimulation=true)"
        : "Caller-supplied model parameters");

    return {
      id: `pred_${targetId}_${targetType}_${horizon}`,
      targetId,
      targetName,
      targetType,
      status: isSimulation ? "SIMULATED" : "AVAILABLE",
      parameterName: meta.parameterName,
      unitOfMeasure: meta.unitOfMeasure,
      currentValue,
      predictionHorizon: horizon,
      predictedValue: predictedVal,
      // No calibrated error distribution exists for heuristic extrapolation -> remain null
      confidenceLower95: null,
      confidenceUpper95: null,
      confidence: null,
      riskCategory: classifyPredictionRisk(targetType, currentValue, predictedVal),
      mode: isSimulation ? "SIMULATION MODE" : "MODELLED FORECAST MODE",
      unavailableReason: null,
      modelProviderName: this.name,
      modelVersion: this.version,
      series,
      inputs,
      timestamp: observedAt,
      canonicalProvenance: buildCanonicalProvenance({
        outputProvenance,
        inputProvenance,
        measurementAvailability,
        sources: [
          {
            name: sourceLabel,
            authority: options.sourceAuthority ?? null,
            datasetStage: isSimulation ? "explicit_simulation_preset" : "supplied_model_inputs",
            observedAt,
            hasTelemetryReadings: !isSimulation && inputProvenance === "VERIFIED_OBSERVATIONS",
            caveats: isSimulation
              ? ["Synthetic demonstration baseline and curve; not measured station observations."]
              : ["Deterministic linear trend heuristic; confidence intervals unavailable without empirical residual calibration."],
          },
        ],
        methodology: {
          name: this.name,
          version: this.version,
          isValidatedAgainstObservations: false,
          assumptions: [
            `Deterministic trend factor ${(meta.trendFactor * 100).toFixed(0)}% per 3h step over ${horizon}.`,
          ],
          limitations: [
            "Uncalibrated heuristic trajectory projection; numerical confidence and 95% confidence bounds are unavailable (null).",
          ],
        },
        uncertainty: {
          supported: false,
          basis: isSimulation ? "UNVALIDATED_SYNTHETIC" : "UNAVAILABLE",
          note: "Heuristic forecasting provider has no calibrated statistical error variance.",
        },
        timestamp: observedAt,
      }),
    };
  }
}
