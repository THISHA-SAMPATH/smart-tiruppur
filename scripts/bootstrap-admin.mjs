import { spawnSync } from "node:child_process";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";

const require = createRequire(import.meta.url);
const rootDir = process.cwd();

function loadLocalEnvIfNeeded() {
  if (process.env.DATABASE_URL?.trim()) return;
  const loadEnvFile = process.loadEnvFile;
  if (typeof loadEnvFile !== "function") return;
  for (const candidate of [".env.local", ".env"]) {
    const fullPath = path.join(rootDir, candidate);
    if (fs.existsSync(fullPath)) {
      loadEnvFile(fullPath);
      if (process.env.DATABASE_URL?.trim()) return;
    }
  }
}

function rejectCommandLinePasswordFlags(argv) {
  for (const arg of argv) {
    if (
      arg === "-p" ||
      arg === "--password" ||
      arg.startsWith("--password=") ||
      arg.startsWith("-p=")
    ) {
      throw new Error(
        "Refusing password via command-line arguments. Provide BOOTSTRAP_ADMIN_PASSWORD via environment variable or interactive prompt.",
      );
    }
  }
}

function assertDatabaseUrlConfigured() {
  const raw = process.env.DATABASE_URL?.trim() || "";
  if (
    !raw ||
    raw === "your_database_url_here" ||
    raw.includes("ep-sample-123456") ||
    raw.includes("user:password@") ||
    raw.includes("placeholder") ||
    !/^postgres(ql)?:\/\//i.test(raw)
  ) {
    throw new Error(
      "DATABASE_URL is missing or points to a placeholder value. Configure a real PostgreSQL connection string before bootstrapping.",
    );
  }
}

async function promptHiddenPassword(promptLabel) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    if (!stdin.isTTY) {
      reject(new Error("Interactive password prompt requires a TTY."));
      return;
    }

    stdout.write(promptLabel);
    const wasRaw = stdin.isRaw;
    if (typeof stdin.setRawMode === "function") {
      stdin.setRawMode(true);
    }
    stdin.resume();

    let value = "";
    const onData = (chunk) => {
      const str = chunk.toString("utf8");
      for (const ch of str) {
        if (ch === "\u0003") {
          cleanup();
          reject(new Error("Bootstrap aborted by user."));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          cleanup();
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
          }
          continue;
        }
        value += ch;
      }
    };

    function cleanup() {
      stdin.removeListener("data", onData);
      if (typeof stdin.setRawMode === "function") {
        stdin.setRawMode(Boolean(wasRaw));
      }
      stdin.pause();
    }

    stdin.on("data", onData);
  });
}

async function collectCredentials() {
  let name = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || "";
  let email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim() || "";
  let password = process.env.BOOTSTRAP_ADMIN_PASSWORD || "";
  let organization = process.env.BOOTSTRAP_ADMIN_ORG?.trim() || undefined;

  if (!name || !email || !password) {
    if (!process.stdin.isTTY) {
      const missing = [];
      if (!name) missing.push("BOOTSTRAP_ADMIN_NAME");
      if (!email) missing.push("BOOTSTRAP_ADMIN_EMAIL");
      if (!password) missing.push("BOOTSTRAP_ADMIN_PASSWORD");
      throw new Error(
        `Missing required environment variables in non-interactive mode: ${missing.join(", ")}.`,
      );
    }

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      if (!name) {
        name = (await rl.question("Admin full name: ")).trim();
      }
      if (!email) {
        email = (await rl.question("Admin email address: ")).trim();
      }
      if (organization === undefined) {
        const orgInput = (await rl.question("Organization (optional): ")).trim();
        if (orgInput) organization = orgInput;
      }
    } finally {
      rl.close();
    }

    if (!password) {
      password = await promptHiddenPassword("Admin password (min 12 chars, hidden): ");
    }
  }

  return { name, email, password, organization };
}

function loadCompiledBootstrapModule(tmpBuildDir) {
  const tsconfigPath = path.join(tmpBuildDir, "tsconfig.bootstrap.json");
  const tsconfig = {
    extends: path.join(rootDir, "tsconfig.json"),
    compilerOptions: {
      outDir: path.join(tmpBuildDir, "out"),
      rootDir: rootDir,
      baseUrl: rootDir,
      paths: { "@/*": ["./*"] },
      module: "commonjs",
      moduleResolution: "node",
      noEmit: false,
      incremental: false,
    },
    include: [
      path.join(rootDir, "lib", "password.ts"),
      path.join(rootDir, "lib", "admin-bootstrap.ts"),
    ],
  };

  fs.writeFileSync(tsconfigPath, JSON.stringify(tsconfig, null, 2));
  const tscBin = path.join(rootDir, "node_modules", "typescript", "bin", "tsc");
  const compile = spawnSync(process.execPath, [tscBin, "-p", tsconfigPath], {
    cwd: rootDir,
    encoding: "utf8",
  });
  if (compile.status !== 0) {
    throw new Error(compile.stderr || compile.stdout || "Failed to compile bootstrap module.");
  }

  const nodeModulesDir = path.join(rootDir, "node_modules");
  const origNodeModulePaths = Module._nodeModulePaths;
  Module._nodeModulePaths = function patchedNodeModulePaths(from) {
    const paths = origNodeModulePaths.call(this, from);
    if (from.startsWith(tmpBuildDir) && !paths.includes(nodeModulesDir)) {
      return [...paths, nodeModulesDir];
    }
    return paths;
  };
  try {
    return require(path.join(tmpBuildDir, "out", "lib", "admin-bootstrap.js"));
  } finally {
    Module._nodeModulePaths = origNodeModulePaths;
  }
}

async function main() {
  rejectCommandLinePasswordFlags(process.argv.slice(2));
  loadLocalEnvIfNeeded();
  assertDatabaseUrlConfigured();

  const credentials = await collectCredentials();
  const tmpBuildDir = fs.mkdtempSync(path.join(os.tmpdir(), "smart-tiruppur-bootstrap-"));

  try {
    const { bootstrapInitialAdmin } = loadCompiledBootstrapModule(tmpBuildDir);
    const { PrismaClient } = require("@prisma/client");
    const prisma = new PrismaClient();

    try {
      const result = await bootstrapInitialAdmin(prisma, credentials);
      if (result.status === "created") {
        console.log(
          `[admin-bootstrap] Created initial ADMIN account: id=${result.user.id} email=${result.user.email}`,
        );
      } else if (result.status === "already_exists") {
        console.log(
          `[admin-bootstrap] Admin account already exists (no-op): id=${result.user.id} email=${result.user.email}`,
        );
      } else {
        console.log(
          `[admin-bootstrap] Initial ADMIN already provisioned (${result.existingAdminCount} existing); no changes made.`,
        );
      }
    } finally {
      await prisma.$disconnect();
    }
  } finally {
    fs.rmSync(tmpBuildDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : "Admin bootstrap failed.";
  console.error(`[admin-bootstrap] Error: ${message}`);
  process.exit(1);
});

