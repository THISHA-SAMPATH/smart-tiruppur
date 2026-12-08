"use client";

import React, { useState } from "react";
import SourceBadge from "@/components/provenance/SourceBadge";
import type { LayerToggles } from "@/components/Terrain3DViewer";
import { buildDynamicLegendSummary } from "@/lib/digital-twin/integrity-controls";

interface DigitalTwinLegendProps {
  interactionMode?: "EXPLORE" | "TRACE" | "RISK";
  isRiskActive?: boolean;
  layers?: LayerToggles;
  groundwaterAvailable?: boolean;
}

export default function DigitalTwinLegend({
  interactionMode = "EXPLORE",
  isRiskActive = false,
  layers,
  groundwaterAvailable = true,
}: DigitalTwinLegendProps) {
  const [isOpen, setIsOpen] = useState(true);

  const summary = buildDynamicLegendSummary({
    layers,
    interactionMode,
    isRiskActive,
    groundwaterAvailable,
  });

  const showRoads = layers ? Boolean(layers.roads || layers.urbanRoads) : true;
  const showRiver = layers ? Boolean(layers.river) : true;
  const showBuildings = layers ? Boolean(layers.buildings) : true;
  const showUnits = layers ? Boolean(layers.units) : false;
  const showSensors = layers ? Boolean(layers.sensors) : true;
  const showGroundwater = layers ? Boolean(layers.groundwater && groundwaterAvailable) : false;

  return (
    <div
      role="region"
      aria-label="Map Legend"
      style={{
        position: "absolute",
        bottom: "68px",
        left: "68px",
        zIndex: 20,
        width: "242px",
        background: "rgba(255, 255, 255, 0.95)",
        border: "1px solid var(--hairline)",
        borderRadius: "var(--radius-md)",
        boxShadow: "var(--shadow-md)",
        backdropFilter: "blur(12px)",
        WebkitBackdropFilter: "blur(12px)",
        padding: "10px 12px",
        fontSize: "11px",
        color: "var(--ink)",
        transition: "all 0.2s ease",
      }}
    >
      {/* Header with Collapsible Toggle */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontWeight: 700, fontSize: "10.5px", letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--ink-soft)" }}>
          {summary.title}
        </div>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={isOpen ? "Collapse Map Legend" : "Expand Map Legend"}
          onClick={() => setIsOpen(!isOpen)}
          style={{
            background: "transparent",
            border: "none",
            color: "var(--ink-soft)",
            cursor: "pointer",
            fontSize: "12px",
            padding: "2px 4px",
            borderRadius: "var(--radius-sm)",
          }}
        >
          {isOpen ? "▼" : "▲"}
        </button>
      </div>

      {isOpen && (
        <div style={{ marginTop: "8px", display: "flex", flexDirection: "column", gap: "8px" }}>
          {/* Risk Ramp Bar - Rendered ONLY when Modelled STERI Risk overlay or Risk Mode is active */}
          {summary.showRiskScale && (
            <div>
              <div style={{ fontSize: "9.5px", fontWeight: 600, color: "var(--ink-soft)", marginBottom: "3px", display: "flex", justifyContent: "space-between" }}>
                <span>STERI RISK TIERS (MODELLED)</span>
                <span>Low → Critical</span>
              </div>
              <div
                style={{
                  height: "6px",
                  borderRadius: "3px",
                  background: "linear-gradient(to right, #86efac, #fde68a, #fdba74, #f87171, #b91c1c)",
                  border: "1px solid rgba(0,0,0,0.05)",
                }}
              />
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "9px", color: "var(--ink-soft)", marginTop: "2px", fontWeight: 600 }}>
                <span>0.0</span>
                <span>0.25</span>
                <span>0.50</span>
                <span>0.75</span>
                <span>1.0</span>
              </div>
              <div style={{ height: "1px", background: "var(--hairline)", marginTop: "8px" }} />
            </div>
          )}

          {/* Context-Sensitive Legend Items */}
          {interactionMode === "TRACE" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "10.5px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: "#0d9488", border: "2px solid #fff", boxShadow: "0 0 0 1px #0d9488" }} />
                <span>Source Unit (Simulated Demo)</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ width: "14px", height: "0px", borderTop: "2px dashed #06b6d4" }} />
                <span>Outfall Link (Simulated Path)</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ width: "14px", height: "3px", borderRadius: "2px", background: "#06b6d4" }} />
                <span>River Trace Route (Mapped OSM)</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: "#ffffff", border: "2px solid #0d9488" }} />
                <span>TNPCB Stations (Metadata · No Live Data)</span>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "5px", fontSize: "10.5px" }}>
              {showRoads && (
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ width: "14px", height: "2px", background: "#cbd5e1" }} />
                  <span>Roads (TNGIS / OSM Mapped)</span>
                </div>
              )}
              {showRiver && (
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ width: "14px", height: "4px", borderRadius: "2px", background: "#0284c7" }} />
                  <span>Noyyal River (OSM · vis. width)</span>
                </div>
              )}
              {showBuildings && (
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ width: "10px", height: "10px", borderRadius: "2px", background: "#e2e8f0", border: "1px solid #cbd5e1" }} />
                  <span>Buildings (OSM · est. height)</span>
                </div>
              )}
              {showUnits && (
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: "#d1d5db", border: "1.5px solid #9ca3af" }} />
                  <span>Industrial Units (Simulated Demo)</span>
                </div>
              )}
              {showGroundwater && (
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: "#fde68a", border: "1.5px solid #d97706" }} />
                  <span>FIRKA Groundwater (Modelled)</span>
                </div>
              )}
              {showSensors && (
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: "#ffffff", border: "2px solid #0d9488" }} />
                  <span>TNPCB Stations (Metadata Only)</span>
                </div>
              )}
              <div style={{ fontSize: "9.5px", color: "var(--ink-soft)", fontStyle: "italic", marginTop: "2px" }}>
                Heights estimated; station readings unavailable
              </div>
            </div>
          )}

          <div style={{ height: "1px", background: "var(--hairline)" }} />

          {/* Dynamic Provenance Summary Footer */}
          <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "9.5px", color: "var(--ink-soft)" }}>
            <SourceBadge type={summary.badgeType} />
            <span>{summary.footerText}</span>
          </div>
        </div>
      )}
    </div>
  );
}
