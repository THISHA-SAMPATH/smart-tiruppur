import { EvidenceEvaluation, EvidenceGrade, EvidenceInput } from "./types";
import type {
  CanonicalInputProvenance,
  CanonicalOutputProvenance,
  MeasurementAvailability,
} from "../provenance/types";
import {
  buildCanonicalProvenance,
  normalizeOutputProvenance,
} from "../provenance/adapters";

const GRADE_RANK: Record<EvidenceGrade, number> = {
  A_MEASURED: 0,
  B_DERIVED: 1,
  C_MODELLED: 2,
  D_HISTORICAL: 3,
  E_SIMULATED: 4,
  UNAVAILABLE: 5,
};

function mapProvenanceToGrade(prov: CanonicalOutputProvenance): EvidenceGrade {
  switch (prov) {
    case "MEASURED":
      return "A_MEASURED";
    case "DERIVED":
      return "B_DERIVED";
    case "MODELLED":
    case "ESTIMATED":
    case "OPEN_DATA":
      return "C_MODELLED";
    case "HISTORICAL":
      return "D_HISTORICAL";
    case "SIMULATED":
      return "E_SIMULATED";
    case "UNAVAILABLE":
    default:
      return "UNAVAILABLE";
  }
}

function mapGradeToOutputProvenance(grade: EvidenceGrade): CanonicalOutputProvenance {
  switch (grade) {
    case "A_MEASURED":
      return "MEASURED";
    case "B_DERIVED":
      return "DERIVED";
    case "C_MODELLED":
      return "MODELLED";
    case "D_HISTORICAL":
      return "HISTORICAL";
    case "E_SIMULATED":
      return "SIMULATED";
    case "UNAVAILABLE":
    default:
      return "UNAVAILABLE";
  }
}

/**
 * Evaluates source evidence quality, completeness, and timestamp recency.
 * Never fabricates a C_SIMULATED grade on empty/missing evidence and never
 * treats missing observedAt timestamps as recent 24h observations.
 */
