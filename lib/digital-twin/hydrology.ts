import * as THREE from "three";
import { WORLD_SCALE } from "../geo/projection";
import { clipPolylineToBounds } from "./roads";
import { getTerrainCanvasBounds, getTerrainSurfaceSampler, TerrainSurfaceSampler } from "./terrain";
import {
  GeographicBounds,
  GISSourceType,
  HydrologyGISDataset,
  HydrologyGISFeature,
  LayerBuilderContext,
} from "./types";
import type { IndustrialOutfallConnection } from "./industrial";

export const DEFAULT_RIVER_DISPLAY_WIDTH_METERS = 28;
export const DEFAULT_TRIBUTARY_DISPLAY_WIDTH_METERS = 14;
export const DEFAULT_DRAINAGE_DISPLAY_WIDTH_METERS = 8;
/** Minimal vertical clearance above rendered DEM triangle surface to prevent z-fighting/occlusion (below roads at +0.05). */
export const RIVER_SURFACE_ELEV_OFFSET = 0.042;
/** Vertical offset of simulated transport particles above the river surface (seated onto water plane, not floating). */
export const TRANSPORT_PARTICLE_SURFACE_OFFSET = 0.03;
export const TRANSPORT_PARTICLE_RADIUS = 0.11;

export interface SimulatedTransportParticle {
  instanceIndex: number;
  connection: IndustrialOutfallConnection;
  phase: number;
}

export interface SimulatedSourceTransportResult {
  group: THREE.Group;
  instancedMesh: THREE.InstancedMesh | null;
  particles: SimulatedTransportParticle[];
  disabledReason?: string;
}

export interface HydrologyFeatureMetadata {
  featureId: string;
  name: string;
  waterway: string;
  featureType: "river" | "tributary_stream" | "canal" | "waterbody";
  isMainNoyyal: boolean;
  source: string;
  sourceType: GISSourceType;
  location?: string;
  displayWidthMeters: number;
  widthProvenance: "visualization_assumption";
  widthAssumptionNote: string;
  demAlignmentNote: string;
  waterSurfaceNote: string;
  unavailableFieldsNote: string;
  originalProperties: Record<string, any>;
}

export interface HydrologyTriangleRange {
  startTriangle: number;
  endTriangle: number;
  metadata: HydrologyFeatureMetadata;
}

export interface HydrologyClippedCenterline {
  featureId: string;
  name: string;
  chains: Array<Array<[number, number]>>;
}

export interface HydrologyBuilderStats {
  inputFeatures: number;
  validInputLineFeatures: number;
  featuresIntersectingCanvas: number;
  featuresOutsideCanvas: number;
  retainedChains: number;
  discardedOutOfBoundsSegments: number;
  rejectedCoordinates: number;
  duplicateSegmentsSkipped: number;
  unavailableDemVertices: number;
  riverDrawCalls: number;
  drainageDrawCalls: number;
  centerlineDrawCalls: number;
  totalDrawCalls: number;
}

export interface BuildHydrologyOptions {
  bounds?: GeographicBounds;
  mainChannelWidthMeters?: number;
  tributaryWidthMeters?: number;
  drainageWidthMeters?: number;
}

export interface HydrologyBuilderResult {
  riverGroup: THREE.Group;
  drainageGroup: THREE.Group;
  riverFlowArrowsGroup: THREE.Group;
  pollutionPlumeGroup: THREE.Group;
  riverCurve: THREE.CatmullRomCurve3;
  isRiverCurveGrounded: boolean;
  flowParticles: THREE.Mesh[];
  plumeParticles: THREE.Mesh[];
  isGisLoaded: boolean;
  centerlines: HydrologyClippedCenterline[];
  stats: HydrologyBuilderStats;
}

type LonLat = [number, number];

/**
 * Converts a GeoJSON FeatureCollection into a typed HydrologyGISDataset,
 * preserving OpenStreetMap feature IDs and tags without inventing measurements.
 */
