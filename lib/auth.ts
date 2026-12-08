import { cookies } from "next/headers";

export const SESSION_COOKIE_NAME = "smart_tiruppur_session";

export type RoleType =
  | "ADMIN"
  | "REGULATOR"
  | "INDUSTRY"
  | "GROUNDWATER_OFFICER"
  | "CITIZEN";

export interface UserSessionPayload {
  id: string;
  name: string;
  email: string;
  role: RoleType;
  industryUnitId: string | null;
  organization: string | null;
  tokenVersion: number;
  iat?: number;
  exp?: number;
}

const VALID_ROLES = new Set<RoleType>([
  "ADMIN",
  "REGULATOR",
  "INDUSTRY",
  "GROUNDWATER_OFFICER",
  "CITIZEN",
]);

export class AuthConfigError extends Error {
  constructor(message = "Server configuration error: JWT_SECRET environment variable is missing or empty.") {
    super(message);
    this.name = "AuthConfigError";
  }
}

const DISALLOWED_PLACEHOLDER_SECRETS = new Set([
  "your_jwt_secret_key_here",
  "changeme",
  "change-me",
  "secret",
]);

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (typeof secret !== "string" || secret.trim().length === 0) {
    throw new AuthConfigError();
  }
  const trimmed = secret.trim();
  if (DISALLOWED_PLACEHOLDER_SECRETS.has(trimmed.toLowerCase())) {
    throw new AuthConfigError(
      "Server configuration error: JWT_SECRET cannot use a placeholder or default value.",
    );
  }
  if (process.env.NODE_ENV === "production" && trimmed.length < 32) {
    throw new AuthConfigError(
      "Server configuration error: JWT_SECRET must be at least 32 characters in production.",
    );
  }
  return secret;
}

/** Preflight check ensuring JWT signing secret is configured before mutating state. */
export function assertJwtConfigured(): void {
  getJwtSecret();
}

/** Copy Uint8Array bytes into a dedicated ArrayBuffer (never SharedArrayBuffer) */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

/** Helper function to convert string to ArrayBuffer using Web Crypto-compatible UTF-8 encoding */
function getSecretBuffer(secret: string): ArrayBuffer {
  return toArrayBuffer(new TextEncoder().encode(secret));
}

