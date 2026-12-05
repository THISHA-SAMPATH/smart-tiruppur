import { prisma } from "@/lib/prisma";
import {
  createActionAuditChainVerifier,
  type ActionAuditVerifyRecord,
  type AuditChainVerificationResult,
} from "./audit-hash";

export interface VerifyPersistedActionAuditChainOptions {
  batchSize?: number;
}

export const DEFAULT_VERIFY_BATCH_SIZE = 500;
export const MAX_VERIFY_BATCH_SIZE = 5000;
export const AUDIT_VERIFY_TX_MAX_WAIT_MS = 10_000;
export const AUDIT_VERIFY_TX_TIMEOUT_MS = 25_000;

export class InvalidVerifyBatchSizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidVerifyBatchSizeError";
  }
}

export function normalizeVerifyBatchSize(rawBatchSize?: unknown): number {
  if (rawBatchSize === undefined) {
    return DEFAULT_VERIFY_BATCH_SIZE;
  }

  if (
    typeof rawBatchSize !== "number" ||
    !Number.isFinite(rawBatchSize) ||
    !Number.isInteger(rawBatchSize) ||
    rawBatchSize < 1 ||
    rawBatchSize > MAX_VERIFY_BATCH_SIZE
  ) {
    throw new InvalidVerifyBatchSizeError(
      `batchSize must be a finite integer between 1 and ${MAX_VERIFY_BATCH_SIZE}.`,
    );
  }

  return rawBatchSize;
}

/**
 * Read-only PostgreSQL verification utility for the `ActionAuditEntry` ledger.
 * Streams rows in deterministic ascending `seq` order inside a `RepeatableRead`
 * transaction snapshot so concurrent writes cannot tear across pagination boundaries.
 */
export async function verifyPersistedActionAuditChain(
  options: VerifyPersistedActionAuditChainOptions = {},
): Promise<AuditChainVerificationResult> {
  const batchSize = normalizeVerifyBatchSize(options.batchSize);

  return prisma.$transaction(
    async (tx) => {
      const verifier = createActionAuditChainVerifier();
      let lastSeq: number | undefined;

      while (true) {
        const rows = await tx.actionAuditEntry.findMany({
          where: lastSeq !== undefined ? { seq: { gt: lastSeq } } : undefined,
          orderBy: { seq: "asc" },
          take: batchSize,
          select: {
            id: true,
            seq: true,
            actionId: true,
            eventType: true,
            changedFields: true,
            actorUserId: true,
            actorNameSnapshot: true,
            actorRoleSnapshot: true,
            beforeState: true,
            afterState: true,
            idempotencyKey: true,
            requestFingerprint: true,
            createdAt: true,
            prevHash: true,
            hash: true,
          },
        });

        if (rows.length === 0) {
          break;
        }

        for (const row of rows) {
          const failure = verifier.push(row as ActionAuditVerifyRecord);
          if (failure) {
            return failure;
          }
          lastSeq = row.seq;
        }

        if (rows.length < batchSize) {
          break;
        }
      }

      return verifier.finish();
    },
    {
      isolationLevel: "RepeatableRead",
      maxWait: AUDIT_VERIFY_TX_MAX_WAIT_MS,
      timeout: AUDIT_VERIFY_TX_TIMEOUT_MS,
    },
  );
}
