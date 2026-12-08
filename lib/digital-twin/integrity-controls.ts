import {
  INDUSTRIAL_OUTFALLS,
  INDUSTRIAL_UNITS_GEO,
  type IndustrialOutfall,
  type IndustrialUnitGeo,
} from "./industrial";
import { CGWB_TIRUPPUR_FIRKAS } from "../groundwater/firka-registry";
import type { TerrainSourceSummary } from "./dem-grid";
import type { LayerToggles, SelectedNodeInfo, UserRoleOverlay } from "../../components/Terrain3DViewer";
import type { FetchResult } from "../api";
import type { GroundwaterZone } from "../types";
import type { SteriCityOverview, SteriScenarioInput } from "../steri/types";
import type { CanonicalProvenance } from "../provenance/types";
import { buildCanonicalProvenance } from "../provenance/adapters";

export const SCENARIO_RAINFALL_BASELINE_MM = 50;
export const SCENARIO_RAINFALL_MIN_MM = 50;
export const SCENARIO_RAINFALL_MAX_MM = 150;
export const SCENARIO_RAINFALL_DEFAULT_MM = 120;

export const SCENARIO_DISCHARGE_MIN_PCT = 70;
export const SCENARIO_DISCHARGE_MAX_PCT = 150;

export const SCENARIO_GW_DRAFT_MIN_PCT = 80;
export const SCENARIO_GW_DRAFT_MAX_PCT = 150;

export type AnalysisModeKey =
  | "baseline"
  | "steri"
  | "water"
  | "groundwater"
  | "flood"
  | "compliance";

export type GuidedTaskKey = "EXPLORE" | "TRACE" | "FLOOD" | "SCENARIO";

/**
 * Normalizes layer flags so fake ring contours and uncalibrated flat flood planes
 * remain disabled across all state transitions until scientifically implemented.
 */
function withDisabledScientificPlaceholders(layers: LayerToggles): LayerToggles {
  return {
    ...layers,
    contours: false,
    floodRisk: false,
  };
}

/**
 * Ensures core observed/mapped GIS defaults exist when preserving user layer toggles.
 */
function ensureObservedBaseDefaults(prev: LayerToggles): LayerToggles {
  return {
    ...prev,
    terrain: prev.terrain ?? true,
    river: prev.river ?? true,
    drainage: prev.drainage ?? true,
    roads: prev.roads ?? true,
    urbanRoads: prev.urbanRoads ?? true,
    buildings: prev.buildings ?? true,
    sensors: prev.sensors ?? true,
  };
}

export function applyAnalysisModeLayers(
  prev: LayerToggles,
  modeKey: AnalysisModeKey,
  options: { groundwaterAvailable?: boolean } = {},
): LayerToggles {
  const base = ensureObservedBaseDefaults(prev);
  const gwEnabled = options.groundwaterAvailable !== false;

  switch (modeKey) {
    case "baseline":
      return withDisabledScientificPlaceholders({
        ...base,
        terrain: true,
        river: true,
        drainage: true,
        roads: true,
        urbanRoads: true,
        buildings: true,
        sensors: true,
        units: false,
        dischargePaths: false,
        infrastructure: false,
        vegetation: false,
        groundwater: false,
        pollution: false,
        sourceSensorInfluence: false,
        steriRisk: false,
      });
    case "steri":
      return withDisabledScientificPlaceholders({
        ...base,
        units: false,
        groundwater: gwEnabled,
        pollution: true,
        steriRisk: true,
      });
    case "water":
      return withDisabledScientificPlaceholders({
        ...base,
        units: true,
        dischargePaths: true,
        groundwater: false,
        pollution: true,
        sourceSensorInfluence: true,
        steriRisk: false,
      });
    case "groundwater":
      return withDisabledScientificPlaceholders({
        ...base,
        units: false,
        groundwater: gwEnabled,
        pollution: false,
        steriRisk: false,
      });
    case "flood":
      // Flat flood plane disabled until DEM-relative depth model exists;
      // preserve observed roads, buildings, river & hydrology cleanly.
      return withDisabledScientificPlaceholders({
        ...base,
        units: false,
        groundwater: false,
        pollution: false,
        steriRisk: true,
      });
    case "compliance":
      return withDisabledScientificPlaceholders({
        ...base,
        units: true,
        dischargePaths: true,
        groundwater: gwEnabled,
        pollution: true,
        sourceSensorInfluence: true,
      });
  }
}

