import { prisma } from "@/lib/prisma";
import {
  createActionAuditChainVerifier,
  type ActionAuditVerifyRecord,
  type AuditChainVerificationResult,
} from "./audit-hash";

export interface VerifyPersistedActionAuditChainOptions {
  batchSize?: number;
}

const DEFAULT_BATCH_SIZE = 500;
const MAX_BATCH_SIZE = 5000;

/**
 * Read-only PostgreSQL verification utility for the `ActionAuditEntry` ledger.
 * Streams rows in deterministic ascending `seq` order inside a `RepeatableRead`
 * transaction snapshot so concurrent writes cannot tear across pagination boundaries.
 */
export async function verifyPersistedActionAuditChain(
  options: VerifyPersistedActionAuditChainOptions = {},
): Promise<AuditChainVerificationResult> {
  const rawBatchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  const batchSize = Math.min(MAX_BATCH_SIZE, Math.max(1, Math.trunc(rawBatchSize)));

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
    { isolationLevel: "RepeatableRead" },
  );
}

