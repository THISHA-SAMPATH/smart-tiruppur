import * as THREE from "three";
import {
  METERS_PER_DEG_LAT,
  METERS_PER_DEG_LON,
  TIRUPPUR_CENTER_LAT,
  TIRUPPUR_CENTER_LON,
  WORLD_SCALE,
} from "../geo/projection";
import { getTerrainCanvasBounds, getTerrainSurfaceSampler, TerrainSurfaceSampler } from "./terrain";
import {
  GISSourceType,
  GeographicBounds,
  LayerBuilderContext,
  RoadGISDataset,
  RoadGISFeature,
  RoadRenderCategory,
  RoadWidthProvenance,
} from "./types";

export interface RoadBatchFeatureMetadata {
  featureId: string;
  name?: string;
  ref?: string;
  highway?: string;
  roadClass: string;
  renderCategory: RoadRenderCategory;
  source: string;
  sourceType: GISSourceType;
  displayWidthMeters: number;
  widthProvenance: RoadWidthProvenance;
  widthAssumptionNote: string;
  isBridge: boolean;
  isTunnel: boolean;
  isSubgradeLayer: boolean;
  layer?: number;
  lanes?: number;
  surface?: string;
  oneway: boolean;
  verticalPlacementNote: string;
  originalProperties: Record<string, any>;
}

export interface RoadBatchTriangleRange {
  startTriangle: number;
  endTriangle: number;
  metadata: RoadBatchFeatureMetadata;
}

export interface RoadsBuilderStats {
  osmInputFeatures: number;
  tngisInputFeatures: number;
  renderedChains: number;
  osmRenderedChains: number;
  tngisRenderedChains: number;
  clippedOutSegments: number;
  rejectedCoordinates: number;
  bridgeFeatures: number;
  tunnelFeatures: number;
  subgradeLayerFeatures: number;
  dedupedTngisSegments: number;
  normalDrawCalls: number;
  specialDrawCalls: number;
  totalDrawCalls: number;
  categoryCounts: Record<string, number>;
}

export interface RoadsBuilderResult {
  roadsGroup: THREE.Group;
  osmRoadsGroup: THREE.Group;
  tngisRoadsGroup: THREE.Group;
  isGisLoaded: boolean;
  featureCount: number;
  stats: RoadsBuilderStats;
}

export interface BuildRoadsLayerOptions {
  bounds?: GeographicBounds;
  osmDedupeThresholdMeters?: number;
}

export interface RoadVisualClassification {
  renderCategory: RoadRenderCategory;
  roadClassLabel: string;
  displayWidthMeters: number;
  widthProvenance: RoadWidthProvenance;
  widthAssumptionNote: string;
  asphaltColor: number;
  markingColor: number | null;
}

type LonLat = [number, number];

function parsePositiveInt(val: unknown, max = 32): number | undefined {
  if (typeof val === "number" && Number.isInteger(val) && val > 0 && val <= max) {
    return val;
  }
  if (typeof val === "string") {
    const parsed = Number.parseInt(val.trim(), 10);
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= max) {
      return parsed;
    }
  }
  return undefined;
}

function parseFiniteInt(val: unknown): number | undefined {
  if (typeof val === "number" && Number.isInteger(val)) return val;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (/^-?\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      if (Number.isInteger(parsed)) return parsed;
    }
  }
  return undefined;
}

function parsePositiveWidthMeters(val: unknown): number | undefined {
  if (typeof val === "number" && Number.isFinite(val) && val > 0 && val <= 60) {
    return val;
  }
  if (typeof val === "string") {
    const match = val.trim().match(/^(\d+(?:\.\d+)?)\s*(?:m)?$/i);
    if (match) {
      const parsed = Number.parseFloat(match[1]);
      if (Number.isFinite(parsed) && parsed > 0 && parsed <= 60) {
        return parsed;
      }
    }
  }
  return undefined;
}

function parseOsmTruthyFlag(val: unknown): boolean {
  if (val === true) return true;
  if (typeof val === "string") {
    const norm = val.trim().toLowerCase();
    return norm !== "" && norm !== "no" && norm !== "false" && norm !== "0";
  }
  return false;
}