export function applyRoleOverlayLayers(
  prev: LayerToggles,
  role: UserRoleOverlay,
  options: { groundwaterAvailable?: boolean } = {},
): LayerToggles {
  const base = ensureObservedBaseDefaults(prev);
  const gwAvailable = options.groundwaterAvailable !== false;

  return withDisabledScientificPlaceholders({
    ...base,
    units: false,
    dischargePaths: false,
    pollution: false,
    sourceSensorInfluence: false,
    infrastructure: false,
    vegetation: false,
    steriRisk: false,
    groundwater: role === "GROUNDWATER_OFFICER" && gwAvailable,
  });
}

export function applyGuidedTaskLayers(
  prev: LayerToggles,
  task: GuidedTaskKey,
  options: { groundwaterAvailable?: boolean } = {},
): LayerToggles {
  const base = ensureObservedBaseDefaults(prev);
  const gwAvailable = options.groundwaterAvailable !== false;

  switch (task) {
    case "EXPLORE":
      return withDisabledScientificPlaceholders({
        ...base,
        terrain: true,
        river: true,
        drainage: true,
        roads: true,
        urbanRoads: true,
        buildings: true,
        sensors: true,
        units: false,
        dischargePaths: false,
        infrastructure: false,
        vegetation: false,
        groundwater: false,
        pollution: false,
        sourceSensorInfluence: false,
        steriRisk: false,
      });
    case "TRACE":
      return withDisabledScientificPlaceholders({
        ...base,
        units: true,
        dischargePaths: true,
        pollution: true,
        sensors: true,
        sourceSensorInfluence: true,
      });
    case "FLOOD":
      return withDisabledScientificPlaceholders({
        ...base,
        buildings: true,
        river: true,
        steriRisk: true,
      });
    case "SCENARIO":
      return withDisabledScientificPlaceholders({
        ...base,
        steriRisk: true,
        groundwater: gwAvailable,
        buildings: true,
        river: true,
      });
  }
}

export function applyToggleAllSimulationLayers(
  prev: LayerToggles,
  enabled: boolean,
  options: { groundwaterAvailable?: boolean } = {},
): LayerToggles {
  const gwAvailable = options.groundwaterAvailable !== false;
  return withDisabledScientificPlaceholders({
    ...prev,
    units: enabled,
    dischargePaths: enabled,
    pollution: enabled,
    sourceSensorInfluence: enabled,
    infrastructure: enabled,
    vegetation: enabled,
    groundwater: enabled && gwAvailable,
    steriRisk: enabled,
  });
}

export function clampScenarioRainfallMm(value: number): number {
  if (!Number.isFinite(value)) return SCENARIO_RAINFALL_DEFAULT_MM;
  return Math.min(SCENARIO_RAINFALL_MAX_MM, Math.max(SCENARIO_RAINFALL_MIN_MM, Math.round(value)));
}

export function clampPctChange(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(200, Math.max(-100, Math.round(value)));
}

export function buildSteriScenarioPayload(params: {
  mode: "BASELINE" | "SCENARIO";
  rainfallMm: number;
  dischargeLoadPct: number;
  groundwaterDraftPct: number;
}): SteriScenarioInput {
  if (params.mode !== "SCENARIO") {
    return {
      floodPreset: "BASELINE",
      rainfallPctChange: 0,
      industrialLoadPctChange: 0,
      pollutionLoadPctChange: 0,
      groundwaterExtractionPctChange: 0,
    };
  }

  const rainfall = clampScenarioRainfallMm(params.rainfallMm);
  const rainfallPctChange = clampPctChange(
    ((rainfall - SCENARIO_RAINFALL_BASELINE_MM) / SCENARIO_RAINFALL_BASELINE_MM) * 100,
  );
  const floodPreset =
    rainfall >= 140
      ? "EXTREME_RAIN"
      : rainfall >= 110
        ? "HEAVY_RAIN"
        : rainfall >= 60
          ? "MODERATE_RAIN"
          : "BASELINE";
  const loadPct = clampPctChange(params.dischargeLoadPct - 100);
  const gwPct = clampPctChange(params.groundwaterDraftPct - 100);

  return {
    floodPreset,
    rainfallPctChange,
    industrialLoadPctChange: loadPct,
    pollutionLoadPctChange: loadPct,
    groundwaterExtractionPctChange: gwPct,
  };
}

