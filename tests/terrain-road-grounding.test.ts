import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import * as THREE from "three";
import { parseValidatedTerrainGrid } from "../lib/digital-twin/dem-grid";
import { disposeObject3DResources } from "../lib/digital-twin/renderer-lifecycle";
import {
  buildRoadsLayer,
  parseGeoJSONToRoadDataset,
  resolveRoadHitByFaceIndex,
  ROAD_SURFACE_CLEARANCE,
} from "../lib/digital-twin/roads";
import {
  buildTerrainLayer,
  createTerrainSurfaceSampler,
  TERRAIN_PLANE_DEPTH,
  TERRAIN_PLANE_WIDTH,
} from "../lib/digital-twin/terrain";
import { LayerBuilderContext, TerrainGrid } from "../lib/digital-twin/types";
import {
  DEFAULT_VERTICAL_EXAGGERATION,
  geoTo3D,
  sampleTiruppurElevation,
  setActiveTerrainGrid,
  setVerticalExaggeration,
  vector3DToGeo,
} from "../lib/geo/projection";

const ROOT_DIR = process.cwd();
const OSM_ROADS_PATH = path.join(ROOT_DIR, "public", "geo", "tiruppur-urban-roads.geojson");
const TNGIS_ROADS_PATH = path.join(ROOT_DIR, "data", "restricted", "tiruppur-roads.tngis.geojson");
// The restricted extract is not tracked in git, so a fresh clone does not have it.
const HAS_TNGIS_ROADS = fs.existsSync(TNGIS_ROADS_PATH);
const DEM_GRID_PATH = path.join(
  ROOT_DIR,
  "data",
  "dem",
  "derived",
  "tiruppur-copernicus-glo30-grid.json",
);

function createTestContext(terrainGrid: TerrainGrid | null = null): LayerBuilderContext {
  setActiveTerrainGrid(terrainGrid);
  return {
    scene: new THREE.Scene(),
    interactiveObjects: [],
    geoTo3D,
    vector3DToGeo,
    sampleElevation: sampleTiruppurElevation,
    terrainGrid,
  };
}

function createSyntheticRidgedTerrainGrid(options?: { withNodataCenter?: boolean }): TerrainGrid {
  const width = 61;
  const height = 61;
  const minLat = 10.9;
  const maxLat = 11.32;
  const minLon = 77.12;
  const maxLon = 77.56;
  const elevations: number[] = [];
  let minElevation = Number.POSITIVE_INFINITY;
  let maxElevation = Number.NEGATIVE_INFINITY;

  for (let row = 0; row < height; row++) {
    const tLat = row / (height - 1);
    const lat = maxLat - tLat * (maxLat - minLat);
    for (let col = 0; col < width; col++) {
      const tLon = col / (width - 1);
      const lon = minLon + tLon * (maxLon - minLon);
      if (options?.withNodataCenter && row >= 29 && row <= 31 && col >= 29 && col <= 31) {
        elevations.push(Number.NaN);
        continue;
      }
      // Sharp diagonal ridge + undulating valley to stress both triangle halves and long roads
      const dx = (lon - 77.35) * 40;
      const dz = (lat - 11.11) * 40;
      const ridge = 310 + 18 * Math.exp(-((dx + dz) * (dx + dz)) * 0.45) + 6 * Math.sin(dx * 1.4);
      elevations.push(ridge);
      minElevation = Math.min(minElevation, ridge);
      maxElevation = Math.max(maxElevation, ridge);
    }
  }

  return {
    width,
    height,
    elevations,
    minElevation,
    maxElevation,
    bounds: {
      minLat,
      maxLat,
      minLon,
      maxLon,
    },
    sourceType: "REAL",
    datasetName: "Synthetic Ridged Test Grid",
    metadata: {
      datasetDate: "2026-01-01",
      spatialResolutionMeters: 30,
    },
  };
}

