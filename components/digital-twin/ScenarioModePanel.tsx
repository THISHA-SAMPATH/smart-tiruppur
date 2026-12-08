"use client";

import React, { useState } from "react";
import SourceBadge from "@/components/provenance/SourceBadge";
import type { SteriCityOverview } from "@/lib/steri/types";
import {
  computeActualScenarioComparison,
  SCENARIO_DISCHARGE_MAX_PCT,
  SCENARIO_DISCHARGE_MIN_PCT,
  SCENARIO_GW_DRAFT_MAX_PCT,
  SCENARIO_GW_DRAFT_MIN_PCT,
  SCENARIO_RAINFALL_MAX_MM,
  SCENARIO_RAINFALL_MIN_MM,
} from "@/lib/digital-twin/integrity-controls";

interface ScenarioModePanelProps {
  rainfall: number;
  dischargeLoad: number;
  groundwaterDraft: number;
  steriOverview: SteriCityOverview | null;
  steriBaseline: SteriCityOverview | null;
  steriLoading?: boolean;
  steriUnavailable?: boolean;
  onChangeRainfall: (val: number) => void;
  onChangeDischargeLoad: (val: number) => void;
  onChangeGroundwaterDraft: (val: number) => void;
  onRunScenario: () => void;
}

export default function ScenarioModePanel({
  rainfall,
  dischargeLoad,
  groundwaterDraft,
  steriOverview,
  steriBaseline,
  steriLoading = false,
  steriUnavailable = false,
  onChangeRainfall,
  onChangeDischargeLoad,
  onChangeGroundwaterDraft,
  onRunScenario,
}: ScenarioModePanelProps) {
  const [hasRun, setHasRun] = useState(false);

  const handleRun = () => {
    setHasRun(true);
    onRunScenario();
  };

  const comparison = computeActualScenarioComparison(steriOverview, steriBaseline);

  const formatSignedPct = (val: number | null) => {
    if (val === null) return "Unavailable";
    return val > 0 ? `+${val}%` : `${val}%`;
  };

  const formatSignedScore = (val: number | null) => {
    if (val === null) return "Unavailable";
    return val > 0 ? `+${val.toFixed(3)}` : val.toFixed(3);
  };

  return (
    <div className="dt-card-surface" style={{ marginTop: 0, border: "1px solid var(--hairline)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
        <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--ink)" }}>
          Scenario Simulator
        </div>
        <SourceBadge type="MODELLED" />
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "10px", fontSize: "11.5px" }}>
        {/* Rainfall Slider: clamped strictly to 50..150 mm (0%..+200% relative to 50mm API baseline) */}
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", color: "var(--ink-soft)", marginBottom: "2px" }}>
            <span>MONSOON RAINFALL (0% to +200%)</span>
            <strong style={{ color: "var(--ink)", fontFamily: "JetBrains Mono, monospace" }}>{rainfall} mm</strong>
          </div>
          <input
            type="range"
            aria-label="Monsoon Rainfall Scenario Input"
            min={SCENARIO_RAINFALL_MIN_MM}
            max={SCENARIO_RAINFALL_MAX_MM}
            step="5"
            value={rainfall}
            onChange={(e) => onChangeRainfall(parseInt(e.target.value, 10))}
            style={{ width: "100%", accentColor: "var(--teal)" }}
          />
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "9.5px", color: "var(--ink-soft)" }}>
            <span>{SCENARIO_RAINFALL_MIN_MM} mm (Base)</span>
            <span>{SCENARIO_RAINFALL_MAX_MM} mm (+200% limit)</span>
          </div>
        </div>

        {/* Discharge Load Slider */}
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", color: "var(--ink-soft)", marginBottom: "2px" }}>
            <span>INDUSTRIAL DISCHARGE LOAD</span>
            <strong style={{ color: "var(--ink)", fontFamily: "JetBrains Mono, monospace" }}>{dischargeLoad}%</strong>
          </div>
          <input
            type="range"
            aria-label="Industrial Discharge Load Scenario Input"
            min={SCENARIO_DISCHARGE_MIN_PCT}
            max={SCENARIO_DISCHARGE_MAX_PCT}
            step="5"
            value={dischargeLoad}
            onChange={(e) => onChangeDischargeLoad(parseInt(e.target.value, 10))}
            style={{ width: "100%", accentColor: "var(--teal)" }}
          />
        </div>

        {/* River Flow: explicitly disabled because neither /api/steri nor OSM centerline includes hydrometric flow routing */}
        <div style={{ opacity: 0.78, padding: "6px 8px", borderRadius: "5px", background: "#f8fafc", border: "1px dashed #cbd5e1" }}>
          <div style={{ display: "flex", justifyContent: "space-between", color: "var(--ink-soft)", fontSize: "10.5px" }}>
            <span>NOYYAL RIVER FLOW</span>
            <strong style={{ fontFamily: "JetBrains Mono, monospace" }}>Unavailable</strong>
          </div>
          <div style={{ fontSize: "9.5px", color: "#64748b", marginTop: "2px", lineHeight: 1.35 }}>
            Control disabled: OSM river dataset contains centerline geometry only without hydrometric flow or rating curves.
          </div>
        </div>

        {/* Groundwater Draft Slider */}
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", color: "var(--ink-soft)", marginBottom: "2px" }}>
            <span>GROUNDWATER EXTRACTION</span>
            <strong style={{ color: "var(--ink)", fontFamily: "JetBrains Mono, monospace" }}>{groundwaterDraft}% Base</strong>
          </div>
          <input
            type="range"
            aria-label="Groundwater Extraction Scenario Input"
            min={SCENARIO_GW_DRAFT_MIN_PCT}
            max={SCENARIO_GW_DRAFT_MAX_PCT}
            step="5"
            value={groundwaterDraft}
            onChange={(e) => onChangeGroundwaterDraft(parseInt(e.target.value, 10))}
            style={{ width: "100%", accentColor: "var(--teal)" }}
          />
        </div>

        <button
          type="button"
          className="dt-btn active"
          style={{ width: "100%", marginTop: "4px", textAlign: "center", padding: "8px" }}
          onClick={handleRun}
        >
          {steriLoading ? "Updating STERI Model…" : "▶ Run Scenario Simulation"}
        </button>

        {/* ACTUAL API-BACKED STERI SCENARIO COMPARISON */}
        {(hasRun || comparison.available || steriUnavailable) && (
          <div style={{ background: "var(--paper)", padding: "10px", borderRadius: "var(--radius-sm)", marginTop: "4px", border: "1px solid var(--hairline)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
              <span style={{ fontSize: "10px", fontWeight: 700, color: "var(--ink-soft)" }}>
                MODELLED STERI DELTA vs BASELINE
              </span>
              <SourceBadge type={steriUnavailable || !comparison.available ? "UNAVAILABLE" : "MODELLED"} />
            </div>

            {steriUnavailable || !comparison.available ? (
              <div style={{ fontSize: "10.5px", color: "var(--risk-5)" }}>
                Modelled scenario delta unavailable — /api/steri did not return scenario results.
              </div>
            ) : (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", marginBottom: "8px", paddingBottom: "6px", borderBottom: "1px solid var(--hairline)" }}>
                  <span style={{ color: "var(--ink-soft)" }}>Citywide STERI Δ</span>
                  <strong style={{ fontFamily: "JetBrains Mono, monospace", color: (comparison.citywideDelta ?? 0) > 0 ? "var(--risk-4)" : "var(--teal)" }}>
                    {formatSignedScore(comparison.citywideDelta)} (Score {typeof comparison.citywideScore === "number" ? comparison.citywideScore.toFixed(3) : "Unavailable"})
                  </strong>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "6px", textAlign: "center", fontSize: "11px" }}>
                  <div>
                    <div style={{ color: "var(--ink-soft)", fontSize: "9.5px" }}>FLOOD COMP.</div>
                    <div style={{ fontWeight: 700, fontFamily: "JetBrains Mono, monospace", color: (comparison.floodDeltaPct ?? 0) > 0 ? "var(--risk-4)" : "var(--teal)" }}>
                      {formatSignedPct(comparison.floodDeltaPct)}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: "var(--ink-soft)", fontSize: "9.5px" }}>POLLUTION COMP.</div>
                    <div style={{ fontWeight: 700, fontFamily: "JetBrains Mono, monospace", color: (comparison.pollutionDeltaPct ?? 0) > 0 ? "var(--risk-3)" : "var(--teal)" }}>
                      {formatSignedPct(comparison.pollutionDeltaPct)}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: "var(--ink-soft)", fontSize: "9.5px" }}>GW STRESS</div>
                    <div style={{ fontWeight: 700, fontFamily: "JetBrains Mono, monospace", color: (comparison.groundwaterDeltaPct ?? 0) > 0 ? "var(--risk-4)" : "var(--teal)" }}>
                      {formatSignedPct(comparison.groundwaterDeltaPct)}
                    </div>
                  </div>
                </div>
                <div style={{ marginTop: "6px", fontSize: "9.5px", color: "var(--ink-soft)", lineHeight: 1.35 }}>
                  {steriOverview?.hasSyntheticInputs
                    ? "Input basis: SYNTHETIC_DEMO · Measurements: UNAVAILABLE. Modelled scenario delta computed with explicit synthetic sensor/outfall & demo complaint inputs — not observed field measurements or validated forecasts."
                    : "Input basis: MODELLED / DERIVED · Modelled /api/steri component deltas only — not observed field measurements or validated forecasts."}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
