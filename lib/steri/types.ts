import type { BuildingDatasetCountSummary } from "@/lib/digital-twin/urban";
import type {
  CanonicalInputProvenance,
  CanonicalOutputProvenance,
  CanonicalProvenance,
  MeasurementAvailability,
} from "@/lib/provenance/types";

// ---------------------------------------------------------------------------
// SMART TIRUPPUR ENVIRONMENTAL RISK INDEX (STERI) — DOMAIN TYPES & SCHEMAS
// Research-oriented spatial environmental risk scoring engine for Tiruppur.
// ---------------------------------------------------------------------------

export type RiskCategory = "LOW" | "MODERATE" | "HIGH" | "VERY HIGH" | "CRITICAL" | "UNAVAILABLE";

export interface SteriWeights {
  pollution: number;          // wp (default 0.20) - Effluent anomalies & chemical risk
  waterQuality: number;       // ww (default 0.20) - Noyyal River EC/pH/Turbidity telemetry
  flood: number;              // wf (default 0.15) - Monsoon inundation & elevation risk
  groundwater: number;        // wg (default 0.15) - CGWB FIRKA extraction & draft stage
  industrialPressure: number; // wi (default 0.15) - ZLD compliance & CETP cluster load
  complaintIntensity: number; // wc (default 0.15) - Geotagged citizen grievance density
}

export interface SteriComponentScores {
  pollution: number | null;          // Normalized 0.0 - 1.0, or null when unavailable
  waterQuality: number | null;       // Normalized 0.0 - 1.0, or null when unavailable
  flood: number | null;              // Normalized 0.0 - 1.0 (modelled screening index), or null when unmatched
  groundwater: number;               // Normalized 0.0 - 1.0 (derived category index)
  industrialPressure: number | null; // Normalized 0.0 - 1.0, or null when unavailable
  complaintIntensity: number | null; // Normalized 0.0 - 1.0, or null when unavailable
}

export interface SpatialDataProvenance {
  realDataSources: string[];         // Strictly verified measurements or persisted citizen reports (empty when unavailable)
  openDataMetadataSources?: string[]; // Spatial metadata / open map layers (do not supply pollutant readings)
  simulatedDataSources: string[];
  derivedDataSources: string[];
  historicalDataSources: string[];
}

export interface SpatialMetrics {
  activeSensors: number;
  industrialUnits: number | null;
  groundwaterStagePct: number;
  recentComplaints: number | null;
  noyyalProximityMeters: number | null;
  elevationMetersASL: number;
}

/** Shared provenance vocabulary used by the STERI and Digital Twin UIs. */
export type SteriSourceType = CanonicalOutputProvenance;

export type SteriOutputProvenance = "MODELLED" | "UNAVAILABLE";
export type SteriInputBasis = "VERIFIED_MEASUREMENTS" | "SYNTHETIC_DEMO" | "UNAVAILABLE_MEASUREMENTS";
export type ComplaintInputSource = "PERSISTED_REPORTS" | "DEMO_HOTSPOTS" | "UNAVAILABLE";

export interface ObservedSensorReading {
  sensor_id: string;
  name: string;
  lat: number;
  lon: number;
  ph: number | null;
  ec: number | null;
  turbidity: number | null;
  flow: number | null;
  confidence?: number | null;
}

export interface SteriCalculationOptions {
  /** Must be explicitly true to allow synthetic ENVIRONMENTAL_SENSOR_REGISTRY / INDUSTRIAL_UNITS_GEO / INDUSTRIAL_OUTFALLS. Defaults to false. */
  allowSyntheticInputs?: boolean;
  /** Must be explicitly true to fall back to DEMO_GEOSPATIAL_COMPLAINTS when persisted real complaints are absent. Defaults to false. */
  allowDemoComplaints?: boolean;
  /** Optional observed monitoring station readings with finite measured parameters. */
  observedSensors?: ObservedSensorReading[];
  /** Optional server/pipeline building dataset summary across all local OSM extracts. */
  buildingSummary?: BuildingDatasetCountSummary | null;
}

