import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import { afterEach, before, describe, it } from "node:test";
import { NextRequest } from "next/server";

type AuthModule = typeof import("../lib/auth");
type DbModule = typeof import("../lib/db");
type PasswordModule = typeof import("../lib/password");
type SecurityModule = typeof import("../lib/api-security");
type UpstreamModule = typeof import("../lib/upstream-proxy");
type LedgerProxyModule = typeof import("../lib/ledger-proxy");
type GroundwaterProxyModule = typeof import("../lib/groundwater-proxy");
type ApiModule = typeof import("../lib/api");
type MiddlewareModule = typeof import("../middleware");

type LedgerUnitsRoute = typeof import("../app/api/ledger/units/route");
type LedgerUnitRoute = typeof import("../app/api/ledger/units/[id]/route");
type LedgerUnitDppRoute = typeof import("../app/api/ledger/units/[id]/dpp/route");
type LedgerUnitChainRoute = typeof import("../app/api/ledger/units/[id]/ledger/route");
type LedgerEventsRoute = typeof import("../app/api/ledger/events/route");
type LedgerEventActionRoute = typeof import("../app/api/ledger/events/[id]/action/route");
type PublicVerifyRoute = typeof import("../app/api/public/verify/[id]/route");
type GwZonesRoute = typeof import("../app/api/groundwater/zones/route");
type GwAssessRoute = typeof import("../app/api/groundwater/assess/route");

let authMod: AuthModule;
let dbMod: DbModule;
let passwordMod: PasswordModule;
let securityMod: SecurityModule;
let upstreamMod: UpstreamModule;
let ledgerProxyMod: LedgerProxyModule;
let gwProxyMod: GroundwaterProxyModule;
let apiMod: ApiModule;
let middlewareMod: MiddlewareModule;

let ledgerUnitsRoute: LedgerUnitsRoute;
let ledgerUnitRoute: LedgerUnitRoute;
let ledgerUnitDppRoute: LedgerUnitDppRoute;
let ledgerUnitChainRoute: LedgerUnitChainRoute;
let ledgerEventsRoute: LedgerEventsRoute;
let ledgerEventActionRoute: LedgerEventActionRoute;
let publicVerifyRoute: PublicVerifyRoute;
let gwZonesRoute: GwZonesRoute;
let gwAssessRoute: GwAssessRoute;

const mutableEnv = process.env as Record<string, string | undefined>;
const originalFetch = globalThis.fetch;
const originalWindow = (globalThis as unknown as { window?: unknown }).window;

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