export function parseGeoJSONToHydrologyDataset(
  geojson: any,
  defaultSource = "OpenStreetMap",
  defaultSourceType: GISSourceType = "OPEN_DATA",
): HydrologyGISDataset | null {
  if (!geojson || geojson.type !== "FeatureCollection" || !Array.isArray(geojson.features)) {
    return null;
  }

  const features: HydrologyGISFeature[] = geojson.features
    .filter((feat: any) => feat && feat.geometry)
    .map((feat: any, idx: number) => {
      const props = feat.properties || {};
      const waterwayType = String(props.waterway || props.type || "river").toLowerCase();
      const rawId = feat.id ?? props["@id"] ?? props.id ?? `hydro_${idx}`;
      const featureType =
        waterwayType === "river"
          ? "river"
          : waterwayType === "stream"
            ? "tributary_stream"
            : waterwayType === "waterbody"
              ? "waterbody"
              : "canal";

      const source = String(props.source || defaultSource);
      const sourceType: GISSourceType =
        (props.sourceType as GISSourceType) ||
        (source === "OpenStreetMap" ? "OPEN_DATA" : defaultSourceType);

      return {
        type: "Feature",
        properties: {
          id: rawId,
          featureId: rawId,
          name:
            props.name ||
            (waterwayType === "river" ? "Noyyal River" : "Mapped Drainage Channel"),
          type: featureType,
          source,
          sourceType,
          location: typeof props.location === "string" ? props.location : undefined,
          waterway: waterwayType,
          metadata: props,
        },
        geometry: feat.geometry,
      };
    });

  return {
    type: "FeatureCollection",
    datasetName: geojson.name || "Tiruppur Hydrological GIS Network",
    sourceType: defaultSourceType,
    features,
  };
}

function quantizeCoordKey(lon: number, lat: number): string {
  return `${lon.toFixed(6)},${lat.toFixed(6)}`;
}

/**
 * Removes exact duplicate segments (in either direction) across polyline chains
 * while preserving disconnected chains without bridging gaps.
 */
export function deduplicateHydrologyChains(
  chains: LonLat[][],
  seenSegments: Set<string>,
): { uniqueChains: LonLat[][]; duplicateSegmentsSkipped: number } {
  const uniqueChains: LonLat[][] = [];
  let duplicateSegmentsSkipped = 0;

  for (const chain of chains) {
    let active: LonLat[] = [];
    for (let i = 0; i < chain.length - 1; i++) {
      const a = chain[i];
      const b = chain[i + 1];
      const ka = quantizeCoordKey(a[0], a[1]);
      const kb = quantizeCoordKey(b[0], b[1]);
      if (ka === kb) continue;
      const segKey = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      if (seenSegments.has(segKey)) {
        duplicateSegmentsSkipped++;
        if (active.length >= 2) uniqueChains.push(active);
        active = [];
      } else {
        seenSegments.add(segKey);
        if (active.length === 0) active.push(a);
        active.push(b);
      }
    }
    if (active.length >= 2) uniqueChains.push(active);
  }

  return { uniqueChains, duplicateSegmentsSkipped };
}

/**
 * Subdivides river polylines at exact rendered terrain mesh triangle seams (fx=k, fz=m, fx+fz=d)
 * and caps segment span length so river strips conform cleanly to rendered terrain triangles
 * without long-segment interpolation errors or cross-bank chord sag.
 */
