import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, describe, it } from "node:test";
import { NextRequest } from "next/server";

type AuthModule = typeof import("../lib/auth");
type DbModule = typeof import("../lib/db");
type ApiModule = typeof import("../lib/api");
type InferenceProxyModule = typeof import("../lib/inference-proxy");
type LoginRoute = typeof import("../app/api/auth/login/route");
type MeRoute = typeof import("../app/api/auth/me/route");
type AdminUsersRoute = typeof import("../app/api/admin/users/route");
type CitizenReportsRoute = typeof import("../app/api/citizen-reports/route");

let authMod: AuthModule;
let dbMod: DbModule;
let apiMod: ApiModule;
let inferenceProxyMod: InferenceProxyModule;
let loginRoute: LoginRoute;
let meRoute: MeRoute;
let adminUsersRoute: AdminUsersRoute;
let citizenReportsRoute: CitizenReportsRoute;

const TEST_JWT_SECRET = "test-jwt-secret-phase-0d-at-least-32-chars!!";
const TEST_RATE_LIMIT_KEY_SECRET = "test-rate-limit-hmac-secret-2b21-32-chars!";
const mutableEnv = process.env as Record<string, string | undefined>;
const origNodeEnv = mutableEnv.NODE_ENV;
const origJwtSecret = mutableEnv.JWT_SECRET;
const origRateLimitKeySecret = mutableEnv.RATE_LIMIT_KEY_SECRET;
const origLegacyRateLimitSecret = mutableEnv.RATE_LIMIT_SECRET;
const origDbUrl = mutableEnv.DATABASE_URL;
const origInferenceUrl = mutableEnv.INFERENCE_INTERNAL_URL;

