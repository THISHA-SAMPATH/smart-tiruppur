import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test, { before } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as THREE from "three";
import { detectComplaintHotspots } from "../lib/citizen/engine";
import { computeActualScenarioComparison } from "../lib/digital-twin/integrity-controls";
import { buildSteriRiskOverlay } from "../lib/digital-twin/overlays";
import { ENVIRONMENTAL_SENSOR_REGISTRY } from "../lib/digital-twin/sensors";
import { createProceduralTerrainGrid } from "../lib/digital-twin/terrain";
import { geoTo3D, setActiveTerrainGrid } from "../lib/geo/projection";

let DEFAULT_STERI_WEIGHTS: typeof import("../lib/steri/calculator").DEFAULT_STERI_WEIGHTS;
let calculateSteri: typeof import("../lib/steri/calculator").calculateSteri;
let evaluateSteriModels: typeof import("../lib/steri/calculator").evaluateSteriModels;
let calculateDynamicSectorInputs: typeof import("../lib/steri/dynamic").calculateDynamicSectorInputs;
let STERI_SECTORS: typeof import("../lib/steri/dynamic").STERI_SECTORS;
let generateSteriExplanation: typeof import("../lib/xai/engine").generateSteriExplanation;
let SteriCityOverviewCard: typeof import("../components/steri/SteriCityOverviewCard").default;
let SteriSpatialGrid: typeof import("../components/steri/SteriSpatialGrid").default;
let SteriInspectorModal: typeof import("../components/steri/SteriInspectorModal").default;
let InspectorPanel: typeof import("../components/digital-twin/InspectorPanel").default;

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

  ({ DEFAULT_STERI_WEIGHTS, calculateSteri, evaluateSteriModels } = await import("../lib/steri/calculator"));
  ({ calculateDynamicSectorInputs, STERI_SECTORS } = await import("../lib/steri/dynamic"));
  ({ generateSteriExplanation } = await import("../lib/xai/engine"));
  SteriCityOverviewCard = (await import("../components/steri/SteriCityOverviewCard")).default;
  SteriSpatialGrid = (await import("../components/steri/SteriSpatialGrid")).default;
  SteriInspectorModal = (await import("../components/steri/SteriInspectorModal")).default;
  InspectorPanel = (await import("../components/digital-twin/InspectorPanel")).default;
});

test("Phase 3A.4.6C: STERI fails closed by default without silently reading synthetic sensors or demo complaints", () => {
  const overview = calculateSteri();

  assert.equal(overview.outputProvenance, "UNAVAILABLE");
  assert.equal(overview.inputBasis, "UNAVAILABLE_MEASUREMENTS");
  assert.equal(overview.hasSyntheticInputs, false);
  assert.equal(overview.hasMeasuredSensorInputs, false);
  assert.equal(overview.hasObservedComplaints, false);
  assert.equal(overview.citywideScore, null);
  assert.equal(overview.citywideCategory, "UNAVAILABLE");
  assert.equal(overview.baselineCitywideScore, null);
  assert.equal(overview.scenarioDelta, null);
  assert.equal(overview.complaintInputProvenance?.sourceType, "UNAVAILABLE");
  assert.equal(overview.complaintInputProvenance?.count, null);

  const syntheticConfidences = new Set(ENVIRONMENTAL_SENSOR_REGISTRY.map((s) => s.confidence));

  for (const unit of overview.units) {
    assert.equal(unit.steriScore, null);
    assert.equal(unit.riskCategory, "UNAVAILABLE");
    assert.equal(unit.dominantFactor, null);
    assert.equal(unit.confidence, null);
    assert.equal(syntheticConfidences.has(unit.confidence ?? -1), false);
    assert.equal(unit.componentScores.pollution, null);
    assert.equal(unit.componentScores.waterQuality, null);
    assert.equal(unit.componentScores.industrialPressure, null);
    assert.equal(unit.componentScores.complaintIntensity, null);
    assert.equal(unit.componentProvenance.pollution.sourceType, "UNAVAILABLE");
    assert.equal(unit.componentProvenance.waterQuality.sourceType, "UNAVAILABLE");
    assert.equal(unit.componentProvenance.industrialPressure.sourceType, "UNAVAILABLE");
    assert.equal(unit.componentProvenance.complaintIntensity.sourceType, "UNAVAILABLE");
    assert.equal(unit.componentProvenance.flood.sourceType, "MODELLED");
    assert.equal(unit.metrics.activeSensors, 0);
    assert.equal(unit.metrics.industrialUnits, null);
    assert.equal(unit.metrics.recentComplaints, null);
    assert.equal(unit.metrics.noyyalProximityMeters, null);
    assert.deepEqual(unit.provenance.realDataSources, []);
    assert.ok((unit.provenance.openDataMetadataSources?.length ?? 0) >= 2);
  }

  const comparison = evaluateSteriModels();
  assert.equal(comparison.steriWeighted.citywideScore, null);
  assert.equal(comparison.maxRiskConservative.citywideScore, null);
  assert.equal(comparison.comparisonMetrics.scoreDelta, null);
});