function subdivideHydroPolylineOnTerrain(
  rawPoints: Array<{ x: number; z: number }>,
  sampler: TerrainSurfaceSampler,
  maxSegmentWorld = 0.45,
): Array<{ x: number; z: number }> {
  if (rawPoints.length === 0) return [];
  if (rawPoints.length === 1) return [{ x: rawPoints[0].x, z: rawPoints[0].z }];

  const halfW = sampler.width * 0.5;
  const halfD = sampler.depth * 0.5;
  const stepX = sampler.width / sampler.segmentsX;
  const stepZ = sampler.depth / sampler.segmentsZ;

  const pushCrossings = (v0: number, v1: number, ts: number[]) => {
    const dv = v1 - v0;
    if (Math.abs(dv) <= 1e-8) return;
    const lo = Math.min(v0, v1);
    const hi = Math.max(v0, v1);
    const kStart = Math.floor(lo) + 1;
    const kEnd = Math.ceil(hi) - 1;
    for (let k = kStart; k <= kEnd; k++) {
      const t = (k - v0) / dv;
      if (t > 1e-6 && t < 1 - 1e-6) ts.push(t);
    }
  };

  const out: Array<{ x: number; z: number }> = [{ x: rawPoints[0].x, z: rawPoints[0].z }];
  for (let i = 0; i < rawPoints.length - 1; i++) {
    const a = rawPoints[i];
    const b = rawPoints[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segLen = Math.hypot(dx, dz);
    if (segLen <= 1e-7) continue;

    const ts: number[] = [1];
    const fx0 = (a.x + halfW) / stepX;
    const fz0 = (a.z + halfD) / stepZ;
    const fx1 = (b.x + halfW) / stepX;
    const fz1 = (b.z + halfD) / stepZ;

    pushCrossings(fx0, fx1, ts);
    pushCrossings(fz0, fz1, ts);
    pushCrossings(fx0 + fz0, fx1 + fz1, ts);

    if (segLen > maxSegmentWorld) {
      const steps = Math.min(32, Math.max(2, Math.ceil(segLen / maxSegmentWorld)));
      for (let s = 1; s < steps; s++) ts.push(s / steps);
    }

    ts.sort((u, v) => u - v);
    let lastT = 0;
    for (const t of ts) {
      if (t - lastT <= 1e-5) continue;
      lastT = t;
      out.push({ x: a.x + dx * t, z: a.z + dz * t });
    }
  }
  return out;
}

function sampleHydroTerrainWorldY(
  x: number,
  z: number,
  terrainSampler: TerrainSurfaceSampler,
  allowCanvasEdgeClamp = false,
  edgeMargin = 0.25,
): number | null {
  const direct = terrainSampler.sampleWorldY(x, z);
  if (direct !== null) return direct;

  if (allowCanvasEdgeClamp) {
    const halfW = terrainSampler.width * 0.5;
    const halfD = terrainSampler.depth * 0.5;
    const clampedX = Math.max(-halfW, Math.min(halfW, x));
    const clampedZ = Math.max(-halfD, Math.min(halfD, z));
    if (Math.hypot(x - clampedX, z - clampedZ) <= edgeMargin && Math.hypot(x - clampedX, z - clampedZ) > 0) {
      return terrainSampler.sampleWorldY(clampedX, clampedZ);
    }
  }
  return null;
}

interface HydroBatchAccumulator {
  name: string;
  color: number;
  positions: number[];
  indices: number[];
  triangleRanges: HydrologyTriangleRange[];
  centerlinePositions: number[];
}

function appendWaterRibbonToBatch(
  batch: HydroBatchAccumulator,
  rawChain: LonLat[],
  widthMeters: number,
  terrainSampler: TerrainSurfaceSampler,
  ctx: LayerBuilderContext,
  metadata: HydrologyFeatureMetadata,
): { unavailableDemVertices: number; segmentsAppended: number; centerlinePoints: THREE.Vector3[] } {
  const rawXZ: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < rawChain.length; i++) {
    const [lon, lat] = rawChain[i];
    const p = ctx.geoTo3D(lat, lon, 0);
    rawXZ.push({ x: p.x, z: p.z });
  }
  if (rawXZ.length < 2) {
    return { unavailableDemVertices: 0, segmentsAppended: 0, centerlinePoints: [] };
  }

  const xzPoints = subdivideHydroPolylineOnTerrain(rawXZ, terrainSampler, 0.45);
  if (xzPoints.length < 2) {
    return { unavailableDemVertices: 0, segmentsAppended: 0, centerlinePoints: [] };
  }

  const halfWidthWorld = widthMeters * WORLD_SCALE * 0.5;
  const edgeClampMargin = halfWidthWorld + 0.05;

  // Cross-section points maintain level cross-bank Y (ly === ry === cy) without terrain slope tilt.
  interface SampledCrossSection {
    lx: number;
    lz: number;
    rx: number;
    rz: number;
    cx: number;
    cz: number;
    y: number;
  }

  let unavailableDemVertices = 0;
  let segmentsAppended = 0;
  let currentStrip: SampledCrossSection[] = [];
  const centerlinePoints: THREE.Vector3[] = [];

  const flushStrip = () => {
    if (currentStrip.length < 2) {
      currentStrip = [];
      return;
    }

    const baseVertexIndex = batch.positions.length / 3;
    const startTriangle = batch.indices.length / 3;

    for (let i = 0; i < currentStrip.length; i++) {
      const s = currentStrip[i];
      batch.positions.push(s.lx, s.y, s.lz, s.rx, s.y, s.rz);
      centerlinePoints.push(new THREE.Vector3(s.cx, s.y, s.cz));
      if (i > 0) {
        const prev = currentStrip[i - 1];
        batch.centerlinePositions.push(
          prev.cx,
          prev.y + 0.008,
          prev.cz,
          s.cx,
          s.y + 0.008,
          s.cz,
        );
      }
    }

    const segs = currentStrip.length - 1;
    for (let i = 0; i < segs; i++) {
      const v0 = baseVertexIndex + i * 2;
      const v1 = baseVertexIndex + i * 2 + 1;
      const v2 = baseVertexIndex + (i + 1) * 2;
      const v3 = baseVertexIndex + (i + 1) * 2 + 1;
      batch.indices.push(v0, v1, v2, v1, v3, v2);
      segmentsAppended++;
    }

    const endTriangle = batch.indices.length / 3 - 1;
    if (endTriangle >= startTriangle) {
      batch.triangleRanges.push({ startTriangle, endTriangle, metadata });
    }
    currentStrip = [];
  };

  for (let i = 0; i < xzPoints.length; i++) {
    const p = xzPoints[i];
    const prev = xzPoints[Math.max(0, i - 1)];
    const next = xzPoints[Math.min(xzPoints.length - 1, i + 1)];
    const dirX = next.x - prev.x;
    const dirZ = next.z - prev.z;
    const dirLen = Math.hypot(dirX, dirZ);
    const nx = dirLen > 1e-8 ? dirX / dirLen : 1;
    const nz = dirLen > 1e-8 ? dirZ / dirLen : 0;
    const sideX = -nz;
    const sideZ = nx;

    const lx = p.x + sideX * halfWidthWorld;
    const lz = p.z + sideZ * halfWidthWorld;
    const rx = p.x - sideX * halfWidthWorld;
    const rz = p.z - sideZ * halfWidthWorld;

    const centerGroundY = sampleHydroTerrainWorldY(p.x, p.z, terrainSampler, false);
    const leftGroundY = sampleHydroTerrainWorldY(lx, lz, terrainSampler, true, edgeClampMargin);
    const rightGroundY = sampleHydroTerrainWorldY(rx, rz, terrainSampler, true, edgeClampMargin);

    if (centerGroundY === null || leftGroundY === null || rightGroundY === null) {
      unavailableDemVertices++;
      flushStrip();
      continue;
    }

    // Level water cross-section: zero cross-bank tilt while preventing bank-edge terrain intrusion
    const levelGroundY = Math.max(centerGroundY, leftGroundY, rightGroundY);
    const surfaceY = levelGroundY + RIVER_SURFACE_ELEV_OFFSET;

    currentStrip.push({ lx, lz, rx, rz, cx: p.x, cz: p.z, y: surfaceY });
  }

  flushStrip();
  return { unavailableDemVertices, segmentsAppended, centerlinePoints };
}

