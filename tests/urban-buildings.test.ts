import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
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
import { parseValidatedTerrainGrid } from "../lib/digital-twin/dem-grid";
import { buildTerrainLayer, getTerrainCanvasBounds } from "../lib/digital-twin/terrain";
import {
  applyBuildingViewModeScale,
  buildingHeightMetersToWorldUnits,
  buildUrbanLayer,
  clipPolygonToBounds,
  parseGeoJSONToBuildingDataset,
  parseOsmHeightMeters,
  parseOsmLevels,
  resolveBuildingHeight,
  resolveBuildingHitByFaceIndex,
  VIEW_MODE_25D_HEIGHT_SCALE,
  VIEW_MODE_3D_HEIGHT_SCALE,
} from "../lib/digital-twin/urban";
import {
  disposeObject3DResources,
  partitionSelectableTargets,
} from "../lib/digital-twin/renderer-lifecycle";
import type { BuildingGISDataset, LayerBuilderContext, TerrainGrid } from "../lib/digital-twin/types";

function readRepoJson(relPath: string): any {
  const fullPath = path.resolve(process.cwd(), relPath);
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

function makeTestContext(grid: TerrainGrid | null, dataset: BuildingGISDataset | null): LayerBuilderContext {
  setActiveTerrainGrid(grid);
  return {
    scene: new THREE.Scene(),
    interactiveObjects: [],
    geoTo3D,
    vector3DToGeo,
    sampleElevation: sampleTiruppurElevation,
    terrainGrid: grid,
    buildingsDataset: dataset,
  };
}

test("Phase 3A.3D.2: Building dataset deduplication merges OSM IDs cleanly and skips Point extracts", () => {
  const b1 = readRepoJson("public/geo/tiruppur-buildings.geojson");
  const b2 = readRepoJson("public/geo/tiruppur-urban-buildings.geojson");
  const b3 = readRepoJson("public/geo/tiruppur-buildings-expanded-urban-extent.geojson");
  const b4 = readRepoJson("public/geo/tiruppur-building-points-urban-extent.geojson");

  const dataset = parseGeoJSONToBuildingDataset(b1, b2, b3, b4);
  assert.ok(dataset);
  assert.equal(dataset.sourceType, "OPEN_DATA");
  assert.equal(dataset.features.length, 629);

  // Confirm OSM levels merged cleanly into deduplicated set (5 mapped building:levels polygons)
  const withLevels = dataset.features.filter((f) => parseOsmLevels(f.properties.levels) !== null);
  assert.equal(withLevels.length, 5);
});

test("Phase 3A.3D.2: Polygon clipping preserves interior holes, clips boundary intersections, and never clamps coordinates", () => {
  const bounds = { minLat: 11.0, maxLat: 11.2, minLon: 77.2, maxLon: 77.4 };

  // 1. Completely outside -> discarded cleanly
  const outside = clipPolygonToBounds(
    [[[77.5, 11.05], [77.6, 11.05], [77.6, 11.15], [77.5, 11.15], [77.5, 11.05]]],
    bounds,
  );
  assert.equal(outside.status, "outside");
  assert.equal(outside.rings.length, 0);

  // 2. Boundary-crossing polygon with an interior hole inside bounds
  const boundaryClipped = clipPolygonToBounds(
    [
      [[77.35, 11.05], [77.45, 11.05], [77.45, 11.15], [77.35, 11.15], [77.35, 11.05]],
      [[77.36, 11.08], [77.38, 11.08], [77.38, 11.12], [77.36, 11.12], [77.36, 11.08]],
    ],
    bounds,
  );
  assert.equal(boundaryClipped.status, "clipped");
  assert.equal(boundaryClipped.rings.length, 2);
  for (const ring of boundaryClipped.rings) {
    for (const [lon, lat] of ring) {
      assert.ok(lon >= bounds.minLon - 1e-12 && lon <= bounds.maxLon + 1e-12);
      assert.ok(lat >= bounds.minLat - 1e-12 && lat <= bounds.maxLat + 1e-12);
    }
  }

  // 3. Malformed / degenerate polygon rejected cleanly
  const bad = clipPolygonToBounds(
    [[[77.3, 11.1], [Number.NaN, 11.1], [77.3, 11.1]]],
    bounds,
  );
  assert.equal(bad.status, "degenerate");
  assert.ok(bad.rejectedCoordinates >= 1);
});

test("Phase 3A.3D.2: Four-tier height hierarchy, invalid tag handling, and calibrated vertical scaling", () => {
  // Invalid inputs never throw and return null
  assert.equal(parseOsmHeightMeters("0"), null);
  assert.equal(parseOsmHeightMeters("-12 m"), null);
  assert.equal(parseOsmHeightMeters("tall"), null);
  assert.equal(parseOsmHeightMeters(9999), null);
  assert.equal(parseOsmHeightMeters("15 m"), 15);
  assert.ok(Math.abs((parseOsmHeightMeters("10 ft") ?? 0) - 3.048) < 1e-6);

  assert.equal(parseOsmLevels("0"), null);
  assert.equal(parseOsmLevels("-2"), null);
  assert.equal(parseOsmLevels("ground"), null);
  assert.equal(parseOsmLevels("4"), 4);

  // Precedence 1: Explicit height overrides levels & typology
  const tier1 = resolveBuildingHeight({
    height: "18 m",
    levels: "2",
    building: "industrial",
    source: "OpenStreetMap",
    sourceType: "OPEN_DATA",
    originalProperties: { building: "industrial", height: "18 m", "building:levels": "2" },
  });
  assert.equal(tier1.provenance, "osm_height");
  assert.equal(tier1.heightMeters, 18);
  assert.equal(tier1.isEstimated, false);

  // Precedence 2: Valid building:levels uses typology floor height (commercial 3.5 m/level)
  const tier2 = resolveBuildingHeight({
    height: "invalid",
    levels: "3",
    building: "commercial",
    source: "OpenStreetMap",
    sourceType: "OPEN_DATA",
    originalProperties: { building: "commercial", "building:levels": "3" },
  });
  assert.equal(tier2.provenance, "osm_levels_estimate");
  assert.equal(tier2.heightMeters, 10.5);
  assert.equal(tier2.isEstimated, true);

  // Precedence 3: Explicitly tagged typology
  const tier3 = resolveBuildingHeight({
    building: "apartments",
    source: "OpenStreetMap",
    sourceType: "OPEN_DATA",
    originalProperties: { building: "apartments" },
  });
  assert.equal(tier3.provenance, "typology_estimate");
  assert.equal(tier3.heightMeters, 12.0);
  assert.equal(tier3.isEstimated, true);

  // Precedence 4: Generic untagged building=yes fallback
  const tier4 = resolveBuildingHeight({
    building: "yes",
    source: "OpenStreetMap",
    sourceType: "OPEN_DATA",
    originalProperties: { building: "yes" },
  });
  assert.equal(tier4.provenance, "generic_fallback");
  assert.equal(tier4.heightMeters, 5.0);
  assert.equal(tier4.isEstimated, true);

  // Calibrated vertical scale = WORLD_SCALE * verticalExaggeration (0.035 at 10x, never 0.18)
  setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  assert.ok(Math.abs(buildingHeightMetersToWorldUnits(10, 10) - 10 * WORLD_SCALE * 10) < 1e-9);
  assert.ok(Math.abs(buildingHeightMetersToWorldUnits(10, 20) - 10 * WORLD_SCALE * 20) < 1e-9);
});

test("Phase 3A.3D.2: 2.5D mode scales building height around plinth base without detaching from valley or hill terrain", () => {
  setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  const realDem = parseValidatedTerrainGrid(
    readRepoJson("data/dem/derived/tiruppur-copernicus-glo30-grid.json"),
  );

  // One building in lowland valley near Orathapalayam edge (~230 m < 288 m datum -> negative Y)
  // and one on elevated hill terrain (~340 m > 288 m datum -> positive Y)
  const testDataset = parseGeoJSONToBuildingDataset({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        id: "way/900001",
        properties: { building: "commercial", height: "10" },
        geometry: {
          type: "Polygon",
          coordinates: [[[77.49, 11.105], [77.4904, 11.105], [77.4904, 11.1054], [77.49, 11.1054], [77.49, 11.105]]],
        },
      },
      {
        type: "Feature",
        id: "way/900002",
        properties: { building: "residential", height: "10" },
        geometry: {
          type: "Polygon",
          coordinates: [[[77.21, 11.18], [77.2104, 11.18], [77.2104, 11.1804], [77.21, 11.1804], [77.21, 11.18]]],
        },
      },
    ],
  });

  const ctx = makeTestContext(realDem, testDataset);
  const res3d = buildUrbanLayer(ctx, { heightScaleFactor: VIEW_MODE_3D_HEIGHT_SCALE });

  const extractMinMaxYByFeature = (group: THREE.Group) => {
    const out = new Map<string, { minY: number; maxY: number; baseYMin: number; roofDeltaMax: number }>();
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.userData?.isBatchedBuildings) return;
      const pos = child.geometry.getAttribute("position");
      const baseY = child.geometry.getAttribute("baseY");
      const delta = child.geometry.getAttribute("heightDelta");
      const ranges = child.userData.triangleRanges as Array<{
        startTriangle: number;
        endTriangle: number;
        metadata: { featureId: string };
      }>;
      for (const r of ranges) {
        let minY = Infinity;
        let maxY = -Infinity;
        let baseYMin = Infinity;
        let roofDeltaMax = 0;
        for (let t = r.startTriangle; t <= r.endTriangle; t++) {
          for (let k = 0; k < 3; k++) {
            const vi = t * 3 + k;
            const y = pos.getY(vi);
            const by = baseY.getX(vi);
            const dy = delta.getX(vi);
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            if (by < baseYMin) baseYMin = by;
            if (dy > roofDeltaMax) roofDeltaMax = dy;
          }
        }
        out.set(r.metadata.featureId, { minY, maxY, baseYMin, roofDeltaMax });
      }
    });
    return out;
  };

  const bounds3d = extractMinMaxYByFeature(res3d.buildingsGroup);
  applyBuildingViewModeScale(res3d.buildingsGroup, VIEW_MODE_25D_HEIGHT_SCALE);
  assert.equal(res3d.buildingsGroup.scale.y, 1.0);
  const bounds25d = extractMinMaxYByFeature(res3d.buildingsGroup);

  for (const id of ["way/900001", "way/900002"]) {
    const b3 = bounds3d.get(id)!;
    const b25 = bounds25d.get(id)!;
    assert.ok(b3 && b25);
    // Ground foundation baseY did NOT shift at all when switching to 2.5D!
    assert.ok(Math.abs(b3.minY - b25.minY) < 1e-6);
    // Top height above plinth scaled cleanly by 0.25x
    const fullH = b3.roofDeltaMax;
    assert.ok(Math.abs(fullH - 10 * WORLD_SCALE * 10) < 1e-5);
    assert.ok(Math.abs((b3.maxY - b25.maxY) - fullH * 0.75) < 1e-5);
  }
  disposeObject3DResources(res3d.buildingsGroup, { clearChildren: true });
});

