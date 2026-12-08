import * as THREE from "three";
import {
  elevationMetersToWorldY,
  getVerticalExaggeration,
  sampleTerrainGridMeters,
} from "../geo/projection";
import { getTerrainCanvasBounds } from "./terrain";
import type { IndustrialOutfallConnection } from "./industrial";
import type { GeographicBounds, LayerBuilderContext } from "./types";

const SENSOR_SOURCE = "Simulated demonstration sensor network (synthetic model inputs only)";
const TNPCB_UNAVAILABLE_MSG =
  "Measurements unavailable — no observed readings supplied in the current dataset.";
const MARKER_SURFACE_CLEARANCE = 0.025;

/** The monitoring workspace exposes four streams; S_D intentionally has no map station. */
export const LOGICAL_SENSOR_STREAM_IDS = ["S_A", "S_B", "S_C", "S_D"] as const;
export type SensorStreamId = (typeof LOGICAL_SENSOR_STREAM_IDS)[number];

/**
 * Simulated demonstration network kept strictly for scenario/STERI heuristic calculations.
 * Never rendered onto real TNPCB map station markers on /terrain.
 */
export interface EnvironmentalSensor {
  sensor_id: string;
  stream_id: Exclude<SensorStreamId, "S_D">;
  name: string;
  designation: string;
  lat: number;
  lon: number;
  ph: number;
  ec: number;
  turbidity: number;
  flow: number;
  sourceType: "SIMULATED";
  source: string;
  confidence: number;
}

/**
 * Simulated demonstration network. The unmapped S_D stream is retained by the
 * monitoring workspace only; no fourth location is inferred here.
 */
export const ENVIRONMENTAL_SENSOR_REGISTRY: EnvironmentalSensor[] = [
  {
    sensor_id: "sensor_001",
    stream_id: "S_A",
    name: "Mangalam Telemetry Station",
    designation: "Upstream Entry Station (Simulated Scenario Input)",
    lat: 11.10651,
    lon: 77.26001,
    ph: 7.4,
    ec: 1420,
    turbidity: 18,
    flow: 142,
    sourceType: "SIMULATED",
    source: SENSOR_SOURCE,
    confidence: 0.68,
  },
  {
    sensor_id: "sensor_002",
    stream_id: "S_B",
    name: "Kasipalayam Bridge Telemetry",
    designation: "Urban/Industrial Exit Station (Simulated Scenario Input)",
    lat: 11.11975,
    lon: 77.39716,
    ph: 6.8,
    ec: 2850,
    turbidity: 45,
    flow: 128,
    sourceType: "SIMULATED",
    source: SENSOR_SOURCE,
    confidence: 0.65,
  },
  {
    sensor_id: "sensor_003",
    stream_id: "S_C",
    name: "Orathapalayam Reservoir Exit",
    designation: "Downstream Reservoir Station (Simulated Scenario Input)",
    lat: 11.11084,
    lon: 77.53981,
    ph: 7.8,
    ec: 3100,
    turbidity: 62,
    flow: 95,
    sourceType: "SIMULATED",
    source: SENSOR_SOURCE,
    confidence: 0.66,
  },
];

export interface TNPCBStationParameters {
  ph: number | null;
  tds_mg_l: number | null;
  do_mg_l: number | null;
  bod_mg_l: number | null;
  tss_mg_l: number | null;
  ec_us_cm: number | null;
}

export interface TNPCBStationMetadata {
  station_id: string;
  station_name: string;
  designation: string;
  latitude: number;
  longitude: number;
  monitoring_agency: string;
  data_type: string;
  period: string;
  source: string;
  sourceType: "OPEN_DATA";
  parameters: TNPCBStationParameters;
  measurementsAvailable: boolean;
  measurementAvailabilityMessage: string;
  inCanvas: boolean;
  coverageStatus: "IN_CANVAS" | "OUT_OF_CANVAS";
}

export interface SensorRenderData extends TNPCBStationMetadata {
  sensor_id: string;
  name: string;
  lat: number;
  lon: number;
  groundElevationMeters: number | null;
  distanceToRiverWorld: number | null;
  riverGeometrySource: "OPEN_DATA_GIS" | "SIMULATED_FALLBACK" | "UNAVAILABLE";
  simulatedSourceInfluence: number | null;
  upstreamSimulatedSourceCount: number | null;
}