/**
 * Binary-searches sorted triangle ranges on a batched hydrology mesh using raycast faceIndex.
 */
export function resolveHydrologyHitByFaceIndex(
  object: THREE.Object3D | null | undefined,
  faceIndex: number | null | undefined,
): HydrologyFeatureMetadata | null {
  if (!object || typeof faceIndex !== "number" || !Number.isInteger(faceIndex) || faceIndex < 0) {
    return null;
  }
  const ranges = object.userData?.triangleRanges as HydrologyTriangleRange[] | undefined;
  if (!Array.isArray(ranges) || ranges.length === 0) return null;

  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const r = ranges[mid];
    if (faceIndex < r.startTriangle) {
      hi = mid - 1;
    } else if (faceIndex > r.endTriangle) {
      lo = mid + 1;
    } else {
      return r.metadata;
    }
  }
  return null;
}

/**
 * Builds the batched, terrain-clipped Noyyal River and drainage geometry layers.
 * Preserves clipped OSM centerlines, configurable visual widths, and explicit DSM limitations
 * without fabricating riverbanks, bridges, flow direction, or riverbed depth.
 */
export function buildHydrologyLayers(
  ctx: LayerBuilderContext,
  options: BuildHydrologyOptions = {},
): HydrologyBuilderResult {
  const riverGroup = new THREE.Group();
  riverGroup.name = "Layer_Noyyal_River";

  const drainageGroup = new THREE.Group();
  drainageGroup.name = "Layer_Drainage_Channels";

  const riverFlowArrowsGroup = new THREE.Group();
  riverFlowArrowsGroup.name = "Layer_River_Flow_Arrows";

  const pollutionPlumeGroup = new THREE.Group();
  pollutionPlumeGroup.name = "Layer_Pollution_Plume";

  const bounds = options.bounds ?? getTerrainCanvasBounds();
  const terrainSampler = getTerrainSurfaceSampler(ctx.terrainGrid);
  const mainChannelWidthMeters =
    options.mainChannelWidthMeters ?? DEFAULT_RIVER_DISPLAY_WIDTH_METERS;
  const tributaryWidthMeters =
    options.tributaryWidthMeters ?? DEFAULT_TRIBUTARY_DISPLAY_WIDTH_METERS;
  const drainageWidthMeters =
    options.drainageWidthMeters ?? DEFAULT_DRAINAGE_DISPLAY_WIDTH_METERS;

  const stats: HydrologyBuilderStats = {
    inputFeatures: 0,
    validInputLineFeatures: 0,
    featuresIntersectingCanvas: 0,
    featuresOutsideCanvas: 0,
    retainedChains: 0,
    discardedOutOfBoundsSegments: 0,
    rejectedCoordinates: 0,
    duplicateSegmentsSkipped: 0,
    unavailableDemVertices: 0,
    riverDrawCalls: 0,
    drainageDrawCalls: 0,
    centerlineDrawCalls: 0,
    totalDrawCalls: 0,
  };

  const riverBatch: HydroBatchAccumulator = {
    name: "OSM_Noyyal_River_Batch",
    color: 0x0284c7,
    positions: [],
    indices: [],
    triangleRanges: [],
    centerlinePositions: [],
  };
  const drainageBatch: HydroBatchAccumulator = {
    name: "OSM_Drainage_Channels_Batch",
    color: 0x0d9488,
    positions: [],
    indices: [],
    triangleRanges: [],
    centerlinePositions: [],
  };

  const centerlines: HydrologyClippedCenterline[] = [];
  const seenSegments = new Set<string>();
  let mainNoyyalCurvePoints: THREE.Vector3[] = [];
  let longestRiverChainLen = 0;
  let isGisLoaded = false;

  const hydroDataset = ctx.hydrologyDataset;

  if (hydroDataset && Array.isArray(hydroDataset.features) && hydroDataset.features.length > 0) {
    stats.inputFeatures = hydroDataset.features.length;

    for (const feat of hydroDataset.features) {
      if (!feat?.geometry) continue;
      if (feat.geometry.type !== "LineString" && feat.geometry.type !== "MultiLineString") {
        continue;
      }
      stats.validInputLineFeatures++;

      const rawLines: unknown[] =
        feat.geometry.type === "LineString"
          ? [feat.geometry.coordinates]
          : feat.geometry.coordinates;

      const clippedChains: LonLat[][] = [];
      for (const line of rawLines) {
        const res = clipPolylineToBounds(line, bounds);
        stats.rejectedCoordinates += res.rejectedCoordinates;
        stats.discardedOutOfBoundsSegments += res.clippedOutSegments;
        clippedChains.push(...res.chains);
      }

      if (clippedChains.length === 0) {
        stats.featuresOutsideCanvas++;
        continue;
      }

      const { uniqueChains, duplicateSegmentsSkipped } = deduplicateHydrologyChains(
        clippedChains,
        seenSegments,
      );
      stats.duplicateSegmentsSkipped += duplicateSegmentsSkipped;

      if (uniqueChains.length === 0) {
        continue;
      }

      stats.featuresIntersectingCanvas++;
      isGisLoaded = true;

      const featureId = String(feat.properties.featureId ?? feat.properties.id ?? `hydro_${stats.validInputLineFeatures}`);
      const name = feat.properties.name || "Noyyal River";
      const waterway = feat.properties.waterway || "river";
      const isMainNoyyal = /^noyyal(\s+river)?$/i.test(name.trim());
      const isRiverFeature = feat.properties.type === "river";

      const displayWidthMeters = isRiverFeature
        ? isMainNoyyal
          ? mainChannelWidthMeters
          : tributaryWidthMeters
        : drainageWidthMeters;

      const metadata: HydrologyFeatureMetadata = {
        featureId,
        name,
        waterway,
        featureType: feat.properties.type,
        isMainNoyyal,
        source: feat.properties.source || "OpenStreetMap",
        sourceType: feat.properties.sourceType || "OPEN_DATA",
        location: feat.properties.location,
        displayWidthMeters,
        widthProvenance: "visualization_assumption",
        widthAssumptionNote:
          `Display width (${displayWidthMeters} m) is a configurable visual representation assumption; OSM provides no measured channel width.`,
        demAlignmentNote:
          `Level cross-bank surface aligned to rendered Copernicus GLO-30 DSM terrain triangles (+${RIVER_SURFACE_ELEV_OFFSET} world-unit clearance), not bare-earth river-bed elevation.`,
        waterSurfaceNote:
          "Water surface is a static modelled visualization along mapped OSM centerlines with zero cross-bank tilt; surface elevation approximates coarse DSM terrain.",
        unavailableFieldsNote:
          "Measured water depth, water level, river-bed elevation, and flow direction are unavailable in the source dataset.",
        originalProperties: feat.properties.metadata || feat.properties,
      };

      centerlines.push({
        featureId,
        name,
        chains: uniqueChains,
      });

      const targetBatch = isRiverFeature ? riverBatch : drainageBatch;
      for (const chain of uniqueChains) {
        const appendRes = appendWaterRibbonToBatch(
          targetBatch,
          chain,
          displayWidthMeters,
          terrainSampler,
          ctx,
          metadata,
        );
        stats.unavailableDemVertices += appendRes.unavailableDemVertices;
        if (appendRes.segmentsAppended > 0) {
          stats.retainedChains++;
        }

        // Select the primary clipped in-canvas Noyyal curve directly from grounded subdivided river points
        if (isRiverFeature && appendRes.centerlinePoints.length >= 2) {
          const isPrimaryCandidate = featureId === "63609216" || (mainNoyyalCurvePoints.length === 0 && isMainNoyyal);
          if (isPrimaryCandidate || (mainNoyyalCurvePoints.length === 0 && appendRes.centerlinePoints.length > longestRiverChainLen)) {
            longestRiverChainLen = appendRes.centerlinePoints.length;
            mainNoyyalCurvePoints = appendRes.centerlinePoints;
          }
        }
      }
    }
  }

  const emitHydroBatch = (
    batch: HydroBatchAccumulator,
    parentGroup: THREE.Group,
    isRiver: boolean,
  ) => {
    if (batch.indices.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(batch.positions, 3));
      geo.setIndex(batch.indices);
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        color: batch.color,
        roughness: 0.22,
        metalness: 0.18,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -0.5,
        polygonOffsetUnits: -0.5,
      });
      mat.userData = { baseTransparent: true, baseOpacity: 0.82, baseColor: batch.color };

      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = batch.name;
      mesh.userData = {
        type: "hydrology",
        isGisFeature: true,
        isBatchedHydrology: true,
        isWaterSurface: true,
        triangleRanges: batch.triangleRanges,
      };
      parentGroup.add(mesh);
      ctx.interactiveObjects.push(mesh);
      if (isRiver) stats.riverDrawCalls++;
      else stats.drainageDrawCalls++;
    }

    if (batch.centerlinePositions.length >= 6) {
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(batch.centerlinePositions, 3),
      );
      const lineMat = new THREE.LineBasicMaterial({
        color: 0x0369a1,
        transparent: true,
        opacity: 0.55,
      });
      lineMat.userData = { baseTransparent: true, baseOpacity: 0.55 };
      const lines = new THREE.LineSegments(lineGeo, lineMat);
      lines.name = `${batch.name}_Centerlines`;
      lines.userData = { type: "hydrology_centerline", isDecorative: true };
      parentGroup.add(lines);
      stats.centerlineDrawCalls++;
    }
  };

  emitHydroBatch(riverBatch, riverGroup, true);
  emitHydroBatch(drainageBatch, drainageGroup, false);

  // Fallback synthetic curve kept strictly inside canvas bounds & grounded to rendered terrain when no valid GIS hydrology is available
  let activeRiverCurve: THREE.CatmullRomCurve3;
  let isRiverCurveGrounded = false;
  if (mainNoyyalCurvePoints.length >= 2) {
    activeRiverCurve = new THREE.CatmullRomCurve3(mainNoyyalCurvePoints, false, "centripetal");
    isRiverCurveGrounded = true;
  } else {
    const fallbackPoints: THREE.Vector3[] = [];
    const lonStart = Math.max(bounds.minLon, 77.22);
    const lonEnd = Math.min(bounds.maxLon, 77.50);
    for (let l = lonStart; l <= lonEnd; l += 0.015) {
      const lat = 11.108 + 0.008 * Math.sin((l - 77.25) * 12);
      if (lat >= bounds.minLat && lat <= bounds.maxLat) {
        const p = ctx.geoTo3D(lat, l, 0);
        const triY = terrainSampler.sampleWorldY(p.x, p.z);
        if (triY !== null) {
          fallbackPoints.push(new THREE.Vector3(p.x, triY + RIVER_SURFACE_ELEV_OFFSET, p.z));
        }
      }
    }
    if (fallbackPoints.length >= 2) {
      isRiverCurveGrounded = true;
      activeRiverCurve = new THREE.CatmullRomCurve3(fallbackPoints, false, "centripetal");
    } else {
      const pA = ctx.geoTo3D(11.1085, lonStart, 0);
      const pB = ctx.geoTo3D(11.1085, lonEnd, 0);
      const yA = terrainSampler.sampleWorldY(pA.x, pA.z);
      const yB = terrainSampler.sampleWorldY(pB.x, pB.z);
      isRiverCurveGrounded = yA !== null && yB !== null;
      activeRiverCurve = new THREE.CatmullRomCurve3(
        [
          new THREE.Vector3(pA.x, (yA ?? pA.y) + RIVER_SURFACE_ELEV_OFFSET, pA.z),
          new THREE.Vector3(pB.x, (yB ?? pB.y) + RIVER_SURFACE_ELEV_OFFSET, pB.z),
        ],
        false,
        "centripetal",
      );
    }
  }

  stats.totalDrawCalls = stats.riverDrawCalls + stats.drainageDrawCalls + stats.centerlineDrawCalls;

  return {
    riverGroup,
    drainageGroup,
    riverFlowArrowsGroup,
    pollutionPlumeGroup,
    riverCurve: activeRiverCurve,
    isRiverCurveGrounded,
    flowParticles: [],
    plumeParticles: [],
    isGisLoaded,
    centerlines,
    stats,
  };
}

