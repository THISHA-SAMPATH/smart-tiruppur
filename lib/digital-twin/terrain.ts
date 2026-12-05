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
 * Builds the 3D DEM Terrain mesh and GIS Contour Rings
 */
export function buildTerrainLayer(ctx: LayerBuilderContext): TerrainBuilderResult {
  const terrainGroup = new THREE.Group();
  terrainGroup.name = "Layer_Terrain";

  const contourGroup = new THREE.Group();
  contourGroup.name = "Layer_Contours";

  const activeGrid = ctx.terrainGrid || createProceduralTerrainGrid();
  const verticalExaggeration = getVerticalExaggeration();

  const geometry = new THREE.PlaneGeometry(
    TERRAIN_PLANE_WIDTH,
    TERRAIN_PLANE_DEPTH,
    TERRAIN_PLANE_SEGMENTS,
    TERRAIN_PLANE_SEGMENTS,
  );
  geometry.rotateX(-Math.PI / 2);

  const fallbackVoidY =
    activeGrid.sourceType === "REAL"
      ? elevationMetersToWorldY(activeGrid.minElevation, verticalExaggeration)
      : 0;
  let nodataVertexCount = 0;

  const posAttr = geometry.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const { lat, lon } = vector3DToGeo(x, z);

    if (activeGrid.sourceType === "REAL") {
      // Never mix synthetic procedural hills into a REAL DEM mesh on NoData/out-of-bounds.
      const realMeters = sampleTerrainGridMeters(lat, lon, activeGrid);
      if (realMeters === null) {
        nodataVertexCount++;
        posAttr.setY(i, fallbackVoidY);
      } else {
        posAttr.setY(i, elevationMetersToWorldY(realMeters, verticalExaggeration));
      }
    } else {
      const elev = sampleGridElevation(lat, lon, activeGrid, verticalExaggeration);
      posAttr.setY(i, elev);
    }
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
    nodataVertexCount,
  };

  terrainGroup.add(terrainMesh);
  ctx.interactiveObjects.push(terrainMesh);

  // Faint Topographical Elevation Plane Contours (Item #4)
  const contourLevels = [1.0, 2.5, 4.0];
  contourLevels.forEach((level) => {
    const planeRingGeo = new THREE.RingGeometry(20 * level, 20.2 * level, 64);
    planeRingGeo.rotateX(-Math.PI / 2);
    const contourMat = new THREE.MeshBasicMaterial({ color: 0xcbd5e1, side: THREE.DoubleSide, transparent: true, opacity: 0.12 });
    const ringMesh = new THREE.Mesh(planeRingGeo, contourMat);
    ringMesh.position.y = level;
    contourGroup.add(ringMesh);
  });

  return {
    terrainGroup,
    contourGroup,
    terrainMesh,
    terrainGrid: activeGrid,
    sourceType: activeGrid.sourceType,
    nodataVertexCount,
  };
}
