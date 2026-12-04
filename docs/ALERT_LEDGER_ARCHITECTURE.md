# Alert Ledger Persistence & Hash-Chaining Architecture

**Status:** Phase 2A Architectural Assessment & Design Specification (no runtime ledger mutations or schema deletions performed in Phase 2A).

## 1. Current State Inspection

1. **PostgreSQL Schema (`prisma/schema.prisma` & `prisma/migrations/20261007195000_alert_ledger/migration.sql`):**
   - `AlertLedgerEntry` defines `id`, `entityId`, `severity`, `grade`, `sources (Json)`, `confidence`, `createdAt`, `hash (@unique)`, and `prevHash`.
   - Phase 2A adds non-breaking query indexes (`entityId, createdAt`, `createdAt`, `prevHash`) while preserving the existing table and migration intact.
   - No runtime code in `app/`, `components/`, or `lib/` currently reads or writes `prisma.alertLedgerEntry`.
2. **In-Memory Hashing Helpers (`lib/evidence/`):**
   - `chainAlert()` and `verifyChain()` (`lib/evidence/ledger.ts`) compute `SHA-256(JSON.stringify(payload))` synchronously in memory.
   - `gradeEvidence()` (`lib/evidence/grade.ts`) assigns `A_MEASURED`, `B_MODELLED`, or `C_SIMULATED` and time-decayed confidence scores.
   - `alertDisposition()` (`lib/evidence/gate.ts`) separates `Enforcement-grade`, `Advisory`, and `Demo/Scenario only`.
3. **Action Recommendations (`lib/actions/service.ts` & `lib/actions/engine.ts`):**
   - `actionService` maintains static demo recommendations purely in RAM, and seeded defaults reference illustrative hash strings (`0x8a7f9b...e412`, `SHA-256 Ledger Block #4812`).

## 2. Identified Technical Risks to Solve Before Wiring Persistence

1. **Non-Deterministic `JSONB` Round-Trip Hashing:**
   - PostgreSQL `JSONB` reorders object keys lexicographically and normalizes JSON whitespace/numbers on retrieval. Calling `JSON.stringify(dbRow)` inside `verifyChain()` after fetching from PostgreSQL produces a different byte stream—and thus a false tamper failure—compared to the object hashed before `INSERT`.
2. **Concurrent Append Forking (`prevHash` TOCTOU Race):**
   - If two concurrent alert writers read the latest `hash` outside a serialized critical section, both use the same `prevHash`, creating a forked chain instead of a single linear audit sequence.
3. **Timestamp Tie Ambiguity:**
   - Relying solely on `createdAt` for chain order fails when two alerts arrive within the same millisecond.

## 3. Target Architecture (Planned for Phase 2C)

When `AlertLedgerEntry` and persistent municipal Actions/Audit workflows are wired to PostgreSQL in Phase 2C:

1. **Canonical Serialization (`canonicalJsonStringify`):**
   - Recursively sort object keys and normalize `createdAt` to UTC ISO-8601 before computing `SHA-256`. Hash `{ id, seq, entityId, severity, grade, canonicalSources, confidence, createdAtIso, prevHash }` identically at write time and verification time.
2. **Monotonic Ordering & Unique Chain Continuity:**
   - Add a sequence column (`seq BIGINT GENERATED ALWAYS AS IDENTITY`) to establish strict total order independent of wall-clock ties.
   - Enforce chain linearity in PostgreSQL via `UNIQUE ("prevHash")` alongside a partial unique index for the single genesis block:
     ```sql
     CREATE UNIQUE INDEX "AlertLedgerEntry_genesis_single_null_idx"
       ON "AlertLedgerEntry" ((1)) WHERE "prevHash" IS NULL;
     ```
3. **Transactional Advisory Lock on Append:**
   - Wrap every append inside `prisma.$transaction`:
     1. Acquire transaction-scoped lock (`SELECT pg_advisory_xact_lock(...)`).
     2. Read the current tip (`ORDER BY "seq" DESC LIMIT 1`).
     3. Compute canonical SHA-256 hash using tip's `hash` as `prevHash` (or `null` for genesis).
     4. Insert `AlertLedgerEntry` atomically; any concurrent violation fails cleanly without forking.
4. **Honest Linkage to Actions & Incident Workflows:**
   - Persist `ActionRecommendation` and `ActionAuditLog` in PostgreSQL with an optional foreign key `sourceLedgerEntryId -> AlertLedgerEntry.id` (`ON DELETE SET NULL`) and explicit `provenanceType` (`MEASURED | MODELLED | SIMULATED`).
   - Do **not** fabricate ledger hashes on seeded demo actions; only link ledger hashes that actually exist and pass `verifyChain()`.