export interface ActualScenarioComparison {
  available: boolean;
  citywideScore: number | null;
  baselineScore: number | null;
  citywideDelta: number | null;
  floodDeltaPct: number | null;
  pollutionDeltaPct: number | null;
  groundwaterDeltaPct: number | null;
}

export function computeActualScenarioComparison(
  steriOverview: SteriCityOverview | null,
  steriBaseline: SteriCityOverview | null,
): ActualScenarioComparison {
  if (!steriOverview || steriOverview.citywideScore === null || !Number.isFinite(steriOverview.citywideScore)) {
    return {
      available: false,
      citywideScore: null,
      baselineScore: null,
      citywideDelta: null,
      floodDeltaPct: null,
      pollutionDeltaPct: null,
      groundwaterDeltaPct: null,
    };
  }

  const baseScore =
    steriBaseline?.citywideScore ??
    steriOverview.baselineCitywideScore ??
    steriOverview.citywideScore;
  const citywideDelta =
    baseScore !== null && Number.isFinite(baseScore)
      ? Number((steriOverview.citywideScore - baseScore).toFixed(3))
      : null;

  if (!steriBaseline || steriOverview.units.length === 0 || steriBaseline.units.length === 0) {
    return {
      available: true,
      citywideScore: steriOverview.citywideScore,
      baselineScore: baseScore,
      citywideDelta,
      floodDeltaPct: null,
      pollutionDeltaPct: null,
      groundwaterDeltaPct: null,
    };
  }

  const baseById = new Map(steriBaseline.units.map((u) => [u.id, u]));
  let floodDiffSum = 0;
  let floodMatched = 0;
  let pollDiffSum = 0;
  let pollMatched = 0;
  let gwDiffSum = 0;
  let gwMatched = 0;

  for (const unit of steriOverview.units) {
    const baseUnit = baseById.get(unit.id);
    if (!baseUnit) continue;
    if (
      typeof unit.componentScores.flood === "number" &&
      typeof baseUnit.componentScores.flood === "number"
    ) {
      floodDiffSum += unit.componentScores.flood - baseUnit.componentScores.flood;
      floodMatched++;
    }
    if (
      typeof unit.componentScores.pollution === "number" &&
      typeof baseUnit.componentScores.pollution === "number"
    ) {
      pollDiffSum += unit.componentScores.pollution - baseUnit.componentScores.pollution;
      pollMatched++;
    }
    gwDiffSum += unit.componentScores.groundwater - baseUnit.componentScores.groundwater;
    gwMatched++;
  }

  if (floodMatched === 0 && pollMatched === 0 && gwMatched === 0) {
    return {
      available: true,
      citywideScore: steriOverview.citywideScore,
      baselineScore: baseScore,
      citywideDelta,
      floodDeltaPct: null,
      pollutionDeltaPct: null,
      groundwaterDeltaPct: null,
    };
  }

  return {
    available: true,
    citywideScore: steriOverview.citywideScore,
    baselineScore: baseScore,
    citywideDelta,
    floodDeltaPct: floodMatched > 0 ? Math.round((floodDiffSum / floodMatched) * 100) : null,
    pollutionDeltaPct: pollMatched > 0 ? Math.round((pollDiffSum / pollMatched) * 100) : null,
    groundwaterDeltaPct: gwMatched > 0 ? Math.round((gwDiffSum / gwMatched) * 100) : null,
  };
}

export function shouldCommitAsyncResponse(
  requestSeq: number,
  latestSeq: number,
  aborted: boolean,
): boolean {
  return !aborted && requestSeq === latestSeq;
}

