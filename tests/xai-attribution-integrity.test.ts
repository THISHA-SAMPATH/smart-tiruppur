import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test, { before } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEMO_INDUSTRIAL_CIRCULARITY_FACILITIES } from "../lib/circularity/engine";

let buildRiverGraph: typeof import("../lib/attribution/engine").buildRiverGraph;
let rankUpstreamSources: typeof import("../lib/attribution/engine").rankUpstreamSources;
let evaluateUpstreamInspectionPriority: typeof import("../lib/attribution/engine").evaluateUpstreamInspectionPriority;
let DEFAULT_FLOW_VELOCITY_MPS: typeof import("../lib/attribution/engine").DEFAULT_FLOW_VELOCITY_MPS;
let generateAttributionExplanation: typeof import("../lib/xai/engine").generateAttributionExplanation;
let generateSteriExplanation: typeof import("../lib/xai/engine").generateSteriExplanation;
let generateWaterQualityExplanation: typeof import("../lib/xai/engine").generateWaterQualityExplanation;
let calculateSteri: typeof import("../lib/steri/calculator").calculateSteri;
let ExplainableRiskCard: typeof import("../components/xai/ExplainableRiskCard").default;
let AttributionList: typeof import("../components/digital-twin/AttributionList").default;

before(async () => {
  const buildRoot = path.resolve(__dirname, "..");
  const projectRoot = process.cwd();
  const moduleInternals = Module as unknown as {
    _resolveFilename: (
      request: string,
      parent: NodeModule | undefined,
      isMain: boolean,
      options?: unknown,
    ) => string;
  };
  const origResolve = moduleInternals._resolveFilename;
  moduleInternals._resolveFilename = function (request, parent, isMain, options) {
    if (request.startsWith("@/")) {
      const mapped = path.join(buildRoot, request.slice(2));
      return origResolve.call(this, mapped, parent, isMain, options);
    }
    if (request.startsWith(projectRoot) && !request.includes("node_modules")) {
      const rel = path.relative(projectRoot, request);
      return origResolve.call(this, path.join(buildRoot, rel), parent, isMain, options);
    }
    return origResolve.call(this, request, parent, isMain, options);
  };

  ({
    buildRiverGraph,
    rankUpstreamSources,
    evaluateUpstreamInspectionPriority,
    DEFAULT_FLOW_VELOCITY_MPS,
  } = await import("../lib/attribution/engine"));
  ({
    generateAttributionExplanation,
    generateSteriExplanation,
    generateWaterQualityExplanation,
  } = await import("../lib/xai/engine"));
  ({ calculateSteri } = await import("../lib/steri/calculator"));
  ExplainableRiskCard = (await import("../components/xai/ExplainableRiskCard")).default;
  AttributionList = (await import("../components/digital-twin/AttributionList")).default;
});

function loadRiverGraph() {
  const raw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "public/geo/noyyal-river.geojson"), "utf8"),
  );
  return buildRiverGraph(raw);
}

