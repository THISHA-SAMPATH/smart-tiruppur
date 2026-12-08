"use client";

import React from "react";
import type { SteriCityOverview } from "@/lib/steri/types";
import type { TerrainSourceSummary } from "@/lib/digital-twin/dem-grid";
import type { BuildingDatasetCountSummary } from "@/lib/digital-twin/urban";
import SourceBadge, { SourceType } from "@/components/provenance/SourceBadge";

type ProvenanceType = SourceType;

interface ProvenanceRow {
  component: string;
  type: ProvenanceType;
  source: string;
  limitation: string;
}

interface DataModelProvenancePanelProps {
  steriOverview: SteriCityOverview | null;
  terrainProvenance?: TerrainSourceSummary | null;
  buildingSummary?: BuildingDatasetCountSummary | null;
  groundwaterUnavailable?: boolean;
}

export default function DataModelProvenancePanel({
  steriOverview,
  terrainProvenance,
  buildingSummary,
  groundwaterUnavailable = false,
}: DataModelProvenancePanelProps) {
  const complaintProvenance = steriOverview?.units[0]?.componentProvenance.complaintIntensity;
  const activeBuildingSummary = buildingSummary ?? steriOverview?.buildingSummary ?? null;
  const totalEstimatedHeights = activeBuildingSummary
    ? (activeBuildingSummary.heightProvenanceCounts.typology_estimate ?? 0) +
      (activeBuildingSummary.heightProvenanceCounts.generic_fallback ?? 0) +
      (activeBuildingSummary.heightProvenanceCounts.osm_levels_estimate ?? 0)
    : 0;
  const isRealDem = terrainProvenance?.sourceType === "REAL";
  const rows: ProvenanceRow[] = [
    {
      component: "Terrain",
      type: isRealDem ? "MEASURED" : "MODELLED",
      source: isRealDem
        ? `${terrainProvenance.datasetName} (${terrainProvenance.surfaceModelLabel}, ${terrainProvenance.verticalDatumLabel}).`
        : "Synthetic procedural elevation fallback model.",
      limitation: isRealDem
        ? terrainProvenance.limitation
        : "Procedural fallback is synthetic modelled elevation, not real DEM data.",
    },
    {
      component: "Contours",
      type: "HISTORICAL",
      source: "Currently disabled (no genuine DEM-extracted isolines generated).",
      limitation: "Synthetic circular target rings were removed; genuine terrain contour extraction pending.",
    },
    {
      component: "Noyyal River",
      type: "HISTORICAL",
      source: "OpenStreetMap Noyyal River GeoJSON (clipped to 140×140 canvas).",
      limitation: "Centerline geometry only; channel depth, flow rate, and water quality are unavailable.",
    },
    {
      component: "Roads",
      type: "HISTORICAL",
      source: "TNGIS regional highway & OSM urban road GeoJSONs.",
      limitation: "GIS geometry only; carriageway display widths are visual estimates.",
    },
    {
      component: "Buildings",
      type: "HISTORICAL",
      source: activeBuildingSummary
        ? `OpenStreetMap mapped open-data polygons (partial coverage): ${activeBuildingSummary.rawSourceFeatureCount} raw extract features → ${activeBuildingSummary.validPolygonFeatureCount} polygon features → ${activeBuildingSummary.deduplicatedFootprintCount} deduplicated footprints → ${activeBuildingSummary.inCanvasFootprintCount} in-canvas / ${activeBuildingSummary.rendered3dBuildingCount ?? "unrendered"} 3D rendered.`
        : "OpenStreetMap mapped open-data footprint polygons (pipeline stage counts unavailable until extracts load).",
      limitation: activeBuildingSummary
        ? `Height sources across ${activeBuildingSummary.deduplicatedFootprintCount} deduplicated footprints: ${activeBuildingSummary.heightProvenanceCounts.osm_height} OSM height tags, ${activeBuildingSummary.heightProvenanceCounts.osm_levels_estimate} OSM levels estimates, ${activeBuildingSummary.heightProvenanceCounts.typology_estimate} typology estimates, ${activeBuildingSummary.heightProvenanceCounts.generic_fallback} generic fallback (${totalEstimatedHeights}/${activeBuildingSummary.deduplicatedFootprintCount} estimated — never measured); partial coverage only, not municipal survey records.`
        : "Partial OSM coverage of Tiruppur; estimated visualization heights are not surveyed municipal building elevations.",
    },
    {
      component: "TNPCB Stations",
      type: "HISTORICAL",
      source: "TNPCB / DEE Tiruppur North NWMP station metadata JSON (2 in-canvas, Orathapalayam outside canvas).",
      limitation: "Metadata locations only; all observed readings (pH/EC/TDS/DO/BOD/TSS) are unavailable (null).",
    },
    {
      component: "Industrial Demo Units",
      type: "SIMULATED",
      source: "12 synthetic demonstration placeholders (sim_unit_001..012; hidden in baseline view).",
      limitation: "Not a facility registry, cadastral boundary, or ledger-linked unit.",
    },
    {
      component: "Simulated Outfalls",
      type: "SIMULATED",
      source: "Synthetic outfall offsets & nearest-river connections.",
      limitation: "Not mapped discharge pipes or measured effluent flow.",
    },
    {
      component: "Pollution Transport",
      type: "SIMULATED",
      source: "Synthetic particle drift visualization along mapped OSM river centerline.",
      limitation: "Animation only — not calibrated hydrodynamic dispersion or concentration.",
    },
    {
      component: "STERI",
      type: steriOverview?.outputProvenance === "MODELLED" ? "MODELLED" : "HISTORICAL",
      source:
        steriOverview?.outputProvenance === "UNAVAILABLE"
          ? "STERI calculation failed closed — verified water-quality/outfall measurements unavailable in baseline mode."
          : steriOverview?.hasSyntheticInputs
            ? "Dynamic /api/steri scenario model driven by explicit synthetic demo inputs and estimated sector baselines."
            : "Dynamic /api/steri multi-criteria calculation and scenario deltas.",
      limitation:
        steriOverview?.outputProvenance === "UNAVAILABLE"
          ? "Switch to Scenario Mode to run exploratory simulations with explicit synthetic inputs."
          : "Modelled decision-support index only; not validated against physical environmental measurements.",
    },
    {
      component: "Flood Extent Surface",
      type: "MODELLED",
      source: "3D flat flood plane disabled; /api/steri retains sector flood component score only.",
      limitation: "Unavailable in 3D until a scientifically calibrated terrain-relative depth model exists.",
    },
    {
      component: "Groundwater",
      type: "MODELLED",
      source: groundwaterUnavailable
        ? "Upstream /api/groundwater/zones service currently unavailable (HTTP 503)."
        : "Authenticated /api/groundwater/zones CGWB FIRKA baseline & modelled stress index.",
      limitation: groundwaterUnavailable
        ? "No live or fallback 3D FIRKA zone circles are rendered while service is offline."
        : "Zone-level CGWB assessment model without live piezometer telemetry.",
    },
    {
      component: "Citizen Reports",
      type:
        complaintProvenance?.sourceType === "DERIVED"
          ? "HISTORICAL"
          : complaintProvenance?.sourceType === "SIMULATED"
            ? "SIMULATED"
            : "HISTORICAL",
      source:
        complaintProvenance?.sourceDescription ||
        "Unavailable — no persisted citizen complaints supplied; synthetic demo fallback disabled unless explicitly enabled.",
      limitation:
        complaintProvenance?.sourceType === "UNAVAILABLE"
          ? "Persisted complaint density unavailable offline without explicit demonstration opt-in."
          : complaintProvenance?.fallback || "Seeded/demo reports are not verified public complaints.",
    },
  ];

  return (
    <details className="dt-card-surface" style={{ marginTop: "10px" }}>
      <summary style={{ cursor: "pointer", fontSize: "11px", fontWeight: 800, color: "var(--teal)", letterSpacing: "0.04em" }}>
        DATA & MODEL PROVENANCE
      </summary>
      <p style={{ margin: "8px 0", fontSize: "10px", color: "var(--ink-soft)", lineHeight: 1.45 }}>
        Status distinguishes measured, mapped, modelled, simulated, and unavailable inputs.
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        {rows.map((row) => (
          <div key={row.component} style={{ padding: "7px", borderRadius: "5px", background: "var(--paper)", border: "1px solid var(--hairline)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: "6px", alignItems: "baseline" }}>
              <strong style={{ fontSize: "10.5px", color: "var(--ink)" }}>{row.component}</strong>
              <SourceBadge type={row.type} />
            </div>
            <div style={{ marginTop: "2px", fontSize: "9.5px", color: "var(--ink-soft)", lineHeight: 1.35 }}>Source: {row.source}</div>
            <div style={{ marginTop: "2px", fontSize: "9.5px", color: "var(--risk-3)", lineHeight: 1.35 }}>Limit: {row.limitation}</div>
          </div>
        ))}
      </div>
    </details>
  );
}
