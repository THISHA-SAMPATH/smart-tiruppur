import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canonicalJsonStringify,
  computeActionAuditHash,
  computeActionRequestFingerprint,
  createActionAuditChainVerifier,
  normalizeChangedFields,
  verifyActionAuditChain,
  type ActionAuditHashInput,
  type ActionAuditVerifyRecord,
} from "../lib/actions/audit-hash";

function buildSignedEntry(
  input: Omit<ActionAuditHashInput, "prevHash"> & { prevHash: string | null },
): ActionAuditVerifyRecord {
  return {
    ...input,
    hash: computeActionAuditHash(input),
  };
}

describe("Phase 2C.1: Canonical JSON serialization & request fingerprinting", () => {
  it("serializes equivalent objects identically regardless of key order or undefined properties", () => {
    const a = {
      z: 10,
      a: "hello",
      nested: {
        second: true,
        first: [1, -0, undefined, { y: "b", x: "a" }],
        ignored: undefined,
      },
      optional: undefined,
      timestamp: new Date("2026-12-05T04:15:30.123Z"),
    };
    const b = {
      timestamp: new Date("2026-12-05T04:15:30.123Z"),
      nested: {
        first: [1, 0, null, { x: "a", y: "b" }],
        second: true,
      },
      a: "hello",
      z: 10,
    };

    assert.equal(canonicalJsonStringify(a), canonicalJsonStringify(b));
    assert.equal(
      canonicalJsonStringify(a),
      '{"a":"hello","nested":{"first":[1,0,null,{"x":"a","y":"b"}],"second":true},"timestamp":"2026-12-05T04:15:30.123Z","z":10}',
    );
  });

  it("supports shared non-circular references while rejecting cycles and non-finite numbers", () => {
    const shared = { tag: "ward_14" };
    assert.equal(
      canonicalJsonStringify({ first: shared, second: shared }),
      '{"first":{"tag":"ward_14"},"second":{"tag":"ward_14"}}',
    );

    const circular: Record<string, unknown> = { name: "loop" };
    circular.self = circular;
    assert.throws(() => canonicalJsonStringify(circular), /circular/i);
    assert.throws(() => canonicalJsonStringify({ score: Number.NaN }), /non-finite/i);
    assert.throws(() => canonicalJsonStringify({ score: Number.POSITIVE_INFINITY }), /non-finite/i);
    assert.throws(() => canonicalJsonStringify(undefined), /undefined/i);
    assert.throws(() => canonicalJsonStringify(new Date("invalid-date")), /invalid Date/i);
  });

  it("produces deterministic request fingerprints and detects mismatched idempotency payloads", () => {
    const base = computeActionRequestFingerprint({
      method: "patch",
      actionId: "act_001",
      expectedVersion: 3,
      body: {
        status: "ASSIGNED",
        assignedToLabel: "TNPCB Inspection Cell",
        actionNotes: "Dispatch team immediately",
        ignoredOptional: undefined,
      },
    });

    const reordered = computeActionRequestFingerprint({
      method: "PATCH",
      actionId: "act_001",
      expectedVersion: 3,
      body: {
        actionNotes: "Dispatch team immediately",
        status: "ASSIGNED",
        assignedToLabel: "TNPCB Inspection Cell",
      },
    });

    const modifiedNotes = computeActionRequestFingerprint({
      method: "PATCH",
      actionId: "act_001",
      expectedVersion: 3,
      body: {
        status: "ASSIGNED",
        assignedToLabel: "TNPCB Inspection Cell",
        actionNotes: "Hold until morning",
      },
    });

    const modifiedVersion = computeActionRequestFingerprint({
      method: "PATCH",
      actionId: "act_001",
      expectedVersion: 4,
      body: {
        status: "ASSIGNED",
        assignedToLabel: "TNPCB Inspection Cell",
        actionNotes: "Dispatch team immediately",
      },
    });

    assert.equal(base, reordered);
    assert.match(base, /^[0-9a-f]{64}$/);
    assert.notEqual(base, modifiedNotes);
    assert.notEqual(base, modifiedVersion);
  });
});

