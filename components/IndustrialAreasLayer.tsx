"use client";

import { useEffect, useState } from "react";
import { GeoJSON } from "react-leaflet";
import type { FeatureCollection } from "geojson";
import {
  buildIndustrialAreaPopupContent,
  getIndustrialAreaDisplayMetadata,
} from "@/lib/digital-twin/industrial-area-display";

export default function IndustrialAreasLayer() {
  const [geoData, setGeoData] = useState<FeatureCollection | null>(null);

  useEffect(() => {
    fetch("/geo/tiruppur-industrial-areas.geojson")
      .then((res) => res.json())
      .then((data: FeatureCollection) => setGeoData(data))
      .catch((err) =>
        console.error("Could not load Industrial Areas GeoJSON:", err)
      );
  }, []);

  if (!geoData) return null;

  const defaultStyle = {
    fillColor: "#d97706", // Amber industrial tint
    fillOpacity: 0.22,
    color: "#b45309", // Border stroke color
    weight: 1.5,
    dashArray: "3",
  };

  const onEachFeature = (feature: any, layer: any) => {
    const metadata = getIndustrialAreaDisplayMetadata(feature, geoData);

    layer.on({
      mouseover: (e: any) => {
        const l = e.target;
        l.setStyle({
          fillOpacity: 0.4,
          weight: 2.5,
          color: "#92400e",
        });
      },
      mouseout: (e: any) => {
        const l = e.target;
        l.setStyle(defaultStyle);
      },
    });

    layer.bindTooltip(`${metadata.name} · ${metadata.location}`, {
      sticky: true,
      className: "industrial-area-tooltip",
    });

    layer.bindPopup(buildIndustrialAreaPopupContent(metadata));
  };

  return <GeoJSON data={geoData} style={defaultStyle} onEachFeature={onEachFeature} />;
}