export interface SourceSensorLink {
  sourceUnitId: string;
  outfallId: string;
  sensorId: string;
  riverDistance: number;
  downstream: boolean;
  influence: number;
  sourceType: "SIMULATED_DEMONSTRATION";
}

export interface SensorLayerResult {
  sensorsGroup: THREE.Group;
  sourceSensorInfluenceGroup: THREE.Group;
  pulseRingMesh: THREE.InstancedMesh | null;
  pulseRingPositions: THREE.Vector3[];
  sensors: SensorRenderData[];
  renderedStations: SensorRenderData[];
  outOfCanvasStations: TNPCBStationMetadata[];
  unavailableDemStations: TNPCBStationMetadata[];
  sourceSensorLinks: SourceSensorLink[];
}

export interface BuildSensorLayerOptions {
  tnpcbStations?: TNPCBStationMetadata[];
  bounds?: GeographicBounds;
  showSimulatedInfluence?: boolean;
}

function finiteOrNull(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

export function isPointWithinBounds(
  lat: number,
  lon: number,
  bounds: GeographicBounds,
): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= bounds.minLat &&
    lat <= bounds.maxLat &&
    lon >= bounds.minLon &&
    lon <= bounds.maxLon
  );
}

/**
 * Parses `public/geo/tnpcb-noyyal-stations.json` strictly preserving original coordinates,
 * provenance attribution, and null/unavailable parameters without substituting synthetic values.
 */
export function parseTNPCBStationsJson(
  raw: unknown,
  bounds: GeographicBounds = getTerrainCanvasBounds(),
): TNPCBStationMetadata[] {
  if (!Array.isArray(raw)) return [];

  const stations: TNPCBStationMetadata[] = [];
  const seenIds = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const stationId = String(record.station_id ?? "").trim();
    const stationName = String(record.station_name ?? "").trim();
    const lat = Number(record.latitude);
    const lon = Number(record.longitude);

    if (
      !stationId ||
      !stationName ||
      seenIds.has(stationId) ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      continue;
    }
    seenIds.add(stationId);

    const rawParams =
      record.parameters && typeof record.parameters === "object"
        ? (record.parameters as Record<string, unknown>)
        : {};
    const parameters: TNPCBStationParameters = {
      ph: finiteOrNull(rawParams.ph),
      tds_mg_l: finiteOrNull(rawParams.tds_mg_l),
      do_mg_l: finiteOrNull(rawParams.do_mg_l),
      bod_mg_l: finiteOrNull(rawParams.bod_mg_l),
      tss_mg_l: finiteOrNull(rawParams.tss_mg_l),
      ec_us_cm: finiteOrNull(rawParams.ec_us_cm),
    };

    const measurementsAvailable = Object.values(parameters).some((v) => v !== null);
    const inCanvas = isPointWithinBounds(lat, lon, bounds);

    stations.push({
      station_id: stationId,
      station_name: stationName,
      designation: String(record.designation ?? "Monitoring Station").trim(),
      latitude: lat,
      longitude: lon,
      monitoring_agency: String(record.monitoring_agency ?? "TNPCB").trim(),
      data_type: String(record.data_type ?? "Station Metadata").trim(),
      period: String(record.period ?? "Unspecified").trim(),
      source: String(record.source ?? "TNPCB / CPCB NWMP").trim(),
      sourceType: "OPEN_DATA",
      parameters,
      measurementsAvailable,
      measurementAvailabilityMessage: measurementsAvailable
        ? "Observed measurements provided in source station dataset."
        : TNPCB_UNAVAILABLE_MSG,
      inCanvas,
      coverageStatus: inCanvas ? "IN_CANVAS" : "OUT_OF_CANVAS",
    });
  }

  return stations;
}

