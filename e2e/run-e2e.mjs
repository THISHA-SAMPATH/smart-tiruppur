import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  assertE2EOptIn,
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

await verifyDedicatedTestDatabaseConnection();
console.log("Verified dedicated test database identity (smart-tiruppur-test).");

const playwrightCli = path.join(rootDir, "node_modules", "@playwright", "test", "cli.js");
const extraArgs = process.argv.slice(2);
const result = spawnSync(process.execPath, [playwrightCli, "test", ...extraArgs], {
  cwd: rootDir,
  env: {
    ...process.env,
  },
  stdio: "inherit",
});

process.exit(result.status ?? 1);

