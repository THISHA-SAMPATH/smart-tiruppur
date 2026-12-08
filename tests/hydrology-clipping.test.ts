import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import * as THREE from "three";
import { parseValidatedTerrainGrid } from "../lib/digital-twin/dem-grid";
import {
  buildHydrologyLayers,
  buildSimulatedSourceTransport,
  deduplicateHydrologyChains,
  DEFAULT_RIVER_DISPLAY_WIDTH_METERS,
  DEFAULT_TRIBUTARY_DISPLAY_WIDTH_METERS,
  parseGeoJSONToHydrologyDataset,
  resolveHydrologyHitByFaceIndex,
  RIVER_SURFACE_ELEV_OFFSET,
  TRANSPORT_PARTICLE_SURFACE_OFFSET,
} from "../lib/digital-twin/hydrology";
import { buildIndustrialLayer } from "../lib/digital-twin/industrial";
import { disposeObject3DResources } from "../lib/digital-twin/renderer-lifecycle";
import {
  buildTerrainLayer,
  createTerrainSurfaceSampler,
  getTerrainCanvasBounds,
} from "../lib/digital-twin/terrain";
import { LayerBuilderContext, TerrainGrid } from "../lib/digital-twin/types";
import {
  DEFAULT_VERTICAL_EXAGGERATION,
  elevationMetersToWorldY,
  geoTo3D,
  sampleTiruppurElevation,
  setActiveTerrainGrid,
  setVerticalExaggeration,
  vector3DToGeo,
  WORLD_SCALE,
} from "../lib/geo/projection";

const ROOT_DIR = process.cwd();
const NOYYAL_GEO_PATH = path.join(ROOT_DIR, "public", "geo", "noyyal-river.geojson");
const DEM_GRID_PATH = path.join(
  ROOT_DIR,
  "data",
  "dem",
  "derived",
  "tiruppur-copernicus-glo30-grid.json",
);