export function isTraceableEntityType(nodeType: SelectedNodeInfo["type"] | undefined): boolean {
  return nodeType === "unit" || nodeType === "outfall";
}

function buildSimulatedUnitSelectedInfo(
  unit: IndustrialUnitGeo,
  outfall?: IndustrialOutfall,
): SelectedNodeInfo {
  return {
    id: unit.unit_id,
    name: `${unit.name} (Simulated Demo)`,
    type: "unit",
    designation: `${unit.type} · Simulated Demo (Not Official Registry)`,
    status: unit.status,
    statusSymbol: unit.status === "INVESTIGATE" ? "!" : unit.status === "WARNING" ? "▲" : "●",
    compliance: "SIMULATED DEMO",
    reusePercent: unit.reuse,
    flowRate: unit.flow,
    latitude: unit.lat,
    longitude: unit.lon,
    isSimulated: true,
    canonicalProvenance: buildCanonicalProvenance({
      outputProvenance: "SIMULATED",
      inputProvenance: "SYNTHETIC_DEMO",
      measurementAvailability: "UNAVAILABLE",
      sources: [
        {
          name: unit.name,
          authority: null,
          datasetStage: "simulated_demo_registry",
          hasTelemetryReadings: false,
          caveats: ["Synthetic placeholder facility; not an official factory registry or telemetry feed."],
        },
      ],
      uncertainty: { supported: false, basis: "UNVALIDATED_SYNTHETIC" },
    }),
    raw: { unit, outfall },
  };
}

export function resolveTraceTargetSelection(
  currentNode: SelectedNodeInfo | null | undefined,
  preferredUnitId = "sim_unit_007",
): SelectedNodeInfo | null {
  if (currentNode?.type === "unit") {
    const rawUnit = currentNode.raw?.unit as IndustrialUnitGeo | undefined;
    if (rawUnit) {
      return currentNode;
    }
    const idx = INDUSTRIAL_UNITS_GEO.findIndex((u) => u.unit_id === currentNode.id);
    if (idx >= 0) {
      return buildSimulatedUnitSelectedInfo(INDUSTRIAL_UNITS_GEO[idx], INDUSTRIAL_OUTFALLS[idx]);
    }
    return currentNode;
  }

  if (currentNode?.type === "outfall") {
    const rawUnit = currentNode.raw?.unit as IndustrialUnitGeo | undefined;
    const rawOutfall = currentNode.raw?.outfall as IndustrialOutfall | undefined;
    if (rawUnit) {
      return buildSimulatedUnitSelectedInfo(rawUnit, rawOutfall);
    }
  }

  const targetIdx = INDUSTRIAL_UNITS_GEO.findIndex((u) => u.unit_id === preferredUnitId);
  const idx = targetIdx >= 0 ? targetIdx : 0;
  const fallbackUnit = INDUSTRIAL_UNITS_GEO[idx];
  if (!fallbackUnit) return null;
  return buildSimulatedUnitSelectedInfo(fallbackUnit, INDUSTRIAL_OUTFALLS[idx]);
}

export interface GroundwaterUiState {
  status: "loading" | "live" | "unavailable";
  zones: GroundwaterZone[];
  criticalZoneCount: number | null;
  error: string | null;
}

export function interpretGroundwaterZonesResult(
  res: FetchResult<GroundwaterZone[]>,
): GroundwaterUiState {
  if (
    !res.stale &&
    !res.error &&
    Array.isArray(res.data) &&
    res.data.length > 0
  ) {
    const metaById = new Map(CGWB_TIRUPPUR_FIRKAS.map((f) => [f.zone_id, f]));
    const criticalCount = res.data.filter((z) => {
      const cat = metaById.get(z.zone_id)?.baseline.category;
      return cat === "Critical" || cat === "Over Exploited";
    }).length;
    return {
      status: "live",
      zones: res.data,
      criticalZoneCount: criticalCount,
      error: null,
    };
  }

  return {
    status: "unavailable",
    zones: [],
    criticalZoneCount: null,
    error: res.error || "Groundwater zones service unavailable.",
  };
}

