"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import type {
  LightingPreset,
  SelectedNodeInfo,
  LayerToggles,
  TNPCBStationsCoverageSummary,
  UserRoleOverlay,
} from "@/components/Terrain3DViewer";
import { geoTo3D } from "@/lib/geo/projection";
import type { TerrainSourceSummary } from "@/lib/digital-twin/dem-grid";
import type { BuildingDatasetCountSummary } from "@/lib/digital-twin/urban";

const Terrain3DViewer = dynamic(
  () => import("@/components/Terrain3DViewer"),
  {
    ssr: false,
    loading: () => (
      <div
        className="dt-viewport"
        style={{ background: "#f8fafc" }}
      />
    ),
  }
);
import LayerPanel from "@/components/digital-twin/LayerPanel";
import ScenarioModePanel from "@/components/digital-twin/ScenarioModePanel";
import InspectorPanel from "@/components/digital-twin/InspectorPanel";
import TelemetryBar from "@/components/digital-twin/TelemetryBar";
import DataProvenanceModal from "@/components/digital-twin/DataProvenanceModal";
import DigitalTwinSearch from "@/components/digital-twin/DigitalTwinSearch";
import AccessibleTableViewer from "@/components/digital-twin/AccessibleTableViewer";
import DataModelProvenancePanel from "@/components/digital-twin/DataModelProvenancePanel";
import DigitalTwinLegend from "@/components/digital-twin/DigitalTwinLegend";
import SourceBadge from "@/components/provenance/SourceBadge";
import { Layers, Beaker, Sliders, FileText, Camera } from "lucide-react";
import { getGroundwaterZones } from "@/lib/api";
import {
  applyGuidedTaskLayers,
  applyToggleAllSimulationLayers,
  buildSteriScenarioPayload,
  clampScenarioRainfallMm,
  isTraceableEntityType,
  resolveEscapePriority,
  resolveTraceTargetSelection,
  SCENARIO_RAINFALL_DEFAULT_MM,
  shouldCommitAsyncResponse,
  transitionAnalysisModeWithTraceCleanup,
  transitionRoleWithTraceCleanup,
  transitionToolbarMode,
  type AnalysisModeKey,
  type DigitalTwinInteractionState,
  type GroundwaterUiState,
} from "@/lib/digital-twin/integrity-controls";
import {
  createSteriBaselineState,
  executeSteriFetch,
  resolveSteriEffectTiming,
  runGuardedGroundwaterZonesFetch,
  type SteriBaselineState,
} from "@/lib/digital-twin/request-lifecycle";
import type { SteriCityOverview } from "@/lib/steri/types";
import "@/app/digital-twin.css";

