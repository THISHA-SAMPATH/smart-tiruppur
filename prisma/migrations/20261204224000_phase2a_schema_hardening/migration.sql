-- Phase 2A: Database integrity, query indexes, tokenVersion revocation foundation,
-- and backward-compatible ReportStatusHistory actor FK.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ReportStatusHistory" ADD COLUMN "updatedByUserId" TEXT;

-- CreateIndex
CREATE INDEX "User_createdAt_idx" ON "User"("createdAt");

-- CreateIndex
CREATE INDEX "User_role_active_idx" ON "User"("role", "active");

-- CreateIndex
CREATE INDEX "User_active_idx" ON "User"("active");

-- CreateIndex
CREATE INDEX "User_industryUnitId_idx" ON "User"("industryUnitId");

-- CreateIndex
CREATE INDEX "CitizenReport_reporterId_createdAt_idx" ON "CitizenReport"("reporterId", "createdAt");

-- CreateIndex
CREATE INDEX "CitizenReport_status_createdAt_idx" ON "CitizenReport"("status", "createdAt");

-- CreateIndex
CREATE INDEX "CitizenReport_createdAt_idx" ON "CitizenReport"("createdAt");

-- CreateIndex
CREATE INDEX "ReportStatusHistory_reportId_createdAt_idx" ON "ReportStatusHistory"("reportId", "createdAt");

-- CreateIndex
CREATE INDEX "ReportStatusHistory_updatedByUserId_idx" ON "ReportStatusHistory"("updatedByUserId");

-- CreateIndex
CREATE INDEX "AlertLedgerEntry_entityId_createdAt_idx" ON "AlertLedgerEntry"("entityId", "createdAt");

-- CreateIndex
CREATE INDEX "AlertLedgerEntry_createdAt_idx" ON "AlertLedgerEntry"("createdAt");

-- CreateIndex
CREATE INDEX "AlertLedgerEntry_prevHash_idx" ON "AlertLedgerEntry"("prevHash");

-- AddForeignKey
ALTER TABLE "ReportStatusHistory" ADD CONSTRAINT "ReportStatusHistory_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

