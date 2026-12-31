import assert from "node:assert/strict";
import test from "node:test";
import { mixDownstream } from "../lib/simulation/river-mixing";

const base = { riverFlowM3s: 3.5, riverEc: 1400, effluentFlowM3d: 380, effluentEc: 8500 };
const last = (values: number[]) => values[values.length - 1];
const near = (actual: number, expected: number, tolerance = 0.05) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not close to ${expected}`);

test("one factory raises the river by its share of the flow and nothing more", () => {
  near(last(mixDownstream({ ...base, releasing: [false, true, false] })) - 1400, 8.91);
  near(last(mixDownstream({ ...base, riverFlowM3s: 0.5, releasing: [true, false, false] })) - 1400, 61.9);
});

test("each factory changes only the river below it", () => {
  const [a, b, c] = mixDownstream({ ...base, releasing: [false, true, true] });
  assert.equal(a, 1400);
  assert.ok(b > a && c > b);
});

test("salt is conserved whatever the order", () => {
  const q = 380 / 86_400;
  const expected = (3.5 * 1400 + 3 * q * 8500) / (3.5 + 3 * q);
  near(last(mixDownstream({ ...base, releasing: [true, true, true] })), expected, 1e-9);
});

test("no release, no flow and weaker waste are handled", () => {
  assert.deepEqual(mixDownstream({ ...base, releasing: [false, false, false] }), [1400, 1400, 1400]);
  assert.deepEqual(mixDownstream({ ...base, effluentFlowM3d: 0, releasing: [true, true, true] }), [1400, 1400, 1400]);
  assert.ok(last(mixDownstream({ ...base, riverEc: 4000, effluentEc: 1500, releasing: [true, true, true] })) < 4000);
});