function sampleRenderedTerrainTriangleWorldY(
  x: number,
  z: number,
  ctx: LayerBuilderContext,
): number | null {
  if (!ctx.terrainGrid || ctx.terrainGrid.sourceType !== "REAL") return null;
  const width = 140;
  const depth = 140;
  const segs = 120;
  const stepX = width / segs;
  const stepZ = depth / segs;
  const fx = (x + width * 0.5) / stepX;
  const fz = (z + depth * 0.5) / stepZ;
  const ix = Math.max(0, Math.min(segs - 1, Math.floor(fx)));
  const iz = Math.max(0, Math.min(segs - 1, Math.floor(fz)));
  const u = Math.max(0, Math.min(1, fx - ix));
  const v = Math.max(0, Math.min(1, fz - iz));

  const x0 = -width * 0.5 + ix * stepX;
  const x1 = x0 + stepX;
  const z0 = -depth * 0.5 + iz * stepZ;
  const z1 = z0 + stepZ;

  const sampleCornerY = (cx: number, cz: number): number | null => {
    const g = ctx.vector3DToGeo(cx, cz);
    const m = sampleTerrainGridMeters(g.lat, g.lon, ctx.terrainGrid);
    return m === null ? null : elevationMetersToWorldY(m, getVerticalExaggeration());
  };

  const yb = sampleCornerY(x0, z1);
  const yd = sampleCornerY(x1, z0);
  if (yb === null || yd === null) return null;

  if (u + v <= 1) {
    const ya = sampleCornerY(x0, z0);
    if (ya === null) return null;
    return ya + u * (yd - ya) + v * (yb - ya);
  }
  const yc = sampleCornerY(x1, z1);
  if (yc === null) return null;
  return yc + (1 - u) * (yb - yc) + (1 - v) * (yd - yc);
}

export function sampleGroundedWorldPosition(
  lat: number,
  lon: number,
  ctx: LayerBuilderContext,
  surfaceClearance = MARKER_SURFACE_CLEARANCE,
): { position: THREE.Vector3; elevationMeters: number | null; available: boolean } {
  const xz = ctx.geoTo3D(lat, lon, 0);
  if (ctx.terrainGrid && ctx.terrainGrid.sourceType === "REAL") {
    const demMeters = sampleTerrainGridMeters(lat, lon, ctx.terrainGrid);
    if (demMeters === null) {
      return { position: xz, elevationMeters: null, available: false };
    }
    const demY = elevationMetersToWorldY(demMeters, getVerticalExaggeration());
    const triY = sampleRenderedTerrainTriangleWorldY(xz.x, xz.z, ctx);
    const groundY = triY !== null ? Math.max(demY, triY) : demY;
    return {
      position: new THREE.Vector3(xz.x, groundY + surfaceClearance, xz.z),
      elevationMeters: demMeters,
      available: true,
    };
  }
  const groundY = ctx.sampleElevation(lat, lon);
  return {
    position: new THREE.Vector3(xz.x, groundY + surfaceClearance, xz.z),
    elevationMeters: null,
    available: true,
  };
}

function nearestPointOnCurve(curve: THREE.CatmullRomCurve3, point: THREE.Vector3) {
  const steps = 512;
  let position = curve.getPoint(0);
  let t = 0;
  let distance = Infinity;
  for (let index = 0; index <= steps; index++) {
    const candidateT = index / steps;
    const candidate = curve.getPoint(candidateT);
    const candidateDistance = candidate.distanceToSquared(point);
    if (candidateDistance < distance) {
      position = candidate;
      t = candidateT;
      distance = candidateDistance;
    }
  }
  return { position, t, distance: Math.sqrt(distance) };
}

/**
 * Resolves a raycast hit on the instanced TNPCB station beacon mesh back to its exact station metadata.
 */
export function resolveStationHit(
  object: THREE.Object3D,
  instanceId?: number,
): SensorRenderData | null {
  const records = object.userData?.stationRecords as SensorRenderData[] | undefined;
  if (Array.isArray(records) && typeof instanceId === "number") {
    return records[instanceId] ?? null;
  }
  return (object.userData?.data as SensorRenderData | undefined) ?? null;
}

/**
 * Renders real TNPCB station metadata locations batched into <=3 InstancedMesh draw calls
 * and batches simulated source-to-station curves into 1 LineSegments draw call (<=2 target),
 * preserving null/unavailable parameters and excluding out-of-canvas Orathapalayam without clamping.
 */
