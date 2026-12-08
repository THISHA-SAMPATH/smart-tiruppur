"use client";

import React from "react";
import { ExplanationResult } from "@/lib/xai/types";

interface ExplainableRiskCardProps {
  explanation: ExplanationResult;
  titleOverride?: string;
}

export default function ExplainableRiskCard({ explanation, titleOverride }: ExplainableRiskCardProps) {
  const isRanking = explanation.explanationType === "HEURISTIC_RANKING";
  const isUnavailable =
    explanation.provenance === "UNAVAILABLE" || explanation.explanationType === "UNAVAILABLE";

  return (
    <div
      className="card"
      style={{
        background: "var(--paper-raised)",
        border: "1px solid var(--hairline)",
        padding: "16px",
        borderRadius: "var(--radius-md)",
        boxShadow: "var(--shadow-sm)",
      }}
    >
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "12px", gap: "12px" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "4px", flexWrap: "wrap" }}>
            <span
              style={{
                fontSize: "10px",
                fontWeight: 700,
                padding: "2px 6px",
                borderRadius: "4px",
                background: isUnavailable
                  ? "rgba(100, 116, 139, 0.12)"
                  : isRanking
                    ? "rgba(217, 119, 6, 0.12)"
                    : "rgba(37, 99, 235, 0.12)",
                color: isUnavailable ? "#475569" : isRanking ? "#b45309" : "#2563eb",
                border: isUnavailable
                  ? "1px solid rgba(100, 116, 139, 0.3)"
                  : isRanking
                    ? "1px solid rgba(217, 119, 6, 0.3)"
                    : "1px solid rgba(37, 99, 235, 0.3)",
              }}
            >
              {isUnavailable
                ? "EXPLANATION UNAVAILABLE"
                : isRanking
                  ? "HEURISTIC INSPECTION RANKING"
                  : "DETERMINISTIC FACTOR CONTRIBUTION"}
            </span>
            <span
              style={{
                fontSize: "10px",
                fontWeight: 800,
                padding: "2px 6px",
                borderRadius: "4px",
                background: "rgba(15, 23, 42, 0.06)",
                color: "#334155",
              }}
            >
              {explanation.provenance}
            </span>
          </div>
          <h4 style={{ margin: 0, fontSize: "15px", fontWeight: 700 }}>
            {titleOverride || explanation.explanationTitle}
          </h4>
          <span className="small muted" style={{ fontSize: "11px" }}>
            Target: <strong>{explanation.targetName}</strong> · Overall Score:{" "}
            <strong className="mono">
              {typeof explanation.overallScore === "number"
                ? `${(explanation.overallScore * 100).toFixed(0)}%`
                : "Unavailable"}
            </strong>
          </span>
        </div>

        <div style={{ textAlign: "right" }}>
          <span className="badge badge-normal" style={{ fontSize: "10px", padding: "2px 6px" }}>
            {typeof explanation.confidence === "number"
              ? `${(explanation.confidence * 100).toFixed(0)}% Calibrated Confidence`
              : "Confidence Unavailable"}
          </span>
          {typeof explanation.uncertaintyMargin === "number" && (
            <span className="small muted mono" style={{ display: "block", fontSize: "10px", marginTop: "2px" }}>
              ±{(explanation.uncertaintyMargin * 100).toFixed(1)}% Uncertainty
            </span>
          )}
        </div>
      </div>

      <p className="small muted" style={{ margin: "0 0 10px 0", fontSize: "11px", lineHeight: 1.45 }}>
        <strong>Input Basis:</strong> {explanation.inputBasis} · <strong>Method:</strong> {explanation.methodDescription}
      </p>

      {/* Horizontal Contribution Bar Chart or Explicit Unavailable Notice */}
      {explanation.contributions.length === 0 || isUnavailable ? (
        <div
          style={{
            padding: "12px",
            borderRadius: "6px",
            background: "var(--paper-subtle)",
            border: "1px dashed var(--hairline)",
            fontSize: "12px",
            color: "var(--ink-soft)",
          }}
        >
          Factor contributions are unavailable because required observed telemetry or calibrated inputs were not supplied.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px", margin: "14px 0" }}>
          {explanation.contributions.map((item, idx) => {
            const barColor = isRanking
              ? "#d97706"
              : item.normalizedContribution > 25
                ? "#dc2626"
                : item.normalizedContribution > 15
                  ? "#d97706"
                  : "#2563eb";

          return (
            <div key={idx} style={{ fontSize: "12px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "3px" }}>
                <span style={{ fontWeight: 600, color: "var(--color-slate-text)" }}>
                  {item.feature}
                </span>
                <div style={{ display: "flex", gap: "8px", alignItems: "baseline" }}>
                  <span className="small muted mono" style={{ fontSize: "11px" }}>
                    {item.value}
                  </span>
                  <span className="mono" style={{ fontWeight: 800, color: barColor, minWidth: "42px", textAlign: "right" }}>
                    +{item.normalizedContribution}%
                  </span>
                </div>
              </div>

              {/* Bar track */}
              <div
                style={{
                  height: "7px",
                  width: "100%",
                  background: "var(--hairline)",
                  borderRadius: "3.5px",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    height: "100%",
                    width: `${Math.min(100, Math.max(2, item.normalizedContribution))}%`,
                    background: barColor,
                    transition: "width 0.4s ease",
                  }}
                />
              </div>
            </div>
          );
        })}
        </div>
      )}

      {/* Footer Provenance & Calculation Version */}
      <div
        style={{
          marginTop: "12px",
          paddingTop: "8px",
          borderTop: "1px solid var(--hairline)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          fontSize: "10px",
        }}
        className="muted"
      >
        <span>
          Method: <strong className="mono">{explanation.calculationVersion}</strong>
        </span>
        <span>
          Data Sources:{" "}
          <strong>
            {explanation.inputDataSources.length > 0
              ? `${explanation.inputDataSources.length} Documented Input(s) (${explanation.provenance})`
              : "None supplied (UNAVAILABLE)"}
          </strong>
        </span>
        <span className="mono">
          {explanation.timestamp ? new Date(explanation.timestamp).toLocaleTimeString() : "Timestamp unavailable"}
        </span>
      </div>
    </div>
  );
}
