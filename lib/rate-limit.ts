import crypto from "node:crypto";
import {
  DatabaseUnavailableError,
  isDatabaseConfigured,
  isProductionRuntime,
  withTimeout,
} from "./db";
import { prisma } from "./prisma";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  check: (key: string, now?: number) => RateLimitResult;
  consume: (key: string, now?: number, cost?: number) => RateLimitResult;
  resetKey: (key: string) => void;
  clear: () => void;
}

export interface SharedRateLimiter {
  readonly scope: string;
  check: (key: string, now?: number) => Promise<RateLimitResult>;
  consume: (key: string, now?: number, cost?: number) => Promise<RateLimitResult>;
  resetKey: (key: string) => Promise<void>;
  clear: () => Promise<void>;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

export class RateLimitConfigError extends DatabaseUnavailableError {
  constructor(
    message = "Server configuration error: rate-limit key secret is missing or invalid.",
  ) {
    super(message);
    this.name = "RateLimitConfigError";
  }
}

const EPHEMERAL_DEV_HMAC_KEY = crypto.randomBytes(32);
const MIN_RATE_LIMIT_KEY_SECRET_LENGTH = 32;
const MIN_RATE_LIMIT_KEY_UNIQUE_CHARS = 8;
const DISALLOWED_PLACEHOLDER_SECRETS = new Set([
  "your_rate_limit_key_secret_here",
  "your_rate_limit_hmac_secret_here",
  "your_jwt_secret_key_here",
  "changeme",
  "change-me",
  "secret",
  "password",
  "default",
  "test-secret",
]);
const PRUNE_INTERVAL_MS = 5 * 60 * 1000;
let lastPruneMs = 0;

function validateConfiguredRateLimitKeySecret(rawSecret: string): string {
  const trimmed = rawSecret.trim();
  if (trimmed.length === 0) {
    throw new RateLimitConfigError();
  }
  if (DISALLOWED_PLACEHOLDER_SECRETS.has(trimmed.toLowerCase())) {
    throw new RateLimitConfigError(
      "Server configuration error: rate-limit key secret cannot use a placeholder or default value.",
    );
  }
  if (trimmed.length < MIN_RATE_LIMIT_KEY_SECRET_LENGTH) {
    throw new RateLimitConfigError(
      `Server configuration error: rate-limit key secret must be at least ${MIN_RATE_LIMIT_KEY_SECRET_LENGTH} characters.`,
    );
  }
  if (new Set(trimmed).size < MIN_RATE_LIMIT_KEY_UNIQUE_CHARS) {
    throw new RateLimitConfigError(
      "Server configuration error: rate-limit key secret does not meet minimum character entropy.",
    );
  }
  return trimmed;
}

export function getRateLimitHmacKey(): string | Buffer {
  const rawSecret = process.env.RATE_LIMIT_KEY_SECRET;
  if (typeof rawSecret === "string" && rawSecret.trim().length > 0) {
    return validateConfiguredRateLimitKeySecret(rawSecret);
  }

  // Never fall back to JWT_SECRET, hardcoded secrets, or defaults.
  // An ephemeral process-local CSPRNG secret is permitted ONLY in non-production
  // offline mode when PostgreSQL rate limiting is not configured.
  if (isProductionRuntime() || isDatabaseConfigured()) {
    throw new RateLimitConfigError();
  }

  return EPHEMERAL_DEV_HMAC_KEY;
}

export function hashRateLimitKey(scope: string, key: string): string {
  const digest = crypto
    .createHmac("sha256", getRateLimitHmacKey())
    .update(scope)
    .update("\0")
    .update(key)
    .digest("hex");
  return `${scope}:${digest}`;
}

let pruneInFlight: Promise<void> | null = null;

function maybePruneExpiredBuckets(nowMs: number): void {
  if (pruneInFlight || nowMs - lastPruneMs < PRUNE_INTERVAL_MS) return;
  lastPruneMs = nowMs;
  pruneInFlight = prisma.rateLimitBucket
    .deleteMany({ where: { resetAt: { lte: new Date(nowMs) } } })
    .then(() => undefined)
    .catch(() => {
      // Best-effort opportunistic cleanup only; primary enforcement uses resetAt comparisons.
    })
    .finally(() => {
      pruneInFlight = null;
    });
}

/**
 * Remove expired fixed-window rate limit buckets from PostgreSQL.
 */
export async function pruneExpiredRateLimitBuckets(
  nowMs = Date.now(),
): Promise<number> {
  if (!isDatabaseConfigured()) {
    return 0;
  }
  try {
    const result = await withTimeout(
      prisma.rateLimitBucket.deleteMany({
        where: { resetAt: { lte: new Date(nowMs) } },
      }),
    );
    return result.count;
  } catch (err) {
    if (err instanceof DatabaseUnavailableError) throw err;
    throw new DatabaseUnavailableError("Failed to prune expired rate limit buckets.");
  }
}

/**
 * Create a bounded in-memory fixed-window rate limiter used for offline unit tests
 * and non-production local runs when PostgreSQL is not configured.
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  maxBuckets?: number;
}): RateLimiter {
  const { windowMs, maxRequests, maxBuckets = 10_000 } = options;
  const buckets = new Map<string, BucketEntry>();

  function pruneIfNeeded(now: number) {
    if (buckets.size < maxBuckets) return;
    for (const [k, entry] of buckets.entries()) {
      if (entry.resetAt <= now) {
        buckets.delete(k);
      }
    }
    while (buckets.size >= maxBuckets) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  function readActiveBucket(key: string, now: number): BucketEntry | null {
    const existing = buckets.get(key);
    if (!existing) return null;
    if (existing.resetAt <= now) {
      buckets.delete(key);
      return null;
    }
    return existing;
  }

  return {
    check(key, now = Date.now()) {
      const entry = readActiveBucket(key, now);
      if (!entry) {
        return { allowed: true, remaining: maxRequests, retryAfterSeconds: 0 };
      }
      if (entry.count >= maxRequests) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
        };
      }
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - entry.count),
        retryAfterSeconds: 0,
      };
    },

    consume(key, now = Date.now(), cost = 1) {
      if (!Number.isInteger(cost) || cost < 1) {
        throw new Error(`Invalid rate limit cost: ${cost}`);
      }
      let entry = readActiveBucket(key, now);
      if (!entry) {
        pruneIfNeeded(now);
        entry = { count: 0, resetAt: now + windowMs };
        buckets.set(key, entry);
      }

      if (entry.count >= maxRequests || entry.count + cost > maxRequests) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
        };
      }

      entry.count += cost;
      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - entry.count),
        retryAfterSeconds: 0,
      };
    },

    resetKey(key) {
      buckets.delete(key);
    },

    clear() {
      buckets.clear();
    },
  };
}

/**
 * Create a PostgreSQL-backed atomic fixed-window rate limiter shared across instances.
 * Fails closed with DatabaseUnavailableError if PostgreSQL is unreachable in production
 * (or whenever DATABASE_URL is configured). Falls back to in-memory ONLY in non-production
 * when PostgreSQL is unconfigured.
 */
export function createSharedRateLimiter(options: {
  scope: string;
  windowMs: number;
  maxRequests: number;
  maxBuckets?: number;
}): SharedRateLimiter {
  const { scope, windowMs, maxRequests, maxBuckets = 10_000 } = options;
  if (!scope || !/^[a-z0-9_:-]+$/i.test(scope)) {
    throw new Error(`Invalid rate limiter scope: "${scope}"`);
  }
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new Error(`Invalid rate limiter windowMs: ${windowMs}`);
  }
  if (!Number.isInteger(maxRequests) || maxRequests < 1) {
    throw new Error(`Invalid rate limiter maxRequests: ${maxRequests}`);
  }

