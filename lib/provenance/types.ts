/** Epistemic classification for computed, retrieved, or displayed outputs. */
export type CanonicalOutputProvenance =
  | "MEASURED"
  | "MODELLED"
  | "SIMULATED"
  | "ESTIMATED"
  | "DERIVED"
  | "OPEN_DATA"
  | "HISTORICAL"
  | "UNAVAILABLE";

/** Classification of the underlying input basis feeding a result or map layer. */
export type CanonicalInputProvenance =
  | "VERIFIED_OBSERVATIONS"
  | "PERSISTED_REPORTS"
  | "OPEN_DATA_GEOMETRY"
  | "HISTORICAL_ASSESSMENT"
  | "STATIC_ESTIMATED_PARAMS"
  | "SYNTHETIC_DEMO"
  | "MIXED"
  | "UNAVAILABLE";

/** Explicit availability state for quantitative field measurements. */
export type MeasurementAvailability =
  | "AVAILABLE"
  | "PARTIAL"
  | "METADATA_ONLY"
  | "UNAVAILABLE";

/** Basis for confidence and uncertainty metrics when present. */
export type UncertaintyBasis =
  | "OBSERVED_VARIANCE"
  | "EMPIRICAL_HEURISTIC"
  | "UNVALIDATED_SYNTHETIC"
  | "UNAVAILABLE";

export interface CanonicalSourceMetadata {
  name: string;
  authority: string | null;
  datasetStage: string | null;
  spatialResolutionMeters: number | null;
  observedAt: string | null;
  hasTelemetryReadings: boolean;
  caveats: string[];
}

export interface CanonicalMethodologyMetadata {
  name: string;
  version: string | null;
  /** Strictly tri-state: true/false only when known; null when not established. */
  isValidatedAgainstObservations: boolean | null;
  assumptions: string[];
  limitations: string[];
}

export interface CanonicalUncertaintyMetadata {
  available: boolean;
  /** Validated [0, 1] confidence only when supported by a defined method; else null. */
  confidence: number | null;
  /** Numeric margin only when supported by an uncertainty calculation; else null. */
  uncertaintyMargin: number | null;
  basis: UncertaintyBasis;
  note: string | null;
}

/** Shared layered provenance model separating output, input, availability, source, methodology, and uncertainty. */
export interface CanonicalProvenance {
  outputProvenance: CanonicalOutputProvenance;
  inputProvenance: CanonicalInputProvenance;
  measurementAvailability: MeasurementAvailability;
  sources: CanonicalSourceMetadata[];
  methodology: CanonicalMethodologyMetadata | null;
  uncertainty: CanonicalUncertaintyMetadata;
  /** Genuine observation or computation timestamp if supplied; null when unavailable. */
  timestamp: string | null;
  disclaimer: string | null;
}

// Legacy Digital Twin card vocabulary retained for non-breaking migration of existing callers.
export type DataStatus = "OPEN_DATA" | "DERIVED" | "SIMULATED" | "MODELLED" | "UNAVAILABLE";

export interface DataProvenance {
  provenanceId: string;
  targetObjectId: string;
  targetObjectName: string;
  source: string;
  sourceType: DataStatus;
  timestamp: string | null;
  spatialLocation: string;
  dataStatus: DataStatus;
  processingStatus: "SOURCE_METADATA" | "DERIVED_CALCULATION" | "SIMULATION_MODEL";
  modelVersion?: string;
  calculationVersion?: string;
  canonical?: CanonicalProvenance;
}