describe("Phase 3A.4.2B.1: Rendered Terrain Surface Sampler, Road & Bridge Grounding", () => {
  afterEach(() => {
    setActiveTerrainGrid(null);
    setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  });

  it("matches rendered Three.js mesh Raycaster elevation on both triangle halves (a,b,d) and (b,c,d)", () => {
    const grid = createSyntheticRidgedTerrainGrid();
    const ctx = createTestContext(grid);
    const terrainRes = buildTerrainLayer(ctx);
    terrainRes.terrainMesh.updateMatrixWorld(true);

    const sampler = createTerrainSurfaceSampler(grid);
    const raycaster = new THREE.Raycaster();
    const stepX = TERRAIN_PLANE_WIDTH / sampler.segmentsX;
    const stepZ = TERRAIN_PLANE_DEPTH / sampler.segmentsZ;

    // Probe interior points in both triangle halves across scattered cells
    const sampleCells = [
      [0.12, 0.15],
      [0.35, 0.48],
      [0.5, 0.5],
      [0.73, 0.28],
      [0.88, 0.86],
    ].map(([fx, fz]) => [
      Math.min(sampler.segmentsX - 1, Math.floor(sampler.segmentsX * fx)),
      Math.min(sampler.segmentsZ - 1, Math.floor(sampler.segmentsZ * fz)),
    ]);

    for (const [ix, iz] of sampleCells) {
      // Lower-left triangle (ia, ib, id): u + v <= 1
      const xA = -70 + (ix + 0.22) * stepX;
      const zA = -70 + (iz + 0.31) * stepZ;
      const sampledA = sampler.sampleWorldY(xA, zA);
      assert.notEqual(sampledA, null);
      raycaster.set(new THREE.Vector3(xA, 200, zA), new THREE.Vector3(0, -1, 0));
      const hitsA = raycaster.intersectObject(terrainRes.terrainMesh, false);
      assert.equal(hitsA.length, 1);
      assert.ok(
        Math.abs(sampledA! - hitsA[0].point.y) < 1e-4,
        `Triangle (a,b,d) mismatch at cell (${ix},${iz}): sampler=${sampledA}, mesh=${hitsA[0].point.y}`,
      );

      // Upper-right triangle (ib, ic, id): u + v > 1
      const xB = -70 + (ix + 0.78) * stepX;
      const zB = -70 + (iz + 0.71) * stepZ;
      const sampledB = sampler.sampleWorldY(xB, zB);
      assert.notEqual(sampledB, null);
      raycaster.set(new THREE.Vector3(xB, 200, zB), new THREE.Vector3(0, -1, 0));
      const hitsB = raycaster.intersectObject(terrainRes.terrainMesh, false);
      assert.equal(hitsB.length, 1);
      assert.ok(
        Math.abs(sampledB! - hitsB[0].point.y) < 1e-4,
        `Triangle (b,c,d) mismatch at cell (${ix},${iz}): sampler=${sampledB}, mesh=${hitsB[0].point.y}`,
      );
    }

    disposeObject3DResources(terrainRes.terrainGroup);
  });

  it("handles canvas boundary edges strictly and returns null for NoData or out-of-bounds points without extrapolation", () => {
    const gridWithVoid = createSyntheticRidgedTerrainGrid({ withNodataCenter: true });
    const sampler = createTerrainSurfaceSampler(gridWithVoid);

    assert.ok(sampler.nodataVertexCount > 0, "Expected NoData vertices near center of test grid");

    // Exact canvas corners should be valid on valid perimeter cells
    assert.notEqual(sampler.sampleWorldY(-70, -70), null);
    assert.notEqual(sampler.sampleWorldY(70, 70), null);

    // Strictly outside +-70 bounds must return null without extrapolation
    assert.equal(sampler.sampleWorldY(-70.001, 0), null);
    assert.equal(sampler.sampleWorldY(70.001, 0), null);
    assert.equal(sampler.sampleWorldY(0, -70.001), null);
    assert.equal(sampler.sampleWorldY(0, 70.001), null);
    assert.equal(sampler.sampleWorldY(Number.NaN, 0), null);

    // Center overlaps the injected NoData block -> must return null cleanly
    assert.equal(sampler.sampleWorldY(0, 0), null);
  });

  it("subdivides long sloped road segments along terrain triangle boundaries so no midpoint penetrates terrain", () => {
    const grid = createSyntheticRidgedTerrainGrid();
    const ctx = createTestContext(grid);
    const sampler = createTerrainSurfaceSampler(grid);

    // Single long 2-point road crossing directly over the diagonal ridge (~14 world units)
    ctx.urbanRoadsDataset = parseGeoJSONToRoadDataset(
      {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            id: "way/long-ridge-road",
            properties: { highway: "primary", name: "Ridge Crossing Rd" },
            geometry: {
              type: "LineString",
              coordinates: [
                [77.31, 11.08],
                [77.39, 11.14],
              ],
            },
          },
        ],
      },
      "OpenStreetMap",
      "OPEN_DATA",
    );

    const res = buildRoadsLayer(ctx);
    const arterialMesh = res.osmRoadsGroup.getObjectByName("OSM_Roads_arterial") as THREE.Mesh;
    assert.ok(arterialMesh, "Expected OSM arterial batch mesh");

    const pos = arterialMesh.geometry.getAttribute("position");
    const idx = arterialMesh.geometry.getIndex()!;
    // Without subdivision a 2-point line would have 4 vertices and 2 triangles; with subdivision it must have many more
    assert.ok(pos.count > 20, `Expected triangle-seam subdivision (>20 verts), got ${pos.count}`);

    for (let ti = 0; ti < idx.count / 3; ti++) {
      const i0 = idx.getX(ti * 3);
      const i1 = idx.getX(ti * 3 + 1);
      const i2 = idx.getX(ti * 3 + 2);
      const mx = (pos.getX(i0) + pos.getX(i1) + pos.getX(i2)) / 3;
      const my = (pos.getY(i0) + pos.getY(i1) + pos.getY(i2)) / 3;
      const mz = (pos.getZ(i0) + pos.getZ(i1) + pos.getZ(i2)) / 3;
      const groundY = sampler.sampleWorldY(mx, mz)!;
      assert.ok(groundY !== null);
      assert.ok(
        my >= groundY + ROAD_SURFACE_CLEARANCE - 0.015,
        `Road triangle ${ti} midpoint dipped below terrain: my=${my}, groundY=${groundY}`,
      );
    }

    const hit = resolveRoadHitByFaceIndex(arterialMesh, Math.floor(idx.count / 6));
    assert.equal(hit?.name, "Ridge Crossing Rd");
    disposeObject3DResources(res.roadsGroup);
  });

  it("grounds bridge approaches continuously at +0.05 without inventing surveyed elevations and preserves bridge inspection", () => {
    const grid = createSyntheticRidgedTerrainGrid();
    const ctx = createTestContext(grid);
    const sampler = createTerrainSurfaceSampler(grid);

    ctx.urbanRoadsDataset = parseGeoJSONToRoadDataset(
      {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            id: "way/test-bridge",
            properties: {
              highway: "secondary",
              bridge: "yes",
              layer: 1,
              name: "Noyyal Test Bridge",
            },
            geometry: {
              type: "LineString",
              coordinates: [
                [77.338, 11.105],
                [77.352, 11.115],
              ],
            },
          },
        ],
      },
      "OpenStreetMap",
      "OPEN_DATA",
    );

    const res = buildRoadsLayer(ctx);
    const bridgeMesh = res.osmRoadsGroup.getObjectByName("OSM_Roads_Bridges") as THREE.Mesh;
    assert.ok(bridgeMesh);

    const pos = bridgeMesh.geometry.getAttribute("position");
    const idx = bridgeMesh.geometry.getIndex()!;
    assert.ok(pos.count >= 12, `Expected subdivided bridge deck/approaches, got ${pos.count} verts`);

    // Check start and end cross-sections connect near ROAD_SURFACE_CLEARANCE (+0.05), while midspan rises smoothly above
    const crossOffset = (vi: number) => {
      const cx = 0.5 * (pos.getX(vi) + pos.getX(vi + 1));
      const cy = 0.5 * (pos.getY(vi) + pos.getY(vi + 1));
      const cz = 0.5 * (pos.getZ(vi) + pos.getZ(vi + 1));
      return cy - sampler.sampleWorldY(cx, cz)!;
    };

    const startClearance = crossOffset(0);
    const endClearance = crossOffset(pos.count - 2);
    const midIndex = Math.floor(pos.count / 4) * 2;
    const midClearance = crossOffset(midIndex);

    assert.ok(
      Math.abs(startClearance - ROAD_SURFACE_CLEARANCE) < 0.02,
      `Bridge start approach clearance expected ~${ROAD_SURFACE_CLEARANCE}, got ${startClearance}`,
    );
    assert.ok(
      Math.abs(endClearance - ROAD_SURFACE_CLEARANCE) < 0.02,
      `Bridge end approach clearance expected ~${ROAD_SURFACE_CLEARANCE}, got ${endClearance}`,
    );
    assert.ok(
      midClearance > startClearance + 0.05 && midClearance <= 0.145,
      `Bridge midspan expected smooth visual clearance (~0.13), got ${midClearance}`,
    );

    // Every bridge triangle centroid must remain above rendered terrain
    for (let ti = 0; ti < idx.count / 3; ti++) {
      const i0 = idx.getX(ti * 3);
      const i1 = idx.getX(ti * 3 + 1);
      const i2 = idx.getX(ti * 3 + 2);
      const mx = (pos.getX(i0) + pos.getX(i1) + pos.getX(i2)) / 3;
      const my = (pos.getY(i0) + pos.getY(i1) + pos.getY(i2)) / 3;
      const mz = (pos.getZ(i0) + pos.getZ(i1) + pos.getZ(i2)) / 3;
      const groundY = sampler.sampleWorldY(mx, mz)!;
      assert.ok(my > groundY + ROAD_SURFACE_CLEARANCE * 0.8);
    }

    const hit = resolveRoadHitByFaceIndex(bridgeMesh, 0);
    assert.equal(hit?.isBridge, true);
    assert.equal(hit?.name, "Noyyal Test Bridge");
    assert.match(hit!.verticalPlacementNote, /estimated visualization, not a surveyed deck elevation/i);

    disposeObject3DResources(res.roadsGroup);
  });

  it("achieves zero below-terrain midpoints across all real Tiruppur roads & bridges over Copernicus DEM and benchmarks sampler speed", () => {
    const demPayload = JSON.parse(fs.readFileSync(DEM_GRID_PATH, "utf8"));
    const terrainGrid = parseValidatedTerrainGrid(demPayload);
    const osmRaw = JSON.parse(fs.readFileSync(OSM_ROADS_PATH, "utf8"));
    const tngisRaw = HAS_TNGIS_ROADS ? JSON.parse(fs.readFileSync(TNGIS_ROADS_PATH, "utf8")) : null;

    const ctx = createTestContext(terrainGrid);
    ctx.urbanRoadsDataset = parseGeoJSONToRoadDataset(osmRaw, "OpenStreetMap", "OPEN_DATA");
    if (tngisRaw) ctx.roadsDataset = parseGeoJSONToRoadDataset(tngisRaw, "TNGIS", "REAL");

    const terrainRes = buildTerrainLayer(ctx);
    const roadsRes = buildRoadsLayer(ctx);
    const sampler = createTerrainSurfaceSampler(terrainGrid);

    let belowCenterVerts = 0;
    let belowMidpoints = 0;

    roadsRes.roadsGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.userData.isTunnelBatch === true) return;
      const pos = obj.geometry.getAttribute("position");
      const idx = obj.geometry.getIndex()!;

      for (let vi = 0; vi < pos.count; vi += 2) {
        const cx = 0.5 * (pos.getX(vi) + pos.getX(vi + 1));
        const cy = 0.5 * (pos.getY(vi) + pos.getY(vi + 1));
        const cz = 0.5 * (pos.getZ(vi) + pos.getZ(vi + 1));
        const triY = sampler.sampleWorldY(cx, cz);
        if (triY !== null && cy < triY) belowCenterVerts++;
      }

      for (let ti = 0; ti < idx.count / 3; ti++) {
        const i0 = idx.getX(ti * 3);
        const i1 = idx.getX(ti * 3 + 1);
        const i2 = idx.getX(ti * 3 + 2);
        const mx = (pos.getX(i0) + pos.getX(i1) + pos.getX(i2)) / 3;
        const my = (pos.getY(i0) + pos.getY(i1) + pos.getY(i2)) / 3;
        const mz = (pos.getZ(i0) + pos.getZ(i1) + pos.getZ(i2)) / 3;
        const triY = sampler.sampleWorldY(mx, mz);
        if (triY !== null && my < triY) belowMidpoints++;
      }
    });

    assert.equal(belowCenterVerts, 0, `Expected 0 below-terrain centerlines, got ${belowCenterVerts}`);
    assert.equal(belowMidpoints, 0, `Expected 0 below-terrain triangle midpoints, got ${belowMidpoints}`);

    // Performance check: 50,000 terrain surface queries should complete rapidly
    const t0 = performance.now();
    let checksum = 0;
    for (let i = 0; i < 50_000; i++) {
      const x = -69 + ((i * 73) % 1380) * 0.1;
      const z = -69 + ((i * 137) % 1380) * 0.1;
      const y = sampler.sampleWorldY(x, z);
      if (y !== null) checksum += y;
    }
    const elapsedMs = performance.now() - t0;
    assert.ok(Number.isFinite(checksum));
    assert.ok(elapsedMs < 250, `Expected 50k sampler lookups < 250ms, took ${elapsedMs.toFixed(1)}ms`);

    disposeObject3DResources(terrainRes.terrainGroup);
    disposeObject3DResources(roadsRes.roadsGroup);
  });
});
