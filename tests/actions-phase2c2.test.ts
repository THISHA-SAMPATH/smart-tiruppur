import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { afterEach, before, describe, it } from "node:test";
import { NextRequest } from "next/server";

type AuthModule = typeof import("../lib/auth");
type DbModule = typeof import("../lib/db");
type PasswordModule = typeof import("../lib/password");
type ValidationModule = typeof import("../lib/actions/validation");
type VerifyModule = typeof import("../lib/actions/audit-verify");
type AuditHashModule = typeof import("../lib/actions/audit-hash");
type PrismaModule = typeof import("../lib/prisma");
type HttpModule = typeof import("../lib/actions/http");
type EngineModule = typeof import("../lib/actions/engine");
type ServiceModule = typeof import("../lib/actions/service");
type ClientDraftModule = typeof import("../lib/actions/client-draft");
type ActionsRoute = typeof import("../app/api/actions/route");
type ActionAuditRoute = typeof import("../app/api/actions/[id]/audit/route");
type ActionVerifyRoute = typeof import("../app/api/actions/ledger/verify/route");
type ActionAssigneesRoute = typeof import("../app/api/actions/assignees/route");

let authMod: AuthModule;
let dbMod: DbModule;
let passwordMod: PasswordModule;
let validationMod: ValidationModule;
let verifyMod: VerifyModule;
let auditHashMod: AuditHashModule;
let prismaMod: PrismaModule;
let httpMod: HttpModule;
let engineMod: EngineModule;
let serviceMod: ServiceModule;
let clientDraftMod: ClientDraftModule;
let actionsRoute: ActionsRoute;
let actionAuditRoute: ActionAuditRoute;
let actionVerifyRoute: ActionVerifyRoute;
let actionAssigneesRoute: ActionAssigneesRoute;

const mutableEnv = process.env as Record<string, string | undefined>;
const prevNodeEnv = mutableEnv.NODE_ENV;
const prevDbUrl = mutableEnv.DATABASE_URL;
const prevJwtSecret = mutableEnv.JWT_SECRET;
const prevRateSecret = mutableEnv.RATE_LIMIT_KEY_SECRET;

function makeNextRequest(
  urlPath: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): NextRequest {
  const headers = new Headers(options.headers || {});
  if (options.token) {
    headers.set("cookie", `${authMod.SESSION_COOKIE_NAME}=${options.token}`);
  }
  let body: string | undefined;
  if (options.body !== undefined) {
    body = JSON.stringify(options.body);
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
  }
  return new NextRequest(`http://localhost:3000${urlPath}`, {
    method: options.method || "GET",
    headers,
    body,
  });
}

