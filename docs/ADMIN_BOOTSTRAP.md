# Production Initial Admin Bootstrap

Smart Tiruppur does **not** seed default accounts when `NODE_ENV === "production"`, and never ships default production passwords. Provision the first `ADMIN` account explicitly using the idempotent CLI after applying database migrations.

## Prerequisites

1. PostgreSQL is reachable via `DATABASE_URL` (for local verification, `smart-tiruppur-test`; for production, your production database).
2. All Prisma schema migrations have been applied:
   ```bash
   npx prisma migrate deploy
   ```

## Usage

### Interactive Mode (Recommended for Operators)

Run the bootstrap command in an interactive terminal. Required values (`Admin full name`, `Admin email address`, optional `Organization`, and hidden `Admin password`) will be prompted safely without echoing the password:

```bash
npm run admin:bootstrap
```

### Non-Interactive Mode (CI / Deployment Jobs)

Supply credentials exclusively through environment variables:

```bash
BOOTSTRAP_ADMIN_NAME="Primary System Admin" \
BOOTSTRAP_ADMIN_EMAIL="admin@your-domain.gov.in" \
BOOTSTRAP_ADMIN_PASSWORD="<12-to-128-char-secret>" \
BOOTSTRAP_ADMIN_ORG="Tiruppur Environmental Command" \
npm run admin:bootstrap
```

> **Important:** Passing passwords via CLI flags (`--password`, `-p`) is intentionally rejected so secrets never enter shell history or process listings.

## Security & Idempotency Behavior

- **Password Policy:** Minimum `12` characters (max `128`). Known default, placeholder, or demonstration passwords (e.g., `SmartTiruppur2026!`, `changeme`, `password123`) are rejected.
- **Canonical Hashing:** Passwords are hashed via the application's `hashPassword()` in `lib/password.ts` (`bcryptjs`, cost factor `10`).
- **Idempotent Re-runs:**
  - If an `ADMIN` account already exists with the supplied email, the CLI exits `0` cleanly without modifying the existing password or account fields (`already_exists`).
  - If a different `ADMIN` account already exists in the database, the CLI exits `0` cleanly without creating a duplicate initial admin (`admin_already_exists`).
  - If the email already belongs to a non-`ADMIN` role (`CITIZEN`, `REGULATOR`, etc.), the CLI exits non-zero and refuses to escalate privileges.
- **Log Hygiene:** `DATABASE_URL`, passwords, and password hashes are never printed to stdout or stderr.

