import * as THREE from "three";
import { GeographicBounds, TerrainGrid, TerrainSourceType, LayerBuilderContext } from "./types";
import {
  elevationMetersToWorldY,
  getVerticalExaggeration,
  METERS_PER_DEG_LAT,
  METERS_PER_DEG_LON,
  sampleProceduralElevationMeters,
  sampleTerrainGridMeters,
  sampleTiruppurElevation,
  vector3DToGeo,
  WORLD_SCALE,
} from "../geo/projection";

export const TERRAIN_PLANE_WIDTH = 140;
export const TERRAIN_PLANE_DEPTH = 140;
/** Procedural fallback mesh segments; REAL grids resolve independently from source spacing. */
export const TERRAIN_PLANE_SEGMENTS = 120;
export const MAX_TERRAIN_SOURCE_ALIGNED_SEGMENTS = 512;

export interface TerrainMeshResolution {
  segmentsX: number;
  segmentsZ: number;
}

/**
 * Resolve a bounded mesh density from the input raster sample spacing.
 * This does not add source detail: mesh vertices interpolate the existing grid.
 */
export function resolveTerrainMeshResolution(
  grid?: TerrainGrid | null,
): TerrainMeshResolution {
  if (!grid || grid.sourceType !== "REAL" || grid.width < 2 || grid.height < 2) {
    return { segmentsX: TERRAIN_PLANE_SEGMENTS, segmentsZ: TERRAIN_PLANE_SEGMENTS };
  }

  const sampleSpacingX =
    ((grid.bounds.maxLon - grid.bounds.minLon) / (grid.width - 1)) * METERS_PER_DEG_LON;
  const sampleSpacingZ =
    ((grid.bounds.maxLat - grid.bounds.minLat) / (grid.height - 1)) * METERS_PER_DEG_LAT;
  const canvasWidthMeters = TERRAIN_PLANE_WIDTH / WORLD_SCALE;
  const canvasDepthMeters = TERRAIN_PLANE_DEPTH / WORLD_SCALE;

  const resolveAxisSegments = (canvasMeters: number, sourceSpacingMeters: number, max: number) => {
    if (!Number.isFinite(sourceSpacingMeters) || sourceSpacingMeters <= 0) return TERRAIN_PLANE_SEGMENTS;
    const estimatedSegments = Math.max(1, canvasMeters / sourceSpacingMeters);
    // Even interval counts keep the projected city origin on a mesh vertex.
    const sourceMatchedSegments =
      estimatedSegments < 1.5 ? 1 : Math.max(2, Math.round(estimatedSegments / 2) * 2);
    // Preserve a smooth minimum for coarse test/fallback grids; mesh interpolation
    // is disclosed as interpolation and does not increase the source resolution.
    return Math.min(
      MAX_TERRAIN_SOURCE_ALIGNED_SEGMENTS,
      Math.max(TERRAIN_PLANE_SEGMENTS, Math.min(max, sourceMatchedSegments)),
    );
  };

  return {
    segmentsX: resolveAxisSegments(canvasWidthMeters, sampleSpacingX, grid.width - 1),
    segmentsZ: resolveAxisSegments(canvasDepthMeters, sampleSpacingZ, grid.height - 1),
  };
}

export function getTerrainCanvasBounds(): GeographicBounds {
  const sw = vector3DToGeo(-TERRAIN_PLANE_WIDTH / 2, TERRAIN_PLANE_DEPTH / 2);
  const ne = vector3DToGeo(TERRAIN_PLANE_WIDTH / 2, -TERRAIN_PLANE_DEPTH / 2);
  return {
    minLat: sw.lat,
    maxLat: ne.lat,
    minLon: sw.lon,
    maxLon: ne.lon,
  };
}

export interface TerrainSurfaceSampler {
  width: number;
  depth: number;
  segmentsX: number;
  segmentsZ: number;
  verticalExaggeration: number;
  sourceType: TerrainSourceType;
  vertexWorldY: Float32Array;
  vertexValid: Uint8Array;
  nodataVertexCount: number;
  /**
   * Interpolates exact rendered terrain triangle elevation at world (x, z).
   * Returns null if outside canvas bounds or inside a NoData triangle.
   */
  sampleWorldY: (x: number, z: number) => number | null;
}

const samplerCache = new WeakMap<TerrainGrid, Map<string, TerrainSurfaceSampler>>();

/**
 * Builds the exact triangle-surface sampler used by buildTerrainLayer(). REAL raster
 * grids use source-spacing-matched horizontal/vertical segment counts; fallback uses 120x120.
 */