test("Phase 3A.4.6D: Attribution ranking fails closed without observed telemetry, omits fabricated 0.35 confidence, and preserves missing timestamps as null", () => {
  const graph = loadRiverGraph();
  assert.ok(graph.length > 0);

  // 1. Default without allowSyntheticInputs and without verified station -> fails closed
  const defaultCandidates = rankUpstreamSources(graph, "sensor_002");
  assert.deepEqual(defaultCandidates, []);

  const defaultEval = evaluateUpstreamInspectionPriority(graph, "tnpcb_noyyal_002", null, DEFAULT_FLOW_VELOCITY_MPS, {
    station: {
      sensor_id: "tnpcb_noyyal_002",
      name: "Noyyal River at Kasipalayam Bridge",
      lat: 11.11975,
      lon: 77.39716,
      measurementsAvailable: false,
      sourceType: "UNAVAILABLE",
    },
  });
  assert.equal(defaultEval.status, "UNAVAILABLE");
  assert.equal(defaultEval.provenance, "UNAVAILABLE");
  assert.equal(defaultEval.observedAt, null);
  assert.deepEqual(defaultEval.candidates, []);

  // 2. Explicit synthetic opt-in without timestamps -> SIMULATED, confidence=null, observedAt=null, timing=null, complaints=null
  const simNoTs = evaluateUpstreamInspectionPriority(graph, "sensor_002", null, DEFAULT_FLOW_VELOCITY_MPS, {
    allowSyntheticInputs: true,
  });
  assert.equal(simNoTs.status, "SIMULATED");
  assert.equal(simNoTs.provenance, "SIMULATED");
  assert.equal(simNoTs.observedAt, null);
  assert.ok(simNoTs.candidates.length > 0);

  const simInvalidTs = evaluateUpstreamInspectionPriority(
    graph,
    "sensor_002",
    "2026-02-31T12:00:00Z",
    DEFAULT_FLOW_VELOCITY_MPS,
    { allowSyntheticInputs: true },
  );
  assert.equal(simInvalidTs.observedAt, null);
  assert.equal(simInvalidTs.candidates.every((candidate) => candidate.observedAt === null), true);
  assert.equal(simInvalidTs.candidates.every((candidate) => candidate.breakdown.timing === null), true);

  for (const cand of simNoTs.candidates) {
    assert.equal(cand.provenance, "SIMULATED");
    assert.equal(cand.confidence, null);
    assert.notEqual(cand.confidence as unknown, 0.35);
    assert.equal(cand.observedAt, null);
    assert.equal(cand.breakdown.timing, null);
    assert.equal(cand.breakdown.complaints, null);
    assert.equal(cand.isVerifiedCausalProof, false);
    assert.match(cand.caveat, /not proof of discharge or causal attribution/i);
    assert.equal(/Bayesian/i.test(cand.caveat), false);
  }

  // 3. Real timestamp delta genuinely alters timingScore rather than producing zero diff
  const obsTs = "2026-12-08T10:00:00.000Z";
  const matchingRelease = "2026-12-08T02:00:00.000Z"; // 8 hours earlier
  const farRelease = "2026-12-01T00:00:00.000Z"; // ~178 hours earlier
  const rankedNear = rankUpstreamSources(graph, "sensor_002", obsTs, DEFAULT_FLOW_VELOCITY_MPS, {
    allowSyntheticInputs: true,
    sourceTimestamps: { sim_unit_007: matchingRelease },
  });
  const rankedFar = rankUpstreamSources(graph, "sensor_002", obsTs, DEFAULT_FLOW_VELOCITY_MPS, {
    allowSyntheticInputs: true,
    sourceTimestamps: { sim_unit_007: farRelease },
  });
  const u7Near = rankedNear.find((c) => c.unitId === "sim_unit_007")!;
  const u7Far = rankedFar.find((c) => c.unitId === "sim_unit_007")!;
  assert.equal(u7Near.observedAt, obsTs);
  assert.ok(typeof u7Near.breakdown.timing === "number" && typeof u7Far.breakdown.timing === "number");
  assert.notEqual(u7Near.breakdown.timing, u7Far.breakdown.timing);
});

test("Phase 3A.4.6D: XAI attribution & water-quality generators eliminate fabricated claims and return explicit UNAVAILABLE states when evidence is missing", () => {
  // 1. Missing attribution evidence -> explicit UNAVAILABLE state, no 3,450 uS/cm, no Hardware Kasipalayam, no Bayesian SHAP
  const unavailAttr = generateAttributionExplanation({
    unitId: "sim_unit_007",
    unitName: "Angeripalayam Processing 007",
  });
  assert.equal(unavailAttr.provenance, "UNAVAILABLE");
  assert.equal(unavailAttr.explanationType, "UNAVAILABLE");
  assert.equal(unavailAttr.overallScore, null);
  assert.equal(unavailAttr.confidence, null);
  assert.equal(unavailAttr.uncertaintyMargin, null);
  assert.equal(unavailAttr.timestamp, null);
  assert.deepEqual(unavailAttr.contributions, []);
  assert.deepEqual(unavailAttr.inputDataSources, []);

  const serializedUnavail = JSON.stringify(unavailAttr);
  assert.equal(/3,450/.test(serializedUnavail), false);
  assert.equal(/Hardware Kasipalayam Station Telemetry/i.test(serializedUnavail), false);
  assert.equal(/Bayesian/i.test(serializedUnavail), false);
  assert.equal(/SHAP/i.test(serializedUnavail), false);

  // 2. Valid heuristic candidate ranking retains SIMULATED provenance, null confidence, and non-causal label
  const simAttr = generateAttributionExplanation({
    unitId: "sim_unit_007",
    unitName: "Angeripalayam Processing 007",
    score: 0.72,
    distanceMeters: 4200,
    travelTimeHours: 4.67,
    breakdown: { distance: 0.657, timing: null, load: 0.85, complaints: null },
    confidence: null,
    provenance: "SIMULATED",
    observedAt: null,
  });
  assert.equal(simAttr.provenance, "SIMULATED");
  assert.equal(simAttr.explanationType, "HEURISTIC_RANKING");
  assert.equal(simAttr.overallCategory, "INSPECTION PRIORITY CANDIDATE");
  assert.equal(simAttr.confidence, null);
  assert.equal(simAttr.timestamp, null);
  assert.equal(simAttr.contributions.length, 2); // Only non-null factors (distance & load)
  assert.equal(/Bayesian|SHAP|3,450|Hardware Kasipalayam/i.test(JSON.stringify(simAttr)), false);

  // 3. Water quality explanation fails closed on null inputs & never claims 0.95 hardware telemetry
  const unavailWq = generateWaterQualityExplanation("Test Station", null, null, null);
  assert.equal(unavailWq.provenance, "UNAVAILABLE");
  assert.equal(unavailWq.overallScore, null);
  assert.equal(unavailWq.confidence, null);
  assert.equal(unavailWq.timestamp, null);
  assert.deepEqual(unavailWq.contributions, []);

  const estWq = generateWaterQualityExplanation("Simulated Point", 2200, 7.2, 30, {
    provenance: "SIMULATED",
  });
  assert.equal(estWq.provenance, "SIMULATED");
  assert.equal(estWq.confidence, null);
  assert.equal(estWq.timestamp, null);
  assert.equal(/TNPCB Online Continuous Station Hardware Telemetry/i.test(JSON.stringify(estWq)), false);
});