  const fallback = createRateLimiter({ windowMs, maxRequests, maxBuckets });

  function assertAllowedToUseMemoryFallback(): void {
    if (isProductionRuntime()) {
      throw new DatabaseUnavailableError(
        "Rate limit service requires PostgreSQL in production.",
      );
    }
  }

  return {
    scope,

    async check(key, now = Date.now()) {
      if (!isDatabaseConfigured()) {
        assertAllowedToUseMemoryFallback();
        return fallback.check(key, now);
      }

      const keyHash = hashRateLimitKey(scope, key);
      try {
        const row = await withTimeout(
          prisma.rateLimitBucket.findUnique({
            where: { keyHash },
            select: { count: true, resetAt: true },
          }),
        );
        if (!row || row.resetAt.getTime() <= now) {
          return { allowed: true, remaining: maxRequests, retryAfterSeconds: 0 };
        }
        if (row.count >= maxRequests) {
          return {
            allowed: false,
            remaining: 0,
            retryAfterSeconds: Math.max(
              1,
              Math.ceil((row.resetAt.getTime() - now) / 1000),
            ),
          };
        }
        return {
          allowed: true,
          remaining: Math.max(0, maxRequests - row.count),
          retryAfterSeconds: 0,
        };
      } catch (err) {
        if (err instanceof DatabaseUnavailableError) throw err;
        throw new DatabaseUnavailableError("Rate limit backing store check failed.");
      }
    },

    async consume(key, now = Date.now(), cost = 1) {
      if (!Number.isInteger(cost) || cost < 1) {
        throw new Error(`Invalid rate limit cost: ${cost}`);
      }
      if (!isDatabaseConfigured()) {
        assertAllowedToUseMemoryFallback();
        return fallback.consume(key, now, cost);
      }

      const keyHash = hashRateLimitKey(scope, key);
      const nowDate = new Date(now);
      const nextResetAt = new Date(now + windowMs);
      const cappedCost = Math.min(cost, maxRequests + 1);

      try {
        const rows = await withTimeout(
          prisma.$queryRaw<Array<{ count: number; resetAt: Date }>>`
            INSERT INTO "RateLimitBucket" ("keyHash", "scope", "count", "resetAt", "updatedAt")
            VALUES (${keyHash}, ${scope}, ${cappedCost}, ${nextResetAt}, CURRENT_TIMESTAMP)
            ON CONFLICT ("keyHash") DO UPDATE SET
              "count" = CASE
                WHEN "RateLimitBucket"."resetAt" <= ${nowDate} THEN ${cappedCost}
                ELSE LEAST("RateLimitBucket"."count" + ${cappedCost}, ${maxRequests + 1})
              END,
              "resetAt" = CASE
                WHEN "RateLimitBucket"."resetAt" <= ${nowDate} THEN ${nextResetAt}
                ELSE "RateLimitBucket"."resetAt"
              END,
              "updatedAt" = CURRENT_TIMESTAMP
            RETURNING "count", "resetAt"
          `,
        );

        maybePruneExpiredBuckets(now);

        const row = rows[0];
        if (!row) {
          throw new DatabaseUnavailableError(
            "Rate limit backing store returned no bucket row.",
          );
        }

        const allowed = row.count <= maxRequests;
        const resetAtMs = new Date(row.resetAt).getTime();
        return {
          allowed,
          remaining: allowed ? Math.max(0, maxRequests - row.count) : 0,
          retryAfterSeconds: allowed
            ? 0
            : Math.max(1, Math.ceil((resetAtMs - now) / 1000)),
        };
      } catch (err) {
        if (err instanceof DatabaseUnavailableError) throw err;
        throw new DatabaseUnavailableError("Rate limit backing store update failed.");
      }
    },

    async resetKey(key) {
      fallback.resetKey(key);
      if (!isDatabaseConfigured()) {
        assertAllowedToUseMemoryFallback();
        return;
      }

      const keyHash = hashRateLimitKey(scope, key);
      try {
        await withTimeout(
          prisma.rateLimitBucket.deleteMany({
            where: { keyHash },
          }),
        );
      } catch (err) {
        if (err instanceof DatabaseUnavailableError) throw err;
        throw new DatabaseUnavailableError("Rate limit key reset failed.");
      }
    },

    async clear() {
      fallback.clear();
      if (!isDatabaseConfigured() || isProductionRuntime()) {
        return;
      }

      try {
        await withTimeout(
          prisma.rateLimitBucket.deleteMany({
            where: { scope },
          }),
        );
      } catch (err) {
        if (err instanceof DatabaseUnavailableError) throw err;
        throw new DatabaseUnavailableError("Rate limit scope cleanup failed.");
      }
    },
  };
}
