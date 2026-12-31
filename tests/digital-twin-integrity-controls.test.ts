import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import {
  DEFAULT_VERTICAL_EXAGGERATION,
  geoTo3D,
  sampleTiruppurElevation,
  setActiveTerrainGrid,
  setVerticalExaggeration,
  vector3DToGeo,
} from "../lib/geo/projection";
import { parseValidatedTerrainGrid } from "../lib/digital-twin/dem-grid";
import { buildTerrainLayer } from "../lib/digital-twin/terrain";
import { buildSensorLayer, parseTNPCBStationsJson } from "../lib/digital-twin/sensors";
import {
  applyAnalysisModeLayers,
  applyGuidedTaskLayers,
  applyRoleOverlayLayers,
  applyToggleAllSimulationLayers,
  buildDynamicLegendSummary,
  buildFigureExportMetadata,
  buildSteriScenarioPayload,
  clampScenarioRainfallMm,
  computeActualScenarioComparison,
  interpretGroundwaterZonesResult,
  isTraceableEntityType,
  isTraceVisualActive,
  resolveEscapePriority,
  resolveTraceTargetSelection,
  SCENARIO_RAINFALL_MAX_MM,
  SCENARIO_RAINFALL_MIN_MM,
  shouldCommitAsyncResponse,
  transitionAnalysisModeWithTraceCleanup,
  transitionRoleWithTraceCleanup,
  transitionToolbarMode,
  type AnalysisModeKey,
  type DigitalTwinInteractionState,
} from "../lib/digital-twin/integrity-controls";
import type { SteriCityOverview } from "../lib/steri/types";
import type { LayerToggles, UserRoleOverlay } from "../components/Terrain3DViewer";
import type { LayerBuilderContext } from "../lib/digital-twin/types";

