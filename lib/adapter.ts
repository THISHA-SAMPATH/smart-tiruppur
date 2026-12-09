// ---------------------------------------------------------------------------
// ADAPTER LAYER
//
// Haripriya's inference service was built against a different shape than
// the shared contract (see contracts/inference_event_contract.md). Rather
// than block on her changing the API, this file is the single place that
// translates her real output into the ContractEvent shape everything else
// in the dashboard renders against.
//
// If she ever updates her API to match the contract exactly, this file is
// the only thing that should need to shrink or go away.
// ---------------------------------------------------------------------------

import type {
  ContractEvent,
  Decision,
  HariSimulateEventResponse,
  LedgerEntry,
  TopCandidate,
} from "./types";
import { parseStrictIsoTimestamp } from "./provenance/timestamps";

export function toLedgerUnitId(hariUnitId: string): string {
  const match = hariUnitId.match(/^U0*(\d+)$/i);
  if (match) {
    const num = match[1].padStart(3, "0");
    return `unit_${num}`;
  }
  return hariUnitId;
}

export function toHariUnitId(ledgerUnitId: string): string {
  const match = ledgerUnitId.match(/^unit_0*(\d+)$/i);
  if (match) {
    const num = match[1].padStart(3, "0");
    return `U${num}`;
  }
  return ledgerUnitId;
}

function normalizeDecision(raw: "INVESTIGATE" | "ABSTAIN"): Decision {
  return raw === "INVESTIGATE" ? "investigate" : "abstain";
}

function validProbability(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : null;
}

function validEventTimestamp(value: unknown): string | null {
  return parseStrictIsoTimestamp(value)?.normalizedIso ?? null;
}

function estimateSeverity(
  confidence: number | null | undefined,
  decision: Decision,
): ContractEvent["estimated_release_severity"] {
  if (decision !== "investigate" || confidence == null) return null;
  if (confidence >= 0.75) return "high";
  if (confidence >= 0.55) return "medium";
  return "low";
}

function buildExplanation(
  raw: HariSimulateEventResponse,
  decision: Decision,
  topUnitLedgerId: string | null,
  topProbability: number | null,
): string {
  if (decision === "investigate" && topUnitLedgerId) {
    const pct = topProbability != null ? Math.round(topProbability * 100) : null;
    return pct != null
      ? `Sensor pattern is most consistent with a release from ${topUnitLedgerId} (${pct}% posterior probability).`
      : `Sensor pattern is most consistent with a release from ${topUnitLedgerId}.`;
  }
  if (raw.decision.reason) return raw.decision.reason;
  return "Evidence across candidate sources was too close to make a defensible attribution.";
}

export function adaptHariEvent(raw: HariSimulateEventResponse): ContractEvent {
  const decision = normalizeDecision(raw.decision.decision);
  const posterior = Array.isArray(raw.posterior_top3)
    ? raw.posterior_top3
    : Object.entries(raw.posterior_top3).map(([unit, probability]) => ({
        unit,
        probability,
      }));
  const topCandidates: TopCandidate[] = posterior.flatMap((candidate) => {
    const probability = validProbability(candidate.probability);
    return typeof candidate.unit === "string" && candidate.unit.trim() && probability !== null
      ? [{ unit_id: toLedgerUnitId(candidate.unit), probability }]
      : [];
  });

  const mostLikelySource =
    decision === "investigate" && raw.decision.unit
      ? toLedgerUnitId(raw.decision.unit)
      : (topCandidates[0]?.unit_id ?? null);

  const suppliedConfidence = raw.decision.confidence;
  const confidence = validProbability(suppliedConfidence);
  const topPosteriorProbability = topCandidates[0]?.probability ?? null;

  const rawMissingCount = raw.sensor_health?.missing_count;
  const rawDriftDetected = raw.sensor_health?.drift_detected;
  const sensorHealthComplete =
    typeof rawMissingCount === "number" &&
    Number.isInteger(rawMissingCount) &&
    rawMissingCount >= 0 &&
    rawMissingCount <= 1000 &&
    typeof rawDriftDetected === "boolean";
  const missingCount =
    typeof rawMissingCount === "number" &&
    Number.isInteger(rawMissingCount) &&
    rawMissingCount >= 0 &&
    rawMissingCount <= 1000
      ? rawMissingCount
      : null;
  const driftDetected = typeof rawDriftDetected === "boolean" ? rawDriftDetected : null;

  const gap = topCandidates.length >= 2
    ? topCandidates[0].probability - topCandidates[1].probability
    : null;
  const evidenceSufficiency: ContractEvent["evidence_sufficiency"] =
    decision === "abstain" || confidence !== null && confidence < 0.55 || gap !== null && gap < 0.15 ||
    (missingCount !== null && missingCount > 0) || driftDetected === true
      ? "insufficient"
      : confidence !== null && sensorHealthComplete && gap !== null
        ? "adequate"
        : "unknown";

  return {
    event_id: raw.event_id,
    timestamp: validEventTimestamp(raw.timestamp),
    status: decision === "investigate" ? "flagged" : "normal",
    decision,
    most_likely_source: mostLikelySource,
    source_probability:
      decision === "investigate"
        ? (validProbability(suppliedConfidence) ?? topPosteriorProbability)
        : topPosteriorProbability,
    top_candidates: topCandidates,
    estimated_release_severity: estimateSeverity(confidence, decision),
    confidence,
    evidence_sufficiency: evidenceSufficiency,
    sensor_conditions: {
      missing_sensor_count: missingCount,
      drift_detected: driftDetected,
    },
    explanation: buildExplanation(
      raw,
      decision,
      mostLikelySource,
      topCandidates[0]?.probability ?? null,
    ),
    model_version: "haripriya-inference-v1 (adapted)",
    source: "adapter",
    regulator_action: null,
  };
}

export function mapLedgerEntryToContractEvent(
  entry: LedgerEntry,
): ContractEvent {
  const rawDecision = entry.decision?.trim().toLowerCase();

  const decision: Decision =
    rawDecision === "investigate" ||
    rawDecision === "abstain" ||
    rawDecision === "normal"
      ? rawDecision
      : "abstain";

  const confidence = validProbability(entry.confidence);

  return {
    event_id: entry.event_id,
    timestamp: entry.timestamp,
    status: decision === "investigate" ? "flagged" : "normal",
    decision,
    most_likely_source: decision === "investigate" ? entry.unit_id : null,
    source_probability: decision === "investigate" ? confidence : null,
    top_candidates: [],
    estimated_release_severity: null,
    confidence,
    evidence_sufficiency:
      decision === "abstain" || (confidence !== null && confidence < 0.55)
        ? "insufficient"
        : "unknown",
    sensor_conditions: {
      missing_sensor_count: null,
      drift_detected: null,
    },
    explanation:
      decision === "investigate"
        ? `Recorded event for ${entry.unit_id}.`
        : "Recorded as abstain — insufficient evidence.",
    model_version: entry.model_version,
    source: "ledger",
    regulator_action: entry.regulator_action,
  };
}