export function isValidLonLat(pt: unknown): pt is LonLat {
  if (!Array.isArray(pt) || pt.length < 2) return false;
  const lon = pt[0];
  const lat = pt[1];
  return (
    typeof lon === "number" &&
    typeof lat === "number" &&
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    lon >= -180 &&
    lon <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

/**
 * Converts standard GeoJSON FeatureCollection into a strongly typed RoadGISDataset
 * while preserving source identity, road classification, and bridge/tunnel/layer tags.
 */
export function parseGeoJSONToRoadDataset(
  geojson: any,
  defaultSource = "TNGIS",
  defaultSourceType: GISSourceType = "REAL",
): RoadGISDataset | null {
  if (!geojson || geojson.type !== "FeatureCollection" || !Array.isArray(geojson.features)) {
    return null;
  }

  const isTngisDefault = defaultSource === "TNGIS";

  const features: RoadGISFeature[] = geojson.features
    .filter(
      (feat: any) =>
        feat?.geometry?.type === "LineString" || feat?.geometry?.type === "MultiLineString",
    )
    .map((feat: any, idx: number) => {
      const props = feat.properties || {};
      const resolvedId = isTngisDefault
        ? props.object_id !== undefined && props.object_id !== null
          ? `tngis_${props.object_id}`
          : props.tngis_id !== undefined && props.tngis_id !== null
            ? `tngis_${props.tngis_id}`
            : `tngis_${idx}`
        : String(feat.id ?? props["@id"] ?? props.id ?? `osm_road_${idx}`);

      const hasTngisRoadMeta = Boolean(props.road_num || props.road_nam || props.object_id);
      const source = isTngisDefault || hasTngisRoadMeta ? "TNGIS" : defaultSource;
      const sourceType: GISSourceType = source === "OpenStreetMap" ? "OPEN_DATA" : defaultSourceType;

      const roadClass =
        props.roadClass ??
        props.road_class ??
        (props.highway ? String(props.highway) : props.road_num ? "regional_mdr" : undefined);

      return {
        type: "Feature",
        properties: {
          id: resolvedId,
          featureId: feat.id ?? props["@id"] ?? props.object_id ?? resolvedId,
          name: props.name ?? props["name:en"] ?? props.road_nam ?? undefined,
          ref: props.ref ?? props.road_num ?? undefined,
          highway: props.highway ? String(props.highway) : undefined,
          roadClass,
          source,
          sourceType,
          lanes: parsePositiveInt(props.lanes),
          widthMeters: parsePositiveWidthMeters(props.width),
          oneway: props.oneway === "yes" || props.oneway === true,
          bridge: parseOsmTruthyFlag(props.bridge),
          tunnel: parseOsmTruthyFlag(props.tunnel),
          layer: parseFiniteInt(props.layer),
          surface: typeof props.surface === "string" ? props.surface.toLowerCase() : undefined,
          metadata: props,
        },
        geometry: feat.geometry,
      };
    });

  return {
    type: "FeatureCollection",
    datasetName:
      geojson.name ||
      (isTngisDefault ? "TNGIS Tiruppur Regional Road Network" : "Tiruppur OSM Urban Road Network"),
    sourceType: defaultSourceType,
    features,
  };
}

/**
 * Liang-Barsky 2D segment clipper against rectangular geographic bounds.
 * Returns clipped [p0, p1] endpoints or null when completely outside.
 */
function clipSegmentLiangBarsky(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): { p0: LonLat; p1: LonLat; t0: number; t1: number } | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;

  const checks: Array<[number, number]> = [
    [-dx, x0 - minX],
    [dx, maxX - x0],
    [-dy, y0 - minY],
    [dy, maxY - y0],
  ];

  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }

  return {
    p0: [x0 + t0 * dx, y0 + t0 * dy],
    p1: [x0 + t1 * dx, y0 + t1 * dy],
    t0,
    t1,
  };
}

/**
 * Clips a lon/lat polyline cleanly against geographic bounds without clamping vertices
 * to boundaries or bridging across outside excursions or malformed points.
 */
export function clipPolylineToBounds(
  coords: unknown,
  bounds: GeographicBounds,
): { chains: LonLat[][]; rejectedCoordinates: number; clippedOutSegments: number } {
  if (!Array.isArray(coords) || coords.length === 0) {
    return { chains: [], rejectedCoordinates: 0, clippedOutSegments: 0 };
  }

  const chains: LonLat[][] = [];
  let currentChain: LonLat[] = [];
  let prevValid: LonLat | null = null;
  let rejectedCoordinates = 0;
  let clippedOutSegments = 0;

  const flushChain = () => {
    if (currentChain.length >= 2) {
      chains.push(currentChain);
    }
    currentChain = [];
  };

  for (let i = 0; i < coords.length; i++) {
    const rawPt = coords[i];
    if (!isValidLonLat(rawPt)) {
      rejectedCoordinates++;
      flushChain();
      prevValid = null;
      continue;
    }

    const pt: LonLat = [rawPt[0], rawPt[1]];
    if (!prevValid) {
      prevValid = pt;
      continue;
    }

    if (Math.hypot(pt[0] - prevValid[0], pt[1] - prevValid[1]) < 1e-10) {
      continue;
    }

    const clipped = clipSegmentLiangBarsky(
      prevValid[0],
      prevValid[1],
      pt[0],
      pt[1],
      bounds.minLon,
      bounds.maxLon,
      bounds.minLat,
      bounds.maxLat,
    );

    if (!clipped) {
      clippedOutSegments++;
      flushChain();
    } else {
      if (clipped.t0 > 1e-9 || currentChain.length === 0) {
        flushChain();
        currentChain.push(clipped.p0);
      } else {
        const last = currentChain[currentChain.length - 1];
        if (Math.hypot(clipped.p0[0] - last[0], clipped.p0[1] - last[1]) > 1e-9) {
          flushChain();
          currentChain.push(clipped.p0);
        }
      }

      const lastPt = currentChain[currentChain.length - 1];
      if (Math.hypot(clipped.p1[0] - lastPt[0], clipped.p1[1] - lastPt[1]) > 1e-10) {
        currentChain.push(clipped.p1);
      }

      if (clipped.t1 < 1 - 1e-9) {
        flushChain();
      }
    }

    prevValid = pt;
  }

  flushChain();
  return { chains, rejectedCoordinates, clippedOutSegments };
}

/**
 * Maps OSM highway and TNGIS regional tags to rendering category and visual display widths.
 * Distinguishes explicit OSM `width`/`lanes` attributes from class-inferred visualization assumptions.
 */