export interface DynamicLegendSummary {
  title: string;
  showRiskScale: boolean;
  hasSimulatedOrModelledActive: boolean;
  badgeType: "OPEN_DATA" | "MODELLED" | "SIMULATED";
  canonicalProvenance: CanonicalProvenance;
  footerText: string;
}

export function buildDynamicLegendSummary(params: {
  layers?: LayerToggles;
  interactionMode?: "EXPLORE" | "TRACE" | "RISK";
  isRiskActive?: boolean;
  groundwaterAvailable?: boolean;
}): DynamicLegendSummary {
  const layers = params.layers;
  const interactionMode = params.interactionMode ?? "EXPLORE";
  const showRiskScale =
    Boolean(params.isRiskActive) ||
    Boolean(layers?.steriRisk) ||
    interactionMode === "RISK";

  const hasSimulatedActive = Boolean(
    layers?.units ||
      layers?.dischargePaths ||
      layers?.pollution ||
      layers?.sourceSensorInfluence ||
      layers?.infrastructure ||
      layers?.vegetation ||
      interactionMode === "TRACE",
  );
  const hasModelledActive = Boolean(
    showRiskScale || (layers?.groundwater && params.groundwaterAvailable !== false),
  );

  const title =
    interactionMode === "TRACE"
      ? "Trace Pollution Legend (Sim.)"
      : showRiskScale
        ? "STERI Risk Scale Legend"
        : "Explore Map Legend";

  if (hasSimulatedActive && hasModelledActive) {
    return {
      title,
      showRiskScale,
      hasSimulatedOrModelledActive: true,
      badgeType: "SIMULATED",
      canonicalProvenance: buildCanonicalProvenance({
        outputProvenance: "SIMULATED",
        inputProvenance: "MIXED",
        measurementAvailability: "UNAVAILABLE",
      }),
      footerText: "Mixed: Open-data GIS + Modelled + Simulated demo layers",
    };
  }
  if (hasSimulatedActive) {
    return {
      title,
      showRiskScale,
      hasSimulatedOrModelledActive: true,
      badgeType: "SIMULATED",
      canonicalProvenance: buildCanonicalProvenance({
        outputProvenance: "SIMULATED",
        inputProvenance: "SYNTHETIC_DEMO",
        measurementAvailability: "UNAVAILABLE",
      }),
      footerText: "Simulated demo overlays active (non-observed placeholders)",
    };
  }
  if (hasModelledActive) {
    return {
      title,
      showRiskScale,
      hasSimulatedOrModelledActive: true,
      badgeType: "MODELLED",
      canonicalProvenance: buildCanonicalProvenance({
        outputProvenance: "MODELLED",
        inputProvenance: "MIXED",
        measurementAvailability: "UNAVAILABLE",
      }),
      footerText: "Open-data GIS + Modelled overlays · Simulated units off",
    };
  }

  return {
    title,
    showRiskScale: false,
    hasSimulatedOrModelledActive: false,
    badgeType: "OPEN_DATA",
    canonicalProvenance: buildCanonicalProvenance({
      outputProvenance: "OPEN_DATA",
      inputProvenance: "OPEN_DATA_GEOMETRY",
      measurementAvailability: "METADATA_ONLY",
    }),
    footerText: "Mapped open-data GIS only · Demo & modelled layers off",
  };
}

export interface FigureExportMetadata {
  subtitle: string;
  includeRiskLegend: boolean;
  legendTitle: string;
  stationSummaryLine: string;
}

