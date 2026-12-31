import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import * as THREE from "three";
import { parseValidatedTerrainGrid } from "../lib/digital-twin/dem-grid";
import { disposeObject3DResources } from "../lib/digital-twin/renderer-lifecycle";
import {
  buildRoadsLayer,
  classifyRoadVisual,
  clipPolylineToBounds,
  deduplicateRegionalChains,
  parseGeoJSONToRoadDataset,
  resolveRoadHitByFaceIndex,
} from "../lib/digital-twin/roads";
import { getTerrainCanvasBounds } from "../lib/digital-twin/terrain";
import { LayerBuilderContext } from "../lib/digital-twin/types";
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
const OSM_ROADS_PATH = path.join(ROOT_DIR, "public", "geo", "tiruppur-urban-roads.geojson");
const TNGIS_ROADS_PATH = path.join(ROOT_DIR, "data", "restricted", "tiruppur-roads.tngis.geojson");
// The restricted extract is not tracked in git, so a fresh clone does not have it.
const TNGIS_SKIP = fs.existsSync(TNGIS_ROADS_PATH) ? false : "restricted TNGIS road extract is not present";
const DEM_GRID_PATH = path.join(
  ROOT_DIR,
  "data",
  "dem",
  "derived",
  "tiruppur-copernicus-glo30-grid.json",
);