export default function Terrain3DPage() {
  const [lighting, setLighting] = useState<LightingPreset>("day");
  const [autoRotate, setAutoRotate] = useState(false);
  const [userRole, setUserRole] = useState<UserRoleOverlay>("REGULATOR");

  // Active Decision-Support Task: EXPLORE | TRACE | FLOOD | SCENARIO
  const [activeTask, setActiveTask] = useState<"EXPLORE" | "TRACE" | "FLOOD" | "SCENARIO">("EXPLORE");

  // View Mode: 2.5D | 3D | Table (Overview defaults to 2.5D/3D map without forcing full-screen 3D orbit)
  const [viewMode, setViewMode] = useState<"2.5D" | "3D" | "TABLE">("2.5D");

  // Mode Switch: BASELINE vs SCENARIO
  const [mode, setMode] = useState<"BASELINE" | "SCENARIO">("BASELINE");

  // Left Rail & Panel State
  const [activeRailTab, setActiveRailTab] = useState<"layers" | "analysis" | "scenario" | "provenance" | null>("layers");

  // Scenario Mode Parameters (rainfall clamped strictly to [50, 150] mm -> [0%, +200%] API bounds)
  const [rainfall, setRainfall] = useState<number>(SCENARIO_RAINFALL_DEFAULT_MM);
  const [dischargeLoad, setDischargeLoad] = useState<number>(100);
  const [groundwaterDraft, setGroundwaterDraft] = useState<number>(110);
  const [scenarioRunNonce, setScenarioRunNonce] = useState<number>(0);
  const [steriOverview, setSteriOverview] = useState<SteriCityOverview | null>(null);
  const [steriBaseline, setSteriBaseline] = useState<SteriCityOverview | null>(null);
  const [steriLoading, setSteriLoading] = useState<boolean>(false);
  const [steriUnavailable, setSteriUnavailable] = useState(false);
  const steriRequestSeqRef = useRef<number>(0);
  const steriBaselineStateRef = useRef<SteriBaselineState>(createSteriBaselineState());
  const steriScenarioBaselineStateRef = useRef<SteriBaselineState>(createSteriBaselineState());
  const lastManualRunNonceRef = useRef<number>(0);
  const groundwaterRequestSeqRef = useRef<number>(0);
  const [compareWithBaseline, setCompareWithBaseline] = useState(false);
  const [terrainProvenance, setTerrainProvenance] = useState<TerrainSourceSummary | null>(null);
  const [stationsCoverage, setStationsCoverage] = useState<TNPCBStationsCoverageSummary | null>(null);
  const [buildingProvenance, setBuildingProvenance] = useState<BuildingDatasetCountSummary | null>(null);

  // Hides the panels so the map can be shown on a projector
  const [cleanView, setCleanView] = useState(false);

  // Focus Position for Camera Lerp
  const [focusPosition, setFocusPosition] = useState<{ x: number; y: number; z: number } | null>(null);

  // Analysis Modes State
  const [activeAnalysisMode, setActiveAnalysisMode] = useState<AnalysisModeKey>("baseline");

  // Interaction Analysis Mode: EXPLORE | TRACE | RISK
  const [interactionMode, setInteractionMode] = useState<"EXPLORE" | "TRACE" | "RISK">("EXPLORE");

  // Layer Toggles State (Observed & mapped GIS layers ON by default; fake contours, flat flood plane, & demo layers OFF)
  const [layers, setLayers] = useState<LayerToggles>({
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
  });

  // Dynamic KPI & Groundwater Availability State
  const [unitCount, setUnitCount] = useState<number>(12);
  const [activeAlerts, setActiveAlerts] = useState<number>(0);
  const [avgReuse, setAvgReuse] = useState<number>(91);
  const [groundwaterState, setGroundwaterState] = useState<GroundwaterUiState>({
    status: "loading",
    zones: [],
    criticalZoneCount: null,
    error: null,
  });

  // Inspector, Search & Data Provenance Modal State (Startup default: NO selection, inspector hidden)
  const [selectedNode, setSelectedNode] = useState<SelectedNodeInfo | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const [isProvenanceOpen, setIsProvenanceOpen] = useState<boolean>(false);

  useEffect(() => {
    const controller = new AbortController();
    const requestSeq = ++steriRequestSeqRef.current;
    const scenario = buildSteriScenarioPayload({
      mode,
      rainfallMm: rainfall,
      dischargeLoadPct: dischargeLoad,
      groundwaterDraftPct: groundwaterDraft,
    });
    const useSyntheticScenarioInputs = mode === "SCENARIO";

    const postSteri = async (
      body: { scenario: ReturnType<typeof buildSteriScenarioPayload> },
      signal: AbortSignal,
    ) => {
      const response = await fetch("/api/steri", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          useSyntheticScenarioInputs
            ? { ...body, allowSyntheticInputs: true, allowDemoComplaints: true }
            : body,
        ),
        signal,
      });
      if (!response.ok) throw new Error(`STERI API request failed (${response.status})`);
      return response.json() as Promise<SteriCityOverview>;
    };

    const { delayMs, nextHandledManualRunNonce } = resolveSteriEffectTiming({
      mode,
      scenarioRunNonce,
      lastManualRunNonce: lastManualRunNonceRef.current,
    });

    const runFetch = async () => {
      lastManualRunNonceRef.current = nextHandledManualRunNonce;
      setSteriLoading(true);
      try {
        const baselinePayload = buildSteriScenarioPayload({
          mode: "BASELINE",
          rainfallMm: SCENARIO_RAINFALL_DEFAULT_MM,
          dischargeLoadPct: 100,
          groundwaterDraftPct: 100,
        });

        const activeBaselineState = useSyntheticScenarioInputs
          ? steriScenarioBaselineStateRef.current
          : steriBaselineStateRef.current;

        const { current, baseline } = await executeSteriFetch({
          mode,
          scenarioPayload: scenario,
          baselinePayload,
          baselineState: activeBaselineState,
          signal: controller.signal,
          postSteri,
        });

        if (!shouldCommitAsyncResponse(requestSeq, steriRequestSeqRef.current, controller.signal.aborted)) {
          return;
        }
        setSteriOverview(current);
        setSteriBaseline(baseline);
        setSteriUnavailable(false);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        if (!shouldCommitAsyncResponse(requestSeq, steriRequestSeqRef.current, controller.signal.aborted)) {
          return;
        }
        setSteriOverview(null);
        setSteriUnavailable(true);
      } finally {
        if (shouldCommitAsyncResponse(requestSeq, steriRequestSeqRef.current, controller.signal.aborted)) {
          setSteriLoading(false);
        }
      }
    };

    // Debounce interactive SCENARIO slider adjustments (250ms); run baseline & manual clicks immediately.
    const timer = setTimeout(() => {
      void runFetch();
    }, delayMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [mode, rainfall, dischargeLoad, groundwaterDraft, scenarioRunNonce]);

  // Fetch Groundwater Zone Data with AbortSignal propagation and stale-response protection
  useEffect(() => {
    const controller = new AbortController();
    const requestSeq = ++groundwaterRequestSeqRef.current;
    setUnitCount(12);
    setActiveAlerts(0);
    void runGuardedGroundwaterZonesFetch({
      requestSeq,
      getLatestSeq: () => groundwaterRequestSeqRef.current,
      signal: controller.signal,
      fetchZones: getGroundwaterZones,
      onCommit: (nextState) => {
        setGroundwaterState(nextState);
        if (nextState.status !== "live") {
          setLayers((prev) => ({ ...prev, groundwater: false }));
        }
      },
    });
    return () => controller.abort();
  }, []);

  const handleExitTrace = React.useCallback(() => {
    setInteractionMode("EXPLORE");
    setActiveTask((prev) => (prev === "TRACE" ? "EXPLORE" : prev));
    setSelectedNode((prev) =>
      prev && isTraceableEntityType(prev.type) ? null : prev,
    );
  }, []);

  // Centralized Escape key dispatcher with strict priority:
  // Modal/dialog -> Search dropdown -> Inspector -> TRACE exit (preserving 3D/TABLE/camera/scenario/layers)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (cleanView) {
        e.preventDefault();
        setCleanView(false);
        return;
      }
      const action = resolveEscapePriority({
        isModalOpen: isProvenanceOpen,
        isSearchOpen,
        hasSelectedNode: selectedNode !== null,
        interactionMode,
        activeTask,
      });
      if (action === "none") return;

      e.preventDefault();
      switch (action) {
        case "close-modal":
          setIsProvenanceOpen(false);
          break;
        case "close-search":
          setIsSearchOpen(false);
          break;
        case "close-inspector":
          setSelectedNode(null);
          break;
        case "exit-trace":
          handleExitTrace();
          break;
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeTask, cleanView, handleExitTrace, interactionMode, isProvenanceOpen, isSearchOpen, selectedNode]);



  const gwAvailable = groundwaterState.status === "live";

  const handleSelectTask = (task: "EXPLORE" | "TRACE" | "FLOOD" | "SCENARIO") => {
    setActiveTask(task);

    switch (task) {
      case "EXPLORE":
        setSelectedNode(null);
        setInteractionMode("EXPLORE");
        setViewMode("2.5D");
        setMode("BASELINE");
        setCompareWithBaseline(false);
        setLayers((prev) => applyGuidedTaskLayers(prev, "EXPLORE", { groundwaterAvailable: gwAvailable }));
        {
          const centerPos = geoTo3D(11.1085, 77.3411, 0);
          setFocusPosition({ x: centerPos.x, y: centerPos.y, z: centerPos.z });
        }
        break;

      case "TRACE": {
        const traceTarget = resolveTraceTargetSelection(selectedNode);
        setSelectedNode(traceTarget);
        setInteractionMode("TRACE");
        setViewMode("3D");
        setMode("BASELINE");
        setActiveRailTab("analysis");
        setLayers((prev) => applyGuidedTaskLayers(prev, "TRACE", { groundwaterAvailable: gwAvailable }));
        if (traceTarget?.latitude !== undefined && traceTarget?.longitude !== undefined) {
          const sourcePos = geoTo3D(traceTarget.latitude, traceTarget.longitude, 0);
          setFocusPosition({ x: sourcePos.x, y: sourcePos.y, z: sourcePos.z });
        }
        break;
      }

      case "FLOOD":
        setSelectedNode(null);
        setInteractionMode("EXPLORE");
        setViewMode("3D");
        setMode("SCENARIO");
        setActiveRailTab("scenario");
        setLayers((prev) => applyGuidedTaskLayers(prev, "FLOOD", { groundwaterAvailable: gwAvailable }));
        {
          const floodPos = geoTo3D(11.11975, 77.39716, 0);
          setFocusPosition({ x: floodPos.x, y: floodPos.y, z: floodPos.z });
        }
        break;

      case "SCENARIO":
        setSelectedNode(null);
        setInteractionMode("RISK");
        setViewMode("3D");
        setMode("SCENARIO");
        setCompareWithBaseline(true);
        setActiveRailTab("scenario");
        setLayers((prev) => applyGuidedTaskLayers(prev, "SCENARIO", { groundwaterAvailable: gwAvailable }));
        {
          const scenarioPos = geoTo3D(11.1085, 77.3411, 0);
          setFocusPosition({ x: scenarioPos.x, y: scenarioPos.y, z: scenarioPos.z });
        }
        break;
    }
  };

  const toggleLayer = (key: keyof LayerToggles) => {
    if (key === "contours" || key === "floodRisk") return;
    if (key === "groundwater" && !gwAvailable) return;
    const nextLayers: LayerToggles = { ...layers, [key]: !layers[key] };
    setLayers(nextLayers);
    if ((interactionMode === "TRACE" || activeTask === "TRACE") && (!nextLayers.units || !nextLayers.river)) {
      handleExitTrace();
    }
  };

  const handleToggleSimulationLayers = (enabled: boolean) => {
    const nextLayers = applyToggleAllSimulationLayers(layers, enabled, { groundwaterAvailable: gwAvailable });
    setLayers(nextLayers);
    if ((interactionMode === "TRACE" || activeTask === "TRACE") && !nextLayers.units) {
      handleExitTrace();
    }
  };

  const handleSearchResult = (item: { lat: number; lon: number; name: string; type?: string }) => {
    if (item.type === "unit" || item.type === "incident") {
      setLayers((prev) => ({ ...prev, units: true }));
    } else if (item.type === "groundwater" && gwAvailable) {
      setLayers((prev) => ({ ...prev, groundwater: true }));
    }
    const pos = geoTo3D(item.lat, item.lon, 0);
    setFocusPosition({ x: pos.x, y: pos.y, z: pos.z });
    setViewMode("3D");
  };

  const handleLocateMe = () => {
    const pos = geoTo3D(11.1085, 77.3411, 0);
    setFocusPosition({ x: pos.x, y: pos.y, z: pos.z });
  };

  const handleFocusSelectedIn3D = (node: SelectedNodeInfo) => {
    setViewMode("3D");
    if (node.latitude !== undefined && node.longitude !== undefined) {
      const pos = geoTo3D(node.latitude, node.longitude, 0);
      setFocusPosition({ x: pos.x, y: pos.y, z: pos.z });
    }
  };

  const handleTraceFromNode = (node: SelectedNodeInfo) => {
    const target = resolveTraceTargetSelection(node);
    setActiveTask("TRACE");
    setSelectedNode(target);
    setInteractionMode("TRACE");
    setViewMode("3D");
    setActiveRailTab("analysis");
    setLayers((prev) => applyGuidedTaskLayers(prev, "TRACE", { groundwaterAvailable: gwAvailable }));
    if (target?.latitude !== undefined && target?.longitude !== undefined) {
      const sourcePos = geoTo3D(target.latitude, target.longitude, 0);
      setFocusPosition({ x: sourcePos.x, y: sourcePos.y, z: sourcePos.z });
    }
  };

  const currentInteractionSnapshot: DigitalTwinInteractionState = {
    activeTask,
    interactionMode,
    mode,
    compareWithBaseline,
    selectedNode,
    layers,
    activeRailTab,
    activeAnalysisMode,
    userRole,
  };

  const handleRoleChange = (role: UserRoleOverlay) => {
    const next = transitionRoleWithTraceCleanup(currentInteractionSnapshot, role, {
      groundwaterAvailable: gwAvailable,
    });
    setUserRole(next.userRole);
    setLayers(next.layers);
    setActiveTask(next.activeTask);
    setInteractionMode(next.interactionMode);
    setSelectedNode(next.selectedNode);
  };

  const handleAnalysisModeChange = (modeKey: AnalysisModeKey) => {
    const next = transitionAnalysisModeWithTraceCleanup(currentInteractionSnapshot, modeKey, {
      groundwaterAvailable: gwAvailable,
    });
    setActiveAnalysisMode(next.activeAnalysisMode);
    setLayers(next.layers);
    setActiveTask(next.activeTask);
    setInteractionMode(next.interactionMode);
    setSelectedNode(next.selectedNode);
  };

  const handleToolbarModeChange = (targetMode: "BASELINE" | "SCENARIO") => {
    const next = transitionToolbarMode(currentInteractionSnapshot, targetMode);
    setMode(next.mode);
    setCompareWithBaseline(next.compareWithBaseline);
    setActiveTask(next.activeTask);
    setInteractionMode(next.interactionMode);
    setSelectedNode(next.selectedNode);
    setLayers(next.layers);
    setActiveRailTab(next.activeRailTab);
  };

  const handleRunScenario = () => {
    const next = transitionToolbarMode(currentInteractionSnapshot, "SCENARIO");
    setMode(next.mode);
    setCompareWithBaseline(next.compareWithBaseline);
    setActiveTask(next.activeTask);
    setInteractionMode(next.interactionMode);
    setSelectedNode(next.selectedNode);
    setActiveRailTab(next.activeRailTab);
    setScenarioRunNonce((n) => n + 1);
    setLayers({
      ...next.layers,
      pollution: dischargeLoad > 110 ? true : next.layers.pollution,
    });
  };

  return (
    <div className={`twin-page dt-container${cleanView ? " dt-clean" : ""}`}>
      {/* -------------------------------------------------------------------- */}
      {/* 1. RESPONSIVE NAVIGATION HEADER                                      */}
      {/* -------------------------------------------------------------------- */}
      <header className="dt-header">
        <div className="dt-header-brand">
          <span style={{ background: "#0f766e", color: "#ffffff", padding: "2px 6px", borderRadius: "4px", fontSize: "10px", fontWeight: 700, letterSpacing: "0.5px", whiteSpace: "nowrap" }}>
            DECISION SUPPORT
          </span>
          <h1 style={{ fontSize: "14px", fontWeight: 800, color: "#0f172a", margin: 0, whiteSpace: "nowrap" }}>
            Tiruppur Digital Twin
          </h1>
        </div>

        {/* Compact inline status summary chips */}
        <div className="dt-header-chips">
          <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
            <span style={{ color: "#64748b" }}>STERI</span>
            <strong style={{ color: "#0f172a" }}>
              {typeof steriOverview?.citywideScore === "number"
                ? `${steriOverview.citywideScore.toFixed(3)}${steriOverview.hasSyntheticInputs ? " (Synth.)" : ""}`
                : steriOverview?.outputProvenance === "UNAVAILABLE" || steriUnavailable
                  ? "Unavailable"
                  : "Loading..."}
            </strong>
            <SourceBadge type={steriOverview?.outputProvenance === "MODELLED" ? "MODELLED" : "UNAVAILABLE"} />
          </div>
          <span style={{ color: "#cbd5e1" }}>·</span>
          <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
            <strong style={{ color: steriOverview?.outputProvenance === "MODELLED" ? "#b91c1c" : "#475569" }}>
              {steriOverview?.units && steriOverview.outputProvenance === "MODELLED"
                ? `${steriOverview.units.filter((u) => u.riskCategory === "HIGH" || u.riskCategory === "VERY HIGH" || u.riskCategory === "CRITICAL").length}/${steriOverview.units.length} modelled high-risk`
                : "Risk sectors unavailable"}
            </strong>
            <SourceBadge type={steriOverview?.outputProvenance === "MODELLED" ? "MODELLED" : "UNAVAILABLE"} />
          </div>
          <span style={{ color: "#cbd5e1" }}>·</span>
          <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
            <strong style={{ color: "#0f172a" }}>
              {unitCount} demo units ({layers.units ? "visible" : "hidden"})
            </strong>
            <SourceBadge type="SIMULATED" />
          </div>
          <span style={{ color: "#cbd5e1" }}>·</span>
          <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
            <strong style={{ color: "#0d9488" }}>
              {stationsCoverage ? `${stationsCoverage.renderedCount}/${stationsCoverage.totalCount}` : "2/3"} TNPCB stations (metadata)
            </strong>
            <SourceBadge type="OPEN_DATA" />
          </div>
        </div>
      </header>

      {/* -------------------------------------------------------------------- */}
      {/* 2. FULL VIEWPORT CANVAS WORKSPACE (flex: 1 below 52px header)        */}
      {/* -------------------------------------------------------------------- */}
      <div style={{ minHeight: 0, width: "100%", position: "relative", overflow: "hidden", flex: 1, display: "flex", flexDirection: "column" }}>
        {/* SINGLE COMPACT RESPONSIVE TOOLBAR WITH SEGMENTED PILLS */}
        <div className="dt-toolbar" role="toolbar" aria-label="Digital Twin Controls Toolbar">
          <DigitalTwinSearch
            onSelectResult={handleSearchResult}
            onLocateMe={handleLocateMe}
            isOpen={isSearchOpen}
            onOpenChange={setIsSearchOpen}
          />

          {/* Compact Guided Tasks Pills */}
          <div className="dt-toolbar-group" style={{ display: "flex", alignItems: "center", gap: "2px" }}>
            <span style={{ fontSize: "10px", fontWeight: 700, color: "#64748b", paddingRight: "4px" }}>Guided tasks:</span>
            <button
              type="button"
              className={`dt-btn ${activeTask === "EXPLORE" ? "active" : ""}`}
              style={{ padding: "3px 9px", fontSize: "11px", borderRadius: "12px", fontWeight: activeTask === "EXPLORE" ? 700 : 500 }}
              onClick={() => handleSelectTask("EXPLORE")}
              title="Understand the physical urban and river environment."
            >
              Explore
            </button>
            <button
              type="button"
              className={`dt-btn ${activeTask === "TRACE" ? "active" : ""}`}
              style={{ padding: "3px 9px", fontSize: "11px", borderRadius: "12px", fontWeight: activeTask === "TRACE" ? 700 : 500 }}
              onClick={() => handleSelectTask("TRACE")}
              title="Follow a simulated industrial source to downstream sensors."
            >
              Trace
            </button>
            <button
              type="button"
              className={`dt-btn ${activeTask === "FLOOD" ? "active" : ""}`}
              style={{ padding: "3px 9px", fontSize: "11px", borderRadius: "12px", fontWeight: activeTask === "FLOOD" ? 700 : 500 }}
              onClick={() => handleSelectTask("FLOOD")}
              title="Inspect flood-risk areas and mapped buildings under a scenario."
            >
              Flood
            </button>
            <button
              type="button"
              className={`dt-btn ${activeTask === "SCENARIO" ? "active" : ""}`}
              style={{ padding: "3px 9px", fontSize: "11px", borderRadius: "12px", fontWeight: activeTask === "SCENARIO" ? 700 : 500 }}
              onClick={() => handleSelectTask("SCENARIO")}
              title="Compare baseline and modelled environmental risk under changed conditions."
            >
              Scenario
            </button>
          </div>

          {/* View Mode Switcher Pills: 2.5D | 3D | Table */}
          <div className="dt-toolbar-group" style={{ display: "flex", alignItems: "center", gap: "2px" }}>
            <button
              type="button"
              className={`dt-btn ${viewMode === "2.5D" ? "active" : ""}`}
              style={{ padding: "3px 8px", fontSize: "11px", borderRadius: "12px" }}
              onClick={() => setViewMode("2.5D")}
            >
              2.5D
            </button>
            <button
              type="button"
              className={`dt-btn ${viewMode === "3D" ? "active" : ""}`}
              style={{ padding: "3px 8px", fontSize: "11px", borderRadius: "12px" }}
              onClick={() => setViewMode("3D")}
            >
              3D
            </button>
            <button
              type="button"
              className={`dt-btn ${viewMode === "TABLE" ? "active" : ""}`}
              style={{ padding: "3px 8px", fontSize: "11px", borderRadius: "12px" }}
              onClick={() => setViewMode("TABLE")}
            >
              Table
            </button>
          </div>

          {/* Mode Switcher Pills: Baseline | Scenario */}
          <div className="dt-toolbar-group" style={{ display: "flex", alignItems: "center", gap: "2px" }}>
            <button
              type="button"
              className={`dt-btn ${mode === "BASELINE" ? "active" : ""}`}
              style={{ padding: "3px 8px", fontSize: "11px", borderRadius: "12px" }}
              onClick={() => handleToolbarModeChange("BASELINE")}
            >
              Baseline
            </button>
            <button
              type="button"
              className={`dt-btn ${mode === "SCENARIO" ? "active" : ""}`}
              style={{ padding: "3px 8px", fontSize: "11px", borderRadius: "12px" }}
              onClick={() => handleToolbarModeChange("SCENARIO")}
            >
              Scenario
            </button>
          </div>

          {/* Clean Camera Fit & Role Controls */}
          <div className="dt-toolbar-actions">
            {viewMode !== "TABLE" && (
              <button type="button" className="dt-btn" style={{ padding: "4px 8px", fontSize: "10.5px", borderRadius: "6px" }} onClick={() => setCleanView(true)} title="Hide the panels (Esc brings them back)">
                Clean view
              </button>
            )}
            <button type="button" className="dt-btn" style={{ padding: "4px 8px", fontSize: "10.5px", borderRadius: "6px" }} onClick={handleLocateMe} title="Fit Tiruppur Urban Center">
              📍 Fit Tiruppur
            </button>
            <select
              value={userRole}
              onChange={(e) => handleRoleChange(e.target.value as UserRoleOverlay)}
              className="dt-toolbar-select"
              aria-label="Select User Role View"
              style={{ borderRadius: "6px" }}
            >
              <option value="REGULATOR">Regulator View</option>
              <option value="GROUNDWATER_OFFICER">GW Officer View</option>
              <option value="INDUSTRY">Industry View</option>
              <option value="CITIZEN">Citizen View</option>
            </select>
            <button
              type="button"
              className="dt-btn"
              style={{ padding: "4px 8px", fontSize: "10.5px", borderRadius: "6px" }}
              onClick={() => window.dispatchEvent(new CustomEvent("export-dt-figure"))}
              title="Download Scientific PNG Figure"
              aria-label="Download Figure PNG"
            >
              <Camera size={13} /> Figure
            </button>
            <Link
              href="/terrain-map-prototype"
              className="dt-btn"
              style={{
                padding: "4px 10px",
                fontSize: "10.5px",
                borderRadius: "6px",
                color: "#0f766e",
                background: "#f0fdfa",
                borderColor: "#99f6e4",
                fontWeight: 600,
                textDecoration: "none",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
              }}
              title="Open MapLibre Environmental Analysis Dashboard (Trace Pollution, Flood, Groundwater, Scenarios)"
            >
              Open Environmental Analysis →
            </Link>
          </div>
        </div>

      {/* -------------------------------------------------------------------- */}
      {/* VIEWPORT CONTENT (MAP OR TABLE)                                      */}
      {/* -------------------------------------------------------------------- */}
      {viewMode === "TABLE" ? (
        <AccessibleTableViewer />
      ) : (
        <div className="dt-viewport" style={{ flex: 1, position: "relative" }}>
          {/* 3D / 2.5D Map Canvas Viewer */}
          <Terrain3DViewer
            lighting={lighting}
            autoRotate={autoRotate}
            role={userRole}
            layers={layers}
            interactionMode={interactionMode}
            selectedNode={selectedNode}
            viewMode={viewMode}
            focusPosition={focusPosition}
            steriOverview={steriOverview}
            steriBaseline={compareWithBaseline ? steriBaseline : null}
            groundwaterZones={groundwaterState.zones}
            groundwaterUnavailable={!gwAvailable}
            onTerrainSourceChange={setTerrainProvenance}
            onStationsCoverageChange={setStationsCoverage}
            onBuildingSummaryChange={setBuildingProvenance}
            onSelectNode={setSelectedNode}
            onExitTrace={handleExitTrace}
          />

          {cleanView && (
            <div className="dt-clean-bar">
              <button type="button" className="dt-btn" onClick={() => setCleanView(false)}>
                Show panels (Esc)
              </button>
              {(layers.units || layers.dischargePaths || layers.pollution || layers.sourceSensorInfluence || layers.infrastructure || layers.vegetation) && (
                <span className="dt-clean-note">
                  <SourceBadge type="SIMULATED" /> Demo overlays, not real facilities
                </span>
              )}
              <span className="dt-clean-note">Map © OpenStreetMap contributors</span>
            </div>
          )}

          {/* Compact On-Map Legend Card */}
          <DigitalTwinLegend
            interactionMode={interactionMode}
            isRiskActive={layers.steriRisk}
            layers={layers}
            groundwaterAvailable={gwAvailable}
            selectedNode={selectedNode}
          />

          {/* -------------------------------------------------------------------- */}
          {/* LEFT 48PX ICON RAIL                                                  */}
          {/* -------------------------------------------------------------------- */}
          <nav className="dt-icon-rail" aria-label="Layer Navigation Rail">
            <button
              type="button"
              className={`dt-rail-btn ${activeRailTab === "layers" ? "active" : ""}`}
              onClick={() => setActiveRailTab(activeRailTab === "layers" ? null : "layers")}
              title="View Layers"
              aria-label="View Layers"
              aria-expanded={activeRailTab === "layers"}
            >
              <Layers size={20} />
            </button>
            <button
              type="button"
              className={`dt-rail-btn ${activeRailTab === "analysis" ? "active" : ""}`}
              onClick={() => setActiveRailTab(activeRailTab === "analysis" ? null : "analysis")}
              title="Analysis Modes"
              aria-label="Analysis Modes"
              aria-expanded={activeRailTab === "analysis"}
            >
              <Beaker size={20} />
            </button>
            <button
              type="button"
              className={`dt-rail-btn ${activeRailTab === "scenario" ? "active" : ""}`}
              onClick={() => setActiveRailTab(activeRailTab === "scenario" ? null : "scenario")}
              title="Scenario Simulator"
              aria-label="Scenario Simulator"
              aria-expanded={activeRailTab === "scenario"}
            >
              <Sliders size={20} />
            </button>
            <button
              type="button"
              className={`dt-rail-btn ${activeRailTab === "provenance" ? "active" : ""}`}
              onClick={() => setActiveRailTab(activeRailTab === "provenance" ? null : "provenance")}
              title="Data Provenance"
              aria-label="Data Provenance"
              aria-expanded={activeRailTab === "provenance"}
            >
              <FileText size={20} />
            </button>
          </nav>

          {/* -------------------------------------------------------------------- */}
          {/* EXPANDABLE 320PX LEFT PANEL                                           */}
          {/* -------------------------------------------------------------------- */}
          {activeRailTab !== null && (
            <>
              <LayerPanel
                layers={layers}
                lighting={lighting}
                activeAnalysisMode={activeAnalysisMode}
                onToggleLayer={toggleLayer}
                onToggleSimulationLayers={handleToggleSimulationLayers}
                onSelectAnalysisMode={handleAnalysisModeChange}
                onChangeLighting={setLighting}
                compareWithBaseline={compareWithBaseline}
                onChangeCompareWithBaseline={setCompareWithBaseline}
                steriDataUnavailable={steriUnavailable}
                groundwaterUnavailable={!gwAvailable}
                terrainProvenance={terrainProvenance}
                stationsCoverage={stationsCoverage}
                onClose={() => setActiveRailTab(null)}
              />

              {/* FLOATING SUB-PANELS ACCORDING TO ACTIVE RAIL TAB */}
              {((mode === "SCENARIO" && activeRailTab === "scenario") || activeRailTab === "provenance") && (
                <div className="dt-subpanel">
                  <div className="dt-subpanel-mobile-bar">
                    <span>{activeRailTab === "provenance" ? "Data & Model Provenance" : "Scenario Simulator"}</span>
                    <button
                      type="button"
                      onClick={() => setActiveRailTab(null)}
                      aria-label="Close Subpanel"
                      style={{
                        background: "transparent",
                        border: "none",
                        cursor: "pointer",
                        color: "var(--muted)",
                        fontSize: "13px",
                        fontWeight: 700,
                        padding: "2px 6px",
                      }}
                    >
                      ✕
                    </button>
                  </div>
                  <div className="dt-subpanel-scroll">
                    {mode === "SCENARIO" && activeRailTab === "scenario" && (
                      <ScenarioModePanel
                        rainfall={rainfall}
                        dischargeLoad={dischargeLoad}
                        groundwaterDraft={groundwaterDraft}
                        steriOverview={steriOverview}
                        steriBaseline={steriBaseline}
                        steriLoading={steriLoading}
                        steriUnavailable={steriUnavailable}
                        onChangeRainfall={(val) => setRainfall(clampScenarioRainfallMm(val))}
                        onChangeDischargeLoad={setDischargeLoad}
                        onChangeGroundwaterDraft={setGroundwaterDraft}
                        onRunScenario={handleRunScenario}
                      />
                    )}

                    {activeRailTab === "provenance" && (
                      <DataModelProvenancePanel
                        steriOverview={steriOverview}
                        terrainProvenance={terrainProvenance}
                        buildingSummary={buildingProvenance}
                        groundwaterUnavailable={!gwAvailable}
                      />
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {/* -------------------------------------------------------------------- */}
          {/* RIGHT INSPECTOR PANEL (Slide-in 360px, ONLY when entity selected)    */}
          {/* -------------------------------------------------------------------- */}
          <InspectorPanel
            selectedNode={selectedNode}
            viewMode={viewMode}
            disableEscapeKey={true}
            onClose={() => setSelectedNode(null)}
            onOpenProvenance={() => setIsProvenanceOpen(true)}
            onTraceToRiver={handleTraceFromNode}
            onFocusIn3D={handleFocusSelectedIn3D}
          />
        </div>
      )}
      </div>

      {/* -------------------------------------------------------------------- */}
      {/* BOTTOM TELEMETRY STRIP WITH SCENARIO SCRUBBER CONTROLS               */}
      {/* -------------------------------------------------------------------- */}
      <TelemetryBar
        unitCount={unitCount}
        avgReuse={avgReuse}
        criticalZones={groundwaterState.criticalZoneCount}
        groundwaterUnavailable={!gwAvailable}
        activeAlerts={activeAlerts}
        isScenarioMode={mode === "SCENARIO"}
      />

      {/* DATA PROVENANCE MODAL */}
      <DataProvenanceModal
        isOpen={isProvenanceOpen}
        unitId={selectedNode?.id}
        unitName={selectedNode?.name}
        onClose={() => setIsProvenanceOpen(false)}
      />
    </div>
  );
}