test("Phase 3A.3D.2: Missing/NoData DEM cells skip building footprints without mutating TerrainGrid or fabricating terrain", () => {
  const realRaw = readRepoJson("data/dem/derived/tiruppur-copernicus-glo30-grid.json");
  const nodataElevations = realRaw.elevations.map((_: number, idx: number) =>
    idx === 0 ? 250 : idx === 1 ? 400 : null,
  );
  const clonedRaw = {
    ...realRaw,
    elevations: nodataElevations,
    minElevation: 250,
    maxElevation: 400,
    metadata: { ...realRaw.metadata, nodataCount: nodataElevations.length - 2 },
  };
  const nodataGrid = parseValidatedTerrainGrid(clonedRaw, { allowNoData: true });
  const beforeElev = Float32Array.from(nodataGrid.elevations);

  const b2 = readRepoJson("public/geo/tiruppur-urban-buildings.geojson");
  const dataset = parseGeoJSONToBuildingDataset({
    type: "FeatureCollection",
    features: b2.features.slice(0, 10),
  });
  const ctx = makeTestContext(nodataGrid, dataset);
  const res = buildUrbanLayer(ctx);

  assert.equal(res.featureCount, 0);
  assert.equal(res.stats.unavailableDemPolygons, 10);
  assert.equal(res.stats.drawCalls, 0);
  for (let i = 0; i < beforeElev.length; i++) {
    if (Number.isNaN(beforeElev[i])) assert.ok(Number.isNaN(nodataGrid.elevations[i]));
    else assert.equal(nodataGrid.elevations[i], beforeElev[i]);
  }
});

