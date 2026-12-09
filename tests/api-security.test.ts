import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { NextRequest } from "next/server";
import type { Role } from "../lib/db";

type AuthModule = typeof import("../lib/auth");
type DbModule = typeof import("../lib/db");
type PasswordModule = typeof import("../lib/password");
type SecurityModule = typeof import("../lib/api-security");
type BootstrapModule = typeof import("../lib/admin-bootstrap");

type ActionsRoute = typeof import("../app/api/actions/route");
type AdminUsersRoute = typeof import("../app/api/admin/users/route");
type AdminUserIdRoute = typeof import("../app/api/admin/users/[id]/route");
type AttributionRoute = typeof import("../app/api/attribution/route");
type LoginRoute = typeof import("../app/api/auth/login/route");
type LogoutRoute = typeof import("../app/api/auth/logout/route");
type MeRoute = typeof import("../app/api/auth/me/route");
type RegisterRoute = typeof import("../app/api/auth/register/route");
type CitizenReportsRoute = typeof import("../app/api/citizen-reports/route");
type CitizenReportIdRoute = typeof import("../app/api/citizen-reports/[id]/route");
type PredictionsRoute = typeof import("../app/api/predictions/route");
type SteriRoute = typeof import("../app/api/steri/route");

let createSessionToken: AuthModule["createSessionToken"];
let SESSION_COOKIE_NAME: AuthModule["SESSION_COOKIE_NAME"];
let db: DbModule["db"];
let hashPassword: PasswordModule["hashPassword"];
let comparePassword: PasswordModule["comparePassword"];
let security: SecurityModule;
let bootstrapMod: BootstrapModule;

let actionsRoute: ActionsRoute;
let adminUsersRoute: AdminUsersRoute;
let adminUserIdRoute: AdminUserIdRoute;
let attributionRoute: AttributionRoute;
let loginRoute: LoginRoute;
let logoutRoute: LogoutRoute;
let meRoute: MeRoute;
let registerRoute: RegisterRoute;
let citizenReportsRoute: CitizenReportsRoute;
let citizenReportIdRoute: CitizenReportIdRoute;
let predictionsRoute: PredictionsRoute;
let steriRoute: SteriRoute;

const TEST_JWT_SECRET = "test-jwt-secret-phase-0b3-at-least-32-chars!!";
const prevJwtSecret = process.env.JWT_SECRET;
const prevDbUrl = process.env.DATABASE_URL;

interface SeededUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  industryUnitId: string | null;
  organization: string | null;
  token: string;
}

const seededUsers: Record<string, SeededUser> = {};

