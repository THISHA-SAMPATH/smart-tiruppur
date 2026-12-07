import * as THREE from "three";
import {
  elevationMetersToWorldY,
  getVerticalExaggeration,
  sampleTerrainGridMeters,
  WORLD_SCALE,
} from "../geo/projection";
import { clipPolylineToBounds } from "./roads";
import { getTerrainCanvasBounds } from "./terrain";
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

export interface SimulatedTransportParticle {
  instanceIndex: number;
  connection: IndustrialOutfallConnection;
  phase: number;
}

export interface SimulatedSourceTransportResult {
  group: THREE.Group;
  instancedMesh: THREE.InstancedMesh | null;
  particles: SimulatedTransportParticle[];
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
 * Subdivides straight segments slightly (~0.0008 deg ~ 90 m DEM cell spacing) so ribbon
 * surface heights conform smoothly to DEM cells without laterally distorting source centerlines.
 */
function densifyAlongPolyline(chain: LonLat[], maxStepDeg = 0.0008): LonLat[] {
  if (chain.length < 2) return chain;
  const out: LonLat[] = [chain[0]];
  for (let i = 0; i < chain.length - 1; i++) {
    const a = chain[i];
    const b = chain[i + 1];
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(dist / maxStepDeg));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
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

function sampleHydroSurfaceWorldY(
  lat: number,
  lon: number,
  worldX: number,
  worldZ: number,
  ctx: LayerBuilderContext,
  elevOffset: number,
): number | null {
  if (ctx.terrainGrid && ctx.terrainGrid.sourceType === "REAL") {
    const meters = sampleTerrainGridMeters(lat, lon, ctx.terrainGrid);
    if (meters === null) return null;
    const demY = elevationMetersToWorldY(meters, getVerticalExaggeration());
    const meshTriY = sampleRenderedTerrainTriangleWorldY(worldX, worldZ, ctx);
    const baseSurfaceY = meshTriY !== null ? Math.max(demY, meshTriY) : demY;
    return baseSurfaceY + elevOffset;
  }
  return ctx.sampleElevation(lat, lon) + elevOffset;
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
  ctx: LayerBuilderContext,
  metadata: HydrologyFeatureMetadata,
): { unavailableDemVertices: number; segmentsAppended: number } {
  const dense = densifyAlongPolyline(rawChain, 0.0008);
  if (dense.length < 2) return { unavailableDemVertices: 0, segmentsAppended: 0 };

  const halfWidthWorld = widthMeters * WORLD_SCALE * 0.5;
  const xzPoints: THREE.Vector3[] = [];
  for (let i = 0; i < dense.length; i++) {
    const [lon, lat] = dense[i];
    const p = ctx.geoTo3D(lat, lon, 0);
    xzPoints.push(p);
  }

  // Compute left/right/center world Y explicitly; break strip cleanly on unavailable DEM cells.
  interface SampledCrossSection {
    lx: number;
    ly: number;
    lz: number;
    rx: number;
    ry: number;
    rz: number;
    cx: number;
    cy: number;
    cz: number;
  }

  let unavailableDemVertices = 0;
  let segmentsAppended = 0;
  let currentStrip: SampledCrossSection[] = [];

  const flushStrip = () => {
    if (currentStrip.length < 2) {
      currentStrip = [];
      return;
    }

    const baseVertexIndex = batch.positions.length / 3;
    const startTriangle = batch.indices.length / 3;

    for (let i = 0; i < currentStrip.length; i++) {
      const s = currentStrip[i];
      batch.positions.push(s.lx, s.ly, s.lz, s.rx, s.ry, s.rz);
      if (i > 0) {
        const prev = currentStrip[i - 1];
        batch.centerlinePositions.push(
          prev.cx,
          prev.cy + 0.008,
          prev.cz,
          s.cx,
          s.cy + 0.008,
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

    const centerGeo = ctx.vector3DToGeo(p.x, p.z);
    const leftGeo = ctx.vector3DToGeo(lx, lz);
    const rightGeo = ctx.vector3DToGeo(rx, rz);

    const cy = sampleHydroSurfaceWorldY(centerGeo.lat, centerGeo.lon, p.x, p.z, ctx, RIVER_SURFACE_ELEV_OFFSET);
    const ly = sampleHydroSurfaceWorldY(leftGeo.lat, leftGeo.lon, lx, lz, ctx, RIVER_SURFACE_ELEV_OFFSET);
    const ry = sampleHydroSurfaceWorldY(rightGeo.lat, rightGeo.lon, rx, rz, ctx, RIVER_SURFACE_ELEV_OFFSET);

    if (cy === null || ly === null || ry === null) {
      unavailableDemVertices++;
      flushStrip();
      continue;
    }

    currentStrip.push({ lx, ly, lz, rx, ry, rz, cx: p.x, cy, cz: p.z });
  }

  flushStrip();
  return { unavailableDemVertices, segmentsAppended };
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
          `Aligned to Copernicus GLO-30 DSM (~92.5 m radar surface model, +${RIVER_SURFACE_ELEV_OFFSET} world-unit clearance), not bare-earth river-bed elevation.`,
        waterSurfaceNote:
          "Water surface is a static modelled visualization along mapped OSM centerlines.",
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
          ctx,
          metadata,
        );
        stats.unavailableDemVertices += appendRes.unavailableDemVertices;
        if (appendRes.segmentsAppended > 0) {
          stats.retainedChains++;
        }

        // Select the primary clipped in-canvas Noyyal curve for downstream outfall/sensor snapping
        if (isRiverFeature) {
          const isPrimaryCandidate = featureId === "63609216" || (mainNoyyalCurvePoints.length === 0 && isMainNoyyal);
          if (isPrimaryCandidate || (mainNoyyalCurvePoints.length === 0 && chain.length > longestRiverChainLen)) {
            longestRiverChainLen = chain.length;
            mainNoyyalCurvePoints = chain.map(([lon, lat]) =>
              ctx.geoTo3D(lat, lon, RIVER_SURFACE_ELEV_OFFSET),
            );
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

  // Fallback synthetic curve kept strictly inside canvas bounds when no valid GIS hydrology is provided
  let activeRiverCurve: THREE.CatmullRomCurve3;
  if (mainNoyyalCurvePoints.length >= 2) {
    activeRiverCurve = new THREE.CatmullRomCurve3(mainNoyyalCurvePoints);
  } else {
    const fallbackPoints: THREE.Vector3[] = [];
    const lonStart = Math.max(bounds.minLon, 77.22);
    const lonEnd = Math.min(bounds.maxLon, 77.50);
    for (let l = lonStart; l <= lonEnd; l += 0.015) {
      const lat = 11.108 + 0.008 * Math.sin((l - 77.25) * 12);
      if (lat >= bounds.minLat && lat <= bounds.maxLat) {
        fallbackPoints.push(ctx.geoTo3D(lat, l, RIVER_SURFACE_ELEV_OFFSET));
      }
    }
    activeRiverCurve = new THREE.CatmullRomCurve3(
      fallbackPoints.length >= 2
        ? fallbackPoints
        : [ctx.geoTo3D(11.1085, lonStart, RIVER_SURFACE_ELEV_OFFSET), ctx.geoTo3D(11.1085, lonEnd, RIVER_SURFACE_ELEV_OFFSET)],
    );
  }

  stats.totalDrawCalls = stats.riverDrawCalls + stats.drainageDrawCalls + stats.centerlineDrawCalls;

  return {
    riverGroup,
    drainageGroup,
    riverFlowArrowsGroup,
    pollutionPlumeGroup,
    riverCurve: activeRiverCurve,
    flowParticles: [],
    plumeParticles: [],
    isGisLoaded,
    centerlines,
    stats,
  };
}

/**
 * Creates a simulated source-to-river transport visualization. It uses relative
 * synthetic source strength only; this is not a calibrated dispersion model.
 */
export function buildSimulatedSourceTransport(
  connections: IndustrialOutfallConnection[],
): SimulatedSourceTransportResult {
  const group = new THREE.Group();
  group.name = "Layer_Simulated_Pollution_Transport";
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

  const geometry = new THREE.SphereGeometry(0.18, 8, 8);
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
    label: "SIMULATED SOURCE-TO-RIVER TRANSPORT VISUALIZATION",
  };

  const dummy = new THREE.Object3D();
  const lowColor = new THREE.Color(0xf97316);
  const highColor = new THREE.Color(0xb91c1c);
  const tempColor = new THREE.Color();
  const particles: SimulatedTransportParticle[] = [];

  for (let i = 0; i < specs.length; i++) {
    const { connection, phase } = specs[i];
    dummy.position.copy(connection.outfallPosition);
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
