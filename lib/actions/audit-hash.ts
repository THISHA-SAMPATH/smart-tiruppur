import { createHash } from "node:crypto";

export type ActionAuditEventTypeValue =
  | "CREATED"
  | "STATUS_CHANGED"
  | "ASSIGNED"
  | "NOTES_UPDATED"
  | "UPDATED"
  | "REOPENED"
  | "DISMISSED";

export interface ActionRequestFingerprintInput {
  method: string;
  actionId?: string | null;
  expectedVersion?: number | null;
  body: Record<string, unknown>;
}

export interface ActionAuditHashInput {
  id: string;
  seq: number;
  actionId: string;
  eventType: ActionAuditEventTypeValue;
  changedFields: readonly string[];
  actorUserId: string | null;
  actorNameSnapshot: string;
  actorRoleSnapshot: string;
  beforeState: unknown | null;
  afterState: unknown;
  idempotencyKey?: string | null;
  requestFingerprint?: string | null;
  createdAt: Date | string;
  prevHash: string | null;
}

export interface ActionAuditVerifyRecord extends ActionAuditHashInput {
  hash: string;
}

export type AuditChainFailureCode =
  | "INVALID_SEQUENCE"
  | "NON_INCREASING_SEQUENCE"
  | "INVALID_GENESIS_PREV_HASH"
  | "DUPLICATE_GENESIS"
  | "BROKEN_PREV_HASH_LINK"
  | "INVALID_HASH_FORMAT"
  | "HASH_MISMATCH"
  | "MALFORMED_ENTRY";

export interface AuditChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  headSeq: number | null;
  headHash: string | null;
  sequenceGapCount: number;
  failureCode?: AuditChainFailureCode;
  reason?: string;
  failedIndex?: number;
  failedEntryId?: string;
  failedSeq?: number;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function serializeCanonicalValue(value: unknown, seen: WeakSet<object>): string {
  if (value === null) {
    return "null";
  }

  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number": {
      if (!Number.isFinite(value)) {
        throw new Error(`Cannot canonically serialize non-finite number: ${String(value)}`);
      }
      // Normalize -0 to 0 to match JSON and PostgreSQL JSONB semantics.
      return Object.is(value, -0) ? "0" : JSON.stringify(value);
    }
    case "string":
      return JSON.stringify(value);
    case "bigint":
      throw new Error("Cannot canonically serialize bigint value");
    case "undefined":
    case "function":
    case "symbol":
      throw new Error(`Cannot canonically serialize ${typeof value} at value root or standalone position`);
    case "object": {
      if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) {
          throw new Error("Cannot canonically serialize invalid Date");
        }
        return JSON.stringify(value.toISOString());
      }

      if (seen.has(value)) {
        throw new Error("Cannot canonically serialize circular reference");
      }
      seen.add(value);

      try {
        if (Array.isArray(value)) {
          const serializedItems = value.map((item) => {
            if (
              item === undefined ||
              typeof item === "function" ||
              typeof item === "symbol"
            ) {
              return "null";
            }
            return serializeCanonicalValue(item, seen);
          });
          return `[${serializedItems.join(",")}]`;
        }

        const record = value as Record<string, unknown>;
        const keys = Object.keys(record)
          .filter((key) => {
            const prop = record[key];
            return (
              prop !== undefined &&
              typeof prop !== "function" &&
              typeof prop !== "symbol"
            );
          })
          .sort();

        const pairs = keys.map(
          (key) => `${JSON.stringify(key)}:${serializeCanonicalValue(record[key], seen)}`,
        );
        return `{${pairs.join(",")}}`;
      } finally {
        seen.delete(value);
      }
    }
    default:
      throw new Error(`Unsupported value type in canonical JSON: ${typeof value}`);
  }
}

/**
 * Produces deterministic UTF-8 canonical JSON with lexicographically sorted object keys,
 * omitted `undefined` object properties, and UTC ISO-8601 dates.
 */
export function canonicalJsonStringify(value: unknown): string {
  return serializeCanonicalValue(value, new WeakSet<object>());
}

export function computeSha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function normalizeChangedFields(fields: readonly string[]): string[] {
  return [...new Set(fields.map((f) => f.trim()).filter(Boolean))].sort();
}

