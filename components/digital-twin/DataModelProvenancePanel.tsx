"use client";

import React from "react";
import type { SteriCityOverview } from "@/lib/steri/types";
import type { TerrainSourceSummary } from "@/lib/digital-twin/dem-grid";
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
}

export default function DataModelProvenancePanel({ steriOverview, terrainProvenance }: DataModelProvenancePanelProps) {
  const complaintProvenance = steriOverview?.units[0]?.componentProvenance.complaintIntensity;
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
    { component: "Noyyal River", type: "HISTORICAL", source: "Existing OpenStreetMap Noyyal River GeoJSON (clipped to canvas).", limitation: "Centerline geometry only; channel depth, flow rate, and water quality unavailable." },
    { component: "Roads", type: "HISTORICAL", source: "Existing TNGIS regional & OSM urban road GeoJSONs.", limitation: "GIS geometry only; display widths are visual estimates." },
    { component: "Buildings", type: "HISTORICAL", source: "Existing OpenStreetMap building footprints (629 deduplicated, 560 in-canvas).", limitation: "Heights use 4-tier OSM/typology estimates; not surveyed elevations." },
    { component: "TNPCB Stations", type: "HISTORICAL", source: "TNPCB / DEE Tiruppur North NWMP station metadata JSON (2 in-canvas, Orathapalayam outside canvas).", limitation: "Metadata locations only; all physical readings (pH/EC/TDS/DO/BOD/TSS) are null/unavailable." },
    { component: "Industrial Demo Units", type: "SIMULATED", source: "12 synthetic demonstration placeholders (sim_unit_001..012; disabled in baseline view).", limitation: "Not a facility registry, cadastral boundary, or ledger-linked unit." },
    { component: "Simulated Outfalls", type: "SIMULATED", source: "Synthetic outfall offsets & Euclidean river snaps.", limitation: "Not mapped discharge pipes or measured effluent flow." },
    { component: "Industrial Area Polygons", type: "SIMULATED", source: "tiruppur-industrial-areas.geojson (7 synthetic bounding boxes).", limitation: "Not surveyed zones or authentic OSM industrial landuse polygons; unrendered." },
    { component: "Pollution Transport", type: "MODELLED", source: "Existing simulated source-to-river transport visualization.", limitation: "Not calibrated dispersion or measured concentration." },
    { component: "STERI", type: "MODELLED", source: "Dynamic /api/steri calculation using existing component engines and scenario inputs.", limitation: "Decision support only; not a validated forecast." },
    { component: "Flood Model", type: "MODELLED", source: "Existing terrain-based flood engine.", limitation: "Simplified terrain estimate, not a 2D hydraulic model." },
    { component: "Groundwater", type: "HISTORICAL", source: "Existing groundwater category mapping used by STERI.", limitation: "No new groundwater observations are fetched." },
    { component: "Citizen Reports", type: complaintProvenance?.sourceType === "DERIVED" ? "HISTORICAL" : "SIMULATED", source: complaintProvenance?.sourceDescription || "Existing seeded geocoded complaint hotspot fallback.", limitation: complaintProvenance?.fallback || "Seeded/demo reports are not public complaints." },
  ];

  return (
    <details className="dt-card-surface" style={{ marginTop: "10px" }}>
      <summary style={{ cursor: "pointer", fontSize: "11px", fontWeight: 800, color: "var(--teal)", letterSpacing: "0.04em" }}>
        DATA & MODEL PROVENANCE
      </summary>
      <p style={{ margin: "8px 0", fontSize: "10px", color: "var(--ink-soft)", lineHeight: 1.45 }}>
        Status applies to the current Digital Twin implementation; it does not imply real-time measurement or validated prediction.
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