describe("Phase 2C.1: ActionAuditEntry hash-chain & read-only verifier", () => {
  it("validates an empty audit chain cleanly", () => {
    assert.deepEqual(verifyActionAuditChain([]), {
      valid: true,
      checkedCount: 0,
      headSeq: null,
      headHash: null,
      sequenceGapCount: 0,
    });
  });

  it("verifies multi-field updates and permits strictly increasing sequences with rollback gaps", () => {
    const e1 = buildSignedEntry({
      id: "aud_001",
      seq: 1,
      actionId: "act_001",
      eventType: "CREATED",
      changedFields: normalizeChangedFields(["title", "status", "priorityScore"]),
      actorUserId: "usr_admin",
      actorNameSnapshot: "District Admin",
      actorRoleSnapshot: "ADMIN",
      beforeState: null,
      afterState: { status: "OPEN", version: 1 },
      idempotencyKey: "idem-create-1",
      requestFingerprint: "a".repeat(64),
      createdAt: "2026-12-05T04:00:00.000Z",
      prevHash: null,
    });

    // Gap from seq 1 -> seq 4 simulates rolled-back DB transactions drawing nextval(2, 3)
    const e2 = buildSignedEntry({
      id: "aud_002",
      seq: 4,
      actionId: "act_001",
      eventType: "UPDATED",
      changedFields: normalizeChangedFields(["actionNotes", "status", "assignedToLabel"]),
      actorUserId: "usr_reg",
      actorNameSnapshot: "TNPCB Inspector",
      actorRoleSnapshot: "REGULATOR",
      beforeState: { status: "OPEN", assignedToLabel: null, actionNotes: null, version: 1 },
      afterState: {
        status: "IN_PROGRESS",
        assignedToLabel: "Unit Enforcement Team B",
        actionNotes: "Sampling drain outlet",
        version: 2,
      },
      idempotencyKey: "idem-patch-1",
      requestFingerprint: "b".repeat(64),
      createdAt: "2026-12-05T04:05:00.250Z",
      prevHash: e1.hash,
    });

    // Another gap from seq 4 -> seq 9
    const e3 = buildSignedEntry({
      id: "aud_003",
      seq: 9,
      actionId: "act_001",
      eventType: "STATUS_CHANGED",
      changedFields: ["resolvedAt", "status"],
      actorUserId: "usr_reg",
      actorNameSnapshot: "TNPCB Inspector",
      actorRoleSnapshot: "REGULATOR",
      beforeState: { status: "IN_PROGRESS", version: 2 },
      afterState: { status: "RESOLVED", resolvedAt: "2026-12-05T05:00:00.000Z", version: 3 },
      createdAt: new Date("2026-12-05T05:00:00.000Z"),
      prevHash: e2.hash,
    });

    const result = verifyActionAuditChain([e1, e2, e3]);
    assert.deepEqual(result, {
      valid: true,
      checkedCount: 3,
      headSeq: 9,
      headHash: e3.hash,
      sequenceGapCount: 2,
    });

    // Also verify incremental streaming verifier matches across batch splits
    const stream = createActionAuditChainVerifier();
    for (const item of [e1, e2, e3]) {
      assert.equal(stream.push(item), null);
    }
    assert.deepEqual(stream.finish(), result);
  });

  it("detects tampered fields, broken prevHash links, duplicate genesis, and non-increasing sequences", () => {
    const e1 = buildSignedEntry({
      id: "aud_101",
      seq: 2,
      actionId: "act_010",
      eventType: "CREATED",
      changedFields: ["status"],
      actorUserId: "usr_admin",
      actorNameSnapshot: "District Admin",
      actorRoleSnapshot: "ADMIN",
      beforeState: null,
      afterState: { status: "OPEN", version: 1 },
      createdAt: "2026-12-05T04:10:00.000Z",
      prevHash: null,
    });
    const e2 = buildSignedEntry({
      id: "aud_102",
      seq: 5,
      actionId: "act_010",
      eventType: "STATUS_CHANGED",
      changedFields: ["status"],
      actorUserId: "usr_admin",
      actorNameSnapshot: "District Admin",
      actorRoleSnapshot: "ADMIN",
      beforeState: { status: "OPEN", version: 1 },
      afterState: { status: "VERIFIED", version: 2 },
      createdAt: "2026-12-05T04:11:00.000Z",
      prevHash: e1.hash,
    });

    // 1. Tampered payload without recomputing hash
    const tamperedPayload: ActionAuditVerifyRecord = {
      ...e2,
      afterState: { status: "RESOLVED", version: 2 },
    };
    const rTamper = verifyActionAuditChain([e1, tamperedPayload]);
    assert.equal(rTamper.valid, false);
    assert.equal(rTamper.failureCode, "HASH_MISMATCH");
    assert.equal(rTamper.failedEntryId, "aud_102");
    assert.equal(rTamper.headSeq, 2);

    // 2. Tampered changedFields array
    const tamperedChanged = verifyActionAuditChain([
      e1,
      { ...e2, changedFields: ["status", "assignedToLabel"] },
    ]);
    assert.equal(tamperedChanged.valid, false);
    assert.equal(tamperedChanged.failureCode, "HASH_MISMATCH");

    // 3. Tampered timestamp
    const tamperedTime = verifyActionAuditChain([
      e1,
      { ...e2, createdAt: "2026-12-05T04:11:01.000Z" },
    ]);
    assert.equal(tamperedTime.valid, false);
    assert.equal(tamperedTime.failureCode, "HASH_MISMATCH");

    // 4. Duplicate genesis row (prevHash: null on index > 0)
    const duplicateGenesis = buildSignedEntry({
      id: "aud_dup_genesis",
      seq: 6,
      actionId: "act_010",
      eventType: "NOTES_UPDATED",
      changedFields: ["actionNotes"],
      actorUserId: "usr_admin",
      actorNameSnapshot: "District Admin",
      actorRoleSnapshot: "ADMIN",
      beforeState: { actionNotes: null },
      afterState: { actionNotes: "Reset chain attempt" },
      createdAt: "2026-12-05T04:12:00.000Z",
      prevHash: null,
    });
    const rDupGenesis = verifyActionAuditChain([e1, duplicateGenesis]);
    assert.equal(rDupGenesis.valid, false);
    assert.equal(rDupGenesis.failureCode, "DUPLICATE_GENESIS");

    // 5. Invalid genesis (first row has non-null prevHash)
    const rBadGenesis = verifyActionAuditChain([e2]);
    assert.equal(rBadGenesis.valid, false);
    assert.equal(rBadGenesis.failureCode, "INVALID_GENESIS_PREV_HASH");

    // 6. Broken prevHash link (valid own hash, wrong parent)
    const brokenLink = buildSignedEntry({
      id: "aud_broken",
      seq: 8,
      actionId: "act_010",
      eventType: "NOTES_UPDATED",
      changedFields: ["actionNotes"],
      actorUserId: "usr_admin",
      actorNameSnapshot: "District Admin",
      actorRoleSnapshot: "ADMIN",
      beforeState: null,
      afterState: { actionNotes: "Wrong link" },
      createdAt: "2026-12-05T04:13:00.000Z",
      prevHash: "c".repeat(64),
    });
    const rBroken = verifyActionAuditChain([e1, brokenLink]);
    assert.equal(rBroken.valid, false);
    assert.equal(rBroken.failureCode, "BROKEN_PREV_HASH_LINK");

    // 7. Non-increasing sequence / swapped rows
    const equalSeq = verifyActionAuditChain([
      e1,
      { ...e2, seq: e1.seq },
    ]);
    assert.equal(equalSeq.valid, false);
    assert.equal(equalSeq.failureCode, "NON_INCREASING_SEQUENCE");

    // 8. Invalid sequence <= 0
    const zeroSeq = verifyActionAuditChain([{ ...e1, seq: 0 }]);
    assert.equal(zeroSeq.valid, false);
    assert.equal(zeroSeq.failureCode, "INVALID_SEQUENCE");
  });
});

