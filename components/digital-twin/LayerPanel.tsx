"use client";

import React from "react";
import type {
  LayerToggles,
  LightingPreset,
  TNPCBStationsCoverageSummary,
} from "../Terrain3DViewer";
import type { TerrainSourceSummary } from "@/lib/digital-twin/dem-grid";
import SourceBadge from "@/components/provenance/SourceBadge";

interface LayerPanelProps {
  layers: LayerToggles;
  lighting: LightingPreset;
  activeAnalysisMode: string;
  onToggleLayer: (key: keyof LayerToggles) => void;
  onToggleSimulationLayers?: (enabled: boolean) => void;
  onSelectAnalysisMode: (mode: "baseline" | "steri" | "water" | "groundwater" | "flood" | "compliance") => void;
  onChangeLighting: (mode: LightingPreset) => void;
  compareWithBaseline: boolean;
  onChangeCompareWithBaseline: (enabled: boolean) => void;
  steriDataUnavailable: boolean;
  groundwaterUnavailable?: boolean;
  terrainProvenance?: TerrainSourceSummary | null;
  stationsCoverage?: TNPCBStationsCoverageSummary | null;
  onClose?: () => void;
}

const DISABLED_PLACEHOLDER_KEYS = new Set<keyof LayerToggles>(["contours", "floodRisk"]);

const OBSERVED_AND_MAPPED_ITEMS: Array<{ key: keyof LayerToggles; label: string; unavailableNote?: string }> = [
  { key: "terrain", label: "3D DEM Topography" },
  { key: "river", label: "Noyyal River Flow" },
  { key: "drainage", label: "Drainage Channels (GIS Network)" },
  { key: "roads", label: "Regional Highways (TNGIS local-only)" },
  { key: "urbanRoads", label: "Urban Street Network (OSM)" },
  { key: "buildings", label: "Urban Fabric (OSM Open-Data Buildings)" },
  { key: "sensors", label: "TNPCB Stations (Metadata Only)" },
  {
    key: "contours",
    label: "GIS Contour Lines (Unavailable)",
    unavailableNote: "DEM isolines not yet extracted; synthetic rings removed.",
  },
];

const SIMULATED_AND_MODELLED_ITEMS: Array<{ key: keyof LayerToggles; label: string; unavailableNote?: string }> = [
  { key: "units", label: "Industrial Facilities (12 Demo Units)" },
  { key: "dischargePaths", label: "Discharge Paths (Simulated)" },
  { key: "pollution", label: "Pollution Transport (Simulated)" },
  { key: "sourceSensorInfluence", label: "Source → Sensor Influence (Sim.)" },
  { key: "infrastructure", label: "Utility Infrastructure (Procedural)" },
  { key: "vegetation", label: "Vegetation & Canopy (Procedural)" },
  { key: "groundwater", label: "FIRKA Groundwater (Modelled)" },
  { key: "steriRisk", label: "Environmental Risk (STERI 3D)" },
  {
    key: "floodRisk",
    label: "Flood Extent Surface (Unavailable)",
    unavailableNote: "Flat proxy plane disabled pending terrain-relative depth model.",
  },
  { key: "citizenIssues", label: "Citizen Issues & Hotspots" },
];

