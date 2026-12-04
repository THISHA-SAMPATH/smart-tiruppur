import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, beforeEach, describe, it } from "node:test";
import { NextRequest } from "next/server";
import type { Role } from "../lib/db";

type AuthModule = typeof import("../lib/auth");
type DbModule = typeof import("../lib/db");
type PasswordModule = typeof import("../lib/password");
type SecurityModule = typeof import("../lib/api-security");
type RateLimitModule = typeof import("../lib/rate-limit");
type RedirectModule = typeof import("../lib/redirect");
type InferenceProxyModule = typeof import("../lib/inference-proxy");
type LoginRoute = typeof import("../app/api/auth/login/route");

let createSessionToken: AuthModule["createSessionToken"];
let verifySessionToken: AuthModule["verifySessionToken"];
let SESSION_COOKIE_NAME: AuthModule["SESSION_COOKIE_NAME"];
let db: DbModule["db"];
let hashPassword: PasswordModule["hashPassword"];
let security: SecurityModule;
let createRateLimiter: RateLimitModule["createRateLimiter"];
let sanitizeCallbackUrl: RedirectModule["sanitizeCallbackUrl"];
let handleInferenceProxy: InferenceProxyModule["handleInferenceProxy"];
let loginRoute: LoginRoute;

const TEST_JWT_SECRET = "test-jwt-secret-phase-0b4-at-least-32-chars!!";
const prevJwtSecret = process.env.JWT_SECRET;
const prevDbUrl = process.env.DATABASE_URL;

const tokens: Record<string, string> = {};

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
    headers.set("cookie", `${SESSION_COOKIE_NAME}=${options.token}`);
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