export function buildSensorLayer(
  ctx: LayerBuilderContext,
  outfallConnections: IndustrialOutfallConnection[],
  isGisRiverLoaded: boolean,
  options: BuildSensorLayerOptions = {},
): SensorLayerResult {
  const sensorsGroup = new THREE.Group();
  sensorsGroup.name = "Layer_TNPCB_Station_Metadata";

  const sourceSensorInfluenceGroup = new THREE.Group();
  sourceSensorInfluenceGroup.name = "Layer_Simulated_Source_To_Sensor_Influence";

  const bounds = options.bounds ?? getTerrainCanvasBounds();
  const inputStations = options.tnpcbStations ?? [];
  const curve = ctx.activeWaterwayCurve ?? null;

  const renderedStations: SensorRenderData[] = [];
  const outOfCanvasStations: TNPCBStationMetadata[] = [];
  const unavailableDemStations: TNPCBStationMetadata[] = [];
  const sourceSensorLinks: SourceSensorLink[] = [];
  const influencePositions: number[] = [];
  const influenceColors: number[] = [];

  const inCanvasWithCurve = inputStations
    .map((station) => {
      const withinBounds = isPointWithinBounds(station.latitude, station.longitude, bounds);
      const normalized: TNPCBStationMetadata = {
        ...station,
        inCanvas: withinBounds,
        coverageStatus: withinBounds ? "IN_CANVAS" : "OUT_OF_CANVAS",
      };
      if (!withinBounds) {
        outOfCanvasStations.push(normalized);
        return null;
      }

      const grounded = sampleGroundedWorldPosition(
        normalized.latitude,
        normalized.longitude,
        ctx,
        MARKER_SURFACE_CLEARANCE,
      );
      if (!grounded.available) {
        unavailableDemStations.push(normalized);
        return null;
      }

      const nearest = curve ? nearestPointOnCurve(curve, grounded.position) : null;
      return {
        station: normalized,
        grounded,
        nearest,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  // Batch simulated source->station curves into 1 vertex-colored LineSegments draw call
  if (curve && outfallConnections.length > 0 && inCanvasWithCurve.length > 0) {
    const curveLength = Math.max(curve.getLength(), 0.001);
    const lowCol = new THREE.Color(0xc4b5fd);
    const highCol = new THREE.Color(0x9333ea);
    const c = new THREE.Color();

    inCanvasWithCurve.forEach((entry) => {
      if (!entry.nearest) return;
      const stationChainage = entry.nearest.t * curveLength;
      outfallConnections.forEach((connection) => {
        const downstream = entry.nearest!.t > connection.waterwayT;
        const riverDistance = Math.max(0, stationChainage - connection.waterwayT * curveLength);
        const influence = downstream
          ? connection.normalizedSourceStrength *
            Math.exp(-riverDistance / Math.max(curveLength * 0.25, 0.001))
          : 0;
        const link: SourceSensorLink = {
          sourceUnitId: connection.unit.unit_id,
          outfallId: connection.outfall.outfall_id,
          sensorId: entry.station.station_id,
          riverDistance,
          downstream,
          influence,
          sourceType: "SIMULATED_DEMONSTRATION",
        };
        sourceSensorLinks.push(link);
        if (!downstream) return;

        c.copy(lowCol).lerp(highCol, Math.min(1, Math.max(0, influence)));
        const steps = 32;
        let prevPt = curve.getPoint(connection.waterwayT);
        for (let step = 1; step <= steps; step++) {
          const nextPt = curve.getPoint(
            connection.waterwayT + (entry.nearest!.t - connection.waterwayT) * (step / steps),
          );
          influencePositions.push(prevPt.x, prevPt.y, prevPt.z, nextPt.x, nextPt.y, nextPt.z);
          influenceColors.push(c.r, c.g, c.b, c.r, c.g, c.b);
          prevPt = nextPt;
        }
      });
    });

    if (influencePositions.length >= 6) {
      const influenceGeo = new THREE.BufferGeometry();
      influenceGeo.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(influencePositions, 3),
      );
      influenceGeo.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(influenceColors, 3),
      );
      const influenceMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.65,
      });
      const influenceLines = new THREE.LineSegments(influenceGeo, influenceMat);
      influenceLines.name = "Simulated_Source_Influence_Batch";
      influenceLines.userData = {
        type: "source_sensor_influence",
        provenance: "SIMULATED_DEMONSTRATION",
        label: "Simulated scenario source influence (not measured transport)",
        links: sourceSensorLinks,
      };
      sourceSensorInfluenceGroup.add(influenceLines);
    }
  }

  const pulseRingPositions: THREE.Vector3[] = [];
  let pulseRingMesh: THREE.InstancedMesh | null = null;

  if (inCanvasWithCurve.length > 0) {
    const count = inCanvasWithCurve.length;
    for (const entry of inCanvasWithCurve) {
      renderedStations.push({
        ...entry.station,
        sensor_id: entry.station.station_id,
        name: entry.station.station_name,
        lat: entry.station.latitude,
        lon: entry.station.longitude,
        groundElevationMeters:
          entry.grounded.elevationMeters !== null
            ? Number(entry.grounded.elevationMeters.toFixed(1))
            : null,
        distanceToRiverWorld: entry.nearest ? Number(entry.nearest.distance.toFixed(3)) : null,
        riverGeometrySource: !curve
          ? "UNAVAILABLE"
          : isGisRiverLoaded
            ? "OPEN_DATA_GIS"
            : "SIMULATED_FALLBACK",
        simulatedSourceInfluence: null,
        upstreamSimulatedSourceCount: null,
      });
    }

    const dummy = new THREE.Object3D();

    const baseGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.06, 24);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 });
    const baseBatch = new THREE.InstancedMesh(baseGeo, baseMat, count);
    baseBatch.name = "TNPCB_Station_Bases_Batch";
    baseBatch.frustumCulled = false;

    const beaconGeo = new THREE.CylinderGeometry(0.2, 0.26, 0.45, 16);
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0x0d9488,
      emissive: 0x0f766e,
      emissiveIntensity: 0.35,
      roughness: 0.25,
    });
    const beaconBatch = new THREE.InstancedMesh(beaconGeo, beaconMat, count);
    beaconBatch.name = "TNPCB_Station_Beacons_Batch";
    beaconBatch.frustumCulled = false;
    beaconBatch.userData = {
      type: "sensor",
      sourceType: "OPEN_DATA",
      provenance: "STATION_METADATA_ONLY",
      isSimulated: false,
      isInstancedStations: true,
      stationRecords: renderedStations,
    };

    const pulseRingGeo = new THREE.RingGeometry(0.55, 0.72, 32);
    pulseRingGeo.rotateX(-Math.PI / 2);
    const pulseRingMat = new THREE.MeshBasicMaterial({
      color: 0x0d9488,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    pulseRingMesh = new THREE.InstancedMesh(pulseRingGeo, pulseRingMat, count);
    pulseRingMesh.name = "Sensor_Pulse_Ring_Batch";
    pulseRingMesh.frustumCulled = false;
    pulseRingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < count; i++) {
      const gPos = inCanvasWithCurve[i].grounded.position;
      const stationData = renderedStations[i];

      dummy.position.set(gPos.x, gPos.y + 0.03, gPos.z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      baseBatch.setMatrixAt(i, dummy.matrix);

      dummy.position.set(gPos.x, gPos.y + 0.255, gPos.z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      beaconBatch.setMatrixAt(i, dummy.matrix);

      const pulseAnchor = new THREE.Vector3(gPos.x, gPos.y + 0.02, gPos.z);
      pulseRingPositions.push(pulseAnchor);
      // Only populate visible pulse rings for stations that actually have live measurements.
      dummy.position.copy(pulseAnchor);
      dummy.scale.set(
        stationData.measurementsAvailable ? 1 : 0,
        1,
        stationData.measurementsAvailable ? 1 : 0,
      );
      dummy.updateMatrix();
      pulseRingMesh.setMatrixAt(i, dummy.matrix);
    }
    pulseRingMesh.visible = renderedStations.some((s) => s.measurementsAvailable);

    baseBatch.instanceMatrix.needsUpdate = true;
    beaconBatch.instanceMatrix.needsUpdate = true;
    pulseRingMesh.instanceMatrix.needsUpdate = true;
    baseBatch.computeBoundingSphere();
    beaconBatch.computeBoundingBox();
    beaconBatch.computeBoundingSphere();
    pulseRingMesh.computeBoundingSphere();

    sensorsGroup.add(baseBatch);
    sensorsGroup.add(beaconBatch);
    sensorsGroup.add(pulseRingMesh);
    ctx.interactiveObjects.push(beaconBatch);
  }

  return {
    sensorsGroup,
    sourceSensorInfluenceGroup,
    pulseRingMesh,
    pulseRingPositions,
    sensors: renderedStations,
    renderedStations,
    outOfCanvasStations,
    unavailableDemStations,
    sourceSensorLinks,
  };
}