test("Phase 3A.3D.2: Real Tiruppur OSM buildings batch into <=5 draw calls, remove 196 synthetic tanks, resolve individual metadata, and dispose cleanly", () => {
  setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  const realDem = parseValidatedTerrainGrid(
    readRepoJson("data/dem/derived/tiruppur-copernicus-glo30-grid.json"),
  );
  const b1 = readRepoJson("public/geo/tiruppur-buildings.geojson");
  const b2 = readRepoJson("public/geo/tiruppur-urban-buildings.geojson");
  const b3 = readRepoJson("public/geo/tiruppur-buildings-expanded-urban-extent.geojson");
  const dataset = parseGeoJSONToBuildingDataset(b1, b2, b3);
  assert.ok(dataset);

  const ctx = makeTestContext(realDem, dataset);
  const terrainRes = buildTerrainLayer(ctx);
  const res = buildUrbanLayer(ctx, { bounds: getTerrainCanvasBounds() });

  // Counts & canvas clipping verification
  assert.equal(res.stats.inputFeatures, 629);
  assert.equal(res.stats.clippedOutPolygons, 69);
  assert.equal(res.stats.renderedPolygons, 560);
  assert.equal(res.stats.preservedHoleCount, 2);
  assert.equal(res.stats.rooftopTankMeshes, 0);

  // Confirm ZERO rooftop_tank meshes and ZERO origin-stacked columns
  let tankMeshCount = 0;
  res.buildingsGroup.traverse((child) => {
    if (child.userData?.type === "rooftop_tank") tankMeshCount++;
  });
  assert.equal(tankMeshCount, 0);

  // Confirm batched draw calls <= 5 (and <= 10 limit)
  assert.ok(res.stats.drawCalls >= 1 && res.stats.drawCalls <= 5);
  assert.equal(res.buildingsGroup.children.length, res.stats.drawCalls);

  // Verify individual building triangle-range resolution & metadata integrity
  const partitioned = partitionSelectableTargets(ctx.interactiveObjects, terrainRes.terrainMesh);
  assert.equal(partitioned.hoverTargets.length, res.stats.drawCalls);

  const resolvedIds = new Set<string>();
  for (const child of res.buildingsGroup.children) {
    assert.ok(child instanceof THREE.Mesh);
    const ranges = child.userData.triangleRanges;
    assert.ok(Array.isArray(ranges) && ranges.length > 0);
    for (const r of [ranges[0], ranges[Math.floor(ranges.length / 2)], ranges[ranges.length - 1]]) {
      const hitMeta = resolveBuildingHitByFaceIndex(child, r.startTriangle);
      assert.ok(hitMeta);
      assert.equal(hitMeta.featureId, r.metadata.featureId);
      assert.equal(hitMeta.source, "OpenStreetMap");
      assert.equal(hitMeta.sourceType, "OPEN_DATA");
      assert.ok(hitMeta.heightMeters > 0);
      assert.ok(
        ["osm_height", "osm_levels_estimate", "typology_estimate", "generic_fallback"].includes(
          hitMeta.heightProvenance,
        ),
      );
      resolvedIds.add(hitMeta.featureId);
    }
  }
  assert.ok(resolvedIds.size >= 5);

  // Verify full GPU resource disposal
  const disposalStats = disposeObject3DResources(res.buildingsGroup, { clearChildren: true });
  disposeObject3DResources(terrainRes.terrainGroup, { clearChildren: true });
  disposeObject3DResources(terrainRes.contourGroup, { clearChildren: true });
  assert.equal(disposalStats.geometriesDisposed, res.stats.drawCalls);
  assert.equal(disposalStats.materialsDisposed, res.stats.drawCalls);
  assert.equal(res.buildingsGroup.children.length, 0);
});
