import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  CGWB_TIRUPPUR_FIRKAS,
  computeGroundwaterRiskCategory,
  getFallbackGroundwaterAssessment,
} from "../lib/groundwater/firka-registry";

const CSV_PATH = path.join(
  process.cwd(), "docs", "research", "aiccons_2027", "groundwater-registry-reconciliation.csv",
);

test("every FIRKA baseline matches CGWB Tamil Nadu 2024, Annexure I", () => {
  const [header, ...rows] = fs.readFileSync(CSV_PATH, "utf8").trim().split(/\r?\n/).map((line) => line.split(","));
  const official = new Map(rows.map((row) => {
    const get = (column: string) => row[header.indexOf(column)];
    return [get("zone_id"), {
      annual_extractable_resource_ham: Number(get("official_resource_ham")),
      total_extraction_ham: Number(get("official_extraction_ham")),
      stage_percent: Number(get("official_stage_percent")),
      category: get("official_category"),
    }];
  }));

  assert.equal(CGWB_TIRUPPUR_FIRKAS.length, 33);
  assert.equal(official.size, 33);
  for (const firka of CGWB_TIRUPPUR_FIRKAS) {
    assert.deepEqual(firka.baseline, official.get(firka.zone_id), firka.name);
    assert.equal(computeGroundwaterRiskCategory(firka.baseline.stage_percent), firka.baseline.category, firka.name);
    const { simulation } = getFallbackGroundwaterAssessment(firka.zone_id);
    assert.equal(simulation.risk, firka.baseline.category, firka.name);
    assert.equal(simulation.estimated_stage_percent, firka.baseline.stage_percent, `${firka.name} at 1.0x`);
  }
});

test("CGWB category boundaries belong to the lower category", () => {
  assert.equal(computeGroundwaterRiskCategory(70), "Safe");
  assert.equal(computeGroundwaterRiskCategory(90), "Semi Critical");
  assert.equal(computeGroundwaterRiskCategory(100), "Critical");
  assert.equal(computeGroundwaterRiskCategory(100.1), "Over Exploited");
});
