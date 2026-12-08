// ---------------------------------------------------------------------------
// ENVIRONMENTAL EARLY WARNING MODULE — TYPES & MODEL PROVIDER SCHEMAS
// Research-oriented time-series forecasting architecture (+1h, +3h, +6h, +24h).
// ---------------------------------------------------------------------------

import type {
  CanonicalInputProvenance,
  CanonicalProvenance,
} from "../provenance/types";

export type PredictionHorizon = "+1h" | "+3h" | "+6h" | "+24h";

export type TargetMetricType = "water_quality" | "pollution" | "flood" | "groundwater";

export type PredictionStatus = "AVAILABLE" | "SIMULATED" | "UNAVAILABLE";

export type PredictionRiskCategory =
  | "LOW"
  | "MODERATE"
  | "HIGH"
  | "VERY HIGH"
  | "CRITICAL"
  | "UNAVAILABLE";

export interface HistoricalObservationPoint {
  timestamp: string;
  value: number;
}

export interface TimeSeriesPoint {
  timestamp: string;
  observedValue?: number | null;
  predictedValue?: number | null;
  confidenceLower95?: number | null;
  confidenceUpper95?: number | null;
  isForecast: boolean;
  pointProvenance?: "MEASURED" | "MODELLED" | "SIMULATED" | "ESTIMATED";
  isSynthetic?: boolean;
}

export interface PredictionInputs {
  ph?: number | null;
  ec?: number | null;
  turbidity?: number | null;
  flow?: number | null;
  rainfallMmDay?: number | null;
  riverFlowM3s?: number | null;
  industrialActivityLoadPct?: number | null;
  groundwaterStagePct?: number | null;
  historicalRiskScore?: number | null;
  spatialContextName?: string;
  /** Optional grounded historical observations (never fabricated when absent). */
  historicalSeries?: HistoricalObservationPoint[];
}

export interface PredictionOptions {
  /** Must be explicitly true to use synthetic demonstration baseline inputs/series. */
  allowSimulation?: boolean;
  /** Real observation timestamp for supplied input values; stays null when unavailable. */
  observedAt?: string | null;
  /** Explicit caller provenance for non-simulation inputs (e.g. VERIFIED_OBSERVATIONS vs STATIC_ESTIMATED_PARAMS). */
  inputProvenance?: CanonicalInputProvenance;
  sourceName?: string | null;
  sourceAuthority?: string | null;
}

export interface TimeSeriesPrediction {
  id: string;
  targetId: string;
  targetName: string;
  targetType: TargetMetricType;
  status: PredictionStatus;
  parameterName: string;           // e.g., "Electrical Conductivity (EC)"
  unitOfMeasure: string;            // e.g., "µS/cm", "NTU", "m ASL", "% Draft"

  currentValue: number | null;
  predictionHorizon: PredictionHorizon;
  predictedValue: number | null;
  confidenceLower95: number | null;
  confidenceUpper95: number | null;
  /** Empirically calibrated [0, 1] confidence only; null when unvalidated or synthetic. */
  confidence: number | null;
  riskCategory: PredictionRiskCategory;

  mode: "MODELLED FORECAST MODE" | "SIMULATION MODE" | "UNAVAILABLE (INSUFFICIENT INPUTS)";
  unavailableReason?: string | null;
  modelProviderName: string;       // e.g., "Heuristic Statistical Trend Provider"
  modelVersion: string;

  series: TimeSeriesPoint[];
  inputs: PredictionInputs;
  timestamp: string | null;
  canonicalProvenance: CanonicalProvenance;
}

/**
 * Replaceable Model Provider Interface.
 * Allows plugging in calibrated statistical or physical models without changing API/UI contracts.
 */
export interface IPredictionModelProvider {
  name: string;
  version: string;
  predict(
    targetId: string,
    targetType: TargetMetricType,
    inputs: PredictionInputs,
    horizon: PredictionHorizon,
    options?: PredictionOptions,
  ): Promise<TimeSeriesPrediction>;
}