/** Base64URL encode string or Uint8Array */
function base64urlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/** Base64URL decode string to Uint8Array */
function base64urlDecode(input: string): Uint8Array {
  if (!/^[A-Za-z0-9\-_]+$/.test(input) || input.length % 4 === 1) {
    throw new Error("Invalid base64url input");
  }
  let base64 = input.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4) {
    base64 += "=";
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Create HMAC SHA-256 JWT token using Web Crypto API */
export async function createSessionToken(
  payload: Omit<UserSessionPayload, "iat" | "exp" | "tokenVersion"> & {
    tokenVersion?: number;
  },
  expiresInSeconds = 60 * 60 * 24 * 7 // 7 days
): Promise<string> {
  const secret = getJwtSecret();
  const tokenVersion = payload.tokenVersion ?? 0;
  if (!Number.isInteger(tokenVersion) || tokenVersion < 0) {
    throw new Error("tokenVersion must be a non-negative integer.");
  }

  const now = Math.floor(Date.now() / 1000);
  const fullPayload: UserSessionPayload = {
    ...payload,
    tokenVersion,
    iat: now,
    exp: now + expiresInSeconds,
  };

  const header = { alg: "HS256", typ: "JWT" };
  const encodedHeader = base64urlEncode(JSON.stringify(header));
  const encodedPayload = base64urlEncode(JSON.stringify(fullPayload));

  const dataToSign = `${encodedHeader}.${encodedPayload}`;

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    getSecretBuffer(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signatureBuffer = await crypto.subtle.sign(
    "HMAC",
    cryptoKey,
    new TextEncoder().encode(dataToSign)
  );

  const encodedSignature = base64urlEncode(new Uint8Array(signatureBuffer));

  return `${dataToSign}.${encodedSignature}`;
}

/** Verify HMAC SHA-256 JWT token using Web Crypto API */
export async function verifySessionToken(
  token: string
): Promise<UserSessionPayload | null> {
  if (typeof token !== "string" || token.length === 0) {
    return null;
  }

  let secret: string;
  try {
    secret = getJwtSecret();
  } catch (err) {
    console.error(
      err instanceof Error
        ? err.message
        : "Server configuration error: JWT_SECRET is missing."
    );
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "[auth] Development hint: Configure a >= 32-character JWT_SECRET in .env.local to issue and verify sessions."
      );
    }
    return null;
  }

  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
      return null;
    }

    const [encodedHeader, encodedPayload, signature] = parts;

    const headerText = new TextDecoder().decode(base64urlDecode(encodedHeader));
    const header: unknown = JSON.parse(headerText);
    if (
      !isPlainObject(header) ||
      header.alg !== "HS256" ||
      (header.typ !== undefined && header.typ !== "JWT")
    ) {
      return null;
    }

    const dataToVerify = `${encodedHeader}.${encodedPayload}`;

    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      getSecretBuffer(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );

    const signatureBytes = base64urlDecode(signature);
    const sigBuffer = toArrayBuffer(signatureBytes);

    const isValid = await crypto.subtle.verify(
      "HMAC",
      cryptoKey,
      sigBuffer,
      toArrayBuffer(new TextEncoder().encode(dataToVerify))
    );

    if (!isValid) return null;

    const payloadText = new TextDecoder().decode(base64urlDecode(encodedPayload));
    const rawPayload: unknown = JSON.parse(payloadText);
    if (!isPlainObject(rawPayload)) {
      return null;
    }

    const { id, name, email, role, industryUnitId, organization, tokenVersion, iat, exp } = rawPayload;

    if (
      typeof id !== "string" ||
      id.trim().length === 0 ||
      typeof name !== "string" ||
      name.trim().length === 0 ||
      typeof email !== "string" ||
      email.trim().length === 0 ||
      typeof role !== "string" ||
      !VALID_ROLES.has(role as RoleType)
    ) {
      return null;
    }

    if (
      typeof tokenVersion !== "number" ||
      !Number.isInteger(tokenVersion) ||
      tokenVersion < 0
    ) {
      return null;
    }

    if (
      industryUnitId !== undefined &&
      industryUnitId !== null &&
      typeof industryUnitId !== "string"
    ) {
      return null;
    }

    if (
      organization !== undefined &&
      organization !== null &&
      typeof organization !== "string"
    ) {
      return null;
    }

    if (typeof exp !== "number" || !Number.isFinite(exp)) {
      return null;
    }

    if (iat !== undefined && (typeof iat !== "number" || !Number.isFinite(iat))) {
      return null;
    }

    const now = Math.floor(Date.now() / 1000);
    const maxTokenTtlSeconds = 60 * 60 * 24 * 30;
    const maxClockSkewSeconds = 300;

    if (exp <= now) {
      return null; // Expired
    }

    if (typeof iat === "number") {
      if (iat > now + maxClockSkewSeconds || exp <= iat || exp - iat > maxTokenTtlSeconds) {
        return null;
      }
    } else if (exp - now > maxTokenTtlSeconds) {
      return null;
    }

    return {
      id,
      name,
      email,
      role: role as RoleType,
      industryUnitId: (industryUnitId as string | null | undefined) ?? null,
      organization: (organization as string | null | undefined) ?? null,
      tokenVersion,
      ...(typeof iat === "number" ? { iat } : {}),
      exp,
    };
  } catch {
    return null;
  }
}

export interface SessionUserFields {
  id: string;
  name: string;
  email: string;
  role: RoleType;
  industryUnitId: string | null;
  organization: string | null;
  tokenVersion?: number;
}

export function buildSessionUserPayload(user: SessionUserFields) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    industryUnitId: user.industryUnitId ?? null,
    organization: user.organization ?? null,
  };
}

export function getSessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  };
}

export async function createAuthenticatedSession(user: SessionUserFields) {
  const userPayload = buildSessionUserPayload(user);
  const token = await createSessionToken({
    ...userPayload,
    tokenVersion: typeof user.tokenVersion === "number" ? user.tokenVersion : 0,
  });
  return {
    token,
    userPayload,
    cookieOptions: getSessionCookieOptions(),
  };
}

/** Get session user from Next.js server components or API routes */
export async function getCurrentUser(): Promise<UserSessionPayload | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!token) return null;
    return await verifySessionToken(token);
  } catch {
    return null;
  }
}