export function classifyRoadVisual(feat: RoadGISFeature): RoadVisualClassification {
  const props = feat.properties;
  const rawClass = String(props.highway || props.roadClass || "unclassified").toLowerCase();
  const isTngis = props.source === "TNGIS" || rawClass === "regional_mdr";

  let renderCategory: RoadRenderCategory;
  let defaultWidthMeters: number;
  let asphaltColor: number;
  let markingColor: number | null = null;

  if (isTngis) {
    renderCategory = "regional";
    defaultWidthMeters = 8.5;
    asphaltColor = 0x475569;
    markingColor = 0xe2e8f0;
  } else if (
    rawClass === "motorway" ||
    rawClass === "motorway_link" ||
    rawClass === "trunk" ||
    rawClass === "trunk_link" ||
    rawClass === "primary" ||
    rawClass === "primary_link"
  ) {
    renderCategory = "arterial";
    defaultWidthMeters =
      rawClass === "motorway" || rawClass === "trunk"
        ? 14
        : rawClass.endsWith("_link")
          ? 8
          : 12;
    asphaltColor = 0x334155;
    markingColor = rawClass.startsWith("trunk") || rawClass.startsWith("motorway") ? 0xf59e0b : 0xe2e8f0;
  } else if (
    rawClass === "secondary" ||
    rawClass === "secondary_link" ||
    rawClass === "tertiary" ||
    rawClass === "tertiary_link"
  ) {
    renderCategory = "collector";
    defaultWidthMeters = rawClass === "secondary" ? 8.5 : rawClass === "tertiary" ? 6.0 : 5.5;
    asphaltColor = 0x475569;
    markingColor = rawClass === "secondary" ? 0x94a3b8 : null;
  } else if (rawClass === "service") {
    renderCategory = "service";
    defaultWidthMeters = 3.5;
    asphaltColor = 0x94a3b8;
  } else if (
    rawClass === "path" ||
    rawClass === "track" ||
    rawClass === "footway" ||
    rawClass === "steps" ||
    rawClass === "cycleway" ||
    rawClass === "construction"
  ) {
    renderCategory = "path_track";
    defaultWidthMeters = rawClass === "track" || rawClass === "construction" ? 3.2 : 2.0;
    asphaltColor = 0xb4becc;
  } else {
    renderCategory = "local";
    defaultWidthMeters = rawClass === "living_street" ? 4.0 : 4.5;
    asphaltColor = 0x7c8a9e;
  }

  let displayWidthMeters = defaultWidthMeters;
  let widthProvenance: RoadWidthProvenance = "classification_assumption";
  let widthAssumptionNote = `Visualization width (${defaultWidthMeters} m) inferred from ${rawClass} classification; not a measured carriageway width.`;

  if (typeof props.widthMeters === "number" && props.widthMeters > 0) {
    displayWidthMeters = Math.min(30, Math.max(1.5, props.widthMeters));
    widthProvenance = "osm_width_tag";
    widthAssumptionNote = `Display width derived from OSM width=${props.widthMeters} m tag.`;
  } else if (typeof props.lanes === "number" && props.lanes > 0) {
    displayWidthMeters = Math.min(24, Math.max(3.0, props.lanes * 3.5));
    widthProvenance = "estimated_from_lanes";
    widthAssumptionNote = `Visualization width (${displayWidthMeters.toFixed(1)} m) estimated from OSM lanes=${props.lanes} × 3.5 m assumption; not a surveyed width.`;
  }

  return {
    renderCategory,
    roadClassLabel: rawClass,
    displayWidthMeters,
    widthProvenance,
    widthAssumptionNote,
    asphaltColor,
    markingColor,
  };
}

interface MetricSeg {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

function toMetricXY(lon: number, lat: number): [number, number] {
  return [
    (lon - TIRUPPUR_CENTER_LON) * METERS_PER_DEG_LON,
    (lat - TIRUPPUR_CENTER_LAT) * METERS_PER_DEG_LAT,
  ];
}

function pointToSegmentDistSqMeters(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2)) : 0;
  const dx = px - (ax + t * vx);
  const dy = py - (ay + t * vy);
  return dx * dx + dy * dy;
}

/**
 * Spatial hash index of clipped OSM road segments to filter overlapping TNGIS regional segments
 * while retaining distinct non-overlapping TNGIS portions cleanly without bridging across removed gaps.
 */
