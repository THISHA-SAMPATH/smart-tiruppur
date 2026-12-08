import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test, { before } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describeTerrainSource, parseValidatedTerrainGrid } from "../lib/digital-twin/dem-grid";
import { createProceduralTerrainGrid } from "../lib/digital-twin/terrain";

let buildDynamicLegendSummary: typeof import("../lib/digital-twin/integrity-controls").buildDynamicLegendSummary;
let resolveTraceTargetSelection: typeof import("../lib/digital-twin/integrity-controls").resolveTraceTargetSelection;
let DataModelProvenancePanel: typeof import("../components/digital-twin/DataModelProvenancePanel").default;
let InspectorPanel: typeof import("../components/digital-twin/InspectorPanel").default;
let LayerPanel: typeof import("../components/digital-twin/LayerPanel").default;
let TelemetryBar: typeof import("../components/digital-twin/TelemetryBar").default;
let AttributionList: typeof import("../components/digital-twin/AttributionList").default;
let DigitalTwinLegend: typeof import("../components/digital-twin/DigitalTwinLegend").default;
let ScenarioModePanel: typeof import("../components/digital-twin/ScenarioModePanel").default;

const BASE_LAYERS = {
  terrain: true,
  contours: false,
  river: true,
  drainage: true,
  roads: true,
  urbanRoads: true,
  buildings: true,
  units: false,
  dischargePaths: false,
  infrastructure: false,
  vegetation: false,
  sensors: true,
  groundwater: false,
  floodRisk: false,
  pollution: false,
  sourceSensorInfluence: false,
  steriRisk: false,
};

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

  ({ buildDynamicLegendSummary, resolveTraceTargetSelection } = await import(
    "../lib/digital-twin/integrity-controls"
  ));
  ({ default: DataModelProvenancePanel } = await import("../components/digital-twin/DataModelProvenancePanel"));
  ({ default: InspectorPanel } = await import("../components/digital-twin/InspectorPanel"));
  ({ default: LayerPanel } = await import("../components/digital-twin/LayerPanel"));
  ({ default: TelemetryBar } = await import("../components/digital-twin/TelemetryBar"));
  ({ default: AttributionList } = await import("../components/digital-twin/AttributionList"));
  ({ default: DigitalTwinLegend } = await import("../components/digital-twin/DigitalTwinLegend"));
  ({ default: ScenarioModePanel } = await import("../components/digital-twin/ScenarioModePanel"));
});

test("1. Copernicus GLO-30 DSM is labelled OPEN_DATA (never MEASURED) and procedural terrain is SIMULATED (never MODELLED)", () => {
  const realDemRaw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "data/dem/derived/tiruppur-copernicus-glo30-grid.json"), "utf8"),
  );
  const realSummary = describeTerrainSource(parseValidatedTerrainGrid(realDemRaw));
  assert.equal(realSummary.badgeType, "OPEN_DATA");
  assert.equal(realSummary.canonicalProvenance?.outputProvenance, "OPEN_DATA");
  assert.equal(realSummary.canonicalProvenance?.inputProvenance, "OPEN_DATA_GEOMETRY");
  assert.equal(realSummary.canonicalProvenance?.measurementAvailability, "AVAILABLE");
  assert.equal(realSummary.canonicalProvenance?.uncertainty.confidence, null);

  const fallbackSummary = describeTerrainSource(createProceduralTerrainGrid(4, 4));
  assert.equal(fallbackSummary.badgeType, "SIMULATED");
  assert.equal(fallbackSummary.canonicalProvenance?.outputProvenance, "SIMULATED");
  assert.equal(fallbackSummary.canonicalProvenance?.inputProvenance, "SYNTHETIC_DEMO");
  assert.equal(fallbackSummary.canonicalProvenance?.measurementAvailability, "UNAVAILABLE");

  // DataModelProvenancePanel renders OPEN_DATA for real DEM and SIMULATED for fallback
  const panelRealHtml = renderToStaticMarkup(
    React.createElement(DataModelProvenancePanel, {
      steriOverview: null,
      terrainProvenance: realSummary,
      groundwaterUnavailable: true,
    }),
  );
  assert.equal(panelRealHtml.includes('data-provenance="MEASURED"'), false);
  assert.equal(panelRealHtml.includes('data-provenance="HISTORICAL"'), false);
  assert.match(panelRealHtml, /data-provenance="OPEN_DATA"/);
  assert.match(panelRealHtml, /data-provenance="UNAVAILABLE"/);

  const panelFallbackHtml = renderToStaticMarkup(
    React.createElement(DataModelProvenancePanel, {
      steriOverview: null,
      terrainProvenance: fallbackSummary,
      groundwaterUnavailable: true,
    }),
  );
  assert.match(panelFallbackHtml, /Terrain[\s\S]*data-provenance="SIMULATED"/);
  assert.equal(panelFallbackHtml.includes('data-provenance="MODELLED"'), false);

  // LayerPanel never labels Copernicus GLO-30 DSM MEASURED or fallback MODELLED
  const layerRealHtml = renderToStaticMarkup(
    React.createElement(LayerPanel, {
      layers: BASE_LAYERS,
      lighting: "day",
      activeAnalysisMode: "baseline",
      onToggleLayer: () => {},
      onSelectAnalysisMode: () => {},
      onChangeLighting: () => {},
      compareWithBaseline: false,
      onChangeCompareWithBaseline: () => {},
      steriDataUnavailable: false,
      terrainProvenance: realSummary,
    }),
  );
  assert.equal(layerRealHtml.includes('data-provenance="MEASURED"'), false);
  assert.equal(layerRealHtml.includes('data-provenance="HISTORICAL"'), false);
  assert.match(layerRealHtml, /GLO-30 DSM/);
});