describe("Phase 2C.2: Action state machine, validation, RBAC & offline fail-closed checks", () => {
  let adminToken = "";
  let regToken = "";
  let gwToken = "";
  let citToken = "";
  let indToken = "";
  let adminUserId = "";
  let regUserId = "";
  let citUserId = "";

  before(async () => {
    const projectRoot = process.cwd();
    const buildRoot = path.resolve(__dirname, "..");
    mutableEnv.DATABASE_URL = "";
    mutableEnv.JWT_SECRET = "phase2c2-unit-test-jwt-secret-min-32-chars!";
    mutableEnv.RATE_LIMIT_KEY_SECRET = "phase2c2-unit-rate-limit-secret-32-chars!";

    const moduleInternals = Module as unknown as {
      _resolveFilename: (
        request: string,
        parent: NodeModule | undefined,
        isMain: boolean,
        options?: unknown,
      ) => string;
    };
    const origResolve = moduleInternals._resolveFilename;
    moduleInternals._resolveFilename = function (request, parent, isMain, options) {
      if (request.startsWith("@/")) {
        const mapped = path.join(buildRoot, request.slice(2));
        return origResolve.call(this, mapped, parent, isMain, options);
      }
      if (request.startsWith(projectRoot) && !request.includes("node_modules")) {
        const rel = path.relative(projectRoot, request);
        return origResolve.call(this, path.join(buildRoot, rel), parent, isMain, options);
      }
      return origResolve.call(this, request, parent, isMain, options);
    };

    authMod = await import("../lib/auth");
    dbMod = await import("../lib/db");
    passwordMod = await import("../lib/password");
    validationMod = await import("../lib/actions/validation");
    verifyMod = await import("../lib/actions/audit-verify");
    auditHashMod = await import("../lib/actions/audit-hash");
    prismaMod = await import("../lib/prisma");
    httpMod = await import("../lib/actions/http");
    engineMod = await import("../lib/actions/engine");
    serviceMod = await import("../lib/actions/service");
    clientDraftMod = await import("../lib/actions/client-draft");
    actionsRoute = await import("../app/api/actions/route");
    actionAuditRoute = await import("../app/api/actions/[id]/audit/route");
    actionVerifyRoute = await import("../app/api/actions/ledger/verify/route");
    actionAssigneesRoute = await import("../app/api/actions/assignees/route");

    const passHash = await passwordMod.hashPassword("Phase2C2UnitPass!");
    const admin = await dbMod.db.user.create({
      data: {
        name: "Unit Admin",
        email: `unit.admin.${Date.now()}@smarttiruppur.local`,
        passwordHash: passHash,
        role: "ADMIN",
      },
    });
    const reg = await dbMod.db.user.create({
      data: {
        name: "Unit Regulator",
        email: `unit.reg.${Date.now()}@smarttiruppur.local`,
        passwordHash: passHash,
        role: "REGULATOR",
      },
    });
    const gw = await dbMod.db.user.create({
      data: {
        name: "Unit Groundwater",
        email: `unit.gw.${Date.now()}@smarttiruppur.local`,
        passwordHash: passHash,
        role: "GROUNDWATER_OFFICER",
      },
    });
    const cit = await dbMod.db.user.create({
      data: {
        name: "Unit Citizen",
        email: `unit.cit.${Date.now()}@smarttiruppur.local`,
        passwordHash: passHash,
        role: "CITIZEN",
      },
    });
    const ind = await dbMod.db.user.create({
      data: {
        name: "Unit Industry",
        email: `unit.ind.${Date.now()}@smarttiruppur.local`,
        passwordHash: passHash,
        role: "INDUSTRY",
        industryUnitId: "unit_001",
      },
    });

    adminUserId = admin.id;
    regUserId = reg.id;
    citUserId = cit.id;

    adminToken = await authMod.createSessionToken({ ...admin, tokenVersion: 0 });
    regToken = await authMod.createSessionToken({ ...reg, tokenVersion: 0 });
    gwToken = await authMod.createSessionToken({ ...gw, tokenVersion: 0 });
    citToken = await authMod.createSessionToken({ ...cit, tokenVersion: 0 });
    indToken = await authMod.createSessionToken({ ...ind, tokenVersion: 0 });
  });

  afterEach(() => {
    mutableEnv.NODE_ENV = prevNodeEnv;
    mutableEnv.DATABASE_URL = "";
  });

  it("enforces approved action state transitions, terminal locks, and mandatory ADMIN reopen notes", () => {
    assert.deepEqual(
      validationMod.validateActionTransition({
        actorRole: "REGULATOR",
        currentStatus: "OPEN",
        nextStatus: "ASSIGNED",
        resolvedNotes: null,
        wasNotesModified: false,
      }),
      { isReopen: false },
    );

    assert.throws(
      () =>
        validationMod.validateActionTransition({
          actorRole: "REGULATOR",
          currentStatus: "OPEN",
          nextStatus: "RESOLVED",
          resolvedNotes: "Skip directly",
          wasNotesModified: true,
        }),
      /Invalid status transition from OPEN to RESOLVED/,
    );

    assert.throws(
      () =>
        validationMod.validateActionTransition({
          actorRole: "REGULATOR",
          currentStatus: "RESOLVED",
          nextStatus: "OPEN",
          resolvedNotes: "Regulator attempting reopen",
          wasNotesModified: true,
        }),
      /terminal for regulators/,
    );

    assert.throws(
      () =>
        validationMod.validateActionTransition({
          actorRole: "ADMIN",
          currentStatus: "RESOLVED",
          nextStatus: "OPEN",
          resolvedNotes: "no",
          wasNotesModified: true,
        }),
      /explanatory note/,
    );

    assert.deepEqual(
      validationMod.validateActionTransition({
        actorRole: "ADMIN",
        currentStatus: "REJECTED",
        nextStatus: "IN_PROGRESS",
        resolvedNotes: "Reopened after new effluent spike telemetry.",
        wasNotesModified: true,
      }),
      { isReopen: true },
    );
  });

  it("validates create/patch inputs, explicit null clearing, Idempotency-Key format, and verify batchSize", () => {
    assert.throws(
      () =>
        validationMod.parsePatchActionInput({
          id: "act_1",
          status: "IN_PROGRESS",
        }),
      /expectedVersion is required/,
    );

    const clearedPatch = validationMod.parsePatchActionInput({
      id: "act_1",
      expectedVersion: 2,
      notes: "",
      assignedToUserId: null,
    });
    assert.equal(clearedPatch.actionNotes.set, true);
    assert.equal(clearedPatch.actionNotes.value, null);
    assert.equal(clearedPatch.assignedToUserId.set, true);
    assert.equal(clearedPatch.assignedToUserId.value, null);

    assert.throws(
      () =>
        validationMod.parseCreateActionInput({
          title: "Bad Score Action",
          recommendedAction: "Inspect culvert",
          responsibleDepartment: "Municipal Engineering",
          urgency: "24h",
          riskScore: 1.5,
          reason: "Invalid range",
        }),
      /riskScore/,
    );

    assert.throws(
      () => validationMod.validateIdempotencyKeyHeader("   "),
      /Idempotency-Key/,
    );
    assert.throws(
      () => verifyMod.normalizeVerifyBatchSize(Number.NaN),
      /batchSize/,
    );
    assert.throws(
      () => verifyMod.normalizeVerifyBatchSize(Number.POSITIVE_INFINITY),
      /batchSize/,
    );
    assert.throws(
      () => verifyMod.normalizeVerifyBatchSize(0),
      /batchSize/,
    );
    assert.equal(verifyMod.normalizeVerifyBatchSize(undefined), 500);
    assert.equal(verifyMod.normalizeVerifyBatchSize(250), 250);
  });

  it("enforces role permissions, 405 DELETE, expectedVersion 409 conflict, and idempotency conflict via API handlers", async () => {
    // Unauthorized & read-only RBAC checks
    assert.equal(
      (
        await actionsRoute.POST(
          makeNextRequest("/api/actions", {
            method: "POST",
            token: gwToken,
            body: { title: "Denied" },
          }),
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await actionVerifyRoute.GET(
          makeNextRequest("/api/actions/ledger/verify", { token: gwToken }),
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await actionAssigneesRoute.GET(
          makeNextRequest("/api/actions/assignees", { token: gwToken }),
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await actionsRoute.GET(makeNextRequest("/api/actions", { token: citToken }))
      ).status,
      403,
    );
    assert.equal(
      (
        await actionsRoute.GET(makeNextRequest("/api/actions", { token: indToken }))
      ).status,
      403,
    );
    assert.equal(
      (
        await actionsRoute.DELETE()
      ).status,
      405,
    );

    // Invalid batchSize rejected on verify endpoint
    assert.equal(
      (
        await actionVerifyRoute.GET(
          makeNextRequest("/api/actions/ledger/verify?batchSize=NaN", { token: adminToken }),
        )
      ).status,
      400,
    );

    // Invalid assignee rejected cleanly (CITIZEN cannot be assigned)
    const badAssigneeRes = await actionsRoute.POST(
      makeNextRequest("/api/actions", {
        method: "POST",
        token: regToken,
        headers: { "Idempotency-Key": "unit-bad-assignee" },
        body: {
          title: "Invalid Assignee Test",
          recommendedAction: "Inspect pump house",
          responsibleDepartment: "Municipal Engineering",
          urgency: "Immediate",
          riskScore: 0.7,
          reason: "Routine inspection verification",
          assignedToUserId: citUserId,
        },
      }),
    );
    assert.equal(badAssigneeRes.status, 400);

    // Create action with REGULATOR & valid active assignee
    const createRes = await actionsRoute.POST(
      makeNextRequest("/api/actions", {
        method: "POST",
        token: regToken,
        headers: { "Idempotency-Key": "unit-create-key-1" },
        body: {
          title: "Desilt Stormwater Channel S-4",
          recommendedAction: "Deploy desilting unit along Channel S-4",
          responsibleDepartment: "Public Works Department (PWD)",
          urgency: "Within 24 hours",
          riskScore: 0.85,
          reason: "Pre-monsoon drainage blockage risk",
          assignedToUserId: adminUserId,
          status: "ASSIGNED",
        },
      }),
    );
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.version, 1);
    assert.equal(created.status, "ASSIGNED");

    // Identical Idempotency-Key replay returns 200 without duplicating action/audit
    const replayCreate = await actionsRoute.POST(
      makeNextRequest("/api/actions", {
        method: "POST",
        token: regToken,
        headers: { "Idempotency-Key": "unit-create-key-1" },
        body: {
          title: "Desilt Stormwater Channel S-4",
          recommendedAction: "Deploy desilting unit along Channel S-4",
          responsibleDepartment: "Public Works Department (PWD)",
          urgency: "Within 24 hours",
          riskScore: 0.85,
          reason: "Pre-monsoon drainage blockage risk",
          assignedToUserId: adminUserId,
          status: "ASSIGNED",
        },
      }),
    );
    assert.equal(replayCreate.status, 200);
    assert.equal(replayCreate.headers.get("X-Idempotent-Replay"), "true");

    // Reusing Idempotency-Key with different payload returns 409
    const conflictCreate = await actionsRoute.POST(
      makeNextRequest("/api/actions", {
        method: "POST",
        token: regToken,
        headers: { "Idempotency-Key": "unit-create-key-1" },
        body: {
          title: "Altered Title Same Key",
          recommendedAction: "Deploy desilting unit along Channel S-4",
          responsibleDepartment: "Public Works Department (PWD)",
          urgency: "Within 24 hours",
          riskScore: 0.85,
          reason: "Pre-monsoon drainage blockage risk",
        },
      }),
    );
    assert.equal(conflictCreate.status, 409);

    // Multi-field update (status + clear assignment + set note) succeeds
    const patchRes = await actionsRoute.PATCH(
      makeNextRequest("/api/actions", {
        method: "PATCH",
        token: adminToken,
        headers: { "Idempotency-Key": "unit-patch-key-1" },
        body: {
          id: created.id,
          expectedVersion: 1,
          status: "IN_PROGRESS",
          assignedToUserId: null,
          notes: "Crew arrived on site",
        },
      }),
    );
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.version, 2);
    assert.equal(patched.status, "IN_PROGRESS");
    assert.equal(patched.assignedToUserId, null);
    assert.equal(patched.actionNotes, "Crew arrived on site");

    // Stale expectedVersion returns 409
    const staleRes = await actionsRoute.PATCH(
      makeNextRequest("/api/actions", {
        method: "PATCH",
        token: regToken,
        headers: { "Idempotency-Key": "unit-patch-stale-1" },
        body: {
          id: created.id,
          expectedVersion: 1,
          status: "RESOLVED",
        },
      }),
    );
    assert.equal(staleRes.status, 409);

    // Audit trail reflects exact multi-field change and verifies cleanly
    const auditRes = await actionAuditRoute.GET(
      makeNextRequest(`/api/actions/${created.id}/audit`, { token: adminToken }),
      { params: Promise.resolve({ id: created.id }) },
    );
    assert.equal(auditRes.status, 200);
    const auditBody = await auditRes.json();
    assert.equal(auditBody.entries.length, 2);
    assert.ok(auditBody.entries[0].changedFields.includes("recommendedAction"));
    assert.ok(auditBody.entries[0].changedFields.includes("responsibleDepartment"));
    assert.ok(auditBody.entries[0].changedFields.includes("priorityScore"));
    assert.ok(auditBody.entries[0].changedFields.includes("assignedToUserId"));
    assert.equal(auditBody.entries[1].eventType, "UPDATED");
    assert.ok(auditBody.entries[1].changedFields.includes("status"));
    assert.ok(auditBody.entries[1].changedFields.includes("actionNotes"));

    const ledgerRes = await actionVerifyRoute.GET(
      makeNextRequest("/api/actions/ledger/verify", { token: regToken }),
    );
    assert.equal(ledgerRes.status, 200);
    const ledgerJson = await ledgerRes.json();
    assert.equal(ledgerJson.valid, true);
  });

  it("retains idempotency keys across identical draft retries, regenerates on draft changes, and preserves label-only assignees", () => {
    let seq = 0;
    const gen = () => `key_${++seq}`;

    const createSigA = clientDraftMod.buildCreateDraftSignature({
      title: "Inspect Drain",
      recommendedAction: "Send crew",
      responsibleDepartment: "Municipal Engineering",
      urgency: "24h",
      riskScore: 0.8,
      reason: "EC spike",
      sourceIncidentId: null,
      assignedToUserId: null,
      status: "OPEN",
    });
    const firstCreateKey = clientDraftMod.resolveDraftIdempotencyKey(null, createSigA, gen);
    const retryCreateKey = clientDraftMod.resolveDraftIdempotencyKey(firstCreateKey, createSigA, gen);
    assert.equal(retryCreateKey.key, "key_1");

    const createSigB = clientDraftMod.buildCreateDraftSignature({
      title: "Inspect Drain Updated",
      recommendedAction: "Send crew",
      responsibleDepartment: "Municipal Engineering",
      urgency: "24h",
      riskScore: 0.8,
      reason: "EC spike",
      sourceIncidentId: null,
      assignedToUserId: null,
      status: "OPEN",
    });
    const changedCreateKey = clientDraftMod.resolveDraftIdempotencyKey(firstCreateKey, createSigB, gen);
    assert.equal(changedCreateKey.key, "key_2");

    // Edit draft retry + 409 version bump regeneration
    const editSigV1 = clientDraftMod.buildEditDraftSignature({
      id: "act_1",
      expectedVersion: 1,
      status: "IN_PROGRESS",
      assignedToUserId: null,
      assignedToLabel: "Desk Label",
      actionNotes: "Working",
    });
    const editKey1 = clientDraftMod.resolveDraftIdempotencyKey(null, editSigV1, gen);
    const editRetry1 = clientDraftMod.resolveDraftIdempotencyKey(editKey1, editSigV1, gen);
    assert.equal(editRetry1.key, "key_3");

    const editSigV2 = clientDraftMod.buildEditDraftSignature({
      id: "act_1",
      expectedVersion: 2,
      status: "IN_PROGRESS",
      assignedToUserId: null,
      assignedToLabel: "Desk Label",
      actionNotes: "Working",
    });
    const after409Key = clientDraftMod.resolveDraftIdempotencyKey(editKey1, editSigV2, gen);
    assert.equal(after409Key.key, "key_4");

    // Label-only assignee preservation & intentional clearing
    const initialVal = clientDraftMod.getInitialAssigneeSelectValue({
      assignedToUserId: null,
      assignedToLabel: "TNPCB Zone 2",
      assignedTo: "TNPCB Zone 2",
    });
    assert.equal(initialVal, clientDraftMod.LABEL_ONLY_ASSIGNEE_SENTINEL);

    assert.deepEqual(
      clientDraftMod.resolveCardAssigneeSubmission({
        selectedValue: initialVal,
        persistedLabel: "TNPCB Zone 2",
        assignees: [{ id: "usr_1", name: "Officer A" }],
      }),
      { assignedToUserId: null, assignedToLabel: "TNPCB Zone 2" },
    );
    assert.deepEqual(
      clientDraftMod.resolveCardAssigneeSubmission({
        selectedValue: "",
        persistedLabel: "TNPCB Zone 2",
        assignees: [{ id: "usr_1", name: "Officer A" }],
      }),
      { assignedToUserId: null, assignedToLabel: null },
    );
    assert.deepEqual(
      clientDraftMod.resolveCardAssigneeSubmission({
        selectedValue: "usr_1",
        persistedLabel: "TNPCB Zone 2",
        assignees: [{ id: "usr_1", name: "Officer A" }],
      }),
      { assignedToUserId: "usr_1", assignedToLabel: "Officer A" },
    );
  });

  it("never exposes demo seed actions and fails closed (503) in production without DB", async () => {
    mutableEnv.NODE_ENV = "production";
    mutableEnv.DATABASE_URL = "";
    assert.deepEqual(engineMod.getInitialRecommendations(), []);
    await assert.rejects(() => serviceMod.actionService.listActions(), /Database/i);
    await assert.rejects(() => serviceMod.actionService.verifyLedger(), /Database/i);
    assert.equal(
      (await actionsRoute.GET(makeNextRequest("/api/actions", { token: adminToken }))).status,
      503,
    );
    assert.equal(
      (await actionVerifyRoute.GET(makeNextRequest("/api/actions/ledger/verify", { token: adminToken }))).status,
      503,
    );
  });

  it("configures RepeatableRead transaction timeouts, verifies >500 multi-page chains with gaps, detects tampering, and logs DB errors safely", async () => {
    const entries: Array<{
      id: string;
      seq: number;
      actionId: string;
      eventType: "CREATED" | "UPDATED";
      changedFields: string[];
      actorUserId: string;
      actorNameSnapshot: string;
      actorRoleSnapshot: string;
      beforeState: Record<string, unknown> | null;
      afterState: Record<string, unknown>;
      idempotencyKey: string | null;
      requestFingerprint: string | null;
      createdAt: Date;
      prevHash: string | null;
      hash: string;
    }> = [];

    let prevHash: string | null = null;
    for (let i = 0; i < 515; i += 1) {
      // Include sequence gaps within and across the 500-row pagination boundary
      const seq = i === 0 ? 1 : entries[i - 1].seq + (i === 200 || i === 505 ? 3 : 1);
      const createdAt = new Date(Date.UTC(2026, 11, 5, 0, 0, i));
      const base = {
        id: `aud_mp_${i + 1}`,
        seq,
        actionId: `act_mp_${Math.floor(i / 5) + 1}`,
        eventType: (i % 5 === 0 ? "CREATED" : "UPDATED") as "CREATED" | "UPDATED",
        changedFields: ["status"],
        actorUserId: "usr_mp_admin",
        actorNameSnapshot: "MultiPage Admin",
        actorRoleSnapshot: "ADMIN",
        beforeState: i % 5 === 0 ? null : { status: "OPEN", version: 1 },
        afterState: { status: "IN_PROGRESS", version: (i % 5) + 1 },
        idempotencyKey: `idem_mp_${i + 1}`,
        requestFingerprint: `fp_mp_${i + 1}`,
        createdAt,
        prevHash,
      };
      const hash = auditHashMod.computeActionAuditHash(base);
      entries.push({ ...base, hash });
      prevHash = hash;
    }

    const origTransaction = prismaMod.prisma.$transaction.bind(prismaMod.prisma);
    const seenTxOptions: unknown[] = [];
    const seenCursors: Array<number | undefined> = [];
    let dataset = entries;

    (prismaMod.prisma as unknown as { $transaction: unknown }).$transaction = async (
      fn: (tx: unknown) => Promise<unknown>,
      txOptions?: unknown,
    ) => {
      seenTxOptions.push(txOptions);
      const fakeTx = {
        actionAuditEntry: {
          findMany: async (args: {
            where?: { seq?: { gt?: number } };
            take: number;
          }) => {
            const gtSeq = args.where?.seq?.gt;
            seenCursors.push(gtSeq);
            const filtered =
              gtSeq !== undefined
                ? dataset.filter((row) => row.seq > gtSeq)
                : dataset;
            return filtered.slice(0, args.take);
          },
        },
      };
      return fn(fakeTx);
    };

    try {
      // 1. Multi-page (> 500 entries) verification with default batchSize=500 & sequence gaps
      const multiPageResult = await verifyMod.verifyPersistedActionAuditChain();
      assert.equal(multiPageResult.valid, true);
      assert.equal(multiPageResult.checkedCount, 515);
      assert.equal(multiPageResult.sequenceGapCount, 2);
      assert.equal(multiPageResult.headHash, entries[entries.length - 1].hash);
      assert.deepEqual(seenTxOptions[0], {
        isolationLevel: "RepeatableRead",
        maxWait: 10_000,
        timeout: 25_000,
      });
      assert.deepEqual(seenCursors, [undefined, entries[499].seq]);

      // 2. Tampering on page 2 (> 500th row) fails verification deterministically
      dataset = entries.map((entry, idx) =>
        idx === 510
          ? { ...entry, afterState: { status: "TAMPERED", version: 99 } }
          : entry,
      );
      const invalidResult = await verifyMod.verifyPersistedActionAuditChain();
      assert.equal(invalidResult.valid, false);
      if (!invalidResult.valid) {
        assert.equal(invalidResult.failureCode, "HASH_MISMATCH");
        assert.equal(invalidResult.failedEntryId, "aud_mp_511");
      }

      // 3. Database failures inside verifyLedger log diagnostic context server-side and return sanitized 503
      (prismaMod.prisma as unknown as { $transaction: unknown }).$transaction = async () => {
        const err = new Error(
          "P2028 Transaction API error against postgresql://secret:pw@internal.pooler:5432/db",
        );
        err.name = "PrismaClientKnownRequestError";
        throw err;
      };
      mutableEnv.DATABASE_URL = "postgresql://unit:test@localhost:5432/test";

      const loggedErrors: string[] = [];
      const origConsoleError = console.error;
      console.error = (...args: unknown[]) => {
        loggedErrors.push(args.map(String).join(" "));
      };
      try {
        await assert.rejects(
          () => serviceMod.actionService.verifyLedger(),
          (caught: unknown) => {
            assert.ok(caught instanceof dbMod.DatabaseUnavailableError);
            const res = httpMod.handleActionRouteError(
              "GET /api/actions/ledger/verify",
              caught,
              "Failed to verify action audit ledger",
            );
            assert.equal(res.status, 503);
            return true;
          },
        );
      } finally {
        console.error = origConsoleError;
      }

      assert.equal(
        loggedErrors.some(
          (line) =>
            line.includes("[actionService.verifyLedger]") &&
            line.includes("P2028"),
        ),
        true,
      );
      assert.equal(
        loggedErrors.some(
          (line) =>
            line.includes("[GET /api/actions/ledger/verify]") &&
            line.includes("DatabaseUnavailableError"),
        ),
        true,
      );
    } finally {
      (prismaMod.prisma as unknown as { $transaction: unknown }).$transaction = origTransaction;
      mutableEnv.DATABASE_URL = "";
      mutableEnv.NODE_ENV = prevNodeEnv;
    }

    // Confirm HTTP handler returns generic 503 without internal DB details when production DB is unavailable
    mutableEnv.NODE_ENV = "production";
    mutableEnv.DATABASE_URL = "";
    const errRes = await actionVerifyRoute.GET(
      makeNextRequest("/api/actions/ledger/verify", { token: adminToken }),
    );
    assert.equal(errRes.status, 503);
    const errText = await errRes.text();
    assert.equal(errText, JSON.stringify({ error: "Database service is temporarily unavailable." }));
    assert.equal(errText.includes("P2028"), false);
  });
});

process.on("exit", () => {
  mutableEnv.NODE_ENV = prevNodeEnv;
  mutableEnv.DATABASE_URL = prevDbUrl;
  mutableEnv.JWT_SECRET = prevJwtSecret;
  mutableEnv.RATE_LIMIT_KEY_SECRET = prevRateSecret;
});
