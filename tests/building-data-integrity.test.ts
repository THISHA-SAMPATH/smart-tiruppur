import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test, { before } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as THREE from "three";
import {
  geoTo3D,
  sampleTiruppurElevation,
  setActiveTerrainGrid,
  vector3DToGeo,
} from "../lib/geo/projection";
import { parseValidatedTerrainGrid } from "../lib/digital-twin/dem-grid";
import {
  buildUrbanLayer,
  parseGeoJSONToBuildingDataset,
  resolveBuildingHeight,
  summarizeBuildingGeoJsonPipeline,
} from "../lib/digital-twin/urban";
import type { BuildingDatasetCountSummary } from "../lib/digital-twin/urban";
import type { LayerBuilderContext, TerrainGrid } from "../lib/digital-twin/types";

let STERI_SECTORS: typeof import("../lib/steri/dynamic").STERI_SECTORS;
let calculateSteri: typeof import("../lib/steri/calculator").calculateSteri;
let getServerBuildingPipelineSummary: typeof import("../lib/digital-twin/building-pipeline").getServerBuildingPipelineSummary;
let DataModelProvenancePanel: typeof import("../components/digital-twin/DataModelProvenancePanel").default;
let InspectorPanel: typeof import("../components/digital-twin/InspectorPanel").default;
let SteriInspectorModal: typeof import("../components/steri/SteriInspectorModal").default;