export function normalizeTimestampIso(createdAt: Date | string): string {
  const date = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid audit timestamp: ${String(createdAt)}`);
  }
  return date.toISOString();
}

/**
 * Computes a deterministic SHA-256 fingerprint for idempotent request replay checking.
 * Reusing the same idempotency key with a different canonical request payload produces
 * a different digest so Phase 2C.2 handlers can reject mismatched retries with 409 Conflict.
 */
export function computeActionRequestFingerprint(
  input: ActionRequestFingerprintInput,
): string {
  const canonicalPayload = canonicalJsonStringify({
    method: input.method.trim().toUpperCase(),
    actionId: input.actionId ?? null,
    expectedVersion: input.expectedVersion ?? null,
    body: input.body,
  });
  return computeSha256Hex(canonicalPayload);
}

export function buildActionAuditPreimage(input: ActionAuditHashInput): Record<string, unknown> {
  if (!Number.isSafeInteger(input.seq) || input.seq < 1) {
    throw new Error(`Audit sequence must be a positive safe integer, got: ${String(input.seq)}`);
  }

  return {
    id: input.id,
    seq: input.seq,
    actionId: input.actionId,
    eventType: input.eventType,
    changedFields: [...input.changedFields],
    actorUserId: input.actorUserId ?? null,
    actorNameSnapshot: input.actorNameSnapshot,
    actorRoleSnapshot: input.actorRoleSnapshot,
    beforeState: input.beforeState ?? null,
    afterState: input.afterState,
    idempotencyKey: input.idempotencyKey ?? null,
    requestFingerprint: input.requestFingerprint ?? null,
    createdAt: normalizeTimestampIso(input.createdAt),
    prevHash: input.prevHash ?? null,
  };
}

export function computeActionAuditHash(input: ActionAuditHashInput): string {
  const canonical = canonicalJsonStringify(buildActionAuditPreimage(input));
  return computeSha256Hex(canonical);
}

export interface ActionAuditChainVerifier {
  push(entry: ActionAuditVerifyRecord): AuditChainVerificationResult | null;
  finish(): AuditChainVerificationResult;
}

/**
 * Incremental verifier used by both in-memory array verification and batched
 * PostgreSQL keyset verification. Checks strictly increasing `seq` values (permitting
 * rolled-back sequence gaps), single genesis (`prevHash === null`), strict `prevHash` -> `hash`
 * linkage, and canonical SHA-256 integrity.
 */
export function createActionAuditChainVerifier(): ActionAuditChainVerifier {
  let checkedCount = 0;
  let prevEntry: ActionAuditVerifyRecord | null = null;
  let sequenceGapCount = 0;
  let terminalFailure: AuditChainVerificationResult | null = null;

  function fail(
    failureCode: AuditChainFailureCode,
    reason: string,
    entry: ActionAuditVerifyRecord,
  ): AuditChainVerificationResult {
    const result: AuditChainVerificationResult = {
      valid: false,
      checkedCount,
      headSeq: prevEntry ? prevEntry.seq : null,
      headHash: prevEntry ? prevEntry.hash : null,
      sequenceGapCount,
      failureCode,
      reason,
      failedIndex: checkedCount,
      failedEntryId: entry.id,
      failedSeq: entry.seq,
    };
    terminalFailure = result;
    return result;
  }

  return {
    push(entry: ActionAuditVerifyRecord): AuditChainVerificationResult | null {
      if (terminalFailure) {
        return terminalFailure;
      }

      if (!Number.isSafeInteger(entry.seq) || entry.seq < 1) {
        return fail(
          "INVALID_SEQUENCE",
          `Entry at index ${checkedCount} has invalid sequence number: ${String(entry.seq)}`,
          entry,
        );
      }

      if (prevEntry === null) {
        if (entry.prevHash !== null) {
          return fail(
            "INVALID_GENESIS_PREV_HASH",
            "Genesis audit entry must have prevHash === null",
            entry,
          );
        }
      } else {
        if (entry.seq <= prevEntry.seq) {
          return fail(
            "NON_INCREASING_SEQUENCE",
            `Sequence must strictly increase: seq ${entry.seq} followed seq ${prevEntry.seq}`,
            entry,
          );
        }

        if (entry.seq > prevEntry.seq + 1) {
          sequenceGapCount += 1;
        }

        if (entry.prevHash === null) {
          return fail(
            "DUPLICATE_GENESIS",
            `Non-genesis entry at index ${checkedCount} (seq ${entry.seq}) has prevHash === null`,
            entry,
          );
        }

        if (entry.prevHash !== prevEntry.hash) {
          return fail(
            "BROKEN_PREV_HASH_LINK",
            `prevHash mismatch at index ${checkedCount} (seq ${entry.seq})`,
            entry,
          );
        }
      }

      if (!SHA256_HEX_RE.test(entry.hash)) {
        return fail(
          "INVALID_HASH_FORMAT",
          `Entry at index ${checkedCount} (seq ${entry.seq}) does not store a lowercase 64-char SHA-256 hex digest`,
          entry,
        );
      }

      let expectedHash: string;
      try {
        expectedHash = computeActionAuditHash(entry);
      } catch (err) {
        return fail(
          "MALFORMED_ENTRY",
          err instanceof Error ? err.message : "Failed to compute canonical audit hash",
          entry,
        );
      }

      if (entry.hash !== expectedHash) {
        return fail(
          "HASH_MISMATCH",
          `Canonical SHA-256 mismatch at index ${checkedCount} (seq ${entry.seq})`,
          entry,
        );
      }

      prevEntry = entry;
      checkedCount += 1;
      return null;
    },

    finish(): AuditChainVerificationResult {
      if (terminalFailure) {
        return terminalFailure;
      }

      return {
        valid: true,
        checkedCount,
        headSeq: prevEntry ? prevEntry.seq : null,
        headHash: prevEntry ? prevEntry.hash : null,
        sequenceGapCount,
      };
    },
  };
}

/**
 * Read-only verifier for `ActionAuditEntry` chains ordered ascending by `seq`.
 */
export function verifyActionAuditChain(
  entries: readonly ActionAuditVerifyRecord[],
): AuditChainVerificationResult {
  const verifier = createActionAuditChainVerifier();
  for (const entry of entries) {
    const failure = verifier.push(entry);
    if (failure) {
      return failure;
    }
  }
  return verifier.finish();
}
