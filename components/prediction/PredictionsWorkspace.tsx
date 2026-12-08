"use client";

import React, { useState, useEffect } from "react";
import PredictionChart from "@/components/prediction/PredictionChart";
import ExplainableRiskCard from "@/components/xai/ExplainableRiskCard";
import SourceBadge from "@/components/provenance/SourceBadge";
import {
  TimeSeriesPrediction,
  PredictionHorizon,
  TargetMetricType,
} from "@/lib/prediction/types";
import { predictionService } from "@/lib/prediction/service";
import { generateWaterQualityExplanation } from "@/lib/xai/engine";

export default function PredictionsWorkspace() {
  const [horizon, setHorizon] = useState<PredictionHorizon>("+3h");
  const [targetType, setTargetType] = useState<TargetMetricType>("water_quality");
  const [allowSimulation, setAllowSimulation] = useState<boolean>(false);
  const [prediction, setPrediction] = useState<TimeSeriesPrediction | null>(null);
  const [allPredictions, setAllPredictions] = useState<TimeSeriesPrediction[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    setLoading(true);

    void (async () => {
      const mainPred = await predictionService.getPrediction(
        "tnpcb_noyyal_002",
        targetType,
        {},
        horizon,
        { allowSimulation },
      );
      const allPreds = await predictionService.getAllTargetPredictions(horizon, {
        allowSimulation,
      });

      if (isMounted) {
        setPrediction(mainPred);
        setAllPredictions(allPreds);
        setLoading(false);
      }
    })();

    return () => {
      isMounted = false;
    };
  }, [horizon, targetType, allowSimulation]);

  const xaiExplanation =
    prediction && targetType === "water_quality"
      ? generateWaterQualityExplanation(
          prediction.targetName,
          typeof prediction.inputs.ec === "number" ? prediction.inputs.ec : null,
          typeof prediction.inputs.ph === "number" ? prediction.inputs.ph : null,
          typeof prediction.inputs.turbidity === "number" ? prediction.inputs.turbidity : null,
          {
            provenance: prediction.canonicalProvenance.outputProvenance,
            timestamp: prediction.timestamp ?? null,
            inputDataSources:
              prediction.canonicalProvenance.sources.length > 0
                ? prediction.canonicalProvenance.sources.map((s: { name: string }) => s.name)
                : ["Unavailable (no water-quality measurements supplied)"],
          },
        )
      : null;

  return (
    <div className="workspace-page">
      <header className="workspace-header">
        <div>
          <p className="eyebrow">ENVIRONMENTAL INTELLIGENCE · RESEARCH MODULE</p>
          <h1>Environmental Early Warning &amp; Time-Series Predictions</h1>
          <p>
            Provenance-aware time-series forecasting (+1h, +3h, +6h, and +24h). Predictions fail closed to UNAVAILABLE unless observed inputs are supplied or demonstration simulation mode is explicitly enabled.
          </p>
        </div>

        <div style={{ display: "flex", gap: "8px", marginTop: "12px", flexWrap: "wrap", alignItems: "center" }}>
          {[
            { id: "water_quality", label: "Noyyal Water Quality 🌊" },
            { id: "pollution", label: "Industrial Pollution Anomaly 🏭" },
            { id: "flood", label: "Monsoon Flood Stage 🌧️" },
            { id: "groundwater", label: "Aquifer Draft Stress 💧" },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              className={`btn ${targetType === item.id ? "btn-primary" : "btn-outline"}`}
              style={{ fontSize: "12px" }}
              onClick={() => setTargetType(item.id as TargetMetricType)}
            >
              {item.label}
            </button>
          ))}

          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              marginLeft: "auto",
              padding: "6px 10px",
              borderRadius: "6px",
              border: "1px solid var(--hairline)",
              background: allowSimulation ? "var(--turmeric-soft, #fef3c7)" : "var(--paper-raised)",
              fontSize: "12px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={allowSimulation}
              onChange={(e) => setAllowSimulation(e.target.checked)}
            />
            <span>Enable Demonstration Simulation Mode</span>
          </label>
        </div>
      </header>

      {loading || !prediction ? (
        <div style={{ padding: "40px", textAlign: "center" }} className="card">
          <span className="pulse" />
          <p className="muted small">Evaluating Early Warning Time-Series Provenance…</p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "24px", marginTop: "16px" }}>
          <PredictionChart
            prediction={prediction}
            selectedHorizon={horizon}
            onChangeHorizon={setHorizon}
          />

          {xaiExplanation && (
            <ExplainableRiskCard
              explanation={xaiExplanation}
              titleOverride={
                prediction.predictedValue !== null
                  ? `WHY IS ${prediction.targetName.toUpperCase()} FORECAST AT ${prediction.predictedValue} ${prediction.unitOfMeasure}?`
                  : `${prediction.targetName.toUpperCase()} — EXPLANATION UNAVAILABLE`
              }
            />
          )}

          <div>
            <h3 style={{ fontSize: "16px", fontWeight: 700, margin: "0 0 12px 0" }}>
              District-Wide Early Warning Overview ({horizon} Forecast Horizon)
            </h3>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                gap: "16px",
              }}
            >
              {allPredictions.map((pred) => (
                <div
                  key={pred.id}
                  className="card"
                  style={{
                    padding: "16px",
                    background: "var(--paper-raised)",
                    border: "1px solid var(--hairline)",
                    borderRadius: "var(--radius-md)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: "8px",
                    }}
                  >
                    <div>
                      <span className="eyebrow" style={{ fontSize: "9px" }}>
                        {pred.targetType.toUpperCase()}
                      </span>
                      <h4 style={{ margin: "2px 0 0 0", fontSize: "14px", fontWeight: 700 }}>
                        {pred.targetName}
                      </h4>
                    </div>
                    <SourceBadge type={pred.canonicalProvenance.outputProvenance} />
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "baseline",
                      marginTop: "12px",
                    }}
                  >
                    <div>
                      <span className="small muted">Current</span>
                      <div className="mono" style={{ fontSize: "16px", fontWeight: 700 }}>
                        {pred.currentValue !== null ? (
                          <>
                            {pred.currentValue} <span style={{ fontSize: "10px" }}>{pred.unitOfMeasure}</span>
                          </>
                        ) : (
                          <span style={{ fontSize: "13px", color: "#64748b" }}>Unavailable</span>
                        )}
                      </div>
                    </div>

                    <div style={{ textAlign: "right" }}>
                      <span className="small muted">Predicted ({horizon})</span>
                      <div
                        className="mono"
                        style={{
                          fontSize: "18px",
                          fontWeight: 800,
                          color: pred.predictedValue !== null ? "#d97706" : "#64748b",
                        }}
                      >
                        {pred.predictedValue !== null ? (
                          <>
                            {pred.predictedValue} <span style={{ fontSize: "10px" }}>{pred.unitOfMeasure}</span>
                          </>
                        ) : (
                          <span style={{ fontSize: "13px" }}>Unavailable</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div
                    style={{
                      marginTop: "10px",
                      paddingTop: "8px",
                      borderTop: "1px solid var(--hairline)",
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: "10px",
                    }}
                    className="muted"
                  >
                    <span>{pred.mode}</span>
                    <span>
                      {pred.confidence !== null
                        ? `${(pred.confidence * 100).toFixed(0)}% Conf.`
                        : "Conf. Unavailable"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
