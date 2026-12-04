export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  check: (key: string, now?: number) => RateLimitResult;
  consume: (key: string, now?: number) => RateLimitResult;
  resetKey: (key: string) => void;
  clear: () => void;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

/**
 * Create a bounded in-memory fixed-window rate limiter to protect login and
 * resource-intensive API endpoints from brute-force or automated abuse.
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

    consume(key, now = Date.now()) {
      let entry = readActiveBucket(key, now);
      if (!entry) {
        pruneIfNeeded(now);
        entry = { count: 0, resetAt: now + windowMs };
        buckets.set(key, entry);
      }

      if (entry.count >= maxRequests) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
        };
      }

      entry.count += 1;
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