function readRepoJson(relPath: string): any {
  const fullPath = path.resolve(process.cwd(), relPath);
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

function makeRealDemTerrainGrid(): TerrainGrid {
  return parseValidatedTerrainGrid(
    readRepoJson("data/dem/derived/tiruppur-copernicus-glo30-grid.json"),
  );
}

before(async () => {
  const buildRoot = path.resolve(__dirname, "..");
  const projectRoot = process.cwd();
  const moduleInternals = Module as unknown as {
    _resolveFilename: (
      request: string,
      parent: NodeModule | undefined,
      isMain: boolean,
      options?: unknown,
    ) => string;
  };
  const origResolve = moduleInternals._resolveFilename;
  moduleInternals._resolveFilename = function (request, parent, isMain, options) {
    if (request.startsWith("@/")) {
      const mapped = path.join(buildRoot, request.slice(2));
      return origResolve.call(this, mapped, parent, isMain, options);
    }
    if (request.startsWith(projectRoot) && !request.includes("node_modules")) {
      const rel = path.relative(projectRoot, request);
      return origResolve.call(this, path.join(buildRoot, rel), parent, isMain, options);
    }
    return origResolve.call(this, request, parent, isMain, options);
  };

  ({ STERI_SECTORS } = await import("../lib/steri/dynamic"));
  ({ calculateSteri } = await import("../lib/steri/calculator"));
  ({ getServerBuildingPipelineSummary } = await import("../lib/digital-twin/building-pipeline"));
  ({ default: DataModelProvenancePanel } = await import("../components/digital-twin/DataModelProvenancePanel"));
  ({ default: InspectorPanel } = await import("../components/digital-twin/InspectorPanel"));
  ({ default: SteriInspectorModal } = await import("../components/steri/SteriInspectorModal"));
});

test("1. Canonical pipeline counts distinguish raw, polygon, deduplicated, in-canvas, rendered, and sector stages", () => {
  const b1 = readRepoJson("public/geo/tiruppur-buildings.geojson");
  const b2 = readRepoJson("public/geo/tiruppur-urban-buildings.geojson");
  const b3 = readRepoJson("public/geo/tiruppur-buildings-expanded-urban-extent.geojson");
  const b4 = readRepoJson("public/geo/tiruppur-building-points-urban-extent.geojson");

  const dataset = parseGeoJSONToBuildingDataset(b1, b2, b3, b4);
  const grid = makeRealDemTerrainGrid();
  setActiveTerrainGrid(grid);
  const ctx: LayerBuilderContext = {
    scene: new THREE.Scene(),
    interactiveObjects: [],
    geoTo3D,
    vector3DToGeo,
    sampleElevation: sampleTiruppurElevation,
    terrainGrid: grid,
    buildingsDataset: dataset,
  };
  const urbanRes = buildUrbanLayer(ctx);

  const serverSummary = getServerBuildingPipelineSummary();
  assert.ok(serverSummary, "Server building pipeline summary must load from public/geo");
  assert.equal(serverSummary.rawSourceFeatureCount, 1192);
  assert.equal(serverSummary.validPolygonFeatureCount, 1191);
  assert.equal(serverSummary.deduplicatedFootprintCount, 629);
  assert.equal(serverSummary.inCanvasFootprintCount, 560);
  assert.equal(serverSummary.clippedOutFootprintCount, 69);
  assert.equal(serverSummary.rendered3dBuildingCount, null);
  assert.equal(serverSummary.sectorAnalysisTotalCount, 226);
  assert.deepEqual(serverSummary.sectorAnalysisFootprintCounts, {
    angeripalayam: 7,
    kasipalayam: 6,
    firka_south: 162,
    firka_north: 42,
    arulpuram: 3,
    mangalam: 6,
  });

  const viewerSummary = summarizeBuildingGeoJsonPipeline({
    rawGeoJsons: [b1, b2, b3, b4],
    urbanStats: urbanRes.stats,
    sectors: STERI_SECTORS,
  });
  assert.equal(viewerSummary.rendered3dBuildingCount, 560);
  assert.equal(viewerSummary.deduplicatedFootprintCount, 629);
  assert.equal(viewerSummary.heightProvenanceCounts.osm_height, 0);
  assert.equal(viewerSummary.heightProvenanceCounts.osm_levels_estimate, 5);
  assert.equal(
    viewerSummary.heightProvenanceCounts.typology_estimate +
      viewerSummary.heightProvenanceCounts.generic_fallback,
    624,
  );
  assert.notEqual(viewerSummary.rawSourceFeatureCount, viewerSummary.deduplicatedFootprintCount);
  assert.notEqual(viewerSummary.deduplicatedFootprintCount, viewerSummary.inCanvasFootprintCount);
  assert.notEqual(viewerSummary.sectorAnalysisTotalCount, viewerSummary.deduplicatedFootprintCount);
});

test("2. No stale 218 count or hardcoded OSM_BUILDING_COUNTS map survives in active source files", () => {
  const dynamicSrc = fs.readFileSync(path.resolve(process.cwd(), "lib/steri/dynamic.ts"), "utf8");
  const protoSrc = fs.readFileSync(path.resolve(process.cwd(), "app/terrain-map-prototype/page.tsx"), "utf8");

  for (const [label, src] of [
    ["lib/steri/dynamic.ts", dynamicSrc],
    ["app/terrain-map-prototype/page.tsx", protoSrc],
  ] as const) {
    assert.equal(src.includes("OSM_BUILDING_COUNTS"), false, `${label} still references OSM_BUILDING_COUNTS`);
    assert.equal(src.includes("firka_south: 160"), false, `${label} still contains stale firka_south: 160`);
    assert.equal(src.includes("mangalam: 0"), false, `${label} still contains stale mangalam: 0`);
  }
});

test("3. STERI buildingExposure fails closed to null/UNAVAILABLE without summary and derives real counts when supplied", () => {
  const withoutSummary = calculateSteri();
  const mangalamMissing = withoutSummary.units.find((u) => u.id === "mangalam");
  assert.ok(mangalamMissing);
  assert.equal(mangalamMissing.buildingExposure.buildingCount, null);
  assert.equal(mangalamMissing.buildingExposure.sourceType, "UNAVAILABLE");
  assert.match(mangalamMissing.buildingExposure.countStageLabel || "", /Unavailable/i);

  const serverSummary = getServerBuildingPipelineSummary();
  const withSummary = calculateSteri({}, undefined, undefined, { buildingSummary: serverSummary });
  const sumSectorCounts = withSummary.units.reduce(
    (sum, u) => sum + (u.buildingExposure.buildingCount ?? 0),
    0,
  );
  assert.equal(sumSectorCounts, 226);

  const mangalam = withSummary.units.find((u) => u.id === "mangalam");
  const firkaSouth = withSummary.units.find((u) => u.id === "firka_south");
  assert.equal(mangalam?.buildingExposure.buildingCount, 6);
  assert.equal(firkaSouth?.buildingExposure.buildingCount, 162);
  assert.equal(firkaSouth?.buildingExposure.sourceType, "DERIVED");
  assert.equal(firkaSouth?.buildingExposure.deduplicatedDatasetCount, 629);
  assert.equal(firkaSouth?.buildingExposure.rawSourceFeatureCount, 1192);
  assert.equal(firkaSouth?.buildingExposure.inCanvasFootprintCount, 560);
  assert.match(firkaSouth?.buildingExposure.limitation || "", /incomplete Tiruppur city coverage/i);
  assert.match(firkaSouth?.buildingExposure.limitation || "", /not municipal engineering survey records/i);
});

test("4. Four height tiers distinguish OSM-supplied height, levels estimate, typology estimate, and generic fallback without municipal survey claims", () => {
  const tier1 = resolveBuildingHeight({
    height: "14.5",
    building: "commercial",
    source: "OpenStreetMap",
    sourceType: "OPEN_DATA",
    originalProperties: { building: "commercial", height: "14.5" },
  });
  const tier2 = resolveBuildingHeight({
    levels: "3",
    building: "commercial",
    source: "OpenStreetMap",
    sourceType: "OPEN_DATA",
    originalProperties: { building: "commercial", "building:levels": "3" },
  });
  const tier3 = resolveBuildingHeight({
    building: "industrial",
    source: "OpenStreetMap",
    sourceType: "OPEN_DATA",
    originalProperties: { building: "industrial" },
  });
  const tier4 = resolveBuildingHeight({
    building: "yes",
    source: "OpenStreetMap",
    sourceType: "OPEN_DATA",
    originalProperties: { building: "yes" },
  });

  assert.equal(tier1.provenance, "osm_height");
  assert.equal(tier1.isEstimated, false);
  assert.match(tier1.provenanceLabel, /OSM-supplied height/i);
  assert.match(tier1.assumptionNote, /community open data/i);

  assert.equal(tier2.provenance, "osm_levels_estimate");
  assert.equal(tier2.isEstimated, true);
  assert.match(tier2.provenanceLabel, /OSM-Supplied Levels \(Estimated Height\)/i);

  assert.equal(tier3.provenance, "typology_estimate");
  assert.equal(tier3.isEstimated, true);
  assert.match(tier3.provenanceLabel, /Typology-derived estimated height/i);

  assert.equal(tier4.provenance, "generic_fallback");
  assert.equal(tier4.isEstimated, true);
  assert.match(tier4.provenanceLabel, /Generic Assumed Height/i);

  for (const tier of [tier1, tier2, tier3, tier4]) {
    assert.equal(
      /surveyed municipal|municipal survey/i.test(tier.provenanceLabel),
      false,
      "Height provenance label must not claim municipal survey",
    );
    if (tier.isEstimated) {
      assert.equal(/\bmeasured\b/i.test(tier.provenanceLabel), false);
    }
  }
});

test("5. Provenance and inspector UI components render stage-specific counts and non-survey disclaimers", () => {
  const summary: BuildingDatasetCountSummary = {
    rawSourceFeatureCount: 1192,
    validPolygonFeatureCount: 1191,
    deduplicatedFootprintCount: 629,
    inCanvasFootprintCount: 560,
    clippedOutFootprintCount: 69,
    rendered3dBuildingCount: 560,
    sectorAnalysisFootprintCounts: {
      angeripalayam: 7,
      kasipalayam: 6,
      firka_south: 162,
      firka_north: 42,
      arulpuram: 3,
      mangalam: 6,
    },
    sectorAnalysisTotalCount: 226,
    heightProvenanceCounts: {
      osm_height: 0,
      osm_levels_estimate: 5,
      typology_estimate: 109,
      generic_fallback: 515,
    },
    coverageProvenanceNote: "Test open-data note",
  };

  const panelHtml = renderToStaticMarkup(
    React.createElement(DataModelProvenancePanel, {
      steriOverview: null,
      buildingSummary: summary,
    }),
  );
  assert.match(panelHtml, /1192 raw extract features/);
  assert.match(panelHtml, /1191 polygon features/);
  assert.match(panelHtml, /629 deduplicated footprints/);
  assert.match(panelHtml, /560 in-canvas \/ 560 3D rendered/);
  assert.match(panelHtml, /0 OSM height tags/);
  assert.match(panelHtml, /5 OSM levels estimates/);
  assert.match(panelHtml, /629\/629 estimated/);
  assert.match(panelHtml, /not municipal survey records/i);

  const buildingInspectorHtml = renderToStaticMarkup(
    React.createElement(InspectorPanel, {
      selectedNode: {
        id: "way/123",
        name: "OSM Building Footprint",
        type: "building",
        designation: "Residential · Mapped open-data geometry",
        status: "OPEN_DATA",
        raw: {
          source: "OpenStreetMap",
          featureId: "way/123",
          typology: "RESIDENTIAL",
          building: "yes",
          heightMeters: 5.0,
          heightProvenance: "generic_fallback",
          heightProvenanceLabel: "Generic assumed low-rise fallback (estimated)",
          isHeightEstimated: true,
        },
      },
      viewMode: "2.5D",
      onClose: () => {},
      onOpenProvenance: () => {},
    }),
  );
  assert.match(buildingInspectorHtml, /Mapped open data/);
  assert.match(buildingInspectorHtml, /ESTIMATED HEIGHT \(VIS\.\)/);
  assert.match(buildingInspectorHtml, /Partial community open-data extract/);

  const serverOverviewWithSummary = calculateSteri({}, undefined, undefined, { buildingSummary: summary });
  const sectorWithSummary = serverOverviewWithSummary.units.find((u) => u.id === "firka_south")!;
  const steriModalHtml = renderToStaticMarkup(
    React.createElement(SteriInspectorModal, {
      unit: sectorWithSummary,
      onClose: () => {},
    }),
  );
  assert.match(steriModalHtml, /162 deduplicated OSM footprints in sector radius/);
  assert.match(steriModalHtml, /1192 raw extract features/);
  assert.match(steriModalHtml, /629 deduplicated footprints/);

  const overviewNoSummary = calculateSteri();
  const sectorMissing = overviewNoSummary.units.find((u) => u.id === "firka_south")!;
  const missingModalHtml = renderToStaticMarkup(
    React.createElement(SteriInspectorModal, {
      unit: sectorMissing,
      onClose: () => {},
    }),
  );
  assert.match(missingModalHtml, /Unavailable \(building GeoJSON pipeline not supplied\)/);
});