const BASE_OBSERVED_LAYERS: LayerToggles = {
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

test("Phase 3A.4.2A: Analysis modes and Role switching preserve observed GIS layers and keep fake placeholders off", () => {
  const modes: AnalysisModeKey[] = ["baseline", "steri", "water", "groundwater", "flood", "compliance"];
  for (const mode of modes) {
    const next = applyAnalysisModeLayers(BASE_OBSERVED_LAYERS, mode, { groundwaterAvailable: true });
    assert.equal(next.terrain, true, `${mode} dropped terrain`);
    assert.equal(next.river, true, `${mode} dropped river`);
    assert.equal(next.drainage, true, `${mode} dropped drainage`);
    assert.equal(next.roads, true, `${mode} dropped roads`);
    assert.equal(next.urbanRoads, true, `${mode} dropped urbanRoads`);
    assert.equal(next.buildings, true, `${mode} dropped buildings`);
    assert.equal(next.sensors, true, `${mode} dropped sensors`);
    assert.equal(next.contours, false, `${mode} enabled fake contours`);
    assert.equal(next.floodRisk, false, `${mode} enabled flat flood plane`);
  }

  // Respect user's manual building/road preference across non-baseline analysis modes & role switches
  const userCustomized: LayerToggles = { ...BASE_OBSERVED_LAYERS, buildings: false };
  const customMode = applyAnalysisModeLayers(userCustomized, "water");
  assert.equal(customMode.buildings, false);
  assert.equal(customMode.roads, true);
  assert.equal(customMode.urbanRoads, true);
  assert.equal(customMode.drainage, true);

  const roles: UserRoleOverlay[] = ["REGULATOR", "GROUNDWATER_OFFICER", "INDUSTRY", "CITIZEN"];
  for (const role of roles) {
    const next = applyRoleOverlayLayers(BASE_OBSERVED_LAYERS, role, { groundwaterAvailable: true });
    assert.equal(next.roads, true, `${role} dropped roads`);
    assert.equal(next.urbanRoads, true, `${role} dropped urbanRoads`);
    assert.equal(next.buildings, true, `${role} dropped buildings`);
    assert.equal(next.drainage, true, `${role} dropped drainage`);
    assert.equal(next.contours, false);
    assert.equal(next.floodRisk, false);
    assert.equal(next.groundwater, role === "GROUNDWATER_OFFICER");
  }

  // Toggle all simulated layers must never re-enable fake contours or flat flood plane
  const toggled = applyToggleAllSimulationLayers(BASE_OBSERVED_LAYERS, true, { groundwaterAvailable: false });
  assert.equal(toggled.units, true);
  assert.equal(toggled.contours, false);
  assert.equal(toggled.floodRisk, false);
  assert.equal(toggled.groundwater, false);
});

test("Phase 3A.4.2A: Rainfall slider bounds strictly stay inside /api/steri [-100, 200] validation limits", () => {
  assert.equal(SCENARIO_RAINFALL_MIN_MM, 50);
  assert.equal(SCENARIO_RAINFALL_MAX_MM, 150);

  assert.equal(clampScenarioRainfallMm(10), 50);
  assert.equal(clampScenarioRainfallMm(300), 150);

  const atMin = buildSteriScenarioPayload({
    mode: "SCENARIO",
    rainfallMm: SCENARIO_RAINFALL_MIN_MM,
    dischargeLoadPct: 70,
    groundwaterDraftPct: 80,
  });
  const atMax = buildSteriScenarioPayload({
    mode: "SCENARIO",
    rainfallMm: 300, // out-of-range UI value gets clamped to 150 mm (+200%)
    dischargeLoadPct: 150,
    groundwaterDraftPct: 150,
  });

  assert.equal(atMin.rainfallPctChange, 0);
  assert.equal(atMax.rainfallPctChange, 200);
  assert.ok((atMax.rainfallPctChange ?? 0) <= 200);
  assert.ok((atMax.rainfallPctChange ?? 0) >= -100);

  // Confirm UI never uses hardcoded ScenarioModePanel linear delta formulas or silent riverFlow input
  const panelSrc = fs.readFileSync(
    path.join(process.cwd(), "components/digital-twin/ScenarioModePanel.tsx"),
    "utf8",
  );
  assert.doesNotMatch(panelSrc, /\(rainfall - 50\) \/ 250/);
  assert.match(panelSrc, /Control disabled: OSM river dataset/i);
});

test("Phase 3A.4.2A: Stale scenario responses are dropped and actual STERI deltas are computed accurately", () => {
  assert.equal(shouldCommitAsyncResponse(2, 3, false), false);
  assert.equal(shouldCommitAsyncResponse(3, 3, true), false);
  assert.equal(shouldCommitAsyncResponse(3, 3, false), true);

  const makeOverview = (scores: { citywide: number; baseline: number; flood: number; pollution: number; gw: number }): SteriCityOverview => ({
    citywideScore: scores.citywide,
    citywideCategory: scores.citywide >= 0.6 ? "VERY HIGH" : "HIGH",
    totalSpatialUnits: 1,
    dominantCitywideFactor: "Relative Simulated Pollution Influence",
    weights: { pollution: 0.2, waterQuality: 0.2, flood: 0.15, groundwater: 0.15, industrialPressure: 0.15, complaintIntensity: 0.15 },
    baselineCitywideScore: scores.baseline,
    scenarioDelta: Number((scores.citywide - scores.baseline).toFixed(3)),
    scenario: {
      floodPreset: "BASELINE",
      rainfallPctChange: 0,
      industrialLoadPctChange: 0,
      pollutionLoadPctChange: 0,
      groundwaterExtractionPctChange: 0,
    },
    timestamp: new Date().toISOString(),
    modelInfo: { name: "STERI", version: "test", formula: "", description: "" },
    units: [
      {
        id: "firka_south",
        name: "Tiruppur South FIRKA",
        type: "firka",
        lat: 11.082,
        lon: 77.355,
        areaKm2: 32.8,
        steriScore: scores.citywide,
        riskCategory: scores.citywide >= 0.6 ? "VERY HIGH" : "HIGH",
        dominantFactor: "pollution",
        dominantFactorLabel: "Relative Simulated Pollution Influence",
        componentScores: {
          pollution: scores.pollution,
          waterQuality: 0.5,
          flood: scores.flood,
          groundwater: scores.gw,
          industrialPressure: 0.6,
          complaintIntensity: 0.3,
        },
        componentProvenance: {} as never,
        provenance: { realDataSources: [], simulatedDataSources: [], derivedDataSources: [], historicalDataSources: [] },
        buildingExposure: { label: "OSM building exposure indicator", buildingCount: 0, methodology: "", sourceType: "OPEN_DATA", limitation: "" },
        metrics: { activeSensors: 0, industrialUnits: 0, groundwaterStagePct: 112, recentComplaints: 0, noyyalProximityMeters: 500, elevationMetersASL: 305 },
        recommendation: "",
        confidence: 0.8,
        timestamp: new Date().toISOString(),
      },
    ],
  });

  const baseline = makeOverview({ citywide: 0.52, baseline: 0.52, flood: 0.35, pollution: 0.55, gw: 0.72 });
  const stressScenario = makeOverview({ citywide: 0.684, baseline: 0.52, flood: 0.62, pollution: 0.78, gw: 0.85 });

  const comparison = computeActualScenarioComparison(stressScenario, baseline);
  assert.equal(comparison.available, true);
  assert.equal(comparison.citywideScore, 0.684);
  assert.equal(comparison.baselineScore, 0.52);
  assert.equal(comparison.citywideDelta, 0.164);
  assert.equal(comparison.floodDeltaPct, 27);
  assert.equal(comparison.pollutionDeltaPct, 23);
  assert.equal(comparison.groundwaterDeltaPct, 13);

  const unavailableComparison = computeActualScenarioComparison(null, baseline);
  assert.equal(unavailableComparison.available, false);
  assert.equal(unavailableComparison.citywideDelta, null);
});

test("Phase 3A.4.2A: TRACE target selection uses actual target metadata and real entities cannot redirect to sim_unit_007", () => {
  // Entering TRACE with no selection picks sim_unit_007 with complete unit metadata
  const defaultTarget = resolveTraceTargetSelection(null);
  assert.ok(defaultTarget);
  assert.equal(defaultTarget.id, "sim_unit_007");
  assert.equal(defaultTarget.type, "unit");
  assert.equal(defaultTarget.isSimulated, true);
  assert.ok(defaultTarget.latitude && defaultTarget.longitude);

  // Entering TRACE with an already-selected simulated unit preserves it
  const simUnit4 = resolveTraceTargetSelection({
    id: "sim_unit_004",
    name: "Kasipalayam Dyeing Unit 004",
    type: "unit",
    latitude: 11.119,
    longitude: 77.395,
  });
  assert.equal(simUnit4?.id, "sim_unit_004");

  // Trace actions restricted strictly to simulated industrial unit/outfall entities
  assert.equal(isTraceableEntityType("unit"), true);
  assert.equal(isTraceableEntityType("outfall"), true);
  assert.equal(isTraceableEntityType("building"), false);
  assert.equal(isTraceableEntityType("road"), false);
  assert.equal(isTraceableEntityType("hydrology"), false);
  assert.equal(isTraceableEntityType("sensor"), false);
  assert.equal(isTraceableEntityType("terrain"), false);
  assert.equal(isTraceableEntityType("groundwater"), false);

  const taskLayers = applyGuidedTaskLayers(BASE_OBSERVED_LAYERS, "TRACE");
  assert.equal(taskLayers.units, true);
  assert.equal(taskLayers.dischargePaths, true);
  assert.equal(taskLayers.roads, true);
  assert.equal(taskLayers.buildings, true);
  assert.equal(taskLayers.contours, false);
  assert.equal(taskLayers.floodRisk, false);
});

test("Phase 3A.4.2A: Legend and Figure export provenance dynamically reflect active layers without baseline risk fabrication", () => {
  const baselineLegend = buildDynamicLegendSummary({
    layers: BASE_OBSERVED_LAYERS,
    interactionMode: "EXPLORE",
    groundwaterAvailable: false,
  });
  assert.equal(baselineLegend.showRiskScale, false);
  assert.equal(baselineLegend.badgeType, "OPEN_DATA");
  assert.match(baselineLegend.footerText, /Demo & modelled layers off/i);

  const simLegend = buildDynamicLegendSummary({
    layers: { ...BASE_OBSERVED_LAYERS, units: true, vegetation: true },
    interactionMode: "EXPLORE",
    groundwaterAvailable: false,
  });
  assert.equal(simLegend.badgeType, "SIMULATED");
  assert.match(simLegend.footerText, /Simulated demo overlays active/i);

  const baselineExport = buildFigureExportMetadata({
    layers: BASE_OBSERVED_LAYERS,
    interactionMode: "EXPLORE",
    terrainProvenance: {
      sourceType: "REAL",
      badgeType: "OPEN_DATA",
      datasetName: "Copernicus GLO-30 DSM",
      shortLabel: "GLO-30 DSM",
      resolutionLabel: "3-arc-sec (~92 m)",
      surfaceModelLabel: "DSM",
      verticalDatumLabel: "EGM2008 m ASL",
      limitation: "",
      nodataCount: 0,
    },
  });
  assert.equal(baselineExport.includeRiskLegend, false);
  assert.match(baselineExport.subtitle, /OBSERVED & MAPPED GIS BASELINE/i);
  assert.doesNotMatch(baselineExport.stationSummaryLine, /Measured\/Simulated/i);
  assert.doesNotMatch(baselineExport.legendTitle, /NOYYAL RIVER WATER QUALITY RISK RAMP/i);
});

test("Phase 3A.4.2A: Groundwater 503 failure resolves to unavailable state instead of fabricated metrics", () => {
  const failedState = interpretGroundwaterZonesResult({
    data: [{ zone_id: "tiruppur_north", name: "TIRUPPUR NORTH", assessment_year: 2024, num_piezometers: 3 }],
    stale: true,
    error: "Service is temporarily unavailable.",
    fetchedAt: new Date().toISOString(),
    httpStatus: 503,
  });
  assert.equal(failedState.status, "unavailable");
  assert.equal(failedState.criticalZoneCount, null);
  assert.deepEqual(failedState.zones, []);

  const liveState = interpretGroundwaterZonesResult({
    data: [
      { zone_id: "tiruppur_north", name: "TIRUPPUR NORTH", assessment_year: 2024, num_piezometers: 3 },
      { zone_id: "tiruppur_south", name: "TIRUPPUR SOUTH", assessment_year: 2024, num_piezometers: 4 },
    ],
    stale: false,
    error: null,
    fetchedAt: new Date().toISOString(),
    httpStatus: 200,
  });
  assert.equal(liveState.status, "live");
  // CGWB 2024: Tiruppur South is Critical (97.53%), Tiruppur North is Safe (60.49%).
  assert.equal(liveState.criticalZoneCount, 1);
  assert.equal(liveState.zones.length, 2);
});

test("Phase 3A.4.2A: Fake contour rings removed and unavailable TNPCB stations do not show active live pulse rings", () => {
  const dem = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "data/dem/derived/tiruppur-copernicus-glo30-grid.json"), "utf8"),
  );
  const grid = parseValidatedTerrainGrid(dem);
  setActiveTerrainGrid(grid);
  setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);

  const ctx: LayerBuilderContext = {
    scene: new THREE.Scene(),
    interactiveObjects: [],
    geoTo3D,
    vector3DToGeo,
    sampleElevation: sampleTiruppurElevation,
    terrainGrid: grid,
  };
  const terrainRes = buildTerrainLayer(ctx);
  assert.equal(terrainRes.contourGroup.children.length, 0);

  const rawStations = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "public/geo/tnpcb-noyyal-stations.json"), "utf8"),
  );
  const stations = parseTNPCBStationsJson(rawStations);
  const sensorRes = buildSensorLayer(ctx, [], true, { tnpcbStations: stations });
  assert.equal(sensorRes.renderedStations.every((s) => s.measurementsAvailable === false), true);
  assert.equal(sensorRes.pulseRingMesh?.visible, false);
});

