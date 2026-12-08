import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";

type AuthModule = typeof import("../lib/auth");
type DbModule = typeof import("../lib/db");
type PasswordModule = typeof import("../lib/password");
type SecurityModule = typeof import("../lib/api-security");
type PrismaModule = typeof import("../lib/prisma");
type BootstrapModule = typeof import("../lib/admin-bootstrap");
type LoginRoute = typeof import("../app/api/auth/login/route");
type MeRoute = typeof import("../app/api/auth/me/route");
type RegisterRoute = typeof import("../app/api/auth/register/route");
type AdminUsersRoute = typeof import("../app/api/admin/users/route");
type AdminUserIdRoute = typeof import("../app/api/admin/users/[id]/route");
type CitizenReportsRoute = typeof import("../app/api/citizen-reports/route");
type CitizenReportIdRoute = typeof import("../app/api/citizen-reports/[id]/route");
type ActionsRoute = typeof import("../app/api/actions/route");
type ActionAuditRoute = typeof import("../app/api/actions/[id]/audit/route");
type ActionVerifyRoute = typeof import("../app/api/actions/ledger/verify/route");
type AuditHashModule = typeof import("../lib/actions/audit-hash");
type AuditVerifyModule = typeof import("../lib/actions/audit-verify");
type ActionServiceModule = typeof import("../lib/actions/service");
type ActionValidationModule = typeof import("../lib/actions/validation");

let authMod: AuthModule;
let dbMod: DbModule;
let passwordMod: PasswordModule;
let securityMod: SecurityModule;
let prismaMod: PrismaModule;
let bootstrapMod: BootstrapModule;
let loginRoute: LoginRoute;
let meRoute: MeRoute;
let registerRoute: RegisterRoute;
let adminUsersRoute: AdminUsersRoute;
let adminUserIdRoute: AdminUserIdRoute;
let citizenReportsRoute: CitizenReportsRoute;
let citizenReportIdRoute: CitizenReportIdRoute;
let actionsRoute: ActionsRoute;
let actionAuditRoute: ActionAuditRoute;
let actionVerifyRoute: ActionVerifyRoute;
let auditHashMod: AuditHashModule;
let auditVerifyMod: AuditVerifyModule;
let actionServiceMod: ActionServiceModule;
let actionValidationMod: ActionValidationModule;

