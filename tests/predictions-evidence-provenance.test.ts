import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import test, { before } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { gradeEvidence } from "../lib/evidence/grade";
import { alertDisposition } from "../lib/evidence/gate";
import {
  PredictionInputValidationError,
  predictionService,
  validatePredictionInputs,
} from "../lib/prediction/service";
import type { TargetMetricType } from "../lib/prediction/types";

let PredictionChart: typeof import("../components/prediction/PredictionChart").default;
let PredictionsWorkspace: typeof import("../components/prediction/PredictionsWorkspace").default;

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

  ({ default: PredictionChart } = await import("../components/prediction/PredictionChart"));
  ({ default: PredictionsWorkspace } = await import("../components/prediction/PredictionsWorkspace"));
});

test("1. Predictions fail closed on missing/null inputs without substituting hardcoded defaults", async () => {
  const targetTypes: TargetMetricType[] = ["water_quality", "pollution", "flood", "groundwater"];
  const forbiddenDefaults = new Set([6.8, 2850, 45, 128, 48, 14.2, 84, 112]);

  for (const targetType of targetTypes) {
    const omitted = await predictionService.getPrediction("tnpcb_noyyal_002", targetType, {}, "+3h");
    assert.equal(omitted.status, "UNAVAILABLE");
    assert.equal(omitted.currentValue, null);
    assert.equal(omitted.predictedValue, null);
    assert.equal(omitted.confidence, null);
    assert.equal(omitted.confidenceLower95, null);
    assert.equal(omitted.confidenceUpper95, null);
    assert.equal(omitted.riskCategory, "UNAVAILABLE");
    assert.equal(omitted.mode, "UNAVAILABLE (INSUFFICIENT INPUTS)");
    assert.deepEqual(omitted.series, []);
    assert.equal(omitted.canonicalProvenance.outputProvenance, "UNAVAILABLE");
    assert.equal(omitted.canonicalProvenance.inputProvenance, "UNAVAILABLE");
    assert.equal(omitted.canonicalProvenance.measurementAvailability, "UNAVAILABLE");
    assert.equal(omitted.canonicalProvenance.uncertainty.confidence, null);

    // Ensure no plausible hardcoded defaults leaked into inputs
    for (const val of Object.values(omitted.inputs)) {
      if (typeof val === "number") {
        assert.equal(forbiddenDefaults.has(val), false, `Found hardcoded default ${val} in ${targetType}`);
      }
    }
  }

  // getAllTargetPredictions also fails closed by default
  const allDefault = await predictionService.getAllTargetPredictions("+6h");
  assert.equal(allDefault.length, 4);
  assert.equal(allDefault.every((p) => p.status === "UNAVAILABLE" && p.predictedValue === null), true);

  // Range & numeric validation rejects malformed values distinctly
  assert.throws(() => validatePredictionInputs({ ph: 19 }), PredictionInputValidationError);
  assert.throws(() => validatePredictionInputs({ ec: -1 }), PredictionInputValidationError);
  assert.throws(() => validatePredictionInputs({ industrialActivityLoadPct: 120 }), PredictionInputValidationError);
  assert.throws(() => validatePredictionInputs({ ec: Number.NaN }), PredictionInputValidationError);
});