test("Phase 3A.4.5C: Escape key closes only highest-priority active UI and Inspector close preserves 3D/TABLE", () => {
  // 1. All active -> Modal closes first
  assert.equal(
    resolveEscapePriority({
      isModalOpen: true,
      isSearchOpen: true,
      hasSelectedNode: true,
      interactionMode: "TRACE",
      activeTask: "TRACE",
    }),
    "close-modal",
  );

  // 2. Modal closed -> Search closes next
  assert.equal(
    resolveEscapePriority({
      isModalOpen: false,
      isSearchOpen: true,
      hasSelectedNode: true,
      interactionMode: "TRACE",
      activeTask: "TRACE",
    }),
    "close-search",
  );

  // 3. Search closed -> Inspector closes next
  assert.equal(
    resolveEscapePriority({
      isModalOpen: false,
      isSearchOpen: false,
      hasSelectedNode: true,
      interactionMode: "TRACE",
      activeTask: "TRACE",
    }),
    "close-inspector",
  );

  // 4. Inspector closed -> TRACE exits next
  assert.equal(
    resolveEscapePriority({
      isModalOpen: false,
      isSearchOpen: false,
      hasSelectedNode: false,
      interactionMode: "TRACE",
      activeTask: "TRACE",
    }),
    "exit-trace",
  );

  // 5. Nothing open in EXPLORE or RISK/SCENARIO -> "none" (never resets camera/viewMode/scenario)
  assert.equal(
    resolveEscapePriority({
      isModalOpen: false,
      isSearchOpen: false,
      hasSelectedNode: false,
      interactionMode: "RISK",
      activeTask: "SCENARIO",
    }),
    "none",
  );

  // Verify app/terrain/page.tsx Inspector close & Escape handling never call handleSelectTask("EXPLORE")
  const terrainPageSrc = fs.readFileSync(
    path.join(process.cwd(), "app", "terrain", "page.tsx"),
    "utf8",
  );
  assert.match(terrainPageSrc, /resolveEscapePriority/);
  assert.match(terrainPageSrc, /case "close-inspector":\s*setSelectedNode\(null\)/);
  assert.match(terrainPageSrc, /disableEscapeKey=\{true\}/);
  assert.match(terrainPageSrc, /onExitTrace=\{handleExitTrace\}/);
  const escapeEffectMatch = terrainPageSrc.match(
    /const handleKeyDown = \(e: KeyboardEvent\) => \{[\s\S]*?\}, \[[^\]]*\]\);/,
  );
  assert.ok(escapeEffectMatch?.[0]);
  assert.doesNotMatch(escapeEffectMatch[0], /handleSelectTask\(/);
  assert.doesNotMatch(escapeEffectMatch[0], /setViewMode\(/);
  // Closing Inspector via InspectorPanel preserves 3D and TABLE views without overriding viewMode
  const inspectorSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "digital-twin", "InspectorPanel.tsx"),
    "utf8",
  );
  assert.match(inspectorSrc, /disableEscapeKey/);
  assert.match(inspectorSrc, /viewMode === "TABLE"/);

  const modalSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "digital-twin", "DataProvenanceModal.tsx"),
    "utf8",
  );
  assert.match(modalSrc, /role="dialog"/);
  assert.match(modalSrc, /aria-modal="true"/);
});

