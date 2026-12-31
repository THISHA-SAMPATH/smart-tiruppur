"use client";

import { useEffect, useMemo, useState } from "react";
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, Tooltip } from "react-leaflet";
import L from "leaflet";
import type { FeatureCollection, LineString } from "geojson";

type LatLon = [number, number];

/** Points on the mapped river, in downstream order. No factory is known to be at these places. */
export const DEMO_FACTORIES: ReadonlyArray<{ name: string; position: LatLon }> = [
  { name: "Demo factory A", position: [11.108257, 77.2901963] },
  { name: "Demo factory B", position: [11.0993997, 77.3347774] },
  { name: "Demo factory C", position: [11.1178322, 77.3860522] },
];
const UPSTREAM: LatLon = [11.106917, 77.2599338];
const DOWNSTREAM: LatLon = [11.1085987, 77.5397108];

function factoryIcon(name: string, releasing: boolean) {
  return L.divIcon({
    className: "river-sim-pin",
    html: `<span class="${releasing ? "on" : ""}">${name}<b>${releasing ? "releasing waste" : "no waste"}</b></span>`,
    iconSize: [0, 0],
  });
}

function nearestIndex(line: LatLon[], [lat, lon]: LatLon): number {
  let best = 0;
  let bestDistance = Infinity;
  line.forEach(([a, b], index) => {
    const distance = (a - lat) ** 2 + (b - lon) ** 2;
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

export default function GisRiverPhysicsMap({
  releasing,
  onToggle,
  upstreamEc,
  downstreamEc,
}: {
  releasing: readonly boolean[];
  onToggle: (index: number) => void;
  upstreamEc: number;
  downstreamEc: number;
}) {
  const [river, setRiver] = useState<LatLon[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/geo/noyyal-river.geojson", { signal: controller.signal })
      .then((response) => response.json())
      .then((data: FeatureCollection) => {
        const main = data.features.find((feature) => feature.properties?.name === "Noyyal");
        setRiver(((main?.geometry as LineString | undefined)?.coordinates ?? []).map(([lon, lat]) => [lat, lon]));
      })
      .catch((error) => {
        if (!controller.signal.aborted) console.error("Could not load the Noyyal River line:", error);
      });
    return () => controller.abort();
  }, []);

  const first = releasing.indexOf(true);
  const affected = useMemo(
    () => (first < 0 || !river.length ? [] : river.slice(nearestIndex(river, DEMO_FACTORIES[first].position))),
    [river, first],
  );

  return (
    <MapContainer bounds={[UPSTREAM, DOWNSTREAM]} boundsOptions={{ padding: [75, 40] }} zoomSnap={0.25} scrollWheelZoom={false} style={{ width: "100%", height: "100%" }}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {river.length > 0 && <Polyline positions={river} pathOptions={{ color: "#0b4f7d", weight: 6 }} />}
      {affected.length > 0 && <Polyline positions={affected} pathOptions={{ color: "#d55e00", weight: 6 }} />}
      {DEMO_FACTORIES.map((factory, index) => (
        <Marker
          key={factory.name}
          position={factory.position}
          icon={factoryIcon(factory.name, releasing[index])}
          title={`${factory.name}: click to start or stop its waste`}
          eventHandlers={{ click: () => onToggle(index) }}
        />
      ))}
      <CircleMarker center={UPSTREAM} radius={8} pathOptions={{ color: "#0b4f7d", fillColor: "#fff", fillOpacity: 1 }}>
        <Tooltip permanent direction="bottom" offset={[0, 8]}>Upstream: {Math.round(upstreamEc).toLocaleString("en-US")} µS/cm</Tooltip>
      </CircleMarker>
      <CircleMarker center={DOWNSTREAM} radius={8} pathOptions={{ color: "#0b4f7d", fillColor: "#fff", fillOpacity: 1 }}>
        <Tooltip permanent direction="bottom" offset={[0, 8]}>Downstream: {Math.round(downstreamEc).toLocaleString("en-US")} µS/cm</Tooltip>
      </CircleMarker>
    </MapContainer>
  );
}