test("2. Normal prediction outputs use MODELLED (not MEASURED), strip unsupported confidence, and never fabricate historical lookback points", async () => {
  const observedTs = "2026-12-08T10:00:00.000Z";
  const modelled = await predictionService.getPrediction(
    "obs_station_01",
    "water_quality",
    { ec: 2200, ph: 7.2, turbidity: 28, spatialContextName: "Verified Station 1" },
    "+3h",
    {
      inputProvenance: "VERIFIED_OBSERVATIONS",
      observedAt: observedTs,
      sourceName: "Verified Station Telemetry",
      sourceAuthority: "TNPCB",
    },
  );

  assert.equal(modelled.status, "AVAILABLE");
  assert.equal(modelled.mode, "MODELLED FORECAST MODE");
  assert.equal(modelled.currentValue, 2200);
  assert.equal(typeof modelled.predictedValue, "number");
  assert.equal(modelled.confidence, null);
  assert.equal(modelled.confidenceLower95, null);
  assert.equal(modelled.confidenceUpper95, null);
  assert.equal(modelled.timestamp, observedTs);

  // Heuristic output MUST be MODELLED, never MEASURED
  assert.equal(modelled.canonicalProvenance.outputProvenance, "MODELLED");
  assert.equal(modelled.canonicalProvenance.inputProvenance, "VERIFIED_OBSERVATIONS");
  assert.equal(modelled.canonicalProvenance.measurementAvailability, "AVAILABLE");
  assert.equal(modelled.canonicalProvenance.methodology?.isValidatedAgainstObservations, false);
  assert.equal(modelled.canonicalProvenance.uncertainty.available, false);
  assert.equal(modelled.canonicalProvenance.uncertainty.confidence, null);

  // Zero fabricated past 6h lookback points
  const nonForecastPoints = modelled.series.filter((p) => !p.isForecast);
  assert.equal(nonForecastPoints.length, 1);
  assert.equal(nonForecastPoints[0].timestamp, observedTs);
  assert.equal(nonForecastPoints[0].isSynthetic, false);
  assert.equal(modelled.series.every((p) => p.confidenceLower95 === null || p.confidenceLower95 === undefined), true);

  // Grounded historicalSeries is preserved without synthetic contamination
  const withHistory = await predictionService.getPrediction(
    "obs_station_01",
    "water_quality",
    {
      ec: 2200,
      historicalSeries: [
        { timestamp: "2026-12-08T08:00:00.000Z", value: 2050 },
        { timestamp: "2026-12-08T09:00:00.000Z", value: 2120 },
      ],
    },
    "+1h",
    { inputProvenance: "VERIFIED_OBSERVATIONS", observedAt: observedTs },
  );
  const histPoints = withHistory.series.filter((p) => !p.isForecast);
  assert.equal(histPoints.length, 3);
  assert.equal(histPoints.every((p) => p.pointProvenance === "MEASURED" && p.isSynthetic === false), true);
});

test("3. Explicit simulation opt-in labels SIMULATED / SYNTHETIC_DEMO clearly and isolates synthetic curves", async () => {
  const sim = await predictionService.getPrediction("tnpcb_noyyal_002", "water_quality", {}, "+3h", {
    allowSimulation: true,
  });

  assert.equal(sim.status, "SIMULATED");
  assert.equal(sim.mode, "SIMULATION MODE");
  assert.equal(sim.confidence, null);
  assert.equal(sim.confidenceLower95, null);
  assert.equal(sim.confidenceUpper95, null);
  assert.equal(sim.canonicalProvenance.outputProvenance, "SIMULATED");
  assert.equal(sim.canonicalProvenance.inputProvenance, "SYNTHETIC_DEMO");
  assert.equal(sim.canonicalProvenance.measurementAvailability, "UNAVAILABLE");
  assert.equal(sim.canonicalProvenance.uncertainty.available, false);
  assert.equal(sim.canonicalProvenance.timestamp, null);

  // Every synthetic lookback & forecast point is explicitly marked synthetic and SIMULATED
  assert.ok(sim.series.length > 3);
  assert.equal(sim.series.every((p) => p.isSynthetic === true && p.pointProvenance === "SIMULATED"), true);
  assert.match(sim.series[0].timestamp, /^Sim -6h$/);

  // Round-trips cleanly across JSON serialization
  const roundTripped = JSON.parse(JSON.stringify(sim));
  assert.equal(roundTripped.canonicalProvenance.outputProvenance, "SIMULATED");
  assert.equal(roundTripped.confidence, null);
});