function makeRequest(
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

describe("Phase 0D Production Security & Deployment Readiness", () => {
  before(async () => {
    mutableEnv.JWT_SECRET = TEST_JWT_SECRET;
    mutableEnv.RATE_LIMIT_KEY_SECRET = TEST_RATE_LIMIT_KEY_SECRET;
    mutableEnv.DATABASE_URL = "";

    const projectRoot = process.cwd();
    const buildRoot = path.resolve(__dirname, "..");
    const m = Module as unknown as {
      _resolveFilename: (
        request: string,
        parent: NodeModule | undefined,
        isMain: boolean,
        options?: unknown,
      ) => string;
    };
    const origResolve = m._resolveFilename;
    m._resolveFilename = function (request, parent, isMain, options) {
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
    apiMod = await import("../lib/api");
    inferenceProxyMod = await import("../lib/inference-proxy");
    loginRoute = await import("../app/api/auth/login/route");
    meRoute = await import("../app/api/auth/me/route");
    adminUsersRoute = await import("../app/api/admin/users/route");
    citizenReportsRoute = await import("../app/api/citizen-reports/route");
  });

  after(() => {
    if (origNodeEnv === undefined) delete mutableEnv.NODE_ENV;
    else mutableEnv.NODE_ENV = origNodeEnv;
    if (origJwtSecret === undefined) delete mutableEnv.JWT_SECRET;
    else mutableEnv.JWT_SECRET = origJwtSecret;
    if (origRateLimitKeySecret === undefined) delete mutableEnv.RATE_LIMIT_KEY_SECRET;
    else mutableEnv.RATE_LIMIT_KEY_SECRET = origRateLimitKeySecret;
    if (origLegacyRateLimitSecret === undefined) delete mutableEnv.RATE_LIMIT_SECRET;
    else mutableEnv.RATE_LIMIT_SECRET = origLegacyRateLimitSecret;
    if (origDbUrl === undefined) delete mutableEnv.DATABASE_URL;
    else mutableEnv.DATABASE_URL = origDbUrl;
    if (origInferenceUrl === undefined) delete mutableEnv.INFERENCE_INTERNAL_URL;
    else mutableEnv.INFERENCE_INTERNAL_URL = origInferenceUrl;
  });

  it("1. Fails closed in production instead of falling back to in-memory DB for users or citizen reports", async () => {
    const prevEnv = mutableEnv.NODE_ENV;
    const prevDb = mutableEnv.DATABASE_URL;

    try {
      mutableEnv.NODE_ENV = "production";
      for (const badDbUrl of [
        "",
        "postgresql://user:password@ep-sample-123456.us-east-2.aws.neon.tech/neondb?sslmode=require",
      ]) {
        mutableEnv.DATABASE_URL = badDbUrl;

        await assert.rejects(
          () => dbMod.db.user.findMany(),
          (err: unknown) => err instanceof dbMod.DatabaseUnavailableError,
        );
        await assert.rejects(
          () => dbMod.db.user.findUnique({ where: { email: "admin@smarttiruppur.local" } }),
          (err: unknown) => err instanceof dbMod.DatabaseUnavailableError,
        );
        await assert.rejects(
          () =>
            dbMod.db.user.create({
              data: {
                name: "Test",
                email: "prod-fail@example.com",
                passwordHash: "$2b$10$dummy",
                role: "CITIZEN",
              },
            }),
          (err: unknown) => err instanceof dbMod.DatabaseUnavailableError,
        );
        await assert.rejects(
          () => dbMod.db.citizenReport.findMany(),
          (err: unknown) => err instanceof dbMod.DatabaseUnavailableError,
        );
        await assert.rejects(
          () =>
            dbMod.db.citizenReport.create({
              data: {
                title: "Effluent report",
                description: "Should fail closed in production without PostgreSQL.",
                pollutionType: "Water Pollution",
                locationDescription: "Noyyal bank",
                reporterId: "usr_citizen_001",
              },
            }),
          (err: unknown) => err instanceof dbMod.DatabaseUnavailableError,
        );
        await assert.rejects(
          () =>
            dbMod.db.citizenReport.updateStatus({
              id: "rep_missing",
              status: "RESOLVED",
              updatedBy: "Admin",
            }),
          (err: unknown) => err instanceof dbMod.DatabaseUnavailableError,
        );
      }

      // API handlers return 503 with non-leaking generic message rather than 200/201/401/404
      mutableEnv.DATABASE_URL = "";
      mutableEnv.JWT_SECRET = TEST_JWT_SECRET;
      const adminToken = await authMod.createSessionToken({
        id: "usr_admin_001",
        name: "Admin",
        email: "admin@smarttiruppur.local",
        role: "ADMIN",
        industryUnitId: null,
        organization: null,
      });

      const loginRes = await loginRoute.POST(
        makeRequest("/api/auth/login", {
          method: "POST",
          body: { email: "admin@smarttiruppur.local", password: "AnyPassword123!" },
        }),
      );
      assert.equal(loginRes.status, 503);

      const meRes = await meRoute.GET(makeRequest("/api/auth/me", { token: adminToken }));
      assert.equal(meRes.status, 503);

      const logoutRoute = await import("../app/api/auth/logout/route");
      const logoutRes = await logoutRoute.POST(
        makeRequest("/api/auth/logout", { method: "POST", token: adminToken }),
      );
      assert.equal(logoutRes.status, 503);

      const rateLimitMod = await import("../lib/rate-limit");
      const prodLimiter = rateLimitMod.createSharedRateLimiter({
        scope: "prod_fail_closed_probe",
        windowMs: 60_000,
        maxRequests: 5,
      });
      await assert.rejects(
        () => prodLimiter.consume("probe-key"),
        (err: unknown) => err instanceof dbMod.DatabaseUnavailableError,
      );

      const usersRes = await adminUsersRoute.GET(
        makeRequest("/api/admin/users", { token: adminToken }),
      );
      assert.equal(usersRes.status, 503);

      const reportsGetRes = await citizenReportsRoute.GET(
        makeRequest("/api/citizen-reports", { token: adminToken }),
      );
      assert.equal(reportsGetRes.status, 503);

      const reportsPostRes = await citizenReportsRoute.POST(
        makeRequest("/api/citizen-reports", {
          method: "POST",
          token: adminToken,
          body: {
            title: "Outage test report",
            description: "Should not pretend to save when DB is down.",
            locationDescription: "Tiruppur",
          },
        }),
      );
      assert.equal(reportsPostRes.status, 503);
      const postBody = await reportsPostRes.json();
      assert.equal(typeof postBody.error, "string");
      assert.equal(postBody.error.includes("ep-sample"), false);
      assert.equal(postBody.error.includes("postgres"), false);
    } finally {
      if (prevEnv === undefined) delete mutableEnv.NODE_ENV;
      else mutableEnv.NODE_ENV = prevEnv;
      mutableEnv.DATABASE_URL = prevDb;
    }
  });

  it("2. Rejects placeholder and short JWT_SECRET values in production", async () => {
    const prevEnv = mutableEnv.NODE_ENV;
    const prevSecret = mutableEnv.JWT_SECRET;

    try {
      const sampleUser = {
        id: "usr_1",
        name: "Test User",
        email: "test@example.com",
        role: "CITIZEN" as const,
        industryUnitId: null,
        organization: null,
      };

      mutableEnv.JWT_SECRET = "your_jwt_secret_key_here";
      await assert.rejects(
        () => authMod.createSessionToken(sampleUser),
        (err: unknown) => err instanceof authMod.AuthConfigError,
      );

      mutableEnv.NODE_ENV = "production";
      mutableEnv.JWT_SECRET = "short-secret-under-32-chars";
      await assert.rejects(
        () => authMod.createSessionToken(sampleUser),
        (err: unknown) => err instanceof authMod.AuthConfigError,
      );
      assert.equal(await authMod.verifySessionToken("a.b.c"), null);
    } finally {
      if (prevEnv === undefined) delete mutableEnv.NODE_ENV;
      else mutableEnv.NODE_ENV = prevEnv;
      mutableEnv.JWT_SECRET = prevSecret;
    }
  });

  it("3. Rejects loopback inference upstream hosts in production and encodes ledger unit IDs", async () => {
    const prevEnv = mutableEnv.NODE_ENV;
    const prevInference = mutableEnv.INFERENCE_INTERNAL_URL;

    try {
      mutableEnv.NODE_ENV = "production";
      for (const loopbackUrl of [
        "http://localhost:8001",
        "http://127.0.0.1:8001",
        "http://0.0.0.0:8001",
        "http://[::1]:8001",
      ]) {
        mutableEnv.INFERENCE_INTERNAL_URL = loopbackUrl;
        assert.equal(inferenceProxyMod.resolveUpstreamInferenceBaseUrl(), null);
      }

      // Cross-origin non-GET inference method rejected before auth/upstream
      const putRes = await inferenceProxyMod.handleInferenceProxy(
        makeRequest("/api/inference/infer", {
          method: "PUT",
          headers: { host: "app.tiruppur.example", origin: "https://evil.example" },
        }),
        ["infer"],
      );
      assert.equal(putRes.status, 403);
    } finally {
      if (prevEnv === undefined) delete mutableEnv.NODE_ENV;
      else mutableEnv.NODE_ENV = prevEnv;
      if (prevInference === undefined) delete mutableEnv.INFERENCE_INTERNAL_URL;
      else mutableEnv.INFERENCE_INTERNAL_URL = prevInference;
    }

    // Ledger unit/action endpoints must URL-encode dynamic IDs so '../' cannot alter path segments,
    // and browser inference callers must route exclusively through /api/inference/*
    const prevFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === "/api/inference/simulate_event" || url === "/api/inference/infer") {
        return Response.json(
          {
            event_id: "evt_proxy_1",
            timestamp: "2026-12-05T00:00:00.000Z",
            decision: {
              decision: "INVESTIGATE",
              unit: "U007",
              confidence: 0.85,
            },
            posterior_top3: [{ unit: "U007", probability: 0.85 }],
          },
          { status: 200 },
        );
      }
      if (url.startsWith("/api/inference/readings")) {
        return Response.json({ sensor_id: "S_A", readings: [] }, { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;
    try {
      await apiMod.getUnitDpp("../admin");
      await apiMod.postRegulatorAction("../admin", "INSPECT");
      const simRes = await apiMod.simulateInferenceEvent();
      const inferRes = await apiMod.inferForUnit("unit_007");
      const readRes = await apiMod.getSensorReadings("S_A", 5);

      assert.equal(requestedUrls.some((u) => u.includes("/units/..%2Fadmin/dpp")), true);
      assert.equal(
        requestedUrls.some((u) => u.includes("/ledger/events/..%2Fadmin/action")),
        true,
      );
      assert.equal(requestedUrls.includes("/api/inference/simulate_event"), true);
      assert.equal(requestedUrls.includes("/api/inference/infer"), true);
      assert.equal(requestedUrls.includes("/api/inference/readings?sensor=S_A&interval=5"), true);
      for (const reqUrl of requestedUrls) {
        if (reqUrl.includes("inference") || reqUrl.includes("readings") || reqUrl.includes("simulate_event")) {
          assert.equal(reqUrl.startsWith("/api/inference/"), true);
          assert.equal(reqUrl.includes("noyyalsense.onrender.com"), false);
          assert.equal(reqUrl.includes(":8001"), false);
        }
      }
      assert.equal(simRes.data?.event_id, "evt_proxy_1");
      assert.equal(inferRes.data?.most_likely_source, "unit_007");
      assert.deepEqual(readRes.data, { sensor_id: "S_A", readings: [] });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it("4. Enforces production CSP, HSTS, and .gitignore env exclusions", async () => {
    const prevEnv = mutableEnv.NODE_ENV;
    try {
      mutableEnv.NODE_ENV = "production";
      const dynamicImport = new Function("u", "return import(u)") as (
        u: string,
      ) => Promise<{
        default: {
          headers?: () => Promise<
            Array<{ source: string; headers: Array<{ key: string; value: string }> }>
          >;
        };
      }>;
      const mod = await dynamicImport(
        `${pathToFileURL(path.resolve(process.cwd(), "next.config.mjs")).href}?prodCheck=1`,
      );
      const rules = await mod.default.headers!();
      const globalRule = rules.find((r) => r.source === "/(.*)");
      assert.ok(globalRule);
      const headerMap = new Map(globalRule.headers.map((h) => [h.key, h.value]));
      const csp = headerMap.get("Content-Security-Policy") || "";

      assert.match(csp, /connect-src 'self' https:;/);
      assert.equal(csp.includes("http://localhost:"), false);
      assert.equal(csp.includes("http://127.0.0.1:"), false);
      assert.ok(headerMap.get("Strict-Transport-Security"));
    } finally {
      if (prevEnv === undefined) delete mutableEnv.NODE_ENV;
      else mutableEnv.NODE_ENV = prevEnv;
    }

    const gitignore = fs.readFileSync(path.resolve(process.cwd(), ".gitignore"), "utf8");
    assert.match(gitignore, /^\.env$/m);
    assert.match(gitignore, /^\.env\.local$/m);
    assert.match(gitignore, /^\.env\.\*\.local$/m);
    assert.match(gitignore, /^!\.env\*\.example$/m);
  });

  it("5. Permits unauthenticated public /geo static GIS assets and blocks Sec-Fetch-Site cross-site mutations", async () => {
    const middlewareMod = await import("../middleware");
    const apiSecMod = await import("../lib/api-security");

    const geoRes = await middlewareMod.middleware(
      makeRequest("/geo/noyyal-river.geojson"),
    );
    assert.equal(geoRes.status, 200);
    assert.equal(geoRes.headers.get("location"), null);

    const adminRes = await middlewareMod.middleware(makeRequest("/admin"));
    assert.equal(adminRes.status, 307);
    assert.match(adminRes.headers.get("location") || "", /\/login\?callbackUrl=%2Fadmin/);

    const crossSiteRes = apiSecMod.verifySameOrigin(
      makeRequest("/api/citizen-reports", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
      }),
    );
    assert.ok(crossSiteRes);
    assert.equal(crossSiteRes.status, 403);
  });

  it("6. Requires dedicated RATE_LIMIT_KEY_SECRET in production/DB mode without JWT_SECRET fallback", async () => {
    const rateLimitMod = await import("../lib/rate-limit");
    const logoutRoute = await import("../app/api/auth/logout/route");

    const prevEnv = mutableEnv.NODE_ENV;
    const prevJwt = mutableEnv.JWT_SECRET;
    const prevRateSecret = mutableEnv.RATE_LIMIT_KEY_SECRET;
    const prevLegacySecret = mutableEnv.RATE_LIMIT_SECRET;
    const prevDb = mutableEnv.DATABASE_URL;

    try {
      // Dedicated secret hash is independent of JWT_SECRET
      mutableEnv.NODE_ENV = "test";
      mutableEnv.DATABASE_URL = "";
      mutableEnv.RATE_LIMIT_KEY_SECRET = TEST_RATE_LIMIT_KEY_SECRET;
      mutableEnv.JWT_SECRET = TEST_JWT_SECRET;
      const hashWithJwtA = rateLimitMod.hashRateLimitKey("login_ip", "login_ip:203.0.113.10");

      mutableEnv.JWT_SECRET = "completely-different-jwt-secret-at-least-32-chars!";
      const hashWithJwtB = rateLimitMod.hashRateLimitKey("login_ip", "login_ip:203.0.113.10");
      assert.equal(hashWithJwtA, hashWithJwtB);

      // Non-production offline mode (no DB configured) still works with ephemeral key when secret unset
      delete mutableEnv.RATE_LIMIT_KEY_SECRET;
      const ephemeralHash = rateLimitMod.hashRateLimitKey("login_ip", "login_ip:203.0.113.10");
      assert.ok(ephemeralHash.startsWith("login_ip:"));
      assert.notEqual(ephemeralHash, hashWithJwtA);

      // Even in non-production, configuring PostgreSQL without RATE_LIMIT_KEY_SECRET must fail closed
      mutableEnv.DATABASE_URL = "postgresql://local:local@127.0.0.1:5432/smart_tiruppur_test";
      assert.throws(
        () => rateLimitMod.getRateLimitHmacKey(),
        (err: unknown) =>
          err instanceof rateLimitMod.RateLimitConfigError &&
          err instanceof dbMod.DatabaseUnavailableError,
      );

      // Production missing, legacy-named, placeholder, short, or low-entropy secrets all fail closed (503)
      mutableEnv.NODE_ENV = "production";
      mutableEnv.JWT_SECRET = TEST_JWT_SECRET;
      mutableEnv.RATE_LIMIT_SECRET = "legacy-secret-should-not-be-used-at-least-32-chars!";

      const adminToken = await authMod.createSessionToken({
        id: "usr_admin_001",
        name: "Admin",
        email: "admin@smarttiruppur.local",
        role: "ADMIN",
        industryUnitId: null,
        organization: null,
      });

      const invalidSecrets: Array<string | undefined> = [
        undefined,
        "",
        "   ",
        "your_rate_limit_key_secret_here",
        "your_jwt_secret_key_here",
        "changeme",
        "too-short-secret-under-32",
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      ];

      for (const badSecret of invalidSecrets) {
        if (badSecret === undefined) delete mutableEnv.RATE_LIMIT_KEY_SECRET;
        else mutableEnv.RATE_LIMIT_KEY_SECRET = badSecret;

        assert.throws(
          () => rateLimitMod.getRateLimitHmacKey(),
          (err: unknown) => {
            if (!(err instanceof rateLimitMod.RateLimitConfigError)) return false;
            assert.equal(err.message.includes("JWT_SECRET"), false);
            if (badSecret && badSecret.trim().length >= 8) {
              assert.equal(err.message.includes(badSecret.trim()), false);
            }
            return true;
          },
        );

        const meRes = await meRoute.GET(makeRequest("/api/auth/me", { token: adminToken }));
        assert.equal(meRes.status, 503);
        const meJson = await meRes.json();
        assert.equal(JSON.stringify(meJson).includes("RATE_LIMIT"), false);
        assert.equal(JSON.stringify(meJson).includes("JWT_SECRET"), false);

        const logoutRes = await logoutRoute.POST(
          makeRequest("/api/auth/logout", { method: "POST", token: adminToken }),
        );
        assert.equal(logoutRes.status, 503);

        const loginRes = await loginRoute.POST(
          makeRequest("/api/auth/login", {
            method: "POST",
            body: { email: "admin@smarttiruppur.local", password: "AnyPassword123!" },
          }),
        );
        assert.equal(loginRes.status, 503);
      }
    } finally {
      if (prevEnv === undefined) delete mutableEnv.NODE_ENV;
      else mutableEnv.NODE_ENV = prevEnv;
      if (prevJwt === undefined) delete mutableEnv.JWT_SECRET;
      else mutableEnv.JWT_SECRET = prevJwt;
      if (prevRateSecret === undefined) delete mutableEnv.RATE_LIMIT_KEY_SECRET;
      else mutableEnv.RATE_LIMIT_KEY_SECRET = prevRateSecret;
      if (prevLegacySecret === undefined) delete mutableEnv.RATE_LIMIT_SECRET;
      else mutableEnv.RATE_LIMIT_SECRET = prevLegacySecret;
      if (prevDb === undefined) delete mutableEnv.DATABASE_URL;
      else mutableEnv.DATABASE_URL = prevDb;
    }
  });
});

