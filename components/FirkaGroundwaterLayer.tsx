"use client";

import { useEffect, useState } from "react";
import { GeoJSON } from "react-leaflet";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import type { Layer } from "leaflet";
import { getFallbackGroundwaterAssessment } from "@/lib/groundwater/firka-registry";
import type { GroundwaterAssessment } from "@/lib/types";

interface FirkaGroundwaterLayerProps {
  multiplier?: number;
}

function getRiskColor(category?: string): { fill: string; stroke: string } {
  switch (category) {
    case "Safe":
      return { fill: "#16a34a", stroke: "#15803d" };
    case "Semi Critical":
      return { fill: "#ca8a04", stroke: "#a16207" };
    case "Critical":
      return { fill: "#ea580c", stroke: "#c2410c" };
    case "Over Exploited":
      return { fill: "#dc2626", stroke: "#b91c1c" };
    default:
      return { fill: "#9ca3af", stroke: "#6b7280" };
  }
}

function appendLabelValueRow(parent: HTMLElement, label: string, value: string, valueColor?: string) {
  const row = document.createElement("div");
  const strong = document.createElement("strong");
  strong.textContent = `${label}: `;
  row.appendChild(strong);
  const valSpan = document.createElement("span");
  valSpan.textContent = value;
  if (valueColor) {
    valSpan.style.fontWeight = "600";
    valSpan.style.color = valueColor;
  }
  row.appendChild(valSpan);
  parent.appendChild(row);
}

function buildSafeFirkaPopupElement(
  firkaName: string,
  category: string,
  colors: { fill: string; stroke: string },
  multiplier: number,
  assessment?: GroundwaterAssessment,
): HTMLElement {
  const baseline = assessment?.cgwb_baseline;
  const simulation = assessment?.simulation;
  const isScenario = multiplier !== 1.0;

  const root = document.createElement("div");
  root.style.fontFamily = "'IBM Plex Sans', sans-serif";
  root.style.padding = "4px";
  root.style.minWidth = "220px";

  const header = document.createElement("div");
  header.style.display = "flex";
  header.style.justifyContent = "space-between";
  header.style.alignItems = "baseline";
  header.style.marginBottom = "4px";

  const title = document.createElement("h4");
  title.style.margin = "0";
  title.style.fontFamily = "'Fraunces', serif";
  title.style.fontSize = "16px";
  title.style.color = "#1e293b";
  title.textContent = firkaName;
  header.appendChild(title);

  const badge = document.createElement("span");
  badge.style.fontSize = "10px";
  badge.style.textTransform = "uppercase";
  badge.style.fontWeight = "bold";
  badge.style.padding = "2px 6px";
  badge.style.borderRadius = "4px";
  badge.style.background = `${colors.fill}22`;
  badge.style.color = colors.stroke;
  badge.textContent = category;
  header.appendChild(badge);
  root.appendChild(header);

  const yearEl = document.createElement("p");
  yearEl.style.margin = "0 0 8px";
  yearEl.style.fontSize = "11px";
  yearEl.style.color = "#64748b";
  yearEl.textContent = "Published Baseline Year: 2024 (Not live telemetry)";
  root.appendChild(yearEl);

  const baselineBox = document.createElement("div");
  baselineBox.style.background = "#f8fafc";
  baselineBox.style.padding = "6px 8px";
  baselineBox.style.borderRadius = "4px";
  baselineBox.style.border = "1px solid #e2e8f0";
  baselineBox.style.marginBottom = "6px";
  baselineBox.style.fontSize = "12px";
  baselineBox.style.lineHeight = "1.5";

  const baselineHeading = document.createElement("div");
  baselineHeading.style.fontSize = "10px";
  baselineHeading.style.fontWeight = "bold";
  baselineHeading.style.color = "#475569";
  baselineHeading.style.textTransform = "uppercase";
  baselineHeading.style.letterSpacing = "0.5px";
  baselineHeading.style.marginBottom = "2px";
  baselineHeading.textContent = "CGWB 2024 Reference Baseline";
  baselineBox.appendChild(baselineHeading);

  appendLabelValueRow(baselineBox, "Stage", baseline ? `${baseline.stage_percent.toFixed(2)}%` : "—");
  appendLabelValueRow(baselineBox, "Category", baseline?.category || "—");
  appendLabelValueRow(
    baselineBox,
    "Extractable Resource",
    baseline ? `${baseline.annual_extractable_resource_ham.toFixed(2)} HaM` : "—",
  );
  appendLabelValueRow(
    baselineBox,
    "Total Extraction",
    baseline ? `${baseline.total_extraction_ham.toFixed(2)} HaM` : "—",
  );
  root.appendChild(baselineBox);

  if (isScenario && simulation) {
    const scenarioBox = document.createElement("div");
    scenarioBox.style.background = "#fffbeb";
    scenarioBox.style.padding = "6px 8px";
    scenarioBox.style.borderRadius = "4px";
    scenarioBox.style.border = "1px solid #fef3c7";
    scenarioBox.style.marginBottom = "6px";
    scenarioBox.style.fontSize = "12px";
    scenarioBox.style.lineHeight = "1.5";

    const scenarioHeading = document.createElement("div");
    scenarioHeading.style.fontSize = "10px";
    scenarioHeading.style.fontWeight = "bold";
    scenarioHeading.style.color = "#b45309";
    scenarioHeading.style.textTransform = "uppercase";
    scenarioHeading.style.letterSpacing = "0.5px";
    scenarioHeading.style.marginBottom = "2px";
    scenarioHeading.textContent = `Scenario Model (${multiplier}x Extraction)`;
    scenarioBox.appendChild(scenarioHeading);

    appendLabelValueRow(
      scenarioBox,
      "Modelled Stage",
      `${simulation.estimated_stage_percent.toFixed(2)}%`,
    );
    appendLabelValueRow(scenarioBox, "Modelled Category", simulation.risk, colors.stroke);
    root.appendChild(scenarioBox);
  }

  const footer = document.createElement("div");
  footer.style.fontSize = "10.5px";
  footer.style.color = "#64748b";
  footer.style.marginTop = "6px";
  footer.style.borderTop = "1px solid #e2e8f0";
  footer.style.paddingTop = "4px";
  footer.textContent =
    "Source: Published CGWB 2024 baseline & local GEC-2015 scenario model (non-operational public summary).";
  root.appendChild(footer);

  return root;
}

