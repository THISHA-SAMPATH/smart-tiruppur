import { NextResponse } from "next/server";
import {
  AuthConfigError,
  getCurrentUser,
  RoleType,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from "./auth";
import { DatabaseUnavailableError, db, type Role, type User } from "./db";
import {
  createSharedRateLimiter,
  RateLimitConfigError,
  type SharedRateLimiter,
} from "./rate-limit";

export interface AuthenticatedServerUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  industryUnitId: string | null;
  organization: string | null;
}

export const ALL_VALID_ROLES: readonly Role[] = [
  "ADMIN",
  "REGULATOR",
  "INDUSTRY",
  "GROUNDWATER_OFFICER",
  "CITIZEN",
];

// Shared PostgreSQL-backed rate limiters for API endpoints (resettable in non-prod tests)
export const loginIpLimiter = createSharedRateLimiter({
  scope: "login_ip",
  windowMs: 15 * 60 * 1000,
  maxRequests: 25,
});

export const registerIpLimiter = createSharedRateLimiter({
  scope: "register_ip",
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
});

export const loginAccountFailureLimiter = createSharedRateLimiter({
  scope: "login_acct",
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
});

export const loginGlobalEmailFailureLimiter = createSharedRateLimiter({
  scope: "login_email",
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
});

export const authMeLimiter = createSharedRateLimiter({
  scope: "auth_me",
  windowMs: 60 * 1000,
  maxRequests: 60,
});

export const authLogoutLimiter = createSharedRateLimiter({
  scope: "auth_logout",
  windowMs: 15 * 60 * 1000,
  maxRequests: 30,
});

export const citizenReportWriteLimiter = createSharedRateLimiter({
  scope: "citizen_report_write",
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
});

export const apiGeneralLimiter = createSharedRateLimiter({
  scope: "api_general",
  windowMs: 60 * 1000,
  maxRequests: 120,
});

export const publicVerifyIpLimiter = createSharedRateLimiter({
  scope: "public_verify_ip",
  windowMs: 60 * 1000,
  maxRequests: 60,
});

export async function clearAllRateLimitersForTest(): Promise<void> {
  await Promise.all([
    loginIpLimiter.clear(),
    registerIpLimiter.clear(),
    loginAccountFailureLimiter.clear(),
    loginGlobalEmailFailureLimiter.clear(),
    authMeLimiter.clear(),
    authLogoutLimiter.clear(),
    citizenReportWriteLimiter.clear(),
    apiGeneralLimiter.clear(),
    publicVerifyIpLimiter.clear(),
  ]);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function parseCookieToken(cookieHeader: string | null, cookieName: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    if (key === cookieName) {
      const value = part.slice(eqIndex + 1).trim();
      if (!value) return null;
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}

function extractCleanIp(rawHeader: string | null): string | null {
  if (!rawHeader) return null;
  const candidate = rawHeader.split(",")[0]?.trim().slice(0, 100) || "";
  if (!candidate || /\s/.test(candidate)) return null;
  return candidate;
}

/**
 * Extract client IP using strict deployment proxy rules:
 * - On Vercel (`VERCEL === "1"`): trust ONLY `x-vercel-forwarded-for`.
 * - Non-Vercel production: trust proxy headers ONLY when `TRUST_PROXY_HEADERS === "1"`.
 * - Non-production dev/tests: allow synthetic proxy headers for test harnesses.
 */
export function getClientIp(request: Request): string {
  if (process.env.VERCEL === "1") {
    return extractCleanIp(request.headers.get("x-vercel-forwarded-for")) ?? "unknown";
  }

  const canTrustProxyHeaders =
    process.env.TRUST_PROXY_HEADERS === "1" || process.env.NODE_ENV !== "production";
  if (!canTrustProxyHeaders) {
    return "unknown";
  }

  return (
    extractCleanIp(request.headers.get("x-vercel-forwarded-for")) ??
    extractCleanIp(request.headers.get("cf-connecting-ip")) ??
    extractCleanIp(request.headers.get("x-real-ip")) ??
    extractCleanIp(request.headers.get("x-forwarded-for")) ??
    "unknown"
  );
}

export function rateLimitExceededResponse(retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    { error: "Too many requests. Please try again later." },
    {
      status: 429,
      headers: { "Retry-After": String(Math.max(1, retryAfterSeconds)) },
    },
  );
}

export async function applyRateLimit(
  limiter: SharedRateLimiter,
  key: string,
  cost = 1,
): Promise<NextResponse | null> {
  try {
    const result = await limiter.consume(key, Date.now(), cost);
    if (!result.allowed) {
      return rateLimitExceededResponse(result.retryAfterSeconds);
    }
    return null;
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) {
      logServerError(`Rate limit check (${limiter.scope})`, error);
      return databaseUnavailableResponse();
    }
    logServerError(`Rate limit check (${limiter.scope})`, error);
    return databaseUnavailableResponse();
  }
}