function makeNextRequest(
  urlPath: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    rawBody?: string;
    headers?: Record<string, string>;
  } = {},
): NextRequest {
  const headers = new Headers(options.headers || {});
  if (options.token) {
    headers.set("cookie", `${SESSION_COOKIE_NAME}=${options.token}`);
  }
  let body: string | undefined = options.rawBody;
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

describe("Phase 0B.3 API Authentication, Authorization & Input Security", () => {
  before(async () => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.DATABASE_URL = "";

    const projectRoot = path.resolve(__dirname, "..");
    const moduleInternals = Module as unknown as {
      _resolveFilename: (
        request: string,
        parent: unknown,
        isMain: boolean,
        options: unknown,
      ) => string;
    };
    const originalResolve = moduleInternals._resolveFilename;
    moduleInternals._resolveFilename = function (request, parent, isMain, options) {
      if (request.startsWith("@/")) {
        const mapped = path.join(projectRoot, request.slice(2));
        return originalResolve.call(this, mapped, parent, isMain, options);
      }
      return originalResolve.call(this, request, parent, isMain, options);
    };

    ({ createSessionToken, SESSION_COOKIE_NAME } = await import("../lib/auth"));
    ({ db } = await import("../lib/db"));
    ({ hashPassword, comparePassword } = await import("../lib/password"));
    security = await import("../lib/api-security");
    bootstrapMod = await import("../lib/admin-bootstrap");

    actionsRoute = await import("../app/api/actions/route");
    adminUsersRoute = await import("../app/api/admin/users/route");
    adminUserIdRoute = await import("../app/api/admin/users/[id]/route");
    attributionRoute = await import("../app/api/attribution/route");
    loginRoute = await import("../app/api/auth/login/route");
    logoutRoute = await import("../app/api/auth/logout/route");
    meRoute = await import("../app/api/auth/me/route");
    registerRoute = await import("../app/api/auth/register/route");
    citizenReportsRoute = await import("../app/api/citizen-reports/route");
    citizenReportIdRoute = await import("../app/api/citizen-reports/[id]/route");
    predictionsRoute = await import("../app/api/predictions/route");
    steriRoute = await import("../app/api/steri/route");

    const passwordHash = await hashPassword("StrongPass2026!");
    const specs: Array<{
      key: string;
      name: string;
      email: string;
      role: Role;
      industryUnitId: string | null;
      organization: string | null;
    }> = [
      {
        key: "admin",
        name: "Test Admin",
        email: "test.admin@smarttiruppur.local",
        role: "ADMIN",
        industryUnitId: null,
        organization: "Core Admin",
      },
      {
        key: "regulator",
        name: "Test Regulator",
        email: "test.regulator@smarttiruppur.local",
        role: "REGULATOR",
        industryUnitId: null,
        organization: "TNPCB",
      },
      {
        key: "groundwater",
        name: "Test Groundwater",
        email: "test.gw@smarttiruppur.local",
        role: "GROUNDWATER_OFFICER",
        industryUnitId: null,
        organization: "CGWB",
      },
      {
        key: "industry",
        name: "Test Industry",
        email: "test.industry@smarttiruppur.local",
        role: "INDUSTRY",
        industryUnitId: "unit_001",
        organization: "Dyeing Unit 001",
      },
      {
        key: "citizenA",
        name: "Citizen A",
        email: "test.cit_a@smarttiruppur.local",
        role: "CITIZEN",
        industryUnitId: null,
        organization: "Civic Forum",
      },
      {
        key: "citizenB",
        name: "Citizen B",
        email: "test.cit_b@smarttiruppur.local",
        role: "CITIZEN",
        industryUnitId: null,
        organization: "Civic Forum",
      },
    ];

    for (const s of specs) {
      const created = await db.user.create({
        data: {
          name: s.name,
          email: s.email,
          passwordHash,
          role: s.role,
          industryUnitId: s.industryUnitId,
          organization: s.organization,
          active: true,
        },
      });
      const token = await createSessionToken({
        id: created.id,
        name: created.name,
        email: created.email,
        role: created.role,
        industryUnitId: created.industryUnitId,
        organization: created.organization,
      });
      seededUsers[s.key] = {
        id: created.id,
        name: created.name,
        email: created.email,
        role: created.role,
        industryUnitId: created.industryUnitId,
        organization: created.organization,
        token,
      };
    }
  });

  beforeEach(async () => {
    await security.clearAllRateLimitersForTest();
  });

  after(() => {
    if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwtSecret;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
  });

  it("1. Rejects unauthenticated access across all protected routes with 401", async () => {
    const checks: Array<[string, Promise<Response>]> = [
      ["GET /api/auth/me", meRoute.GET(makeNextRequest("/api/auth/me"))],
      ["GET /api/admin/users", adminUsersRoute.GET(makeNextRequest("/api/admin/users"))],
      [
        "POST /api/admin/users",
        adminUsersRoute.POST(makeNextRequest("/api/admin/users", { method: "POST", body: {} })),
      ],
      [
        "PATCH /api/admin/users/[id]",
        adminUserIdRoute.PATCH(
          makeNextRequest("/api/admin/users/usr_1", { method: "PATCH", body: { active: false } }),
          { params: Promise.resolve({ id: "usr_1" }) },
        ),
      ],
      [
        "DELETE /api/admin/users/[id]",
        adminUserIdRoute.DELETE(makeNextRequest("/api/admin/users/usr_1", { method: "DELETE" }), {
          params: Promise.resolve({ id: "usr_1" }),
        }),
      ],
      ["GET /api/actions", actionsRoute.GET(makeNextRequest("/api/actions"))],
      [
        "PATCH /api/actions",
        actionsRoute.PATCH(
          makeNextRequest("/api/actions", {
            method: "PATCH",
            body: { id: "rec_act_001", status: "RESOLVED" },
          }),
        ),
      ],
      ["GET /api/steri", steriRoute.GET(makeNextRequest("/api/steri"))],
      ["POST /api/steri", steriRoute.POST(makeNextRequest("/api/steri", { method: "POST", body: {} }))],
      [
        "GET /api/attribution",
        attributionRoute.GET(makeNextRequest("/api/attribution?stationId=S_A")),
      ],
      ["GET /api/predictions", predictionsRoute.GET(makeNextRequest("/api/predictions"))],
      [
        "GET /api/citizen-reports",
        citizenReportsRoute.GET(makeNextRequest("/api/citizen-reports")),
      ],
      [
        "POST /api/citizen-reports",
        citizenReportsRoute.POST(
          makeNextRequest("/api/citizen-reports", { method: "POST", body: {} }),
        ),
      ],
      [
        "PATCH /api/citizen-reports/[id]",
        citizenReportIdRoute.PATCH(
          makeNextRequest("/api/citizen-reports/rep_1", {
            method: "PATCH",
            body: { status: "RESOLVED" },
          }),
          { params: Promise.resolve({ id: "rep_1" }) },
        ),
      ],
    ];

    for (const [label, promise] of checks) {
      const res = await promise;
      assert.equal(res.status, 401, `${label} should return 401 when unauthenticated`);
    }
  });

  it("2. Rejects non-admin roles on admin-only endpoints and restricts operational/regulatory endpoints with 403", async () => {
    for (const nonAdminKey of ["regulator", "groundwater", "industry", "citizenA"]) {
      const token = seededUsers[nonAdminKey].token;
      const getUsersRes = await adminUsersRoute.GET(
        makeNextRequest("/api/admin/users", { token }),
      );
      assert.equal(getUsersRes.status, 403, `${nonAdminKey} GET /api/admin/users`);

      const postUserRes = await adminUsersRoute.POST(
        makeNextRequest("/api/admin/users", {
          method: "POST",
          token,
          body: {
            name: "Escalated",
            email: "esc@example.local",
            password: "Password123!",
            role: "ADMIN",
          },
        }),
      );
      assert.equal(postUserRes.status, 403, `${nonAdminKey} POST /api/admin/users`);

      const patchUserRes = await adminUserIdRoute.PATCH(
        makeNextRequest(`/api/admin/users/${seededUsers.citizenB.id}`, {
          method: "PATCH",
          token,
          body: { role: "ADMIN" },
        }),
        { params: Promise.resolve({ id: seededUsers.citizenB.id }) },
      );
      assert.equal(patchUserRes.status, 403, `${nonAdminKey} PATCH /api/admin/users/[id]`);

      const delUserRes = await adminUserIdRoute.DELETE(
        makeNextRequest(`/api/admin/users/${seededUsers.citizenB.id}`, {
          method: "DELETE",
          token,
        }),
        { params: Promise.resolve({ id: seededUsers.citizenB.id }) },
      );
      assert.equal(delUserRes.status, 403, `${nonAdminKey} DELETE /api/admin/users/[id]`);
    }

    // Citizen & Industry denied internal action/attribution/prediction intelligence APIs
    for (const restrictedKey of ["citizenA", "industry"]) {
      const token = seededUsers[restrictedKey].token;
      assert.equal(
        (await actionsRoute.GET(makeNextRequest("/api/actions", { token }))).status,
        403,
      );
      assert.equal(
        (
          await attributionRoute.GET(
            makeNextRequest("/api/attribution?stationId=S_A", { token }),
          )
        ).status,
        403,
      );
      assert.equal(
        (await predictionsRoute.GET(makeNextRequest("/api/predictions", { token }))).status,
        403,
      );
    }

    // Only ADMIN & REGULATOR can mutate actions or citizen report dispositions
    assert.equal(
      (
        await actionsRoute.PATCH(
          makeNextRequest("/api/actions", {
            method: "PATCH",
            token: seededUsers.groundwater.token,
            body: { id: "rec_act_001", status: "RESOLVED" },
          }),
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await citizenReportIdRoute.PATCH(
          makeNextRequest("/api/citizen-reports/rep_1", {
            method: "PATCH",
            token: seededUsers.citizenA.token,
            body: { status: "RESOLVED" },
          }),
          { params: Promise.resolve({ id: "rep_1" }) },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await citizenReportsRoute.GET(
          makeNextRequest("/api/citizen-reports", { token: seededUsers.industry.token }),
        )
      ).status,
      403,
    );
  });

  it("3. Grants authorized Admin and Regulator access while stripping passwordHash", async () => {
    const adminToken = seededUsers.admin.token;

    const listRes = await adminUsersRoute.GET(
      makeNextRequest("/api/admin/users", { token: adminToken }),
    );
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.ok(Array.isArray(listJson.users) && listJson.users.length >= 6);
    for (const u of listJson.users) {
      assert.equal("passwordHash" in u, false, "passwordHash must never be returned");
    }

    const createRes = await adminUsersRoute.POST(
      makeNextRequest("/api/admin/users", {
        method: "POST",
        token: adminToken,
        body: {
          name: "Created Officer",
          email: "created.officer@smarttiruppur.local",
          password: "ValidPassword2026!",
          role: "REGULATOR",
          organization: "TNPCB Test",
        },
      }),
    );
    assert.equal(createRes.status, 201);
    const createdJson = await createRes.json();
    assert.equal("passwordHash" in createdJson.user, false);
    assert.equal(createdJson.user.role, "REGULATOR");

    const tempUserId = createdJson.user.id as string;

    const patchRes = await adminUserIdRoute.PATCH(
      makeNextRequest(`/api/admin/users/${tempUserId}`, {
        method: "PATCH",
        token: adminToken,
        body: { name: "Updated Officer" },
      }),
      { params: Promise.resolve({ id: tempUserId }) },
    );
    assert.equal(patchRes.status, 200);
    const patchJson = await patchRes.json();
    assert.equal("passwordHash" in patchJson.user, false);
    assert.equal(patchJson.user.name, "Updated Officer");

    const delRes = await adminUserIdRoute.DELETE(
      makeNextRequest(`/api/admin/users/${tempUserId}`, {
        method: "DELETE",
        token: adminToken,
      }),
      { params: Promise.resolve({ id: tempUserId }) },
    );
    assert.equal(delRes.status, 200);

    // Authorized operational routes succeed for regulator
    const regToken = seededUsers.regulator.token;
    assert.equal(
      (await actionsRoute.GET(makeNextRequest("/api/actions", { token: regToken }))).status,
      200,
    );
    assert.equal(
      (
        await predictionsRoute.GET(
          makeNextRequest("/api/predictions?targetType=water_quality&horizon=%2B3h", {
            token: regToken,
          }),
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await steriRoute.POST(
          makeNextRequest("/api/steri", {
            method: "POST",
            token: regToken,
            body: { scenario: { floodPreset: "BASELINE" } },
          }),
        )
      ).status,
      200,
    );
  });

  it("4. Enforces Citizen Report ownership, prevents mass assignment, and omits reporterEmail for Citizen lists", async () => {
    // Citizen A attempts to spoof reporterId, reporterEmail, and status in POST body
    const postA = await citizenReportsRoute.POST(
      makeNextRequest("/api/citizen-reports", {
        method: "POST",
        token: seededUsers.citizenA.token,
        body: {
          title: "Effluent leak near canal A",
          description: "Visible purple dye discharge along canal culvert.",
          locationDescription: "Mangalam Road Bridge",
          latitude: 11.1,
          longitude: 77.33,
          reporterId: seededUsers.citizenB.id,
          reporterEmail: "spoofed@evil.test",
          status: "RESOLVED",
        },
      }),
    );
    assert.equal(postA.status, 201);
    const jsonA = await postA.json();
    assert.equal(jsonA.report.reporterId, seededUsers.citizenA.id);
    assert.equal(jsonA.report.reporterEmail, seededUsers.citizenA.email);
    assert.equal(jsonA.report.status, "SUBMITTED");

    const postB = await citizenReportsRoute.POST(
      makeNextRequest("/api/citizen-reports", {
        method: "POST",
        token: seededUsers.citizenB.token,
        body: {
          title: "Smoke plume near boiler B",
          description: "Heavy black smoke from chimney stack.",
          locationDescription: "Avinashi Road Sector",
        },
      }),
    );
    assert.equal(postB.status, 201);

    // Citizen A sees only Citizen A's report and no reporterEmail field
    const listA = await citizenReportsRoute.GET(
      makeNextRequest("/api/citizen-reports", { token: seededUsers.citizenA.token }),
    );
    assert.equal(listA.status, 200);
    const listAJson = await listA.json();
    assert.ok(listAJson.reports.length >= 1);
    for (const r of listAJson.reports) {
      assert.equal(r.reporterId, seededUsers.citizenA.id);
      assert.equal("reporterEmail" in r, false);
    }

    // Regulator can inspect all reports and update status
    const listReg = await citizenReportsRoute.GET(
      makeNextRequest("/api/citizen-reports", { token: seededUsers.regulator.token }),
    );
    assert.equal(listReg.status, 200);
    const regJson = await listReg.json();
    const hasA = regJson.reports.some((r: { reporterId: string }) => r.reporterId === seededUsers.citizenA.id);
    const hasB = regJson.reports.some((r: { reporterId: string }) => r.reporterId === seededUsers.citizenB.id);
    assert.equal(hasA && hasB, true);

    const patchReport = await citizenReportIdRoute.PATCH(
      makeNextRequest(`/api/citizen-reports/${jsonA.report.id}`, {
        method: "PATCH",
        token: seededUsers.regulator.token,
        body: { status: "UNDER_REVIEW", notes: "Field inspection dispatched" },
      }),
      { params: Promise.resolve({ id: jsonA.report.id }) },
    );
    assert.equal(patchReport.status, 200);
    assert.equal((await patchReport.json()).report.status, "UNDER_REVIEW");
  });

  it("5. Rejects expired, tampered, malformed, deactivated, deleted, and demoted JWTs", async () => {
    const expiredToken = await createSessionToken(
      {
        id: seededUsers.admin.id,
        name: seededUsers.admin.name,
        email: seededUsers.admin.email,
        role: "ADMIN",
        industryUnitId: null,
        organization: "Core Admin",
      },
      -30,
    );
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: expiredToken }))).status,
      401,
    );

    const parts = seededUsers.admin.token.split(".");
    const tamperedSig = `${parts[0]}.${parts[1]}.tamperedSignature12345`;
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: tamperedSig }))).status,
      401,
    );
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: "not-a-jwt" }))).status,
      401,
    );

    // Create a fresh user, verify session works, then deactivate -> must fail 401 immediately
    const passwordHash = await hashPassword("TempPass2026!");
    const victim = await db.user.create({
      data: {
        name: "Victim User",
        email: "victim@smarttiruppur.local",
        passwordHash,
        role: "ADMIN",
        active: true,
      },
    });
    const victimToken = await createSessionToken({
      id: victim.id,
      name: victim.name,
      email: victim.email,
      role: "ADMIN",
      industryUnitId: null,
      organization: null,
    });

    assert.equal(
      (await adminUsersRoute.GET(makeNextRequest("/api/admin/users", { token: victimToken }))).status,
      200,
    );

    // Demote ADMIN -> CITIZEN in DB: existing ADMIN token immediately loses ADMIN privileges
    await db.user.update({ where: { id: victim.id }, data: { role: "CITIZEN" } });
    assert.equal(
      (await adminUsersRoute.GET(makeNextRequest("/api/admin/users", { token: victimToken }))).status,
      403,
    );
    const meDemoted = await meRoute.GET(makeNextRequest("/api/auth/me", { token: victimToken }));
    assert.equal(meDemoted.status, 200);
    assert.equal((await meDemoted.json()).user.role, "CITIZEN");

    // Deactivate user in DB: existing valid JWT is immediately rejected (401)
    await db.user.update({ where: { id: victim.id }, data: { active: false } });
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: victimToken }))).status,
      401,
    );

    // Delete user in DB: existing JWT is immediately rejected (401)
    await db.user.delete({ where: { id: victim.id } });
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: victimToken }))).status,
      401,
    );
  });

  it("6. Rejects role escalation, self-lockout, malformed JSON, invalid IDs, and DoS inputs safely", async () => {
    const adminToken = seededUsers.admin.token;
    const regToken = seededUsers.regulator.token;
    const citToken = seededUsers.citizenA.token;

    // Admin self-demotion, self-deactivation, and invalid role must return 400
    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${seededUsers.admin.id}`, {
            method: "PATCH",
            token: adminToken,
            body: { role: "CITIZEN" },
          }),
          { params: Promise.resolve({ id: seededUsers.admin.id }) },
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${seededUsers.admin.id}`, {
            method: "PATCH",
            token: adminToken,
            body: { active: false },
          }),
          { params: Promise.resolve({ id: seededUsers.admin.id }) },
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${seededUsers.citizenB.id}`, {
            method: "PATCH",
            token: adminToken,
            body: { role: "SUPERUSER" },
          }),
          { params: Promise.resolve({ id: seededUsers.citizenB.id }) },
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${seededUsers.citizenB.id}`, {
            method: "PATCH",
            token: adminToken,
            body: { password: "short" },
          }),
          { params: Promise.resolve({ id: seededUsers.citizenB.id }) },
        )
      ).status,
      400,
    );

    // Nonexistent resource IDs return 404 (never 200)
    assert.equal(
      (
        await adminUserIdRoute.DELETE(
          makeNextRequest("/api/admin/users/nonexistent_user_999", {
            method: "DELETE",
            token: adminToken,
          }),
          { params: Promise.resolve({ id: "nonexistent_user_999" }) },
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await citizenReportIdRoute.PATCH(
          makeNextRequest("/api/citizen-reports/nonexistent_rep_999", {
            method: "PATCH",
            token: regToken,
            body: { status: "RESOLVED" },
          }),
          { params: Promise.resolve({ id: "nonexistent_rep_999" }) },
        )
      ).status,
      404,
    );

    // Malformed JSON & non-JSON Content-Type & oversized bodies
    assert.equal(
      (
        await citizenReportsRoute.POST(
          makeNextRequest("/api/citizen-reports", {
            method: "POST",
            token: citToken,
            rawBody: "{bad json",
            headers: { "content-type": "application/json" },
          }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await citizenReportsRoute.POST(
          makeNextRequest("/api/citizen-reports", {
            method: "POST",
            token: citToken,
            rawBody: "title=x",
            headers: { "content-type": "application/x-www-form-urlencoded" },
          }),
        )
      ).status,
      415,
    );
    assert.equal(
      (
        await citizenReportsRoute.POST(
          makeNextRequest("/api/citizen-reports", {
            method: "POST",
            token: citToken,
            rawBody: JSON.stringify({
              title: "Valid title",
              description: "A".repeat(40000),
              locationDescription: "Valid loc",
            }),
            headers: { "content-type": "application/json" },
          }),
        )
      ).status,
      413,
    );

    // Out-of-range coordinates rejected
    assert.equal(
      (
        await citizenReportsRoute.POST(
          makeNextRequest("/api/citizen-reports", {
            method: "POST",
            token: citToken,
            body: {
              title: "Bad coords test",
              description: "Testing coordinate range check.",
              locationDescription: "Noyyal River",
              latitude: 120,
              longitude: 77.3,
            },
          }),
        )
      ).status,
      400,
    );

    // Prediction horizon DoS & invalid enum rejected
    assert.equal(
      (
        await predictionsRoute.GET(
          makeNextRequest("/api/predictions?horizon=%2B99999h", { token: regToken }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await predictionsRoute.GET(
          makeNextRequest("/api/predictions?targetType=hacked", { token: regToken }),
        )
      ).status,
      400,
    );

    // Invalid ActionStatus & Attribution station validation & STERI bounds
    assert.equal(
      (
        await actionsRoute.PATCH(
          makeNextRequest("/api/actions", {
            method: "PATCH",
            token: regToken,
            body: { id: "rec_act_001", status: "HACKED_STATUS" },
          }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await attributionRoute.GET(
          makeNextRequest("/api/attribution?stationId=../etc/passwd", { token: regToken }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await attributionRoute.GET(
          makeNextRequest("/api/attribution?stationId=UNKNOWN_STATION", { token: regToken }),
        )
      ).status,
      404,
    );
    for (const invalidTimestamp of [
      "2026-02-31T12:00:00Z",
      "2026-13-01T00:00:00Z",
      "2026-01-01T24:00:00Z",
      "2026-01-01T12:00:00+14:01",
    ]) {
      assert.equal(
        (
          await attributionRoute.GET(
            makeNextRequest(
              `/api/attribution?stationId=S_A&observedAt=${encodeURIComponent(invalidTimestamp)}`,
              { token: regToken },
            ),
          )
        ).status,
        400,
        `attribution must reject ${invalidTimestamp}`,
      );
      assert.equal(
        (
          await predictionsRoute.GET(
            makeNextRequest(
              `/api/predictions?observedAt=${encodeURIComponent(invalidTimestamp)}`,
              { token: regToken },
            ),
          )
        ).status,
        400,
        `predictions must reject ${invalidTimestamp}`,
      );
    }
    assert.equal(
      (
        await steriRoute.POST(
          makeNextRequest("/api/steri", {
            method: "POST",
            token: regToken,
            body: { weights: { pollution: 5 } },
          }),
        )
      ).status,
      400,
    );
  });

  it("7. Enforces login rate limiting, cross-origin CSRF protection, and secure cookie attributes", async () => {
    const email = seededUsers.citizenA.email;

    // 5 failed login attempts trigger 429 lockout on the 6th attempt
    for (let i = 0; i < 5; i++) {
      const failRes = await loginRoute.POST(
        makeNextRequest("/api/auth/login", {
          method: "POST",
          headers: { "x-forwarded-for": "203.0.113.10" },
          body: { email, password: "WrongPassword!" },
        }),
      );
      assert.equal(failRes.status, 401);
    }

    const lockedRes = await loginRoute.POST(
      makeNextRequest("/api/auth/login", {
        method: "POST",
        headers: { "x-forwarded-for": "203.0.113.10" },
        body: { email, password: "StrongPass2026!" },
      }),
    );
    assert.equal(lockedRes.status, 429);
    assert.ok(lockedRes.headers.get("retry-after"));

    // Login from another IP succeeds and sets HttpOnly SameSite=Lax cookie
    const okLogin = await loginRoute.POST(
      makeNextRequest("/api/auth/login", {
        method: "POST",
        headers: { "x-forwarded-for": "203.0.113.11" },
        body: { email, password: "StrongPass2026!" },
      }),
    );
    assert.equal(okLogin.status, 200);
    const setCookie = okLogin.headers.get("set-cookie") || "";
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, new RegExp(`${SESSION_COOKIE_NAME}=`));

    // Cross-origin CSRF attempt rejected with 403
    const csrfRes = await citizenReportsRoute.POST(
      makeNextRequest("/api/citizen-reports", {
        method: "POST",
        token: seededUsers.citizenA.token,
        headers: {
          host: "localhost:3000",
          origin: "https://attacker.example",
        },
        body: {
          title: "CSRF report attempt",
          description: "Should be blocked by origin check.",
          locationDescription: "River bank",
        },
      }),
    );
    assert.equal(csrfRes.status, 403);

    // Logout clears session cookie
    const logoutRes = await logoutRoute.POST(
      makeNextRequest("/api/auth/logout", { method: "POST" }),
    );
    assert.equal(logoutRes.status, 200);
    const clearCookie = logoutRes.headers.get("set-cookie") || "";
    assert.match(clearCookie, /Max-Age=0/i);
  });

  it("8. Enforces consistent INDUSTRY role and industryUnitId validation across POST and PATCH", async () => {
    const adminToken = seededUsers.admin.token;

    // POST rejects INDUSTRY without unit or with invalid unit format
    for (const badPayload of [
      { name: "No Unit", email: "nounit@smarttiruppur.local", password: "ValidPassword2026!", role: "INDUSTRY" },
      { name: "Empty Unit", email: "emptyunit@smarttiruppur.local", password: "ValidPassword2026!", role: "INDUSTRY", industryUnitId: "   " },
      { name: "Bad Unit Traversal", email: "badunit@smarttiruppur.local", password: "ValidPassword2026!", role: "INDUSTRY", industryUnitId: "../unit_001" },
      { name: "Citizen With Unit", email: "citunit@smarttiruppur.local", password: "ValidPassword2026!", role: "CITIZEN", industryUnitId: "unit_001" },
    ]) {
      const res = await adminUsersRoute.POST(
        makeNextRequest("/api/admin/users", {
          method: "POST",
          token: adminToken,
          body: badPayload,
        }),
      );
      assert.equal(res.status, 400);
    }

    // POST creates INDUSTRY with valid unitId and strips passwordHash & tokenVersion
    const createRes = await adminUsersRoute.POST(
      makeNextRequest("/api/admin/users", {
        method: "POST",
        token: adminToken,
        body: {
          name: "Valid Industry Operator",
          email: "valid.ind@smarttiruppur.local",
          password: "ValidPassword2026!",
          role: "INDUSTRY",
          industryUnitId: "unit_004",
          organization: "Kasipalayam Unit 004",
        },
      }),
    );
    assert.equal(createRes.status, 201);
    const createdJson = await createRes.json();
    const createdUserId = createdJson.user.id;
    assert.equal(createdJson.user.industryUnitId, "unit_004");
    assert.equal("passwordHash" in createdJson.user, false);
    assert.equal("tokenVersion" in createdJson.user, false);

    // PATCH rejects clearing unit on INDUSTRY user or invalid format
    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${createdUserId}`, {
            method: "PATCH",
            token: adminToken,
            body: { industryUnitId: null },
          }),
          { params: Promise.resolve({ id: createdUserId }) },
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${createdUserId}`, {
            method: "PATCH",
            token: adminToken,
            body: { industryUnitId: "unit/invalid" },
          }),
          { params: Promise.resolve({ id: createdUserId }) },
        )
      ).status,
      400,
    );

    // PATCH rejects promoting CITIZEN -> INDUSTRY without unitId, then allows with valid unitId
    const promoteTargetRes = await adminUsersRoute.POST(
      makeNextRequest("/api/admin/users", {
        method: "POST",
        token: adminToken,
        body: {
          name: "Promote Target",
          email: "promote.target@smarttiruppur.local",
          password: "ValidPassword2026!",
          role: "CITIZEN",
        },
      }),
    );
    assert.equal(promoteTargetRes.status, 201);
    const promoteTargetId = (await promoteTargetRes.json()).user.id;

    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${promoteTargetId}`, {
            method: "PATCH",
            token: adminToken,
            body: { role: "INDUSTRY" },
          }),
          { params: Promise.resolve({ id: promoteTargetId }) },
        )
      ).status,
      400,
    );

    const promoteOkRes = await adminUserIdRoute.PATCH(
      makeNextRequest(`/api/admin/users/${promoteTargetId}`, {
        method: "PATCH",
        token: adminToken,
        body: { role: "INDUSTRY", industryUnitId: "unit_008" },
      }),
      { params: Promise.resolve({ id: promoteTargetId }) },
    );
    assert.equal(promoteOkRes.status, 200);
    assert.equal((await promoteOkRes.json()).user.industryUnitId, "unit_008");

    // PATCH rejects assigning unitId to non-INDUSTRY, and clears unitId when demoting INDUSTRY -> REGULATOR
    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${promoteTargetId}`, {
            method: "PATCH",
            token: adminToken,
            body: { role: "REGULATOR", industryUnitId: "unit_008" },
          }),
          { params: Promise.resolve({ id: promoteTargetId }) },
        )
      ).status,
      400,
    );

    const demoteOkRes = await adminUserIdRoute.PATCH(
      makeNextRequest(`/api/admin/users/${promoteTargetId}`, {
        method: "PATCH",
        token: adminToken,
        body: { role: "REGULATOR" },
      }),
      { params: Promise.resolve({ id: promoteTargetId }) },
    );
    assert.equal(demoteOkRes.status, 200);
    const demoteJson = await demoteOkRes.json();
    assert.equal(demoteJson.user.role, "REGULATOR");
    assert.equal(demoteJson.user.industryUnitId, null);
  });

  it("9. Validates production admin bootstrap rules, idempotency, conflict refusal, and secret hygiene", async () => {
    const store = new Map<
      string,
      {
        id: string;
        name: string;
        email: string;
        passwordHash: string;
        role: string;
        industryUnitId: string | null;
        organization: string | null;
        active: boolean;
        tokenVersion: number;
      }
    >();

    const mockPrisma = {
      user: {
        findUnique: async ({ where }: { where: { email: string } }) =>
          store.get(where.email) ?? null,
        count: async ({ where }: { where: { role: "ADMIN" } }) =>
          Array.from(store.values()).filter((u) => u.role === where.role).length,
        create: async ({ data }: { data: Parameters<typeof bootstrapMod.bootstrapInitialAdmin>[0]["user"]["create"] extends (a: { data: infer D }) => unknown ? D : never }) => {
          const rec = { id: `usr_boot_${store.size + 1}`, ...data };
          store.set(data.email, rec);
          return rec;
        },
      },
    };

    // Reject weak / placeholder / missing credentials without leaking password text
    for (const badPassword of ["short", "SmartTiruppur2026!", "changeme", "password1234"]) {
      await assert.rejects(
        () =>
          bootstrapMod.bootstrapInitialAdmin(mockPrisma, {
            name: "Prod Admin",
            email: "admin@prod.local",
            password: badPassword,
          }),
        (err: unknown) =>
          err instanceof bootstrapMod.AdminBootstrapError &&
          !err.message.includes(badPassword),
      );
    }

    const strongPass = "ProdBootstrap#StrongSecret99!";
    const first = await bootstrapMod.bootstrapInitialAdmin(mockPrisma, {
      name: "  Primary Prod Admin  ",
      email: "Admin@Prod.Tiruppur.gov.in ",
      password: strongPass,
      organization: "Tiruppur Core Governance",
    });
    assert.equal(first.status, "created");
    if (first.status !== "created") throw new Error("Expected created status");
    assert.equal(first.user.email, "admin@prod.tiruppur.gov.in");
    assert.equal("passwordHash" in first.user, false);

    const storedAdmin = store.get("admin@prod.tiruppur.gov.in");
    assert.ok(storedAdmin);
    assert.equal(storedAdmin.tokenVersion, 0);
    assert.equal(await comparePassword(strongPass, storedAdmin.passwordHash), true);

    // Re-running with same email is idempotent and does not alter passwordHash
    const originalHash = storedAdmin.passwordHash;
    const second = await bootstrapMod.bootstrapInitialAdmin(mockPrisma, {
      name: "Different Name",
      email: "admin@prod.tiruppur.gov.in",
      password: "AnotherStrongPassword#888!",
    });
    assert.equal(second.status, "already_exists");
    assert.equal(store.get("admin@prod.tiruppur.gov.in")?.passwordHash, originalHash);

    // Different email refuses to mint a second initial ADMIN
    const third = await bootstrapMod.bootstrapInitialAdmin(mockPrisma, {
      name: "Second Admin",
      email: "second@prod.tiruppur.gov.in",
      password: "AnotherStrongPassword#888!",
    });
    assert.equal(third.status, "admin_already_exists");

    // Non-ADMIN existing user email refuses silent privilege escalation
    store.set("citizen@prod.tiruppur.gov.in", {
      id: "usr_cit_1",
      name: "Citizen",
      email: "citizen@prod.tiruppur.gov.in",
      passwordHash: originalHash,
      role: "CITIZEN",
      industryUnitId: null,
      organization: null,
      active: true,
      tokenVersion: 0,
    });
    await assert.rejects(
      () =>
        bootstrapMod.bootstrapInitialAdmin(mockPrisma, {
          name: "Escalate",
          email: "citizen@prod.tiruppur.gov.in",
          password: "AnotherStrongPassword#888!",
        }),
      (err: unknown) => err instanceof bootstrapMod.AdminBootstrapError,
    );
  });

  it("10. Enforces tokenVersion revocation across logout, security updates, profile updates, and middleware/page auth", async () => {
    const adminToken = seededUsers.admin.token;
    const targetEmail = "revocation.target@smarttiruppur.local";
    const initialPassword = "InitialStrongPass2026!";
    const nextPassword = "ResetStrongPass2026!";

    // Create dedicated test user
    const createRes = await adminUsersRoute.POST(
      makeNextRequest("/api/admin/users", {
        method: "POST",
        token: adminToken,
        body: {
          name: "Revocation Target",
          email: targetEmail,
          password: initialPassword,
          role: "INDUSTRY",
          industryUnitId: "unit_001",
          organization: "Initial Org",
        },
      }),
    );
    assert.equal(createRes.status, 201);
    const createdPayload = await createRes.json();
    const targetId = createdPayload.user.id;
    assert.equal("tokenVersion" in createdPayload.user, false);
    assert.equal("passwordHash" in createdPayload.user, false);

    const extractCookieToken = (res: Response) => {
      const cookie = res.headers.get("set-cookie") || "";
      const match = cookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
      return match ? decodeURIComponent(match[1]) : "";
    };

    const loginWithPassword = async (password: string, ip: string) => {
      const res = await loginRoute.POST(
        makeNextRequest("/api/auth/login", {
          method: "POST",
          headers: { "x-forwarded-for": ip },
          body: { email: targetEmail, password },
        }),
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal("tokenVersion" in body.user, false);
      assert.equal("passwordHash" in body.user, false);
      return extractCookieToken(res);
    };

    const tokenV0A = await loginWithPassword(initialPassword, "198.51.100.40");
    const tokenV0B = await loginWithPassword(initialPassword, "198.51.100.41");
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: tokenV0A }))).status,
      200,
    );

    // Unrelated profile updates (name, organization, industryUnitId) MUST NOT increment tokenVersion
    const profilePatch = await adminUserIdRoute.PATCH(
      makeNextRequest(`/api/admin/users/${targetId}`, {
        method: "PATCH",
        token: adminToken,
        body: {
          name: "Updated Name Only",
          organization: "Updated Org Only",
          industryUnitId: "unit_002",
        },
      }),
      { params: Promise.resolve({ id: targetId }) },
    );
    assert.equal(profilePatch.status, 200);
    const profilePatchBody = await profilePatch.json();
    assert.equal("tokenVersion" in profilePatchBody.user, false);
    assert.equal("passwordHash" in profilePatchBody.user, false);
    assert.equal((await db.user.findUnique({ where: { id: targetId } }))?.tokenVersion, 0);
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: tokenV0A }))).status,
      200,
    );

    // Password reset increments tokenVersion -> invalidates old tokens
    const pwPatch = await adminUserIdRoute.PATCH(
      makeNextRequest(`/api/admin/users/${targetId}`, {
        method: "PATCH",
        token: adminToken,
        body: { password: nextPassword },
      }),
      { params: Promise.resolve({ id: targetId }) },
    );
    assert.equal(pwPatch.status, 200);
    assert.equal((await db.user.findUnique({ where: { id: targetId } }))?.tokenVersion, 1);
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: tokenV0A }))).status,
      401,
    );
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: tokenV0B }))).status,
      401,
    );

    // Log in again (v1) across two browser sessions; logout in one revokes both globally
    const tokenV1A = await loginWithPassword(nextPassword, "198.51.100.42");
    const tokenV1B = await loginWithPassword(nextPassword, "198.51.100.43");
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: tokenV1B }))).status,
      200,
    );

    const logoutRes = await logoutRoute.POST(
      makeNextRequest("/api/auth/logout", { method: "POST", token: tokenV1A }),
    );
    assert.equal(logoutRes.status, 200);
    assert.equal((await db.user.findUnique({ where: { id: targetId } }))?.tokenVersion, 2);
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: tokenV1A }))).status,
      401,
    );
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: tokenV1B }))).status,
      401,
    );

    // Second logout with already-revoked token is idempotent (no double increment, still 200)
    const idempotentLogout = await logoutRoute.POST(
      makeNextRequest("/api/auth/logout", { method: "POST", token: tokenV1B }),
    );
    assert.equal(idempotentLogout.status, 200);
    assert.equal((await db.user.findUnique({ where: { id: targetId } }))?.tokenVersion, 2);

    // Role change increments tokenVersion -> invalidates current session
    const tokenV2 = await loginWithPassword(nextPassword, "198.51.100.44");
    const rolePatch = await adminUserIdRoute.PATCH(
      makeNextRequest(`/api/admin/users/${targetId}`, {
        method: "PATCH",
        token: adminToken,
        body: { role: "REGULATOR" },
      }),
      { params: Promise.resolve({ id: targetId }) },
    );
    assert.equal(rolePatch.status, 200);
    assert.equal((await db.user.findUnique({ where: { id: targetId } }))?.tokenVersion, 3);
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: tokenV2 }))).status,
      401,
    );

    // Deactivation increments tokenVersion; old token remains invalid even after reactivation
    const tokenV3 = await loginWithPassword(nextPassword, "198.51.100.45");
    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${targetId}`, {
            method: "PATCH",
            token: adminToken,
            body: { active: false },
          }),
          { params: Promise.resolve({ id: targetId }) },
        )
      ).status,
      200,
    );
    assert.equal((await db.user.findUnique({ where: { id: targetId } }))?.tokenVersion, 4);
    assert.equal(
      (
        await adminUserIdRoute.PATCH(
          makeNextRequest(`/api/admin/users/${targetId}`, {
            method: "PATCH",
            token: adminToken,
            body: { active: true },
          }),
          { params: Promise.resolve({ id: targetId }) },
        )
      ).status,
      200,
    );
    assert.equal(
      (await meRoute.GET(makeNextRequest("/api/auth/me", { token: tokenV3 }))).status,
      401,
    );

    // Verify middleware does not bounce revoked tokens off /login and keeps public GIS routes open
    const middlewareMod = await import("../middleware");
    const loginWithRevokedCookie = await middlewareMod.middleware(
      makeNextRequest("/login", { token: tokenV3 }),
    );
    assert.equal(loginWithRevokedCookie.status, 200);
    assert.equal(loginWithRevokedCookie.headers.get("location"), null);

    const geoRes = await middlewareMod.middleware(makeNextRequest("/geo/noyyal-river.geojson"));
    assert.equal(geoRes.status, 200);

    // Verify GET /api/admin/users never leaks tokenVersion or passwordHash
    const listRes = await adminUsersRoute.GET(
      makeNextRequest("/api/admin/users", { token: adminToken }),
    );
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    for (const u of listJson.users as Array<Record<string, unknown>>) {
      assert.equal("tokenVersion" in u, false);
      assert.equal("passwordHash" in u, false);
    }
  });

  it("11. Enforces STERI role allowlists, excludes rejected reports, validates weights/sizes, and checks admin password/conflict rules", async () => {
    // CITIZEN & INDUSTRY denied with 403 on GET and POST /api/steri
    for (const deniedKey of ["citizenA", "industry"]) {
      const token = seededUsers[deniedKey].token;
      assert.equal(
        (await steriRoute.GET(makeNextRequest("/api/steri", { token }))).status,
        403,
      );
      assert.equal(
        (
          await steriRoute.POST(
            makeNextRequest("/api/steri", { method: "POST", token, body: { compare: false } }),
          )
        ).status,
        403,
      );
    }

    // ADMIN, REGULATOR, GROUNDWATER_OFFICER permitted on GET and POST /api/steri
    for (const allowedKey of ["admin", "regulator", "groundwater"]) {
      const token = seededUsers[allowedKey].token;
      const getRes = await steriRoute.GET(makeNextRequest("/api/steri", { token }));
      assert.equal(getRes.status, 200);
      const postRes = await steriRoute.POST(
        makeNextRequest("/api/steri", {
          method: "POST",
          token,
          body: { weights: { pollution: 0.4 }, scenario: { floodPreset: "MODERATE_RAIN" } },
        }),
      );
      assert.equal(postRes.status, 200);
    }

    // Rejected reports are excluded and only { latitude, longitude } coordinates are returned
    const eligibleReport = await db.citizenReport.create({
      data: {
        title: "Eligible geocoded report",
        description: "Near Tiruppur south sector for STERI aggregation check.",
        pollutionType: "Water Pollution",
        locationDescription: "Tiruppur South",
        latitude: 11.082,
        longitude: 77.355,
        reporterId: seededUsers.citizenA.id,
        reporterName: seededUsers.citizenA.name,
        reporterEmail: seededUsers.citizenA.email,
      },
    });
    const rejectedReport = await db.citizenReport.create({
      data: {
        title: "Rejected report coordinate check",
        description: "Marked rejected so STERI must exclude these coordinates.",
        pollutionType: "Other",
        locationDescription: "Mangalam",
        latitude: 11.1065,
        longitude: 77.26,
        reporterId: seededUsers.citizenB.id,
        reporterName: seededUsers.citizenB.name,
        reporterEmail: seededUsers.citizenB.email,
      },
    });
    await db.citizenReport.updateStatus({
      id: rejectedReport.id,
      status: "REJECTED",
      updatedBy: "Regulator",
      updatedByUserId: seededUsers.regulator.id,
      notes: "Duplicate entry",
    });

    const coords = await db.citizenReport.findGeocodedCoordinates();
    assert.equal(
      coords.some((c) => c.latitude === eligibleReport.latitude && c.longitude === eligibleReport.longitude),
      true,
    );
    assert.equal(
      coords.some((c) => c.latitude === rejectedReport.latitude && c.longitude === rejectedReport.longitude),
      false,
    );
    for (const point of coords as Array<Record<string, unknown>>) {
      assert.deepEqual(Object.keys(point).sort(), ["latitude", "longitude"]);
    }

    // All-zero custom weights, unknown weight keys, invalid bounds & oversized POST payload rejected
    const regToken = seededUsers.regulator.token;
    const zeroPost = await steriRoute.POST(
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
    );
    assert.equal(zeroPost.status, 400);

    const zeroGet = await steriRoute.GET(
      makeNextRequest(
        "/api/steri?pollution=0&waterQuality=0&flood=0&groundwater=0&industrialPressure=0&complaintIntensity=0",
        { token: regToken },
      ),
    );
    assert.equal(zeroGet.status, 400);

    const unknownWeight = await steriRoute.POST(
      makeNextRequest("/api/steri", {
        method: "POST",
        token: regToken,
        body: { weights: { bogusMetric: 0.5 } },
      }),
    );
    assert.equal(unknownWeight.status, 400);

    const hugeSteri = await steriRoute.POST(
      makeNextRequest("/api/steri", {
        method: "POST",
        token: regToken,
        body: { compare: true, junk: "x".repeat(17_000) },
      }),
    );
    assert.equal(hugeSteri.status, 413);

    // Admin POST rejects whitespace-only passwords and returns 409 consistently on duplicate email
    const adminToken = seededUsers.admin.token;
    const whitespacePassRes = await adminUsersRoute.POST(
      makeNextRequest("/api/admin/users", {
        method: "POST",
        token: adminToken,
        body: {
          name: "Whitespace Pass User",
          email: "whitespace.pass@example.local",
          password: "        ",
          role: "CITIZEN",
        },
      }),
    );
    assert.equal(whitespacePassRes.status, 400);

    const dupEmailRes = await adminUsersRoute.POST(
      makeNextRequest("/api/admin/users", {
        method: "POST",
        token: adminToken,
        body: {
          name: "Duplicate Email User",
          email: seededUsers.citizenA.email.toUpperCase(),
          password: "ValidPassword2026!",
          role: "CITIZEN",
        },
      }),
    );
    assert.equal(dupEmailRes.status, 409);
  });

  it("12. Aligns middleware protected-page RBAC for /actions, /predictions, and /steri", async () => {
    const middlewareMod = await import("../middleware");
    const gatedPaths = ["/actions", "/predictions", "/steri"];

    for (const targetPath of gatedPaths) {
      const unauth = await middlewareMod.middleware(makeNextRequest(targetPath));
      assert.equal(unauth.status, 307);
      assert.match(
        unauth.headers.get("location") || "",
        new RegExp(`/login\\?callbackUrl=${encodeURIComponent(targetPath)}`),
      );

      const citDenied = await middlewareMod.middleware(
        makeNextRequest(targetPath, { token: seededUsers.citizenA.token }),
      );
      assert.equal(citDenied.status, 307);
      assert.match(citDenied.headers.get("location") || "", /\/citizen$/);

      const indDenied = await middlewareMod.middleware(
        makeNextRequest(targetPath, { token: seededUsers.industry.token }),
      );
      assert.equal(indDenied.status, 307);
      assert.match(indDenied.headers.get("location") || "", /\/industry$/);

      for (const okRole of ["admin", "regulator", "groundwater"]) {
        const okRes = await middlewareMod.middleware(
          makeNextRequest(targetPath, { token: seededUsers[okRole].token }),
        );
        assert.equal(okRes.status, 200);
        assert.equal(okRes.headers.get("location"), null);
      }
    }
  });

  it("13. Enforces public CITIZEN-only registration, CSRF, rate limit, validation, duplicate protection, and privilege escalation denial", async () => {
    await security.clearAllRateLimitersForTest();
    const middlewareMod = await import("../middleware");

    // 1. /signup is publicly reachable without session redirect
    const unauthSignupPage = await middlewareMod.middleware(makeNextRequest("/signup"));
    assert.equal(unauthSignupPage.status, 200);
    assert.equal(unauthSignupPage.headers.get("location"), null);

    // 2. Rejects cross-origin CSRF requests
    const crossSiteRes = await registerRoute.POST(
      makeNextRequest("/api/auth/register", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
        body: {
          name: "Cross Site User",
          email: "csrf.user@example.com",
          password: "CitizenPass2026!",
        },
      }),
    );
    assert.equal(crossSiteRes.status, 403);

    const mismatchOriginRes = await registerRoute.POST(
      makeNextRequest("/api/auth/register", {
        method: "POST",
        headers: { origin: "https://evil.example.net", host: "localhost:3000" },
        body: {
          name: "Evil Origin User",
          email: "origin.user@example.com",
          password: "CitizenPass2026!",
        },
      }),
    );
    assert.equal(mismatchOriginRes.status, 403);

    // 3. Rejects role escalation / privileged fields server-side
    for (const badPayload of [
      { name: "Esc1", email: "esc1@example.com", password: "CitizenPass2026!", role: "ADMIN" },
      { name: "Esc2", email: "esc2@example.com", password: "CitizenPass2026!", role: "REGULATOR" },
      { name: "Esc3", email: "esc3@example.com", password: "CitizenPass2026!", role: "INDUSTRY", industryUnitId: "unit_001" },
      { name: "Esc4", email: "esc4@example.com", password: "CitizenPass2026!", role: "GROUNDWATER_OFFICER" },
      { name: "Esc5", email: "esc5@example.com", password: "CitizenPass2026!", industryUnitId: "unit_001" },
      { name: "Esc6", email: "esc6@example.com", password: "CitizenPass2026!", active: false },
      { name: "Esc7", email: "esc7@example.com", password: "CitizenPass2026!", tokenVersion: 5 },
    ]) {
      const escRes = await registerRoute.POST(
        makeNextRequest("/api/auth/register", { method: "POST", body: badPayload }),
      );
      assert.equal(escRes.status, 400);
      const created = await db.user.findUnique({ where: { email: badPayload.email } });
      assert.equal(created, null);
    }

    // 4. Rejects weak/invalid passwords and mismatched confirmPassword
    await security.clearAllRateLimitersForTest();
    for (const invalidPass of ["", "       ", "short7", "x".repeat(129)]) {
      const weakRes = await registerRoute.POST(
        makeNextRequest("/api/auth/register", {
          method: "POST",
          body: { name: "Weak Pass", email: "weak@example.com", password: invalidPass },
        }),
      );
      assert.equal(weakRes.status, 400);
    }

    const mismatchPassRes = await registerRoute.POST(
      makeNextRequest("/api/auth/register", {
        method: "POST",
        body: {
          name: "Mismatch Pass",
          email: "mismatch@example.com",
          password: "CitizenPass2026!",
          confirmPassword: "DifferentPass2026!",
        },
      }),
    );
    assert.equal(mismatchPassRes.status, 400);

    // 5. Successful citizen registration normalizes email, hashes password, assigns CITIZEN, sets cookie
    await security.clearAllRateLimitersForTest();
    const okRes = await registerRoute.POST(
      makeNextRequest("/api/auth/register", {
        method: "POST",
        body: {
          name: "  Public Citizen User  ",
          email: "  New.Citizen@Example.COM  ",
          password: "CitizenPass2026!",
          confirmPassword: "CitizenPass2026!",
        },
      }),
    );
    assert.equal(okRes.status, 201);
    const okJson = (await okRes.json()) as {
      success: boolean;
      user: { id: string; name: string; email: string; role: string; industryUnitId: string | null };
    };
    assert.equal(okJson.success, true);
    assert.equal(okJson.user.name, "Public Citizen User");
    assert.equal(okJson.user.email, "new.citizen@example.com");
    assert.equal(okJson.user.role, "CITIZEN");
    assert.equal(okJson.user.industryUnitId, null);
    assert.equal("passwordHash" in okJson.user, false);

    const persisted = await db.user.findUnique({ where: { email: "new.citizen@example.com" } });
    assert.ok(persisted);
    assert.equal(persisted.role, "CITIZEN");
    assert.equal(persisted.active, true);
    assert.notEqual(persisted.passwordHash, "CitizenPass2026!");
    assert.equal(await comparePassword("CitizenPass2026!", persisted.passwordHash), true);

    // Session cookie works on /api/auth/me and grants /citizen while blocking /admin
    const setCookieHeader = okRes.headers.get("set-cookie") || "";
    assert.match(setCookieHeader, new RegExp(`${SESSION_COOKIE_NAME}=`));
    assert.match(setCookieHeader, /HttpOnly/i);
    assert.match(setCookieHeader, /SameSite=Lax/i);
    const tokenMatch = setCookieHeader.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
    assert.ok(tokenMatch?.[1]);

    const meRes = await meRoute.GET(makeNextRequest("/api/auth/me", { token: tokenMatch[1] }));
    assert.equal(meRes.status, 200);
    const meJson = (await meRes.json()) as { user: { email: string; role: string } };
    assert.equal(meJson.user.email, "new.citizen@example.com");
    assert.equal(meJson.user.role, "CITIZEN");

    const citizenDash = await middlewareMod.middleware(
      makeNextRequest("/citizen", { token: tokenMatch[1] }),
    );
    assert.equal(citizenDash.status, 200);
    const adminDenied = await middlewareMod.middleware(
      makeNextRequest("/admin", { token: tokenMatch[1] }),
    );
    assert.equal(adminDenied.status, 307);

    // 6. Duplicate email rejected uniformly with 409 for both citizen and existing ADMIN email without revealing privilege
    const dupCitizenRes = await registerRoute.POST(
      makeNextRequest("/api/auth/register", {
        method: "POST",
        body: {
          name: "Duplicate Citizen",
          email: "NEW.CITIZEN@EXAMPLE.COM",
          password: "CitizenPass2026!",
        },
      }),
    );
    assert.equal(dupCitizenRes.status, 409);
    const dupCitizenJson = (await dupCitizenRes.json()) as { error: string };

    const dupAdminRes = await registerRoute.POST(
      makeNextRequest("/api/auth/register", {
        method: "POST",
        body: {
          name: "Duplicate Admin Probe",
          email: seededUsers.admin.email.toUpperCase(),
          password: "CitizenPass2026!",
        },
      }),
    );
    assert.equal(dupAdminRes.status, 409);
    const dupAdminJson = (await dupAdminRes.json()) as { error: string };
    assert.equal(dupAdminJson.error, dupCitizenJson.error);
    assert.doesNotMatch(dupAdminJson.error, /admin|regulator|privileged|role/i);

    // 7. Rate limit enforces 429 on excessive registrations from the same IP
    await security.clearAllRateLimitersForTest();
    let hit429 = false;
    for (let i = 0; i < 12; i++) {
      const rlRes = await registerRoute.POST(
        makeNextRequest("/api/auth/register", {
          method: "POST",
          headers: { "x-forwarded-for": "198.51.100.77" },
          body: { name: "RL User", email: `rl${i}@example.com`, password: "short" },
        }),
      );
      if (rlRes.status === 429) {
        hit429 = true;
        assert.ok(rlRes.headers.get("retry-after"));
        break;
      }
    }
    assert.equal(hit429, true);
  });

  it("14. Rejects registration before persisting a user when JWT configuration is missing and logs dev-only hints safely", async () => {
    await security.clearAllRateLimitersForTest();
    const rateLimitMod = await import("../lib/rate-limit");
    const mutableEnv = process.env as Record<string, string | undefined>;
    const prevJwtSecret = mutableEnv.JWT_SECRET;
    const prevNodeEnv = mutableEnv.NODE_ENV;
    const orphanTestEmail = "missing.jwt.orphan@example.com";

    const origWarn = console.warn;
    const origError = console.error;
    const devWarnings: string[] = [];
    const prodWarnings: string[] = [];

    try {
      mutableEnv.NODE_ENV = "development";
      delete mutableEnv.JWT_SECRET;

      console.warn = (...args: unknown[]) => {
        devWarnings.push(args.map((a) => String(a)).join(" "));
      };
      console.error = () => {};

      const missingJwtRes = await registerRoute.POST(
        makeNextRequest("/api/auth/register", {
          method: "POST",
          body: {
            name: "No Orphan Citizen",
            email: orphanTestEmail,
            password: "CitizenPass2026!",
            confirmPassword: "CitizenPass2026!",
          },
        }),
      );
      assert.equal(missingJwtRes.status, 500);
      const missingJwtJson = (await missingJwtRes.json()) as { error: string };
      assert.equal(missingJwtJson.error, "Authentication service is misconfigured.");
      assert.equal(JSON.stringify(missingJwtJson).includes("JWT_SECRET"), false);
      assert.equal(
        await db.user.findUnique({ where: { email: orphanTestEmail } }),
        null,
      );
      assert.equal(
        devWarnings.some((line) => line.includes("JWT_SECRET")),
        true,
      );

      // Placeholder JWT_SECRET also fails before db.user.create
      mutableEnv.JWT_SECRET = "your_jwt_secret_key_here";
      const placeholderJwtRes = await registerRoute.POST(
        makeNextRequest("/api/auth/register", {
          method: "POST",
          body: {
            name: "No Orphan Citizen",
            email: orphanTestEmail,
            password: "CitizenPass2026!",
            confirmPassword: "CitizenPass2026!",
          },
        }),
      );
      assert.equal(placeholderJwtRes.status, 500);
      assert.equal(
        await db.user.findUnique({ where: { email: orphanTestEmail } }),
        null,
      );

      // RateLimitConfigError logs dev hint in development, never in production
      devWarnings.length = 0;
      security.logServerError(
        "Rate limit check (register_ip)",
        new rateLimitMod.RateLimitConfigError(),
      );
      assert.equal(
        devWarnings.some((line) => line.includes("RATE_LIMIT_KEY_SECRET")),
        true,
      );

      mutableEnv.NODE_ENV = "production";
      console.warn = (...args: unknown[]) => {
        prodWarnings.push(args.map((a) => String(a)).join(" "));
      };
      security.logServerError(
        "Rate limit check (register_ip)",
        new rateLimitMod.RateLimitConfigError(),
      );
      assert.equal(prodWarnings.length, 0);

      // Once JWT_SECRET is restored, the same email registers cleanly without hitting a 409 orphan
      mutableEnv.NODE_ENV = prevNodeEnv;
      if (prevJwtSecret === undefined) delete mutableEnv.JWT_SECRET;
      else mutableEnv.JWT_SECRET = prevJwtSecret;

      const recoveredRes = await registerRoute.POST(
        makeNextRequest("/api/auth/register", {
          method: "POST",
          body: {
            name: "No Orphan Citizen",
            email: orphanTestEmail,
            password: "CitizenPass2026!",
            confirmPassword: "CitizenPass2026!",
          },
        }),
      );
      assert.equal(recoveredRes.status, 201);
      assert.ok(await db.user.findUnique({ where: { email: orphanTestEmail } }));
    } finally {
      console.warn = origWarn;
      console.error = origError;
      if (prevNodeEnv === undefined) delete mutableEnv.NODE_ENV;
      else mutableEnv.NODE_ENV = prevNodeEnv;
      if (prevJwtSecret === undefined) delete mutableEnv.JWT_SECRET;
      else mutableEnv.JWT_SECRET = prevJwtSecret;
    }
  });
});
