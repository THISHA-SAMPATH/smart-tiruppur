// ---------------------------------------------------------------------------
// EXPLAINABLE RISK LAYER (XAI) — DOMAIN TYPES & SCHEMAS
// Standardized reusable explanation shape with explicit scientific provenance.
// ---------------------------------------------------------------------------

import type { CanonicalOutputProvenance, CanonicalProvenance } from "@/lib/provenance/types";

export type FeatureDirection = "positive" | "negative";

export type XaiProvenanceType = CanonicalOutputProvenance;

export type ExplanationType =
  | "DETERMINISTIC_RISK_FACTOR"
  | "HEURISTIC_RANKING"
  | "UNAVAILABLE";

export interface FeatureContribution {
  feature: string;                 // Human-readable factor name
  contribution: number;            // Numeric raw factor value
  direction: FeatureDirection;     // "positive" increases risk, "negative" reduces risk
  value: number | string;          // Formatted input value or status
  normalizedContribution: number;  // Relative percentage 0-100%
  sourceProvenance?: XaiProvenanceType;
}

export interface ExplanationResult {
  id: string;
  targetName: string;
  targetType:
    | "pollution"
    | "water_quality"
    | "flood"
    | "groundwater"
    | "industrial_attribution"
    | "steri_risk"
    | "prediction";
  provenance: XaiProvenanceType;
  explanationType: ExplanationType;
  explanationTitle: string;
  overallScore: number | null;
  overallCategory: string;
  inputBasis: string;
  methodDescription: string;

  contributions: FeatureContribution[];

  calculationVersion: string;
  timestamp: string | null;
  inputDataSources: string[];
  confidence: number | null;
  uncertaintyMargin?: number | null;
  canonicalProvenance: CanonicalProvenance;
}