/**
 * Defense-in-depth CSRF check for cookie-authenticated state-changing requests.
 * Rejects requests whose Origin header does not match the request Host.
 */
export function verifySameOrigin(request: Request): NextResponse | null {
  if (request.headers.get("sec-fetch-site")?.toLowerCase() === "cross-site") {
    return NextResponse.json(
      { error: "Forbidden: Cross-origin request rejected." },
      { status: 403 },
    );
  }

  const origin = request.headers.get("origin");
  if (!origin) return null;

  const expectedHost = (
    request.headers.get("x-forwarded-host") ||
    request.headers.get("host") ||
    ""
  )
    .split(",")[0]
    ?.trim()
    .toLowerCase();

  if (!expectedHost) {
    return null;
  }

  try {
    const originHost = new URL(origin).host.toLowerCase();
    if (originHost !== expectedHost) {
      return NextResponse.json(
        { error: "Forbidden: Cross-origin request rejected." },
        { status: 403 },
      );
    }
  } catch {
    return NextResponse.json(
      { error: "Forbidden: Invalid Origin header." },
      { status: 403 },
    );
  }

  return null;
}

/**
 * Authenticate an incoming API request using the signed session cookie and
 * re-validate active account status and current role against db.user.
 */
export async function authenticateRequest(
  request?: Request,
): Promise<AuthenticatedServerUser | null> {
  const headerToken = parseCookieToken(
    request?.headers.get("cookie") ?? null,
    SESSION_COOKIE_NAME,
  );

  const sessionUser = headerToken
    ? await verifySessionToken(headerToken)
    : request?.headers.get("cookie")
      ? null
      : await getCurrentUser();

  if (!sessionUser) {
    return null;
  }

  const dbUser = await db.user.findUnique({ where: { id: sessionUser.id } });
  if (!dbUser || !dbUser.active) {
    return null;
  }

  const currentTokenVersion =
    typeof dbUser.tokenVersion === "number" ? dbUser.tokenVersion : 0;
  if (sessionUser.tokenVersion !== currentTokenVersion) {
    return null;
  }

  return {
    id: dbUser.id,
    name: dbUser.name,
    email: dbUser.email,
    role: dbUser.role,
    industryUnitId: dbUser.industryUnitId,
    organization: dbUser.organization,
  };
}

/**
 * Enforce authentication (401) and optional role allowlist (403) server-side.
 */
export async function requireApiAuth(
  request: Request,
  allowedRoles?: readonly RoleType[],
): Promise<
  | { ok: true; user: AuthenticatedServerUser }
  | { ok: false; response: NextResponse }
> {
  let user: AuthenticatedServerUser | null;
  try {
    user = await authenticateRequest(request);
  } catch (err) {
    if (err instanceof DatabaseUnavailableError) {
      logServerError("requireApiAuth", err);
      return { ok: false, response: databaseUnavailableResponse() };
    }
    throw err;
  }
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: Insufficient permissions for this resource." },
        { status: 403 },
      ),
    };
  }

  return { ok: true, user };
}

/**
 * Parse and bound JSON request bodies safely, returning 400/413/415 instead
 * of unhandled 500 errors on malformed client input.
 */
