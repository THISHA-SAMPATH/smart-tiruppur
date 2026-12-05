import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  assertE2EOptIn,
  loadDotEnvIfNeeded,
  verifyDedicatedTestDatabaseConnection,
  verifyDedicatedTestDatabaseUrl,
  withBoundedDatabasePool,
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

// Ephemeral per-run secrets passed strictly via child server memory/env (never logged or saved).
const ephemeralJwtSecret = crypto.randomBytes(48).toString("hex");
const ephemeralRateLimitKeySecret = crypto.randomBytes(48).toString("hex");
const nextBin = path.join(rootDir, "node_modules", "next", "dist", "bin", "next");

const server = spawn(process.execPath, [nextBin, "start", "-p", "3100", "-H", "localhost"], {
  cwd: rootDir,
  env: {
    ...process.env,
    NODE_ENV: "production",
    DATABASE_URL:
      withBoundedDatabasePool(process.env.DATABASE_URL, 8, 20) ??
      process.env.DATABASE_URL,
    JWT_SECRET: ephemeralJwtSecret,
    RATE_LIMIT_KEY_SECRET: ephemeralRateLimitKeySecret,
  },
  stdio: "inherit",
});

const shutdown = (signal) => {
  if (!server.killed) {
    server.kill(signal);
  }
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

server.on("exit", (code, signal) => {
  if (signal) {
    process.exit(1);
  }
  process.exit(code ?? 0);
});

