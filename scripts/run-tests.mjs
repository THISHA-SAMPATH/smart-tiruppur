import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const mode = process.argv[2] || "offline";
const rootDir = process.cwd();
const tmpBuildDir = fs.mkdtempSync(path.join(os.tmpdir(), "smart-tiruppur-tests-"));

const OFFLINE_SUITES = [
  "tests/about-scientific-claims.test.ts",
  "tests/unit-page-integrity.test.ts",
  "tests/unit-compliance-provenance.test.ts",
  "tests/operational-provenance-claims.test.ts",
  "tests/gateway-session-security.test.ts",
  "tests/api-security.test.ts",
  "tests/dpp-verification.test.ts",
  "tests/citizen-report-fallback.test.ts",
  "tests/production-readiness-security.test.ts",
  "tests/action-audit-hash.test.ts",
  "tests/actions-phase2c2.test.ts",
  "tests/external-proxy-security.test.ts",
  "tests/digital-twin-projection.test.ts",
  "tests/dem-acquisition-validation.test.ts",
  "tests/firka-boundary-generator-safety.test.ts",
  "tests/firka-registry-official.test.ts",
  "tests/dem-renderer-integration.test.ts",
  "tests/terrain-resolution.test.ts",
  "tests/renderer-lifecycle.test.ts",
  "tests/roads-batching.test.ts",
  "tests/tngis-roads-publication.test.ts",
  "tests/terrain-road-grounding.test.ts",
  "tests/overlays-draping.test.ts",
  "tests/hydrology-clipping.test.ts",
  "tests/waterway-network.test.ts",
  "tests/river-mixing.test.ts",
  "tests/urban-buildings.test.ts",
  "tests/environmental-data-integrity.test.ts",
  "tests/environmental-overlay-batching.test.ts",
  "tests/digital-twin-integrity-controls.test.ts",
  "tests/pointer-gestures.test.ts",
  "tests/test-db-safety.test.ts",
  "tests/request-lifecycle.test.ts",
  "tests/flood-provenance.test.ts",
  "tests/steri-provenance.test.ts",
  "tests/xai-attribution-integrity.test.ts",
  "tests/building-data-integrity.test.ts",
  "tests/canonical-provenance-core.test.ts",
  "tests/digital-twin-ui-provenance.test.ts",
  "tests/domain-api-canonical-provenance.test.ts",
  "tests/predictions-evidence-provenance.test.ts",
  "tests/groundwater-ui-provenance.test.ts",
  "tests/inference-adapter-integrity.test.ts",
  "tests/timestamp-integrity.test.ts",
];

const POSTGRES_SUITES = ["tests/postgres-integration.test.ts"];

const selectedSources = mode === "postgres" ? POSTGRES_SUITES : OFFLINE_SUITES;

try {
  const tsconfigPath = path.join(tmpBuildDir, "tsconfig.test.json");
  const tsconfig = {
    extends: path.join(rootDir, "tsconfig.json"),
    compilerOptions: {
      outDir: path.join(tmpBuildDir, "out"),
      rootDir: rootDir,
      baseUrl: rootDir,
      paths: { "@/*": ["./*"] },
      module: "commonjs",
      moduleResolution: "node",
      jsx: "react-jsx",
      noEmit: false,
      incremental: false,
    },
    include: selectedSources.map((rel) => path.join(rootDir, rel)),
  };
  fs.writeFileSync(tsconfigPath, JSON.stringify(tsconfig, null, 2));

  const tscBin = path.join(rootDir, "node_modules", "typescript", "bin", "tsc");
  const compile = spawnSync(process.execPath, [tscBin, "-p", tsconfigPath], {
    cwd: rootDir,
    stdio: "inherit",
  });
  if (compile.status !== 0) {
    process.exitCode = compile.status ?? 1;
  } else {
    const compiledTests = selectedSources.map((rel) =>
      path.join(tmpBuildDir, "out", rel.replace(/\.ts$/, ".js")),
    );
    const childEnv = {
      ...process.env,
      NODE_PATH: path.join(rootDir, "node_modules"),
    };
    if (mode === "offline") {
      childEnv.DATABASE_URL = "";
      delete childEnv.RUN_POSTGRES_INTEGRATION_TESTS;
    } else if (mode === "postgres") {
      childEnv.RUN_POSTGRES_INTEGRATION_TESTS = "1";
    }

    const run = spawnSync(process.execPath, ["--test", ...compiledTests], {
      cwd: rootDir,
      env: childEnv,
      stdio: "inherit",
    });
    process.exitCode = run.status ?? 1;
  }
} finally {
  fs.rmSync(tmpBuildDir, { recursive: true, force: true });
}

