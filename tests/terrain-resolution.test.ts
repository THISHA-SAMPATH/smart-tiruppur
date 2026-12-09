import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { afterEach, describe, it } from "node:test";
import * as THREE from "three";
import { parseValidatedTerrainGrid } from "../lib/digital-twin/dem-grid";
import {
  buildTerrainLayer,
  createTerrainSurfaceSampler,
  getTerrainCanvasBounds,
  resolveTerrainMeshResolution,
  TERRAIN_PLANE_DEPTH,
  TERRAIN_PLANE_WIDTH,
} from "../lib/digital-twin/terrain";
import type { TerrainGrid } from "../lib/digital-twin/types";
import {
  DEFAULT_VERTICAL_EXAGGERATION,
  METERS_PER_DEG_LAT,
  METERS_PER_DEG_LON,
  geoTo3D,
  sampleTerrainGridMeters,
  setActiveTerrainGrid,
  setVerticalExaggeration,
  TIRUPPUR_CENTER_LAT,
  TIRUPPUR_CENTER_LON,
  vector3DToGeo,
  WORLD_SCALE,
  worldYToElevationMeters,
} from "../lib/geo/projection";

const DEM_PATH = path.join(
  process.cwd(),
  "data",
  "dem",
  "derived",
  "tiruppur-copernicus-glo30-grid.json",
);
const BASELINE = { segmentsX: 120, segmentsZ: 120 };
const INTERMEDIATE = { segmentsX: 220, segmentsZ: 216 };

function loadGrid(): TerrainGrid {
  return parseValidatedTerrainGrid(JSON.parse(fs.readFileSync(DEM_PATH, "utf8")));
}

function makeContext(grid: TerrainGrid) {
  return {
    scene: new THREE.Scene(),
    interactiveObjects: [] as THREE.Object3D[],
    geoTo3D,
    vector3DToGeo,
    sampleElevation: () => 0,
    terrainGrid: grid,
  };
}

