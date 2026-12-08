import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  assertE2EOptIn,
  disconnectSharedE2EPrisma,
  getSharedE2EPrisma,
  loadDotEnvIfNeeded,
  verifyDedicatedTestDatabaseConnection,
  verifyDedicatedTestDatabaseUrl,
} from "./helpers/safety.mjs";

const rootDir = process.cwd();

assertE2EOptIn();
loadDotEnvIfNeeded(rootDir);
verifyDedicatedTestDatabaseUrl();

const buildIdPath = path.join(rootDir, ".next", "BUILD_ID");
if (!fs.existsSync(buildIdPath)) {
  console.error("Missing .next production build. Run `npm run build` before `npm run test:e2e`.");
  process.exit(1);
}

const verifiedDb = await verifyDedicatedTestDatabaseConnection();
console.log(
  `Verified test database identity (project=${verifiedDb.project}, database=${verifiedDb.databaseName}, mode=${verifiedDb.mode}${verifiedDb.supabaseProjectRef ? `, supabaseRef=${verifiedDb.supabaseProjectRef}` : ""}).`,
);

const cleanupClient = getSharedE2EPrisma();
const e2eStartedAt = new Date();
await cleanupClient.rateLimitBucket.deleteMany({
  where: { resetAt: { lte: e2eStartedAt } },
});

let exitStatus = 1;
try {
  const playwrightCli = path.join(rootDir, "node_modules", "@playwright", "test", "cli.js");
  const extraArgs = process.argv.slice(2);
  const result = spawnSync(process.execPath, [playwrightCli, "test", ...extraArgs], {
    cwd: rootDir,
    env: {
      ...process.env,
    },
    stdio: "inherit",
  });
  exitStatus = result.status ?? 1;
} finally {
  try {
    await cleanupClient.rateLimitBucket.deleteMany({
      where: { updatedAt: { gte: e2eStartedAt } },
    });
    const orphanedCount = await cleanupClient.user.count({
      where: {
        id: { startsWith: "usr_e2e_" },
        email: { endsWith: "@e2e.smarttiruppur.local" },
        active: true,
      },
    });
    if (orphanedCount > 0) {
      console.warn(
        `[e2e] Sweeping ${orphanedCount} orphaned active E2E user account(s) created after run failures...`,
      );
      await cleanupClient.user
        .deleteMany({
          where: {
            id: { startsWith: "usr_e2e_" },
            email: { endsWith: "@e2e.smarttiruppur.local" },
          },
        })
        .catch(async () => {
          // Accounts referenced by immutable ActionAuditEntry records cannot be hard-deleted.
          await cleanupClient.user.updateMany({
            where: {
              id: { startsWith: "usr_e2e_" },
              email: { endsWith: "@e2e.smarttiruppur.local" },
              active: true,
            },
            data: { active: false, tokenVersion: { increment: 1 } },
          });
        });
    }
  } finally {
    await disconnectSharedE2EPrisma();
  }
}

process.exit(exitStatus);