describe("Phase 0B.4 Inference Gateway, Session Lifecycle & Deployment Security", () => {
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

    ({ createSessionToken, verifySessionToken, SESSION_COOKIE_NAME } = await import(
      "../lib/auth"
    ));
    ({ db } = await import("../lib/db"));
    ({ hashPassword } = await import("../lib/password"));
    security = await import("../lib/api-security");
    ({ createRateLimiter } = await import("../lib/rate-limit"));
    ({ sanitizeCallbackUrl } = await import("../lib/redirect"));
    ({ handleInferenceProxy } = await import("../lib/inference-proxy"));
    loginRoute = await import("../app/api/auth/login/route");

    const passwordHash = await hashPassword("GatewayPass2026!");
    const roleSpecs: Array<{ key: string; email: string; role: Role }> = [
      { key: "regulator", email: "gw.reg@smarttiruppur.local", role: "REGULATOR" },
      { key: "citizen", email: "gw.cit@smarttiruppur.local", role: "CITIZEN" },
      { key: "industry", email: "gw.ind@smarttiruppur.local", role: "INDUSTRY" },
    ];

    for (const s of roleSpecs) {
      const user = await db.user.create({
        data: {
          name: `Test ${s.key}`,
          email: s.email,
          passwordHash,
          role: s.role,
          industryUnitId: s.role === "INDUSTRY" ? "unit_001" : null,
          organization: "Test",
          active: true,
        },
      });
      tokens[s.key] = await createSessionToken({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        industryUnitId: user.industryUnitId,
        organization: user.organization,
      });
    }
  });

  beforeEach(() => {
    security.loginIpLimiter.clear();
    security.loginAccountFailureLimiter.clear();
    security.loginGlobalEmailFailureLimiter.clear();
    security.apiGeneralLimiter.clear();
  });

  after(() => {
    if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwtSecret;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
  });

  it("1. Inference gateway rejects unauthenticated (401) and unauthorized roles (403)", async () => {
    let upstreamCalled = false;
    const mockFetch: typeof fetch = async () => {
      upstreamCalled = true;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const unauthReadings = await handleInferenceProxy(
      makeRequest("/api/inference/readings?sensor=S_A&interval=1"),
      ["readings"],
      mockFetch,
    );
    assert.equal(unauthReadings.status, 401);

    const unauthInfer = await handleInferenceProxy(
      makeRequest("/api/inference/infer", { method: "POST", body: { source_unit: "U001" } }),
      ["infer"],
      mockFetch,
    );
    assert.equal(unauthInfer.status, 401);

    for (const roleKey of ["citizen", "industry"]) {
      const forbiddenRes = await handleInferenceProxy(
        makeRequest("/api/inference/readings?sensor=S_A", { token: tokens[roleKey] }),
        ["readings"],
        mockFetch,
      );
      assert.equal(forbiddenRes.status, 403);
    }

    assert.equal(upstreamCalled, false);
  });

  it("2. Inference gateway enforces allowlisted endpoints (404), methods (405), and strict input validation (400)", async () => {
    let upstreamCalled = false;
    const mockFetch: typeof fetch = async () => {
      upstreamCalled = true;
      return new Response("{}", { status: 200 });
    };
    const token = tokens.regulator;

    for (const badSegments of [["docs"], ["openapi.json"], [".."], ["a", "b"], []]) {
      const res = await handleInferenceProxy(
        makeRequest("/api/inference/blocked", { token }),
        badSegments,
        mockFetch,
      );
      assert.equal(res.status, 404);
    }

    assert.equal(
      (
        await handleInferenceProxy(
          makeRequest("/api/inference/infer", { method: "GET", token }),
          ["infer"],
          mockFetch,
        )
      ).status,
      405,
    );
    assert.equal(
      (
        await handleInferenceProxy(
          makeRequest("/api/inference/readings", { method: "DELETE", token }),
          ["readings"],
          mockFetch,
        )
      ).status,
      405,
    );

    assert.equal(
      (
        await handleInferenceProxy(
          makeRequest("/api/inference/readings?sensor=../admin&interval=1", { token }),
          ["readings"],
          mockFetch,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await handleInferenceProxy(
          makeRequest("/api/inference/readings?sensor=S_A&interval=9999", { token }),
          ["readings"],
          mockFetch,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await handleInferenceProxy(
          makeRequest("/api/inference/infer", {
            method: "POST",
            token,
            body: { source_unit: "bad/unit" },
          }),
          ["infer"],
          mockFetch,
        )
      ).status,
      400,
    );

    // Cross-origin CSRF blocked on POST
    assert.equal(
      (
        await handleInferenceProxy(
          makeRequest("/api/inference/simulate_event", {
            method: "POST",
            token,
            headers: { host: "localhost:3000", origin: "https://evil.example" },
            body: {},
          }),
          ["simulate_event"],
          mockFetch,
        )
      ).status,
      403,
    );

    assert.equal(upstreamCalled, false);
  });

  it("3. Inference gateway succeeds safely for authorized users, strips auth cookies, and masks upstream failures", async () => {
    const token = tokens.regulator;
    let seenHeaders: Headers | null = null;

    const okRes = await handleInferenceProxy(
      makeRequest("/api/inference/infer", {
        method: "POST",
        token,
        headers: { authorization: "Bearer secret-should-not-forward" },
        body: { source_unit: "U007" },
      }),
      ["infer"],
      async (_url, init) => {
        seenHeaders = new Headers(init?.headers);
        return new Response(JSON.stringify({ event_id: "evt_1", status: "ok" }), { status: 200 });
      },
    );

    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("cache-control"), "no-store");
    assert.equal(seenHeaders!.get("cookie"), null);
    assert.equal(seenHeaders!.get("authorization"), null);

    // Upstream 500 -> generic 502 without leaking upstream text or internal URL
    const err500 = await handleInferenceProxy(
      makeRequest("/api/inference/readings?sensor=S_A", { token }),
      ["readings"],
      async () => new Response("Traceback: internal-secret-path", { status: 500 }),
    );
    assert.equal(err500.status, 502);
    const err500Json = await err500.json();
    assert.doesNotMatch(err500Json.error, /Traceback|internal-secret-path|localhost/);

    // Upstream malformed JSON -> 502
    const badJson = await handleInferenceProxy(
      makeRequest("/api/inference/readings?sensor=S_A", { token }),
      ["readings"],
      async () => new Response("<html>bad</html>", { status: 200 }),
    );
    assert.equal(badJson.status, 502);

    // Upstream >1MB payload -> 502
    const hugeRes = await handleInferenceProxy(
      makeRequest("/api/inference/readings?sensor=S_A", { token }),
      ["readings"],
      async () => new Response("x".repeat(1024 * 1024 + 64), { status: 200 }),
    );
    assert.equal(hugeRes.status, 502);
  });

  it("4. Rate limiting resists X-Forwarded-For spoofing and handles concurrent requests cleanly", async () => {
    const targetEmail = "gw.cit@smarttiruppur.local";

    // Simulate attacker rotating X-Forwarded-For IP on every request
    for (let i = 0; i < 10; i++) {
      const res = await loginRoute.POST(
        makeRequest("/api/auth/login", {
          method: "POST",
          headers: { "x-forwarded-for": `198.51.100.${i + 1}` },
          body: { email: targetEmail, password: "WrongPassword!" },
        }),
      );
      assert.equal(res.status, 401);
    }

    // 11th attempt from yet another spoofed IP still triggers global per-account 429 lockout
    const lockedRes = await loginRoute.POST(
      makeRequest("/api/auth/login", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.99" },
        body: { email: targetEmail, password: "GatewayPass2026!" },
      }),
    );
    assert.equal(lockedRes.status, 429);

    // Bounded concurrent rate-limiter check
    const limiter = createRateLimiter({ windowMs: 1000, maxRequests: 3, maxBuckets: 5 });
    const concurrent = await Promise.all(
      Array.from({ length: 6 }, () => Promise.resolve(limiter.consume("burst-key", 1000))),
    );
    assert.equal(concurrent.filter((r) => r.allowed).length, 3);
    assert.equal(concurrent.filter((r) => !r.allowed).length, 3);
    assert.equal(limiter.consume("burst-key", 2005).allowed, true);
  });

  it("5. JWT token bounds and login callbackUrl sanitization reject forged/open-redirect inputs", async () => {
    // Reject open redirects & protocol-relative / control-char / loop URLs
    assert.equal(sanitizeCallbackUrl("https://evil.example/phish"), "/dashboard");
    assert.equal(sanitizeCallbackUrl("//evil.example"), "/dashboard");
    assert.equal(sanitizeCallbackUrl("/\\evil.example"), "/dashboard");
    assert.equal(sanitizeCallbackUrl("javascript:alert(1)"), "/dashboard");
    assert.equal(sanitizeCallbackUrl("/login"), "/dashboard");
    assert.equal(sanitizeCallbackUrl("/regulator?view=alerts"), "/regulator?view=alerts");
    assert.equal(sanitizeCallbackUrl("/units/unit_001"), "/units/unit_001");

    // JWT with excessive lifetime (>30d) is rejected
    const oversizedTtlToken = await createSessionToken(
      {
        id: "usr_x",
        name: "Test",
        email: "x@smarttiruppur.local",
        role: "CITIZEN",
        industryUnitId: null,
        organization: null,
      },
      60 * 60 * 24 * 60, // 60 days
    );
    assert.equal(await verifySessionToken(oversizedTtlToken), null);

    // JWT with negative lifetime (exp <= iat) is rejected
    const invalidRangeToken = await createSessionToken(
      {
        id: "usr_x",
        name: "Test",
        email: "x@smarttiruppur.local",
        role: "CITIZEN",
        industryUnitId: null,
        organization: null,
      },
      -5,
    );
    assert.equal(await verifySessionToken(invalidRangeToken), null);
  });

  it("6. Next.js config removes open inference rewrite and configures security & no-store API headers", async () => {
    const dynamicImport = new Function("u", "return import(u)") as (
      u: string,
    ) => Promise<{
      default: {
        rewrites?: unknown;
        headers?: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>>;
      };
    }>;
    const mod = await dynamicImport(
      pathToFileURL(path.resolve(process.cwd(), "next.config.mjs")).href,
    );

    assert.equal(mod.default.rewrites, undefined, "Open /api/inference rewrite must be removed");
    assert.equal(typeof mod.default.headers, "function");

    const rules = await mod.default.headers!();
    const globalRule = rules.find((r) => r.source === "/(.*)");
    const apiRule = rules.find((r) => r.source === "/api/:path*");
    assert.ok(globalRule && apiRule);

    const headerMap = new Map(globalRule.headers.map((h) => [h.key, h.value]));
    assert.equal(headerMap.get("X-Content-Type-Options"), "nosniff");
    assert.equal(headerMap.get("X-Frame-Options"), "DENY");
    assert.equal(headerMap.get("Referrer-Policy"), "strict-origin-when-cross-origin");
    assert.match(headerMap.get("Content-Security-Policy") || "", /frame-ancestors 'none'/);

    const apiHeaderMap = new Map(apiRule.headers.map((h) => [h.key, h.value]));
    assert.match(apiHeaderMap.get("Cache-Control") || "", /no-store/);
  });
});