const TEST_JWT_SECRET = "postgres-integration-test-jwt-secret-32chars!!";
const TEST_RATE_LIMIT_KEY_SECRET = "postgres-integration-rate-limit-secret-32c!!";
const RUN_TAG = `p11_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
const mutableEnv = process.env as Record<string, string | undefined>;

const origJwtSecret = mutableEnv.JWT_SECRET;
const origRateLimitKeySecret = mutableEnv.RATE_LIMIT_KEY_SECRET;
const origDatabaseUrl = mutableEnv.DATABASE_URL;
const origNodeEnv = mutableEnv.NODE_ENV;

const createdUserIds: string[] = [];
const createdReportIds: string[] = [];

function trackUserId(id: string | undefined | null) {
  if (id && !createdUserIds.includes(id)) {
    createdUserIds.push(id);
  }
}

function trackReportId(id: string | undefined | null) {
  if (id && !createdReportIds.includes(id)) {
    createdReportIds.push(id);
  }
}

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

function loadDotEnvIfNeeded(projectRoot: string) {
  if (mutableEnv.DATABASE_URL?.trim()) return;
  const envPath = path.join(projectRoot, ".env");
  const loadEnvFile = (process as unknown as { loadEnvFile?: (filePath?: string) => void }).loadEnvFile;
  if (fs.existsSync(envPath) && typeof loadEnvFile === "function") {
    loadEnvFile(envPath);
  }
}

function verifyDedicatedTestDatabaseEnv(): void {
  if (mutableEnv.RUN_POSTGRES_INTEGRATION_TESTS !== "1") {
    throw new Error(
      "Refusing to run PostgreSQL integration tests without explicit opt-in RUN_POSTGRES_INTEGRATION_TESTS=1.",
    );
  }

  if (
    mutableEnv.VERCEL_ENV === "production" ||
    mutableEnv.APP_ENV === "production" ||
    mutableEnv.RENDER === "true"
  ) {
    throw new Error("Refusing to run integration tests in a production deployment environment.");
  }

  const rawUrl = mutableEnv.DATABASE_URL?.trim() || "";
  if (!rawUrl) {
    throw new Error("Refusing to run PostgreSQL integration tests: DATABASE_URL is not configured.");
  }
  if (
    rawUrl.includes("ep-sample-123456") ||
    rawUrl.includes("user:password@") ||
    rawUrl === "your_database_url_here" ||
    rawUrl.includes("placeholder")
  ) {
    throw new Error("Refusing to run PostgreSQL integration tests against a placeholder URL.");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Refusing to run PostgreSQL integration tests: DATABASE_URL is not a valid URL.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("Refusing to run PostgreSQL integration tests: unsupported database protocol.");
  }

  const host = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\/+/, "").toLowerCase();
  if (
    /(^|[._-])(prod|production)([._-]|$)/i.test(host) ||
    /(^|[._-])(prod|production)([._-]|$)/i.test(dbName)
  ) {
    throw new Error("Refusing to run integration tests against a database named for production.");
  }

  const explicitProject = mutableEnv.POSTGRES_TEST_PROJECT?.trim();
  if (explicitProject && explicitProject !== "smart-tiruppur-test") {
    throw new Error("Refusing to run integration tests: POSTGRES_TEST_PROJECT mismatch.");
  }

  const isSupabaseHost =
    host.endsWith(".supabase.co") || host.endsWith(".pooler.supabase.com");
  const isLocalHost = host === "localhost" || host === "127.0.0.1";
  if (!isSupabaseHost && !isLocalHost && explicitProject !== "smart-tiruppur-test") {
    throw new Error(
      "Refusing to run integration tests: target host is not recognized as the dedicated smart-tiruppur-test database.",
    );
  }
}

describe("Phase 1.1 Real PostgreSQL Integration Suite (smart-tiruppur-test)", () => {
  let adminToken = "";
  let citizenAId = "";
  let citizenAEmail = "";
  let citizenAToken = "";
  let citizenBId = "";
  let citizenBEmail = "";
  let citizenBToken = "";
  let regulatorId = "";
  let regulatorToken = "";
  let reportAId = "";
  let reportTitleA = "";

  before(async () => {
    const projectRoot = process.cwd();
    const buildRoot = path.resolve(__dirname, "..");

    loadDotEnvIfNeeded(projectRoot);
    verifyDedicatedTestDatabaseEnv();

    mutableEnv.JWT_SECRET = TEST_JWT_SECRET;
    mutableEnv.RATE_LIMIT_KEY_SECRET = TEST_RATE_LIMIT_KEY_SECRET;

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
    securityMod = await import("../lib/api-security");
    prismaMod = await import("../lib/prisma");
    bootstrapMod = await import("../lib/admin-bootstrap");
    loginRoute = await import("../app/api/auth/login/route");
    meRoute = await import("../app/api/auth/me/route");
    registerRoute = await import("../app/api/auth/register/route");
    adminUsersRoute = await import("../app/api/admin/users/route");
    adminUserIdRoute = await import("../app/api/admin/users/[id]/route");
    citizenReportsRoute = await import("../app/api/citizen-reports/route");
    citizenReportIdRoute = await import("../app/api/citizen-reports/[id]/route");
    actionsRoute = await import("../app/api/actions/route");
    actionAuditRoute = await import("../app/api/actions/[id]/audit/route");
    actionVerifyRoute = await import("../app/api/actions/ledger/verify/route");
    auditHashMod = await import("../lib/actions/audit-hash");
    auditVerifyMod = await import("../lib/actions/audit-verify");
    actionServiceMod = await import("../lib/actions/service");
    actionValidationMod = await import("../lib/actions/validation");

    // Read-only verification that target PostgreSQL has the expected schema migrations applied
    const dbCheck = await prismaMod.prisma.$queryRaw<Array<{ db_name: string }>>`
      SELECT current_database() AS db_name
    `;
    assert.ok(dbCheck[0]?.db_name);

    const migrations = await prismaMod.prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name
      FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL
    `;
    const applied = new Set(migrations.map((m) => m.migration_name));
    assert.equal(applied.has("20260910234500_init_postgresql"), true);
    assert.equal(applied.has("20261007195000_alert_ledger"), true);
    assert.equal(applied.has("20261204224000_phase2a_schema_hardening"), true);
    assert.equal(applied.has("20261205080000_phase2b2_shared_rate_limiting"), true);

    await securityMod.clearAllRateLimitersForTest();

    // Seed an isolated Admin and Regulator for this test run only
    const sharedHash = await passwordMod.hashPassword("IntegrationPass2026!");
    const adminUser = await dbMod.db.user.create({
      data: {
        name: `Test Admin ${RUN_TAG}`,
        email: `admin.${RUN_TAG}@integration.smarttiruppur.local`,
        passwordHash: sharedHash,
        role: "ADMIN",
        organization: "Integration Test Admin",
        active: true,
      },
    });
    trackUserId(adminUser.id);
    adminToken = await authMod.createSessionToken({
      id: adminUser.id,
      name: adminUser.name,
      email: adminUser.email,
      role: adminUser.role,
      industryUnitId: adminUser.industryUnitId,
      organization: adminUser.organization,
    });

    const regulatorUser = await dbMod.db.user.create({
      data: {
        name: `Test Regulator ${RUN_TAG}`,
        email: `regulator.${RUN_TAG}@integration.smarttiruppur.local`,
        passwordHash: sharedHash,
        role: "REGULATOR",
        organization: "Integration Test TNPCB",
        active: true,
      },
    });
    trackUserId(regulatorUser.id);
    regulatorId = regulatorUser.id;
    regulatorToken = await authMod.createSessionToken({
      id: regulatorUser.id,
      name: regulatorUser.name,
      email: regulatorUser.email,
      role: regulatorUser.role,
      industryUnitId: regulatorUser.industryUnitId,
      organization: regulatorUser.organization,
    });
  });

  after(async () => {
    let cleanupError: unknown = null;
    try {
      if (prismaMod?.prisma) {
        if (securityMod) {
          await securityMod.clearAllRateLimitersForTest();
        }
        if (createdReportIds.length > 0) {
          await prismaMod.prisma.citizenReport.deleteMany({
            where: { id: { in: createdReportIds } },
          });
        }
        if (createdUserIds.length > 0) {
          await prismaMod.prisma.user.deleteMany({
            where: { id: { in: createdUserIds } },
          });
        }

        const remainingReports =
          createdReportIds.length > 0
            ? await prismaMod.prisma.citizenReport.count({
                where: { id: { in: createdReportIds } },
              })
            : 0;
        const remainingUsers =
          createdUserIds.length > 0
            ? await prismaMod.prisma.user.count({
                where: { id: { in: createdUserIds } },
              })
            : 0;
        const remainingHistory =
          createdReportIds.length > 0
            ? await prismaMod.prisma.reportStatusHistory.count({
                where: { reportId: { in: createdReportIds } },
              })
            : 0;

        assert.equal(remainingReports, 0, "Created test reports must be cleaned up");
        assert.equal(remainingUsers, 0, "Created test users must be cleaned up");
        assert.equal(remainingHistory, 0, "Cascade history rows must be cleaned up");
      }
    } catch (err) {
      cleanupError = err;
      console.error(
        `Phase 1.1 cleanup failure for reportIds=[${createdReportIds.join(",")}] userIds=[${createdUserIds.join(",")}]`,
      );
    } finally {
      if (prismaMod?.prisma) {
        await prismaMod.prisma.$disconnect();
      }
      if (origNodeEnv === undefined) delete mutableEnv.NODE_ENV;
      else mutableEnv.NODE_ENV = origNodeEnv;
      if (origJwtSecret === undefined) delete mutableEnv.JWT_SECRET;
      else mutableEnv.JWT_SECRET = origJwtSecret;
      if (origRateLimitKeySecret === undefined) delete mutableEnv.RATE_LIMIT_KEY_SECRET;
      else mutableEnv.RATE_LIMIT_KEY_SECRET = origRateLimitKeySecret;
      if (origDatabaseUrl === undefined) delete mutableEnv.DATABASE_URL;
      else mutableEnv.DATABASE_URL = origDatabaseUrl;
    }

    if (cleanupError) {
      throw cleanupError;
    }
  });

  it("1. User creation and retrieval against real PostgreSQL", async () => {
    citizenAEmail = `citizen.a.${RUN_TAG}@integration.smarttiruppur.local`;
    citizenBEmail = `citizen.b.${RUN_TAG}@integration.smarttiruppur.local`;

    const createRes = await adminUsersRoute.POST(
      makeNextRequest("/api/admin/users", {
        method: "POST",
        token: adminToken,
        body: {
          name: `Citizen A ${RUN_TAG}`,
          email: `  ${citizenAEmail.toUpperCase()}  `,
          password: "CitizenPass2026!",
          role: "CITIZEN",
          organization: "Civic Forum Test",
        },
      }),
    );
    assert.equal(createRes.status, 201);
    const createJson = await createRes.json();
    assert.equal(createJson.success, true);
    assert.equal(createJson.user.email, citizenAEmail);
    assert.equal("passwordHash" in createJson.user, false);

    citizenAId = createJson.user.id;
    trackUserId(citizenAId);

    const pgUser = await prismaMod.prisma.user.findUnique({ where: { id: citizenAId } });
    assert.ok(pgUser);
    assert.equal(pgUser.email, citizenAEmail);
    assert.equal(pgUser.active, true);

    const listRes = await adminUsersRoute.GET(
      makeNextRequest("/api/admin/users", { token: adminToken }),
    );
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    const listedUser = listJson.users.find((u: { id: string }) => u.id === citizenAId);
    assert.ok(listedUser);
    assert.equal("passwordHash" in listedUser, false);

    const loginRes = await loginRoute.POST(
      makeNextRequest("/api/auth/login", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.21" },
        body: { email: citizenAEmail, password: "CitizenPass2026!" },
      }),
    );
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get("set-cookie") || "";
    const match = setCookie.match(new RegExp(`${authMod.SESSION_COOKIE_NAME}=([^;]+)`));
    assert.ok(match);
    citizenAToken = match[1];

    const meRes = await meRoute.GET(
      makeNextRequest("/api/auth/me", { token: citizenAToken }),
    );
    assert.equal(meRes.status, 200);
    assert.equal((await meRes.json()).user.id, citizenAId);

    // Create second isolated Citizen user for ownership isolation checks
    const citB = await dbMod.db.user.create({
      data: {
        name: `Citizen B ${RUN_TAG}`,
        email: citizenBEmail,
        passwordHash: await passwordMod.hashPassword("CitizenPass2026!"),
        role: "CITIZEN",
        organization: "River Watch Test",
        active: true,
      },
    });
    citizenBId = citB.id;
    trackUserId(citizenBId);
    citizenBToken = await authMod.createSessionToken({
      id: citB.id,
      name: citB.name,
      email: citB.email,
      role: citB.role,
      industryUnitId: citB.industryUnitId,
      organization: citB.organization,
    });
  });

  it("2. Duplicate email rejection using real PostgreSQL uniqueness and Prisma P2002", async () => {
    const hash = await passwordMod.hashPassword("AnotherPass2026!");

    // Direct PostgreSQL insert must throw P2002 without silent fallback
    await assert.rejects(
      () =>
        dbMod.db.user.create({
          data: {
            name: "Duplicate Direct",
            email: citizenAEmail.toUpperCase(),
            passwordHash: hash,
            role: "CITIZEN",
          },
        }),
      (err: unknown) =>
        typeof err === "object" &&
        err !== null &&
        (err as { code?: unknown }).code === "P2002",
    );

    // Route pre-check rejection returns clean 409 Conflict
    const dupRouteRes = await adminUsersRoute.POST(
      makeNextRequest("/api/admin/users", {
        method: "POST",
        token: adminToken,
        body: {
          name: "Duplicate Route",
          email: citizenAEmail,
          password: "AnotherPass2026!",
          role: "CITIZEN",
        },
      }),
    );
    assert.equal(dupRouteRes.status, 409);

    // Concurrent race hitting Prisma P2002 directly must also return controlled 409 (never 500)
    const raceEmail = `race.${RUN_TAG}@integration.smarttiruppur.local`;
    const [r1, r2] = await Promise.all([
      adminUsersRoute.POST(
        makeNextRequest("/api/admin/users", {
          method: "POST",
          token: adminToken,
          body: {
            name: "Race User 1",
            email: raceEmail,
            password: "RacePassword2026!",
            role: "CITIZEN",
          },
        }),
      ),
      adminUsersRoute.POST(
        makeNextRequest("/api/admin/users", {
          method: "POST",
          token: adminToken,
          body: {
            name: "Race User 2",
            email: raceEmail,
            password: "RacePassword2026!",
            role: "CITIZEN",
          },
        }),
      ),
    ]);

    const raceBodies = await Promise.all([r1.json(), r2.json()]);
    for (const b of raceBodies) {
      if (b?.user?.id) trackUserId(b.user.id);
    }
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.equal(statuses[0], 201);
    assert.equal(statuses[1], 409, `Expected 409, got ${statuses[1]}`);
  });

  it("3. User deactivation and persistence across DB-backed session validation", async () => {
    const tempEmail = `deact.${RUN_TAG}@integration.smarttiruppur.local`;
    const tempUser = await dbMod.db.user.create({
      data: {
        name: `Deactivate Target ${RUN_TAG}`,
        email: tempEmail,
        passwordHash: await passwordMod.hashPassword("DeactivatePass2026!"),
        role: "CITIZEN",
        active: true,
      },
    });
    trackUserId(tempUser.id);

    const tempToken = await authMod.createSessionToken({
      id: tempUser.id,
      name: tempUser.name,
      email: tempUser.email,
      role: tempUser.role,
      industryUnitId: tempUser.industryUnitId,
      organization: tempUser.organization,
    });
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: tempToken }))).status,
      200,
    );

    const patchRes = await adminUserIdRoute.PATCH(
      makeNextRequest(`/api/admin/users/${tempUser.id}`, {
        method: "PATCH",
        token: adminToken,
        body: { active: false },
      }),
      { params: Promise.resolve({ id: tempUser.id }) },
    );
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).user.active, false);

    const pgRow = await prismaMod.prisma.user.findUnique({ where: { id: tempUser.id } });
    assert.equal(pgRow?.active, false);

    // Existing valid JWT is immediately rejected via PostgreSQL active check
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: tempToken }))).status,
      401,
    );

    const blockedLogin = await loginRoute.POST(
      makeNextRequest("/api/auth/login", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.22" },
        body: { email: tempEmail, password: "DeactivatePass2026!" },
      }),
    );
    assert.equal(blockedLogin.status, 403);
  });

  it("4. Nonexistent user handling and Prisma P2025", async () => {
    const missingId = `usr_missing_${RUN_TAG}`;

    await assert.rejects(
      () =>
        prismaMod.prisma.user.update({
          where: { id: missingId },
          data: { name: "No One" },
        }),
      (err: unknown) =>
        typeof err === "object" &&
        err !== null &&
        (err as { code?: unknown }).code === "P2025",
    );

    assert.equal(await dbMod.db.user.findUnique({ where: { id: missingId } }), null);
    assert.equal(
      await dbMod.db.user.update({ where: { id: missingId }, data: { name: "No One" } }),
      null,
    );
    assert.equal(await dbMod.db.user.delete({ where: { id: missingId } }), null);

    const patchRes = await adminUserIdRoute.PATCH(
      makeNextRequest(`/api/admin/users/${missingId}`, {
        method: "PATCH",
        token: adminToken,
        body: { name: "Updated" },
      }),
      { params: Promise.resolve({ id: missingId }) },
    );
    assert.equal(patchRes.status, 404);

    const deleteRes = await adminUserIdRoute.DELETE(
      makeNextRequest(`/api/admin/users/${missingId}`, {
        method: "DELETE",
        token: adminToken,
      }),
      { params: Promise.resolve({ id: missingId }) },
    );
    assert.equal(deleteRes.status, 404);
  });

  it("5. Citizen report creation, retrieval, and ownership scoping in PostgreSQL", async () => {
    reportTitleA = `Integration Dye Report ${RUN_TAG}`;
    const postRes = await citizenReportsRoute.POST(
      makeNextRequest("/api/citizen-reports", {
        method: "POST",
        token: citizenAToken,
        body: {
          title: reportTitleA,
          pollutionType: "Water Pollution",
          locationDescription: `Noyyal Bank ${RUN_TAG}`,
          description: "PostgreSQL integration verification test citizen report.",
          latitude: 11.1085,
          longitude: 77.3411,
        },
      }),
    );
    assert.equal(postRes.status, 201);
    const postJson = await postRes.json();
    reportAId = postJson.report.id;
    trackReportId(reportAId);
    assert.equal(postJson.report.reporterId, citizenAId);
    assert.equal(postJson.report.status, "SUBMITTED");

    const pgReport = await prismaMod.prisma.citizenReport.findUnique({
      where: { id: reportAId },
    });
    assert.ok(pgReport);
    assert.equal(pgReport.title, reportTitleA);
    assert.equal(pgReport.reporterId, citizenAId);

    const citAListRes = await citizenReportsRoute.GET(
      makeNextRequest("/api/citizen-reports", { token: citizenAToken }),
    );
    assert.equal(citAListRes.status, 200);
    const citAList = await citAListRes.json();
    const ownReport = citAList.reports.find((r: { id: string }) => r.id === reportAId);
    assert.ok(ownReport);
    assert.equal("reporterEmail" in ownReport, false);

    const citBListRes = await citizenReportsRoute.GET(
      makeNextRequest("/api/citizen-reports", { token: citizenBToken }),
    );
    assert.equal(citBListRes.status, 200);
    const citBList = await citBListRes.json();
    assert.equal(
      citBList.reports.some((r: { id: string }) => r.id === reportAId),
      false,
    );

    const regListRes = await citizenReportsRoute.GET(
      makeNextRequest("/api/citizen-reports", { token: regulatorToken }),
    );
    assert.equal(regListRes.status, 200);
    const regList = await regListRes.json();
    assert.equal(
      regList.reports.some((r: { id: string }) => r.id === reportAId),
      true,
    );
  });

  it("6. Report status history persistence in PostgreSQL", async () => {
    const patch1 = await citizenReportIdRoute.PATCH(
      makeNextRequest(`/api/citizen-reports/${reportAId}`, {
        method: "PATCH",
        token: regulatorToken,
        body: { status: "UNDER_REVIEW", notes: `Reviewing ${RUN_TAG}` },
      }),
      { params: Promise.resolve({ id: reportAId }) },
    );
    assert.equal(patch1.status, 200);
    assert.equal((await patch1.json()).report.status, "UNDER_REVIEW");

    const patch2 = await citizenReportIdRoute.PATCH(
      makeNextRequest(`/api/citizen-reports/${reportAId}`, {
        method: "PATCH",
        token: regulatorToken,
        body: { status: "RESOLVED", notes: `Resolved ${RUN_TAG}` },
      }),
      { params: Promise.resolve({ id: reportAId }) },
    );
    assert.equal(patch2.status, 200);
    assert.equal((await patch2.json()).report.status, "RESOLVED");

    const history = await prismaMod.prisma.reportStatusHistory.findMany({
      where: { reportId: reportAId },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(history.length, 3);
    assert.deepEqual(
      history.map((h) => h.status),
      ["SUBMITTED", "UNDER_REVIEW", "RESOLVED"],
    );
    assert.equal(history[1].notes, `Reviewing ${RUN_TAG}`);
    assert.equal(history[2].notes, `Resolved ${RUN_TAG}`);
  });

  it("7. Foreign-key restriction (P2003) when deleting a user who owns citizen reports", async () => {
    await assert.rejects(
      () => dbMod.db.user.delete({ where: { id: citizenAId } }),
      (err: unknown) =>
        typeof err === "object" &&
        err !== null &&
        (err as { code?: unknown }).code === "P2003",
    );

    const deleteRes = await adminUserIdRoute.DELETE(
      makeNextRequest(`/api/admin/users/${citizenAId}`, {
        method: "DELETE",
        token: adminToken,
      }),
      { params: Promise.resolve({ id: citizenAId }) },
    );
    assert.equal(deleteRes.status, 409);

    assert.ok(await prismaMod.prisma.user.findUnique({ where: { id: citizenAId } }));
    assert.ok(await prismaMod.prisma.citizenReport.findUnique({ where: { id: reportAId } }));
  });

  it("8. Persistence across Prisma client disconnect and fresh reconnection", async () => {
    await prismaMod.prisma.$disconnect();

    const fetchedUser = await dbMod.db.user.findUnique({ where: { id: citizenAId } });
    assert.ok(fetchedUser);
    assert.equal(fetchedUser.email, citizenAEmail);

    const fetchedReport = await dbMod.db.citizenReport.findUnique({
      where: { id: reportAId },
    });
    assert.ok(fetchedReport);
    assert.equal(fetchedReport.title, reportTitleA);
    assert.equal(fetchedReport.status, "RESOLVED");
    assert.equal(fetchedReport.statusHistory.length, 3);

    const freshClient = new PrismaClient();
    try {
      const freshReport = await freshClient.citizenReport.findUnique({
        where: { id: reportAId },
        include: { statusHistory: { orderBy: { createdAt: "asc" } } },
      });
      assert.ok(freshReport);
      assert.equal(freshReport.reporterId, citizenAId);
      assert.equal(freshReport.statusHistory.length, 3);
    } finally {
      await freshClient.$disconnect();
    }
  });

  it("9. Database outage fails closed (503) in an isolated child process and recovers cleanly", async () => {
    const buildRoot = path.resolve(__dirname, "..");
    const childScript = `
      const assert = require("node:assert/strict");
      const Module = require("node:module");
      const path = require("node:path");
      const { NextRequest } = require("next/server");

      const buildRoot = ${JSON.stringify(buildRoot)};
      const origResolve = Module._resolveFilename;
      Module._resolveFilename = function (request, parent, isMain, options) {
        if (request.startsWith("@/")) {
          return origResolve.call(this, path.join(buildRoot, request.slice(2)), parent, isMain, options);
        }
        return origResolve.call(this, request, parent, isMain, options);
      };

      (async () => {
        const auth = require(path.join(buildRoot, "lib/auth"));
        const db = require(path.join(buildRoot, "lib/db"));
        const login = require(path.join(buildRoot, "app/api/auth/login/route"));
        const me = require(path.join(buildRoot, "app/api/auth/me/route"));
        const reports = require(path.join(buildRoot, "app/api/citizen-reports/route"));
        const prismaMod = require(path.join(buildRoot, "lib/prisma"));

        const token = await auth.createSessionToken({
          id: ${JSON.stringify(citizenAId)},
          name: "Outage Test",
          email: ${JSON.stringify(citizenAEmail)},
          role: "CITIZEN",
          industryUnitId: null,
          organization: null,
        });

        await assert.rejects(
          () => db.db.user.findUnique({ where: { id: ${JSON.stringify(citizenAId)} } }),
          (err) => err instanceof db.DatabaseUnavailableError,
        );
        await assert.rejects(
          () => db.db.citizenReport.findMany(),
          (err) => err instanceof db.DatabaseUnavailableError,
        );

        const loginRes = await login.POST(
          new NextRequest("http://localhost:3000/api/auth/login", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email: ${JSON.stringify(citizenAEmail)}, password: "CitizenPass2026!" }),
          }),
        );
        assert.equal(loginRes.status, 503);
        const loginErr = await loginRes.json();
        assert.equal(loginErr.error.includes("127.0.0.1"), false);
        assert.equal(loginErr.error.includes("59999"), false);

        const meRes = await me.GET(
          new NextRequest("http://localhost:3000/api/auth/me", {
            headers: { cookie: auth.SESSION_COOKIE_NAME + "=" + token },
          }),
        );
        assert.equal(meRes.status, 503);

        const repRes = await reports.GET(
          new NextRequest("http://localhost:3000/api/citizen-reports", {
            headers: { cookie: auth.SESSION_COOKIE_NAME + "=" + token },
          }),
        );
        assert.equal(repRes.status, 503);

        await prismaMod.prisma.$disconnect();
      })().catch((err) => {
        console.error(err);
        process.exit(1);
      });
    `;

    const childRes = spawnSync(process.execPath, ["-e", childScript], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://outage:outage@127.0.0.1:59999/unavailable?connect_timeout=1",
        JWT_SECRET: TEST_JWT_SECRET,
        RATE_LIMIT_KEY_SECRET: TEST_RATE_LIMIT_KEY_SECRET,
      },
      encoding: "utf8",
      timeout: 30000,
    });
    assert.equal(
      childRes.status,
      0,
      `Isolated outage child process failed (exit=${childRes.status}): ${childRes.stderr}`,
    );

    // Parent process DB connection remains untouched and continues operating cleanly
    const recoveryRes = await citizenReportsRoute.GET(
      makeNextRequest("/api/citizen-reports", { token: citizenAToken }),
    );
    assert.equal(recoveryRes.status, 200);
    const recoveryJson = await recoveryRes.json();
    assert.equal(
      recoveryJson.reports.some((r: { id: string }) => r.id === reportAId),
      true,
    );
    assert.ok(regulatorId);
  });

  it("10. Phase 2A schema migration, indexes, tokenVersion default, and ReportStatusHistory actor FK", async () => {
    const migrations = await prismaMod.prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name
      FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL
    `;
    const applied = new Set(migrations.map((m) => m.migration_name));
    assert.equal(
      applied.has("20261204224000_phase2a_schema_hardening"),
      true,
      "Phase 2A schema migration must be applied before running live PostgreSQL schema checks",
    );

    const indexes = await prismaMod.prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
    `;
    const indexSet = new Set(indexes.map((i) => i.indexname));
    for (const expectedIndex of [
      "User_createdAt_idx",
      "User_role_active_idx",
      "User_active_idx",
      "User_industryUnitId_idx",
      "CitizenReport_reporterId_createdAt_idx",
      "CitizenReport_status_createdAt_idx",
      "CitizenReport_createdAt_idx",
      "ReportStatusHistory_reportId_createdAt_idx",
      "ReportStatusHistory_updatedByUserId_idx",
      "AlertLedgerEntry_entityId_createdAt_idx",
      "AlertLedgerEntry_createdAt_idx",
      "AlertLedgerEntry_prevHash_idx",
    ]) {
      assert.equal(indexSet.has(expectedIndex), true, `Missing PostgreSQL index: ${expectedIndex}`);
    }

    // Create a temporary regulator user, record a status transition, and verify FK + ON DELETE SET NULL
    const tempReg = await dbMod.db.user.create({
      data: {
        name: `Phase2A Temp Regulator ${RUN_TAG}`,
        email: `p2areg.${RUN_TAG}@integration.smarttiruppur.local`,
        passwordHash: await passwordMod.hashPassword("TempRegulator2026!"),
        role: "REGULATOR",
        active: true,
      },
    });
    trackUserId(tempReg.id);

    const pgReg = await prismaMod.prisma.user.findUnique({ where: { id: tempReg.id } });
    assert.equal(pgReg?.tokenVersion, 0);

    const tempRegToken = await authMod.createSessionToken({
      id: tempReg.id,
      name: tempReg.name,
      email: tempReg.email,
      role: tempReg.role,
      industryUnitId: null,
      organization: null,
    });

    const patchRes = await citizenReportIdRoute.PATCH(
      makeNextRequest(`/api/citizen-reports/${reportAId}`, {
        method: "PATCH",
        token: tempRegToken,
        body: { status: "UNDER_REVIEW", notes: `FK audit check ${RUN_TAG}` },
      }),
      { params: Promise.resolve({ id: reportAId }) },
    );
    assert.equal(patchRes.status, 200);

    const linkedHistory = await prismaMod.prisma.reportStatusHistory.findFirst({
      where: { reportId: reportAId, updatedByUserId: tempReg.id },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(linkedHistory);

    // Deleting the reviewer user must keep the history record via ON DELETE SET NULL
    await prismaMod.prisma.user.delete({ where: { id: tempReg.id } });
    const preservedHistory = await prismaMod.prisma.reportStatusHistory.findUnique({
      where: { id: linkedHistory.id },
    });
    assert.ok(preservedHistory);
    assert.equal(preservedHistory.updatedByUserId, null);
    assert.match(preservedHistory.updatedBy, /REGULATOR/);
  });

  it("11. Enforces INDUSTRY role and industryUnitId validation in PostgreSQL POST and PATCH", async () => {
    const missingUnitRes = await adminUsersRoute.POST(
      makeNextRequest("/api/admin/users", {
        method: "POST",
        token: adminToken,
        body: {
          name: `Missing Unit ${RUN_TAG}`,
          email: `ind.miss.${RUN_TAG}@integration.smarttiruppur.local`,
          password: "IndustryPass2026!",
          role: "INDUSTRY",
        },
      }),
    );
    assert.equal(missingUnitRes.status, 400);

    const validCreateRes = await adminUsersRoute.POST(
      makeNextRequest("/api/admin/users", {
        method: "POST",
        token: adminToken,
        body: {
          name: `Valid Ind ${RUN_TAG}`,
          email: `ind.ok.${RUN_TAG}@integration.smarttiruppur.local`,
          password: "IndustryPass2026!",
          role: "INDUSTRY",
          industryUnitId: "unit_002",
        },
      }),
    );
    assert.equal(validCreateRes.status, 201);
    const indJson = await validCreateRes.json();
    const indId = indJson.user.id;
    trackUserId(indId);
    assert.equal(indJson.user.industryUnitId, "unit_002");

    // Clearing industryUnitId on INDUSTRY user rejected
    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${indId}`, {
            method: "PATCH",
            token: adminToken,
            body: { industryUnitId: null },
          }),
          { params: Promise.resolve({ id: indId }) },
        )
      ).status,
      400,
    );

    // Switching INDUSTRY -> REGULATOR clears stale industryUnitId in PostgreSQL
    const demoteRes = await adminUserIdRoute.PATCH(
      makeNextRequest(`/api/admin/users/${indId}`, {
        method: "PATCH",
        token: adminToken,
        body: { role: "REGULATOR" },
      }),
      { params: Promise.resolve({ id: indId }) },
    );
    assert.equal(demoteRes.status, 200);
    const pgAfterDemote = await prismaMod.prisma.user.findUnique({ where: { id: indId } });
    assert.equal(pgAfterDemote?.role, "REGULATOR");
    assert.equal(pgAfterDemote?.industryUnitId, null);
  });

  it("13. Enforces PostgreSQL atomic tokenVersion increments and revocation across logout, security updates, and profile edits", async () => {
    const revEmail = `rev.pg.${RUN_TAG}@integration.smarttiruppur.local`;
    const pass1 = `PgRevPass1#${RUN_TAG}!`;
    const pass2 = `PgRevPass2#${RUN_TAG}!`;

    const createRes = await adminUsersRoute.POST(
      makeNextRequest("/api/admin/users", {
        method: "POST",
        token: adminToken,
        body: {
          name: `PG Revocation User ${RUN_TAG}`,
          email: revEmail,
          password: pass1,
          role: "INDUSTRY",
          industryUnitId: "unit_001",
          organization: "Initial Mill",
        },
      }),
    );
    assert.equal(createRes.status, 201);
    const createJson = await createRes.json();
    const userId = createJson.user.id;
    trackUserId(userId);
    assert.equal("tokenVersion" in createJson.user, false);
    assert.equal("passwordHash" in createJson.user, false);

    const extractToken = (res: Response) => {
      const setCookie = res.headers.get("set-cookie") || "";
      const match = setCookie.match(new RegExp(`${authMod.SESSION_COOKIE_NAME}=([^;]+)`));
      return match ? decodeURIComponent(match[1]) : "";
    };

    const loginPg = async (password: string, ip: string) => {
      const res = await loginRoute.POST(
        makeNextRequest("/api/auth/login", {
          method: "POST",
          headers: { "x-forwarded-for": ip },
          body: { email: revEmail, password },
        }),
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal("tokenVersion" in body.user, false);
      assert.equal("passwordHash" in body.user, false);
      return extractToken(res);
    };

    const logoutRoute = await import("../app/api/auth/logout/route");

    const tok0A = await loginPg(pass1, "198.51.100.61");
    const tok0B = await loginPg(pass1, "198.51.100.62");
    assert.equal((await meRoute.GET(makeNextRequest("/api/auth/me", { token: tok0A }))).status, 200);

    // Unrelated profile edit preserves tokenVersion=0 and keeps existing tokens valid
    const profileRes = await adminUserIdRoute.PATCH(
      makeNextRequest(`/api/admin/users/${userId}`, {
        method: "PATCH",
        token: adminToken,
        body: { name: `Renamed ${RUN_TAG}`, organization: "Updated Mill", industryUnitId: "unit_003" },
      }),
      { params: Promise.resolve({ id: userId }) },
    );
    assert.equal(profileRes.status, 200);
    assert.equal((await prismaMod.prisma.user.findUnique({ where: { id: userId } }))?.tokenVersion, 0);
    assert.equal((await meRoute.GET(makeNextRequest("/api/auth/me", { token: tok0B }))).status, 200);

    // Password reset atomically bumps tokenVersion -> 1 and rejects old tokens
    const pwRes = await adminUserIdRoute.PATCH(
      makeNextRequest(`/api/admin/users/${userId}`, {
        method: "PATCH",
        token: adminToken,
        body: { password: pass2 },
      }),
      { params: Promise.resolve({ id: userId }) },
    );
    assert.equal(pwRes.status, 200);
    assert.equal((await prismaMod.prisma.user.findUnique({ where: { id: userId } }))?.tokenVersion, 1);
    assert.equal((await meRoute.GET(makeNextRequest("/api/auth/me", { token: tok0A }))).status, 401);
    assert.equal((await meRoute.GET(makeNextRequest("/api/auth/me", { token: tok0B }))).status, 401);

    // Log in across two sessions with v1 -> concurrent logout revokes globally once (1 -> 2)
    const tok1A = await loginPg(pass2, "198.51.100.63");
    const tok1B = await loginPg(pass2, "198.51.100.64");
    const [outA, outB] = await Promise.all([
      logoutRoute.POST(makeNextRequest("/api/auth/logout", { method: "POST", token: tok1A })),
      logoutRoute.POST(makeNextRequest("/api/auth/logout", { method: "POST", token: tok1B })),
    ]);
    assert.equal(outA.status, 200);
    assert.equal(outB.status, 200);
    assert.equal((await prismaMod.prisma.user.findUnique({ where: { id: userId } }))?.tokenVersion, 2);
    assert.equal((await meRoute.GET(makeNextRequest("/api/auth/me", { token: tok1A }))).status, 401);
    assert.equal((await meRoute.GET(makeNextRequest("/api/auth/me", { token: tok1B }))).status, 401);

    // Role change bumps tokenVersion (2 -> 3)
    const tok2 = await loginPg(pass2, "198.51.100.65");
    const roleRes = await adminUserIdRoute.PATCH(
      makeNextRequest(`/api/admin/users/${userId}`, {
        method: "PATCH",
        token: adminToken,
        body: { role: "REGULATOR" },
      }),
      { params: Promise.resolve({ id: userId }) },
    );
    assert.equal(roleRes.status, 200);
    assert.equal((await prismaMod.prisma.user.findUnique({ where: { id: userId } }))?.tokenVersion, 3);
    assert.equal((await meRoute.GET(makeNextRequest("/api/auth/me", { token: tok2 }))).status, 401);

    // Deactivation bumps tokenVersion (3 -> 4), and pre-deactivation token stays invalid after reactivation
    const tok3 = await loginPg(pass2, "198.51.100.66");
    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${userId}`, {
            method: "PATCH",
            token: adminToken,
            body: { active: false },
          }),
          { params: Promise.resolve({ id: userId }) },
        )
      ).status,
      200,
    );
    assert.equal((await prismaMod.prisma.user.findUnique({ where: { id: userId } }))?.tokenVersion, 4);
    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${userId}`, {
            method: "PATCH",
            token: adminToken,
            body: { active: true },
          }),
          { params: Promise.resolve({ id: userId }) },
        )
      ).status,
      200,
    );
    assert.equal((await meRoute.GET(makeNextRequest("/api/auth/me", { token: tok3 }))).status, 401);
  });
});

