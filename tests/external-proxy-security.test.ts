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
      const match = /\/zones\/([^/]+)\/assess/.exec(url);
      const zoneId = match?.[1] || "tiruppur_south";
      return Response.json(
        {
          zone_id: zoneId,
          name: zoneId.toUpperCase(),
          assessment_year: 2024,
          num_piezometers: 3,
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
      assessments: Record<string, { provenance?: { has_live_observation_timestamps: boolean } }>;
      provenance: {
        has_live_observation_timestamps: boolean;
        has_station_provenance: boolean;
        limitation: string;
      };
    };
    assert.ok(batchJson.assessments.tiruppur_south);
    assert.ok(batchJson.assessments.tiruppur_north);
    assert.equal(batchJson.provenance.has_live_observation_timestamps, false);
    assert.equal(batchJson.provenance.has_station_provenance, false);
    assert.match(batchJson.provenance.limitation, /without per-reading sensor timestamps/i);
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

    // 403 must NOT return cached data from localStorage
    globalThis.fetch = (async () =>
      Response.json({ error: "Forbidden" }, { status: 403 })) as typeof fetch;
    const forbidden = await apiMod.getUnits();
    assert.equal(forbidden.stale, true);
    assert.notEqual(forbidden.data?.[0]?.name, "User A Cached Unit");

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
});