function triangleApproximationError(grid: TerrainGrid, resolution: { segmentsX: number; segmentsZ: number }) {
  const sampler = createTerrainSurfaceSampler(grid, DEFAULT_VERTICAL_EXAGGERATION, resolution);
  let squaredError = 0;
  let maxAbsoluteError = 0;
  let count = 0;
  for (let i = 0; i < 2048; i++) {
    const x = -70 + (((i * 7919) % 2048) / 2047) * 140;
    const z = -70 + (((i * 1049 + 353) % 2048) / 2047) * 140;
    const { lat, lon } = vector3DToGeo(x, z);
    const sourceMeters = sampleTerrainGridMeters(lat, lon, grid);
    const renderedY = sampler.sampleWorldY(x, z);
    assert.notEqual(sourceMeters, null);
    assert.notEqual(renderedY, null);
    const error = worldYToElevationMeters(renderedY!) - sourceMeters!;
    squaredError += error * error;
    maxAbsoluteError = Math.max(maxAbsoluteError, Math.abs(error));
    count++;
  }
  return { rmseMeters: Math.sqrt(squaredError / count), maxAbsoluteErrorMeters: maxAbsoluteError };
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

describe("source-spacing terrain mesh", () => {
  afterEach(() => {
    setActiveTerrainGrid(null);
    setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  });

  it("matches the raster sample spacing without changing the geographic canvas or scale", () => {
    const grid = loadGrid();
    const resolution = resolveTerrainMeshResolution(grid);
    const sourceEastWestMeters =
      ((grid.bounds.maxLon - grid.bounds.minLon) / (grid.width - 1)) * METERS_PER_DEG_LON;
    const sourceNorthSouthMeters =
      ((grid.bounds.maxLat - grid.bounds.minLat) / (grid.height - 1)) * METERS_PER_DEG_LAT;
    const meshEastWestMeters = TERRAIN_PLANE_WIDTH / WORLD_SCALE / resolution.segmentsX;
    const meshNorthSouthMeters = TERRAIN_PLANE_DEPTH / WORLD_SCALE / resolution.segmentsZ;
    const bounds = getTerrainCanvasBounds();

    assert.deepEqual(resolution, { segmentsX: 440, segmentsZ: 432 });
    assert.ok(Math.abs(meshEastWestMeters / sourceEastWestMeters - 1) < 0.01);
    assert.ok(Math.abs(meshNorthSouthMeters / sourceNorthSouthMeters - 1) < 0.01);
    assert.ok(Math.abs((bounds.maxLon - bounds.minLon) * METERS_PER_DEG_LON - 40000) < 0.01);
    assert.ok(Math.abs((bounds.maxLat - bounds.minLat) * METERS_PER_DEG_LAT - 40000) < 0.01);
    assert.equal(TERRAIN_PLANE_WIDTH, TERRAIN_PLANE_DEPTH);
  });

  it("reduces piecewise-triangle approximation error against the same bilinear source grid", () => {
    const grid = loadGrid();
    const baselineError = triangleApproximationError(grid, BASELINE);
    const intermediateError = triangleApproximationError(grid, INTERMEDIATE);
    const sourceSpacingError = triangleApproximationError(grid, resolveTerrainMeshResolution(grid));

    assert.ok(intermediateError.rmseMeters < baselineError.rmseMeters, JSON.stringify({ baselineError, intermediateError }));
    assert.ok(sourceSpacingError.rmseMeters < intermediateError.rmseMeters, JSON.stringify({ intermediateError, sourceSpacingError }));
    console.log(
      "Terrain source-grid approximation error (not ground-truth elevation accuracy):",
      JSON.stringify({ baseline120: baselineError, intermediate220x216: intermediateError, sourceMatched440x432: sourceSpacingError }),
    );
  });

  it("builds bounded baseline, intermediate, and source-matched meshes and records generation costs", () => {
    const sourceGrid = loadGrid();
    const sourceMatched = resolveTerrainMeshResolution(sourceGrid);
    const candidates = [BASELINE, INTERMEDIATE, sourceMatched];
    const metrics: Array<{
      resolution: string;
      vertices: number;
      triangles: number;
      bytes: number;
      medianBuildMs: number;
    }> = [];

    for (const resolution of candidates) {
      const samplesMs: number[] = [];
      let counts = { vertices: 0, triangles: 0, bytes: 0 };
      for (let iteration = 0; iteration < 6; iteration++) {
        // Unique identity makes each run include cold surface-sampler creation.
        const grid = { ...sourceGrid, bounds: { ...sourceGrid.bounds } };
        setActiveTerrainGrid(grid);
        const start = performance.now();
        const result = buildTerrainLayer(makeContext(grid), resolution);
        const elapsed = performance.now() - start;
        if (iteration > 0) samplesMs.push(elapsed);
        const geometry = result.terrainMesh.geometry;
        const index = geometry.index;
        const attributes = Object.values(geometry.attributes);
        counts = {
          vertices: geometry.attributes.position.count,
          triangles: (index?.count ?? 0) / 3,
          bytes:
            attributes.reduce((sum, attribute) => sum + attribute.array.byteLength, 0) +
            (index?.array.byteLength ?? 0),
        };
        geometry.dispose();
        (result.terrainMesh.material as THREE.Material).dispose();
      }
      metrics.push({
        resolution: `${resolution.segmentsX}x${resolution.segmentsZ}`,
        ...counts,
        medianBuildMs: Number(median(samplesMs).toFixed(2)),
      });
    }

    assert.deepEqual(metrics.map((item) => item.vertices), [14641, 47957, 190953]);
    assert.deepEqual(metrics.map((item) => item.triangles), [28800, 95040, 380160]);
    assert.ok(metrics[2].bytes < 12 * 1024 * 1024, "Source-matched terrain geometry must remain under 12 MiB");
    console.log("Terrain CPU generation benchmark (Node; geometry only, no WebGL frame timing):", JSON.stringify(metrics));
  });

  it("keeps terrain elevations on the canonical bilinear sampler and omits NoData faces", () => {
    const grid = loadGrid();
    const resolution = resolveTerrainMeshResolution(grid);
    const result = buildTerrainLayer(makeContext(grid));
    const positions = result.terrainMesh.geometry.attributes.position;
    const stride = resolution.segmentsX + 1;
    const centerIndex = (resolution.segmentsZ / 2) * stride + resolution.segmentsX / 2;
    const centerGeo = vector3DToGeo(positions.getX(centerIndex), positions.getZ(centerIndex));
    assert.ok(Math.abs(centerGeo.lat - TIRUPPUR_CENTER_LAT) < 1e-9);
    assert.ok(Math.abs(centerGeo.lon - TIRUPPUR_CENTER_LON) < 1e-9);
    const centerMeters = sampleTerrainGridMeters(centerGeo.lat, centerGeo.lon, grid)!;
    assert.ok(Math.abs(worldYToElevationMeters(positions.getY(centerIndex)) - centerMeters) < 1e-3);
    assert.equal(result.terrainMesh.geometry.index?.count, resolution.segmentsX * resolution.segmentsZ * 6);

    const raw = JSON.parse(fs.readFileSync(DEM_PATH, "utf8"));
    const centerCell = Math.floor(raw.height / 2) * raw.width + Math.floor(raw.width / 2);
    raw.elevations[centerCell] = null;
    const sparseGrid = parseValidatedTerrainGrid(raw, { allowNoData: true });
    const sparseResolution = resolveTerrainMeshResolution(sparseGrid);
    const sparseResult = buildTerrainLayer(makeContext(sparseGrid));
    const sparseIndices = sparseResult.terrainMesh.geometry.index;
    const fullIndexCount = sparseResolution.segmentsX * sparseResolution.segmentsZ * 6;
    assert.ok(sparseResult.nodataVertexCount > 0);
    assert.ok((sparseIndices?.count ?? 0) < fullIndexCount);
    assert.equal(sparseResult.terrainMesh.userData.terrainResolution.interpolationAddsNoSourceResolution, true);
  });
});