describe("Phase 2A Initial Admin Bootstrap against smart-tiruppur-test", () => {
  it("12. Provisions initial ADMIN idempotently against dedicated test PostgreSQL and cleans up", async () => {
    const preAdminCount = await prismaMod.prisma.user.count({ where: { role: "ADMIN" } });
    const bootEmail = `bootstrap.${RUN_TAG}@integration.smarttiruppur.local`;
    const bootPass = `BootstrapSecret#${RUN_TAG}!`;
    const createdIds: string[] = [];

    try {
      const firstResult = await bootstrapMod.bootstrapInitialAdmin(prismaMod.prisma, {
        name: `Bootstrap Admin ${RUN_TAG}`,
        email: bootEmail,
        password: bootPass,
        organization: "Bootstrap Verification Org",
      });

      if (preAdminCount === 0) {
        assert.equal(firstResult.status, "created");
        if (firstResult.status !== "created") throw new Error("Expected created status");
        createdIds.push(firstResult.user.id);

        const row = await prismaMod.prisma.user.findUnique({ where: { id: firstResult.user.id } });
        assert.ok(row);
        assert.equal(row.role, "ADMIN");
        assert.equal(row.active, true);
        assert.equal(row.tokenVersion, 0);
        assert.equal(await passwordMod.comparePassword(bootPass, row.passwordHash), true);

        // Re-running with same email is an idempotent no-op
        const secondResult = await bootstrapMod.bootstrapInitialAdmin(prismaMod.prisma, {
          name: `Bootstrap Admin ${RUN_TAG}`,
          email: bootEmail,
          password: bootPass,
        });
        assert.equal(secondResult.status, "already_exists");
      } else {
        assert.equal(firstResult.status, "admin_already_exists");
      }
    } finally {
      if (createdIds.length > 0) {
        await prismaMod.prisma.user.deleteMany({
          where: { id: { in: createdIds } },
        });
      }
    }
  });
});