test("Phase 3A.4.5C: Role changes and analysis-mode changes cleanly deactivate TRACE and stale trace indicators", () => {
  const traceUnitTarget = resolveTraceTargetSelection(null, "sim_unit_007");
  assert.ok(traceUnitTarget);

  const activeTraceState: DigitalTwinInteractionState = {
    activeTask: "TRACE",
    interactionMode: "TRACE",
    mode: "BASELINE",
    compareWithBaseline: false,
    selectedNode: traceUnitTarget,
    layers: applyGuidedTaskLayers(BASE_OBSERVED_LAYERS, "TRACE", { groundwaterAvailable: true }),
    activeRailTab: "analysis",
    activeAnalysisMode: "water",
    userRole: "REGULATOR",
  };

  assert.equal(
    isTraceVisualActive({
      interactionMode: activeTraceState.interactionMode,
      selectedNode: activeTraceState.selectedNode,
      layers: activeTraceState.layers,
    }),
    true,
  );

  // Stale trace visual is immediately false if target missing or river/units layers disabled
  assert.equal(
    isTraceVisualActive({
      interactionMode: "TRACE",
      selectedNode: null,
      layers: activeTraceState.layers,
    }),
    false,
  );
  assert.equal(
    isTraceVisualActive({
      interactionMode: "TRACE",
      selectedNode: traceUnitTarget,
      layers: { ...activeTraceState.layers, units: false },
    }),
    false,
  );

  // Switching role must clean up TRACE target, interactionMode, activeTask, and trace visuals
  for (const role of ["CITIZEN", "GROUNDWATER_OFFICER", "INDUSTRY", "REGULATOR"] as UserRoleOverlay[]) {
    const afterRole = transitionRoleWithTraceCleanup(activeTraceState, role, {
      groundwaterAvailable: true,
    });
    assert.equal(afterRole.userRole, role);
    assert.equal(afterRole.interactionMode, "EXPLORE");
    assert.equal(afterRole.activeTask, "EXPLORE");
    assert.equal(afterRole.selectedNode, null);
    assert.equal(
      isTraceVisualActive({
        interactionMode: afterRole.interactionMode,
        selectedNode: afterRole.selectedNode,
        layers: afterRole.layers,
      }),
      false,
    );
  }

  // Switching analysis mode must also clean up TRACE target, interactionMode, and activeTask
  for (const modeKey of ["baseline", "steri", "water", "groundwater", "flood", "compliance"] as AnalysisModeKey[]) {
    const afterMode = transitionAnalysisModeWithTraceCleanup(activeTraceState, modeKey, {
      groundwaterAvailable: true,
    });
    assert.equal(afterMode.activeAnalysisMode, modeKey);
    assert.notEqual(afterMode.interactionMode, "TRACE");
    assert.notEqual(afterMode.activeTask, "TRACE");
    assert.equal(afterMode.selectedNode, null);
    assert.equal(
      isTraceVisualActive({
        interactionMode: afterMode.interactionMode,
        selectedNode: afterMode.selectedNode,
        layers: afterMode.layers,
      }),
      false,
    );
  }
});