test("Phase 3A.4.6D: Modelled STERI explanations retain MODELLED provenance while UI components & other modules avoid fabricated claims", () => {
  const simSteri = calculateSteri(undefined, undefined, undefined, {
    allowSyntheticInputs: true,
    allowDemoComplaints: true,
  });
  const xaiModelled = generateSteriExplanation(simSteri.units[0]);
  assert.equal(xaiModelled.provenance, "MODELLED");
  assert.equal(xaiModelled.explanationType, "DETERMINISTIC_RISK_FACTOR");
  assert.equal(typeof xaiModelled.overallScore, "number");
  assert.equal(xaiModelled.confidence, null);
  assert.equal(xaiModelled.uncertaintyMargin, null);
  assert.match(xaiModelled.methodDescription, /deterministic weighted-sum multi-criteria factor decomposition/i);
  assert.equal(/Bayesian|SHAP/i.test(xaiModelled.methodDescription), false);

  // ExplainableRiskCard renders MODELLED, Documented Inputs (not Verified Inputs), and Confidence Unavailable
  const modelledCardHtml = renderToStaticMarkup(
    React.createElement(ExplainableRiskCard, { explanation: xaiModelled }),
  );
  assert.match(modelledCardHtml, /MODELLED/);
  assert.match(modelledCardHtml, /Confidence Unavailable/);
  assert.match(modelledCardHtml, /Documented Input/);
  assert.equal(/Verified Inputs/.test(modelledCardHtml), false);
  assert.equal(/SHAP AI/.test(modelledCardHtml), false);

  // ExplainableRiskCard renders UNAVAILABLE honestly
  const unavailAttr = generateAttributionExplanation({
    unitId: "sim_unit_007",
    unitName: "Angeripalayam Processing 007",
  });
  const unavailCardHtml = renderToStaticMarkup(
    React.createElement(ExplainableRiskCard, { explanation: unavailAttr }),
  );
  assert.match(unavailCardHtml, /EXPLANATION UNAVAILABLE/);
  assert.match(unavailCardHtml, /Timestamp unavailable/);
  assert.equal(/NaN/.test(unavailCardHtml), false);

  // AttributionList renders honest UNAVAILABLE message initially instead of hiding behind silent null
  const attrListHtml = renderToStaticMarkup(
    React.createElement(AttributionList, { stationId: "tnpcb_noyyal_002" }),
  );
  assert.match(attrListHtml, /UNAVAILABLE/);
  assert.equal(/Bayesian/.test(attrListHtml), false);

  // No hardcoded 3,450 uS/cm or fake Bayesian engine strings remain in runtime files
  const u7 = DEMO_INDUSTRIAL_CIRCULARITY_FACILITIES.find((u) => u.unit_id === "unit_007")!;
  assert.equal(/3,450|Bayesian/i.test(u7.anomalyNotes || ""), false);

  for (const rel of [
    "lib/xai/engine.ts",
    "lib/attribution/engine.ts",
    "app/api/attribution/route.ts",
    "components/TnpcbAuditReportModal.tsx",
    "components/MonsoonRainSimulator.tsx",
    "components/prediction/PredictionsWorkspace.tsx",
  ]) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.equal(/3,450/.test(src), false, `${rel} retained hardcoded 3,450`);
    assert.equal(/Hardware Kasipalayam Station Telemetry/i.test(src), false, `${rel} claimed hardware telemetry`);
  }
});