describe("Phase 2B.2 PostgreSQL Shared Rate Limiting against smart-tiruppur-test", () => {
  const testScopeBurst = `phase2b2_pg_test_burst_${RUN_TAG}`;
  const testScopeExpiry = `phase2b2_pg_test_expiry_${RUN_TAG}`;
  const testScopePrune = `phase2b2_pg_test_prune_${RUN_TAG}`;

  before(() => {
    mutableEnv.JWT_SECRET = TEST_JWT_SECRET;
    mutableEnv.RATE_LIMIT_KEY_SECRET = TEST_RATE_LIMIT_KEY_SECRET;
  });

  after(async () => {
    try {
      if (prismaMod?.prisma) {
        await prismaMod.prisma.rateLimitBucket.deleteMany({
          where: { scope: { in: [testScopeBurst, testScopeExpiry, testScopePrune] } },
        });
        if (securityMod) {
          await securityMod.clearAllRateLimitersForTest();
        }
      }
    } finally {
      if (prismaMod?.prisma) {
        await prismaMod.prisma.$disconnect();
      }
      if (origJwtSecret === undefined) delete mutableEnv.JWT_SECRET;
      else mutableEnv.JWT_SECRET = origJwtSecret;
      if (origRateLimitKeySecret === undefined) delete mutableEnv.RATE_LIMIT_KEY_SECRET;
      else mutableEnv.RATE_LIMIT_KEY_SECRET = origRateLimitKeySecret;
    }
  });

  it("13. Verifies RateLimitBucket schema and expiration indexes exist", async () => {
    const indexes = await prismaMod.prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'RateLimitBucket'
    `;
    const names = new Set(indexes.map((row) => row.indexname));
    assert.equal(names.has("RateLimitBucket_pkey"), true);
    assert.equal(names.has("RateLimitBucket_resetAt_idx"), true);
    assert.equal(names.has("RateLimitBucket_scope_resetAt_idx"), true);
  });

  it("14. Shares atomic rate-limit state across independent instances without storing raw keys", async () => {
    const rateLimitMod = await import("../lib/rate-limit");
    const instanceA = rateLimitMod.createSharedRateLimiter({
      scope: testScopeBurst,
      windowMs: 60_000,
      maxRequests: 5,
    });
    const instanceB = rateLimitMod.createSharedRateLimiter({
      scope: testScopeBurst,
      windowMs: 60_000,
      maxRequests: 5,
    });

    const targetKey = `login_ip:198.51.100.250:${RUN_TAG}`;
    const otherKey = `login_ip:198.51.100.251:${RUN_TAG}`;

    // Simulate simultaneous requests arriving across two stateless instances (kept within Supabase 15-conn session pool limit)
    const now = Date.now();
    const wave1 = await Promise.all([
      ...Array.from({ length: 3 }, () => instanceA.consume(targetKey, now)),
      ...Array.from({ length: 3 }, () => instanceB.consume(targetKey, now)),
    ]);
    const wave2 = await Promise.all([
      ...Array.from({ length: 3 }, () => instanceA.consume(targetKey, now + 10)),
      ...Array.from({ length: 3 }, () => instanceB.consume(targetKey, now + 10)),
    ]);
    const results = [...wave1, ...wave2];

    assert.equal(results.filter((r) => r.allowed).length, 5);
    assert.equal(results.filter((r) => !r.allowed).length, 7);
    for (const blocked of results.filter((r) => !r.allowed)) {
      assert.ok(blocked.retryAfterSeconds >= 1);
    }

    // Stored bucket must use HMAC keyHash and never retain raw IP/identifier plaintext
    const storedRows = await prismaMod.prisma.rateLimitBucket.findMany({
      where: { scope: testScopeBurst },
    });
    assert.equal(storedRows.length, 1);
    assert.equal(storedRows[0].count, 6);
    assert.equal(storedRows[0].keyHash.includes("198.51.100.250"), false);

    // Distinct key must remain unaffected across both instances
    const unaffectedCheck = await instanceB.check(otherKey, now);
    assert.equal(unaffectedCheck.allowed, true);
    assert.equal(unaffectedCheck.remaining, 5);
  });

  it("15. Resets expired windows, prunes stale buckets, and fails closed when DB config is missing in production", async () => {
    const rateLimitMod = await import("../lib/rate-limit");
    const expiryLimiter = rateLimitMod.createSharedRateLimiter({
      scope: testScopeExpiry,
      windowMs: 5_000,
      maxRequests: 2,
    });
    const pruneLimiter = rateLimitMod.createSharedRateLimiter({
      scope: testScopePrune,
      windowMs: 5_000,
      maxRequests: 2,
    });

    const t0 = Date.now();
    assert.equal((await expiryLimiter.consume("window-key", t0)).allowed, true);
    assert.equal((await expiryLimiter.consume("window-key", t0 + 100)).allowed, true);
    const blocked = await expiryLimiter.consume("window-key", t0 + 200);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSeconds >= 1);

    // Once window expires, counter resets atomically to 1
    const afterExpiry = await expiryLimiter.consume("window-key", t0 + 6_000);
    assert.equal(afterExpiry.allowed, true);
    assert.equal(afterExpiry.remaining, 1);

    // Active vs expired bucket pruning
    await pruneLimiter.consume("stale-key", t0 - 20_000);
    await pruneLimiter.consume("active-key", t0 + 60_000);
    await rateLimitMod.pruneExpiredRateLimitBuckets(t0);

    const remainingPruneBuckets = await prismaMod.prisma.rateLimitBucket.findMany({
      where: { scope: testScopePrune },
    });
    assert.equal(remainingPruneBuckets.length, 1);
    assert.equal(
      remainingPruneBuckets[0].keyHash,
      rateLimitMod.hashRateLimitKey(testScopePrune, "active-key"),
    );

    // Production & DB-configured fail-closed enforcement (missing/invalid RATE_LIMIT_KEY_SECRET or missing DB returns 503)
    const prevEnv = mutableEnv.NODE_ENV;
    const prevDb = mutableEnv.DATABASE_URL;
    const prevRateSecret = mutableEnv.RATE_LIMIT_KEY_SECRET;
    try {
      delete mutableEnv.RATE_LIMIT_KEY_SECRET;
      await assert.rejects(
        () => expiryLimiter.consume("missing-secret-key", t0),
        (err: unknown) => err instanceof rateLimitMod.RateLimitConfigError,
      );

      mutableEnv.RATE_LIMIT_KEY_SECRET = TEST_RATE_LIMIT_KEY_SECRET;
      mutableEnv.NODE_ENV = "production";
      mutableEnv.DATABASE_URL = "";
      const failClosedMe = await meRoute.GET(makeNextRequest("/api/auth/me"));
      assert.equal(failClosedMe.status, 503);
    } finally {
      if (prevEnv === undefined) delete mutableEnv.NODE_ENV;
      else mutableEnv.NODE_ENV = prevEnv;
      mutableEnv.DATABASE_URL = prevDb;
      if (prevRateSecret === undefined) delete mutableEnv.RATE_LIMIT_KEY_SECRET;
      else mutableEnv.RATE_LIMIT_KEY_SECRET = prevRateSecret;
    }
  });

  it("16. Excludes REJECTED reports from STERI geocoded queries and enforces STERI/admin conflict checks in PostgreSQL", async () => {
    const steriRoute = await import("../app/api/steri/route");

    const citUser = await dbMod.db.user.create({
      data: {
        name: `Steri Cit ${RUN_TAG}`,
        email: `steri.cit.${RUN_TAG}@integration.smarttiruppur.local`,
        passwordHash: await passwordMod.hashPassword("SteriPass2026!"),
        role: "CITIZEN",
        active: true,
      },
    });
    trackUserId(citUser.id);

    const citToken = await authMod.createSessionToken({
      id: citUser.id,
      name: citUser.name,
      email: citUser.email,
      role: citUser.role,
      industryUnitId: null,
      organization: null,
      tokenVersion: 0,
    });

    const eligible = await dbMod.db.citizenReport.create({
      data: {
        title: `Steri Eligible ${RUN_TAG}`,
        description: "Included coordinate for STERI verification.",
        pollutionType: "Water Pollution",
        locationDescription: "Kasipalayam",
        latitude: 11.119,
        longitude: 77.395,
        reporterId: citUser.id,
        reporterName: citUser.name,
        reporterEmail: citUser.email,
      },
    });
    trackReportId(eligible.id);

    const rejected = await dbMod.db.citizenReport.create({
      data: {
        title: `Steri Rejected ${RUN_TAG}`,
        description: "Excluded after REJECTED status transition.",
        pollutionType: "Other",
        locationDescription: "Rejected Zone",
        latitude: 11.4567,
        longitude: 77.6543,
        reporterId: citUser.id,
        reporterName: citUser.name,
        reporterEmail: citUser.email,
      },
    });
    trackReportId(rejected.id);

    await dbMod.db.citizenReport.updateStatus({
      id: rejected.id,
      status: "REJECTED",
      updatedBy: "PG Integration Admin",
      notes: "Excluded from STERI",
    });

    const coords = await dbMod.db.citizenReport.findGeocodedCoordinates();
    assert.equal(
      coords.some((p) => p.latitude === eligible.latitude && p.longitude === eligible.longitude),
      true,
    );
    assert.equal(
      coords.some((p) => p.latitude === rejected.latitude && p.longitude === rejected.longitude),
      false,
    );

    const regUser = await dbMod.db.user.create({
      data: {
        name: `Steri Reg ${RUN_TAG}`,
        email: `steri.reg.${RUN_TAG}@integration.smarttiruppur.local`,
        passwordHash: await passwordMod.hashPassword("SteriPass2026!"),
        role: "REGULATOR",
        active: true,
      },
    });
    trackUserId(regUser.id);
    const regToken = await authMod.createSessionToken({
      id: regUser.id,
      name: regUser.name,
      email: regUser.email,
      role: regUser.role,
      industryUnitId: null,
      organization: null,
      tokenVersion: 0,
    });

    assert.equal((await steriRoute.GET(makeNextRequest("/api/steri", { token: citToken }))).status, 403);
    assert.equal((await steriRoute.GET(makeNextRequest("/api/steri", { token: regToken }))).status, 200);
    assert.equal(
      (
        await steriRoute.POST(
          makeNextRequest("/api/steri", {
            method: "POST",
            token: regToken,
            body: {
              weights: {
                pollution: 0,
                waterQuality: 0,
                flood: 0,
                groundwater: 0,
                industrialPressure: 0,
                complaintIntensity: 0,
              },
            },
          }),
        )
      ).status,
      400,
    );

    // Cleanup test-created citizen/regulator via deleteMany reports -> users before general suite teardown
    await prismaMod.prisma.citizenReport.deleteMany({
      where: { id: { in: [eligible.id, rejected.id] } },
    });
    await prismaMod.prisma.user.deleteMany({
      where: { id: { in: [citUser.id, regUser.id] } },
    });
  });
});

describe("Phase 2C.1 Persistent Actions & Tamper-Evident Audit Ledger against smart-tiruppur-test", () => {
  before(() => {
    mutableEnv.JWT_SECRET = TEST_JWT_SECRET;
    mutableEnv.RATE_LIMIT_KEY_SECRET = TEST_RATE_LIMIT_KEY_SECRET;
  });

  after(() => {
    mutableEnv.JWT_SECRET = origJwtSecret;
    mutableEnv.RATE_LIMIT_KEY_SECRET = origRateLimitKeySecret;
  });

  it("17. Enforces Phase 2C.1 persistent actions schema, genesis uniqueness, idempotency key constraint, sequence gaps, and append-only trigger", async () => {
    const applied2c1 = await prismaMod.prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name
      FROM "_prisma_migrations"
      WHERE migration_name = '20261205100000_phase2c1_persistent_actions_audit'
        AND finished_at IS NOT NULL
    `;
    assert.equal(
      applied2c1.length,
      1,
      "Phase 2C.1 migration must be applied before running persistent actions integration checks",
    );

    const indexes = await prismaMod.prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'ActionAuditEntry'
    `;
    const indexNames = new Set(indexes.map((row) => row.indexname));
    assert.equal(indexNames.has("ActionAuditEntry_genesis_single_null_idx"), true);
    assert.equal(indexNames.has("ActionAuditEntry_actorUserId_idempotencyKey_key"), true);
    assert.equal(indexNames.has("ActionAuditEntry_hash_key"), true);
    assert.equal(indexNames.has("ActionAuditEntry_prevHash_key"), true);
    assert.equal(indexNames.has("ActionAuditEntry_seq_key"), true);

    const triggers = await prismaMod.prisma.$queryRaw<Array<{ tgname: string }>>`
      SELECT t.tgname
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relname = 'ActionAuditEntry'
        AND NOT t.tgisinternal
    `;
    assert.equal(
      triggers.some((t) => t.tgname === "ActionAuditEntry_append_only_guard"),
      true,
    );

    // Zero automatic DEMO_SEED actions exist in PostgreSQL; persisted audit chain is valid
    const demoSeedCount = await prismaMod.prisma.actionRecommendation.count({
      where: { provenance: "DEMO_SEED" },
    });
    assert.equal(demoSeedCount, 0);
    const initialActionCount = await prismaMod.prisma.actionRecommendation.count();
    const initialAuditCount = await prismaMod.prisma.actionAuditEntry.count();
    const initialVerify = await auditVerifyMod.verifyPersistedActionAuditChain();
    assert.equal(initialVerify.valid, true);
    assert.equal(initialVerify.checkedCount, initialAuditCount);

    class RollbackSentinel extends Error {}

    // Run constraint & append-only checks inside an isolated transaction rolled back cleanly at end
    const sharedHash = await passwordMod.hashPassword("Phase2C1ActorPass!");
    const actor = await dbMod.db.user.create({
      data: {
        name: `Phase2C1 Actor ${RUN_TAG}`,
        email: `phase2c1.${RUN_TAG}@integration.smarttiruppur.local`,
        passwordHash: sharedHash,
        role: "ADMIN",
        active: true,
      },
    });
    trackUserId(actor.id);

    try {
      await prismaMod.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${actionServiceMod.ACTION_AUDIT_CHAIN_LOCK_ID})`;
        const existingTip = await tx.actionAuditEntry.findFirst({
          orderBy: { seq: "desc" },
          select: { seq: true, hash: true },
        });
        const basePrevHash = existingTip?.hash ?? null;
        const preTxGapCount = initialVerify.sequenceGapCount;

        const action = await tx.actionRecommendation.create({
          data: {
            sourceIncidentId: null,
            title: "Inspect Drain D-183",
            recommendedAction: "Deploy field water sampling crew",
            responsibleDepartment: "Tamil Nadu Pollution Control Board (TNPCB)",
            urgency: "Within 24 hours",
            riskScore: 0.88,
            priorityScore: 86,
            priorityFactors: {
              riskSeverity: 88,
              exposure: 82,
              urgency: 90,
              modelConfidence: 85,
              populationImpact: 84,
            },
            reason: "Anomaly persisted across 3 polling cycles",
            status: "OPEN",
            provenance: "OPERATOR_CREATED",
            evidenceReferences: ["drain_D183"],
            createdByUserId: actor.id,
            updatedByUserId: actor.id,
          },
        });

        const seq1Row = await tx.$queryRaw<Array<{ seq: bigint | number }>>`
          SELECT nextval(pg_get_serial_sequence('"ActionAuditEntry"', 'seq')) AS seq
        `;
        const seq1 = Number(seq1Row[0].seq);
        const ts1 = new Date("2026-12-05T06:00:00.000Z");
        const idemKey1 = `idem-create-${RUN_TAG}`;
        const fp1 = auditHashMod.computeActionRequestFingerprint({
          method: "POST",
          body: { title: action.title, status: "OPEN" },
        });
        const id1 = `aud_pg_1_${RUN_TAG}`;
        const hash1 = auditHashMod.computeActionAuditHash({
          id: id1,
          seq: seq1,
          actionId: action.id,
          eventType: "CREATED",
          changedFields: ["status", "title"],
          actorUserId: actor.id,
          actorNameSnapshot: actor.name,
          actorRoleSnapshot: actor.role,
          beforeState: null,
          afterState: { status: "OPEN", version: 1 },
          idempotencyKey: idemKey1,
          requestFingerprint: fp1,
          createdAt: ts1,
          prevHash: basePrevHash,
        });

        await tx.actionAuditEntry.create({
          data: {
            id: id1,
            seq: seq1,
            actionId: action.id,
            eventType: "CREATED",
            changedFields: ["status", "title"],
            actorUserId: actor.id,
            actorNameSnapshot: actor.name,
            actorRoleSnapshot: actor.role,
            beforeState: undefined,
            afterState: { status: "OPEN", version: 1 },
            idempotencyKey: idemKey1,
            requestFingerprint: fp1,
            createdAt: ts1,
            prevHash: basePrevHash,
            hash: hash1,
          },
        });

        // Simulate a rolled-back concurrent transaction advancing sequence (creating a seq gap)
        await tx.$executeRawUnsafe("SAVEPOINT sp_seq_gap");
        await tx.$queryRaw`
          SELECT nextval(pg_get_serial_sequence('"ActionAuditEntry"', 'seq')) AS skipped_seq
        `;
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT sp_seq_gap");

        const seq2Row = await tx.$queryRaw<Array<{ seq: bigint | number }>>`
          SELECT nextval(pg_get_serial_sequence('"ActionAuditEntry"', 'seq')) AS seq
        `;
        const seq2 = Number(seq2Row[0].seq);
        assert.ok(seq2 > seq1 + 1, "Simulated rollback should leave a positive sequence gap");

        const ts2 = new Date("2026-12-05T06:05:00.500Z");
        const changedFields2 = auditHashMod.normalizeChangedFields([
          "status",
          "assignedToLabel",
          "actionNotes",
        ]);
        const idemKey2 = `idem-patch-${RUN_TAG}`;
        const fp2 = auditHashMod.computeActionRequestFingerprint({
          method: "PATCH",
          actionId: action.id,
          expectedVersion: 1,
          body: {
            status: "IN_PROGRESS",
            assignedToLabel: "Inspection Cell",
            actionNotes: "Sample collected",
          },
        });
        const id2 = `aud_pg_2_${RUN_TAG}`;
        const hash2 = auditHashMod.computeActionAuditHash({
          id: id2,
          seq: seq2,
          actionId: action.id,
          eventType: "UPDATED",
          changedFields: changedFields2,
          actorUserId: actor.id,
          actorNameSnapshot: actor.name,
          actorRoleSnapshot: actor.role,
          beforeState: { status: "OPEN", assignedToLabel: null, actionNotes: null, version: 1 },
          afterState: {
            status: "IN_PROGRESS",
            assignedToLabel: "Inspection Cell",
            actionNotes: "Sample collected",
            version: 2,
          },
          idempotencyKey: idemKey2,
          requestFingerprint: fp2,
          createdAt: ts2,
          prevHash: hash1,
        });

        await tx.actionAuditEntry.create({
          data: {
            id: id2,
            seq: seq2,
            actionId: action.id,
            eventType: "UPDATED",
            changedFields: changedFields2,
            actorUserId: actor.id,
            actorNameSnapshot: actor.name,
            actorRoleSnapshot: actor.role,
            beforeState: { status: "OPEN", assignedToLabel: null, actionNotes: null, version: 1 },
            afterState: {
              status: "IN_PROGRESS",
              assignedToLabel: "Inspection Cell",
              actionNotes: "Sample collected",
              version: 2,
            },
            idempotencyKey: idemKey2,
            requestFingerprint: fp2,
            createdAt: ts2,
            prevHash: hash1,
            hash: hash2,
          },
        });

        const storedRows = await tx.actionAuditEntry.findMany({
          orderBy: { seq: "asc" },
        });
        const chainCheck = auditHashMod.verifyActionAuditChain(storedRows);
        assert.equal(chainCheck.valid, true);
        assert.equal(chainCheck.checkedCount, initialAuditCount + 2);
        assert.equal(chainCheck.headSeq, seq2);
        assert.equal(chainCheck.headHash, hash2);
        assert.ok(chainCheck.sequenceGapCount >= preTxGapCount + 1);

        // Enforce single-genesis partial unique index (prevHash IS NULL)
        await tx.$executeRawUnsafe("SAVEPOINT sp_dup_genesis");
        await assert.rejects(
          () =>
            tx.$executeRaw`
              INSERT INTO "ActionAuditEntry" (
                "id", "actionId", "eventType", "changedFields", "actorUserId",
                "actorNameSnapshot", "actorRoleSnapshot", "afterState", "prevHash", "hash"
              ) VALUES (
                ${`aud_dup_gen_${RUN_TAG}`}, ${action.id}, 'NOTES_UPDATED'::"ActionAuditEventType",
                ARRAY['actionNotes']::TEXT[], ${actor.id}, ${actor.name}, ${actor.role},
                '{"actionNotes":"x"}'::jsonb, NULL, ${"d".repeat(64)}
              )
            `,
          /23505|already exists|ActionAuditEntry_genesis_single_null_idx|unique/i,
        );
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT sp_dup_genesis");

        // Enforce (actorUserId, idempotencyKey) uniqueness
        await tx.$executeRawUnsafe("SAVEPOINT sp_dup_idem");
        await assert.rejects(
          () =>
            tx.$executeRaw`
              INSERT INTO "ActionAuditEntry" (
                "id", "actionId", "eventType", "changedFields", "actorUserId",
                "actorNameSnapshot", "actorRoleSnapshot", "afterState",
                "idempotencyKey", "requestFingerprint", "prevHash", "hash"
              ) VALUES (
                ${`aud_dup_idem_${RUN_TAG}`}, ${action.id}, 'NOTES_UPDATED'::"ActionAuditEventType",
                ARRAY['actionNotes']::TEXT[], ${actor.id}, ${actor.name}, ${actor.role},
                '{"actionNotes":"replay"}'::jsonb, ${idemKey2}, ${"e".repeat(64)}, ${hash2}, ${"f".repeat(64)}
              )
            `,
          /23505|already exists|ActionAuditEntry_actorUserId_idempotencyKey_key|unique/i,
        );
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT sp_dup_idem");

        // Enforce append-only trigger: UPDATE forbidden
        await tx.$executeRawUnsafe("SAVEPOINT sp_no_update");
        await assert.rejects(
          () =>
            tx.$executeRaw`
              UPDATE "ActionAuditEntry"
              SET "actorNameSnapshot" = 'Tampered Name'
              WHERE "id" = ${id1}
            `,
          /append-only.*UPDATE operations are forbidden/i,
        );
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT sp_no_update");

        // Enforce append-only trigger: DELETE forbidden
        await tx.$executeRawUnsafe("SAVEPOINT sp_no_delete");
        await assert.rejects(
          () =>
            tx.$executeRaw`
              DELETE FROM "ActionAuditEntry"
              WHERE "id" = ${id1}
            `,
          /append-only.*DELETE operations are forbidden/i,
        );
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT sp_no_delete");

        // Enforce ON DELETE RESTRICT on ActionRecommendation referenced by ActionAuditEntry
        await tx.$executeRawUnsafe("SAVEPOINT sp_restrict_action");
        await assert.rejects(
          () =>
            tx.$executeRaw`
              DELETE FROM "ActionRecommendation"
              WHERE "id" = ${action.id}
            `,
          /23503|foreign key|ActionAuditEntry_actionId_fkey/i,
        );
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT sp_restrict_action");

        throw new RollbackSentinel();
      },
      { maxWait: 10000, timeout: 30000 },
      );
      assert.fail("Expected RollbackSentinel to roll back isolated test transaction");
    } catch (err) {
      if (!(err instanceof RollbackSentinel)) {
        throw err;
      }
    }

    // Confirm rolled-back Test 17 transaction committed zero net action/audit rows
    assert.equal(await prismaMod.prisma.actionRecommendation.count(), initialActionCount);
    assert.equal(await prismaMod.prisma.actionAuditEntry.count(), initialAuditCount);

    await prismaMod.prisma.user.deleteMany({
      where: { id: actor.id },
    });
  });

  it("18. Persists create/read/update, rolls back failed audit writes, handles expectedVersion & cross-action concurrency, verifies >500 paged audit entries, and protects audit rows on user deletion", async () => {
    const sharedHash = await passwordMod.hashPassword("Phase2C2PgPass!");
    const pgAdmin = await dbMod.db.user.create({
      data: {
        name: `P2C2 Admin ${RUN_TAG}`,
        email: `p2c2.admin.${RUN_TAG}@integration.smarttiruppur.local`,
        passwordHash: sharedHash,
        role: "ADMIN",
        active: true,
      },
    });
    const pgRegulator = await dbMod.db.user.create({
      data: {
        name: `P2C2 Regulator ${RUN_TAG}`,
        email: `p2c2.reg.${RUN_TAG}@integration.smarttiruppur.local`,
        passwordHash: sharedHash,
        role: "REGULATOR",
        active: true,
      },
    });
    const pgGroundwater = await dbMod.db.user.create({
      data: {
        name: `P2C2 Groundwater ${RUN_TAG}`,
        email: `p2c2.gw.${RUN_TAG}@integration.smarttiruppur.local`,
        passwordHash: sharedHash,
        role: "GROUNDWATER_OFFICER",
        active: true,
      },
    });
    trackUserId(pgGroundwater.id);

    const adminTok = await authMod.createSessionToken({ ...pgAdmin, tokenVersion: 0 });
    const regTok = await authMod.createSessionToken({ ...pgRegulator, tokenVersion: 0 });
    const gwTok = await authMod.createSessionToken({ ...pgGroundwater, tokenVersion: 0 });

    // Unauthorized/read-only role & DELETE checks
    assert.equal(
      (
        await actionsRoute.POST(
          makeNextRequest("/api/actions", {
            method: "POST",
            token: gwTok,
            body: { title: "Denied GW Write" },
          }),
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await actionVerifyRoute.GET(
          makeNextRequest("/api/actions/ledger/verify", { token: gwTok }),
        )
      ).status,
      403,
    );
    assert.equal((await actionsRoute.DELETE()).status, 405);

    // 1. Create two persistent actions via API
    const createResA = await actionsRoute.POST(
      makeNextRequest("/api/actions", {
        method: "POST",
        token: adminTok,
        headers: { "Idempotency-Key": `pg-create-a-${RUN_TAG}` },
        body: {
          title: `PG Action A ${RUN_TAG}`,
          recommendedAction: "Inspect outfall sensor station 1",
          responsibleDepartment: "Tamil Nadu Pollution Control Board (TNPCB)",
          urgency: "Within 24 hours",
          riskScore: 0.91,
          reason: "Sustained EC deviation in downstream reach",
          assignedToUserId: pgRegulator.id,
          status: "ASSIGNED",
        },
      }),
    );
    assert.equal(createResA.status, 201);
    const actionA = await createResA.json();
    assert.equal(actionA.version, 1);

    const createResB = await actionsRoute.POST(
      makeNextRequest("/api/actions", {
        method: "POST",
        token: regTok,
        headers: { "Idempotency-Key": `pg-create-b-${RUN_TAG}` },
        body: {
          title: `PG Action B ${RUN_TAG}`,
          recommendedAction: "Verify ZLD flow meter log at Cluster B",
          responsibleDepartment: "Central Ground Water Board (CGWB)",
          urgency: "Within 48 hours",
          riskScore: 0.77,
          reason: "Piezometer drawdown anomaly",
        },
      }),
    );
    assert.equal(createResB.status, 201);
    const actionB = await createResB.json();
    assert.equal(actionB.version, 1);

    // Verify GET /api/actions returns persisted records
    const listRes = await actionsRoute.GET(
      makeNextRequest("/api/actions", { token: gwTok }),
    );
    assert.equal(listRes.status, 200);
    const listed = (await listRes.json()) as Array<{ id: string }>;
    assert.equal(listed.some((item) => item.id === actionA.id), true);
    assert.equal(listed.some((item) => item.id === actionB.id), true);

    // 2. Failed audit insertion rolls back action mutation atomically
    await assert.rejects(
      () =>
        prismaMod.prisma.$transaction(async (tx) => {
          await tx.actionRecommendation.update({
            where: { id: actionA.id },
            data: { status: "IN_PROGRESS", actionNotes: "Should roll back", version: { increment: 1 } },
          });
          await tx.actionAuditEntry.create({
            data: {
              id: `aud_fail_${RUN_TAG}`,
              actionId: actionA.id,
              eventType: "STATUS_CHANGED",
              changedFields: ["status"],
              actorUserId: pgAdmin.id,
              actorNameSnapshot: pgAdmin.name,
              actorRoleSnapshot: pgAdmin.role,
              afterState: { status: "IN_PROGRESS" },
              prevHash: null, // Violates single-genesis partial unique index!
              hash: `bad_hash_${RUN_TAG}`,
            },
          });
        }),
      /23505|already exists|unique/i,
    );
    const intactA = await prismaMod.prisma.actionRecommendation.findUniqueOrThrow({
      where: { id: actionA.id },
    });
    assert.equal(intactA.status, "ASSIGNED");
    assert.equal(intactA.version, 1);
    assert.equal(intactA.actionNotes, null);

    // 3. Two simultaneous PATCH requests with same expectedVersion (1): exactly one succeeds
    const [race1, race2] = await Promise.allSettled([
      actionServiceMod.actionService.updateAction({
        rawBody: {
          id: actionA.id,
          expectedVersion: 1,
          status: "IN_PROGRESS",
          notes: "Race winner 1",
        },
        actor: pgAdmin,
        idempotencyKey: `pg-race-1-${RUN_TAG}`,
      }),
      actionServiceMod.actionService.updateAction({
        rawBody: {
          id: actionA.id,
          expectedVersion: 1,
          status: "IN_PROGRESS",
          notes: "Race winner 2",
        },
        actor: pgRegulator,
        idempotencyKey: `pg-race-2-${RUN_TAG}`,
      }),
    ]);
    const fulfilledCount = [race1, race2].filter((r) => r.status === "fulfilled").length;
    const rejectedItems = [race1, race2].filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    assert.equal(fulfilledCount, 1);
    assert.equal(rejectedItems.length, 1);
    assert.ok(rejectedItems[0].reason instanceof actionValidationMod.ActionConflictError);

    // 4. Idempotency replay vs mismatched-payload 409 conflict
    const idemPatchKey = `pg-idem-patch-${RUN_TAG}`;
    const patchPass = await actionsRoute.PATCH(
      makeNextRequest("/api/actions", {
        method: "PATCH",
        token: regTok,
        headers: { "Idempotency-Key": idemPatchKey },
        body: {
          id: actionB.id,
          expectedVersion: 1,
          status: "IN_PROGRESS",
          notes: "Started cluster inspection",
        },
      }),
    );
    assert.equal(patchPass.status, 200);
    const updatedB = await patchPass.json();
    assert.equal(updatedB.version, 2);

    const auditCountBeforeReplay = await prismaMod.prisma.actionAuditEntry.count({
      where: { actionId: actionB.id },
    });
    const replayPatch = await actionsRoute.PATCH(
      makeNextRequest("/api/actions", {
        method: "PATCH",
        token: regTok,
        headers: { "Idempotency-Key": idemPatchKey },
        body: {
          id: actionB.id,
          expectedVersion: 1,
          status: "IN_PROGRESS",
          notes: "Started cluster inspection",
        },
      }),
    );
    assert.equal(replayPatch.status, 200);
    assert.equal(replayPatch.headers.get("X-Idempotent-Replay"), "true");
    assert.equal(
      await prismaMod.prisma.actionAuditEntry.count({ where: { actionId: actionB.id } }),
      auditCountBeforeReplay,
    );

    const mismatchPatch = await actionsRoute.PATCH(
      makeNextRequest("/api/actions", {
        method: "PATCH",
        token: regTok,
        headers: { "Idempotency-Key": idemPatchKey },
        body: {
          id: actionB.id,
          expectedVersion: 1,
          status: "RESOLVED",
          notes: "Altered payload with same key",
        },
      }),
    );
    assert.equal(mismatchPatch.status, 409);

    // 5. Concurrent updates to different actions (A at v2, B at v2) preserve continuous valid chain
    await Promise.all([
      actionServiceMod.actionService.updateAction({
        rawBody: {
          id: actionA.id,
          expectedVersion: 2,
          status: "VERIFIED",
          assignedToUserId: null,
          notes: null,
        },
        actor: pgAdmin,
        idempotencyKey: `pg-conc-a-${RUN_TAG}`,
      }),
      actionServiceMod.actionService.updateAction({
        rawBody: {
          id: actionB.id,
          expectedVersion: 2,
          status: "VERIFIED",
          notes: "Concurrent verify B",
        },
        actor: pgRegulator,
        idempotencyKey: `pg-conc-b-${RUN_TAG}`,
      }),
    ]);

    const afterConcurrentVerify = await auditVerifyMod.verifyPersistedActionAuditChain({
      batchSize: 50,
    });
    assert.equal(afterConcurrentVerify.valid, true);

    const defaultBatchMultiPageVerify = await auditVerifyMod.verifyPersistedActionAuditChain();
    assert.equal(defaultBatchMultiPageVerify.valid, true);
    assert.equal(defaultBatchMultiPageVerify.checkedCount > 500, true);
    assert.equal(defaultBatchMultiPageVerify.sequenceGapCount >= 0, true);

    // 6. User deletion attempt on an audit author must return 409 and NOT mutate audit rows
    const beforeAuditSnapshot = await prismaMod.prisma.actionAuditEntry.findMany({
      where: { actorUserId: pgRegulator.id },
      orderBy: { seq: "asc" },
      select: { id: true, seq: true, actorUserId: true, hash: true },
    });
    assert.ok(beforeAuditSnapshot.length >= 1);

    const deleteRegUserRes = await adminUserIdRoute.DELETE(
      makeNextRequest(`/api/admin/users/${pgRegulator.id}`, {
        method: "DELETE",
        token: adminTok,
      }),
      { params: Promise.resolve({ id: pgRegulator.id }) },
    );
    assert.equal(deleteRegUserRes.status, 409);

    const afterAuditSnapshot = await prismaMod.prisma.actionAuditEntry.findMany({
      where: { actorUserId: pgRegulator.id },
      orderBy: { seq: "asc" },
      select: { id: true, seq: true, actorUserId: true, hash: true },
    });
    assert.deepEqual(afterAuditSnapshot, beforeAuditSnapshot);

    // 7. Ensure >500 committed audit entries exist and verify across multiple keyset pages
    const currentAuditTotal = await prismaMod.prisma.actionAuditEntry.count();
    const targetAuditCount = 520;
    if (currentAuditTotal < targetAuditCount) {
      const needed = targetAuditCount - currentAuditTotal;
      const chunkSize = 130;
      for (let offset = 0; offset < needed; offset += chunkSize) {
        const countInChunk = Math.min(chunkSize, needed - offset);
        await prismaMod.prisma.$transaction(
          async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(${actionServiceMod.ACTION_AUDIT_CHAIN_LOCK_ID})`;
            const tip = await tx.actionAuditEntry.findFirst({
              orderBy: { seq: "desc" },
              select: { hash: true },
            });
            let prevHash = tip?.hash ?? null;

            const seqRows = await tx.$queryRaw<Array<{ seq: bigint | number }>>`
              SELECT nextval(pg_get_serial_sequence('"ActionAuditEntry"', 'seq')) AS seq
              FROM generate_series(1, ${countInChunk})
            `;

            const records = seqRows.map((row, idx) => {
              const seq = Number(row.seq);
              const id = `aud_bulk_${RUN_TAG}_${offset + idx}`;
              const createdAt = new Date();
              const afterState = { status: "VERIFIED", batchIndex: offset + idx };
              const hash = auditHashMod.computeActionAuditHash({
                id,
                seq,
                actionId: actionB.id,
                eventType: "NOTES_UPDATED",
                changedFields: ["actionNotes"],
                actorUserId: pgAdmin.id,
                actorNameSnapshot: pgAdmin.name,
                actorRoleSnapshot: pgAdmin.role,
                beforeState: { status: "VERIFIED" },
                afterState,
                createdAt,
                prevHash,
              });
              const record = {
                id,
                seq,
                actionId: actionB.id,
                eventType: "NOTES_UPDATED" as const,
                changedFields: ["actionNotes"],
                actorUserId: pgAdmin.id,
                actorNameSnapshot: pgAdmin.name,
                actorRoleSnapshot: pgAdmin.role,
                beforeState: { status: "VERIFIED" },
                afterState,
                createdAt,
                prevHash,
                hash,
              };
              prevHash = hash;
              return record;
            });

            await tx.actionAuditEntry.createMany({ data: records });
          },
          { maxWait: 10000, timeout: 30000 },
        );
      }
    }

    const totalNow = await prismaMod.prisma.actionAuditEntry.count();
    assert.ok(totalNow > 500, `Expected >500 committed audit entries, got ${totalNow}`);

    const pagedVerifyRes = await actionVerifyRoute.GET(
      makeNextRequest("/api/actions/ledger/verify?batchSize=100", { token: adminTok }),
    );
    assert.equal(pagedVerifyRes.status, 200);
    const pagedVerifyJson = await pagedVerifyRes.json();
    assert.equal(pagedVerifyJson.valid, true);
    assert.equal(pagedVerifyJson.checkedCount, totalNow);

    // Invalid batchSize rejected with 400
    assert.equal(
      (
        await actionVerifyRoute.GET(
          makeNextRequest("/api/actions/ledger/verify?batchSize=NaN", { token: adminTok }),
        )
      ).status,
      400,
    );

    // 8. Revalidate actor active status and live DB role inside mutation transactions
    const tempActor = await dbMod.db.user.create({
      data: {
        name: `P2C2 Revalidate Actor ${RUN_TAG}`,
        email: `p2c2.reval.${RUN_TAG}@integration.smarttiruppur.local`,
        passwordHash: sharedHash,
        role: "ADMIN",
        active: true,
      },
    });
    trackUserId(tempActor.id);

    // Move actionA to RESOLVED via authoritative admin, then test demoted & inactive revalidation
    const currentA = await prismaMod.prisma.actionRecommendation.findUniqueOrThrow({
      where: { id: actionA.id },
    });
    const resolvedA = await actionServiceMod.actionService.updateAction({
      rawBody: {
        id: actionA.id,
        expectedVersion: currentA.version,
        status: "RESOLVED",
        notes: "Resolved prior to actor demotion test",
      },
      actor: pgAdmin,
      idempotencyKey: `pg-resolve-a-${RUN_TAG}`,
    });

    // Demote tempActor to REGULATOR in DB, but pass stale actor.role = "ADMIN"
    await prismaMod.prisma.user.update({
      where: { id: tempActor.id },
      data: { role: "REGULATOR" },
    });
    await assert.rejects(
      () =>
        actionServiceMod.actionService.updateAction({
          rawBody: {
            id: actionA.id,
            expectedVersion: resolvedA.action.version,
            status: "OPEN",
            notes: "Attempt reopen using stale ADMIN role",
          },
          actor: { ...tempActor, role: "ADMIN" },
          idempotencyKey: `pg-stale-role-reopen-${RUN_TAG}`,
        }),
      (err: unknown) =>
        err instanceof actionValidationMod.ActionForbiddenError &&
        /terminal for regulators/i.test(err.message),
    );

    // Demote tempActor to GROUNDWATER_OFFICER in DB while passing stale role = "ADMIN"
    await prismaMod.prisma.user.update({
      where: { id: tempActor.id },
      data: { role: "GROUNDWATER_OFFICER" },
    });
    await assert.rejects(
      () =>
        actionServiceMod.actionService.createAction({
          rawBody: {
            title: "Stale Role Should Fail",
            recommendedAction: "Must be rejected inside tx",
            responsibleDepartment: "Municipal Engineering",
            urgency: "Immediate",
            riskScore: 0.5,
            reason: "Testing live DB role check",
          },
          actor: { ...tempActor, role: "ADMIN" },
          idempotencyKey: `pg-stale-role-create-${RUN_TAG}`,
        }),
      (err: unknown) => err instanceof actionValidationMod.ActionForbiddenError,
    );

    // Deactivate tempActor while passing stale active/ADMIN snapshot
    await prismaMod.prisma.user.update({
      where: { id: tempActor.id },
      data: { role: "ADMIN", active: false },
    });
    await assert.rejects(
      () =>
        actionServiceMod.actionService.updateAction({
          rawBody: {
            id: actionB.id,
            expectedVersion: 3,
            status: "RESOLVED",
            notes: "Inactive actor attempt",
          },
          actor: { ...tempActor, role: "ADMIN" },
          idempotencyKey: `pg-inactive-actor-${RUN_TAG}`,
        }),
      (err: unknown) => err instanceof actionValidationMod.ActionForbiddenError,
    );

    // Confirm audit ledger remains completely valid after all rejections
    const postRevalVerify = await auditVerifyMod.verifyPersistedActionAuditChain({ batchSize: 100 });
    assert.equal(postRevalVerify.valid, true);

    // Clean up temporary PostgreSQL accounts created in this test
    await prismaMod.prisma.user.updateMany({
      where: { id: { in: [pgAdmin.id, pgRegulator.id] } },
      data: { active: false, tokenVersion: { increment: 1 } },
    });
    await prismaMod.prisma.user.deleteMany({
      where: { id: { in: [pgGroundwater.id, tempActor.id] } },
    });
  });

  it("public POST /api/auth/register persists CITIZEN account in PostgreSQL, issues verified cookie, rejects duplicates & escalation", async () => {
    await securityMod.clearAllRateLimitersForTest();
    const uniqueEmail = `Pg.Citizen.${RUN_TAG}@Example.Local`;
    const normalizedEmail = uniqueEmail.toLowerCase();

    const escRes = await registerRoute.POST(
      makeNextRequest("/api/auth/register", {
        method: "POST",
        body: {
          name: "Escalation Attempt",
          email: normalizedEmail,
          password: "PgCitizenPass!2026",
          role: "ADMIN",
        },
      }),
    );
    assert.equal(escRes.status, 400);

    const regRes = await registerRoute.POST(
      makeNextRequest("/api/auth/register", {
        method: "POST",
        body: {
          name: "PG Citizen",
          email: `  ${uniqueEmail}  `,
          password: "PgCitizenPass!2026",
          confirmPassword: "PgCitizenPass!2026",
        },
      }),
    );
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as {
      success: boolean;
      user: { id: string; email: string; role: string };
    };
    assert.equal(regBody.success, true);
    assert.equal(regBody.user.email, normalizedEmail);
    assert.equal(regBody.user.role, "CITIZEN");
    trackUserId(regBody.user.id);

    const setCookie = regRes.headers.get("set-cookie") || "";
    const tokenMatch = setCookie.match(new RegExp(`${authMod.SESSION_COOKIE_NAME}=([^;]+)`));
    assert.ok(tokenMatch?.[1]);

    const meRes = await meRoute.GET(
      makeNextRequest("/api/auth/me", { token: tokenMatch[1] }),
    );
    assert.equal(meRes.status, 200);
    const meJson = (await meRes.json()) as { user: { id: string; role: string } };
    assert.equal(meJson.user.id, regBody.user.id);
    assert.equal(meJson.user.role, "CITIZEN");

    const dupRes = await registerRoute.POST(
      makeNextRequest("/api/auth/register", {
        method: "POST",
        body: {
          name: "Duplicate PG Citizen",
          email: normalizedEmail.toUpperCase(),
          password: "PgCitizenPass!2026",
        },
      }),
    );
    assert.equal(dupRes.status, 409);

    await prismaMod.prisma.user.deleteMany({ where: { id: regBody.user.id } });
  });

  it("POST /api/auth/register does not persist an orphaned PostgreSQL user when JWT_SECRET is missing", async () => {
    await securityMod.clearAllRateLimitersForTest();
    const orphanEmail = `pg.missing.jwt.${RUN_TAG}@example.local`;
    const prevJwt = mutableEnv.JWT_SECRET;

    try {
      delete mutableEnv.JWT_SECRET;
      const failRes = await registerRoute.POST(
        makeNextRequest("/api/auth/register", {
          method: "POST",
          body: {
            name: "Orphan Guard PG",
            email: orphanEmail,
            password: "PgCitizenPass!2026",
            confirmPassword: "PgCitizenPass!2026",
          },
        }),
      );
      assert.equal(failRes.status, 500);
      const failJson = (await failRes.json()) as { error: string };
      assert.equal(failJson.error, "Authentication service is misconfigured.");
      assert.equal(JSON.stringify(failJson).includes("JWT_SECRET"), false);

      const orphanRow = await prismaMod.prisma.user.findUnique({
        where: { email: orphanEmail },
      });
      assert.equal(orphanRow, null);

      mutableEnv.JWT_SECRET = prevJwt ?? TEST_JWT_SECRET;
      const retryRes = await registerRoute.POST(
        makeNextRequest("/api/auth/register", {
          method: "POST",
          body: {
            name: "Orphan Guard PG",
            email: orphanEmail,
            password: "PgCitizenPass!2026",
            confirmPassword: "PgCitizenPass!2026",
          },
        }),
      );
      assert.equal(retryRes.status, 201);
      const retryBody = (await retryRes.json()) as { user: { id: string } };
      trackUserId(retryBody.user.id);

      await prismaMod.prisma.user.deleteMany({ where: { id: retryBody.user.id } });
    } finally {
      if (prevJwt === undefined) delete mutableEnv.JWT_SECRET;
      else mutableEnv.JWT_SECRET = prevJwt;
    }
  });
});
