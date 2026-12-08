import type {
  CanonicalOutputProvenance,
  CanonicalProvenance,
} from "../provenance/types";

export type EvidenceGrade =
  | "A_MEASURED"
  | "B_DERIVED"
  | "C_MODELLED"
  | "D_HISTORICAL"
  | "E_SIMULATED"
  | "UNAVAILABLE";

export interface EvidenceInput {
  sourceType: CanonicalOutputProvenance | string;
  observedAt?: string | null;
  missing?: boolean;
  sourceName?: string;
  authority?: string | null;
}

export interface EvidenceEvaluation {
  grade: EvidenceGrade;
  confidence: number | null;
  sufficient: boolean;
  completeness: number;
  validInputCount: number;
  totalInputCount: number;
  missingTimestampCount: number;
  oldestObservedAt: string | null;
  explanation: string;
  canonicalProvenance: CanonicalProvenance;
}

export interface Alert {
  id: string;
  entityId: string;
  severity: string;
  grade: EvidenceGrade;
  sources: EvidenceInput[];
  confidence: number | null;
  createdAt: string;
  hash: string;
  prevHash: string | null;
}