export async function parseJsonBody(
  request: Request,
  maxBytes = 65_536,
): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; response: NextResponse }
> {
  const contentType = request.headers.get("content-type");
  if (contentType) {
    const normalized = contentType.toLowerCase();
    if (!normalized.includes("application/json")) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Unsupported Media Type: application/json is required." },
          { status: 415 },
        ),
      };
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Failed to read request body." },
        { status: 400 },
      ),
    };
  }

  if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Request body exceeds maximum allowed size." },
        { status: 413 },
      ),
    };
  }

  if (!rawText || rawText.trim().length === 0) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "JSON request body is required." },
        { status: 400 },
      ),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Malformed JSON request body." },
        { status: 400 },
      ),
    };
  }

  if (!isPlainRecord(parsed)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Request body must be a JSON object." },
        { status: 400 },
      ),
    };
  }

  return { ok: true, data: parsed };
}

export function sanitizeUser(user: User): Omit<User, "passwordHash" | "tokenVersion"> {
  const { passwordHash: _passwordHash, tokenVersion: _tokenVersion, ...safeUser } = user;
  return safeUser;
}

export function isValidEmailFormat(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function isValidIndustryUnitId(unitId: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/.test(unitId);
}

export function resolveRoleIndustryUnitAssignment(params: {
  targetRole: Role;
  providedIndustryUnitId: unknown;
  existingIndustryUnitId?: string | null;
  isRoleChangedFromIndustry?: boolean;
}): { ok: true; industryUnitId: string | null } | { ok: false; error: string } {
  const {
    targetRole,
    providedIndustryUnitId,
    existingIndustryUnitId = null,
    isRoleChangedFromIndustry = false,
  } = params;

  let normalizedUnitId: string | null | undefined;
  if (providedIndustryUnitId === undefined) {
    normalizedUnitId = undefined;
  } else if (providedIndustryUnitId === null) {
    normalizedUnitId = null;
  } else if (typeof providedIndustryUnitId === "string") {
    const trimmed = providedIndustryUnitId.trim();
    if (trimmed.length === 0) {
      normalizedUnitId = null;
    } else if (!isValidIndustryUnitId(trimmed)) {
      return {
        ok: false,
        error:
          "Invalid industryUnitId. Must be 2-64 alphanumeric characters, underscores, or hyphens.",
      };
    } else {
      normalizedUnitId = trimmed;
    }
  } else {
    return { ok: false, error: "Invalid industryUnitId." };
  }

  if (targetRole === "INDUSTRY") {
    const effectiveUnitId =
      normalizedUnitId !== undefined ? normalizedUnitId : existingIndustryUnitId;
    if (!effectiveUnitId || !isValidIndustryUnitId(effectiveUnitId)) {
      return {
        ok: false,
        error: "A valid industryUnitId is required for INDUSTRY users.",
      };
    }
    return { ok: true, industryUnitId: effectiveUnitId };
  }

  if (normalizedUnitId !== undefined && normalizedUnitId !== null) {
    return {
      ok: false,
      error: "industryUnitId may only be assigned when role is INDUSTRY.",
    };
  }

  if (normalizedUnitId === null || isRoleChangedFromIndustry) {
    return { ok: true, industryUnitId: null };
  }

  return { ok: true, industryUnitId: existingIndustryUnitId ?? null };
}

export function databaseUnavailableResponse(): NextResponse {
  return NextResponse.json(
    { error: "Database service is temporarily unavailable." },
    { status: 503 },
  );
}

export function logServerError(context: string, error: unknown): void {
  if (error instanceof Error) {
    console.error(`[${context}] ${error.name}: ${error.message.slice(0, 200)}`);
    if (process.env.NODE_ENV !== "production") {
      if (error instanceof RateLimitConfigError) {
        console.warn(
          `[${context}] Development hint: Configure a dedicated >= 32-character RATE_LIMIT_KEY_SECRET in .env.local (required when DATABASE_URL is set). Public callers intentionally receive HTTP 503.`,
        );
      } else if (error instanceof AuthConfigError) {
        console.warn(
          `[${context}] Development hint: Configure a >= 32-character JWT_SECRET (distinct from RATE_LIMIT_KEY_SECRET) in .env.local.`,
        );
      }
    }
    return;
  }
  console.error(`[${context}] Unexpected non-error failure.`);
}

