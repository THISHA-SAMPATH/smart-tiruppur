# Shared Rate Limiting & `RATE_LIMIT_KEY_SECRET` Operations Guide

Smart Tiruppur enforces shared PostgreSQL fixed-window rate limits using the `RateLimitBucket` table (`lib/rate-limit.ts`). To protect user privacy (IP addresses and email identifiers), raw keys are hashed with `HMAC-SHA256` before persistence or lookup.

## Required Configuration

| Variable | Required When | Validation Rules |
| --- | --- | --- |
| `RATE_LIMIT_KEY_SECRET` | `NODE_ENV=production` or whenever `DATABASE_URL` configures PostgreSQL | Dedicated `>= 32` character random secret with `>= 8` unique characters; must not match known placeholders and **must never reuse or fall back to `JWT_SECRET`**. |
| `TRUST_PROXY_HEADERS` | Non-Vercel reverse proxy deployments (`VERCEL !== "1"`) | Set to `"1"` only when a trusted proxy overwrites client-supplied forwarding headers. On Vercel (`VERCEL === "1"`), only `x-vercel-forwarded-for` is trusted. |

### Safe Secret Generation (No Real Secrets Committed)

Generate a dedicated cryptographic secret using either OpenSSL or Node.js without writing it into source control:

```bash
# Option 1 (OpenSSL)
openssl rand -hex 32

# Option 2 (Node.js)
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Configure the generated value separately in your deployment secrets manager (e.g., Vercel Environment Variables for Production/Preview) and in local `.env` / `.env.local` files when running against PostgreSQL.

## Failure & Fallback Behavior

- **Production (`NODE_ENV === "production"`):** If `RATE_LIMIT_KEY_SECRET` is missing, malformed, too short, low-entropy, or a placeholder value — or if PostgreSQL is unreachable — rate-limited routes fail closed with HTTP `503`.
- **Non-production with PostgreSQL configured:** Requires a valid `RATE_LIMIT_KEY_SECRET` so independent processes derive matching bucket hashes; fails closed (`503` / `RateLimitConfigError`) if missing or invalid.
- **Non-production offline mode (PostgreSQL unconfigured):** Uses an ephemeral CSPRNG secret generated per process in memory alongside the bounded in-memory limiter fallback.

## Backward Compatibility & Key-Transition Strategy

Changing from any prior secret (such as `JWT_SECRET` fallback or legacy `RATE_LIMIT_SECRET`) or rotating `RATE_LIMIT_KEY_SECRET` changes the derived `HMAC-SHA256` `keyHash` values:

1. **Operational impact:** Previously persisted rows in `RateLimitBucket` remain stored untouched until their `resetAt` timestamp passes, after which opportunistic cleanup and `pruneExpiredRateLimitBuckets()` delete expired records (`WHERE "resetAt" <= NOW()`). Because hashes differ, pre-existing active counters under the old secret become unreachable and fresh windows start for incoming requests (up to `1 minute` for `/api/auth/me` and general APIs, up to `15 minutes` for `/api/auth/login`, `/api/auth/logout`, and `/api/citizen-reports`).
2. **Do not truncate active buckets:** Never drop or manually wipe active `RateLimitBucket` rows just to switch environment variable names; let natural window expiration (`<= 15 minutes`) age old rows out.
3. **Zero-outage rollout sequence:**
   - Provision a distinct, verified `RATE_LIMIT_KEY_SECRET` in the target environment **before** deploying code that enforces `RATE_LIMIT_KEY_SECRET`.
   - Deploy during a normal or low-traffic window, knowing existing brute-force counters age out within 15 minutes without breaking database integrity or leaking user keys.
   - Verify no `503` configuration errors appear in server logs after deployment.
