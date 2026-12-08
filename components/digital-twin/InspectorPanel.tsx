"use client";

import React, { useEffect, useState } from "react";
import type { SelectedNodeInfo } from "../Terrain3DViewer";
import DataProvenanceCard from "@/components/provenance/DataProvenanceCard";
import SourceBadge, { SourceType } from "@/components/provenance/SourceBadge";
import AttributionList from "./AttributionList";
import type { CanonicalProvenance } from "@/lib/provenance/types";
import { buildCanonicalProvenance } from "@/lib/provenance/adapters";

import { isTraceableEntityType } from "@/lib/digital-twin/integrity-controls";

interface InspectorPanelProps {
  selectedNode: SelectedNodeInfo | null;
  viewMode?: "2.5D" | "3D" | "TABLE";
  disableEscapeKey?: boolean;
  onClose: () => void;
  onOpenProvenance: () => void;
  onTraceToRiver?: (node: SelectedNodeInfo) => void;
  onFocusIn3D?: (node: SelectedNodeInfo) => void;
}

export default function InspectorPanel({
  selectedNode,
  viewMode,
  disableEscapeKey = false,
  onClose,
  onOpenProvenance,
  onTraceToRiver,
  onFocusIn3D,
}: InspectorPanelProps) {
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const lastFocusedElementRef = React.useRef<HTMLElement | null>(null);
  const prevSelectedNodeRef = React.useRef<SelectedNodeInfo | null>(null);

  const restoreFocusAfterClose = React.useCallback(
    (closedNodeId?: string) => {
      setTimeout(() => {
        if (viewMode === "TABLE" && closedNodeId) {
          const tableRow = document.querySelector(`tr[data-unit-id="${closedNodeId}"]`) as HTMLElement | null;
          if (tableRow && typeof tableRow.focus === "function") {
            tableRow.focus();
            return;
          }
        }
        if (
          lastFocusedElementRef.current &&
          typeof lastFocusedElementRef.current.focus === "function" &&
          lastFocusedElementRef.current !== document.body &&
          lastFocusedElementRef.current.tagName !== "CANVAS"
        ) {
          lastFocusedElementRef.current.focus();
          return;
        }
        const visibleButton = document.querySelector('[role="toolbar"] button, .dt-toolbar button, .dt-icon-rail button') as HTMLElement | null;
        if (visibleButton && typeof visibleButton.focus === "function") {
          visibleButton.focus();
        }
      }, 50);
    },
    [viewMode],
  );

  useEffect(() => {
    const prevNode = prevSelectedNodeRef.current;
    prevSelectedNodeRef.current = selectedNode;

    if (selectedNode) {
      if (!prevNode) {
        lastFocusedElementRef.current = document.activeElement as HTMLElement | null;
      }
      setIsDetailsOpen(false); // Default to compact view on new entity selection
    } else if (prevNode) {
      restoreFocusAfterClose(prevNode.id);
    }
  }, [restoreFocusAfterClose, selectedNode]);

  const handleClose = React.useCallback(() => {
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!selectedNode || disableEscapeKey) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        handleClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [disableEscapeKey, handleClose, selectedNode]);

  if (!selectedNode) return null;

  const industrialSelection =
    selectedNode.type === "unit" || selectedNode.type === "outfall"
      ? selectedNode.raw
      : null;
  const unit = industrialSelection?.unit;
  const sourceStrength = industrialSelection?.sourceStrength;
  const normalizedSourceStrength = industrialSelection?.normalizedSourceStrength;
  const sensorSelection = selectedNode.type === "sensor" ? selectedNode.raw : null;
  const isSimulatedFacilityId =
    typeof unit?.unit_id === "string" &&
    (unit.unit_id.startsWith("sim_") || unit.ledgerLinked === false);

  const fallbackCanonical: CanonicalProvenance = (() => {
    if (selectedNode.type === "terrain") {
      if (selectedNode.status === "REAL_DSM") {
        return buildCanonicalProvenance({
          outputProvenance: "OPEN_DATA",
          inputProvenance: "OPEN_DATA_GEOMETRY",
          measurementAvailability: "AVAILABLE",
          sources: [
            {
              name: "Copernicus DEM GLO-30 Digital Surface Model",
              authority: "ESA / Copernicus",
              spatialResolutionMeters: 92,
              hasTelemetryReadings: false,
              caveats: ["Radar DSM surface elevation; not bare-earth DTM or surveyed benchmark."],
            },
          ],
          uncertainty: { supported: false, basis: "UNAVAILABLE" },
        });
      }
      if (selectedNode.status === "UNAVAILABLE") {
        return buildCanonicalProvenance({
          outputProvenance: "UNAVAILABLE",
          inputProvenance: "UNAVAILABLE",
          measurementAvailability: "UNAVAILABLE",
          sources: [{ name: "Copernicus GLO-30 DSM (NoData / outside grid bounds)", authority: "ESA / Copernicus", hasTelemetryReadings: false }],
          uncertainty: { supported: false, basis: "UNAVAILABLE" },
        });
      }
      return buildCanonicalProvenance({
        outputProvenance: "SIMULATED",
        inputProvenance: "SYNTHETIC_DEMO",
        measurementAvailability: "UNAVAILABLE",
        sources: [{ name: "Synthetic Procedural Terrain Fallback", hasTelemetryReadings: false }],
        uncertainty: { supported: false, basis: "UNVALIDATED_SYNTHETIC" },
      });
    }

    if (selectedNode.type === "steri_risk") {
      const outProv = selectedNode.outputProvenance === "UNAVAILABLE" ? "UNAVAILABLE" : "MODELLED";
      const inProv = selectedNode.hasSyntheticInputs
        ? "SYNTHETIC_DEMO"
        : selectedNode.hasMeasuredSensorInputs
          ? "VERIFIED_OBSERVATIONS"
          : "UNAVAILABLE";
      const confSupported =
        typeof selectedNode.confidence === "number" &&
        selectedNode.hasMeasuredSensorInputs === true &&
        !selectedNode.hasSyntheticInputs;
      return buildCanonicalProvenance({
        outputProvenance: outProv,
        inputProvenance: inProv,
        measurementAvailability: selectedNode.hasMeasuredSensorInputs ? "AVAILABLE" : "UNAVAILABLE",
        sources: [{ name: selectedNode.name, datasetStage: "steri_sector", hasTelemetryReadings: Boolean(selectedNode.hasMeasuredSensorInputs) }],
        methodology: {
          name: "Smart Tiruppur Environmental Risk Index (STERI)",
          version: "v1.4-Provenance-Aware",
          isValidatedAgainstObservations: false,
        },
        uncertainty: {
          supported: confSupported,
          confidence: confSupported ? selectedNode.confidence : null,
          basis: confSupported ? "OBSERVED_VARIANCE" : selectedNode.hasSyntheticInputs ? "UNVALIDATED_SYNTHETIC" : "UNAVAILABLE",
        },
        timestamp: typeof selectedNode.timestamp === "string" ? selectedNode.timestamp : null,
      });
    }

    if (selectedNode.type === "groundwater") {
      return buildCanonicalProvenance({
        outputProvenance: "MODELLED",
        inputProvenance: "HISTORICAL_ASSESSMENT",
        measurementAvailability: "UNAVAILABLE",
        sources: [{ name: selectedNode.name, authority: "CGWB", hasTelemetryReadings: false }],
        methodology: { name: "CGWB FIRKA Groundwater Stress Assessment", isValidatedAgainstObservations: false },
        uncertainty: { supported: false, basis: "UNAVAILABLE" },
      });
    }

    if (selectedNode.type === "sensor") {
      const hasObs = sensorSelection?.measurementsAvailable === true;
      return buildCanonicalProvenance({
        outputProvenance: hasObs ? "MEASURED" : "OPEN_DATA",
        inputProvenance: hasObs ? "VERIFIED_OBSERVATIONS" : "OPEN_DATA_GEOMETRY",
        measurementAvailability: hasObs ? "AVAILABLE" : "METADATA_ONLY",
        sources: [
          {
            name: selectedNode.name,
            authority: sensorSelection?.monitoring_agency || null,
            hasTelemetryReadings: hasObs,
          },
        ],
        uncertainty: { supported: false, basis: "UNAVAILABLE" },
      });
    }

    if (selectedNode.type === "building") {
      const isOsmTaggedHeight = selectedNode.raw?.isHeightEstimated === false;
      return buildCanonicalProvenance({
        outputProvenance: isOsmTaggedHeight ? "OPEN_DATA" : "ESTIMATED",
        inputProvenance: "OPEN_DATA_GEOMETRY",
        measurementAvailability: "METADATA_ONLY",
        sources: [
          {
            name: selectedNode.raw?.source || "OpenStreetMap",
            authority: "OpenStreetMap",
            datasetStage: selectedNode.raw?.heightProvenance || "building_footprint",
            hasTelemetryReadings: false,
          },
        ],
        methodology: selectedNode.raw?.heightProvenanceLabel
          ? { name: selectedNode.raw.heightProvenanceLabel, isValidatedAgainstObservations: false }
          : null,
        uncertainty: { supported: false, basis: "UNAVAILABLE" },
      });
    }

    if (selectedNode.type === "road" || selectedNode.type === "hydrology") {
      return buildCanonicalProvenance({
        outputProvenance: "OPEN_DATA",
        inputProvenance: "OPEN_DATA_GEOMETRY",
        measurementAvailability: "METADATA_ONLY",
        sources: [{ name: selectedNode.raw?.source || selectedNode.name, hasTelemetryReadings: false }],
        uncertainty: { supported: false, basis: "UNAVAILABLE" },
      });
    }

    return buildCanonicalProvenance({
      outputProvenance: "SIMULATED",
      inputProvenance: "SYNTHETIC_DEMO",
      measurementAvailability: "UNAVAILABLE",
      sources: [{ name: selectedNode.name, hasTelemetryReadings: false }],
      uncertainty: { supported: false, basis: "UNVALIDATED_SYNTHETIC" },
    });
  })();

  const resolvedCanonical: CanonicalProvenance = selectedNode.canonicalProvenance ?? fallbackCanonical;
  const sourceType: SourceType = resolvedCanonical.outputProvenance;

  const getStatusBadgeStyle = (status?: string) => {
    switch (status) {
      case "INVESTIGATE":
      case "CRITICAL":
        return { color: "#b91c1c", background: "#fee2e2" };
      case "WARNING":
      case "VERY HIGH":
      case "HIGH":
      case "MODERATE":
      case "SEMI-CRITICAL":
      case "OVER-EXPLOITED":
      case "SIMULATED":
        return { color: "#b45309", background: "#fef3c7" };
      case "SAFE":
      case "COMPLIANT":
      case "NORMAL":
      case "OBSERVED":
      case "REAL_DSM":
        return { color: "#15803d", background: "#dcfce7" };
      case "UNAVAILABLE":
      case "METADATA_ONLY":
      case "OUT_OF_CANVAS":
      case "OPEN_DATA":
      case "REAL_GIS":
        return { color: "#334155", background: "#f1f5f9" };
      default:
        return { color: "#334155", background: "#f1f5f9" };
    }
  };

  const getStatusColor = (status?: string) => getStatusBadgeStyle(status).color;

  return (
    <aside
      className="dt-panel-right"
      role="region"
      aria-label="Entity Inspector Panel"
      tabIndex={-1}
    >
      {/* 1. TITLE & PROVENANCE BADGE HEADER */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", paddingBottom: "10px", borderBottom: "1px solid #f1f5f9" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
          <div style={{ fontSize: "14px", fontWeight: 700, color: "#0f172a", lineHeight: 1.2 }}>{selectedNode.name}</div>
          <div style={{ fontSize: "11px", color: "#64748b", display: "flex", gap: "6px", alignItems: "center", marginTop: "2px" }}>
            <span>{selectedNode.designation}</span>
            <SourceBadge type={sourceType} />
          </div>
        </div>
        <button
          type="button"
          aria-label="Close Inspector"
          style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: "16px", padding: "0 4px", lineHeight: 1 }}
          onClick={handleClose}
        >
          ✕
        </button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "10px" }}>
        {/* ------------------------------------------------------------------ */}
        {/* GOVERNANCE DECISION-ORIENTED SUMMARY                              */}
        {/* ------------------------------------------------------------------ */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: "10px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.5px" }}>
            {selectedNode.type === "sensor" ? "MONITORING AVAILABILITY" : "CURRENT STATE & PROVENANCE"}
          </span>
          <span style={{ fontSize: "10px", fontWeight: 700, padding: "2px 6px", borderRadius: "4px", ...getStatusBadgeStyle(selectedNode.status || selectedNode.riskCategory || "UNAVAILABLE") }}>
            {selectedNode.status || selectedNode.riskCategory || "UNAVAILABLE"}
          </span>
        </div>

        {/* 2-COLUMN SUMMARY METRICS (NO FABRICATED DEFAULTS) */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px", fontSize: "11px" }}>
          <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
            <span style={{ color: "#64748b", fontSize: "9.5px", display: "block" }}>
              {selectedNode.dominantFactorLabel ? "MAIN DRIVER" : "CLASSIFICATION"}
            </span>
            <strong style={{ color: "#0f172a" }}>
              {selectedNode.dominantFactorLabel || selectedNode.designation || "Not specified"}
            </strong>
          </div>
          <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
            <span style={{ color: "#64748b", fontSize: "9.5px", display: "block" }}>
              {resolvedCanonical.uncertainty.available && resolvedCanonical.uncertainty.confidence !== null
                ? "CONFIDENCE"
                : "INPUT BASIS · AVAILABILITY"}
            </span>
            <strong style={{ color: "#0f172a" }}>
              {resolvedCanonical.uncertainty.available && resolvedCanonical.uncertainty.confidence !== null
                ? `${Math.round(resolvedCanonical.uncertainty.confidence * 100)}% (Measured Obs.)`
                : selectedNode.type === "steri_risk"
                  ? selectedNode.hasSyntheticInputs
                    ? "Modelled (Synthetic Inputs) · UNAVAILABLE"
                    : selectedNode.outputProvenance === "UNAVAILABLE"
                      ? "Unavailable (No Telemetry)"
                      : `${resolvedCanonical.inputProvenance} · ${resolvedCanonical.measurementAvailability}`
                  : selectedNode.type === "sensor" && resolvedCanonical.measurementAvailability === "METADATA_ONLY"
                    ? "Metadata Only · UNAVAILABLE"
                    : `${resolvedCanonical.inputProvenance} · ${resolvedCanonical.measurementAvailability}`}
            </strong>
          </div>
        </div>

        {/* ------------------------------------------------------------------ */}
        {/* INDUSTRIAL SOURCE INSPECTOR (SIMULATED DEMONSTRATION ONLY)         */}
        {/* ------------------------------------------------------------------ */}
        {industrialSelection && (
          <>
            <div style={{ padding: "6px 8px", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "6px", fontSize: "10px", color: "#92400e", lineHeight: 1.4 }}>
              <strong>Simulated Demonstration Only:</strong> Placeholder industrial facility and discharge geometry. Not an official factory registry, OCEMS feed, or observed outfall.
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", fontSize: "11px", fontFamily: "JetBrains Mono, monospace" }}>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>DEMO CATEGORY</span>
                <strong style={{ color: "#0f172a" }}>{unit?.type || selectedNode.designation || "Unspecified"}</strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>DEMO FLOW (SIM.)</span>
                <strong style={{ color: "#0f172a" }}>{typeof unit?.flow === "number" ? `${unit.flow} L/s (sim.)` : "Unavailable"}</strong>
              </div>
              <div style={{ gridColumn: "span 2", padding: "6px 8px", background: "#fff7ed", border: "1px solid #fed7aa", borderRadius: "6px" }}>
                <span style={{ color: "#c2410c", fontSize: "9.5px", display: "block", fontFamily: "sans-serif", fontWeight: 700 }}>SYNTHETIC SOURCE INDEX</span>
                <strong style={{ color: "#9a3412" }}>
                  {sourceStrength ? `${sourceStrength.toFixed(0)} (${(normalizedSourceStrength! * 100).toFixed(0)}% Modelled Index)` : "Unavailable"}
                </strong>
              </div>
            </div>
          </>
        )}

        {/* ------------------------------------------------------------------ */}
        {/* SIMULATED CLUSTER INSPECTOR                                        */}
        {/* ------------------------------------------------------------------ */}
        {selectedNode.type === "cluster" && (
          <div style={{ padding: "8px 10px", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "6px", fontSize: "10.5px", color: "#92400e", lineHeight: 1.45 }}>
            <strong>Simulated Facility Cluster ({selectedNode.raw?.count ?? 12} Demo Markers):</strong> Grouped demonstration overlay shown only at low zoom when simulated facilities are enabled. Zoom in or switch to Observed View to hide simulated nodes.
          </div>
        )}

        {/* ------------------------------------------------------------------ */}
        {/* REAL TNPCB MONITORING STATION METADATA INSPECTOR                   */}
        {/* ------------------------------------------------------------------ */}
        {sensorSelection && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ padding: "7px 8px", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "6px", fontSize: "10.5px", color: "#92400e", lineHeight: 1.4 }}>
              <strong>{sensorSelection.measurementAvailabilityMessage || "Measurements unavailable — no observed readings supplied in the current dataset."}</strong>{" "}
              Station pin shows verified metadata location only.
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px", fontSize: "10.5px", fontFamily: "JetBrains Mono, monospace" }}>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>STATION ID</span>
                <strong style={{ color: "#0f172a" }}>{sensorSelection.station_id || selectedNode.id}</strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>PERIOD / AGENCY</span>
                <strong style={{ color: "#0f172a" }}>{sensorSelection.period || "2023–2024"} · {sensorSelection.monitoring_agency || "TNPCB"}</strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>COORDINATES</span>
                <strong style={{ color: "#0f172a" }}>
                  {(sensorSelection.latitude ?? selectedNode.latitude)?.toFixed(4)}°N, {(sensorSelection.longitude ?? selectedNode.longitude)?.toFixed(4)}°E
                </strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>CANVAS COVERAGE</span>
                <strong style={{ color: "#0f172a" }}>{sensorSelection.coverageStatus === "OUT_OF_CANVAS" ? "Out of Canvas" : "In Canvas"}</strong>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "5px", fontSize: "10px", fontFamily: "JetBrains Mono, monospace" }}>
              {[
                { label: "pH", val: sensorSelection.parameters?.ph, unit: "" },
                { label: "EC", val: sensorSelection.parameters?.ec_us_cm, unit: " µS/cm" },
                { label: "TDS", val: sensorSelection.parameters?.tds_mg_l, unit: " mg/L" },
                { label: "DO", val: sensorSelection.parameters?.do_mg_l, unit: " mg/L" },
                { label: "BOD", val: sensorSelection.parameters?.bod_mg_l, unit: " mg/L" },
                { label: "TSS", val: sensorSelection.parameters?.tss_mg_l, unit: " mg/L" },
              ].map((param) => (
                <div key={param.label} style={{ padding: "5px 6px", background: "#f8fafc", borderRadius: "5px" }}>
                  <span style={{ color: "#64748b", fontSize: "9px", display: "block", fontFamily: "sans-serif" }}>{param.label}</span>
                  <strong style={{ color: param.val !== null && param.val !== undefined ? "#0f172a" : "#64748b" }}>
                    {param.val !== null && param.val !== undefined ? `${param.val}${param.unit}` : "Unavailable"}
                  </strong>
                </div>
              ))}
            </div>
            <div style={{ fontSize: "10px", color: "#475569" }}>
              Source: {sensorSelection.source || "Tamil Nadu Environment Policy Note (2024) / CPCB NWMP"}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------------ */}
        {/* STERI ENVIRONMENTAL RISK SECTOR INSPECTOR                          */}
        {/* ------------------------------------------------------------------ */}
        {selectedNode.type === "steri_risk" && (
          <>
            <div style={{ display: "flex", alignItems: "baseline", gap: "6px" }}>
              <span style={{ fontSize: "22px", fontWeight: 800, fontFamily: "JetBrains Mono, monospace", color: getStatusColor(selectedNode.riskCategory) }}>
                {typeof selectedNode.steriScore === "number" ? selectedNode.steriScore.toFixed(3) : "Unavailable"}
              </span>
              <span style={{ fontSize: "10.5px", color: "#64748b" }}>/ 1.000 STERI Score</span>
              {selectedNode.scenarioDelta !== undefined && selectedNode.scenarioDelta !== null && selectedNode.scenarioDelta !== 0 && (
                <span style={{ fontSize: "10.5px", fontWeight: 700, color: selectedNode.scenarioDelta > 0 ? "#b91c1c" : "#0d9488", marginLeft: "auto" }}>
                  {selectedNode.scenarioDelta > 0 ? "+" : ""}{selectedNode.scenarioDelta.toFixed(3)} vs baseline
                </span>
              )}
            </div>
            {selectedNode.hasSyntheticInputs && !selectedNode.hasMeasuredSensorInputs && (
              <div style={{ fontSize: "10px", padding: "5px 8px", borderRadius: "5px", background: "#fffbeb", border: "1px solid #fde68a", color: "#92400e", lineHeight: 1.4 }}>
                Modelled from synthetic/estimated scenario inputs — not observed field measurements or validated against telemetry.
              </div>
            )}

            {/* COMPONENT CONTRIBUTIONS */}
            {selectedNode.componentScores && (
              <div style={{ display: "flex", flexDirection: "column", gap: "4px", marginTop: "4px" }}>
                <div style={{ fontSize: "10px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                  Contributing Risk Factors
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px", fontSize: "10.5px" }}>
                  {(
                    [
                      ["pollution", "Pollution"],
                      ["waterQuality", "Water Quality"],
                      ["flood", "Flood Screening"],
                      ["groundwater", "Groundwater"],
                      ["industrialPressure", "Industrial Load"],
                      ["complaintIntensity", "Complaints"],
                    ] as const
                  ).map(([key, label]) => {
                    const val = selectedNode.componentScores?.[key];
                    const provTag = selectedNode.componentProvenance?.[key]?.sourceType;
                    return (
                      <div key={key} style={{ padding: "3px 6px", background: "#f8fafc", borderRadius: "4px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "4px" }}>
                        <span style={{ color: "#64748b" }}>
                          {label}{provTag ? ` (${provTag})` : ""}:
                        </span>
                        <strong style={{ fontFamily: "JetBrains Mono, monospace" }}>
                          {typeof val === "number" ? `${(val * 100).toFixed(0)}%` : "Unavailable"}
                        </strong>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {(selectedNode.buildingCount !== undefined || selectedNode.raw?.buildingExposure) && (
              <div style={{ padding: "6px 8px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "6px", fontSize: "10px", color: "#334155", lineHeight: 1.4 }}>
                <strong style={{ display: "block", color: "#0f172a" }}>OSM Building Reference (Sector Radius)</strong>
                {typeof (selectedNode.raw?.buildingExposure?.buildingCount ?? selectedNode.buildingCount) === "number"
                  ? `${selectedNode.raw?.buildingExposure?.buildingCount ?? selectedNode.buildingCount} deduplicated OSM footprints in sector radius`
                  : "Unavailable (building GeoJSON pipeline summary not supplied)"}
                {typeof selectedNode.raw?.buildingExposure?.deduplicatedDatasetCount === "number"
                  ? ` (of ${selectedNode.raw.buildingExposure.deduplicatedDatasetCount} deduplicated / ${selectedNode.raw.buildingExposure.rawSourceFeatureCount} raw extract features).`
                  : "."}{" "}
                <span style={{ color: "#64748b" }}>
                  Partial mapped open-data geometry only — not municipal engineering survey records or occupancy.
                </span>
              </div>
            )}
          </>
        )}

        {/* ------------------------------------------------------------------ */}
        {/* TERRAIN ELEVATION & DSM PROVENANCE INSPECTOR                       */}
        {/* ------------------------------------------------------------------ */}
        {selectedNode.type === "terrain" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px", fontSize: "11px", fontFamily: "JetBrains Mono, monospace" }}>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>ELEVATION (m ASL)</span>
                <strong style={{ color: "#0f172a" }}>
                  {selectedNode.elevationMeters !== undefined ? `${selectedNode.elevationMeters} m` : "Unavailable (NoData)"}
                </strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>COORDINATES</span>
                <strong style={{ color: "#0f172a", fontSize: "10px" }}>
                  {selectedNode.latitude?.toFixed(4)}°N, {selectedNode.longitude?.toFixed(4)}°E
                </strong>
              </div>
            </div>
            <div style={{ padding: "6px 8px", background: selectedNode.status === "REAL_DSM" ? "#f0fdfa" : "#f8fafc", border: selectedNode.status === "REAL_DSM" ? "1px solid #ccfbf1" : "1px solid #e2e8f0", borderRadius: "6px", fontSize: "10px", color: "#475569", lineHeight: 1.4 }}>
              {selectedNode.status === "REAL_DSM"
                ? "Copernicus GLO-30 Digital Surface Model (~92.5 m, EGM2008 m ASL). Reflects surface features (buildings & canopy), not bare-earth DTM."
                : selectedNode.status === "UNAVAILABLE"
                ? "No valid Copernicus DEM sample exists at this location (NoData / outside grid bounds)."
                : "Synthetic procedural fallback surface — not real Copernicus DEM elevation."}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------------ */}
        {/* ROAD NETWORK & BRIDGE/TUNNEL PROVENANCE INSPECTOR                  */}
        {/* ------------------------------------------------------------------ */}
        {selectedNode.type === "road" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px", fontSize: "11px", fontFamily: "JetBrains Mono, monospace" }}>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>SOURCE / CLASS</span>
                <strong style={{ color: "#0f172a" }}>
                  {selectedNode.raw?.source || "OpenStreetMap"} · {selectedNode.raw?.roadClass || selectedNode.raw?.highway || "road"}
                </strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>DISPLAY WIDTH (VIS.)</span>
                <strong style={{ color: "#0f172a" }}>
                  {typeof selectedNode.raw?.displayWidthMeters === "number"
                    ? `${selectedNode.raw.displayWidthMeters.toFixed(1)} m`
                    : "Class default"}
                </strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>STRUCTURE / LAYER</span>
                <strong style={{ color: "#0f172a" }}>
                  {selectedNode.raw?.isBridge
                    ? `Bridge (layer ${selectedNode.raw.layer ?? 1})`
                    : selectedNode.raw?.isTunnel
                      ? `Tunnel (layer ${selectedNode.raw.layer ?? -1})`
                      : selectedNode.raw?.isSubgradeLayer
                        ? `Sub-grade (layer ${selectedNode.raw.layer})`
                        : "Surface"}
                </strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>LANES / SURFACE</span>
                <strong style={{ color: "#0f172a" }}>
                  {selectedNode.raw?.lanes ? `${selectedNode.raw.lanes}L` : "—"} · {selectedNode.raw?.surface || "untagged"}
                </strong>
              </div>
            </div>
            {(selectedNode.raw?.widthAssumptionNote || selectedNode.raw?.verticalPlacementNote) && (
              <div style={{ padding: "6px 8px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "6px", fontSize: "10px", color: "#475569", lineHeight: 1.4 }}>
                {selectedNode.raw?.widthAssumptionNote} {selectedNode.raw?.verticalPlacementNote}
              </div>
            )}
          </div>
        )}

        {/* ------------------------------------------------------------------ */}
        {/* BUILDING FOOTPRINT & HEIGHT PROVENANCE INSPECTOR                   */}
        {/* ------------------------------------------------------------------ */}
        {selectedNode.type === "building" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px", fontSize: "11px", fontFamily: "JetBrains Mono, monospace" }}>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>SOURCE / OSM FEATURE</span>
                <strong style={{ color: "#0f172a" }}>
                  Mapped open data · {selectedNode.raw?.source || "OpenStreetMap"} · {selectedNode.raw?.featureId || selectedNode.id}
                </strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>TYPOLOGY</span>
                <strong style={{ color: "#0f172a" }}>
                  {selectedNode.raw?.typology || "RESIDENTIAL"}
                  {selectedNode.raw?.building ? ` (${selectedNode.raw.building})` : ""}
                </strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>
                  {selectedNode.raw?.heightProvenance === "osm_height"
                    ? "OSM-SUPPLIED HEIGHT"
                    : selectedNode.raw?.heightProvenance === "osm_levels_estimate"
                      ? "OSM LEVELS EST. HEIGHT"
                      : "ESTIMATED HEIGHT (VIS.)"}
                </span>
                <strong style={{ color: "#0f172a" }}>
                  {typeof selectedNode.raw?.heightMeters === "number"
                    ? `${selectedNode.raw.heightMeters.toFixed(1)} m${selectedNode.raw?.levels ? ` (${selectedNode.raw.levels}L)` : ""}`
                    : "5.0 m (generic fallback est.)"}
                </strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>HEIGHT PROVENANCE</span>
                <strong style={{ color: "#0f172a", fontSize: "10px" }}>
                  {selectedNode.raw?.heightProvenanceLabel || selectedNode.raw?.heightProvenance || "Typology / Fallback Visualization Estimate"}
                </strong>
              </div>
            </div>
            <div style={{ padding: "6px 8px", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "6px", fontSize: "10px", color: "#475569", lineHeight: 1.4 }}>
              {selectedNode.raw?.heightAssumptionNote ||
                "Estimated visualization height from mapped OSM open-data geometry — not measured or surveyed municipal building height."}{" "}
              {"Partial community open-data extract; does not represent complete Tiruppur building coverage or surveyed engineering records."}{" "}
              {selectedNode.raw?.demAlignmentNote ||
                "Grounded against Copernicus GLO-30 DSM (surface elevation, not bare-earth DTM)."}
              {typeof selectedNode.raw?.groundElevationMeters === "number"
                ? ` DSM anchor: ${selectedNode.raw.groundElevationMeters.toFixed(1)} m ASL.`
                : ""}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------------ */}
        {/* HYDROLOGY WATERWAY & CENTERLINE PROVENANCE INSPECTOR               */}
        {/* ------------------------------------------------------------------ */}
        {selectedNode.type === "hydrology" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px", fontSize: "11px", fontFamily: "JetBrains Mono, monospace" }}>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>SOURCE / FEATURE ID</span>
                <strong style={{ color: "#0f172a" }}>
                  {selectedNode.raw?.source || "OpenStreetMap"} · {selectedNode.raw?.featureId || selectedNode.id}
                </strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>WATER SURFACE (VIS.)</span>
                <strong style={{ color: "#0f172a" }}>
                  Modelled ({typeof selectedNode.raw?.displayWidthMeters === "number" ? `${selectedNode.raw.displayWidthMeters} m` : "28 m"} vis.)
                </strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>GEOMETRY</span>
                <strong style={{ color: "#0f172a" }}>Clipped Centerline</strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>DEPTH / LEVEL / FLOW</span>
                <strong style={{ color: "#0f172a" }}>Unavailable</strong>
              </div>
            </div>
            <div style={{ padding: "6px 8px", background: "#f0f9ff", border: "1px solid #bae6fd", borderRadius: "6px", fontSize: "10px", color: "#334155", lineHeight: 1.4 }}>
              {selectedNode.raw?.widthAssumptionNote || "Display width is a visualization assumption; OSM provides no measured channel width."}{" "}
              {selectedNode.raw?.demAlignmentNote || "Aligned visually to Copernicus GLO-30 DSM (not river-bed elevation)."}{" "}
              {selectedNode.raw?.unavailableFieldsNote || "Water level, depth, and flow direction are unavailable unless supported by field observations."}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------------ */}
        {/* MODELLED FIRKA GROUNDWATER INSPECTOR                               */}
        {/* ------------------------------------------------------------------ */}
        {selectedNode.type === "groundwater" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px", fontSize: "11px", fontFamily: "JetBrains Mono, monospace" }}>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>STAGE / DRAFT</span>
                <strong style={{ color: "#0f172a" }}>{selectedNode.raw?.draftRatio ?? "Unavailable"}</strong>
              </div>
              <div style={{ padding: "6px 8px", background: "#f8fafc", borderRadius: "6px" }}>
                <span style={{ color: "#64748b", fontSize: "9.5px", display: "block", fontFamily: "sans-serif" }}>ASSESSMENT TIER</span>
                <strong style={{ color: "#0f172a" }}>{selectedNode.status || "MODELLED"}</strong>
              </div>
            </div>
            <div style={{ padding: "6px 8px", background: "#f0f9ff", border: "1px solid #bae6fd", borderRadius: "6px", fontSize: "10px", color: "#334155", lineHeight: 1.4 }}>
              {selectedNode.raw?.boundaryProvenanceNote ||
                "Modelled FIRKA groundwater assessment zone returned by /api/groundwater/zones (CGWB baseline index; authoritative FIRKA boundary polygons and live piezometer telemetry are unavailable)."}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------------ */}
        {/* GOVERNANCE ACTION BUTTONS (Item #14)                              */}
        {/* ------------------------------------------------------------------ */}
        {(isTraceableEntityType(selectedNode.type) ||
          (selectedNode.latitude !== undefined && selectedNode.longitude !== undefined)) && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px", marginTop: "6px" }}>
            <div style={{ fontSize: "10px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.5px" }}>
              DECISION ACTIONS
            </div>
            <div style={{ display: "flex", gap: "6px" }}>
              {isTraceableEntityType(selectedNode.type) && (
                <button
                  type="button"
                  className="dt-btn active"
                  style={{ flex: 1, padding: "6px 10px", fontSize: "10.5px", fontWeight: 700, background: "#0d9488", color: "#ffffff", borderColor: "#0d9488", textAlign: "center", borderRadius: "6px" }}
                  onClick={() => onTraceToRiver?.(selectedNode)}
                >
                  🌊 Trace Pollution
                </button>
              )}
              {selectedNode.latitude !== undefined && selectedNode.longitude !== undefined && (
                <button
                  type="button"
                  className="dt-btn"
                  style={{ flex: 1, padding: "6px 10px", fontSize: "10.5px", fontWeight: 700, textAlign: "center", borderRadius: "6px" }}
                  onClick={() => onFocusIn3D?.(selectedNode)}
                >
                  📍 Focus in 3D
                </button>
              )}
            </div>
          </div>
        )}

        <div style={{ borderBottom: "1px solid #f1f5f9", marginTop: "4px" }} />

        {/* ------------------------------------------------------------------ */}
        {/* COLLAPSIBLE TECHNICAL DETAILS SECTION                              */}
        {/* ------------------------------------------------------------------ */}
        <div style={{ marginTop: "2px" }}>
          <button
            type="button"
            className="dt-btn"
            style={{ width: "100%", justifyContent: "space-between", fontSize: "10.5px", fontWeight: 700, padding: "5px 8px", borderRadius: "6px" }}
            onClick={() => setIsDetailsOpen(!isDetailsOpen)}
          >
            <span>📜 Technical Details & Provenance</span>
            <span>{isDetailsOpen ? "▲" : "▼"}</span>
          </button>

          {isDetailsOpen && (
            <div style={{ marginTop: "8px", display: "flex", flexDirection: "column", gap: "8px" }}>
              {sensorSelection && sensorSelection.measurementsAvailable === true && (
                <AttributionList stationId={sensorSelection.station_id || sensorSelection.sensor_id} />
              )}
              {industrialSelection && !isSimulatedFacilityId && (
                <button
                  type="button"
                  className="dt-btn"
                  style={{ width: "100%", textAlign: "center", background: "#f0fdfa", color: "#0d9488", borderColor: "#99f6e4", fontSize: "10.5px", borderRadius: "6px" }}
                  onClick={onOpenProvenance}
                >
                  🔒 View Ledger SHA-256 Hash
                </button>
              )}
              {industrialSelection && isSimulatedFacilityId && (
                <div style={{ padding: "6px 8px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "6px", fontSize: "10px", color: "#475569", lineHeight: 1.4 }}>
                  Simulated demo ID ({unit?.unit_id}) is isolated from real/persistent factory ledger records.
                </div>
              )}
              <DataProvenanceCard
                objectId={selectedNode.id}
                objectType={selectedNode.type}
                canonicalProvenance={resolvedCanonical}
              />
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