function installFakeWindowStorage() {
  const store = new Map<string, string>();
  const localStorage = {
    get length() {
      return store.size;
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  (globalThis as unknown as { window?: { localStorage: typeof localStorage } }).window = {
    localStorage,
  };
  return store;
}

describe("Phase 2D.2A — External Ledger & Groundwater Security Boundary Suite", () => {
  const tokens: Record<string, string> = {};

  before(async () => {
    mutableEnv.DATABASE_URL = "";
    mutableEnv.JWT_SECRET = "phase2d2a-security-test-jwt-secret-min-32chars!";
    mutableEnv.RATE_LIMIT_KEY_SECRET = "phase2d2a-security-rate-limit-secret-32-chars!";

    const projectRoot = process.cwd();
    const buildRoot = path.resolve(__dirname, "..");
    const moduleInternals = Module as unknown as {
      _resolveFilename: (
        request: string,
        parent: unknown,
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
    upstreamMod = await import("../lib/upstream-proxy");
    ledgerProxyMod = await import("../lib/ledger-proxy");
    gwProxyMod = await import("../lib/groundwater-proxy");
    apiMod = await import("../lib/api");
    middlewareMod = await import("../middleware");

    ledgerUnitsRoute = await import("../app/api/ledger/units/route");
    ledgerUnitRoute = await import("../app/api/ledger/units/[id]/route");
    ledgerUnitDppRoute = await import("../app/api/ledger/units/[id]/dpp/route");
    ledgerUnitChainRoute = await import("../app/api/ledger/units/[id]/ledger/route");
    ledgerEventsRoute = await import("../app/api/ledger/events/route");
    ledgerEventActionRoute = await import("../app/api/ledger/events/[id]/action/route");
    publicVerifyRoute = await import("../app/api/public/verify/[id]/route");
    gwZonesRoute = await import("../app/api/groundwater/zones/route");
    gwAssessRoute = await import("../app/api/groundwater/assess/route");

    const pwHash = await passwordMod.hashPassword("BoundaryTest2026!");
    const users = [
      { key: "admin", email: "2d.admin@test.local", role: "ADMIN" as const, unit: null },
      { key: "regulator", email: "2d.reg@test.local", role: "REGULATOR" as const, unit: null },
      { key: "groundwater", email: "2d.gw@test.local", role: "GROUNDWATER_OFFICER" as const, unit: null },
      { key: "industry1", email: "2d.ind1@test.local", role: "INDUSTRY" as const, unit: "unit_001" },
      { key: "industryUnassigned", email: "2d.indnone@test.local", role: "INDUSTRY" as const, unit: null },
      { key: "citizen", email: "2d.cit@test.local", role: "CITIZEN" as const, unit: null },
    ];

    for (const u of users) {
      const created = await dbMod.db.user.create({
        data: {
          name: `Test ${u.key}`,
          email: u.email,
          passwordHash: pwHash,
          role: u.role,
          industryUnitId: u.unit,
          organization: "Phase 2D Test",
          active: true,
        },
      });
      tokens[u.key] = await authMod.createSessionToken({
        id: created.id,
        name: created.name,
        email: created.email,
        role: created.role,
        industryUnitId: created.industryUnitId,
        organization: created.organization,
      });
    }
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = originalWindow;
    }
    await securityMod.clearAllRateLimitersForTest();
  });

  it("1. Rejects unauthenticated access across all Ledger and Groundwater proxy routes with 401", async () => {
    const unitCtx = { params: Promise.resolve({ id: "unit_001" }) };
    const eventCtx = { params: Promise.resolve({ id: "evt_001" }) };

    assert.equal((await ledgerUnitsRoute.GET(makeRequest("/api/ledger/units"))).status, 401);
    assert.equal((await ledgerUnitRoute.GET(makeRequest("/api/ledger/units/unit_001"), unitCtx)).status, 401);
    assert.equal((await ledgerUnitDppRoute.GET(makeRequest("/api/ledger/units/unit_001/dpp"), unitCtx)).status, 401);
    assert.equal((await ledgerUnitChainRoute.GET(makeRequest("/api/ledger/units/unit_001/ledger"), unitCtx)).status, 401);
    assert.equal((await ledgerEventsRoute.GET(makeRequest("/api/ledger/events"))).status, 401);
    assert.equal((await ledgerEventsRoute.POST(makeRequest("/api/ledger/events", { method: "POST", body: {} }))).status, 401);
    assert.equal((await ledgerEventActionRoute.POST(makeRequest("/api/ledger/events/evt_001/action", { method: "POST", body: { regulator_action: "Inspect" } }), eventCtx)).status, 401);
    assert.equal((await gwZonesRoute.GET(makeRequest("/api/groundwater/zones"))).status, 401);
    assert.equal((await gwAssessRoute.GET(makeRequest("/api/groundwater/assess?zoneId=tiruppur_south"))).status, 401);
  });

  it("2. Enforces RBAC, cross-unit INDUSTRY isolation, missing industryUnitId fail-closed, and /terrain role gating", async () => {
    const unit1Ctx = { params: Promise.resolve({ id: "unit_001" }) };
    const unit2Ctx = { params: Promise.resolve({ id: "unit_002" }) };
    const eventCtx = { params: Promise.resolve({ id: "evt_001" }) };

    // CITIZEN and GROUNDWATER_OFFICER cannot touch Ledger operational routes
    for (const deniedKey of ["citizen", "groundwater"]) {
      const tok = tokens[deniedKey];
      assert.equal((await ledgerUnitsRoute.GET(makeRequest("/api/ledger/units", { token: tok }))).status, 403);
      assert.equal((await ledgerUnitRoute.GET(makeRequest("/api/ledger/units/unit_001", { token: tok }), unit1Ctx)).status, 403);
      assert.equal((await ledgerUnitDppRoute.GET(makeRequest("/api/ledger/units/unit_001/dpp", { token: tok }), unit1Ctx)).status, 403);
      assert.equal((await ledgerUnitChainRoute.GET(makeRequest("/api/ledger/units/unit_001/ledger", { token: tok }), unit1Ctx)).status, 403);
      assert.equal((await ledgerEventsRoute.GET(makeRequest("/api/ledger/events", { token: tok }))).status, 403);
      assert.equal((await ledgerEventsRoute.POST(makeRequest("/api/ledger/events", { method: "POST", token: tok, body: {} }))).status, 403);
      assert.equal((await ledgerEventActionRoute.POST(makeRequest("/api/ledger/events/evt_001/action", { method: "POST", token: tok, body: { regulator_action: "Close" } }), eventCtx)).status, 403);
    }

    // CITIZEN and INDUSTRY cannot touch Groundwater operational routes
    for (const deniedKey of ["citizen", "industry1"]) {
      const tok = tokens[deniedKey];
      assert.equal((await gwZonesRoute.GET(makeRequest("/api/groundwater/zones", { token: tok }))).status, 403);
      assert.equal((await gwAssessRoute.GET(makeRequest("/api/groundwater/assess?zoneId=tiruppur_south", { token: tok }))).status, 403);
    }

    // INDUSTRY unit_001 cannot access global units, global events, or unit_002
    const ind1Tok = tokens.industry1;
    assert.equal((await ledgerUnitsRoute.GET(makeRequest("/api/ledger/units", { token: ind1Tok }))).status, 403);
    assert.equal((await ledgerEventsRoute.GET(makeRequest("/api/ledger/events", { token: ind1Tok }))).status, 403);
    assert.equal((await ledgerUnitRoute.GET(makeRequest("/api/ledger/units/unit_002", { token: ind1Tok }), unit2Ctx)).status, 403);
    assert.equal((await ledgerUnitDppRoute.GET(makeRequest("/api/ledger/units/unit_002/dpp", { token: ind1Tok }), unit2Ctx)).status, 403);
    assert.equal((await ledgerUnitChainRoute.GET(makeRequest("/api/ledger/units/unit_002/ledger", { token: ind1Tok }), unit2Ctx)).status, 403);

    // INDUSTRY with missing industryUnitId fails closed even when asking for unit_001
    const indNoUnitTok = tokens.industryUnassigned;
    assert.equal((await ledgerUnitRoute.GET(makeRequest("/api/ledger/units/unit_001", { token: indNoUnitTok }), unit1Ctx)).status, 403);

    // INDUSTRY unit_001 succeeds on own unit_001 with mocked valid upstream
    globalThis.fetch = (async () =>
      Response.json(
        {
          unit_id: "unit_001",
          name: "Unit One",
          cetp_zld_status: "Operational",
          reuse_percentage: 92,
          renewable_energy_percentage: 70,
          compliance_status: "Compliant",
          certifications: ["ISO 14001"],
        },
        { status: 200 },
      )) as typeof fetch;

    const indOwnRes = await ledgerUnitRoute.GET(
      makeRequest("/api/ledger/units/unit_001", { token: ind1Tok }),
      unit1Ctx,
    );
    assert.equal(indOwnRes.status, 200);
    assert.equal(indOwnRes.headers.get("cache-control"), "no-store, private");

    // Middleware restricts /terrain and /terrain-map-prototype from CITIZEN & INDUSTRY
    for (const deniedKey of ["citizen", "industry1"]) {
      const tok = tokens[deniedKey];
      const tRes = await middlewareMod.middleware(makeRequest("/terrain", { token: tok }));
      assert.equal(tRes.status, 307);
      const tpRes = await middlewareMod.middleware(makeRequest("/terrain-map-prototype", { token: tok }));
      assert.equal(tpRes.status, 307);
    }
    const gwTerrainRes = await middlewareMod.middleware(
      makeRequest("/terrain", { token: tokens.groundwater }),
    );
    assert.equal(gwTerrainRes.status, 200);
  });

  it("3. Enforces public verification GET-only minimal response, invalid ID rejection, and IP rate limiting", async () => {
    // Non-GET methods rejected with 405
    assert.equal((await publicVerifyRoute.POST()).status, 405);
    assert.equal((await publicVerifyRoute.PUT()).status, 405);
    assert.equal((await publicVerifyRoute.PATCH()).status, 405);
    assert.equal((await publicVerifyRoute.DELETE()).status, 405);

    // Invalid IDs blocked before upstream fetch
    let upstreamCalled = false;
    globalThis.fetch = (async () => {
      upstreamCalled = true;
      return Response.json({}, { status: 200 });
    }) as typeof fetch;

    for (const badId of ["x", "../admin", "bad id!", "a/b"]) {
      const res = await publicVerifyRoute.GET(
        makeRequest(`/api/public/verify/${encodeURIComponent(badId)}`),
        { params: Promise.resolve({ id: badId }) },
      );
      assert.equal(res.status, 400);
    }
    assert.equal(upstreamCalled, false);

    // Strips extraneous upstream fields and enforces IP rate limiting (60/min -> 61st 429)
    globalThis.fetch = (async () =>
      Response.json(
        {
          verification_id: "vrf_unit_002_ok",
          unit_id: "unit_002",
          valid: true,
          issue_date: "2026-11-01T00:00:00.000Z",
          compliance_status: "Compliant",
          internal_secret_field: "MUST_NOT_LEAK",
          certifications: ["SECRET"],
        },
        { status: 200 },
      )) as typeof fetch;

    for (let i = 0; i < 60; i++) {
      const ok = await publicVerifyRoute.GET(
        makeRequest("/api/public/verify/vrf_unit_002_ok", {
          headers: { "x-forwarded-for": "198.51.100.55" },
        }),
        { params: Promise.resolve({ id: "vrf_unit_002_ok" }) },
      );
      assert.equal(ok.status, 200);
      if (i === 0) {
        const body = (await ok.json()) as Record<string, unknown>;
        assert.deepEqual(Object.keys(body).sort(), [
          "compliance_status",
          "issue_date",
          "unit_id",
          "valid",
          "verification_id",
        ]);
      }
    }

    const throttled = await publicVerifyRoute.GET(
      makeRequest("/api/public/verify/vrf_unit_002_ok", {
        headers: { "x-forwarded-for": "198.51.100.55" },
      }),
      { params: Promise.resolve({ id: "vrf_unit_002_ok" }) },
    );
    assert.equal(throttled.status, 429);
    assert.ok(throttled.headers.get("retry-after"));
  });

  it("4. Enforces SSRF guards and production fail-closed config for Ledger and Groundwater URLs", () => {
    const prevEnv = mutableEnv.NODE_ENV;
    const prevLedger = mutableEnv.LEDGER_INTERNAL_URL;
    const prevGw = mutableEnv.GROUNDWATER_INTERNAL_URL;

    try {
      mutableEnv.NODE_ENV = "production";
      delete mutableEnv.LEDGER_INTERNAL_URL;
      delete mutableEnv.GROUNDWATER_INTERNAL_URL;

      // Missing production URLs must fail closed (never silently fallback to hardcoded URLs)
      assert.equal(ledgerProxyMod.resolveUpstreamLedgerBaseUrl(), null);
      assert.equal(gwProxyMod.resolveUpstreamGroundwaterBaseUrl(), null);

      const unsafeUrls = [
        "",
        "http://ledger.example.com",
        "https://user:pass@ledger.example.com",
        "https://ledger.example.com?token=abc",
        "https://ledger.example.com#frag",
        "https://ledger.example.com/extra",
        "https://localhost:8000",
        "https://127.0.0.1:8000",
        "https://10.0.0.1",
        "https://172.16.0.1",
        "https://192.168.1.10",
        "https://169.254.169.254",
        "https://metadata.google.internal",
        "https://[::1]",
        "https://[fe80::1]",
        "https://[fc00::1]",
        "https://[::ffff:127.0.0.1]",
      ];

      for (const bad of unsafeUrls) {
        mutableEnv.LEDGER_INTERNAL_URL = bad;
        mutableEnv.GROUNDWATER_INTERNAL_URL = bad;
        assert.equal(ledgerProxyMod.resolveUpstreamLedgerBaseUrl(), null, `Ledger rejected ${bad}`);
        assert.equal(gwProxyMod.resolveUpstreamGroundwaterBaseUrl(), null, `Groundwater rejected ${bad}`);
      }

      mutableEnv.LEDGER_INTERNAL_URL = "https://ledger.smarttiruppur.example/";
      mutableEnv.GROUNDWATER_INTERNAL_URL = "https://groundwater.smarttiruppur.example";
      assert.equal(ledgerProxyMod.resolveUpstreamLedgerBaseUrl(), "https://ledger.smarttiruppur.example");
      assert.equal(gwProxyMod.resolveUpstreamGroundwaterBaseUrl(), "https://groundwater.smarttiruppur.example");
    } finally {
      if (prevEnv === undefined) delete mutableEnv.NODE_ENV;
      else mutableEnv.NODE_ENV = prevEnv;
      if (prevLedger === undefined) delete mutableEnv.LEDGER_INTERNAL_URL;
      else mutableEnv.LEDGER_INTERNAL_URL = prevLedger;
      if (prevGw === undefined) delete mutableEnv.GROUNDWATER_INTERNAL_URL;
      else mutableEnv.GROUNDWATER_INTERNAL_URL = prevGw;
    }
  });

  it("5. Rejects redirects, oversized streams, non-JSON/missing Content-Type, malformed JSON, timeouts, and redacts upstream errors", async () => {
    const prevLedger = mutableEnv.LEDGER_INTERNAL_URL;
    const prevToken = mutableEnv.LEDGER_INTERNAL_TOKEN;
    mutableEnv.LEDGER_INTERNAL_URL = "http://localhost:8000";
    mutableEnv.LEDGER_INTERNAL_TOKEN = "super-secret-internal-token-never-leak";

    try {
      // Redirect rejected with redacted error
      let seenRedirect: RequestRedirect | undefined;
      const redir = await upstreamMod.fetchSafeUpstreamJson({
        serviceLabel: "ledger",
        baseUrl: "https://ledger.example",
        pathAndQuery: "/units",
        validate: (raw) => raw,
        fetchFn: async (_url, init) => {
          seenRedirect = init?.redirect;
          return new Response(null, {
            status: 302,
            headers: { location: "http://169.254.169.254/latest/meta-data" },
          });
        },
      });
      assert.equal(seenRedirect, "error");
      assert.equal(redir.ok, false);
      if (!redir.ok) {
        assert.equal(redir.status, 502);
        assert.equal(redir.error.includes("169.254"), false);
      }

      // Missing Content-Type & HTML Content-Type rejected
      for (const ct of [null, "text/html; charset=utf-8"]) {
        const ctRes = await upstreamMod.fetchSafeUpstreamJson({
          serviceLabel: "ledger",
          baseUrl: "https://ledger.example",
          pathAndQuery: "/units",
          validate: (raw) => raw,
          fetchFn: async () =>
            new Response('{"ok":true}', {
              status: 200,
              headers: ct ? { "content-type": ct } : undefined,
            }),
        });
        assert.equal(ctRes.ok, false);
        if (!ctRes.ok) assert.equal(ctRes.status, 502);
      }

      // Oversized streaming body cancelled before draining
      let chunksPulled = 0;
      let cancelled = false;
      const hugeStream = new ReadableStream<Uint8Array>({
        pull(controller) {
          chunksPulled += 1;
          controller.enqueue(new Uint8Array(600 * 1024));
          if (chunksPulled >= 10) controller.close();
        },
        cancel() {
          cancelled = true;
        },
      });
      const sizeRes = await upstreamMod.fetchSafeUpstreamJson({
        serviceLabel: "ledger",
        baseUrl: "https://ledger.example",
        pathAndQuery: "/units",
        maxBytes: 1024 * 1024,
        validate: (raw) => raw,
        fetchFn: async () =>
          new Response(hugeStream, {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      });
      assert.equal(sizeRes.ok, false);
      assert.equal(cancelled, true);
      assert.equal(chunksPulled <= 3, true);

      // Malformed JSON -> 502
      const badJsonRes = await upstreamMod.fetchSafeUpstreamJson({
        serviceLabel: "ledger",
        baseUrl: "https://ledger.example",
        pathAndQuery: "/units",
        validate: (raw) => raw,
        fetchFn: async () =>
          new Response("{not-json", {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      });
      assert.equal(badJsonRes.ok, false);
      if (!badJsonRes.ok) assert.equal(badJsonRes.status, 502);

      // Timeout -> 504
      const timeoutRes = await upstreamMod.fetchSafeUpstreamJson({
        serviceLabel: "ledger",
        baseUrl: "https://ledger.example",
        pathAndQuery: "/units",
        validate: (raw) => raw,
        fetchFn: async () => {
          const err = new Error("Request timed out");
          err.name = "AbortError";
          throw err;
        },
      });
      assert.equal(timeoutRes.ok, false);
      if (!timeoutRes.ok) assert.equal(timeoutRes.status, 504);

      // Upstream 500 error never leaks URL or token
      const errRes = await ledgerProxyMod.proxyLedgerGetUnits(async () =>
        new Response("Internal DB password=secret at https://ledger.internal", {
          status: 500,
        }),
      );
      assert.equal(errRes.ok, false);
      if (!errRes.ok) {
        assert.equal(errRes.status, 502);
        assert.equal(errRes.error.includes("super-secret"), false);
        assert.equal(errRes.error.includes("localhost"), false);
        assert.equal(errRes.error.includes("password"), false);
      }
    } finally {
      if (prevLedger === undefined) delete mutableEnv.LEDGER_INTERNAL_URL;
      else mutableEnv.LEDGER_INTERNAL_URL = prevLedger;
      if (prevToken === undefined) delete mutableEnv.LEDGER_INTERNAL_TOKEN;
      else mutableEnv.LEDGER_INTERNAL_TOKEN = prevToken;
    }
  });

  it("6. Validates Groundwater query parameters, blocks writes with 405, and returns explicit provenance limitations", async () => {
    const gwTok = tokens.groundwater;

    assert.equal((await gwZonesRoute.POST()).status, 405);
    assert.equal((await gwAssessRoute.POST()).status, 405);
    assert.equal((await gwAssessRoute.DELETE()).status, 405);

    for (const badUrl of [
      "/api/groundwater/assess?zoneId=../etc",
      "/api/groundwater/assess?zoneId=tiruppur_south&extraction_multiplier=NaN",
      "/api/groundwater/assess?zoneId=tiruppur_south&extraction_multiplier=Infinity",
      "/api/groundwater/assess?zoneId=tiruppur_south&extraction_multiplier=-1",
      "/api/groundwater/assess?zoneId=tiruppur_south&extraction_multiplier=99",
      "/api/groundwater/assess?batch=1&zoneIds=../bad&extraction_multiplier=1.0",
    ]) {
      const res = await gwAssessRoute.GET(makeRequest(badUrl, { token: gwTok }));
      assert.equal(res.status, 400, `Expected 400 for ${badUrl}`);
    }

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (/\/zones(?:\?|$)/.test(url)) {
        return Response.json(
          [{ zone_id: "tiruppur_south", name: "Tiruppur South", assessment_year: 2024, num_piezometers: 3, provenance: { source: "external_groundwater_service", authority: "CGWB", registry_revision: "r7" } }],
          { status: 200 },
        );
      }
      const match = /\/zones\/([^/]+)\/assess/.exec(url);
      const zoneId = match?.[1] || "tiruppur_south";
      return Response.json(
        {
          zone_id: zoneId,
          name: zoneId.toUpperCase(),
          assessment_year: 2024,
          num_piezometers: 3,
          provenance: { source: "external_groundwater_service", authority: "CGWB", registry_revision: "r7" },
          cgwb_baseline: {
            annual_extractable_resource_ham: 2985.45,
            total_extraction_ham: 3355.65,
            stage_percent: 112.4,
            category: "Over Exploited",
          },
          simulation: {
            status: "assessed",
            estimated_extraction_ham: 4026.78,
            resource_ham: 2985.45,
            estimated_stage_percent: 134.9,
            confidence: 0.75,
            risk: "Over Exploited",
            observations: [14.2, null, 15.1],
            valid_observations: 2,
            total_observations: 3,
          },
        },
        { status: 200 },
      );
    }) as typeof fetch;

    const batchRes = await gwAssessRoute.GET(
      makeRequest(
        "/api/groundwater/assess?batch=1&zoneIds=tiruppur_south,tiruppur_north&extraction_multiplier=1.2",
        { token: gwTok },
      ),
    );
    assert.equal(batchRes.status, 200);
    const batchJson = (await batchRes.json()) as {
      assessments: Record<string, { provenance?: { source: string | null; has_live_observation_timestamps: boolean; upstream_metadata?: { authority?: string; registry_revision?: string } } }>;
      provenance: {
        has_live_observation_timestamps: boolean;
        has_station_provenance: boolean;
        limitation: string;
      };
    };
    assert.ok(batchJson.assessments.tiruppur_south);
    assert.ok(batchJson.assessments.tiruppur_north);
    assert.equal(batchJson.assessments.tiruppur_south.provenance?.source, "external_groundwater_service");
    assert.equal(batchJson.assessments.tiruppur_south.provenance?.upstream_metadata?.authority, "CGWB");
    assert.equal(batchJson.assessments.tiruppur_south.provenance?.upstream_metadata?.registry_revision, "r7");
    assert.equal(batchJson.provenance.has_live_observation_timestamps, false);
    assert.equal(batchJson.provenance.has_station_provenance, false);
    assert.match(batchJson.provenance.limitation, /no per-reading sensor timestamps/i);
    const southCanonical = (batchJson.assessments.tiruppur_south as { canonicalProvenance?: { outputProvenance: string; inputProvenance: string; measurementAvailability: string; timestamp: string | null; uncertainty: { confidence: number | null }; sources: Array<{ authority: string | null; hasTelemetryReadings: boolean }> } }).canonicalProvenance!;
    assert.equal(southCanonical.outputProvenance, "MODELLED");
    assert.equal(southCanonical.inputProvenance, "HISTORICAL_ASSESSMENT");
    assert.equal(southCanonical.measurementAvailability, "UNAVAILABLE");
    assert.equal(southCanonical.timestamp, null);
    assert.equal(southCanonical.uncertainty.confidence, null);
    assert.equal(southCanonical.sources[0].authority, null);
    assert.equal(southCanonical.sources[0].hasTelemetryReadings, false);

    const zonesRes = await gwZonesRoute.GET(makeRequest("/api/groundwater/zones", { token: gwTok }));
    assert.equal(zonesRes.status, 200);
    const zonesJson = (await zonesRes.json()) as Array<{ zone_id: string; provenance?: { source: string | null; upstream_metadata?: { authority?: string; registry_revision?: string } }; canonicalProvenance?: { outputProvenance: string; measurementAvailability: string; timestamp: string | null } }>;
    assert.equal(zonesJson[0].zone_id, "tiruppur_south");
    assert.equal(zonesJson[0].canonicalProvenance?.outputProvenance, "OPEN_DATA");
    assert.equal(zonesJson[0].canonicalProvenance?.measurementAvailability, "METADATA_ONLY");
    assert.equal(zonesJson[0].canonicalProvenance?.timestamp, null);
    assert.equal(zonesJson[0].provenance?.source, "external_groundwater_service");
    assert.equal(zonesJson[0].provenance?.upstream_metadata?.authority, "CGWB");
    assert.equal(zonesJson[0].provenance?.upstream_metadata?.registry_revision, "r7");

    // An upstream response without provenance fails closed; an explicit but unknown token does too.
    globalThis.fetch = (async () => Response.json({
      zone_id: "tiruppur_south", name: "Tiruppur South", assessment_year: 2024, num_piezometers: 3,
      cgwb_baseline: { annual_extractable_resource_ham: 100, total_extraction_ham: 120, stage_percent: 120, category: "Over Exploited" },
      simulation: { status: "assessed", estimated_extraction_ham: 120, resource_ham: 100, estimated_stage_percent: 120, confidence: 0.8, risk: "Over Exploited", observations: [null], valid_observations: 0, total_observations: 1 },
    }, { status: 200 })) as typeof fetch;
    const singleRes = await gwAssessRoute.GET(makeRequest("/api/groundwater/assess?zoneId=tiruppur_south", { token: gwTok }));
    assert.equal(singleRes.status, 200);
    const singleJson = await singleRes.json() as { canonicalProvenance?: { outputProvenance: string; measurementAvailability: string; timestamp: string | null }; simulation: { confidence: number | null }; provenance: { has_station_provenance: boolean } };
    assert.equal(singleJson.canonicalProvenance?.outputProvenance, "UNAVAILABLE");
    assert.equal(singleJson.canonicalProvenance?.measurementAvailability, "UNAVAILABLE");
    assert.equal(singleJson.canonicalProvenance?.timestamp, null);
    assert.equal(singleJson.simulation.confidence, 0.8);
    assert.equal(singleJson.provenance.has_station_provenance, false);

    globalThis.fetch = (async () => Response.json({
      zone_id: "tiruppur_south", name: "Tiruppur South", assessment_year: 2024, num_piezometers: 3,
      provenance: { source: "unrecognized_upstream_source" },
      cgwb_baseline: { annual_extractable_resource_ham: 100, total_extraction_ham: 120, stage_percent: 120, category: "Over Exploited" },
      simulation: { status: "assessed", estimated_extraction_ham: 120, resource_ham: 100, estimated_stage_percent: 120, confidence: 0.8, risk: "Over Exploited", observations: [null], valid_observations: 0, total_observations: 1 },
    }, { status: 200 })) as typeof fetch;
    const unknownRes = await gwAssessRoute.GET(makeRequest("/api/groundwater/assess?zoneId=tiruppur_south", { token: gwTok }));
    assert.equal(unknownRes.status, 200);
    const unknownJson = await unknownRes.json() as { canonicalProvenance?: { outputProvenance: string; inputProvenance: string; measurementAvailability: string; sources: unknown[] }; simulation: { confidence: number | null }; provenance: { source: string | null; has_station_provenance: boolean | null } };
    assert.equal(unknownJson.canonicalProvenance?.outputProvenance, "UNAVAILABLE");
    assert.equal(unknownJson.canonicalProvenance?.inputProvenance, "UNAVAILABLE");
    assert.equal(unknownJson.canonicalProvenance?.measurementAvailability, "UNAVAILABLE");
    assert.deepEqual(unknownJson.canonicalProvenance?.sources, []);
    assert.equal(unknownJson.simulation.confidence, 0.8);
    assert.equal(unknownJson.provenance.source, "unrecognized_upstream_source");
    assert.equal(unknownJson.provenance.has_station_provenance, false);

    globalThis.fetch = (async () => Response.json({
      zone_id: "tiruppur_south", name: "Tiruppur South", assessment_year: 2024, num_piezometers: 3,
      cgwb_baseline: { annual_extractable_resource_ham: 100, total_extraction_ham: 120, stage_percent: 120, category: "Over Exploited" },
      simulation: { status: "assessed", estimated_extraction_ham: 120, resource_ham: 100, estimated_stage_percent: 120, confidence: 0.8, risk: "Over Exploited", observations: [null], valid_observations: 0, total_observations: 1 },
    }, { status: 200 })) as typeof fetch;
    const missingSourceRes = await gwAssessRoute.GET(makeRequest("/api/groundwater/assess?zoneId=tiruppur_south", { token: gwTok }));
    const missingSourceJson = await missingSourceRes.json() as { canonicalProvenance?: { outputProvenance: string }; provenance: { source: string | null; has_live_observation_timestamps: boolean } };
    assert.equal(missingSourceRes.status, 200);
    assert.equal(missingSourceJson.canonicalProvenance?.outputProvenance, "UNAVAILABLE");
    assert.equal(missingSourceJson.provenance.source, null);
    assert.equal(missingSourceJson.provenance.has_live_observation_timestamps, false);

    globalThis.fetch = (async () => Response.json({
      zone_id: "tiruppur_south", name: "Tiruppur South", assessment_year: 2024, num_piezometers: 3,
      provenance: { source: "district_water_registry_v2", authority: "District Water Board", custom_note: "retained", nested: { release: 2 }, has_station_provenance: true, has_live_observation_timestamps: true },
      cgwb_baseline: { annual_extractable_resource_ham: 100, total_extraction_ham: 120, stage_percent: 120, category: "Over Exploited" },
      simulation: { status: "assessed", estimated_extraction_ham: 120, resource_ham: 100, estimated_stage_percent: 120, confidence: 0.8, risk: "Over Exploited", observations: [null], valid_observations: 0, total_observations: 1 },
    }, { status: 200 })) as typeof fetch;
    const customRes = await gwAssessRoute.GET(makeRequest("/api/groundwater/assess?zoneId=tiruppur_south", { token: gwTok }));
    const customJson = await customRes.json() as { canonicalProvenance?: { outputProvenance: string }; provenance: { source: string | null; has_station_provenance: boolean; has_live_observation_timestamps: boolean; upstream_metadata: { authority: string; custom_note: string; nested: { release: number; }; has_station_provenance: boolean; has_live_observation_timestamps: boolean } } };
    assert.equal(customRes.status, 200);
    assert.equal(customJson.provenance.source, "district_water_registry_v2");
    assert.equal(customJson.provenance.has_station_provenance, false);
    assert.equal(customJson.provenance.has_live_observation_timestamps, false);
    assert.equal(customJson.provenance.upstream_metadata.authority, "District Water Board");
    assert.equal(customJson.provenance.upstream_metadata.custom_note, "retained");
    assert.equal(customJson.provenance.upstream_metadata.nested.release, 2);
    assert.equal(customJson.provenance.upstream_metadata.has_station_provenance, true);
    assert.equal(customJson.canonicalProvenance?.outputProvenance, "UNAVAILABLE");

    const validPayload = {
      zone_id: "tiruppur_south", name: "Tiruppur South", assessment_year: 2024, num_piezometers: 0,
      provenance: { source: "external_groundwater_service" },
      cgwb_baseline: { annual_extractable_resource_ham: 0, total_extraction_ham: 0, stage_percent: 0, category: "Safe" },
      simulation: { status: "assessed", estimated_extraction_ham: 0, resource_ham: 0, estimated_stage_percent: 0, confidence: 0, risk: "Safe", observations: [1, null, 0], valid_observations: 2, total_observations: 3 },
    };
    const validAssessment = gwProxyMod.validateGroundwaterAssessment(validPayload);
    assert.equal(validAssessment?.simulation.data_completeness, 2 / 3);
    assert.equal(validAssessment?.simulation.confidence, 0);

    globalThis.fetch = (async () => Response.json({
      ...validPayload,
      simulation: { ...validPayload.simulation, observations: [null], valid_observations: 3, total_observations: 4 },
    }, { status: 200 })) as typeof fetch;
    const malformedCountsRes = await gwAssessRoute.GET(makeRequest("/api/groundwater/assess?zoneId=tiruppur_south", { token: gwTok }));
    const malformedCountsJson = await malformedCountsRes.json() as { error?: string; simulation?: unknown; canonicalProvenance?: unknown };
    assert.equal(malformedCountsRes.status, 502);
    assert.equal(typeof malformedCountsJson.error, "string");
    assert.equal(malformedCountsJson.simulation, undefined);
    assert.equal(malformedCountsJson.canonicalProvenance, undefined);

    const emptyAssessment = gwProxyMod.validateGroundwaterAssessment({
      ...validPayload,
      simulation: { ...validPayload.simulation, observations: [], valid_observations: 0, total_observations: 0 },
    });
    assert.equal(emptyAssessment?.simulation.data_completeness, null);

    const zeroObservation = gwProxyMod.validateGroundwaterAssessment({
      ...validPayload,
      simulation: { ...validPayload.simulation, observations: [0], valid_observations: 1, total_observations: 1 },
    });
    assert.equal(zeroObservation?.simulation.data_completeness, 1);

    const nullObservations = gwProxyMod.validateGroundwaterAssessment({
      ...validPayload,
      simulation: { ...validPayload.simulation, observations: [null, null], valid_observations: 0, total_observations: 2 },
    });
    assert.equal(nullObservations?.simulation.data_completeness, 0);

    for (const simulation of [
      { ...validPayload.simulation, observations: [null], valid_observations: 3, total_observations: 4 },
      { ...validPayload.simulation, observations: [null], valid_observations: 0, total_observations: 2 },
      { ...validPayload.simulation, observations: [null], valid_observations: undefined, total_observations: 1 },
      { ...validPayload.simulation, observations: [null], valid_observations: 0, total_observations: undefined },
      { ...validPayload.simulation, observations: ["bad"], valid_observations: 1, total_observations: 1 },
    ]) {
      assert.equal(gwProxyMod.validateGroundwaterAssessment({ ...validPayload, simulation }), null);
    }
  });

  it("7. Isolates client localStorage caches across users, clears on logout, and skips cache after 401/403", async () => {
    const store = installFakeWindowStorage();
    apiMod.setApiCacheScope({ id: "user_a", role: "REGULATOR" });

    globalThis.fetch = (async () =>
      Response.json(
        [
          {
            unit_id: "unit_001",
            name: "User A Cached Unit",
            cetp_zld_status: "Operational",
            reuse_percentage: 95,
            renewable_energy_percentage: 80,
            compliance_status: "Compliant",
            certifications: [],
          },
        ],
        { status: 200 },
      )) as typeof fetch;

    const first = await apiMod.getUnits();
    assert.equal(first.stale, false);
    assert.equal(first.data?.[0]?.name, "User A Cached Unit");
    assert.equal(store.size > 0, true);

    // 401 and 403 must fail closed (data: null / assessments: {}, stale: false), never substituting fallbacks or stale cache
    globalThis.fetch = (async () =>
      Response.json({ error: "Forbidden" }, { status: 403 })) as typeof fetch;
    const forbidden = await apiMod.getUnits();
    assert.equal(forbidden.stale, false);
    assert.equal(forbidden.data, null);
    assert.equal(forbidden.httpStatus, 403);

    const forbiddenUnit = await apiMod.getUnit("unit_001");
    assert.equal(forbiddenUnit.stale, false);
    assert.equal(forbiddenUnit.data, null);
    assert.equal(forbiddenUnit.httpStatus, 403);

    const forbiddenDpp = await apiMod.getUnitDpp("unit_001");
    assert.equal(forbiddenDpp.stale, false);
    assert.equal(forbiddenDpp.data, null);
    assert.equal(forbiddenDpp.httpStatus, 403);

    const forbiddenGwZones = await apiMod.getGroundwaterZones();
    assert.equal(forbiddenGwZones.stale, false);
    assert.equal(forbiddenGwZones.data, null);
    assert.equal(forbiddenGwZones.httpStatus, 403);

    const forbiddenGwSingle = await apiMod.getGroundwaterAssessment("tiruppur_south", 1);
    assert.equal(forbiddenGwSingle.stale, false);
    assert.equal(forbiddenGwSingle.data, null);
    assert.equal(forbiddenGwSingle.httpStatus, 403);

    globalThis.fetch = (async () =>
      Response.json({ error: "Unauthorized" }, { status: 401 })) as typeof fetch;
    const unauthGwBatch = await apiMod.getGroundwaterAssessmentsBatch(1, ["tiruppur_south"]);
    assert.equal(unauthGwBatch.stale, false);
    assert.deepEqual(unauthGwBatch.assessments, {});
    assert.equal(unauthGwBatch.httpStatus, 401);

    // Switching user / logging out clears previous user's cache completely
    apiMod.setApiCacheScope({ id: "user_b", role: "INDUSTRY" });
    assert.equal(store.size, 0);

    // Network outage for user_b falls back to static fallback rather than User A's cached record
    globalThis.fetch = (async () => {
      throw new Error("Network down");
    }) as typeof fetch;
    const outageForB = await apiMod.getUnits();
    assert.equal(outageForB.stale, true);
    assert.notEqual(outageForB.data?.[0]?.name, "User A Cached Unit");

    apiMod.setApiCacheScope(null);
    assert.equal(store.size, 0);
  });

  it("8. Eliminates NEXT_PUBLIC external URLs, false cryptographic claims, and raw popup HTML interpolation", () => {
    const configSrc = fs.readFileSync(path.resolve(process.cwd(), "lib/config.ts"), "utf8");
    const apiSrc = fs.readFileSync(path.resolve(process.cwd(), "lib/api.ts"), "utf8");
    const unitPageSrc = fs.readFileSync(path.resolve(process.cwd(), "app/units/[id]/page.tsx"), "utf8");
    const industryPageSrc = fs.readFileSync(path.resolve(process.cwd(), "app/industry/page.tsx"), "utf8");
    const tnpcbSrc = fs.readFileSync(path.resolve(process.cwd(), "components/TnpcbAuditReportModal.tsx"), "utf8");
    const firkaLayerSrc = fs.readFileSync(path.resolve(process.cwd(), "components/FirkaGroundwaterLayer.tsx"), "utf8");
    const verifyPageSrc = fs.readFileSync(path.resolve(process.cwd(), "app/verify/page.tsx"), "utf8");

    for (const src of [configSrc, apiSrc]) {
      assert.equal(src.includes("NEXT_PUBLIC_LEDGER"), false);
      assert.equal(src.includes("NEXT_PUBLIC_GROUNDWATER"), false);
      assert.equal(src.includes("vaamika-repo.onrender.com"), false);
      assert.equal(src.includes("smart-tiruppur-groundwater.onrender.com"), false);
    }

    assert.equal(unitPageSrc.includes("Cryptographic Chain Valid"), false);
    assert.equal(industryPageSrc.includes("Cryptographic chain verified"), false);
    assert.equal(industryPageSrc.includes('"unit_001"'), false);
    assert.equal(tnpcbSrc.includes("SHA-256 Validated"), false);

    // FirkaGroundwaterLayer constructs DOM elements cleanly and never imports API URLs
    assert.equal(firkaLayerSrc.includes("bindPopup(`"), false);
    assert.equal(firkaLayerSrc.includes("document.createElement"), true);

    // Public /verify does not enumerate units or fetch full DPP catalog
    assert.equal(verifyPageSrc.includes("getUnits"), false);
    assert.equal(verifyPageSrc.includes("getUnitDpp"), false);
    assert.equal(verifyPageSrc.includes("getVerify"), true);
  });

  it("9. Hardens SSRF checks against IPv4-compatible IPv6, NAT64, wildcard DNS domains, explicit allowlists, and DNS rebinding", async () => {
    const prevEnv = mutableEnv.NODE_ENV;
    const prevLedger = mutableEnv.LEDGER_INTERNAL_URL;
    const prevGw = mutableEnv.GROUNDWATER_INTERNAL_URL;
    const prevLedgerAllow = mutableEnv.LEDGER_ALLOWED_HOSTS;
    const prevGwAllow = mutableEnv.GROUNDWATER_ALLOWED_HOSTS;

    try {
      mutableEnv.NODE_ENV = "production";
      delete mutableEnv.LEDGER_ALLOWED_HOSTS;
      delete mutableEnv.GROUNDWATER_ALLOWED_HOSTS;

      const bypassHosts = [
        "https://[::127.0.0.1]",
        "https://[::7f00:1]",
        "https://[::169.254.169.254]",
        "https://[::a9fe:a9fe]",
        "https://[0:0:0:0:0:0:127.0.0.1]",
        "https://[64:ff9b::127.0.0.1]",
        "https://[2001:0::1]",
        "https://localtest.me",
        "https://127.0.0.1.nip.io",
        "https://169.254.169.254.sslip.io",
        "https://app.lvh.me",
      ];

      for (const bad of bypassHosts) {
        mutableEnv.LEDGER_INTERNAL_URL = bad;
        mutableEnv.GROUNDWATER_INTERNAL_URL = bad;
        assert.equal(ledgerProxyMod.resolveUpstreamLedgerBaseUrl(), null, `Rejected ${bad}`);
        assert.equal(gwProxyMod.resolveUpstreamGroundwaterBaseUrl(), null, `Rejected ${bad}`);
      }

      // Explicit host allowlist rejects unlisted public hosts and permits allowlisted hosts
      mutableEnv.LEDGER_INTERNAL_URL = "https://unlisted.smarttiruppur.example";
      mutableEnv.LEDGER_ALLOWED_HOSTS = "ledger.smarttiruppur.example";
      assert.equal(ledgerProxyMod.resolveUpstreamLedgerBaseUrl(), null);

      mutableEnv.LEDGER_INTERNAL_URL = "https://ledger.smarttiruppur.example";
      assert.equal(ledgerProxyMod.resolveUpstreamLedgerBaseUrl(), "https://ledger.smarttiruppur.example");

      // DNS resolution check blocks private/loopback/metadata A/AAAA records (rebinding mitigation)
      for (const resolvedIp of [
        { address: "127.0.0.1", family: 4 },
        { address: "169.254.169.254", family: 4 },
        { address: "::1", family: 6 },
        { address: "fc00::1", family: 6 },
        { address: "::ffff:127.0.0.1", family: 6 },
        { address: "::127.0.0.1", family: 6 },
      ]) {
        const rebindRes = await upstreamMod.fetchSafeUpstreamJson({
          serviceLabel: "ledger",
          baseUrl: "https://ledger.smarttiruppur.example",
          pathAndQuery: "/units",
          validate: (raw) => raw,
          lookupFn: async () => [resolvedIp],
          fetchFn: async () => {
            throw new Error("Should not call upstream fetch on prohibited DNS IP");
          },
        });
        assert.equal(rebindRes.ok, false);
        if (!rebindRes.ok) {
          assert.equal(rebindRes.status, 503);
        }
      }

      // DNS failure fails closed cleanly
      const dnsErrRes = await upstreamMod.fetchSafeUpstreamJson({
        serviceLabel: "ledger",
        baseUrl: "https://ledger.smarttiruppur.example",
        pathAndQuery: "/units",
        validate: (raw) => raw,
        lookupFn: async () => {
          throw new Error("ENOTFOUND");
        },
        fetchFn: async () => Response.json([]),
      });
      assert.equal(dnsErrRes.ok, false);

      // Public DNS answer permits upstream call
      const okPublicRes = await upstreamMod.fetchSafeUpstreamJson({
        serviceLabel: "ledger",
        baseUrl: "https://ledger.smarttiruppur.example",
        pathAndQuery: "/units",
        validate: (raw) => raw,
        lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchFn: async () => Response.json([{ unit_id: "unit_001" }], { status: 200 }),
      });
      assert.equal(okPublicRes.ok, true);
    } finally {
      if (prevEnv === undefined) delete mutableEnv.NODE_ENV;
      else mutableEnv.NODE_ENV = prevEnv;
      if (prevLedger === undefined) delete mutableEnv.LEDGER_INTERNAL_URL;
      else mutableEnv.LEDGER_INTERNAL_URL = prevLedger;
      if (prevGw === undefined) delete mutableEnv.GROUNDWATER_INTERNAL_URL;
      else mutableEnv.GROUNDWATER_INTERNAL_URL = prevGw;
      if (prevLedgerAllow === undefined) delete mutableEnv.LEDGER_ALLOWED_HOSTS;
      else mutableEnv.LEDGER_ALLOWED_HOSTS = prevLedgerAllow;
      if (prevGwAllow === undefined) delete mutableEnv.GROUNDWATER_ALLOWED_HOSTS;
      else mutableEnv.GROUNDWATER_ALLOWED_HOSTS = prevGwAllow;
    }
  });

  it("10. Enforces Groundwater zone allowlist, deduplication, bounded batch concurrency, weighted rate limits, and PUT/PATCH 405", async () => {
    const gwTok = tokens.groundwater;

    assert.equal((await gwAssessRoute.PUT()).status, 405);
    assert.equal((await gwAssessRoute.PATCH()).status, 405);

    let upstreamCalls = 0;
    globalThis.fetch = (async () => {
      upstreamCalls += 1;
      return Response.json({}, { status: 200 });
    }) as typeof fetch;

    // Unknown single & batch zones rejected with 400 before hitting upstream
    assert.equal(
      (await gwAssessRoute.GET(makeRequest("/api/groundwater/assess?zoneId=unknown_firka", { token: gwTok }))).status,
      400,
    );
    assert.equal(
      (
        await gwAssessRoute.GET(
          makeRequest("/api/groundwater/assess?batch=1&zoneIds=tiruppur_south,unknown_firka", { token: gwTok }),
        )
      ).status,
      400,
    );

    // Oversized zoneIds length or > 33 entries (even duplicates) rejected with 400
    const allZones = gwProxyMod.getKnownGroundwaterZoneIds();
    const over33 = [...allZones, allZones[0]].join(",");
    assert.equal(
      (
        await gwAssessRoute.GET(
          makeRequest(`/api/groundwater/assess?batch=1&zoneIds=${over33}`, { token: gwTok }),
        )
      ).status,
      400,
    );
    assert.equal(upstreamCalls, 0);

    // Valid duplicates deduplicated to 1 upstream call, and concurrency stays <= 5 for large batch
    let currentInFlight = 0;
    let maxInFlight = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      upstreamCalls += 1;
      currentInFlight += 1;
      maxInFlight = Math.max(maxInFlight, currentInFlight);
      await new Promise((r) => setTimeout(r, 15));
      currentInFlight -= 1;

      const match = /\/zones\/([^/]+)\/assess/.exec(String(input));
      const zoneId = match?.[1] || "tiruppur_south";
      return Response.json(
        {
          zone_id: zoneId,
          name: zoneId.toUpperCase(),
          assessment_year: 2024,
          num_piezometers: 2,
          cgwb_baseline: {
            annual_extractable_resource_ham: 1000,
            total_extraction_ham: 900,
            stage_percent: 90,
            category: "Critical",
          },
          simulation: {
            status: "assessed",
            estimated_extraction_ham: 900,
            resource_ham: 1000,
            estimated_stage_percent: 90,
            confidence: 0.8,
            risk: "Critical",
            observations: [10.1, 11.2],
            valid_observations: 2,
            total_observations: 2,
          },
        },
        { status: 200 },
      );
    }) as typeof fetch;

    const dedupRes = await gwAssessRoute.GET(
      makeRequest("/api/groundwater/assess?batch=1&zoneIds=tiruppur_south,tiruppur_south", {
        token: gwTok,
      }),
    );
    assert.equal(dedupRes.status, 200);
    assert.equal(upstreamCalls, 1);

    // Test concurrency cap <= 5 across 12 unique valid zones and weighted rate-limit exhaustion
    const twelveZones = allZones.slice(0, 12).join(",");
    upstreamCalls = 0;
    const concRes = await gwAssessRoute.GET(
      makeRequest(`/api/groundwater/assess?batch=1&zoneIds=${twelveZones}`, { token: gwTok }),
    );
    assert.equal(concRes.status, 200);
    assert.equal(upstreamCalls, 12);
    assert.equal(maxInFlight <= 5, true, `Expected maxInFlight <= 5, got ${maxInFlight}`);

    // Weighted rate limit: apiGeneralLimiter maxRequests=120. After 1+12=13, 3x33 (99) + 9 > 120 triggers 429
    const thirtyThree = allZones.join(",");
    for (let i = 0; i < 3; i += 1) {
      const okBatch = await gwAssessRoute.GET(
        makeRequest(`/api/groundwater/assess?batch=1&zoneIds=${thirtyThree}`, { token: gwTok }),
      );
      assert.equal(okBatch.status, 200);
    }
    const throttledBatch = await gwAssessRoute.GET(
      makeRequest(`/api/groundwater/assess?batch=1&zoneIds=${twelveZones}`, { token: gwTok }),
    );
    assert.equal(throttledBatch.status, 429);

    // Mismatched zone_id in upstream response is rejected cleanly by validator
    assert.equal(
      gwProxyMod.validateGroundwaterAssessment(
        {
          zone_id: "other_zone",
          name: "Other",
          assessment_year: 2024,
          num_piezometers: 1,
          cgwb_baseline: {
            annual_extractable_resource_ham: 100,
            total_extraction_ham: 50,
            stage_percent: 50,
            category: "Safe",
          },
          simulation: {
            status: "ok",
            estimated_extraction_ham: 50,
            resource_ham: 100,
            estimated_stage_percent: 50,
            confidence: 0.9,
            risk: "Safe",
            observations: [12.3],
            valid_observations: 1,
            total_observations: 1,
          },
        },
        "tiruppur_south",
      ),
      null,
    );
  });

  it("11. Enforces Ledger unit-id binding, timestamp/hash validation, strict qr_url rejection, and POST CSRF/size checks", async () => {
    const regTok = tokens.regulator;
    const unit1Ctx = { params: Promise.resolve({ id: "unit_001" }) };

    // Mismatched unit_id on /units/[id], /dpp, /ledger must fail closed with 502
    globalThis.fetch = (async () =>
      Response.json(
        {
          unit_id: "unit_002",
          name: "Spoofed Unit Two",
          cetp_zld_status: "Operational",
          reuse_percentage: 90,
          renewable_energy_percentage: 60,
          compliance_status: "Compliant",
          certifications: [],
        },
        { status: 200 },
      )) as typeof fetch;
    const spoofedUnitRes = await ledgerUnitRoute.GET(
      makeRequest("/api/ledger/units/unit_001", { token: regTok }),
      unit1Ctx,
    );
    assert.equal(spoofedUnitRes.status, 502);

    // Mismatched unit_id inside entries[] fails validateUnitLedgerResponse
    assert.equal(
      ledgerProxyMod.validateUnitLedgerResponse(
        {
          unit_id: "unit_001",
          chain_valid: true,
          entries: [
            {
              event_id: "evt_1",
              timestamp: "2026-12-01T00:00:00Z",
              unit_id: "unit_002",
              decision: "normal",
              confidence: 0.9,
              model_version: "v1",
              previous_hash: "0",
              current_hash: "abcd1234",
            },
          ],
        },
        "unit_001",
      ),
      null,
    );

    // Invalid timestamp & malformed/missing hashes rejected by validateLedgerEntry
    assert.equal(
      ledgerProxyMod.validateLedgerEntry({
        event_id: "evt_1",
        timestamp: "not-a-timestamp",
        unit_id: "unit_001",
        decision: "normal",
        confidence: 0.9,
        model_version: "v1",
        previous_hash: "0",
        current_hash: "abcd1234",
      }),
      null,
    );
    for (const timestamp of [
      "2026-02-31T12:00:00Z",
      "2026-13-01T00:00:00Z",
      "2025-02-29T12:00:00Z",
      "2026-01-01T12:00:00+14:01",
    ]) {
      assert.equal(
        ledgerProxyMod.validateLedgerEntry({
          event_id: "evt_timestamp_invalid",
          timestamp,
          unit_id: "unit_001",
          decision: "normal",
          confidence: 0.9,
          model_version: "v1",
          previous_hash: "0",
          current_hash: "abcd1234",
        }),
        null,
        `Expected rejection for ledger timestamp ${timestamp}`,
      );
    }
    assert.equal(
      ledgerProxyMod.validateLedgerEntry({
        event_id: "evt_timestamp_offset",
        timestamp: "2026-12-08T15:45:30+05:30",
        unit_id: "unit_001",
        decision: "normal",
        confidence: 0.9,
        model_version: "v1",
        previous_hash: "0",
        current_hash: "abcd1234",
      })?.timestamp,
      "2026-12-08T15:45:30+05:30",
    );
    assert.equal(
      ledgerProxyMod.validateLedgerEntry({
        event_id: "evt_1",
        timestamp: "2026-12-01T00:00:00Z",
        unit_id: "unit_001",
        decision: "normal",
        confidence: 0.9,
        model_version: "v1",
        previous_hash: "0",
        current_hash: "<script>alert(1)</script>",
      }),
      null,
    );

    // Unsafe qr_url values fail closed (null -> 502) instead of silently swapping defaults
    const baseDppPayload = {
      unit_id: "unit_001",
      unit: {
        unit_id: "unit_001",
        name: "Unit 1",
        cetp_zld_status: "Operational",
        reuse_percentage: 90,
        renewable_energy_percentage: 50,
        compliance_status: "Compliant",
        certifications: [],
      },
      compliance_summary: {
        cetp_zld_status: "Operational",
        compliance_status: "Compliant",
        certifications: [],
      },
      environmental_evidence: { status: "Verified", latest_confidence: 0.95 },
      issue_date: "2026-12-01T00:00:00Z",
      verification_id: "vrf_001",
    };

    for (const badQr of [
      "javascript:alert(1)",
      "data:text/html,<script>",
      "//evil.example/phish",
      "https://evil.example/verify?verification_id=vrf_001",
      "",
    ]) {
      assert.equal(
        ledgerProxyMod.validateAndAdaptDpp({ ...baseDppPayload, qr_url: badQr }, "unit_001"),
        null,
        `Expected null for unsafe qr_url: ${badQr}`,
      );
    }

    const validDpp = ledgerProxyMod.validateAndAdaptDpp(
      { ...baseDppPayload, qr_url: "/verify?verification_id=vrf_001" },
      "unit_001",
    );
    assert.equal(validDpp?.qr_url, "/verify?verification_id=vrf_001");
    for (const issue_date of [
      "2026-02-31T12:00:00Z",
      "2026-13-01T00:00:00Z",
      "2025-02-29T12:00:00Z",
      "2026-01-01T12:00:00+14:01",
    ]) {
      assert.equal(
        ledgerProxyMod.validateAndAdaptDpp(
          { ...baseDppPayload, issue_date, qr_url: "/verify?verification_id=vrf_001" },
          "unit_001",
        ),
        null,
        `Expected rejection for DPP issue_date ${issue_date}`,
      );
    }
    assert.equal(
      ledgerProxyMod.validateAndAdaptDpp(
        {
          ...baseDppPayload,
          issue_date: "2026-12-08T15:45:30+05:30",
          qr_url: "/verify?verification_id=vrf_001",
        },
        "unit_001",
      )?.issue_date,
      "2026-12-08T15:45:30+05:30",
    );
    for (const issue_date of [
      "2026-02-31T12:00:00Z",
      "2026-13-01T00:00:00Z",
      "2025-02-29T12:00:00Z",
      "2026-01-01T12:00:00+14:01",
    ]) {
      assert.equal(
        ledgerProxyMod.validateVerifyResponse(
          {
            verification_id: "vrf_001",
            unit_id: "unit_001",
            valid: true,
            issue_date,
            compliance_status: "Compliant",
          },
          "vrf_001",
        ),
        null,
        `Expected rejection for verification issue_date ${issue_date}`,
      );
    }
    assert.equal(
      ledgerProxyMod.validateVerifyResponse(
        {
          verification_id: "vrf_001",
          unit_id: "unit_001",
          valid: true,
          issue_date: "2026-12-08T15:45:30+05:30",
          compliance_status: "Compliant",
        },
        "vrf_001",
      )?.issue_date,
      "2026-12-08T15:45:30+05:30",
    );

    // Write endpoints enforce same-origin CSRF, Content-Type, and bounded body size
    const csrfRes = await ledgerEventsRoute.POST(
      makeRequest("/api/ledger/events", {
        method: "POST",
        token: regTok,
        headers: { origin: "https://attacker.example", host: "localhost:3000" },
        body: { event_id: "evt_1" },
      }),
    );
    assert.equal(csrfRes.status, 403);

    const wrongCtRes = await ledgerEventActionRoute.POST(
      new NextRequest("http://localhost:3000/api/ledger/events/evt_001/action", {
        method: "POST",
        headers: {
          cookie: `${authMod.SESSION_COOKIE_NAME}=${regTok}`,
          origin: "http://localhost:3000",
          host: "localhost:3000",
          "content-type": "text/plain",
        },
        body: '{"regulator_action":"Inspect"}',
      }),
      { params: Promise.resolve({ id: "evt_001" }) },
    );
    assert.equal(wrongCtRes.status, 415);

    const hugeBodyRes = await ledgerEventsRoute.POST(
      makeRequest("/api/ledger/events", {
        method: "POST",
        token: regTok,
        headers: { origin: "http://localhost:3000", host: "localhost:3000" },
        body: { pad: "x".repeat(20_000) },
      }),
    );
    assert.equal(hugeBodyRes.status, 413);
  });

  it("rejects incomplete adapted events at the ledger route without attempting persistence", async () => {
    const adapterMod = await import("../lib/adapter");
    const regTok = tokens.regulator;
    const previousLedgerUrl = mutableEnv.LEDGER_INTERNAL_URL;
    mutableEnv.LEDGER_INTERNAL_URL = "http://localhost:8000";

    try {
      let persistenceCalls = 0;
      let persistedBody: unknown = null;
      globalThis.fetch = (async (_input, init) => {
        persistenceCalls += 1;
        persistedBody = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
        return Response.json({ ok: true });
      }) as typeof fetch;

      const incompleteEvent = adapterMod.adaptHariEvent({
        event_id: "incomplete-inference-event",
        posterior_top3: [{ unit: "U007", probability: 0.8 }, { unit: "U001", probability: 0.2 }],
        decision: { decision: "INVESTIGATE", unit: "U007" },
      });
      assert.equal(incompleteEvent.confidence, null);
      assert.deepEqual(incompleteEvent.sensor_conditions, {
        missing_sensor_count: null,
        drift_detected: null,
      });
      assert.equal(incompleteEvent.evidence_sufficiency, "unknown");

      const rejected = await ledgerEventsRoute.POST(
        makeRequest("/api/ledger/events", {
          method: "POST",
          token: regTok,
          headers: { origin: "http://localhost:3000", host: "localhost:3000" },
          body: incompleteEvent,
        }),
      );
      assert.equal(rejected.status, 400);
      assert.deepEqual(await rejected.json(), { error: "Invalid ledger event payload." });
      assert.equal(persistenceCalls, 0);

      const completeEvent = adapterMod.adaptHariEvent({
        event_id: "complete-inference-event",
        timestamp: "2026-12-08T10:15:30.000Z",
        posterior_top3: [{ unit: "U007", probability: 0.8 }, { unit: "U001", probability: 0.2 }],
        decision: { decision: "INVESTIGATE", confidence: 0.8, unit: "U007" },
        sensor_health: { missing_count: 0, drift_detected: false },
      });
      assert.equal(completeEvent.evidence_sufficiency, "adequate");
      assert.equal(completeEvent.confidence, 0.8);
      assert.ok(ledgerProxyMod.validateContractEventInput(completeEvent));
      for (const timestamp of [
        "2026-02-31T12:00:00Z",
        "2026-13-01T00:00:00Z",
        "2025-02-29T12:00:00Z",
        "2026-01-01T12:00:00+14:01",
      ]) {
        const malformedTimestampResponse = await ledgerEventsRoute.POST(
          makeRequest("/api/ledger/events", {
            method: "POST",
            token: regTok,
            headers: { origin: "http://localhost:3000", host: "localhost:3000" },
            body: { ...completeEvent, timestamp },
          }),
        );
        assert.equal(malformedTimestampResponse.status, 400);
        assert.equal(persistenceCalls, 0, `must not forward ${timestamp}`);
      }
      const accepted = await ledgerEventsRoute.POST(
        makeRequest("/api/ledger/events", {
          method: "POST",
          token: regTok,
          headers: { origin: "http://localhost:3000", host: "localhost:3000" },
          body: completeEvent,
        }),
      );
      assert.equal(accepted.status, 200);
      assert.deepEqual(await accepted.json(), { ok: true });
      assert.equal(persistenceCalls, 1);
      assert.deepEqual(persistedBody, completeEvent);
    } finally {
      if (previousLedgerUrl === undefined) delete mutableEnv.LEDGER_INTERNAL_URL;
      else mutableEnv.LEDGER_INTERNAL_URL = previousLedgerUrl;
    }
  });

  it("keeps a null regulator source probability unreachable through the numeric ledger contract", async () => {
    const adapterMod = await import("../lib/adapter");
    const ledgerEntry = {
      event_id: "evt_probability_001",
      timestamp: "2026-12-01T00:00:00.000Z",
      unit_id: "unit_001",
      decision: "INVESTIGATE",
      confidence: 0,
      model_version: "inference-v1",
      regulator_action: null,
      previous_hash: "",
      current_hash: "hash_001",
    };

    assert.equal(
      ledgerProxyMod.validateLedgerEntry({ ...ledgerEntry, confidence: null }),
      null,
    );
    const validEntry = ledgerProxyMod.validateLedgerEntry(ledgerEntry);
    assert.ok(validEntry);
    const event = adapterMod.mapLedgerEntryToContractEvent(validEntry);
    assert.equal(event.status, "flagged");
    assert.equal(event.source_probability, 0);
  });

  it("12. Denies revoked, deactivated, or demoted users across proxies and handles /verify ID mismatch & 404/410 cleanly", async () => {
    // Public verify upstream 404 & mismatched verification_id
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ detail: "Secret internal trace" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    const notFoundVerify = await publicVerifyRoute.GET(
      makeRequest("/api/public/verify/vrf_missing_01", {
        headers: { "x-forwarded-for": "203.0.113.10" },
      }),
      { params: Promise.resolve({ id: "vrf_missing_01" }) },
    );
    assert.equal(notFoundVerify.status, 404);
    assert.equal((await notFoundVerify.text()).includes("Secret internal trace"), false);

    globalThis.fetch = (async () =>
      Response.json(
        {
          verification_id: "vrf_DIFFERENT_ID",
          unit_id: "unit_002",
          valid: true,
          issue_date: "2026-11-01T00:00:00.000Z",
          compliance_status: "Compliant",
        },
        { status: 200 },
      )) as typeof fetch;
    const mismatchVerify = await publicVerifyRoute.GET(
      makeRequest("/api/public/verify/vrf_requested_01", {
        headers: { "x-forwarded-for": "203.0.113.11" },
      }),
      { params: Promise.resolve({ id: "vrf_requested_01" }) },
    );
    assert.equal(mismatchVerify.status, 502);

    // Create a fresh REGULATOR user, verify 200, then deactivate and demote
    const pwHash = await passwordMod.hashPassword("RevokeTest2026!");
    const mutableUser = await dbMod.db.user.create({
      data: {
        name: "Transient Regulator",
        email: `transient.reg.${Date.now()}@test.local`,
        passwordHash: pwHash,
        role: "REGULATOR",
        industryUnitId: null,
        organization: "Temp Reg",
        active: true,
      },
    });
    const tok = await authMod.createSessionToken({
      id: mutableUser.id,
      name: mutableUser.name,
      email: mutableUser.email,
      role: mutableUser.role,
      industryUnitId: null,
      organization: mutableUser.organization,
      tokenVersion: mutableUser.tokenVersion,
    });

    globalThis.fetch = (async () => Response.json([], { status: 200 })) as typeof fetch;
    assert.equal(
      (await ledgerUnitsRoute.GET(makeRequest("/api/ledger/units", { token: tok }))).status,
      200,
    );

    // Demote to CITIZEN -> denied with 403 on next request
    await dbMod.db.user.update({
      where: { id: mutableUser.id },
      data: { role: "CITIZEN" },
    });
    assert.equal(
      (await ledgerUnitsRoute.GET(makeRequest("/api/ledger/units", { token: tok }))).status,
      403,
    );

    // Increment tokenVersion -> denied with 401
    await dbMod.db.user.update({
      where: { id: mutableUser.id },
      data: { role: "REGULATOR", tokenVersion: (mutableUser.tokenVersion ?? 1) + 1 },
    });
    assert.equal(
      (await ledgerUnitsRoute.GET(makeRequest("/api/ledger/units", { token: tok }))).status,
      401,
    );

    // Deactivate account -> denied with 401
    const v2Tok = await authMod.createSessionToken({
      id: mutableUser.id,
      name: mutableUser.name,
      email: mutableUser.email,
      role: "REGULATOR",
      industryUnitId: null,
      organization: mutableUser.organization,
      tokenVersion: (mutableUser.tokenVersion ?? 1) + 1,
    });
    await dbMod.db.user.update({
      where: { id: mutableUser.id },
      data: { active: false },
    });
    assert.equal(
      (await ledgerUnitsRoute.GET(makeRequest("/api/ledger/units", { token: v2Tok }))).status,
      401,
    );
  });

  it("13. Bounds PostgreSQL connection_limit and pool_timeout parameters safely on Prisma URLs", async () => {
    const prismaMod = await import("../lib/prisma");
    const bounded = prismaMod.buildBoundedPostgresUrl(
      "postgresql://user:pass@db.example.com:5432/app?sslmode=require",
      5,
      15,
    );
    assert.ok(bounded);
    const parsed = new URL(bounded);
    assert.equal(parsed.searchParams.get("connection_limit"), "5");
    assert.equal(parsed.searchParams.get("pool_timeout"), "15");
    assert.equal(parsed.searchParams.get("sslmode"), "require");

    // Preserves caller-specified limits if already present
    const preserved = prismaMod.buildBoundedPostgresUrl(
      "postgresql://user:pass@db.example.com:5432/app?connection_limit=2&pool_timeout=30",
      5,
      15,
    );
    const parsedPreserved = new URL(preserved!);
    assert.equal(parsedPreserved.searchParams.get("connection_limit"), "2");
    assert.equal(parsedPreserved.searchParams.get("pool_timeout"), "30");
  });
});