test("2. UNAVAILABLE never becomes HISTORICAL across TelemetryBar, AttributionList, DigitalTwinLegend, and Terrain header", () => {
  const telemetryHtml = renderToStaticMarkup(
    React.createElement(TelemetryBar, {
      unitCount: 12,
      avgReuse: 91,
      criticalZones: null,
      groundwaterUnavailable: true,
      activeAlerts: 0,
    }),
  );
  assert.equal(telemetryHtml.includes('data-provenance="HISTORICAL"'), false);
  assert.match(telemetryHtml, /NOYYAL RIVER[\s\S]*data-provenance="OPEN_DATA"/);
  assert.match(telemetryHtml, /GROUNDWATER STRESS[\s\S]*data-provenance="UNAVAILABLE"/);
  assert.match(telemetryHtml, /LIVE SENSOR FEED[\s\S]*data-provenance="UNAVAILABLE"/);

  const attributionHtml = renderToStaticMarkup(
    React.createElement(AttributionList, { stationId: "tnpcb_noyyal_002" }),
  );
  assert.equal(attributionHtml.includes('data-provenance="HISTORICAL"'), false);
  assert.match(attributionHtml, /INSPECTION PRIORITY[\s\S]*data-provenance="UNAVAILABLE"/);

  const legendSummary = buildDynamicLegendSummary({
    layers: BASE_LAYERS,
    interactionMode: "EXPLORE",
    groundwaterAvailable: false,
  });
  assert.equal(legendSummary.badgeType, "OPEN_DATA");
  assert.equal(legendSummary.canonicalProvenance.measurementAvailability, "METADATA_ONLY");

  const legendHtml = renderToStaticMarkup(
    React.createElement(DigitalTwinLegend, {
      interactionMode: "EXPLORE",
      layers: BASE_LAYERS,
      groundwaterAvailable: false,
    }),
  );
  assert.equal(legendHtml.includes('data-provenance="HISTORICAL"'), false);
  assert.match(legendHtml, /data-provenance="OPEN_DATA"/);
});

