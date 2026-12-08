import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

let sharedE2EPrisma = null;

export function withBoundedDatabasePool(
  rawUrl,
  connectionLimit = 3,
  poolTimeoutSec = 20,
) {
  if (!rawUrl || typeof rawUrl !== "string" || !rawUrl.trim()) return rawUrl;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith("postgres://") && !trimmed.startsWith("postgresql://")) {
    return rawUrl;
  }
  try {
    const parsed = new URL(trimmed);
    if (!parsed.searchParams.has("connection_limit")) {
      parsed.searchParams.set("connection_limit", String(connectionLimit));
    }
    if (!parsed.searchParams.has("pool_timeout")) {
      parsed.searchParams.set("pool_timeout", String(poolTimeoutSec));
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function getSharedE2EPrisma() {
  if (!sharedE2EPrisma) {
    loadDotEnvIfNeeded(process.cwd());
    const boundedUrl = withBoundedDatabasePool(process.env.DATABASE_URL, 3, 20);
    sharedE2EPrisma = boundedUrl
      ? new PrismaClient({ datasources: { db: { url: boundedUrl } } })
      : new PrismaClient();
  }
  return sharedE2EPrisma;
}

export async function disconnectSharedE2EPrisma() {
  if (!sharedE2EPrisma) return;
  const client = sharedE2EPrisma;
  sharedE2EPrisma = null;
  await client.$disconnect();
}

export function assertE2EOptIn() {
  if (process.env.RUN_BROWSER_E2E_TESTS !== "1") {
    throw new Error(
      "Refusing to run browser E2E tests without explicit opt-in RUN_BROWSER_E2E_TESTS=1.",
    );
  }
}

export function loadDotEnvIfNeeded(projectRoot = process.cwd()) {
  if (process.env.DATABASE_URL?.trim()) return;
  const envPath = path.join(projectRoot, ".env");
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
}

export const DEDICATED_TEST_PROJECT_NAME = "smart-tiruppur-test";
export const ALLOWED_TEST_DATABASE_NAMES = new Set([
  "smart_tiruppur_test",
  "smart-tiruppur-test",
]);

const EXPECTED_TEST_MIGRATIONS = [
  "20260910234500_init_postgresql",
  "20261007195000_alert_ledger",
  "20261204224000_phase2a_schema_hardening",
  "20261205080000_phase2b2_shared_rate_limiting",
];

export function extractSupabaseProjectRef(parsedUrl) {
  const host = parsedUrl.hostname.toLowerCase();
  const directMatch = host.match(/^db\.([a-z0-9]{10,40})\.supabase\.co$/i);
  if (directMatch?.[1]) {
    return directMatch[1].toLowerCase();
  }
  if (host.endsWith(".pooler.supabase.com")) {
    const userMatch = parsedUrl.username.match(/^postgres\.([a-z0-9]{10,40})$/i);
    if (userMatch?.[1]) {
      return userMatch[1].toLowerCase();
    }
  }
  return null;
}

/** @param {Record<string, string | undefined>} [env] */
export function verifyDedicatedTestDatabaseUrl(env = process.env) {
  if (
    env.VERCEL_ENV === "production" ||
    env.APP_ENV === "production" ||
    env.RENDER === "true"
  ) {
    throw new Error("Refusing to run tests in a production deployment environment.");
  }

  const rawUrl = env.DATABASE_URL?.trim() || "";
  if (!rawUrl) {
    throw new Error("Refusing to run tests: DATABASE_URL is not configured.");
  }

  if (
    rawUrl.includes("ep-sample-123456") ||
    rawUrl.includes("user:password@") ||
    rawUrl === "your_database_url_here" ||
    rawUrl.includes("placeholder")
  ) {
    throw new Error("Refusing to run tests against a placeholder DATABASE_URL.");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Refusing to run tests: DATABASE_URL is not a valid URL.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("Refusing to run tests: unsupported database protocol.");
  }

  const host = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\/+/, "").toLowerCase();
  if (
    /(^|[._-])(prod|production)([._-]|$)/i.test(host) ||
    /(^|[._-])(prod|production)([._-]|$)/i.test(dbName)
  ) {
    throw new Error("Refusing to run tests against a production-named database.");
  }

  const explicitProject = env.POSTGRES_TEST_PROJECT?.trim();
  if (explicitProject !== DEDICATED_TEST_PROJECT_NAME) {
    throw new Error(
      `Refusing to run tests: POSTGRES_TEST_PROJECT must be explicitly set to "${DEDICATED_TEST_PROJECT_NAME}".`,
    );
  }

  if (!dbName) {
    throw new Error("Refusing to run tests: DATABASE_URL is missing a database name.");
  }

  if (ALLOWED_TEST_DATABASE_NAMES.has(dbName)) {
    return {
      project: DEDICATED_TEST_PROJECT_NAME,
      databaseName: dbName,
      host,
      mode: "dedicated-database-name",
      supabaseProjectRef: null,
    };
  }

  if (dbName === "postgres") {
    const supabaseRefFromUrl = extractSupabaseProjectRef(parsed);
    const configuredSupabaseRef = env.POSTGRES_TEST_SUPABASE_REF?.trim().toLowerCase() || "";
    if (!supabaseRefFromUrl) {
      throw new Error(
        `Refusing to run tests against unverified database "postgres": use a dedicated test database ("smart_tiruppur_test") or configure a verified Supabase test project ref.`,
      );
    }
    if (!configuredSupabaseRef) {
      throw new Error(
        `Refusing to run tests: Supabase host uses database "postgres" and requires POSTGRES_TEST_SUPABASE_REF to explicitly confirm the dedicated test project ref.`,
      );
    }
    if (configuredSupabaseRef !== supabaseRefFromUrl) {
      throw new Error(
        `Refusing to run tests: POSTGRES_TEST_SUPABASE_REF does not match the Supabase project reference in DATABASE_URL.`,
      );
    }
    return {
      project: DEDICATED_TEST_PROJECT_NAME,
      databaseName: dbName,
      host,
      mode: "verified-supabase-project",
      supabaseProjectRef: supabaseRefFromUrl,
    };
  }

  throw new Error(
    `Refusing to run tests against unverified database "${dbName}". Expected dedicated test database "smart_tiruppur_test" or "smart-tiruppur-test".`,
  );
}

/**
 * @param {import("@prisma/client").PrismaClient} [clientArg]
 * @param {Record<string, string | undefined>} [env]
 */
export async function verifyDedicatedTestDatabaseConnection(clientArg, env = process.env) {
  const urlIdentity = verifyDedicatedTestDatabaseUrl(env);
  const client = clientArg ?? getSharedE2EPrisma();
  const dbCheck = await client.$queryRaw`SELECT current_database() AS db_name`;
  const actualDbName =
    Array.isArray(dbCheck) && typeof dbCheck[0]?.db_name === "string"
      ? dbCheck[0].db_name.trim()
      : "";
  if (!actualDbName) {
    throw new Error("Unable to verify PostgreSQL database identity.");
  }
  if (actualDbName.toLowerCase() !== urlIdentity.databaseName) {
    throw new Error(
      `Refusing to run tests: connected database "${actualDbName}" does not match expected "${urlIdentity.databaseName}".`,
    );
  }
  if (
    urlIdentity.mode === "dedicated-database-name" &&
    !ALLOWED_TEST_DATABASE_NAMES.has(actualDbName.toLowerCase())
  ) {
    throw new Error(
      `Refusing to run tests: connected database "${actualDbName}" is not an allowed dedicated test database.`,
    );
  }

  const migrations = await client.$queryRaw`
    SELECT migration_name
    FROM "_prisma_migrations"
    WHERE finished_at IS NOT NULL
  `;
  const applied = new Set(migrations.map((m) => m.migration_name));
  for (const requiredMigration of EXPECTED_TEST_MIGRATIONS) {
    if (!applied.has(requiredMigration)) {
      throw new Error(
        `Target test database "${actualDbName}" is missing expected applied Prisma migration "${requiredMigration}".`,
      );
    }
  }

  return {
    ...urlIdentity,
    databaseName: actualDbName,
  };
}