test("Phase 3A.4.6C: Empty real complaint lists never trigger DEMO_GEOSPATIAL_COMPLAINTS silently", () => {
  const sector = STERI_SECTORS[0];
  const withEmpty = calculateDynamicSectorInputs(sector, { floodPreset: "BASELINE" }, []);
  assert.equal(withEmpty.componentScores.complaintIntensity, null);
  assert.equal(withEmpty.componentProvenance.complaintIntensity.sourceType, "UNAVAILABLE");
  assert.equal(withEmpty.complaintInputSource, "UNAVAILABLE");
  assert.equal(withEmpty.metrics.recentComplaints, null);

  // detectComplaintHotspots itself requires explicit allowDemoData when no complaints are passed
  assert.deepEqual(detectComplaintHotspots(), []);
  assert.deepEqual(detectComplaintHotspots([]), []);
  assert.ok(detectComplaintHotspots(undefined, 500, { allowDemoData: true }).length > 0);

  // Persisted real complaints populate complaintIntensity as DERIVED
  const withReal = calculateDynamicSectorInputs(sector, { floodPreset: "BASELINE" }, [
    { latitude: sector.lat, longitude: sector.lon },
  ]);
  assert.equal(withReal.componentScores.complaintIntensity, 1);
  assert.equal(withReal.componentProvenance.complaintIntensity.sourceType, "DERIVED");
  assert.equal(withReal.complaintInputSource, "PERSISTED_REPORTS");
  assert.equal(withReal.metrics.recentComplaints, 1);
});

test("Phase 3A.4.6C: Null-parameter TNPCB station metadata fails closed while finite observedSensors score waterQuality as MEASURED", () => {
  const sector = STERI_SECTORS[0];

  // Metadata-only (null parameters) -> must remain UNAVAILABLE
  const nullObs = calculateDynamicSectorInputs(sector, { floodPreset: "BASELINE" }, [], {
    observedSensors: [
      {
        sensor_id: "tnpcb_noyyal_001",
        name: "Mangalam Bridge Metadata Only",
        lat: sector.lat,
        lon: sector.lon,
        ph: null,
        ec: null,
        turbidity: null,
        flow: null,
      },
    ],
  });
  assert.equal(nullObs.componentScores.waterQuality, null);
  assert.equal(nullObs.componentProvenance.waterQuality.sourceType, "UNAVAILABLE");
  assert.equal(nullObs.hasMeasuredSensorInputs, false);

  // Finite verified measurements -> waterQuality is MEASURED while unverified outfalls remain UNAVAILABLE
  const validObs = calculateDynamicSectorInputs(sector, { floodPreset: "BASELINE" }, [], {
    observedSensors: [
      {
        sensor_id: "verified_station_01",
        name: "Verified Lab Station",
        lat: sector.lat,
        lon: sector.lon,
        ph: 7.5,
        ec: 2500,
        turbidity: 25,
        flow: 120,
      },
    ],
  });
  assert.equal(typeof validObs.componentScores.waterQuality, "number");
  assert.equal(validObs.componentProvenance.waterQuality.sourceType, "MEASURED");
  assert.equal(validObs.hasMeasuredSensorInputs, true);
  assert.equal(validObs.componentScores.pollution, null);
  assert.equal(validObs.componentScores.industrialPressure, null);
});

