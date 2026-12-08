"use client";

import React from "react";
import { TimeSeriesPrediction, PredictionHorizon } from "@/lib/prediction/types";
import SourceBadge from "@/components/provenance/SourceBadge";

interface PredictionChartProps {
  prediction: TimeSeriesPrediction;
  selectedHorizon: PredictionHorizon;
  onChangeHorizon: (horizon: PredictionHorizon) => void;
}

export default function PredictionChart({
  prediction,
  selectedHorizon,
  onChangeHorizon,
}: PredictionChartProps) {
  const {
    series,
    parameterName,
    unitOfMeasure,
    currentValue,
    predictedValue,
    confidenceLower95,
    confidenceUpper95,
    canonicalProvenance,
  } = prediction;

  const isUnavailable =
    prediction.status === "UNAVAILABLE" ||
    canonicalProvenance.outputProvenance === "UNAVAILABLE";
  const isSimulated =
    prediction.status === "SIMULATED" ||
    canonicalProvenance.outputProvenance === "SIMULATED";

  const numericSeriesVals = series
    .map((s) =>
      typeof s.observedValue === "number"
        ? s.observedValue
        : typeof s.predictedValue === "number"
          ? s.predictedValue
          : null,
    )
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const minVal =
    numericSeriesVals.length > 0
      ? Math.min(
          ...numericSeriesVals,
          ...(typeof confidenceLower95 === "number" ? [confidenceLower95] : []),
        ) * 0.95
      : 0;
  const maxVal =
    numericSeriesVals.length > 0
      ? Math.max(
          ...numericSeriesVals,
          ...(typeof confidenceUpper95 === "number" ? [confidenceUpper95] : []),
        ) * 1.05
      : 1;
  const range = maxVal - minVal || 1;

  const hasGroundedHistory = series.some((s) => !s.isForecast && !s.isSynthetic && s.pointProvenance === "MEASURED");

  return (
    <div
      className="card"
      style={{
        background: "var(--paper-raised)",
        border: "1px solid var(--hairline)",
        padding: "20px",
        borderRadius: "var(--radius-md)",
      }}
    >
      {/* Header & Mode Badge */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "12px" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px", flexWrap: "wrap" }}>
            <SourceBadge type={canonicalProvenance.outputProvenance} />
            <span
              style={{
                fontSize: "10px",
                fontWeight: 700,
                padding: "2px 8px",
                borderRadius: "12px",
                background: isUnavailable
                  ? "rgba(220, 38, 38, 0.1)"
                  : isSimulated
                    ? "rgba(217, 119, 6, 0.12)"
                    : "rgba(99, 102, 241, 0.12)",
                color: isUnavailable ? "#991b1b" : isSimulated ? "#d97706" : "#4338ca",
                border: "1px solid rgba(148, 163, 184, 0.3)",
              }}
            >
              {prediction.mode}
            </span>
            <span className="small muted" style={{ fontSize: "11px" }}>
              {prediction.modelProviderName} ({prediction.modelVersion})
            </span>
          </div>
          <h3 style={{ margin: 0, fontSize: "18px", fontWeight: 700 }}>
            {prediction.targetName} — {parameterName}
          </h3>
          <div className="small muted" style={{ fontSize: "10.5px", marginTop: "3px" }}>
            Input basis: <strong>{canonicalProvenance.inputProvenance}</strong> · Measurements:{" "}
            <strong>{canonicalProvenance.measurementAvailability}</strong> · Validation:{" "}
            <strong>Not empirically validated</strong>
          </div>
        </div>

        {/* Horizon Selector */}
        <div style={{ display: "flex", gap: "4px" }}>
          {(["+1h", "+3h", "+6h", "+24h"] as PredictionHorizon[]).map((h) => (
            <button
              key={h}
              type="button"
              className={`btn ${selectedHorizon === h ? "btn-primary" : "btn-ghost"}`}
              style={{ fontSize: "11px", padding: "4px 8px" }}
              onClick={() => onChangeHorizon(h)}
            >
              {h} Horizon
            </button>
          ))}
        </div>
      </div>

      {/* KPI Cards Strip */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
          gap: "12px",
          margin: "16px 0",
          padding: "12px",
          background: "var(--paper-subtle)",
          borderRadius: "var(--radius-sm)",
          border: "1px solid var(--hairline)",
        }}
      >
        <div>
          <span className="small muted">Current Anchor</span>
          <div className="mono" style={{ fontSize: "20px", fontWeight: 800 }}>
            {currentValue !== null ? (
              <>
                {currentValue} <span style={{ fontSize: "11px" }}>{unitOfMeasure}</span>
              </>
            ) : (
              <span style={{ fontSize: "14px", color: "#64748b" }}>Unavailable</span>
            )}
          </div>
        </div>

        <div>
          <span className="small muted">Predicted ({selectedHorizon})</span>
          <div className="mono" style={{ fontSize: "20px", fontWeight: 800, color: isUnavailable ? "#64748b" : "#d97706" }}>
            {predictedValue !== null ? (
              <>
                {predictedValue} <span style={{ fontSize: "11px" }}>{unitOfMeasure}</span>
              </>
            ) : (
              <span style={{ fontSize: "14px" }}>Unavailable</span>
            )}
          </div>
        </div>

        <div>
          <span className="small muted">95% Confidence Interval</span>
          <div className="mono" style={{ fontSize: "13px", fontWeight: 700, marginTop: "4px", color: "#64748b" }}>
            {confidenceLower95 !== null && confidenceUpper95 !== null
              ? `[${confidenceLower95} – ${confidenceUpper95}] ${unitOfMeasure}`
              : "Unavailable (uncalibrated)"}
          </div>
        </div>

        <div>
          <span className="small muted">Model Confidence</span>
          <div style={{ fontSize: "14px", fontWeight: 700, marginTop: "4px", color: prediction.confidence !== null ? "#16a34a" : "#64748b" }}>
            {prediction.confidence !== null
              ? `${(prediction.confidence * 100).toFixed(0)}% Confidence`
              : "Unavailable"}
          </div>
        </div>
      </div>

      {/* Time-Series Chart or Unavailable State */}
      {isUnavailable || series.length === 0 ? (
        <div
          style={{
            padding: "20px",
            borderRadius: "var(--radius-sm)",
            background: "rgba(241, 245, 249, 0.7)",
            border: "1px dashed var(--hairline)",
            fontSize: "12.5px",
            color: "#334155",
          }}
        >
          <strong>Forecast Unavailable (Insufficient Inputs):</strong>{" "}
          {prediction.unavailableReason ||
            "Required observed monitoring telemetry or parameter inputs are unavailable."}
        </div>
      ) : (
        <div style={{ marginTop: "12px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", marginBottom: "8px", flexWrap: "wrap", gap: "6px" }} className="muted">
            <span>
              {isSimulated
                ? "◆ Synthetic Demonstration Baseline & Trajectory (Not Measured History)"
                : hasGroundedHistory
                  ? "● Supplied Grounded History & Forecast"
                  : "● Supplied Input Anchor & Deterministic Trend Forecast (No Grounded History)"}
            </span>
            <span style={{ color: "#d97706", fontWeight: 600 }}>
              {isSimulated ? "Synthetic Simulation Horizon" : "Uncalibrated Heuristic Projection"} ({selectedHorizon})
            </span>
          </div>

          <div style={{ height: "160px", display: "flex", alignItems: "flex-end", gap: "8px", paddingTop: "20px", position: "relative" }}>
            {series.map((point, idx) => {
              const val =
                typeof point.observedValue === "number"
                  ? point.observedValue
                  : typeof point.predictedValue === "number"
                    ? point.predictedValue
                    : minVal;
              const heightPct = Math.max(10, Math.min(100, ((val - minVal) / range) * 100));
              const isFc = point.isForecast;

              return (
                <div
                  key={idx}
                  style={{
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    height: "100%",
                    justifyContent: "flex-end",
                    position: "relative",
                  }}
                >
                  <span className="mono" style={{ fontSize: "10px", fontWeight: 700, marginBottom: "4px", color: isFc ? "#d97706" : "var(--color-slate-text)" }}>
                    {val}
                  </span>

                  <div
                    style={{
                      width: "100%",
                      height: `${heightPct}%`,
                      background: isFc
                        ? "linear-gradient(180deg, rgba(217, 119, 6, 0.8) 0%, rgba(217, 119, 6, 0.2) 100%)"
                        : point.isSynthetic
                          ? "var(--turmeric, #d97706)"
                          : "var(--color-indigo)",
                      borderRadius: "3px 3px 0 0",
                      borderStyle: isFc || point.isSynthetic ? "dashed" : "solid",
                      borderWidth: "1px",
                      borderColor: isFc || point.isSynthetic ? "#d97706" : "var(--color-indigo)",
                    }}
                  />

                  <span className="small muted mono" style={{ fontSize: "9px", marginTop: "6px", whiteSpace: "nowrap" }}>
                    {point.timestamp}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