export default function FirkaGroundwaterLayer({
  multiplier = 1.0,
}: FirkaGroundwaterLayerProps) {
  const [geoData, setGeoData] = useState<FeatureCollection | null>(null);
  const [assessments, setAssessments] = useState<Record<string, GroundwaterAssessment>>({});

  useEffect(() => {
    fetch("/geo/tiruppur-firka-boundaries.geojson")
      .then((res) => res.json())
      .then((data: FeatureCollection) => setGeoData(data))
      .catch(() => {});
  }, []);

  // Public /map computes sanitized local CGWB 2024 baselines without exposing
  // restricted operational groundwater API routes or issuing 33 unauthenticated requests.
  useEffect(() => {
    if (!geoData) return;
    const next: Record<string, GroundwaterAssessment> = {};
    for (const feature of geoData.features) {
      const zoneId =
        typeof feature.properties?.zone_id === "string"
          ? feature.properties.zone_id
          : null;
      if (!zoneId) continue;
      next[zoneId] = getFallbackGroundwaterAssessment(zoneId, multiplier);
    }
    setAssessments(next);
  }, [geoData, multiplier]);

  if (!geoData) return null;

  const getStyle = (feature?: Feature<Geometry>) => {
    const zoneId =
      typeof feature?.properties?.zone_id === "string"
        ? feature.properties.zone_id
        : "";
    const ass = assessments[zoneId];
    const category = ass
      ? multiplier !== 1.0
        ? ass.simulation?.risk || ass.cgwb_baseline.category
        : ass.cgwb_baseline.category
      : undefined;

    const colors = getRiskColor(category);

    return {
      fillColor: colors.fill,
      fillOpacity: 0.35,
      color: colors.stroke,
      weight: 1.5,
      dashArray: "2, 4",
    };
  };

  const onEachFeature = (feature: Feature<Geometry>, layer: Layer) => {
    const zoneId =
      typeof feature.properties?.zone_id === "string"
        ? feature.properties.zone_id
        : "";
    const firkaName =
      typeof feature.properties?.name === "string"
        ? feature.properties.name
        : "Tiruppur FIRKA";
    const ass = assessments[zoneId];

    const baseline = ass?.cgwb_baseline;
    const simulation = ass?.simulation;

    const category =
      multiplier !== 1.0 && simulation
        ? simulation.risk
        : baseline?.category || "Loading...";

    const colors = getRiskColor(category);

    layer.on({
      mouseover: (e) => {
        const target = e.target as { setStyle?: (style: ReturnType<typeof getStyle>) => void };
        target.setStyle?.({
          ...getStyle(feature),
          fillOpacity: 0.6,
          weight: 2.5,
        });
      },
      mouseout: (e) => {
        const target = e.target as { setStyle?: (style: ReturnType<typeof getStyle>) => void };
        target.setStyle?.(getStyle(feature));
      },
    });

    const tooltipEl = document.createElement("span");
    tooltipEl.textContent = `FIRKA: ${firkaName} · ${category} (${baseline?.stage_percent ? `${baseline.stage_percent.toFixed(1)}%` : "CGWB 2024"}) · Published Baseline`;
    layer.bindTooltip(tooltipEl, { sticky: true });

    const popupEl = buildSafeFirkaPopupElement(
      firkaName,
      category,
      colors,
      multiplier,
      ass,
    );
    layer.bindPopup(popupEl);
  };

  return (
    <GeoJSON
      key={`firka_layer_${multiplier}_${Object.keys(assessments).length}`}
      data={geoData}
      style={getStyle}
      onEachFeature={onEachFeature}
    />
  );
}