export function buildFigureExportMetadata(params: {
  layers: LayerToggles;
  interactionMode: "EXPLORE" | "TRACE" | "RISK";
  terrainProvenance?: TerrainSourceSummary | null;
}): FigureExportMetadata {
  const isRealDem = params.terrainProvenance?.sourceType === "REAL";
  const demTag = isRealDem ? "COPERNICUS GLO-30 DSM" : "SYNTHETIC TERRAIN FALLBACK";
  const includeRiskLegend = Boolean(
    params.layers.steriRisk || params.interactionMode === "RISK",
  );
  const hasSimulated = Boolean(
    params.layers.units ||
      params.layers.dischargePaths ||
      params.layers.pollution ||
      params.layers.sourceSensorInfluence ||
      params.layers.infrastructure ||
      params.layers.vegetation ||
      params.interactionMode === "TRACE",
  );

  const modeLabel = hasSimulated
    ? "SIMULATED DEMO OVERLAYS ACTIVE"
    : includeRiskLegend
      ? "MODELLED STERI OVERLAY ACTIVE"
      : "OBSERVED & MAPPED GIS BASELINE";

  return {
    subtitle: `${modeLabel} · ${demTag}`,
    includeRiskLegend,
    legendTitle: includeRiskLegend
      ? "MODELLED STERI SPATIAL RISK TIERS (NOT MEASURED RIVER WQI)"
      : "MAPPED BASELINE LAYERS (NO RIVER QUALITY DATA)",
    stationSummaryLine: includeRiskLegend
      ? "● TNPCB Station Metadata (Readings Unavailable)  ■ Modelled Sector Overlay"
      : "● TNPCB Station Metadata (Readings Unavailable)  ── Mapped OSM Centerline",
  };
}

export type EscapePriorityAction =
  | "close-modal"
  | "close-search"
  | "close-inspector"
  | "exit-trace"
  | "none";

export function resolveEscapePriority(params: {
  isModalOpen: boolean;
  isSearchOpen: boolean;
  hasSelectedNode: boolean;
  interactionMode: "EXPLORE" | "TRACE" | "RISK";
  activeTask: GuidedTaskKey;
}): EscapePriorityAction {
  if (params.isModalOpen) return "close-modal";
  if (params.isSearchOpen) return "close-search";
  if (params.hasSelectedNode) return "close-inspector";
  if (params.interactionMode === "TRACE" || params.activeTask === "TRACE") {
    return "exit-trace";
  }
  return "none";
}

export function isTraceVisualActive(params: {
  interactionMode?: "EXPLORE" | "TRACE" | "RISK";
  selectedNode?: SelectedNodeInfo | null;
  layers?: LayerToggles;
}): boolean {
  if (params.interactionMode !== "TRACE") return false;
  if (!isTraceableEntityType(params.selectedNode?.type)) return false;
  if (params.layers && (!params.layers.units || !params.layers.river)) {
    return false;
  }
  return true;
}

export interface DigitalTwinInteractionState {
  activeTask: GuidedTaskKey;
  interactionMode: "EXPLORE" | "TRACE" | "RISK";
  mode: "BASELINE" | "SCENARIO";
  compareWithBaseline: boolean;
  selectedNode: SelectedNodeInfo | null;
  layers: LayerToggles;
  activeRailTab: "layers" | "analysis" | "scenario" | "provenance" | null;
  activeAnalysisMode: AnalysisModeKey;
  userRole: UserRoleOverlay;
}

function clearTraceIfInvalidOrRequested(
  state: Pick<
    DigitalTwinInteractionState,
    "activeTask" | "interactionMode" | "selectedNode" | "layers"
  >,
  nextLayers: LayerToggles,
  forceClearTrace: boolean,
): Pick<DigitalTwinInteractionState, "activeTask" | "interactionMode" | "selectedNode"> {
  const wasTracing =
    state.interactionMode === "TRACE" || state.activeTask === "TRACE";
  const traceSupportedByLayers = Boolean(nextLayers.units && nextLayers.river);

  if (wasTracing && (forceClearTrace || !traceSupportedByLayers)) {
    const clearNode =
      state.selectedNode && isTraceableEntityType(state.selectedNode.type)
        ? null
        : state.selectedNode;
    return {
      activeTask: state.activeTask === "TRACE" ? "EXPLORE" : state.activeTask,
      interactionMode: "EXPLORE",
      selectedNode: clearNode,
    };
  }

  return {
    activeTask: state.activeTask,
    interactionMode: state.interactionMode,
    selectedNode: state.selectedNode,
  };
}

