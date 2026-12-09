import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";

const ROOT_DIR = process.cwd();
const OUTPUT_PATH = path.join(ROOT_DIR, "public", "geo", "tiruppur-firka-boundaries.geojson");
const DISABLED_GENERATORS = [
  "scripts/build-real-firka-polygons.js",
  "scripts/build-firka-geojson.js",
];

function sha256(filePath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

describe("FIRKA boundary generator safety", () => {
  for (const relativeScript of DISABLED_GENERATORS) {
    it(`${relativeScript} refuses to invent geometry and leaves the boundary dataset unchanged`, () => {
      const scriptPath = path.join(ROOT_DIR, relativeScript);
      const outputBefore = sha256(OUTPUT_PATH);
      const result = spawnSync(process.execPath, [scriptPath], {
        cwd: ROOT_DIR,
        encoding: "utf8",
      });

      assert.equal(result.status, 1);
      assert.match(result.stderr, /authorized authoritative boundary dataset/i);
      assert.match(result.stderr, /No geometry was written/i);
      assert.equal(sha256(OUTPUT_PATH), outputBefore);
    });
  }
});