export interface BuildSimulatedSourceTransportOptions {
  riverGrounded?: boolean;
}

/**
 * Creates a simulated source-to-river transport visualization anchored to the corrected
 * river surface height. Disables particles cleanly when river terrain grounding is unavailable.
 * Animation speed uses relative synthetic source indices only, not measured river flow.
 */
export function buildSimulatedSourceTransport(
  connections: IndustrialOutfallConnection[],
  options: BuildSimulatedSourceTransportOptions = {},
): SimulatedSourceTransportResult {
  const group = new THREE.Group();
  group.name = "Layer_Simulated_Pollution_Transport";

  if (options.riverGrounded === false) {
    return {
      group,
      instancedMesh: null,
      particles: [],
      disabledReason: "River surface terrain grounding unavailable (NoData or out of DEM coverage).",
    };
  }

  const specs: Array<{ connection: IndustrialOutfallConnection; phase: number }> = [];

  connections.forEach((connection) => {
    const count = connection.normalizedSourceStrength > 0.66 ? 3 : 2;
    for (let index = 0; index < count; index++) {
      specs.push({ connection, phase: index / count });
    }
  });

  if (specs.length === 0) {
    return { group, instancedMesh: null, particles: [] };
  }

  const geometry = new THREE.SphereGeometry(TRANSPORT_PARTICLE_RADIUS, 8, 8);
  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.85,
  });
  const instancedMesh = new THREE.InstancedMesh(geometry, material, specs.length);
  instancedMesh.name = "Simulated_Pollution_Transport_Batch";
  instancedMesh.frustumCulled = false;
  instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  instancedMesh.userData = {
    type: "simulated_transport",
    provenance: "SIMULATED_DEMONSTRATION",
    label: "SIMULATED SOURCE-TO-RIVER TRANSPORT VISUALIZATION (ILLUSTRATIVE SPEED ONLY — NOT MEASURED RIVER FLOW)",
  };

  const dummy = new THREE.Object3D();
  const lowColor = new THREE.Color(0xf97316);
  const highColor = new THREE.Color(0xb91c1c);
  const tempColor = new THREE.Color();
  const particles: SimulatedTransportParticle[] = [];

  for (let i = 0; i < specs.length; i++) {
    const { connection, phase } = specs[i];
    dummy.position.set(
      connection.outfallPosition.x,
      connection.outfallPosition.y + TRANSPORT_PARTICLE_SURFACE_OFFSET,
      connection.outfallPosition.z,
    );
    dummy.updateMatrix();
    instancedMesh.setMatrixAt(i, dummy.matrix);

    tempColor.copy(lowColor).lerp(highColor, Math.min(1, Math.max(0, connection.normalizedSourceStrength)));
    instancedMesh.setColorAt(i, tempColor);
    particles.push({ instanceIndex: i, connection, phase });
  }
  instancedMesh.instanceMatrix.needsUpdate = true;
  if (instancedMesh.instanceColor) instancedMesh.instanceColor.needsUpdate = true;

  group.add(instancedMesh);
  return { group, instancedMesh, particles };
}