export default function LayerPanel({
  layers,
  lighting,
  activeAnalysisMode,
  onToggleLayer,
  onToggleSimulationLayers,
  onSelectAnalysisMode,
  onChangeLighting,
  compareWithBaseline,
  onChangeCompareWithBaseline,
  steriDataUnavailable,
  groundwaterUnavailable = false,
  terrainProvenance,
  stationsCoverage,
  onClose,
}: LayerPanelProps) {
  const anySimulationEnabled =
    Boolean(layers.units) ||
    Boolean(layers.dischargePaths) ||
    Boolean(layers.pollution) ||
    Boolean(layers.sourceSensorInfluence) ||
    Boolean(layers.infrastructure) ||
    Boolean(layers.vegetation) ||
    Boolean(layers.groundwater) ||
    Boolean(layers.steriRisk) ||
    Boolean(layers.floodRisk);

  return (
    <div className="dt-panel-left" role="region" aria-label="Layers and Analysis Panel">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
        <h2 style={{ fontSize: "13px", fontWeight: 700, margin: 0, color: "var(--ink)" }}>
          Layers & Analysis
        </h2>
        {onClose && (
          <button
            type="button"
            aria-label="Close Layer Panel"
            onClick={onClose}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--ink-soft)",
              cursor: "pointer",
              fontSize: "14px",
              padding: "2px 6px",
            }}
          >
            ✕
          </button>
        )}
      </div>

      {/* DATA PROVENANCE & STATUS LEGEND */}
      <div className="dt-card-surface">
        <div className="dt-section-title">Data Status & Provenance</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px", fontSize: "11px", marginTop: "6px" }}>
          <div style={{ color: "var(--ink)", fontWeight: 600, display: "flex", alignItems: "center", gap: "4px" }}>
            <SourceBadge type="OPEN_DATA" /> GIS & Stations
          </div>
          <div style={{ color: "var(--ink)", fontWeight: 600, display: "flex", alignItems: "center", gap: "4px" }}>
            <SourceBadge type="SIMULATED" /> Demo Overlays
          </div>
          <div style={{ color: "var(--ink)", fontWeight: 600, display: "flex", alignItems: "center", gap: "4px" }}>
            <SourceBadge type="MODELLED" /> STERI Risk
          </div>
          <div style={{ color: "var(--ink)", fontWeight: 600, display: "flex", alignItems: "center", gap: "4px" }}>
            <SourceBadge type={terrainProvenance?.sourceType === "REAL" ? "OPEN_DATA" : "SIMULATED"} />
            <span>{terrainProvenance?.sourceType === "REAL" ? "GLO-30 DSM" : "Synthetic Terrain"}</span>
          </div>
        </div>
        {stationsCoverage && stationsCoverage.outOfCanvasStations.length > 0 && (
          <div style={{ marginTop: "7px", padding: "6px", borderRadius: "4px", background: "#fffbeb", border: "1px solid #fde68a", fontSize: "10px", color: "#92400e", lineHeight: 1.35 }}>
            <strong>TNPCB Coverage ({stationsCoverage.renderedCount}/{stationsCoverage.totalCount} plotted):</strong>{" "}
            {stationsCoverage.outOfCanvasStations
              .map((s) => `${s.station_name} (${s.latitude.toFixed(4)}°N, ${s.longitude.toFixed(4)}°E)`)
              .join(", ")}{" "}
            {stationsCoverage.outOfCanvasStations.length === 1 ? "lies" : "lie"} outside the 140×140 canvas (not clamped). Readings unavailable.
          </div>
        )}
      </div>

      {/* ANALYSIS MODES */}
      <div>
        <div className="dt-section-title">Analysis Modes</div>
        <div style={{ display: "flex", flexDirection: "column", gap: "4px", marginTop: "6px" }}>
          {[
            { id: "baseline", label: "Observed & Mapped GIS Baseline 🌐" },
            { id: "steri", label: "STERI Spatial Risk (Modelled) 🧪" },
            { id: "water", label: "Simulated Plume Scenario 🌊" },
            { id: "groundwater", label: "FIRKA Groundwater (Modelled) 💧" },
            { id: "flood", label: "Monsoon Flood Estimate (Modelled) 🌧️" },
            { id: "compliance", label: "Simulated Industrial Overlay 🏭" },
          ].map((mode) => (
            <button
              key={mode.id}
              type="button"
              className={`dt-btn ${activeAnalysisMode === mode.id ? "active" : ""}`}
              style={{ textAlign: "left", justifyContent: "flex-start", width: "100%" }}
              onClick={() => onSelectAnalysisMode(mode.id as any)}
            >
              {mode.label}
            </button>
          ))}
        </div>
      </div>

      <div style={{ height: "1px", background: "var(--hairline)" }} />

      {/* REAL / MAPPED VIEW LAYERS */}
      <div>
        <div className="dt-section-title">Observed & Mapped GIS Layers</div>
        <div style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", marginTop: "6px" }}>
          {OBSERVED_AND_MAPPED_ITEMS.map((item) => {
            const isDisabled = DISABLED_PLACEHOLDER_KEYS.has(item.key);
            return (
              <label
                key={item.key}
                title={item.unavailableNote}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  cursor: isDisabled ? "not-allowed" : "pointer",
                  color: isDisabled ? "var(--ink-soft)" : "var(--ink)",
                  opacity: isDisabled ? 0.72 : 1,
                }}
              >
                <input
                  type="checkbox"
                  checked={!isDisabled && Boolean(layers[item.key])}
                  disabled={isDisabled}
                  onChange={() => !isDisabled && onToggleLayer(item.key)}
                  style={{ accentColor: "var(--teal)", cursor: isDisabled ? "not-allowed" : "pointer" }}
                />
                {item.label}
              </label>
            );
          })}
        </div>
      </div>

      <div style={{ height: "1px", background: "var(--hairline)" }} />

      {/* SIMULATED & MODELLED LAYERS (OFF BY DEFAULT IN BASELINE) */}
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div className="dt-section-title">Simulated & Modelled Overlays</div>
          <SourceBadge type="SIMULATED" />
        </div>
        {onToggleSimulationLayers && (
          <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", color: "#92400e", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "5px", padding: "5px 7px", fontSize: "11px", fontWeight: 700, marginTop: "6px" }}>
            <input
              type="checkbox"
              checked={anySimulationEnabled}
              onChange={(e) => onToggleSimulationLayers(e.target.checked)}
              style={{ accentColor: "#d97706", cursor: "pointer" }}
            />
            Show Simulated Demo Layers
          </label>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", marginTop: "6px" }}>
          {SIMULATED_AND_MODELLED_ITEMS.map((item) => {
            const isGwBlocked = item.key === "groundwater" && groundwaterUnavailable;
            const isDisabled = DISABLED_PLACEHOLDER_KEYS.has(item.key) || isGwBlocked;
            const label = isGwBlocked ? "FIRKA Groundwater (Unavailable)" : item.label;
            return (
              <label
                key={item.key}
                title={isGwBlocked ? "Groundwater API returned HTTP 503 / unavailable." : item.unavailableNote}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  cursor: isDisabled ? "not-allowed" : "pointer",
                  color: isDisabled ? "var(--ink-soft)" : "var(--ink)",
                  opacity: isDisabled ? 0.72 : 1,
                }}
              >
                <input
                  type="checkbox"
                  checked={!isDisabled && Boolean(layers[item.key])}
                  disabled={isDisabled}
                  onChange={() => !isDisabled && onToggleLayer(item.key)}
                  style={{ accentColor: "#d97706", cursor: isDisabled ? "not-allowed" : "pointer" }}
                />
                {label}
              </label>
            );
          })}
          <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", color: "var(--ink)", paddingTop: "6px", borderTop: "1px solid var(--hairline)" }}>
            <input
              type="checkbox"
              checked={compareWithBaseline}
              onChange={(event) => onChangeCompareWithBaseline(event.target.checked)}
              style={{ accentColor: "var(--teal)", cursor: "pointer" }}
            />
            Compare STERI with Baseline
          </label>
          {Boolean(layers.steriRisk) && (
            <div style={{ marginTop: "8px", padding: "8px", background: "var(--paper)", borderRadius: "var(--radius-sm)", border: "1px solid var(--hairline)" }}>
              <div style={{ fontSize: "10px", fontWeight: 700, color: "var(--ink-soft)", marginBottom: "4px", display: "flex", justifyContent: "space-between" }}>
                <span>STERI RISK SCALE</span>
                <span>Modelled Overlay</span>
              </div>
              <div
                style={{
                  height: "8px",
                  borderRadius: "4px",
                  background: "linear-gradient(to right, var(--risk-1), var(--risk-2), var(--risk-3), var(--risk-4), var(--risk-5))",
                  marginBottom: "4px",
                }}
              />
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "9.5px", color: "var(--ink-soft)", fontWeight: 600 }}>
                <span>Low (0.0)</span>
                <span>Mod</span>
                <span>High</span>
                <span>Critical (1.0)</span>
              </div>
            </div>
          )}

          <p style={{ margin: "4px 0 0", fontSize: "10.5px", color: steriDataUnavailable ? "var(--risk-5)" : "var(--ink-soft)" }}>
            {steriDataUnavailable ? "Risk data unavailable — other Digital Twin layers remain available." : "Modelled scenario change; not a validated real-world forecast."}
          </p>
        </div>
      </div>

      <div style={{ height: "1px", background: "var(--hairline)" }} />

      {/* LIGHTING CONTROL */}
      <div>
        <div className="dt-section-title">Lighting</div>
        <div style={{ display: "flex", gap: "6px", marginTop: "6px" }}>
          {[
            { id: "day", label: "Day ☀️" },
            { id: "dusk", label: "Dusk 🌅" },
            { id: "night", label: "Night 🌙" },
          ].map((mode) => (
            <button
              key={mode.id}
              type="button"
              className={`dt-btn ${lighting === mode.id ? "active" : ""}`}
              style={{ flex: 1, padding: "4px" }}
              onClick={() => onChangeLighting(mode.id as LightingPreset)}
            >
              {mode.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
