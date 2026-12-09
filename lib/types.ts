// ---------------------------------------------------------------------------
// CONTRACT SHAPE — what the dashboard and Vamika's ledger were designed
// around (see contracts/inference_event_contract.md and the project brief).
// This is the shape every part of the UI renders against. Anything coming
// from Haripriya's real API gets translated into this shape by lib/adapter.ts
// before it ever reaches a component.
// ---------------------------------------------------------------------------

export type Decision = "investigate" | "abstain" | "normal";

export interface TopCandidate {
  unit_id: string;
  probability: number;
}

export interface ContractEvent {
  event_id: string;
  timestamp: string | null;
  status: "flagged" | "normal";
  decision: Decision;
  most_likely_source: string | null;
  source_probability: number | null;
  top_candidates: TopCandidate[];
  estimated_release_severity: "low" | "medium" | "high" | null;
  confidence: number | null;
  evidence_sufficiency: "adequate" | "insufficient" | "unknown";
  sensor_conditions: {
    missing_sensor_count: number | null;
    drift_detected: boolean | null;
  };
  explanation: string;
  model_version: string;
  source: "ledger" | "adapter";
  regulator_action: string | null;
}

// ---------------------------------------------------------------------------
// VAMIKA'S LEDGER — matches what's actually implemented in
// smart-tiruppur/ledger/app. Field names below were read directly out of
// ledger/app/schemas.py, routers/units.py, routers/ledger.py, routers/verify.py.
// ---------------------------------------------------------------------------

export interface LedgerUnit {
  unit_id: string; // "unit_001".."unit_012"
  name: string;
  cetp_zld_status: string;
  reuse_percentage: number;
  renewable_energy_percentage: number;
  compliance_status: string;
  certifications: string[];
}

export interface LedgerEntry {
  event_id: string;
  timestamp: string;
  unit_id: string;
  decision: string;
  confidence: number | null;
  model_version: string;
  regulator_action: string | null;
  previous_hash: string;
  current_hash: string;
}

export interface RegulatorActionResponse {
  ok: boolean;
  regulator_action?: string | null;
}

export interface UnitLedgerResponse {
  unit_id: string;
  entries: LedgerEntry[];
  chain_valid: boolean;
  /** External ledger assertion only; local SHA-256 chain verification is not independently performed. */
  upstream_chain_valid?: boolean;
  independently_verified?: boolean;
}

export interface DppResponse {
  unit_id: string;
  unit_profile: LedgerUnit;
  compliance_summary: string;
  reuse_and_energy: {
    reuse_percentage: number;
    renewable_energy_percentage: number;
  };
  recent_environmental_evidence: {
    status: string;
    last_event_id: string | null;
    confidence: number | null;
  };
  issue_date: string;
  verification_id: string;
  qr_url: string;
  is_fallback?: boolean;
}

/** The raw DPP shape returned by the ledger service. */
export interface LedgerDppResponse {
  unit: LedgerUnit;
  compliance_summary: {
    cetp_zld_status: string;
    compliance_status: string;
    certifications: string[];
  };
  environmental_evidence: {
    status: string;
    latest_confidence: number | null;
  };
  issue_date: string;
  verification_id: string;
  qr_url: string;
}

export type VerificationStatus = "VERIFIED" | "INVALID" | "UNVERIFIABLE";

export interface VerifyResponse {
  verification_id: string;
  unit_id: string;
  valid: boolean;
  issue_date: string;
  compliance_status: string;
}

export interface VerificationOutcome {
  status: VerificationStatus;
  verification_id: string;
  data: VerifyResponse | null;
  httpStatus: number | null;
  error: string | null;
  fetchedAt: string | null;
}

// ---------------------------------------------------------------------------
// HARIPRIYA'S RAW API — matches what's actually implemented in
// noyyalsense-main/api/main.py + inference/attribution.py. NOT the contract
// shape — this is the real POST /infer and POST /simulate_event response.
// Unit ids here are "U001".."U012", not "unit_001".."unit_012".
// ---------------------------------------------------------------------------

export interface HariPosteriorEntry {
  unit: string; // "U007"
  probability: number;
}

export interface HariDecision {
  decision: "INVESTIGATE" | "ABSTAIN";
  unit?: string; // present when decision is INVESTIGATE
  confidence?: number | null;
  reason?: string; // present when decision is ABSTAIN
}

export interface HariSensorHealth {
  missing_count?: number | null;
  drift_detected?: boolean | null;
  [sensorId: string]: unknown;
}

export interface HariSimulateEventResponse {
  event_id: string;
  /** Source event/computation time when explicitly supplied by inference; never adapter time. */
  timestamp?: string | null;
  // The inference service has returned both an array and a unit-to-score map.
  posterior_top3: HariPosteriorEntry[] | Record<string, number>;
  decision: HariDecision;
  sensor_health?: HariSensorHealth | null;
}

/** One timestamped measurement from Haripriya's GET /readings endpoint. */
export interface SensorReading {
  timestamp: string;
  ph: number;
  ec: number;
  turbidity: number;
  flow: number;
}

export interface HariReadingsResponse {
  sensor: string;
  readings: SensorReading[];
}

// ---------------------------------------------------------------------------
// GROUNDWATER SERVICE — CGWB baseline figures and simulated scenarios.
// ---------------------------------------------------------------------------

export type GroundwaterRisk =
  | "Safe"
  | "Semi Critical"
  | "Critical"
  | "Over Exploited";

export interface GroundwaterZone {
  zone_id: string;
  name: string;
  assessment_year: number;
  num_piezometers: number;
  canonicalProvenance?: import("./provenance/types").CanonicalProvenance;
  provenance?: GroundwaterProvenance;
}

export interface CgwbBaseline {
  annual_extractable_resource_ham: number;
  total_extraction_ham: number;
  stage_percent: number;
  category: GroundwaterRisk;
}

export interface GroundwaterSimulation {
  status: "assessed";
  estimated_extraction_ham: number;
  resource_ham: number;
  estimated_stage_percent: number;
  /** Upstream calibrated confidence, when supplied. Not populated from completeness ratios. */
  confidence: number | null;
  /** Valid observation entries divided by total entries; this is completeness, not confidence. */
  data_completeness?: number | null;
  risk: GroundwaterRisk;
  observations: Array<number | null>;
  valid_observations: number;
  total_observations: number;
}

export interface GroundwaterProvenance {
  source: string | null;
  has_live_observation_timestamps: boolean | null;
  has_station_provenance: boolean | null;
  limitation: string;
  /** Sanitized upstream claims retained as unverified metadata, never as canonical assertions. */
  upstream_metadata?: Record<string, unknown>;
}

export interface GroundwaterAssessment extends GroundwaterZone {
  cgwb_baseline: CgwbBaseline;
  simulation: GroundwaterSimulation;
  provenance?: GroundwaterProvenance;
  canonicalProvenance?: import("./provenance/types").CanonicalProvenance;
}