function createHydroContext(terrainGrid: TerrainGrid | null = null): LayerBuilderContext {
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

describe("Phase 3A.3C: Noyyal River Clipping, DEM Alignment, Batching & Provenance", () => {
  afterEach(() => {
    setActiveTerrainGrid(null);
    setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  });

  it("parses Noyyal LineStrings and MultiLineStrings while preserving OSM IDs and OPEN_DATA provenance", () => {
    const raw = JSON.parse(fs.readFileSync(NOYYAL_GEO_PATH, "utf8"));
    const ds = parseGeoJSONToHydrologyDataset(raw, "OpenStreetMap", "OPEN_DATA");
    assert.ok(ds);
    assert.equal(ds.features.length, 13);
    assert.equal(ds.sourceType, "OPEN_DATA");

    const ids = ds.features.map((f) => String(f.properties.featureId));
    assert.ok(ids.includes("63609216"));
    assert.ok(ids.includes("175427844"));
    assert.ok(ids.includes("197572955"));
    assert.equal(ds.features[0].properties.source, "OpenStreetMap");
    assert.equal(ds.features[0].properties.sourceType, "OPEN_DATA");

    const multi = parseGeoJSONToHydrologyDataset(
      {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            id: "way/999",
            properties: { name: "Test Braid", waterway: "river" },
            geometry: {
              type: "MultiLineString",
              coordinates: [
                [[77.30, 11.10], [77.31, 11.105]],
                [[77.32, 11.11], [77.33, 11.115]],
              ],
            },
          },
        ],
      },
      "OpenStreetMap",
      "OPEN_DATA",
    )!;
    assert.equal(multi.features.length, 1);
    assert.equal(multi.features[0].geometry.type, "MultiLineString");
    assert.equal(multi.features[0].properties.featureId, "way/999");
  });

  it("clips at all canvas boundaries, preserves disconnected segments, rejects malformed coordinates, and deduplicates overlaps", () => {
    const bounds = { minLat: 11.0, maxLat: 11.2, minLon: 77.2, maxLon: 77.4 };
    const ds = parseGeoJSONToHydrologyDataset(
      {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { id: "multi_clip", name: "Noyyal", waterway: "river" },
            geometry: {
              type: "MultiLineString",
              coordinates: [
                // Exits west & east bounds cleanly, also includes malformed NaN split
                [
                  [77.10, 11.10],
                  [77.25, 11.10],
                  [77.30, 11.25], // exits north
                  [77.35, 11.25], // outside north
                  [77.37, 11.15], // re-enters north edge -> separate chain
                  [Number.NaN, 11.12], // malformed -> splits cleanly
                  [77.38, 11.12],
                  [77.45, 11.12], // exits east edge
                ],
                // Completely outside bounds
                [[77.50, 11.30], [77.55, 11.35]],
              ],
            },
          },
          {
            type: "Feature",
            properties: { id: "dup_seg", name: "Noyyal Dup", waterway: "river" },
            geometry: {
              type: "LineString",
              coordinates: [
                [77.20, 11.10],
                [77.25, 11.10],
              ],
            },
          },
        ],
      },
      "OpenStreetMap",
      "OPEN_DATA",
    )!;

    const ctx = createHydroContext(null);
    ctx.hydrologyDataset = ds;
    const res = buildHydrologyLayers(ctx, { bounds });

    assert.equal(res.isGisLoaded, true);
    assert.equal(res.stats.rejectedCoordinates, 1);
    assert.ok(res.stats.discardedOutOfBoundsSegments >= 2);
    assert.equal(res.centerlines[0].featureId, "multi_clip");
    // Exact duplicate chain across reversed/identical coords removes duplicate without throwing
    const dedupCheck = deduplicateHydrologyChains(
      [
        [[77.21, 11.05], [77.22, 11.06], [77.23, 11.07]],
        [[77.22, 11.06], [77.21, 11.05]], // reversed dup of first segment
      ],
      new Set<string>(),
    );
    assert.equal(dedupCheck.duplicateSegmentsSkipped, 1);
    assert.equal(dedupCheck.uniqueChains.length, 1);

    // Every centerline coordinate strictly inside clipping bounds
    for (const cl of res.centerlines) {
      for (const chain of cl.chains) {
        assert.ok(chain.length >= 2);
        for (const [lon, lat] of chain) {
          assert.ok(lon >= bounds.minLon - 1e-9 && lon <= bounds.maxLon + 1e-9);
          assert.ok(lat >= bounds.minLat - 1e-9 && lat <= bounds.maxLat + 1e-9);
        }
      }
    }
  });

  it("handles missing/NoData DEM samples explicitly without mutating the TerrainGrid", () => {
    const baseDem = parseValidatedTerrainGrid(JSON.parse(fs.readFileSync(DEM_GRID_PATH, "utf8")));
    // Clone small 4x4 grid with an explicit NaN NoData cell in the middle
    const noDataElevations = new Float32Array([
      300, 300, 300, 300,
      300, Number.NaN, 300, 300,
      300, 300, 300, 300,
      300, 300, 300, 300,
    ]);
    const partialGrid: TerrainGrid = {
      width: 4,
      height: 4,
      elevations: noDataElevations,
      minElevation: 300,
      maxElevation: 300,
      bounds: { minLat: 11.09, maxLat: 11.12, minLon: 77.32, maxLon: 77.35 },
      sourceType: "REAL",
      datasetName: "NoData Test DEM",
    };
    const snapshot = new Float32Array(noDataElevations);

    const ds = parseGeoJSONToHydrologyDataset(
      {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { id: "gap_test", name: "Noyyal", waterway: "river" },
            geometry: {
              type: "LineString",
              // Crosses the NaN cell around [77.33, 11.11] and extends outside partialGrid
              coordinates: [[77.321, 11.11], [77.335, 11.11], [77.349, 11.095], [77.38, 11.095]],
            },
          },
        ],
      },
      "OpenStreetMap",
      "OPEN_DATA",
    )!;

    const ctx = createHydroContext(partialGrid);
    ctx.hydrologyDataset = ds;
    const res = buildHydrologyLayers(ctx);

    assert.ok(res.stats.unavailableDemVertices > 0);
    // Input DEM grid remained untouched (including NaN positions & values)
    for (let i = 0; i < snapshot.length; i++) {
      if (Number.isNaN(snapshot[i])) assert.ok(Number.isNaN(partialGrid.elevations[i]));
      else assert.equal(partialGrid.elevations[i], snapshot[i]);
    }
    assert.ok(baseDem.minElevation < baseDem.maxElevation);
  });

  it("renders all 13 real Noyyal features clipped & batched over Copernicus DEM with configurable width and zero fake banks/bridges/arrows", () => {
    const terrainGrid = parseValidatedTerrainGrid(JSON.parse(fs.readFileSync(DEM_GRID_PATH, "utf8")));
    const rawNoyyal = JSON.parse(fs.readFileSync(NOYYAL_GEO_PATH, "utf8"));
    const ds = parseGeoJSONToHydrologyDataset(rawNoyyal, "OpenStreetMap", "OPEN_DATA")!;

    const ctx = createHydroContext(terrainGrid);
    ctx.hydrologyDataset = ds;

    // Verify configurable display width works and keeps clean separation
    const resDefault = buildHydrologyLayers(ctx);
    assert.equal(resDefault.isGisLoaded, true);
    assert.equal(resDefault.stats.inputFeatures, 13);
    assert.equal(resDefault.stats.validInputLineFeatures, 13);
    assert.equal(resDefault.stats.featuresIntersectingCanvas, 13);
    assert.equal(resDefault.stats.featuresOutsideCanvas, 0);
    assert.equal(resDefault.stats.unavailableDemVertices, 0);
    assert.ok(resDefault.stats.discardedOutOfBoundsSegments > 1400);
    // Strictly batched: 1 water surface Mesh + 1 centerline LineSegments = 2 draw calls total
    assert.equal(resDefault.stats.riverDrawCalls, 1);
    assert.equal(resDefault.stats.drainageDrawCalls, 0);
    assert.equal(resDefault.stats.centerlineDrawCalls, 1);
    assert.equal(resDefault.stats.totalDrawCalls, 2);
    // Zero fabricated flow arrows, bridges, or banks
    assert.equal(resDefault.flowParticles.length, 0);
    assert.equal(resDefault.riverFlowArrowsGroup.children.length, 0);

    const riverMesh = resDefault.riverGroup.getObjectByName("OSM_Noyyal_River_Batch") as THREE.Mesh;
    const centerlineObj = resDefault.riverGroup.getObjectByName("OSM_Noyyal_River_Batch_Centerlines") as THREE.LineSegments;
    assert.ok(riverMesh && riverMesh instanceof THREE.Mesh);
    assert.ok(centerlineObj && centerlineObj instanceof THREE.LineSegments);
    assert.equal(riverMesh.userData.type, "hydrology");
    assert.equal(riverMesh.userData.isWaterSurface, true);

    // Ensure river vertices stay inside 140x140 bounds and use calibrated DSM + minimal surface offset
    const bounds = getTerrainCanvasBounds();
    const pos = riverMesh.geometry.getAttribute("position");
    const idx = riverMesh.geometry.getIndex()!;
    const minY = elevationMetersToWorldY(terrainGrid.minElevation) + RIVER_SURFACE_ELEV_OFFSET - 0.01;
    const maxY = elevationMetersToWorldY(terrainGrid.maxElevation) + RIVER_SURFACE_ELEV_OFFSET + 0.01;
    const halfMargin = DEFAULT_RIVER_DISPLAY_WIDTH_METERS * WORLD_SCALE;

    for (let i = 0; i < pos.count; i += 8) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      assert.ok(x >= -70 - halfMargin && x <= 70 + halfMargin, `River X out of bounds: ${x}`);
      assert.ok(z >= -70 - halfMargin && z <= 70 + halfMargin, `River Z out of bounds: ${z}`);
      assert.ok(y >= minY && y <= maxY, `River Y out of DEM range: ${y}`);
      const geo = vector3DToGeo(x, z);
      assert.ok(geo.lat >= bounds.minLat - 0.01 && geo.lat <= bounds.maxLat + 0.01);
    }

    // Selection metadata check across distinct features inside the batch
    const ranges = riverMesh.userData.triangleRanges;
    assert.ok(Array.isArray(ranges) && ranges.length >= 13);
    assert.equal(ranges[0].startTriangle, 0);
    assert.equal(ranges[ranges.length - 1].endTriangle, idx.count / 3 - 1);

    const mainHit = resolveHydrologyHitByFaceIndex(riverMesh, ranges[0].startTriangle);
    assert.equal(mainHit?.featureId, "63609216");
    assert.equal(mainHit?.name, "Noyyal");
    assert.equal(mainHit?.displayWidthMeters, DEFAULT_RIVER_DISPLAY_WIDTH_METERS);
    assert.equal(mainHit?.widthProvenance, "visualization_assumption");
    assert.match(mainHit!.unavailableFieldsNote, /depth.*water level.*flow direction.*unavailable/i);

    const tribRange = ranges.find((r: any) => r.metadata.featureId === "175427844");
    assert.ok(tribRange);
    const tribHit = resolveHydrologyHitByFaceIndex(riverMesh, tribRange.startTriangle);
    assert.equal(tribHit?.name, "Chinnakarai Nadhi");
    assert.equal(tribHit?.displayWidthMeters, DEFAULT_TRIBUTARY_DISPLAY_WIDTH_METERS);
    assert.equal(resolveHydrologyHitByFaceIndex(riverMesh, -1), null);
    assert.equal(resolveHydrologyHitByFaceIndex(riverMesh, idx.count), null);

    // Custom width option check
    const ctxWide = createHydroContext(terrainGrid);
    ctxWide.hydrologyDataset = ds;
    const resWide = buildHydrologyLayers(ctxWide, { mainChannelWidthMeters: 20, tributaryWidthMeters: 10 });
    const wideMesh = resWide.riverGroup.getObjectByName("OSM_Noyyal_River_Batch") as THREE.Mesh;
    const wideHit = resolveHydrologyHitByFaceIndex(wideMesh, 0);
    assert.equal(wideHit?.displayWidthMeters, 20);

    // Safe GPU disposal & active-scene resource protection
    const scene = new THREE.Scene();
    scene.add(resDefault.riverGroup);
    const dummyKeep = new THREE.Mesh(riverMesh.geometry, riverMesh.material as THREE.Material);
    scene.add(dummyKeep);

    let disposedProtected = false;
    const origGeoDispose = riverMesh.geometry.dispose.bind(riverMesh.geometry);
    riverMesh.geometry.dispose = () => {
      disposedProtected = true;
      origGeoDispose();
    };

    const stats = disposeObject3DResources(resDefault.riverGroup, {
      activeSceneRoot: scene,
      clearChildren: true,
    });
    assert.equal(disposedProtected, false, "Protected shared river geometry must not dispose");
    assert.equal(stats.geometriesDisposed, 1, "Centerline LineSegments geometry should still dispose");
  });
});