test("3. InspectorPanel keeps OPEN_DATA/SIMULATED/UNAVAILABLE accurate, distinguishes availability, and hides unsupported confidence", () => {
  // Real DSM point -> OPEN_DATA + AVAILABLE
  const realDemInspector = renderToStaticMarkup(
    React.createElement(InspectorPanel, {
      selectedNode: {
        id: "terrain_real_11.1085_77.3411",
        name: "Tiruppur Copernicus GLO-30 DSM Point",
        type: "terrain",
        designation: "Copernicus GLO-30 DSM",
        status: "REAL_DSM",
        elevationMeters: 305,
        latitude: 11.1085,
        longitude: 77.3411,
      },
      onClose: () => {},
      onOpenProvenance: () => {},
    }),
  );
  assert.match(realDemInspector, /data-provenance="OPEN_DATA"/);
  assert.equal(realDemInspector.includes('data-provenance="MEASURED"'), false);
  assert.match(realDemInspector, /OPEN_DATA_GEOMETRY · AVAILABLE/);

  // Terrain NoData point -> UNAVAILABLE + UNAVAILABLE
  const nodataInspector = renderToStaticMarkup(
    React.createElement(InspectorPanel, {
      selectedNode: {
        id: "terrain_nodata_11.1_77.3",
        name: "Terrain Point (DEM Unavailable)",
        type: "terrain",
        designation: "Copernicus GLO-30 DSM — NoData",
        status: "UNAVAILABLE",
      },
      onClose: () => {},
      onOpenProvenance: () => {},
    }),
  );
  assert.match(nodataInspector, /data-provenance="UNAVAILABLE"/);
  assert.equal(nodataInspector.includes('data-provenance="HISTORICAL"'), false);

  // Procedural fallback point -> SIMULATED
  const procInspector = renderToStaticMarkup(
    React.createElement(InspectorPanel, {
      selectedNode: {
        id: "terrain_fallback_11.1_77.3",
        name: "Tiruppur Synthetic Terrain Point",
        type: "terrain",
        designation: "Synthetic Procedural Terrain Fallback",
        status: "PROCEDURAL_FALLBACK",
      },
      onClose: () => {},
      onOpenProvenance: () => {},
    }),
  );
  assert.match(procInspector, /data-provenance="SIMULATED"/);
  assert.equal(procInspector.includes('data-provenance="MODELLED"'), false);

  // TNPCB metadata-only station -> OPEN_DATA + METADATA_ONLY
  const sensorInspector = renderToStaticMarkup(
    React.createElement(InspectorPanel, {
      selectedNode: {
        id: "tnpcb_noyyal_002",
        name: "Kasipalayam Station",
        type: "sensor",
        designation: "NWMP Metadata",
        status: "UNAVAILABLE",
        raw: { station_id: "tnpcb_noyyal_002", measurementsAvailable: false, parameters: {} },
      },
      onClose: () => {},
      onOpenProvenance: () => {},
    }),
  );
  assert.match(sensorInspector, /data-provenance="OPEN_DATA"/);
  assert.equal(sensorInspector.includes('data-provenance="HISTORICAL"'), false);
  assert.match(sensorInspector, /Metadata Only · UNAVAILABLE/);

  // Simulated unit with legacy synthetic confidence must never display confidence percentage
  const simulatedTarget = resolveTraceTargetSelection(null, "sim_unit_007");
  assert.ok(simulatedTarget);
  assert.equal(simulatedTarget.confidence, undefined);
  const unitWithLegacyConf = { ...simulatedTarget, confidence: 0.72 };
  const unitInspector = renderToStaticMarkup(
    React.createElement(InspectorPanel, {
      selectedNode: unitWithLegacyConf,
      onClose: () => {},
      onOpenProvenance: () => {},
    }),
  );
  assert.match(unitInspector, /data-provenance="SIMULATED"/);
  assert.equal(unitInspector.includes("72%"), false);
  assert.match(unitInspector, /SYNTHETIC_DEMO · UNAVAILABLE/);

  // ScenarioModePanel renders safely without fabricated confidence
  const scenarioHtml = renderToStaticMarkup(
    React.createElement(ScenarioModePanel, {
      rainfall: 120,
      dischargeLoad: 100,
      groundwaterDraft: 110,
      steriOverview: null,
      steriBaseline: null,
      steriLoading: false,
      steriUnavailable: true,
      onChangeRainfall: () => {},
      onChangeDischargeLoad: () => {},
      onChangeGroundwaterDraft: () => {},
      onRunScenario: () => {},
    }),
  );
  assert.match(scenarioHtml, /Scenario Simulator/);
});