export function gradeEvidence(inputs: EvidenceInput[], now = new Date()): EvidenceEvaluation {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    const explanation = "Insufficient evidence: no evidence inputs supplied.";
    return {
      grade: "UNAVAILABLE",
      confidence: null,
      sufficient: false,
      completeness: 0,
      validInputCount: 0,
      totalInputCount: 0,
      missingTimestampCount: 0,
      oldestObservedAt: null,
      explanation,
      canonicalProvenance: buildCanonicalProvenance({
        outputProvenance: "UNAVAILABLE",
        inputProvenance: "UNAVAILABLE",
        measurementAvailability: "UNAVAILABLE",
        methodology: {
          name: "Evidence Completeness & Recency Evaluator",
          version: "v2.0-Canonical",
          isValidatedAgainstObservations: null,
          limitations: [explanation],
        },
        uncertainty: { supported: false, basis: "UNAVAILABLE", note: explanation },
        timestamp: null,
      }),
    };
  }

  const normalized = inputs.map((input) => {
    const prov = normalizeOutputProvenance(input.sourceType);
    const isPresent = input.missing !== true && prov !== "UNAVAILABLE";
    const parsedMs =
      typeof input.observedAt === "string" && input.observedAt.trim() !== ""
        ? Date.parse(input.observedAt)
        : Number.NaN;
    return {
      raw: input,
      prov,
      isPresent,
      observedAtMs: Number.isFinite(parsedMs) ? parsedMs : null,
      grade: isPresent ? mapProvenanceToGrade(prov) : ("UNAVAILABLE" as EvidenceGrade),
    };
  });

  const present = normalized.filter((item) => item.isPresent);
  if (present.length === 0) {
    const explanation =
      "Insufficient evidence: all supplied evidence inputs are marked missing or unavailable.";
    return {
      grade: "UNAVAILABLE",
      confidence: null,
      sufficient: false,
      completeness: 0,
      validInputCount: 0,
      totalInputCount: inputs.length,
      missingTimestampCount: 0,
      oldestObservedAt: null,
      explanation,
      canonicalProvenance: buildCanonicalProvenance({
        outputProvenance: "UNAVAILABLE",
        inputProvenance: "UNAVAILABLE",
        measurementAvailability: "UNAVAILABLE",
        methodology: {
          name: "Evidence Completeness & Recency Evaluator",
          version: "v2.0-Canonical",
          isValidatedAgainstObservations: null,
          limitations: [explanation],
        },
        uncertainty: { supported: false, basis: "UNAVAILABLE", note: explanation },
        timestamp: null,
      }),
    };
  }

  const weakestGrade = present
    .map((p) => p.grade)
    .sort((a, b) => GRADE_RANK[b] - GRADE_RANK[a])[0];

  const completeness = Number((present.length / inputs.length).toFixed(4));
  const missingTimestampItems = present.filter((p) => p.observedAtMs === null);
  const missingTimestampCount = missingTimestampItems.length;
  const anySimulated = present.some((p) => p.prov === "SIMULATED");

  const validTimestampsMs = present
    .map((p) => p.observedAtMs)
    .filter((ms): ms is number => ms !== null);
  const oldestObservedAt =
    validTimestampsMs.length > 0 ? new Date(Math.min(...validTimestampsMs)).toISOString() : null;

  let confidence: number | null = null;
  let sufficient = false;
  let explanation: string;

  if (anySimulated) {
    explanation = `Graded ${weakestGrade} over ${present.length}/${inputs.length} inputs; contains synthetic/simulated source(s) so confidence is null.`;
  } else if (missingTimestampCount > 0) {
    explanation = `Graded ${weakestGrade} over ${present.length}/${inputs.length} inputs; confidence is null because ${missingTimestampCount} present input(s) lack a valid observedAt timestamp.`;
  } else {
    const maxAgeHours = Math.max(
      0,
      ...validTimestampsMs.map((ms) => (now.getTime() - ms) / 36e5),
    );
    confidence = Number(
      Math.max(0, Math.min(1, completeness * Math.exp(-maxAgeHours / 168))).toFixed(4),
    );
    sufficient = completeness >= 1;
    explanation = sufficient
      ? `Graded ${weakestGrade} with ${present.length}/${inputs.length} complete timestamped inputs (max age ${maxAgeHours.toFixed(1)}h).`
      : `Partial evidence (${present.length}/${inputs.length} inputs present); completeness factor applied.`;
  }

  const outputProvenance = mapGradeToOutputProvenance(weakestGrade);
  const hasMeasured = present.some((p) => p.prov === "MEASURED");
  const distinctProvs = new Set(present.map((p) => p.prov));
  const inputProvenance: CanonicalInputProvenance = anySimulated
    ? distinctProvs.size > 1
      ? "MIXED"
      : "SYNTHETIC_DEMO"
    : distinctProvs.size > 1
      ? "MIXED"
      : hasMeasured
        ? "VERIFIED_OBSERVATIONS"
        : present.some((p) => p.prov === "DERIVED")
          ? "PERSISTED_REPORTS"
          : present.some((p) => p.prov === "HISTORICAL")
            ? "HISTORICAL_ASSESSMENT"
            : present.some((p) => p.prov === "OPEN_DATA")
              ? "OPEN_DATA_GEOMETRY"
              : "STATIC_ESTIMATED_PARAMS";

  const measurementAvailability: MeasurementAvailability = hasMeasured
    ? present.every((p) => p.prov === "MEASURED") && completeness === 1
      ? "AVAILABLE"
      : "PARTIAL"
    : present.every((p) => p.prov === "OPEN_DATA")
      ? "METADATA_ONLY"
      : "UNAVAILABLE";

  return {
    grade: weakestGrade,
    confidence,
    sufficient,
    completeness,
    validInputCount: present.length,
    totalInputCount: inputs.length,
    missingTimestampCount,
    oldestObservedAt,
    explanation,
    canonicalProvenance: buildCanonicalProvenance({
      outputProvenance,
      inputProvenance,
      measurementAvailability,
      sources: present.map((p) => ({
        name: p.raw.sourceName || `Evidence input (${p.prov})`,
        authority: p.raw.authority ?? null,
        observedAt: p.observedAtMs !== null ? new Date(p.observedAtMs).toISOString() : null,
        hasTelemetryReadings: p.prov === "MEASURED",
        caveats: p.observedAtMs === null ? ["observedAt timestamp missing"] : [],
      })),
      methodology: {
        name: "Evidence Completeness & Recency Evaluator",
        version: "v2.0-Canonical",
        isValidatedAgainstObservations: null,
        assumptions: ["Weakest-source grading with 168h exponential recency weighting when all timestamps exist."],
        limitations: confidence === null ? [explanation] : [],
      },
      uncertainty: {
        supported: confidence !== null,
        confidence,
        basis: anySimulated
          ? "UNVALIDATED_SYNTHETIC"
          : confidence !== null
            ? "EMPIRICAL_HEURISTIC"
            : "UNAVAILABLE",
        note: confidence === null ? explanation : null,
      },
      timestamp: oldestObservedAt,
    }),
  };
}