test("Phase 3A.4.6C: Explicit demo/scenario opt-in preserves scenario calculations, labels synthetic inputs SIMULATED, and avoids fabricated confidence", () => {
  const simOverview = calculateSteri(
    DEFAULT_STERI_WEIGHTS,
    { floodPreset: "HEAVY_RAIN", rainfallPctChange: 100 },
    undefined,
    { allowSyntheticInputs: true, allowDemoComplaints: true },
  );

  assert.equal(simOverview.outputProvenance, "MODELLED");
  assert.equal(simOverview.inputBasis, "SYNTHETIC_DEMO");
  assert.equal(simOverview.hasSyntheticInputs, true);
  assert.equal(simOverview.hasMeasuredSensorInputs, false);
  assert.equal(typeof simOverview.citywideScore, "number");
  assert.ok((simOverview.scenarioDelta ?? 0) > 0);
  assert.equal(simOverview.complaintInputProvenance?.sourceType, "SIMULATED");

  for (const unit of simOverview.units) {
    assert.equal(typeof unit.steriScore, "number");
    assert.equal(unit.outputProvenance, "MODELLED");
    assert.equal(unit.confidence, null);
    assert.equal(unit.componentProvenance.pollution.sourceType, "SIMULATED");
    assert.equal(unit.componentProvenance.waterQuality.sourceType, "SIMULATED");
    assert.equal(unit.componentProvenance.industrialPressure.sourceType, "SIMULATED");
    assert.equal(unit.componentProvenance.complaintIntensity.sourceType, "SIMULATED");
    assert.equal(unit.componentProvenance.flood.sourceType, "MODELLED");
    assert.equal(unit.componentProvenance.groundwater.sourceType, "DERIVED");
    assert.deepEqual(unit.provenance.realDataSources, []);
    assert.ok(
      !unit.provenance.openDataMetadataSources?.some((s) => /Observed/i.test(s)),
      "Metadata-only TNPCB file must not claim observed pollutant readings",
    );
  }
});

