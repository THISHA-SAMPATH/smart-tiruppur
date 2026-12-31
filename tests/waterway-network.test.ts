import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { INDUSTRIAL_OUTFALLS } from "../lib/digital-twin/industrial";
import {
  MAX_OUTFALL_SNAP_METERS,
  distanceMeters,
  parseWaterwayLines,
  snapToWaterway,
  traceOutfall,
} from "../lib/digital-twin/waterway-network";

const lines = parseWaterwayLines(JSON.parse(fs.readFileSync("public/geo/noyyal-river.geojson", "utf8")));
const traceUnit = (id: string) => {
  const outfall = INDUSTRIAL_OUTFALLS.find((o) => o.unit_id === id)!;
  return traceOutfall(lines, [outfall.lon, outfall.lat]);
};

test("the 2,500 m rule withholds only facility 009, as reported in the study", () => {
  assert.equal(MAX_OUTFALL_SNAP_METERS, 2500);
  const refused = INDUSTRIAL_OUTFALLS.filter((o) => traceUnit(o.unit_id).status !== "AVAILABLE").map((o) => o.unit_id);
  assert.deepEqual(refused, ["sim_unit_009"]);
  const trace = traceUnit("sim_unit_009");
  // Same figure as the 2D map; the paper's offline recomputation gives 3,744 m.
  assert.ok(trace.status === "TOO_FAR" && Math.abs(trace.snap.distanceMeters - 3740) < 1);
});

test("facility 004 snaps to the Noyyal at about 26 m", () => {
  const trace = traceUnit("sim_unit_004");
  assert.ok(trace.status === "AVAILABLE");
  assert.ok(Math.abs(trace.snap.distanceMeters - 26) < 2);
  assert.equal(lines[trace.snap.lineIndex].name, "Noyyal");
});

test("five outfalls join a tributary first, and every route is continuous and reaches the Noyyal", () => {
  const main = lines.findIndex((l) => l.name === "Noyyal");
  let tributaries = 0;
  for (const outfall of INDUSTRIAL_OUTFALLS) {
    const trace = traceUnit(outfall.unit_id);
    if (trace.status !== "AVAILABLE") continue;
    if (trace.snap.lineIndex !== main) tributaries++;
    assert.equal(trace.route.lineIndexes.at(-1), main);
    assert.equal(trace.route.lineIndexes.length, trace.route.lineStarts.length);
    for (const start of trace.route.lineStarts.slice(1)) {
      assert.ok(distanceMeters(trace.route.points[start], trace.route.points[start + 1]) <= 60);
    }
  }
  assert.equal(tributaries, 5);
});

test("no mapped waterway means no route", () => {
  assert.equal(snapToWaterway([], [77.3, 11.1]), null);
  assert.equal(traceOutfall([], [77.3, 11.1]).status, "NO_WATERWAY");
  assert.deepEqual(parseWaterwayLines({ features: [{ geometry: { type: "LineString", coordinates: [[1, null], [2, 3]] } }] }), []);
});