export function deduplicateRegionalChains(
  tngisChains: LonLat[][],
  osmChains: LonLat[][],
  thresholdMeters = 25,
): { retainedChains: LonLat[][]; dedupedSegments: number } {
  if (osmChains.length === 0 || tngisChains.length === 0) {
    return { retainedChains: tngisChains, dedupedSegments: 0 };
  }

  const cellDeg = 0.002;
  const grid = new Map<string, MetricSeg[]>();

  for (const chain of osmChains) {
    for (let i = 0; i < chain.length - 1; i++) {
      const a = chain[i];
      const b = chain[i + 1];
      const [ax, ay] = toMetricXY(a[0], a[1]);
      const [bx, by] = toMetricXY(b[0], b[1]);
      const seg: MetricSeg = { ax, ay, bx, by };
      const cMinX = Math.floor(Math.min(a[0], b[0]) / cellDeg);
      const cMaxX = Math.floor(Math.max(a[0], b[0]) / cellDeg);
      const cMinY = Math.floor(Math.min(a[1], b[1]) / cellDeg);
      const cMaxY = Math.floor(Math.max(a[1], b[1]) / cellDeg);
      for (let gx = cMinX; gx <= cMaxX; gx++) {
        for (let gy = cMinY; gy <= cMaxY; gy++) {
          const key = `${gx}:${gy}`;
          let bucket = grid.get(key);
          if (!bucket) {
            bucket = [];
            grid.set(key, bucket);
          }
          bucket.push(seg);
        }
      }
    }
  }

  const thresholdSq = thresholdMeters * thresholdMeters;
  const isPointNearOsm = (lon: number, lat: number): boolean => {
    const [px, py] = toMetricXY(lon, lat);
    const gx = Math.floor(lon / cellDeg);
    const gy = Math.floor(lat / cellDeg);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const bucket = grid.get(`${gx + ox}:${gy + oy}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const s = bucket[i];
          if (pointToSegmentDistSqMeters(px, py, s.ax, s.ay, s.bx, s.by) <= thresholdSq) {
            return true;
          }
        }
      }
    }
    return false;
  };

  const retainedChains: LonLat[][] = [];
  let dedupedSegments = 0;

  for (const chain of tngisChains) {
    let active: LonLat[] = [];
    for (let i = 0; i < chain.length - 1; i++) {
      const a = chain[i];
      const b = chain[i + 1];
      const midLon = (a[0] + b[0]) * 0.5;
      const midLat = (a[1] + b[1]) * 0.5;

      // Require midpoint + at least one endpoint proximity so orthogonal crossings aren't dropped
      const overlaps =
        isPointNearOsm(midLon, midLat) && (isPointNearOsm(a[0], a[1]) || isPointNearOsm(b[0], b[1]));

      if (overlaps) {
        dedupedSegments++;
        if (active.length >= 2) {
          retainedChains.push(active);
        }
        active = [];
      } else {
        if (active.length === 0) active.push(a);
        active.push(b);
      }
    }
    if (active.length >= 2) {
      retainedChains.push(active);
    }
  }

  return { retainedChains, dedupedSegments };
}

interface BatchAccumulator {
  key: string;
  name: string;
  sourceGroup: "OSM" | "TNGIS";
  isBridgeBatch: boolean;
  isTunnelBatch: boolean;
  isSpecialBatch: boolean;
  color: number;
  transparent: boolean;
  opacity: number;
  depthWrite: boolean;
  positions: number[];
  indices: number[];
  triangleRanges: RoadBatchTriangleRange[];
  curbPositions?: number[];
}

export const ROAD_SURFACE_CLEARANCE = 0.05;
export const TNGIS_SURFACE_CLEARANCE = 0.055;
export const SUBSURFACE_SURFACE_CLEARANCE = 0.025;

interface RibbonPlacementConfig {
  baseClearance: number;
  bridgeLayerFactor?: number;
}

function subdivideWorldPolylineOnTerrain(
  rawPoints: Array<{ x: number; z: number }>,
  sampler: TerrainSurfaceSampler,
  minStepWorld?: number,
): Array<{ x: number; z: number; dist: number }> {
  if (rawPoints.length === 0) return [];
  if (rawPoints.length === 1) return [{ x: rawPoints[0].x, z: rawPoints[0].z, dist: 0 }];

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
      if (t > 1e-6 && t < 1 - 1e-6) {
        ts.push(t);
      }
    }
  };

  const result: Array<{ x: number; z: number; dist: number }> = [
    { x: rawPoints[0].x, z: rawPoints[0].z, dist: 0 },
  ];
  let cumulativeDist = 0;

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

    if (minStepWorld && minStepWorld > 0 && segLen > minStepWorld) {
      const steps = Math.min(32, Math.max(2, Math.ceil(segLen / minStepWorld)));
      for (let s = 1; s < steps; s++) {
        ts.push(s / steps);
      }
    }

    ts.sort((u, v) => u - v);
    let lastT = 0;
    for (const t of ts) {
      if (t - lastT <= 1e-5) continue;
      lastT = t;
      result.push({
        x: a.x + dx * t,
        z: a.z + dz * t,
        dist: cumulativeDist + segLen * t,
      });
    }
    cumulativeDist += segLen;
  }

  return result;
}

function computeBridgeLocalClearance(
  dist: number,
  totalLen: number,
  layerFactor: number,
): number {
  if (totalLen <= 1e-6) return ROAD_SURFACE_CLEARANCE;
  const rampDist = Math.min(0.28 * totalLen, 0.45);
  const edgeDist = Math.min(dist, totalLen - dist);
  const u = rampDist > 1e-6 ? Math.min(1, Math.max(0, edgeDist / rampDist)) : 1;
  const smooth = u * u * (3 - 2 * u);
  return ROAD_SURFACE_CLEARANCE + smooth * (0.08 * layerFactor);
}

function sampleRoadTerrainY(
  x: number,
  z: number,
  terrainSampler: TerrainSurfaceSampler,
  ctx: LayerBuilderContext,
  allowBoundaryEdgeClamp = false,
): number {
  const direct = terrainSampler.sampleWorldY(x, z);
  if (direct !== null) return direct;

  if (allowBoundaryEdgeClamp) {
    const halfW = terrainSampler.width * 0.5;
    const halfD = terrainSampler.depth * 0.5;
    const clampedX = Math.max(-halfW, Math.min(halfW, x));
    const clampedZ = Math.max(-halfD, Math.min(halfD, z));
    if (Math.hypot(x - clampedX, z - clampedZ) <= 0.25) {
      const edgeSample = terrainSampler.sampleWorldY(clampedX, clampedZ);
      if (edgeSample !== null) return edgeSample;
    }
  }

  const geo = ctx.vector3DToGeo(x, z);
  return ctx.sampleElevation(geo.lat, geo.lon);
}

function appendRibbonToBatch(
  batch: BatchAccumulator,
  chain: LonLat[],
  widthWorld: number,
  placement: RibbonPlacementConfig,
  terrainSampler: TerrainSurfaceSampler,
  ctx: LayerBuilderContext,
  metadata: RoadBatchFeatureMetadata,
  markingPositions?: number[],
): void {
  const rawXZ: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < chain.length; i++) {
    const [lon, lat] = chain[i];
    const p = ctx.geoTo3D(lat, lon, 0);
    rawXZ.push({ x: p.x, z: p.z });
  }
  if (rawXZ.length < 2) return;

  const isBridge = Boolean(placement.bridgeLayerFactor);
  const points = subdivideWorldPolylineOnTerrain(
    rawXZ,
    terrainSampler,
    isBridge ? 0.22 : undefined,
  );
  if (points.length < 2) return;

  const totalLen = points[points.length - 1].dist;
  const baseVertexIndex = batch.positions.length / 3;
  const startTriangle = batch.indices.length / 3;
  const halfWidth = widthWorld * 0.5;

  const prevLeftPts: THREE.Vector3[] = [];
  const prevRightPts: THREE.Vector3[] = [];
  let prevCenterY: THREE.Vector3 | null = null;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    const dirX = next.x - prev.x;
    const dirZ = next.z - prev.z;
    const dirLen = Math.hypot(dirX, dirZ);
    const nx = dirLen > 1e-8 ? dirX / dirLen : 1;
    const nz = dirLen > 1e-8 ? dirZ / dirLen : 0;

    // Perpendicular lateral vector in horizontal XZ plane
    const sideX = -nz;
    const sideZ = nx;

    const lx = p.x + sideX * halfWidth;
    const lz = p.z + sideZ * halfWidth;
    const rx = p.x - sideX * halfWidth;
    const rz = p.z - sideZ * halfWidth;

    const centerGroundY = sampleRoadTerrainY(p.x, p.z, terrainSampler, ctx, true);
    const leftGroundY = sampleRoadTerrainY(lx, lz, terrainSampler, ctx, true);
    const rightGroundY = sampleRoadTerrainY(rx, rz, terrainSampler, ctx, true);

    // Ensure midpoint across convex terrain ridges stays above center ground Y
    const ridgeGuard = Math.max(0, centerGroundY - 0.5 * (leftGroundY + rightGroundY));
    const localOffset = placement.bridgeLayerFactor
      ? computeBridgeLocalClearance(p.dist, totalLen, placement.bridgeLayerFactor)
      : placement.baseClearance;

    const ly = leftGroundY + ridgeGuard + localOffset;
    const ry = rightGroundY + ridgeGuard + localOffset;
    const cy = Math.max(centerGroundY, 0.5 * (leftGroundY + rightGroundY) + ridgeGuard) + localOffset;

    batch.positions.push(lx, ly, lz, rx, ry, rz);

    if (batch.curbPositions) {
      prevLeftPts.push(new THREE.Vector3(lx, ly + 0.015, lz));
      prevRightPts.push(new THREE.Vector3(rx, ry + 0.015, rz));
    }

    const curCenter = new THREE.Vector3(p.x, cy + 0.012, p.z);
    if (markingPositions && prevCenterY) {
      markingPositions.push(prevCenterY.x, prevCenterY.y, prevCenterY.z, curCenter.x, curCenter.y, curCenter.z);
    }
    prevCenterY = curCenter;
  }

  if (batch.curbPositions && prevLeftPts.length >= 2) {
    for (let i = 0; i < prevLeftPts.length - 1; i++) {
      const l0 = prevLeftPts[i];
      const l1 = prevLeftPts[i + 1];
      const r0 = prevRightPts[i];
      const r1 = prevRightPts[i + 1];
      batch.curbPositions.push(l0.x, l0.y, l0.z, l1.x, l1.y, l1.z);
      batch.curbPositions.push(r0.x, r0.y, r0.z, r1.x, r1.y, r1.z);
    }
  }

  const segs = points.length - 1;
  for (let i = 0; i < segs; i++) {
    const v0 = baseVertexIndex + i * 2;
    const v1 = baseVertexIndex + i * 2 + 1;
    const v2 = baseVertexIndex + (i + 1) * 2;
    const v3 = baseVertexIndex + (i + 1) * 2 + 1;
    batch.indices.push(v0, v1, v2, v1, v3, v2);
  }

  const endTriangle = batch.indices.length / 3 - 1;
  if (endTriangle >= startTriangle) {
    batch.triangleRanges.push({
      startTriangle,
      endTriangle,
      metadata,
    });
  }
}

/**
 * Binary-searches sorted triangle-range metadata on a batched road mesh using raycast faceIndex.
 */
export function resolveRoadHitByFaceIndex(
  object: THREE.Object3D | null | undefined,
  faceIndex: number | null | undefined,
): RoadBatchFeatureMetadata | null {
  if (!object || typeof faceIndex !== "number" || !Number.isInteger(faceIndex) || faceIndex < 0) {
    return null;
  }
  const ranges = object.userData?.triangleRanges as RoadBatchTriangleRange[] | undefined;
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
 * Builds the batched, clipped 3D GIS Road Network Layer from OSM urban and TNGIS regional datasets.
 * Replaces per-road meshes with grouped BufferGeometry batches while preserving selection metadata.
 */
export function buildRoadsLayer(
  ctx: LayerBuilderContext,
  options: BuildRoadsLayerOptions = {},
): RoadsBuilderResult {
  const roadsGroup = new THREE.Group();
  roadsGroup.name = "Layer_Roads";

  const osmRoadsGroup = new THREE.Group();
  osmRoadsGroup.name = "Road_Group_OSM";
  const tngisRoadsGroup = new THREE.Group();
  tngisRoadsGroup.name = "Road_Group_TNGIS";
  roadsGroup.add(osmRoadsGroup);
  roadsGroup.add(tngisRoadsGroup);

  const bounds = options.bounds ?? getTerrainCanvasBounds();
  const dedupeThresholdMeters = options.osmDedupeThresholdMeters ?? 25;
  const terrainSampler = getTerrainSurfaceSampler(ctx.terrainGrid);

  const osmDatasets: RoadGISDataset[] = [];
  const tngisDatasets: RoadGISDataset[] = [];

  [ctx.roadsDataset, ctx.urbanRoadsDataset].forEach((ds) => {
    if (!ds || !ds.features || ds.features.length === 0) return;
    const isTngis =
      ds.sourceType === "REAL" ||
      ds.features.some(
        (f) =>
          f.properties?.source === "TNGIS" ||
          Boolean(f.properties?.metadata?.object_id || f.properties?.metadata?.road_num),
      );
    if (isTngis) tngisDatasets.push(ds);
    else osmDatasets.push(ds);
  });

  const batches = new Map<string, BatchAccumulator>();
  const ensureBatch = (config: Omit<BatchAccumulator, "positions" | "indices" | "triangleRanges">) => {
    let existing = batches.get(config.key);
    if (!existing) {
      existing = {
        ...config,
        positions: [],
        indices: [],
        triangleRanges: [],
        curbPositions: config.isBridgeBatch ? [] : undefined,
      };
      batches.set(config.key, existing);
    }
    return existing;
  };

  const markingPositions: number[] = [];
  const osmChainsForDedupe: LonLat[][] = [];
  const processedOsmIds = new Set<string>();
  const processedTngisIds = new Set<string>();

  const stats: RoadsBuilderStats = {
    osmInputFeatures: 0,
    tngisInputFeatures: 0,
    renderedChains: 0,
    osmRenderedChains: 0,
    tngisRenderedChains: 0,
    clippedOutSegments: 0,
    rejectedCoordinates: 0,
    bridgeFeatures: 0,
    tunnelFeatures: 0,
    subgradeLayerFeatures: 0,
    dedupedTngisSegments: 0,
    normalDrawCalls: 0,
    specialDrawCalls: 0,
    totalDrawCalls: 0,
    categoryCounts: {},
  };

  const getChainsFromFeature = (feat: RoadGISFeature): LonLat[][] => {
    const rawLines: unknown[] =
      feat.geometry.type === "LineString"
        ? [feat.geometry.coordinates]
        : feat.geometry.type === "MultiLineString"
          ? feat.geometry.coordinates
          : [];
    const clippedAll: LonLat[][] = [];
    for (const rawLine of rawLines) {
      const res = clipPolylineToBounds(rawLine, bounds);
      stats.rejectedCoordinates += res.rejectedCoordinates;
      stats.clippedOutSegments += res.clippedOutSegments;
      clippedAll.push(...res.chains);
    }
    return clippedAll;
  };

  // 1. Process OSM urban road dataset first so TNGIS spatial dedupe can reference it
  for (const ds of osmDatasets) {
    for (const feat of ds.features) {
      if (!feat.geometry) continue;
      const fid = String(feat.properties.featureId ?? feat.properties.id ?? `osm_${stats.osmInputFeatures}`);
      if (processedOsmIds.has(fid)) continue;
      processedOsmIds.add(fid);
      stats.osmInputFeatures++;

      const chains = getChainsFromFeature(feat);
      if (chains.length === 0) continue;

      const visual = classifyRoadVisual(feat);
      const isBridge = Boolean(feat.properties.bridge);
      const isTunnel = Boolean(feat.properties.tunnel);
      const layerVal = feat.properties.layer;
      const isSubgradeLayer = !isTunnel && !isBridge && typeof layerVal === "number" && layerVal < 0;

      if (isBridge) stats.bridgeFeatures++;
      if (isTunnel) stats.tunnelFeatures++;
      if (isSubgradeLayer) stats.subgradeLayerFeatures++;
      stats.categoryCounts[visual.renderCategory] =
        (stats.categoryCounts[visual.renderCategory] || 0) + 1;

      const isSubsurface = isTunnel || isSubgradeLayer;
      let batchKey = `osm_${visual.renderCategory}`;
      let batchName = `OSM_Roads_${visual.renderCategory}`;
      let batchColor = visual.asphaltColor;
      let transparent = false;
      let opacity = 1.0;
      let depthWrite = true;
      let elevOffset = ROAD_SURFACE_CLEARANCE;
      let bridgeLayerFactor: number | undefined;
      let verticalPlacementNote =
        `Draped onto rendered Tiruppur terrain surface (+${ROAD_SURFACE_CLEARANCE.toFixed(2)} world-unit surface clearance).`;

      if (isBridge) {
        batchKey = "osm_bridges";
        batchName = "OSM_Roads_Bridges";
        batchColor = 0x64748b;
        const layerFactor = typeof layerVal === "number" && layerVal > 0 ? Math.min(layerVal, 3) : 1;
        bridgeLayerFactor = layerFactor;
        elevOffset = ROAD_SURFACE_CLEARANCE + 0.08 * layerFactor;
        verticalPlacementNote =
          `OSM bridge=yes${layerVal !== undefined ? ` (layer=${layerVal})` : ""}; approaches grounded at +${ROAD_SURFACE_CLEARANCE.toFixed(2)} and smoothly transitioned to +${elevOffset.toFixed(2)} world-unit visual deck clearance over rendered terrain (estimated visualization, not a surveyed deck elevation or bridge clearance).`;
      } else if (isSubsurface) {
        batchKey = "osm_tunnels";
        batchName = "OSM_Roads_Tunnels";
        batchColor = 0x64748b;
        transparent = true;
        opacity = 0.42;
        depthWrite = false;
        elevOffset = SUBSURFACE_SURFACE_CLEARANCE;
        verticalPlacementNote = isTunnel
          ? `OSM tunnel=yes${layerVal !== undefined ? ` (layer=${layerVal})` : ""}; rendered semi-transparent sub-grade corridor without fabricated depth.`
          : `OSM layer=${layerVal} sub-grade passage; rendered semi-transparent without fabricated depth.`;
      } else if (typeof layerVal === "number" && layerVal > 0) {
        elevOffset = ROAD_SURFACE_CLEARANCE + 0.04 * Math.min(layerVal, 3);
        verticalPlacementNote = `OSM layer=${layerVal}; slight modelled vertical separation (+${elevOffset.toFixed(2)} units).`;
      }

      const batch = ensureBatch({
        key: batchKey,
        name: batchName,
        sourceGroup: "OSM",
        isBridgeBatch: isBridge,
        isTunnelBatch: isSubsurface,
        isSpecialBatch: isBridge || isSubsurface,
        color: batchColor,
        transparent,
        opacity,
        depthWrite,
      });

      const metadata: RoadBatchFeatureMetadata = {
        featureId: fid,
        name: feat.properties.name,
        ref: feat.properties.ref,
        highway: feat.properties.highway,
        roadClass: visual.roadClassLabel,
        renderCategory: visual.renderCategory,
        source: "OpenStreetMap",
        sourceType: "OPEN_DATA",
        displayWidthMeters: visual.displayWidthMeters,
        widthProvenance: visual.widthProvenance,
        widthAssumptionNote: visual.widthAssumptionNote,
        isBridge,
        isTunnel,
        isSubgradeLayer,
        layer: layerVal,
        lanes: feat.properties.lanes,
        surface: feat.properties.surface,
        oneway: Boolean(feat.properties.oneway),
        verticalPlacementNote,
        originalProperties: feat.properties.metadata || feat.properties,
      };

      const widthWorld = visual.displayWidthMeters * WORLD_SCALE;
      const emitMarkings =
        !isSubsurface && visual.markingColor !== null && visual.renderCategory !== "collector"
          ? markingPositions
          : visual.markingColor !== null && visual.roadClassLabel === "secondary" && !isSubsurface
            ? markingPositions
            : undefined;

      for (const chain of chains) {
        osmChainsForDedupe.push(chain);
        appendRibbonToBatch(
          batch,
          chain,
          widthWorld,
          { baseClearance: elevOffset, bridgeLayerFactor },
          terrainSampler,
          ctx,
          metadata,
          emitMarkings,
        );
        stats.renderedChains++;
        stats.osmRenderedChains++;
      }
    }
  }

  // 2. Process TNGIS regional roads (clipped & deduplicated against OSM urban network)
  for (const ds of tngisDatasets) {
    for (const feat of ds.features) {
      if (!feat.geometry) continue;
      const fid = String(
        feat.properties.id ?? feat.properties.featureId ?? `tngis_${stats.tngisInputFeatures}`,
      );
      if (processedTngisIds.has(fid)) continue;
      processedTngisIds.add(fid);
      stats.tngisInputFeatures++;

      const clippedChains = getChainsFromFeature(feat);
      if (clippedChains.length === 0) continue;

      const { retainedChains, dedupedSegments } = deduplicateRegionalChains(
        clippedChains,
        osmChainsForDedupe,
        dedupeThresholdMeters,
      );
      stats.dedupedTngisSegments += dedupedSegments;
      if (retainedChains.length === 0) continue;

      const visual = classifyRoadVisual({
        ...feat,
        properties: { ...feat.properties, source: "TNGIS", roadClass: "regional_mdr" },
      });
      stats.categoryCounts.regional = (stats.categoryCounts.regional || 0) + 1;

      const batch = ensureBatch({
        key: "tngis_regional",
        name: "TNGIS_Roads_Regional",
        sourceGroup: "TNGIS",
        isBridgeBatch: false,
        isTunnelBatch: false,
        isSpecialBatch: false,
        color: visual.asphaltColor,
        transparent: false,
        opacity: 1.0,
        depthWrite: true,
      });

      const metadata: RoadBatchFeatureMetadata = {
        featureId: fid,
        name: feat.properties.name,
        ref: feat.properties.ref,
        highway: undefined,
        roadClass: "regional_mdr",
        renderCategory: "regional",
        source: "TNGIS",
        sourceType: "REAL",
        displayWidthMeters: visual.displayWidthMeters,
        widthProvenance: visual.widthProvenance,
        widthAssumptionNote:
          `TNGIS regional MDR connector (${feat.properties.ref || "MDR"}); ${visual.widthAssumptionNote}`,
        isBridge: false,
        isTunnel: false,
        isSubgradeLayer: false,
        layer: undefined,
        lanes: undefined,
        surface: undefined,
        oneway: false,
        verticalPlacementNote:
          `Draped onto rendered Tiruppur terrain surface (+${TNGIS_SURFACE_CLEARANCE.toFixed(3)} world-unit regional clearance).`,
        originalProperties: feat.properties.metadata || feat.properties,
      };

      const widthWorld = visual.displayWidthMeters * WORLD_SCALE;
      for (const chain of retainedChains) {
        appendRibbonToBatch(
          batch,
          chain,
          widthWorld,
          { baseClearance: TNGIS_SURFACE_CLEARANCE },
          terrainSampler,
          ctx,
          metadata,
        );
        stats.renderedChains++;
        stats.tngisRenderedChains++;
      }
    }
  }

  // 3. Emit Final Grouped Meshes & Batched LineSegments
  for (const batch of batches.values()) {
    if (batch.indices.length === 0) continue;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(batch.positions, 3));
    geo.setIndex(batch.indices);
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color: batch.color,
      roughness: batch.isBridgeBatch ? 0.65 : 0.85,
      metalness: batch.isBridgeBatch ? 0.08 : 0.04,
      side: THREE.DoubleSide,
      transparent: batch.transparent,
      opacity: batch.opacity,
      depthWrite: batch.depthWrite,
      polygonOffset: true,
      polygonOffsetFactor: batch.isBridgeBatch ? -2.0 : batch.isTunnelBatch ? -0.5 : -1.0,
      polygonOffsetUnits: batch.isBridgeBatch ? -2.0 : -1.0,
    });
    mat.userData = {
      baseTransparent: batch.transparent,
      baseOpacity: batch.opacity,
      isTunnelMaterial: batch.isTunnelBatch,
    };

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = batch.name;
    mesh.userData = {
      type: "road",
      isGisFeature: true,
      isBatchedRoad: true,
      sourceGroup: batch.sourceGroup,
      isBridgeBatch: batch.isBridgeBatch,
      isTunnelBatch: batch.isTunnelBatch,
      triangleRanges: batch.triangleRanges,
    };

    if (batch.sourceGroup === "TNGIS") tngisRoadsGroup.add(mesh);
    else osmRoadsGroup.add(mesh);
    ctx.interactiveObjects.push(mesh);

    if (batch.isSpecialBatch) stats.specialDrawCalls++;
    else stats.normalDrawCalls++;

    // Bridge edge parapets / curbs (1 decorative LineSegments draw call)
    if (batch.curbPositions && batch.curbPositions.length >= 6) {
      const curbGeo = new THREE.BufferGeometry();
      curbGeo.setAttribute("position", new THREE.Float32BufferAttribute(batch.curbPositions, 3));
      const curbMat = new THREE.LineBasicMaterial({
        color: 0x1e293b,
        transparent: true,
        opacity: 0.78,
      });
      curbMat.userData = { baseTransparent: true, baseOpacity: 0.78 };
      const curbLines = new THREE.LineSegments(curbGeo, curbMat);
      curbLines.name = `${batch.name}_Curbs`;
      osmRoadsGroup.add(curbLines);
      stats.specialDrawCalls++;
    }
  }

  // Batched Arterial Centerline Markings (1 decorative LineSegments draw call)
  if (markingPositions.length >= 6) {
    const markingGeo = new THREE.BufferGeometry();
    markingGeo.setAttribute("position", new THREE.Float32BufferAttribute(markingPositions, 3));
    const markingMat = new THREE.LineBasicMaterial({
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.55,
    });
    markingMat.userData = { baseTransparent: true, baseOpacity: 0.55 };
    const markingLines = new THREE.LineSegments(markingGeo, markingMat);
    markingLines.name = "OSM_Roads_Arterial_Markings";
    osmRoadsGroup.add(markingLines);
    stats.normalDrawCalls++;
  }

  stats.totalDrawCalls = stats.normalDrawCalls + stats.specialDrawCalls;
  const featureCount = stats.osmInputFeatures + stats.tngisInputFeatures;

  return {
    roadsGroup,
    osmRoadsGroup,
    tngisRoadsGroup,
    isGisLoaded: stats.renderedChains > 0,
    featureCount,
    stats,
  };
}