function createSlopedChannelTerrainGrid(): TerrainGrid {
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
      const dx = (lon - 77.34) * 38;
      const dz = (lat - 11.11) * 38;
      // Combine longitudinal undulations + steep cross-slope gradient
      const elev = 305 + 14 * Math.exp(-((dx + dz) * (dx + dz)) * 0.4) + 12 * (lat - 11.11) * 15;
      elevations.push(elev);
      minElevation = Math.min(minElevation, elev);
      maxElevation = Math.max(maxElevation, elev);
    }
  }

  return {
    width,
    height,
    elevations,
    minElevation,
    maxElevation,
    bounds: { minLat, maxLat, minLon, maxLon },
    sourceType: "REAL",
    datasetName: "Synthetic Cross-Sloped Channel DEM",
  };
}

describe("Phase 3A.4.2B.2: Terrain-Aware Noyyal River Surface & Particle Attachment", () => {
  afterEach(() => {
    setActiveTerrainGrid(null);
    setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  });

  it("subdivides long river segments along terrain seams, matches rendered triangles, and eliminates cross-bank tilt", () => {
    const grid = createSlopedChannelTerrainGrid();
    const ctx = createHydroContext(grid);
    const terrainRes = buildTerrainLayer(ctx);
    terrainRes.terrainMesh.updateMatrixWorld(true);
    const sampler = createTerrainSurfaceSampler(grid);

    ctx.hydrologyDataset = parseGeoJSONToHydrologyDataset(
      {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            id: "way/long-noyyal-slope",
            properties: { name: "Noyyal", waterway: "river" },
            geometry: {
              type: "LineString",
              // Long single segment (~12 world units) crossing steep cross-slope and diagonal ridge
              coordinates: [
                [77.30, 11.085],
                [77.38, 11.135],
              ],
            },
          },
        ],
      },
      "OpenStreetMap",
      "OPEN_DATA",
    );

    const hydroRes = buildHydrologyLayers(ctx);
    assert.equal(hydroRes.isRiverCurveGrounded, true);
    const riverMesh = hydroRes.riverGroup.getObjectByName("OSM_Noyyal_River_Batch") as THREE.Mesh;
    assert.ok(riverMesh);

    const pos = riverMesh.geometry.getAttribute("position");
    const idx = riverMesh.geometry.getIndex()!;
    // Subdivided across terrain seams (>20 verts for a single 2-coord LineString)
    assert.ok(pos.count > 24, `Expected terrain-seam river subdivision (>24 verts), got ${pos.count}`);

    // Zero cross-bank tilt: every left/right pair shares exact water-plane elevation
    for (let vi = 0; vi < pos.count; vi += 2) {
      const ly = pos.getY(vi);
      const ry = pos.getY(vi + 1);
      assert.equal(ly, ry, `Expected zero cross-bank tilt at vertex pair ${vi}: ly=${ly}, ry=${ry}`);
    }

    // Zero triangle midpoints dipping below actual rendered Three.js terrain triangles
    const raycaster = new THREE.Raycaster();
    for (let ti = 0; ti < idx.count / 3; ti++) {
      const i0 = idx.getX(ti * 3);
      const i1 = idx.getX(ti * 3 + 1);
      const i2 = idx.getX(ti * 3 + 2);
      const mx = (pos.getX(i0) + pos.getX(i1) + pos.getX(i2)) / 3;
      const my = (pos.getY(i0) + pos.getY(i1) + pos.getY(i2)) / 3;
      const mz = (pos.getZ(i0) + pos.getZ(i1) + pos.getZ(i2)) / 3;
      raycaster.set(new THREE.Vector3(mx, 200, mz), new THREE.Vector3(0, -1, 0));
      const hits = raycaster.intersectObject(terrainRes.terrainMesh, false);
      assert.equal(hits.length, 1);
      const triY = sampler.sampleWorldY(mx, mz)!;
      assert.ok(Math.abs(triY - hits[0].point.y) < 1e-4);
      assert.ok(
        my >= hits[0].point.y + RIVER_SURFACE_ELEV_OFFSET * 0.9,
        `River triangle ${ti} dipped below terrain: my=${my}, tri=${hits[0].point.y}`,
      );
    }

    const hit = resolveHydrologyHitByFaceIndex(riverMesh, 0);
    assert.equal(hit?.featureId, "way/long-noyyal-slope");
    assert.match(hit!.demAlignmentNote, /zero cross-bank tilt|Level cross-bank/i);
    assert.match(hit!.unavailableFieldsNote, /depth.*water level.*flow direction.*unavailable/i);

    disposeObject3DResources(terrainRes.terrainGroup);
    disposeObject3DResources(hydroRes.riverGroup);
  });

  it("achieves zero cross-bank tilt and zero below-terrain midpoints on real Noyyal corridor and keeps transport particles attached", () => {
    const terrainGrid = parseValidatedTerrainGrid(JSON.parse(fs.readFileSync(DEM_GRID_PATH, "utf8")));
    const rawNoyyal = JSON.parse(fs.readFileSync(NOYYAL_GEO_PATH, "utf8"));

    const ctx = createHydroContext(terrainGrid);
    ctx.hydrologyDataset = parseGeoJSONToHydrologyDataset(rawNoyyal, "OpenStreetMap", "OPEN_DATA");
    const sampler = createTerrainSurfaceSampler(terrainGrid);

    const hydroRes = buildHydrologyLayers(ctx);
    assert.equal(hydroRes.isRiverCurveGrounded, true);
    assert.equal(hydroRes.flowParticles.length, 0);
    assert.equal(hydroRes.stats.riverDrawCalls, 1);
    assert.equal(hydroRes.stats.totalDrawCalls, 2);

    const riverMesh = hydroRes.riverGroup.getObjectByName("OSM_Noyyal_River_Batch") as THREE.Mesh;
    riverMesh.updateMatrixWorld(true);
    const pos = riverMesh.geometry.getAttribute("position");
    const idx = riverMesh.geometry.getIndex()!;

    for (let vi = 0; vi < pos.count; vi += 2) {
      assert.equal(pos.getY(vi), pos.getY(vi + 1), `Cross-bank tilt found at vertex pair ${vi}`);
    }

    let belowMidpoints = 0;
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
    assert.equal(belowMidpoints, 0);

    // Simulated transport particles attach closely to the corrected Noyyal river curve/surface
    ctx.activeWaterwayCurve = hydroRes.riverCurve;
    const indRes = buildIndustrialLayer(ctx);
    const transport = buildSimulatedSourceTransport(indRes.outfallConnections, {
      riverGrounded: hydroRes.isRiverCurveGrounded,
    });
    assert.ok(transport.particles.length > 0);
    assert.ok(transport.instancedMesh);
    assert.match(transport.instancedMesh.userData.label, /NOT MEASURED RIVER FLOW/i);

    const raycaster = new THREE.Raycaster();
    for (const particle of transport.particles) {
      const t = Math.min(0.999, particle.connection.waterwayT + 0.5 * (1 - particle.connection.waterwayT));
      const curvePt = hydroRes.riverCurve.getPoint(t);
      const particleY = curvePt.y + TRANSPORT_PARTICLE_SURFACE_OFFSET;
      raycaster.set(new THREE.Vector3(curvePt.x, 200, curvePt.z), new THREE.Vector3(0, -1, 0));
      const hits = raycaster.intersectObject(riverMesh, false);
      const refY = hits.length > 0 ? hits[0].point.y : curvePt.y;
      assert.ok(
        Math.abs(particleY - refY) < 0.08,
        `Particle detached from river surface: particleY=${particleY}, surfaceY=${refY}`,
      );
    }

    // Ungrounded river cleanly disables simulated transport particles instead of floating unanchored
    const disabledTransport = buildSimulatedSourceTransport(indRes.outfallConnections, {
      riverGrounded: false,
    });
    assert.equal(disabledTransport.particles.length, 0);
    assert.equal(disabledTransport.instancedMesh, null);
    assert.ok(disabledTransport.disabledReason);

    disposeObject3DResources(hydroRes.riverGroup);
    disposeObject3DResources(indRes.unitsGroup);
    disposeObject3DResources(indRes.dischargePathsGroup);
    disposeObject3DResources(transport.group);
  });
});