export function createTerrainSurfaceSampler(
  grid?: TerrainGrid | null,
  verticalExaggeration: number = getVerticalExaggeration(),
  resolution?: TerrainMeshResolution,
): TerrainSurfaceSampler {
  const activeGrid = grid || createProceduralTerrainGrid();
  const { segmentsX, segmentsZ } = resolution ?? resolveTerrainMeshResolution(activeGrid);
  const stride = segmentsX + 1;
  const vertexCount = stride * (segmentsZ + 1);
  const vertexWorldY = new Float32Array(vertexCount);
  const vertexValid = new Uint8Array(vertexCount);

  const halfW = TERRAIN_PLANE_WIDTH * 0.5;
  const halfD = TERRAIN_PLANE_DEPTH * 0.5;
  const stepX = TERRAIN_PLANE_WIDTH / segmentsX;
  const stepZ = TERRAIN_PLANE_DEPTH / segmentsZ;

  const fallbackVoidY =
    activeGrid.sourceType === "REAL"
      ? elevationMetersToWorldY(activeGrid.minElevation, verticalExaggeration)
      : 0;
  let nodataVertexCount = 0;

  for (let iz = 0; iz <= segmentsZ; iz++) {
    const z = -halfD + iz * stepZ;
    for (let ix = 0; ix <= segmentsX; ix++) {
      const x = -halfW + ix * stepX;
      const idx = iz * stride + ix;
      const { lat, lon } = vector3DToGeo(x, z);

      if (activeGrid.sourceType === "REAL") {
        const realMeters = sampleTerrainGridMeters(lat, lon, activeGrid);
        if (realMeters === null) {
          nodataVertexCount++;
          vertexValid[idx] = 0;
          vertexWorldY[idx] = fallbackVoidY;
        } else {
          vertexValid[idx] = 1;
          vertexWorldY[idx] = elevationMetersToWorldY(realMeters, verticalExaggeration);
        }
      } else {
        vertexValid[idx] = 1;
        vertexWorldY[idx] = sampleGridElevation(lat, lon, activeGrid, verticalExaggeration);
      }
    }
  }

  const sampleWorldY = (x: number, z: number): number | null => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    // Reject coordinates outside rendered 140x140 canvas instead of silently extrapolating.
    if (
      x < -halfW - 1e-9 ||
      x > halfW + 1e-9 ||
      z < -halfD - 1e-9 ||
      z > halfD + 1e-9
    ) {
      return null;
    }

    const cx = Math.min(halfW, Math.max(-halfW, x));
    const cz = Math.min(halfD, Math.max(-halfD, z));
    const fx = (cx + halfW) / stepX;
    const fz = (cz + halfD) / stepZ;

    const ix = Math.min(segmentsX - 1, Math.max(0, Math.floor(fx)));
    const iz = Math.min(segmentsZ - 1, Math.max(0, Math.floor(fz)));
    const u = Math.min(1, Math.max(0, fx - ix));
    const v = Math.min(1, Math.max(0, fz - iz));

    const ia = iz * stride + ix;
    const ib = (iz + 1) * stride + ix;
    const ic = (iz + 1) * stride + (ix + 1);
    const id = iz * stride + (ix + 1);

    if (!vertexValid[ib] || !vertexValid[id]) return null;
    const yb = vertexWorldY[ib];
    const yd = vertexWorldY[id];

    if (u + v <= 1) {
      if (!vertexValid[ia]) return null;
      const ya = vertexWorldY[ia];
      return ya + u * (yd - ya) + v * (yb - ya);
    }

    if (!vertexValid[ic]) return null;
    const yc = vertexWorldY[ic];
    return yc + (1 - u) * (yb - yc) + (1 - v) * (yd - yc);
  };

  return {
    width: TERRAIN_PLANE_WIDTH,
    depth: TERRAIN_PLANE_DEPTH,
    segmentsX,
    segmentsZ,
    verticalExaggeration,
    sourceType: activeGrid.sourceType,
    vertexWorldY,
    vertexValid,
    nodataVertexCount,
    sampleWorldY,
  };
}

export function getTerrainSurfaceSampler(
  grid?: TerrainGrid | null,
  verticalExaggeration: number = getVerticalExaggeration(),
  resolution?: TerrainMeshResolution,
): TerrainSurfaceSampler {
  if (!grid) {
    return createTerrainSurfaceSampler(null, verticalExaggeration, resolution);
  }
  const roundedExag = Math.round(verticalExaggeration * 1e6) / 1e6;
  const resolved = resolution ?? resolveTerrainMeshResolution(grid);
  const cacheKey = `${roundedExag}:${resolved.segmentsX}:${resolved.segmentsZ}`;
  let byExag = samplerCache.get(grid);
  if (!byExag) {
    byExag = new Map();
    samplerCache.set(grid, byExag);
  }
  let cached = byExag.get(cacheKey);
  if (!cached) {
    cached = createTerrainSurfaceSampler(grid, verticalExaggeration, resolved);
    byExag.set(cacheKey, cached);
  }
  return cached;
}