test("4. Evidence grading distinguishes HISTORICAL vs MODELLED, fails closed on empty/missing inputs, and rejects missing observedAt recency inflation", () => {
  const now = new Date("2026-12-08T12:00:00.000Z");

  // 1. Empty inputs -> UNAVAILABLE, confidence null (never C_SIMULATED / 0)
  const empty = gradeEvidence([], now);
  assert.equal(empty.grade, "UNAVAILABLE");
  assert.equal(empty.confidence, null);
  assert.equal(empty.sufficient, false);
  assert.equal(empty.canonicalProvenance.outputProvenance, "UNAVAILABLE");
  assert.equal(empty.canonicalProvenance.uncertainty.confidence, null);
  assert.equal(alertDisposition({ grade: empty.grade, confidence: empty.confidence }), "Insufficient Evidence (Unavailable)");

  // 2. All missing inputs -> UNAVAILABLE, confidence null
  const allMissing = gradeEvidence([{ sourceType: "MEASURED", missing: true }], now);
  assert.equal(allMissing.grade, "UNAVAILABLE");
  assert.equal(allMissing.confidence, null);
  assert.equal(allMissing.sufficient, false);

  // 3. HISTORICAL never shares grade with MODELLED
  const modelled = gradeEvidence([{ sourceType: "MODELLED", observedAt: "2026-12-08T11:00:00.000Z" }], now);
  const historical = gradeEvidence([{ sourceType: "HISTORICAL", observedAt: "2026-12-08T11:00:00.000Z" }], now);
  assert.equal(modelled.grade, "C_MODELLED");
  assert.equal(historical.grade, "D_HISTORICAL");
  assert.notEqual(modelled.grade, historical.grade);

  // 4. Missing observedAt never defaults to 24h recent (exp(-24/168)); confidence must stay null
  const missingTimestamp = gradeEvidence([{ sourceType: "MEASURED" }], now);
  assert.equal(missingTimestamp.grade, "A_MEASURED");
  assert.equal(missingTimestamp.missingTimestampCount, 1);
  assert.equal(missingTimestamp.confidence, null);
  assert.equal(missingTimestamp.sufficient, false);
  assert.match(missingTimestamp.explanation, /observedAt/i);

  // 5. Complete timestamped MEASURED inputs yield recency-weighted confidence & Enforcement-grade disposition
  const freshMeasured = gradeEvidence(
    [{ sourceType: "MEASURED", observedAt: "2026-12-08T11:00:00.000Z" }],
    now,
  );
  assert.equal(freshMeasured.grade, "A_MEASURED");
  assert.equal(freshMeasured.sufficient, true);
  assert.ok(typeof freshMeasured.confidence === "number" && freshMeasured.confidence > 0.9);
  assert.equal(
    alertDisposition({ grade: freshMeasured.grade, confidence: freshMeasured.confidence }),
    "Enforcement-grade",
  );

  // Old timestamp lowers confidence via recency decay
  const oldMeasured = gradeEvidence(
    [{ sourceType: "MEASURED", observedAt: "2026-11-08T12:00:00.000Z" }],
    now,
  );
  assert.ok(
    typeof oldMeasured.confidence === "number" &&
      typeof freshMeasured.confidence === "number" &&
      oldMeasured.confidence < freshMeasured.confidence,
  );

  // SIMULATED inputs -> E_SIMULATED + null confidence + Demo/Scenario only
  const simulated = gradeEvidence([{ sourceType: "SIMULATED", observedAt: "2026-12-08T11:00:00.000Z" }], now);
  assert.equal(simulated.grade, "E_SIMULATED");
  assert.equal(simulated.confidence, null);
  assert.equal(alertDisposition({ grade: simulated.grade, confidence: simulated.confidence }), "Demo/Scenario only");
});

test("5. PredictionChart and PredictionsWorkspace render UNAVAILABLE and SIMULATED provenance without fabricated confidence or historical claims", async () => {
  const unavailablePred = await predictionService.getPrediction("tnpcb_noyyal_002", "water_quality", {}, "+3h");
  const unavailHtml = renderToStaticMarkup(
    React.createElement(PredictionChart, {
      prediction: unavailablePred,
      selectedHorizon: "+3h",
      onChangeHorizon: () => {},
    }),
  );
  assert.match(unavailHtml, /data-provenance="UNAVAILABLE"/);
  assert.match(unavailHtml, /Forecast Unavailable \(Insufficient Inputs\)/);
  assert.match(unavailHtml, /Unavailable \(uncalibrated\)/);
  assert.equal(unavailHtml.includes("Historical Observations (Past 6 Hours)"), false);

  const simPred = await predictionService.getPrediction("tnpcb_noyyal_002", "water_quality", {}, "+3h", {
    allowSimulation: true,
  });
  const simHtml = renderToStaticMarkup(
    React.createElement(PredictionChart, {
      prediction: simPred,
      selectedHorizon: "+3h",
      onChangeHorizon: () => {},
    }),
  );
  assert.match(simHtml, /data-provenance="SIMULATED"/);
  assert.match(simHtml, /Synthetic Demonstration Baseline &amp; Trajectory/);
  assert.equal(simHtml.includes("Historical Observations (Past 6 Hours)"), false);

  const workspaceHtml = renderToStaticMarkup(React.createElement(PredictionsWorkspace));
  assert.match(workspaceHtml, /Enable Demonstration Simulation Mode/);
});