test("Phase 3A.4.5C: Baseline and Scenario toolbar controls deterministically synchronize task, risk layer, and scenario states", () => {
  const traceUnitTarget = resolveTraceTargetSelection(null, "sim_unit_007");
  const initialExplore: DigitalTwinInteractionState = {
    activeTask: "TRACE",
    interactionMode: "TRACE",
    mode: "BASELINE",
    compareWithBaseline: false,
    selectedNode: traceUnitTarget,
    layers: applyGuidedTaskLayers(BASE_OBSERVED_LAYERS, "TRACE", { groundwaterAvailable: true }),
    activeRailTab: "layers",
    activeAnalysisMode: "baseline",
    userRole: "REGULATOR",
  };

  // Switching to Scenario via toolbar cleans up TRACE, activates SCENARIO task, RISK mode, comparison & steriRisk
  const scenarioState = transitionToolbarMode(initialExplore, "SCENARIO");
  assert.equal(scenarioState.mode, "SCENARIO");
  assert.equal(scenarioState.activeTask, "SCENARIO");
  assert.equal(scenarioState.interactionMode, "RISK");
  assert.equal(scenarioState.compareWithBaseline, true);
  assert.equal(scenarioState.layers.steriRisk, true);
  assert.equal(scenarioState.selectedNode, null);
  assert.equal(scenarioState.activeRailTab, "scenario");

  // Switching back to Baseline via toolbar turns off steriRisk, comparison, scenario task & resets to EXPLORE cleanly
  const backToBaseline = transitionToolbarMode(
    {
      ...initialExplore,
      ...scenarioState,
    },
    "BASELINE",
  );
  assert.equal(backToBaseline.mode, "BASELINE");
  assert.equal(backToBaseline.activeTask, "EXPLORE");
  assert.equal(backToBaseline.interactionMode, "EXPLORE");
  assert.equal(backToBaseline.compareWithBaseline, false);
  assert.equal(backToBaseline.layers.steriRisk, false);
  assert.equal(backToBaseline.activeRailTab, "layers");
});