/**
 * Shared triangle-accurate rendered terrain height lookup for all Digital Twin layers.
 * Returns null when out of bounds or on a NoData cell in a REAL DEM grid.
 */
export function sampleRenderedTerrainSurfaceY(
  x: number,
  z: number,
  ctx: Pick<LayerBuilderContext, "terrainGrid">,
  verticalExaggeration: number = getVerticalExaggeration(),
): number | null {
  return getTerrainSurfaceSampler(ctx.terrainGrid, verticalExaggeration).sampleWorldY(x, z);
}

export interface TerrainBuilderResult {
  terrainGroup: THREE.Group;
  contourGroup: THREE.Group;
  terrainMesh: THREE.Mesh;
  terrainGrid: TerrainGrid;
  sourceType: TerrainSourceType;
  nodataVertexCount: number;
}

/**
 * Creates a procedural fallback TerrainGrid (elevations stored in meters ASL) for Tiruppur.
 * Ensures data interface compliance even when real raster DEM is not yet loaded.
 */
export function createProceduralTerrainGrid(
  width = 120,
  height = 120,
  bounds = {
    minLat: 11.00,
    maxLat: 11.22,
    minLon: 77.20,
    maxLon: 77.55,
  }
): TerrainGrid {
  const count = width * height;
  const elevations = new Float32Array(count);
  let minElev = Infinity;
  let maxElev = -Infinity;

  for (let r = 0; r < height; r++) {
    const lat = bounds.maxLat - (r / (height - 1)) * (bounds.maxLat - bounds.minLat);
    for (let c = 0; c < width; c++) {
      const lon = bounds.minLon + (c / (width - 1)) * (bounds.maxLon - bounds.minLon);
      const idx = r * width + c;
      const elevMeters = sampleProceduralElevationMeters(lat, lon);
      elevations[idx] = elevMeters;
      if (elevMeters < minElev) minElev = elevMeters;
      if (elevMeters > maxElev) maxElev = elevMeters;
    }
  }

  return {
    width,
    height,
    elevations,
    minElevation: minElev,
    maxElevation: maxElev,
    bounds,
    sourceType: "PROCEDURAL_FALLBACK",
    datasetName: "Tiruppur Synthetic Topographic Model (Fallback, m ASL)",
  };
}

/**
 * Sample elevation in Three.js world Y units from a TerrainGrid (meters ASL)
 * or fallback to the centralized projection elevation sampler.
 */
export function sampleGridElevation(
  lat: number,
  lon: number,
  grid?: TerrainGrid | null,
  verticalExaggeration: number = getVerticalExaggeration(),
): number {
  const gridMeters = sampleTerrainGridMeters(lat, lon, grid);
  if (gridMeters !== null) {
    return elevationMetersToWorldY(gridMeters, verticalExaggeration);
  }

  return sampleTiruppurElevation(lat, lon, verticalExaggeration);
}

/** Low to high ground. Light enough for risk fills, roads and labels to stay readable on top. */
export const ELEVATION_TINT_STOPS: ReadonlyArray<[fraction: number, hex: number]> = [
  [0, 0xcfe3c4],
  [0.25, 0xe4edcf],
  [0.5, 0xf8f3e1],
  [0.75, 0xf3e0c4],
  [1, 0xdcb898],
];
/** Hills above this height share the top colour, so the city's gentle relief stays visible. */
export const ELEVATION_TINT_TOP_METERS = 430;

function buildElevationTint(sampler: TerrainSurfaceSampler, grid: TerrainGrid): THREE.BufferAttribute {
  const low = elevationMetersToWorldY(grid.minElevation, sampler.verticalExaggeration);
  const high = elevationMetersToWorldY(
    Math.max(grid.minElevation + 1, Math.min(grid.maxElevation, ELEVATION_TINT_TOP_METERS)),
    sampler.verticalExaggeration,
  );
  const stops = ELEVATION_TINT_STOPS.map(([at, hex]) => ({ at, color: new THREE.Color(hex) }));
  // Bytes, not floats: the source-matched mesh has a strict memory budget.
  const colors = new Uint8Array(sampler.vertexWorldY.length * 4);
  const color = new THREE.Color();
  for (let i = 0; i < sampler.vertexWorldY.length; i++) {
    const t = Math.min(1, Math.max(0, (sampler.vertexWorldY[i] - low) / (high - low)));
    let k = 1;
    while (k < stops.length - 1 && t > stops[k].at) k++;
    color
      .copy(stops[k - 1].color)
      .lerp(stops[k].color, (t - stops[k - 1].at) / (stops[k].at - stops[k - 1].at));
    colors.set([Math.round(color.r * 255), Math.round(color.g * 255), Math.round(color.b * 255), 255], i * 4);
  }
  return new THREE.BufferAttribute(colors, 4, true);
}