test("Phase 3A.4.6C: Overlay, scenario comparison, XAI, and UI components render honest provenance without (Demo), NaN, or hardware telemetry claims", () => {
  const unavailableOverview = calculateSteri();
  const simOverview = calculateSteri(
    DEFAULT_STERI_WEIGHTS,
    { floodPreset: "HEAVY_RAIN", rainfallPctChange: 100 },
    undefined,
    { allowSyntheticInputs: true, allowDemoComplaints: true },
  );
  const simBaseline = calculateSteri(
    DEFAULT_STERI_WEIGHTS,
    { floodPreset: "BASELINE" },
    undefined,
    { allowSyntheticInputs: true, allowDemoComplaints: true },
  );

  // 1. Scenario comparison never produces NaN when unavailable
  const unavailComp = computeActualScenarioComparison(unavailableOverview, null);
  assert.equal(unavailComp.available, false);
  assert.equal(unavailComp.citywideDelta, null);

  const simComp = computeActualScenarioComparison(simOverview, simBaseline);
  assert.equal(simComp.available, true);
  assert.ok(typeof simComp.citywideDelta === "number" && Number.isFinite(simComp.citywideDelta));

  // 2. 3D STERI overlay skips unavailable sectors and never marks modelled steri_risk as isSimulated
  const grid = createProceduralTerrainGrid(16, 16);
  setActiveTerrainGrid(grid);
  try {
    const unavailableOverlay = buildSteriRiskOverlay(
      { geoTo3D, terrainGrid: grid },
      { steriOverview: unavailableOverview },
    );
    assert.equal(unavailableOverlay.interactiveMeshes.length, 0);

    const modelledOverlay = buildSteriRiskOverlay(
      { geoTo3D, terrainGrid: grid },
      { steriOverview: simOverview, steriBaseline: simBaseline },
    );
    assert.equal(modelledOverlay.interactiveMeshes.length, 6);
    for (const mesh of modelledOverlay.interactiveMeshes) {
      assert.equal(mesh.userData.provenance, "MODELLED");
      assert.equal(mesh.userData.data.isSimulated, undefined);
      assert.equal(mesh.userData.data.confidence, null);
    }
  } finally {
    setActiveTerrainGrid(null);
  }

  // 3. XAI safely handles unavailable components
  const xaiUnavailable = generateSteriExplanation(unavailableOverview.units[0]);
  assert.equal(xaiUnavailable.overallCategory, "UNAVAILABLE");
  assert.equal(xaiUnavailable.provenance, "UNAVAILABLE");
  assert.equal(xaiUnavailable.overallScore, null);
  assert.equal(xaiUnavailable.confidence, null);
  assert.equal(xaiUnavailable.contributions.length, 0);

  // 4. Rendered React UI markup: no NaN, no "(Demo)" on steri_risk, no "3 Hardware"
  const unavailCardHtml = renderToStaticMarkup(
    React.createElement(SteriCityOverviewCard, { overview: unavailableOverview }),
  );
  assert.match(unavailCardHtml, /Unavailable/);
  assert.equal(/NaN/.test(unavailCardHtml), false);

  const unavailGridHtml = renderToStaticMarkup(
    React.createElement(SteriSpatialGrid, {
      units: unavailableOverview.units,
      onSelectUnit: () => undefined,
    }),
  );
  assert.match(unavailGridHtml, /Unavail\./);
  assert.equal(/NaN/.test(unavailGridHtml), false);

  const modalHtml = renderToStaticMarkup(
    React.createElement(SteriInspectorModal, {
      unit: simOverview.units[0],
      onClose: () => undefined,
    }),
  );
  assert.match(modalHtml, /Unvalidated \(Synthetic\/Estimated\)/);
  assert.match(modalHtml, /OPEN DATA METADATA \(NON-MEASUREMENT\)/);
  assert.equal(/65%|66%|68%/.test(modalHtml), false);

  const unit = simOverview.units[0];
  const inspectorHtml = renderToStaticMarkup(
    React.createElement(InspectorPanel, {
      selectedNode: {
        id: unit.id,
        name: unit.name,
        type: "steri_risk",
        designation: `${unit.riskCategory} Environmental Risk Tier`,
        status: unit.riskCategory,
        steriScore: unit.steriScore ?? undefined,
        riskCategory: unit.riskCategory,
        dominantFactorLabel: unit.dominantFactorLabel,
        componentScores: unit.componentScores,
        componentProvenance: unit.componentProvenance,
        confidence: unit.confidence ?? undefined,
        outputProvenance: unit.outputProvenance,
        hasSyntheticInputs: unit.hasSyntheticInputs,
        hasMeasuredSensorInputs: unit.hasMeasuredSensorInputs,
      },
      onClose: () => undefined,
      onOpenProvenance: () => undefined,
    }),
  );
  assert.equal(/\(Demo\)/.test(inspectorHtml), false);
  assert.match(inspectorHtml, /Modelled \(Synthetic Inputs\)/);
  assert.match(inspectorHtml, /SIMULATED/);

  const routeSrc = fs.readFileSync(path.join(process.cwd(), "app/api/steri/route.ts"), "utf8");
  assert.match(routeSrc, /allowSyntheticInputs/);
  assert.match(routeSrc, /allowDemoComplaints/);
});