export function transitionRoleWithTraceCleanup(
  state: DigitalTwinInteractionState,
  nextRole: UserRoleOverlay,
  options: { groundwaterAvailable?: boolean } = {},
): Pick<
  DigitalTwinInteractionState,
  "userRole" | "layers" | "activeTask" | "interactionMode" | "selectedNode"
> {
  const nextLayers = applyRoleOverlayLayers(state.layers, nextRole, options);
  const traceCleaned = clearTraceIfInvalidOrRequested(state, nextLayers, true);
  let nextSelectedNode = traceCleaned.selectedNode;
  if (nextSelectedNode?.type === "groundwater" && !nextLayers.groundwater) {
    nextSelectedNode = null;
  } else if (nextSelectedNode && isTraceableEntityType(nextSelectedNode.type) && !nextLayers.units) {
    nextSelectedNode = null;
  }

  return {
    userRole: nextRole,
    layers: nextLayers,
    activeTask: traceCleaned.activeTask,
    interactionMode:
      traceCleaned.interactionMode === "RISK" && !nextLayers.steriRisk
        ? "EXPLORE"
        : traceCleaned.interactionMode,
    selectedNode: nextSelectedNode,
  };
}

export function transitionAnalysisModeWithTraceCleanup(
  state: DigitalTwinInteractionState,
  modeKey: AnalysisModeKey,
  options: { groundwaterAvailable?: boolean } = {},
): Pick<
  DigitalTwinInteractionState,
  "activeAnalysisMode" | "layers" | "activeTask" | "interactionMode" | "selectedNode"
> {
  const nextLayers = applyAnalysisModeLayers(state.layers, modeKey, options);
  const traceCleaned = clearTraceIfInvalidOrRequested(state, nextLayers, true);
  let nextSelectedNode = traceCleaned.selectedNode;
  if (nextSelectedNode?.type === "groundwater" && !nextLayers.groundwater) {
    nextSelectedNode = null;
  } else if (nextSelectedNode && isTraceableEntityType(nextSelectedNode.type) && !nextLayers.units) {
    nextSelectedNode = null;
  }

  const nextInteractionMode =
    modeKey === "baseline" && traceCleaned.interactionMode === "RISK" && !nextLayers.steriRisk
      ? "EXPLORE"
      : traceCleaned.interactionMode;

  return {
    activeAnalysisMode: modeKey,
    layers: nextLayers,
    activeTask: traceCleaned.activeTask,
    interactionMode: nextInteractionMode,
    selectedNode: nextSelectedNode,
  };
}

export function transitionToolbarMode(
  state: DigitalTwinInteractionState,
  targetMode: "BASELINE" | "SCENARIO",
): Pick<
  DigitalTwinInteractionState,
  | "mode"
  | "compareWithBaseline"
  | "activeTask"
  | "interactionMode"
  | "selectedNode"
  | "layers"
  | "activeRailTab"
> {
  if (targetMode === "BASELINE") {
    const nextLayers = withDisabledScientificPlaceholders({
      ...state.layers,
      steriRisk: false,
    });
    const traceCleaned = clearTraceIfInvalidOrRequested(state, nextLayers, true);
    return {
      mode: "BASELINE",
      compareWithBaseline: false,
      activeTask:
        traceCleaned.activeTask === "SCENARIO" ||
        traceCleaned.activeTask === "FLOOD" ||
        traceCleaned.activeTask === "TRACE"
          ? "EXPLORE"
          : traceCleaned.activeTask,
      interactionMode: "EXPLORE",
      selectedNode: traceCleaned.selectedNode,
      layers: nextLayers,
      activeRailTab: state.activeRailTab === "scenario" ? "layers" : state.activeRailTab,
    };
  }

  const nextLayers = withDisabledScientificPlaceholders({
    ...state.layers,
    steriRisk: true,
  });
  const traceCleaned = clearTraceIfInvalidOrRequested(state, nextLayers, true);
  return {
    mode: "SCENARIO",
    compareWithBaseline: true,
    activeTask: "SCENARIO",
    interactionMode: "RISK",
    selectedNode: traceCleaned.selectedNode,
    layers: nextLayers,
    activeRailTab: "scenario",
  };
}