/** Traceable metadata for a calculated STERI component. */
export interface SteriComponentProvenance {
  sourceType: SteriSourceType;
  inputProvenance?: CanonicalInputProvenance;
  measurementAvailability?: MeasurementAvailability;
  sourceDescription: string;
  scenario?: string;
  assumptions: string[];
  fallback?: string;
}

/** Building exposure remains outside the six-component STERI formula. */
export interface BuildingExposureIndicator {
  label: "OSM building exposure indicator";
  buildingCount: number | null;
  methodology: string;
  sourceType: "OPEN_DATA" | "DERIVED" | "UNAVAILABLE";
  countStageLabel?: string;
  rawSourceFeatureCount?: number | null;
  validPolygonFeatureCount?: number | null;
  deduplicatedDatasetCount?: number | null;
  inCanvasFootprintCount?: number | null;
  limitation: string;
}

export interface SteriScenarioInput {
  floodPreset?: "BASELINE" | "MODERATE_RAIN" | "HEAVY_RAIN" | "EXTREME_RAIN";
  rainfallPctChange?: number;
  industrialLoadPctChange?: number;
  pollutionLoadPctChange?: number;
  groundwaterExtractionPctChange?: number;
}

export interface SpatialRiskUnit {
  id: string;                    // e.g., "firka_south", "kasipalayam"
  name: string;                  // e.g., "Tiruppur South FIRKA"
  type: "firka" | "industrial_sector" | "sub_basin";
  lat: number;
  lon: number;
  areaKm2: number;
  
  // Aggregate Risk Scores
  steriScore: number | null;     // Normalized 0.00 - 1.00, or null when required inputs are unavailable
  riskCategory: RiskCategory;
  dominantFactor: keyof SteriComponentScores | null;
  dominantFactorLabel: string;
  recommendation: string;

  // Component Breakdown
  componentScores: SteriComponentScores;
  componentProvenance: Record<keyof SteriComponentScores, SteriComponentProvenance>;
  buildingExposure: BuildingExposureIndicator;

  // Provenance & Metadata
  confidence: number | null;     // Observed validation confidence only; null when unvalidated or synthetic
  outputProvenance?: SteriOutputProvenance;
  inputBasis?: SteriInputBasis;
  hasSyntheticInputs?: boolean;
  hasMeasuredSensorInputs?: boolean;
  hasObservedComplaints?: boolean;
  complaintInputSource?: ComplaintInputSource;
  unavailableComponents?: Array<keyof SteriComponentScores>;
  timestamp: string;
  provenance: SpatialDataProvenance;
  canonicalProvenance?: CanonicalProvenance;
  metrics: SpatialMetrics;
}

export interface SteriCityOverview {
  citywideScore: number | null;
  citywideCategory: RiskCategory;
  totalSpatialUnits: number;
  dominantCitywideFactor: string;
  weights: SteriWeights;
  units: SpatialRiskUnit[];
  timestamp: string;
  scenario: Required<SteriScenarioInput>;
  baselineCitywideScore: number | null;
  scenarioDelta: number | null;
  outputProvenance?: SteriOutputProvenance;
  inputBasis?: SteriInputBasis;
  allowSyntheticInputs?: boolean;
  allowDemoComplaints?: boolean;
  hasSyntheticInputs?: boolean;
  hasMeasuredSensorInputs?: boolean;
  hasObservedComplaints?: boolean;
  unavailableComponents?: Array<keyof SteriComponentScores>;
  complaintInputProvenance?: {
    sourceType: "DERIVED" | "SIMULATED" | "UNAVAILABLE";
    source: string;
    count: number | null;
  };
  buildingSummary?: BuildingDatasetCountSummary | null;
  canonicalProvenance?: CanonicalProvenance;
  modelInfo: {
    name: string;
    version: string;
    formula: string;
    description: string;
  };
}

export interface SteriModelComparison {
  steriWeighted: SteriCityOverview;
  baselineEqualWeight: SteriCityOverview;
  maxRiskConservative: SteriCityOverview;
  comparisonMetrics: {
    maxDeltaUnitId: string;
    maxDeltaUnitName: string;
    scoreDelta: number | null;
    explanation: string;
  };
}
