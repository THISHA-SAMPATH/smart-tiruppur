import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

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

export function verifyDedicatedTestDatabaseUrl() {
  if (
    process.env.VERCEL_ENV === "production" ||
    process.env.APP_ENV === "production" ||
    process.env.RENDER === "true"
  ) {
    throw new Error("Refusing to run E2E tests in a production deployment environment.");
  }

  const rawUrl = process.env.DATABASE_URL?.trim() || "";
  if (!rawUrl) {
    throw new Error("Refusing to run E2E tests: DATABASE_URL is not configured.");
  }

  if (
    rawUrl.includes("ep-sample-123456") ||
    rawUrl.includes("user:password@") ||
    rawUrl === "your_database_url_here" ||
    rawUrl.includes("placeholder")
  ) {
    throw new Error("Refusing to run E2E tests against a placeholder DATABASE_URL.");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Refusing to run E2E tests: DATABASE_URL is not a valid URL.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("Refusing to run E2E tests: unsupported database protocol.");
  }

  const host = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\/+/, "").toLowerCase();
  if (
    /(^|[._-])(prod|production)([._-]|$)/i.test(host) ||
    /(^|[._-])(prod|production)([._-]|$)/i.test(dbName)
  ) {
    throw new Error("Refusing to run E2E tests against a production-named database.");
  }

  const explicitProject = process.env.POSTGRES_TEST_PROJECT?.trim();
  if (explicitProject && explicitProject !== "smart-tiruppur-test") {
    throw new Error("Refusing to run E2E tests: POSTGRES_TEST_PROJECT mismatch.");
  }

  const isSupabaseHost =
    host.endsWith(".supabase.co") || host.endsWith(".pooler.supabase.com");
  const isLocalHost = host === "localhost" || host === "127.0.0.1";
  if (!isSupabaseHost && !isLocalHost && explicitProject !== "smart-tiruppur-test") {
    throw new Error(
      "Refusing to run E2E tests: host does not match dedicated smart-tiruppur-test or local test DB.",
    );
  }
}

export async function verifyDedicatedTestDatabaseConnection() {
  const client = new PrismaClient();
  try {
    const dbCheck = await client.$queryRaw`SELECT current_database() AS db_name`;
    if (!Array.isArray(dbCheck) || !dbCheck[0]?.db_name) {
      throw new Error("Unable to verify PostgreSQL database identity.");
    }

    const migrations = await client.$queryRaw`
      SELECT migration_name
      FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL
    `;
    const applied = new Set(migrations.map((m) => m.migration_name));
    if (
      !applied.has("20260910234500_init_postgresql") ||
      !applied.has("20261007195000_alert_ledger") ||
      !applied.has("20261204224000_phase2a_schema_hardening") ||
      !applied.has("20261205080000_phase2b2_shared_rate_limiting")
    ) {
      throw new Error(
        "Target test database is missing expected applied Prisma migrations.",
      );
    }
  } finally {
    await client.$disconnect();
  }
}

