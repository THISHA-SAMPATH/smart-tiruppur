-- Phase 2C.1: Persistent Action Recommendations & Tamper-Evident Audit Ledger
-- Forward-only migration. Preserves all existing models, data, and AlertLedgerEntry.

-- CreateEnum
CREATE TYPE "ActionStatus" AS ENUM ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'VERIFIED', 'RESOLVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ProvenanceType" AS ENUM ('OPERATOR_CREATED', 'ENGINE_SYNTHESIS', 'DEMO_SEED');

-- CreateEnum
CREATE TYPE "ActionAuditEventType" AS ENUM ('CREATED', 'STATUS_CHANGED', 'ASSIGNED', 'NOTES_UPDATED', 'UPDATED', 'REOPENED', 'DISMISSED');

-- CreateTable
CREATE TABLE "ActionRecommendation" (
    "id" TEXT NOT NULL,
    "sourceIncidentId" TEXT,
    "sourceLedgerEntryId" TEXT,
    "title" TEXT NOT NULL,
    "recommendedAction" TEXT NOT NULL,
    "responsibleDepartment" TEXT NOT NULL,
    "urgency" TEXT NOT NULL,
    "riskScore" DOUBLE PRECISION NOT NULL,
    "priorityScore" INTEGER NOT NULL,
    "priorityFactors" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "ActionStatus" NOT NULL DEFAULT 'OPEN',
    "provenance" "ProvenanceType" NOT NULL DEFAULT 'OPERATOR_CREATED',
    "evidenceReferences" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "verificationStatus" TEXT NOT NULL DEFAULT 'PostgreSQL Hash-Chained Audit Ledger',
    "assignedToUserId" TEXT,
    "assignedToLabel" TEXT,
    "actionNotes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActionRecommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActionAuditEntry" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "actionId" TEXT NOT NULL,
    "eventType" "ActionAuditEventType" NOT NULL,
    "changedFields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "actorUserId" TEXT,
    "actorNameSnapshot" TEXT NOT NULL,
    "actorRoleSnapshot" TEXT NOT NULL,
    "beforeState" JSONB,
    "afterState" JSONB NOT NULL,
    "idempotencyKey" TEXT,
    "requestFingerprint" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "prevHash" TEXT,
    "hash" TEXT NOT NULL,

    CONSTRAINT "ActionAuditEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ActionRecommendation_status_priorityScore_idx" ON "ActionRecommendation"("status", "priorityScore");

-- CreateIndex
CREATE INDEX "ActionRecommendation_responsibleDepartment_status_idx" ON "ActionRecommendation"("responsibleDepartment", "status");

-- CreateIndex
CREATE INDEX "ActionRecommendation_assignedToUserId_status_idx" ON "ActionRecommendation"("assignedToUserId", "status");

-- CreateIndex
CREATE INDEX "ActionRecommendation_sourceIncidentId_idx" ON "ActionRecommendation"("sourceIncidentId");

-- CreateIndex
CREATE INDEX "ActionRecommendation_createdAt_idx" ON "ActionRecommendation"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ActionAuditEntry_seq_key" ON "ActionAuditEntry"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "ActionAuditEntry_prevHash_key" ON "ActionAuditEntry"("prevHash");

-- CreateIndex
CREATE UNIQUE INDEX "ActionAuditEntry_hash_key" ON "ActionAuditEntry"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "ActionAuditEntry_actorUserId_idempotencyKey_key" ON "ActionAuditEntry"("actorUserId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ActionAuditEntry_actionId_seq_idx" ON "ActionAuditEntry"("actionId", "seq");

-- CreateIndex
CREATE INDEX "ActionAuditEntry_actorUserId_createdAt_idx" ON "ActionAuditEntry"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "ActionAuditEntry_requestFingerprint_idx" ON "ActionAuditEntry"("requestFingerprint");

-- CreateIndex
CREATE INDEX "ActionAuditEntry_createdAt_idx" ON "ActionAuditEntry"("createdAt");

-- Partial unique index enforcing at most one genesis audit entry (prevHash IS NULL)
CREATE UNIQUE INDEX "ActionAuditEntry_genesis_single_null_idx" ON "ActionAuditEntry" ((true)) WHERE "prevHash" IS NULL;

-- AddForeignKey
ALTER TABLE "ActionRecommendation" ADD CONSTRAINT "ActionRecommendation_assignedToUserId_fkey" FOREIGN KEY ("assignedToUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionRecommendation" ADD CONSTRAINT "ActionRecommendation_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionRecommendation" ADD CONSTRAINT "ActionRecommendation_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionAuditEntry" ADD CONSTRAINT "ActionAuditEntry_actionId_fkey" FOREIGN KEY ("actionId") REFERENCES "ActionRecommendation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionAuditEntry" ADD CONSTRAINT "ActionAuditEntry_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Append-only enforcement trigger: ActionAuditEntry rows cannot be updated or deleted.
CREATE OR REPLACE FUNCTION "prevent_action_audit_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'ActionAuditEntry is append-only; % operations are forbidden', TG_OP
        USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "ActionAuditEntry_append_only_guard"
BEFORE UPDATE OR DELETE ON "ActionAuditEntry"
FOR EACH ROW
EXECUTE FUNCTION "prevent_action_audit_mutation"();