/**
 * Builds the 3D DEM Terrain mesh (contours disabled until DEM-extracted isolines exist).
 */
export function buildTerrainLayer(
  ctx: LayerBuilderContext,
  resolution?: TerrainMeshResolution,
): TerrainBuilderResult {
  const terrainGroup = new THREE.Group();
  terrainGroup.name = "Layer_Terrain";

  const contourGroup = new THREE.Group();
  contourGroup.name = "Layer_Contours";

  const activeGrid = ctx.terrainGrid || createProceduralTerrainGrid();
  const verticalExaggeration = getVerticalExaggeration();
  const sampler = getTerrainSurfaceSampler(activeGrid, verticalExaggeration, resolution);

  const geometry = new THREE.PlaneGeometry(
    TERRAIN_PLANE_WIDTH,
    TERRAIN_PLANE_DEPTH,
    sampler.segmentsX,
    sampler.segmentsZ,
  );
  geometry.rotateX(-Math.PI / 2);

  const posAttr = geometry.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    posAttr.setY(i, sampler.vertexWorldY[i]);
  }

  // Do not render terrain triangles that touch NoData. A finite placeholder Y keeps
  // BufferGeometry valid, while removing those faces prevents a false surface patch.
  const sourceIndex = geometry.index;
  if (sourceIndex && sampler.nodataVertexCount > 0) {
    const validIndices: number[] = [];
    for (let i = 0; i < sourceIndex.count; i += 3) {
      const a = sourceIndex.getX(i);
      const b = sourceIndex.getX(i + 1);
      const c = sourceIndex.getX(i + 2);
      if (sampler.vertexValid[a] && sampler.vertexValid[b] && sampler.vertexValid[c]) {
        validIndices.push(a, b, c);
      }
    }
    geometry.setIndex(validIndices);
  }
  geometry.computeVertexNormals();

  // Height tint for the real DEM only; the procedural fallback stays plain so it is not read as data.
  const tinted = activeGrid.sourceType === "REAL";
  if (tinted) geometry.setAttribute("color", buildElevationTint(sampler, activeGrid));

  const terrainMat = new THREE.MeshStandardMaterial({
    color: tinted ? 0xffffff : 0xf1f5f9,
    vertexColors: tinted,
    roughness: 0.85,
    metalness: 0.02,
    flatShading: false,
  });
  const terrainMesh = new THREE.Mesh(geometry, terrainMat);
  terrainMesh.castShadow = true;
  terrainMesh.receiveShadow = true;
  terrainMesh.name = "Terrain_Surface_Mesh";
  terrainMesh.userData = {
    type: "terrain",
    sourceType: activeGrid.sourceType,
    datasetName: activeGrid.datasetName,
    nodataVertexCount: sampler.nodataVertexCount,
    terrainResolution: {
      segmentsX: sampler.segmentsX,
      segmentsZ: sampler.segmentsZ,
      vertexCount: posAttr.count,
      triangleCount: (geometry.index?.count ?? 0) / 3,
      realSourceSpacingMeters:
        activeGrid.sourceType === "REAL"
          ? {
              eastWest:
                ((activeGrid.bounds.maxLon - activeGrid.bounds.minLon) / (activeGrid.width - 1)) *
                METERS_PER_DEG_LON,
              northSouth:
                ((activeGrid.bounds.maxLat - activeGrid.bounds.minLat) / (activeGrid.height - 1)) *
                METERS_PER_DEG_LAT,
            }
          : null,
      meshSpacingWorldUnits: {
        eastWest: TERRAIN_PLANE_WIDTH / sampler.segmentsX,
        northSouth: TERRAIN_PLANE_DEPTH / sampler.segmentsZ,
      },
      interpolationAddsNoSourceResolution: true,
    },
  };

  terrainGroup.add(terrainMesh);
  ctx.interactiveObjects.push(terrainMesh);

  // Genuine terrain-derived contour lines are not yet extracted from the DEM;
  // leave contourGroup empty rather than rendering synthetic concentric target rings.

  return {
    terrainGroup,
    contourGroup,
    terrainMesh,
    terrainGrid: activeGrid,
    sourceType: activeGrid.sourceType,
    nodataVertexCount: sampler.nodataVertexCount,
  };
}
