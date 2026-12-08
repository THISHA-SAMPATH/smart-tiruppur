// ---------------------------------------------------------------------------
// FLOOD-RISK SCREENING & SCENARIO ENGINE — TYPES
// Multi-criteria spatial screening estimation from static sector parameters & rainfall presets.
// ---------------------------------------------------------------------------

import type { CanonicalProvenance } from "../provenance/types";

export type FloodScenarioPreset = "BASELINE" | "MODERATE_RAIN" | "HEAVY_RAIN" | "EXTREME_RAIN";

export type FloodProvenanceCategory = "MODELLED" | "ESTIMATED" | "UNAVAILABLE";

export interface FloodMethodologyProvenance {
  outputProvenance: "MODELLED";
  parameterProvenance: "ESTIMATED";
  rasterDemProvenance: "UNAVAILABLE";
  elevationInputSource: "STATIC_SECTOR_PARAMETERS";
  demResolutionMeters: number | null;
  demDatasetStatus: string;
  riverGeometrySource: string;
  drainageNetworkSource: string;
  disclaimer: string;
}

export interface FloodScenarioConfig {
  preset: FloodScenarioPreset;
  rainfallMmDay: number;
  rainfallDurationHours: number;
  riverFlowM3s: number;
  description: string;
}

export interface AffectedZoneRisk {
  zoneId: string;
  zoneName: string;
  elevationMetersASL: number;
  slopeDegrees: number;
  riverProximityMeters: number;
  accumulationDepthMeters: number;
  floodRiskScore: number;         // 0.00 to 1.00
  riskCategory: "LOW" | "MODERATE" | "HIGH" | "VERY HIGH" | "CRITICAL";
  estimatedAffectedInfrastructure: string[];
  nearbyCitizenComplaintsCount: number | null;
  observedComplaintsProvenance?: "DERIVED" | "UNAVAILABLE";
  inspectionSegmentsRequired: string[];
}

export interface FloodAnalysisOptions {
  /** Optional queried persisted citizen complaint counts keyed by zoneId. */
  citizenComplaintCountsByZone?: Record<string, number>;
}

export interface FloodAnalysisResult {
  scenario: FloodScenarioConfig;
  modelType: "Terrain-based flood risk estimation";
  modelDescription: string;
  citywideMaxAccumulationMeters: number;
  highRiskZonesCount: number;
  affectedZones: AffectedZoneRisk[];
  methodologyProvenance: FloodMethodologyProvenance;
  canonicalProvenance: CanonicalProvenance;
  timestamp: string;
}
