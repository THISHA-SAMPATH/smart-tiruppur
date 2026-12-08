import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

const EXPECTED_MIGRATIONS = [
  "20260910234500_init_postgresql",
  "20261007195000_alert_ledger",
  "20261204224000_phase2a_schema_hardening",
  "20261205080000_phase2b2_shared_rate_limiting",
];

const runtimeEsmImport = new Function("specifier", "return import(specifier)") as (
  specifier: string,
) => Promise<typeof import("../e2e/helpers/safety.mjs")>;

async function loadSafetyModule() {
  const safetyPath = path.join(process.cwd(), "e2e", "helpers", "safety.mjs");
  return runtimeEsmImport(pathToFileURL(safetyPath).href);
}

function makeFakePrisma(dbName: string, appliedMigrations: string[] = EXPECTED_MIGRATIONS) {
  let callIndex = 0;
  return {
    $queryRaw: async () => {
      callIndex += 1;
      if (callIndex === 1) {
        return [{ db_name: dbName }];
      }
      return appliedMigrations.map((migration_name) => ({ migration_name }));
    },
  } as unknown as Parameters<
    Awaited<ReturnType<typeof loadSafetyModule>>["verifyDedicatedTestDatabaseConnection"]
  >[0];
}

describe("Phase AUTH-2B: Strict Test Database Identity Verification", () => {
  it("1. Rejects missing or mismatched POSTGRES_TEST_PROJECT even on Supabase or localhost URLs", async () => {
    const safety = await loadSafetyModule();

    // Missing explicit confirmation must fail closed even on valid Supabase or local test URLs
    assert.throws(
      () =>
        safety.verifyDedicatedTestDatabaseUrl({
          DATABASE_URL:
            "postgresql://postgres.testref123456:pass@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres",
        }),
      /POSTGRES_TEST_PROJECT must be explicitly set/i,
    );

    assert.throws(
      () =>
        safety.verifyDedicatedTestDatabaseUrl({
          DATABASE_URL: "postgresql://local:local@127.0.0.1:5432/smart_tiruppur_test",
        }),
      /POSTGRES_TEST_PROJECT must be explicitly set/i,
    );

    assert.throws(
      () =>
        safety.verifyDedicatedTestDatabaseUrl({
          DATABASE_URL: "postgresql://local:local@127.0.0.1:5432/smart_tiruppur_test",
          POSTGRES_TEST_PROJECT: "smart-tiruppur-dev",
        }),
      /POSTGRES_TEST_PROJECT must be explicitly set/i,
    );
  });

  it("2. Rejects generic Supabase pooler URLs without matching POSTGRES_TEST_SUPABASE_REF", async () => {
    const safety = await loadSafetyModule();

    // Generic Supabase pooler URL with POSTGRES_TEST_PROJECT set but missing ref MUST fail closed
    assert.throws(
      () =>
        safety.verifyDedicatedTestDatabaseUrl({
          DATABASE_URL:
            "postgresql://postgres.appprodref99:pass@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres",
          POSTGRES_TEST_PROJECT: "smart-tiruppur-test",
        }),
      /POSTGRES_TEST_SUPABASE_REF/i,
    );

    // Mismatched ref MUST fail closed
    assert.throws(
      () =>
        safety.verifyDedicatedTestDatabaseUrl({
          DATABASE_URL:
            "postgresql://postgres.appprodref99:pass@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres",
          POSTGRES_TEST_PROJECT: "smart-tiruppur-test",
          POSTGRES_TEST_SUPABASE_REF: "differenttestref",
        }),
      /does not match/i,
    );

    // Direct Supabase URL without matching ref also fails closed
    assert.throws(
      () =>
        safety.verifyDedicatedTestDatabaseUrl({
          DATABASE_URL:
            "postgresql://postgres:pass@db.appprodref99.supabase.co:5432/postgres",
          POSTGRES_TEST_PROJECT: "smart-tiruppur-test",
          POSTGRES_TEST_SUPABASE_REF: "differenttestref",
        }),
      /does not match/i,
    );
  });

  it("3. Rejects wrong database names, missing DB names, placeholders, and production flags", async () => {
    const safety = await loadSafetyModule();

    for (const badDbName of ["smart_tiruppur", "app_main", "postgres", "smart_tiruppur_prod", ""]) {
      assert.throws(
        () =>
          safety.verifyDedicatedTestDatabaseUrl({
            DATABASE_URL: `postgresql://local:local@127.0.0.1:5432/${badDbName}`,
            POSTGRES_TEST_PROJECT: "smart-tiruppur-test",
          }),
        /unverified database|missing a database name|production-named database/i,
      );
    }

    assert.throws(
      () =>
        safety.verifyDedicatedTestDatabaseUrl({
          DATABASE_URL: "postgresql://local:local@prod-db.internal:5432/smart_tiruppur_test",
          POSTGRES_TEST_PROJECT: "smart-tiruppur-test",
        }),
      /production-named database/i,
    );

    assert.throws(
      () =>
        safety.verifyDedicatedTestDatabaseUrl({
          DATABASE_URL: "postgresql://local:local@127.0.0.1:5432/smart_tiruppur_test",
          POSTGRES_TEST_PROJECT: "smart-tiruppur-test",
          VERCEL_ENV: "production",
        }),
      /production deployment environment/i,
    );

    assert.throws(
      () =>
        safety.verifyDedicatedTestDatabaseUrl({
          DATABASE_URL: "your_database_url_here",
          POSTGRES_TEST_PROJECT: "smart-tiruppur-test",
        }),
      /placeholder DATABASE_URL/i,
    );
  });

  it("4. Accepts valid dedicated test DB names and explicitly confirmed Supabase test projects", async () => {
    const safety = await loadSafetyModule();

    const localIdentity = safety.verifyDedicatedTestDatabaseUrl({
      DATABASE_URL: "postgresql://local:local@127.0.0.1:5432/smart_tiruppur_test",
      POSTGRES_TEST_PROJECT: "smart-tiruppur-test",
    });
    assert.deepEqual(localIdentity, {
      project: "smart-tiruppur-test",
      databaseName: "smart_tiruppur_test",
      host: "127.0.0.1",
      mode: "dedicated-database-name",
      supabaseProjectRef: null,
    });

    const hyphenIdentity = safety.verifyDedicatedTestDatabaseUrl({
      DATABASE_URL: "postgresql://local:local@127.0.0.1:5432/smart-tiruppur-test",
      POSTGRES_TEST_PROJECT: "smart-tiruppur-test",
    });
    assert.equal(hyphenIdentity.databaseName, "smart-tiruppur-test");
    assert.equal(hyphenIdentity.mode, "dedicated-database-name");

    const supabasePoolerIdentity = safety.verifyDedicatedTestDatabaseUrl({
      DATABASE_URL:
        "postgresql://postgres.testprojref123:pass@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres",
      POSTGRES_TEST_PROJECT: "smart-tiruppur-test",
      POSTGRES_TEST_SUPABASE_REF: "TESTPROJREF123",
    });
    assert.deepEqual(supabasePoolerIdentity, {
      project: "smart-tiruppur-test",
      databaseName: "postgres",
      host: "aws-1-ap-northeast-2.pooler.supabase.com",
      mode: "verified-supabase-project",
      supabaseProjectRef: "testprojref123",
    });

    const supabaseDirectIdentity = safety.verifyDedicatedTestDatabaseUrl({
      DATABASE_URL:
        "postgresql://postgres:pass@db.testprojref123.supabase.co:5432/postgres",
      POSTGRES_TEST_PROJECT: "smart-tiruppur-test",
      POSTGRES_TEST_SUPABASE_REF: "testprojref123",
    });
    assert.equal(supabaseDirectIdentity.mode, "verified-supabase-project");
    assert.equal(supabaseDirectIdentity.supabaseProjectRef, "testprojref123");
  });

  it("5. Live connection check rejects mismatched current_database() and missing migrations", async () => {
    const safety = await loadSafetyModule();
    const validEnv = {
      DATABASE_URL: "postgresql://local:local@127.0.0.1:5432/smart_tiruppur_test",
      POSTGRES_TEST_PROJECT: "smart-tiruppur-test",
    };

    // Pooler/proxy redirecting to a non-test database must fail closed
    await assert.rejects(
      () =>
        safety.verifyDedicatedTestDatabaseConnection(
          makeFakePrisma("smart_tiruppur_dev"),
          validEnv,
        ),
      /does not match expected "smart_tiruppur_test"/i,
    );

    // Missing expected Prisma migration must fail closed
    await assert.rejects(
      () =>
        safety.verifyDedicatedTestDatabaseConnection(
          makeFakePrisma("smart_tiruppur_test", ["20260910234500_init_postgresql"]),
          validEnv,
        ),
      /missing expected applied Prisma migration/i,
    );

    const verified = await safety.verifyDedicatedTestDatabaseConnection(
      makeFakePrisma("smart_tiruppur_test"),
      validEnv,
    );
    assert.equal(verified.databaseName, "smart_tiruppur_test");
    assert.equal(verified.mode, "dedicated-database-name");
  });

  it("6. Removes hardcoded E2E identity success message and enforces safety check before mutations", () => {
    const runE2eSource = fs.readFileSync(
      path.join(process.cwd(), "e2e", "run-e2e.mjs"),
      "utf8",
    );
    assert.equal(
      runE2eSource.includes('console.log("Verified dedicated test database identity (smart-tiruppur-test).")'),
      false,
    );
    const verifyPos = runE2eSource.indexOf("await verifyDedicatedTestDatabaseConnection()");
    const deletePos = runE2eSource.indexOf("deleteMany(");
    assert.ok(verifyPos > 0);
    assert.ok(deletePos > verifyPos);
  });
});