function createTestContext(terrainGrid: ReturnType<typeof parseValidatedTerrainGrid> | null = null): LayerBuilderContext {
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

describe("Phase 3A.3B: Real Urban & Regional Road Network Integration and Batching", () => {
  afterEach(() => {
    setActiveTerrainGrid(null);
    setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  });

  it("parses OSM LineString and TNGIS MultiLineString datasets with provenance and structure tags", { skip: TNGIS_SKIP }, () => {
    const osmRaw = JSON.parse(fs.readFileSync(OSM_ROADS_PATH, "utf8"));
    const tngisRaw = JSON.parse(fs.readFileSync(TNGIS_ROADS_PATH, "utf8"));

    const osmDs = parseGeoJSONToRoadDataset(osmRaw, "OpenStreetMap", "OPEN_DATA");
    const tngisDs = parseGeoJSONToRoadDataset(tngisRaw, "TNGIS", "REAL");

    assert.ok(osmDs);
    assert.ok(tngisDs);
    assert.equal(osmDs.features.length, osmRaw.features.length);
    assert.equal(tngisDs.features.length, tngisRaw.features.length);
    assert.equal(osmDs.sourceType, "OPEN_DATA");
    assert.equal(tngisDs.sourceType, "REAL");

    const osmBridges = osmDs.features.filter((f) => f.properties.bridge);
    const osmTunnels = osmDs.features.filter((f) => f.properties.tunnel);
    const osmSubgrade = osmDs.features.filter((f) => !f.properties.tunnel && (f.properties.layer ?? 0) < 0);

    assert.equal(osmBridges.length, 46);
    assert.equal(osmTunnels.length, 4);
    assert.equal(osmSubgrade.length, 5);

    const firstTngis = tngisDs.features[0];
    assert.equal(firstTngis.properties.source, "TNGIS");
    assert.equal(firstTngis.properties.roadClass, "regional_mdr");
    assert.ok(firstTngis.properties.ref);
    assert.ok(firstTngis.properties.name);
  });

  it("clips polylines to canvas bounds cleanly, preserves disconnected segments, and rejects malformed coordinates", () => {
    const bounds = { minLat: 11.0, maxLat: 11.2, minLon: 77.2, maxLon: 77.4 };

    // Line enters bounds, exits north, re-enters north edge, and includes malformed NaN coordinates
    const coords = [
      [77.15, 11.1], // outside west
      [77.25, 11.1], // crosses west border -> in bounds
      [77.28, 11.25], // exits north border
      [77.32, 11.25], // outside north
      [77.35, 11.15], // re-enters north border -> new disconnected chain
      [77.37, 11.12],
      [Number.NaN, 11.12], // malformed -> splits chain cleanly
      [77.38, 11.11],
      [77.39, 11.11], // trailing valid disconnected chain
      [999, 11.11], // out-of-range lon -> rejected
    ];

    const clipped = clipPolylineToBounds(coords, bounds);
    assert.equal(clipped.rejectedCoordinates, 2);
    assert.equal(clipped.clippedOutSegments, 1);
    assert.equal(clipped.chains.length, 3);

    // Chain 1 starts exactly at minLon=77.20 and ends exactly at maxLat=11.20 (never clamped to 77.15 or bridged across gap)
    assert.ok(Math.abs(clipped.chains[0][0][0] - 77.2) < 1e-9);
    assert.ok(Math.abs(clipped.chains[0][clipped.chains[0].length - 1][1] - 11.2) < 1e-9);
    // Chain 2 starts cleanly on north boundary re-entry
    assert.ok(Math.abs(clipped.chains[1][0][1] - 11.2) < 1e-9);
    // All emitted vertices stay inside bounds
    for (const chain of clipped.chains) {
      for (const [lon, lat] of chain) {
        assert.ok(lon >= bounds.minLon - 1e-9 && lon <= bounds.maxLon + 1e-9);
        assert.ok(lat >= bounds.minLat - 1e-9 && lat <= bounds.maxLat + 1e-9);
      }
    }
  });

  it("classifies OSM highway tags and regional TNGIS roads with explicit width assumption provenance", () => {
    const trunkFeat = parseGeoJSONToRoadDataset(
      {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            id: "way/1",
            properties: { highway: "trunk", lanes: "2", name: "Avinashi Rd" },
            geometry: { type: "LineString", coordinates: [[77.33, 11.10], [77.34, 11.10]] },
          },
          {
            type: "Feature",
            id: "way/2",
            properties: { highway: "residential" },
            geometry: { type: "LineString", coordinates: [[77.33, 11.11], [77.34, 11.11]] },
          },
          {
            type: "Feature",
            id: "way/3",
            properties: { highway: "footway" },
            geometry: { type: "LineString", coordinates: [[77.33, 11.12], [77.34, 11.12]] },
          },
        ],
      },
      "OpenStreetMap",
      "OPEN_DATA",
    )!;

    const cTrunk = classifyRoadVisual(trunkFeat.features[0]);
    const cRes = classifyRoadVisual(trunkFeat.features[1]);
    const cFoot = classifyRoadVisual(trunkFeat.features[2]);

    assert.equal(cTrunk.renderCategory, "arterial");
    assert.equal(cTrunk.widthProvenance, "estimated_from_lanes");
    assert.equal(cTrunk.displayWidthMeters, 7.0);
    assert.match(cTrunk.widthAssumptionNote, /lanes=2/i);

    assert.equal(cRes.renderCategory, "local");
    assert.equal(cRes.widthProvenance, "classification_assumption");
    assert.equal(cRes.displayWidthMeters, 4.5);
    assert.match(cRes.widthAssumptionNote, /not a measured carriageway width/i);

    assert.equal(cFoot.renderCategory, "path_track");
    assert.equal(cFoot.displayWidthMeters, 2.0);
  });

  it("deduplicates overlapping TNGIS regional road segments against OSM without dropping unique segments", () => {
    const osmChains: Array<Array<[number, number]>> = [
      [[77.3400, 11.1085], [77.3450, 11.1085]],
    ];
    const tngisChains: Array<Array<[number, number]>> = [
      [
        [77.3360, 11.1085], // unique west segment
        [77.3400, 11.1085], // overlapping segment (~0 m from OSM)
        [77.3450, 11.1085], // unique east segment
        [77.3490, 11.1085],
      ],
    ];

    const res = deduplicateRegionalChains(tngisChains, osmChains, 25);
    assert.equal(res.dedupedSegments, 1);
    assert.equal(res.retainedChains.length, 2);
    assert.deepEqual(res.retainedChains[0], [[77.3360, 11.1085], [77.3400, 11.1085]]);
    assert.deepEqual(res.retainedChains[1], [[77.3450, 11.1085], [77.3490, 11.1085]]);
  });

  it("batches real Tiruppur OSM + TNGIS roads into <=10 draw calls over the real DEM and supports exact triangle lookup", () => {
    const demPayload = JSON.parse(fs.readFileSync(DEM_GRID_PATH, "utf8"));
    const terrainGrid = parseValidatedTerrainGrid(demPayload);
    const osmRaw = JSON.parse(fs.readFileSync(OSM_ROADS_PATH, "utf8"));
    const tngisRaw = TNGIS_SKIP ? null : JSON.parse(fs.readFileSync(TNGIS_ROADS_PATH, "utf8"));

    const ctx = createTestContext(terrainGrid);
    ctx.urbanRoadsDataset = parseGeoJSONToRoadDataset(osmRaw, "OpenStreetMap", "OPEN_DATA");
    if (tngisRaw) ctx.roadsDataset = parseGeoJSONToRoadDataset(tngisRaw, "TNGIS", "REAL");

    const res = buildRoadsLayer(ctx);
    assert.equal(res.isGisLoaded, true);
    assert.equal(res.stats.osmInputFeatures, 3117);
    assert.equal(res.stats.tngisInputFeatures, tngisRaw ? 8 : 0);
    assert.equal(res.stats.bridgeFeatures, 46);
    assert.equal(res.stats.tunnelFeatures, 4);
    assert.equal(res.stats.subgradeLayerFeatures, 5);
    if (tngisRaw) assert.ok(res.stats.clippedOutSegments > 0, "Expected out-of-canvas TNGIS segments to be clipped");
    assert.ok(res.stats.normalDrawCalls <= 10, `Expected <= 10 normal road draw calls, got ${res.stats.normalDrawCalls}`);
    assert.ok(res.stats.totalDrawCalls <= 12, `Expected compact total road draw calls, got ${res.stats.totalDrawCalls}`);

    // Verify all generated vertex coordinates stay strictly within calibrated 140x140 canvas & real DEM elevation scale
    const bounds = getTerrainCanvasBounds();
    const minValidY = elevationMetersToWorldY(terrainGrid.minElevation) - 0.5;
    const maxValidY = elevationMetersToWorldY(terrainGrid.maxElevation) + 1.0;

    let batchedMeshCount = 0;
    let totalRangeEntries = 0;

    res.roadsGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      batchedMeshCount++;
      const posAttr = obj.geometry.getAttribute("position");
      const indexAttr = obj.geometry.getIndex();
      assert.ok(posAttr && indexAttr);

      const ranges = obj.userData.triangleRanges;
      assert.ok(Array.isArray(ranges) && ranges.length > 0);
      totalRangeEntries += ranges.length;

      // Verify contiguous non-overlapping triangle index table covers entire geometry
      assert.equal(ranges[0].startTriangle, 0);
      assert.equal(ranges[ranges.length - 1].endTriangle, indexAttr.count / 3 - 1);

      // Verify midpoint lookup for first & last triangle resolves feature metadata
      const firstHit = resolveRoadHitByFaceIndex(obj, ranges[0].startTriangle);
      const lastHit = resolveRoadHitByFaceIndex(obj, ranges[ranges.length - 1].endTriangle);
      assert.ok(firstHit && firstHit.featureId);
      assert.ok(lastHit && lastHit.featureId);
      assert.equal(resolveRoadHitByFaceIndex(obj, -1), null);
      assert.equal(resolveRoadHitByFaceIndex(obj, indexAttr.count), null);

      // Sample vertices to ensure proper geographic clipping within [-70, +70] + ribbon halfWidth margin
      const halfMargin = 15 * WORLD_SCALE;
      for (let i = 0; i < posAttr.count; i += Math.max(1, Math.floor(posAttr.count / 50))) {
        const x = posAttr.getX(i);
        const y = posAttr.getY(i);
        const z = posAttr.getZ(i);
        assert.ok(x >= -70 - halfMargin && x <= 70 + halfMargin, `X out of canvas: ${x}`);
        assert.ok(z >= -70 - halfMargin && z <= 70 + halfMargin, `Z out of canvas: ${z}`);
        assert.ok(y >= minValidY && y <= maxValidY, `Y outside DEM elevation range: ${y}`);
      }
    });

    assert.ok(batchedMeshCount >= 6 && batchedMeshCount <= 8);
    assert.ok(totalRangeEntries >= 3100);

    // Bridge & Tunnel visual separation checks
    const bridgeMesh = res.osmRoadsGroup.getObjectByName("OSM_Roads_Bridges") as THREE.Mesh | undefined;
    const tunnelMesh = res.osmRoadsGroup.getObjectByName("OSM_Roads_Tunnels") as THREE.Mesh | undefined;
    const tngisMesh = res.tngisRoadsGroup.getObjectByName("TNGIS_Roads_Regional") as THREE.Mesh | undefined;
    assert.ok(bridgeMesh && bridgeMesh.userData.isBridgeBatch === true);
    assert.ok(tunnelMesh && tunnelMesh.userData.isTunnelBatch === true);
    assert.ok((tunnelMesh.material as THREE.MeshStandardMaterial).transparent === true);
    assert.equal(Boolean(tngisMesh), Boolean(tngisRaw));
    if (tngisMesh) assert.equal(res.tngisRoadsGroup.visible, true);

    const bridgeHit = resolveRoadHitByFaceIndex(bridgeMesh, 0);
    const tunnelHit = resolveRoadHitByFaceIndex(tunnelMesh, 0);
    const tngisHit = tngisMesh ? resolveRoadHitByFaceIndex(tngisMesh, 0) : null;
    assert.equal(bridgeHit?.isBridge, true);
    assert.equal(tunnelHit?.isTunnel || tunnelHit?.isSubgradeLayer, true);
    if (tngisMesh) {
      assert.equal(tngisHit?.source, "TNGIS");
      assert.equal(tngisHit?.sourceType, "REAL");
    }
    assert.ok(bounds.maxLon < 77.53);

    // Verify clean GPU resource disposal & active-scene resource protection
    const scene = new THREE.Scene();
    scene.add(res.roadsGroup);
    const sharedGeo = bridgeMesh.geometry;
    const dummyKeep = new THREE.Mesh(sharedGeo, bridgeMesh.material as THREE.Material);
    scene.add(dummyKeep);

    let disposedProtected = false;
    const origDispose = sharedGeo.dispose.bind(sharedGeo);
    sharedGeo.dispose = () => {
      disposedProtected = true;
      origDispose();
    };
    const statsPartial = disposeObject3DResources(res.roadsGroup, {
      activeSceneRoot: scene,
      clearChildren: true,
    });
    assert.equal(disposedProtected, false, "Protected shared geometry must not dispose prematurely");
    assert.ok(statsPartial.geometriesDisposed >= 5);
  });
});
