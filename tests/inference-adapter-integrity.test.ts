import assert from "node:assert/strict";
import test from "node:test";
import { adaptHariEvent, mapLedgerEntryToContractEvent } from "../lib/adapter";
import type { HariSimulateEventResponse, LedgerEntry } from "../lib/types";

function inferenceResponse(overrides: Partial<HariSimulateEventResponse> = {}): HariSimulateEventResponse {
  return {
    event_id: "inference_event_001",
    posterior_top3: [
      { unit: "U007", probability: 0.8 },
      { unit: "U001", probability: 0.2 },
    ],
    decision: { decision: "INVESTIGATE", confidence: 0.8, unit: "U007" },
    sensor_health: { missing_count: 0, drift_detected: false },
    ...overrides,
  };
}

test("inference adapter preserves explicit zero confidence and does not impute missing confidence", () => {
  const explicitZero = adaptHariEvent(
    inferenceResponse({ decision: { decision: "INVESTIGATE", confidence: 0, unit: "U007" } }),
  );
  assert.equal(explicitZero.confidence, 0);
  assert.equal(explicitZero.evidence_sufficiency, "insufficient");

  const missing = adaptHariEvent(
    inferenceResponse({
      decision: { decision: "INVESTIGATE", unit: "U007" },
    }),
  );
  assert.equal(missing.confidence, null);
  assert.equal(missing.source_probability, 0.8);
  assert.equal(missing.estimated_release_severity, null);
  assert.equal(missing.evidence_sufficiency, "unknown");
});

test("inference adapter preserves only a supplied valid event timestamp", () => {
  const missing = adaptHariEvent(inferenceResponse());
  assert.equal(missing.timestamp, null);

  const suppliedTimestamp = "2026-12-08T10:15:30.000Z";
  assert.equal(
    adaptHariEvent(inferenceResponse({ timestamp: suppliedTimestamp })).timestamp,
    suppliedTimestamp,
  );
  assert.equal(
    adaptHariEvent(inferenceResponse({ timestamp: "not-a-timestamp" })).timestamp,
    null,
  );
  assert.equal(
    adaptHariEvent(inferenceResponse({ timestamp: "2026-02-31T12:00:00Z" })).timestamp,
    null,
  );
  assert.equal(
    adaptHariEvent(inferenceResponse({ timestamp: "2026-12-08T15:45:30+05:30" })).timestamp,
    "2026-12-08T10:15:30.000Z",
  );
});

test("inference adapter keeps absent or incomplete sensor health unknown and requires complete evidence", () => {
  const missingHealth = adaptHariEvent(inferenceResponse({ sensor_health: undefined }));
  assert.deepEqual(missingHealth.sensor_conditions, {
    missing_sensor_count: null,
    drift_detected: null,
  });
  assert.equal(missingHealth.evidence_sufficiency, "unknown");

  const partialHealth = adaptHariEvent(
    inferenceResponse({ sensor_health: { missing_count: 0 } }),
  );
  assert.equal(partialHealth.sensor_conditions.missing_sensor_count, 0);
  assert.equal(partialHealth.sensor_conditions.drift_detected, null);
  assert.equal(partialHealth.evidence_sufficiency, "unknown");

  const explicitZeroHealth = adaptHariEvent(
    inferenceResponse({ sensor_health: { missing_count: 0, drift_detected: false } }),
  );
  assert.equal(explicitZeroHealth.sensor_conditions.missing_sensor_count, 0);
  assert.equal(explicitZeroHealth.sensor_conditions.drift_detected, false);
  assert.equal(explicitZeroHealth.evidence_sufficiency, "adequate");

  const noCandidateGap = adaptHariEvent(
    inferenceResponse({ posterior_top3: [{ unit: "U007", probability: 0.8 }] }),
  );
  assert.equal(noCandidateGap.evidence_sufficiency, "unknown");
});

test("ledger mapping keeps absent confidence and sensor health unknown", () => {
  const incompleteEntry = {
    event_id: "ledger_event_001",
    timestamp: "2026-12-09T00:00:00.000Z",
    unit_id: "unit_007",
    decision: "investigate",
    confidence: null,
    model_version: "ledger-v1",
    regulator_action: null,
    previous_hash: "prev",
    current_hash: "current",
  } as unknown as LedgerEntry;
  const mapped = mapLedgerEntryToContractEvent(incompleteEntry);
  assert.equal(mapped.confidence, null);
  assert.equal(mapped.evidence_sufficiency, "unknown");
  assert.deepEqual(mapped.sensor_conditions, {
    missing_sensor_count: null,
    drift_detected: null,
  });

  const zeroEntry = mapLedgerEntryToContractEvent({
    ...incompleteEntry,
    confidence: 0,
  });
  assert.equal(zeroEntry.confidence, 0);
  assert.equal(zeroEntry.evidence_sufficiency, "insufficient");
});
