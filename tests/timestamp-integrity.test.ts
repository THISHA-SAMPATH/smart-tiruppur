import assert from "node:assert/strict";
import test from "node:test";
import { gradeEvidence } from "../lib/evidence/grade";
import { HeuristicTimePointProvider } from "../lib/prediction/providers/heuristicProvider";
import { buildCanonicalProvenance } from "../lib/provenance/adapters";
import { parseStrictIsoTimestamp } from "../lib/provenance/timestamps";

test("strict ISO timestamp parser validates calendar dates, clock fields, and explicit timezone offsets", () => {
  assert.equal(
    parseStrictIsoTimestamp("2026-12-08T10:15:30Z")?.normalizedIso,
    "2026-12-08T10:15:30.000Z",
  );
  assert.equal(
    parseStrictIsoTimestamp("2026-12-08T15:45:30+05:30")?.normalizedIso,
    "2026-12-08T10:15:30.000Z",
  );
  assert.ok(parseStrictIsoTimestamp("2024-02-29T12:00:00Z"));
  assert.equal(parseStrictIsoTimestamp("2025-02-29T12:00:00Z"), null);

  for (const timestamp of [
    "2026-02-31T12:00:00Z",
    "2026-13-01T00:00:00Z",
    "2026-04-31T12:00:00Z",
    "2026-01-01T24:00:00Z",
    "2026-01-01T12:60:00Z",
    "2026-01-01T12:00:60Z",
    "2026-01-01T12:00:00+14:01",
    "2026-01-01T12:00:00+15:00",
    "2026-01-01T12:00:00+05:60",
    "2026-01-01T12:00:00-00:00",
    "2026-01-01T12:00:00",
    "2026-01-01",
    "not-a-date",
  ]) {
    assert.equal(parseStrictIsoTimestamp(timestamp), null, `expected rejection for ${timestamp}`);
  }
  assert.equal(parseStrictIsoTimestamp(null), null);

  const canonical = buildCanonicalProvenance({
    outputProvenance: "MEASURED",
    inputProvenance: "VERIFIED_OBSERVATIONS",
    measurementAvailability: "AVAILABLE",
    timestamp: "2026-02-31T12:00:00Z",
    sources: [
      { name: "invalid source time", observedAt: "2026-02-31T12:00:00Z" },
      { name: "valid offset source time", observedAt: "2026-12-08T15:45:30+05:30" },
    ],
  });
  assert.equal(canonical.timestamp, null);
  assert.equal(canonical.sources[0].observedAt, null);
  assert.equal(canonical.sources[1].observedAt, "2026-12-08T15:45:30+05:30");
});

test("prediction provider and evidence recency fail closed on malformed source timestamps", async () => {
  const provider = new HeuristicTimePointProvider();
  const prediction = await provider.predict(
    "station_1",
    "water_quality",
    { ec: 1200 },
    "+1h",
    { inputProvenance: "VERIFIED_OBSERVATIONS", observedAt: "2026-02-31T12:00:00Z" },
  );
  assert.equal(prediction.timestamp, null);
  assert.equal(prediction.canonicalProvenance.timestamp, null);
  assert.equal(prediction.series[0].timestamp, "Input anchor");

  const history = await provider.predict(
    "station_1",
    "water_quality",
    {
      ec: 1200,
      historicalSeries: [
        { timestamp: "2026-02-31T12:00:00Z", value: 1100 },
        { timestamp: "2026-12-08T15:45:30+05:30", value: 1150 },
      ],
    },
    "+1h",
    { inputProvenance: "VERIFIED_OBSERVATIONS" },
  );
  const historicalPoints = history.series.filter((point) => !point.isForecast);
  assert.deepEqual(historicalPoints.map((point) => point.timestamp), [
    "2026-12-08T10:15:30.000Z",
    "Input anchor",
  ]);

  const now = new Date("2026-03-03T12:00:00Z");
  const malformedEvidence = gradeEvidence(
    [{ sourceType: "MEASURED", observedAt: "2026-02-31T12:00:00Z" }],
    now,
  );
  assert.equal(malformedEvidence.missingTimestampCount, 1);
  assert.equal(malformedEvidence.confidence, null);
  assert.equal(malformedEvidence.sufficient, false);
  assert.equal(malformedEvidence.oldestObservedAt, null);
  assert.equal(malformedEvidence.canonicalProvenance.sources?.[0]?.observedAt, null);
});
