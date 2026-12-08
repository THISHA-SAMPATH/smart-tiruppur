import * as THREE from "three";
import { GeographicBounds, TerrainGrid, TerrainSourceType, LayerBuilderContext } from "./types";
import {
  elevationMetersToWorldY,
  getVerticalExaggeration,
  sampleProceduralElevationMeters,
  sampleTerrainGridMeters,
  sampleTiruppurElevation,
  vector3DToGeo,
} from "../geo/projection";

export const TERRAIN_PLANE_WIDTH = 140;
export const TERRAIN_PLANE_DEPTH = 140;
export const TERRAIN_PLANE_SEGMENTS = 120;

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
  segments: number;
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

const samplerCache = new WeakMap<TerrainGrid, Map<number, TerrainSurfaceSampler>>();

/**
 * Builds (and caches by TerrainGrid + verticalExaggeration) a sampler matching
 * the exact 120x120 PlaneGeometry triangle topology and winding used by buildTerrainLayer().
 */
export function createTerrainSurfaceSampler(
  grid?: TerrainGrid | null,
  verticalExaggeration: number = getVerticalExaggeration(),
): TerrainSurfaceSampler {
  const activeGrid = grid || createProceduralTerrainGrid();
  const stride = TERRAIN_PLANE_SEGMENTS + 1;
  const vertexCount = stride * stride;
  const vertexWorldY = new Float32Array(vertexCount);
  const vertexValid = new Uint8Array(vertexCount);

  const halfW = TERRAIN_PLANE_WIDTH * 0.5;
  const halfD = TERRAIN_PLANE_DEPTH * 0.5;
  const stepX = TERRAIN_PLANE_WIDTH / TERRAIN_PLANE_SEGMENTS;
  const stepZ = TERRAIN_PLANE_DEPTH / TERRAIN_PLANE_SEGMENTS;

  const fallbackVoidY =
    activeGrid.sourceType === "REAL"
      ? elevationMetersToWorldY(activeGrid.minElevation, verticalExaggeration)
      : 0;
  let nodataVertexCount = 0;

  for (let iz = 0; iz <= TERRAIN_PLANE_SEGMENTS; iz++) {
    const z = -halfD + iz * stepZ;
    for (let ix = 0; ix <= TERRAIN_PLANE_SEGMENTS; ix++) {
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

    const ix = Math.min(TERRAIN_PLANE_SEGMENTS - 1, Math.max(0, Math.floor(fx)));
    const iz = Math.min(TERRAIN_PLANE_SEGMENTS - 1, Math.max(0, Math.floor(fz)));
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
    segments: TERRAIN_PLANE_SEGMENTS,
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
): TerrainSurfaceSampler {
  if (!grid) {
    return createTerrainSurfaceSampler(null, verticalExaggeration);
  }
  const roundedExag = Math.round(verticalExaggeration * 1e6) / 1e6;
  let byExag = samplerCache.get(grid);
  if (!byExag) {
    byExag = new Map();
    samplerCache.set(grid, byExag);
  }
  let cached = byExag.get(roundedExag);
  if (!cached) {
    cached = createTerrainSurfaceSampler(grid, verticalExaggeration);
    byExag.set(roundedExag, cached);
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

/**
 * Builds the 3D DEM Terrain mesh (contours disabled until DEM-extracted isolines exist).
 */
export function buildTerrainLayer(ctx: LayerBuilderContext): TerrainBuilderResult {
  const terrainGroup = new THREE.Group();
  terrainGroup.name = "Layer_Terrain";

  const contourGroup = new THREE.Group();
  contourGroup.name = "Layer_Contours";

  const activeGrid = ctx.terrainGrid || createProceduralTerrainGrid();
  const verticalExaggeration = getVerticalExaggeration();
  const sampler = getTerrainSurfaceSampler(activeGrid, verticalExaggeration);

  const geometry = new THREE.PlaneGeometry(
    TERRAIN_PLANE_WIDTH,
    TERRAIN_PLANE_DEPTH,
    TERRAIN_PLANE_SEGMENTS,
    TERRAIN_PLANE_SEGMENTS,
  );
  geometry.rotateX(-Math.PI / 2);

  const posAttr = geometry.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    posAttr.setY(i, sampler.vertexWorldY[i]);
  }
  geometry.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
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
