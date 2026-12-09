import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import {
  DEFAULT_VERTICAL_EXAGGERATION,
  elevationMetersToWorldY,
  geoTo3D,
  sampleTerrainGridMeters,
  sampleTiruppurElevation,
  setActiveTerrainGrid,
  setVerticalExaggeration,
  vector3DToGeo,
} from "../lib/geo/projection";
import { parseValidatedTerrainGrid } from "../lib/digital-twin/dem-grid";
import { getTerrainCanvasBounds } from "../lib/digital-twin/terrain";
import { parseGeoJSONToHydrologyDataset, buildHydrologyLayers } from "../lib/digital-twin/hydrology";
import {
  buildIndustrialLayer,
  INDUSTRIAL_OUTFALLS,
  INDUSTRIAL_UNITS_GEO,
} from "../lib/digital-twin/industrial";
import { buildInfrastructureLayer } from "../lib/digital-twin/infrastructure";
import {
  buildSensorLayer,
  parseTNPCBStationsJson,
  sampleGroundedWorldPosition,
} from "../lib/digital-twin/sensors";
import { buildVegetationLayer } from "../lib/digital-twin/vegetation";
import { FALLBACK_UNITS } from "../lib/ledger/fallback-units";
import {
  buildIndustrialAreaPopupContent,
  getIndustrialAreaDisplayMetadata,
} from "../lib/digital-twin/industrial-area-display";
import { osmToGeoJSON } from "../scripts/fetch-industrial-areas.js";
import type { LayerBuilderContext, TerrainGrid } from "../lib/digital-twin/types";

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), "utf8");
}

function readRepoJson(relPath: string): any {
  return JSON.parse(readRepoFile(relPath));
}

function makeTestContext(grid: TerrainGrid | null): LayerBuilderContext {
  setActiveTerrainGrid(grid);
  return {
    scene: new THREE.Scene(),
    interactiveObjects: [],
    geoTo3D,
    vector3DToGeo,
    sampleElevation: sampleTiruppurElevation,
    terrainGrid: grid,
  };
}

test("Phase 3A.3E.2: TNPCB station metadata preserves real attribution, null readings, and excludes out-of-canvas Orathapalayam without clamping", () => {
  setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  const dem = parseValidatedTerrainGrid(
    readRepoJson("data/dem/derived/tiruppur-copernicus-glo30-grid.json"),
  );
  const rawStations = readRepoJson("public/geo/tnpcb-noyyal-stations.json");
  const bounds = getTerrainCanvasBounds();
  const parsed = parseTNPCBStationsJson(rawStations, bounds);

  assert.equal(parsed.length, 3);
  for (const station of parsed) {
    assert.equal(station.sourceType, "OPEN_DATA");
    assert.match(station.source, /Tamil Nadu Environment Policy Note/i);
    assert.equal(station.measurementsAvailable, false);
    assert.equal(
      station.measurementAvailabilityMessage,
      "Measurements unavailable — no observed readings supplied in the current dataset.",
    );
    assert.equal(station.parameters.ph, null);
    assert.equal(station.parameters.tds_mg_l, null);
    assert.equal(station.parameters.do_mg_l, null);
    assert.equal(station.parameters.bod_mg_l, null);
    assert.equal(station.parameters.tss_mg_l, null);
    assert.equal(station.parameters.ec_us_cm, null);
  }

  // Orathapalayam Dam (lon 77.53981) lies outside terrain canvas (maxLon ~77.5247)
  const orathapalayam = parsed.find((s) => s.station_id === "tnpcb_noyyal_003")!;
  assert.ok(orathapalayam);
  assert.equal(orathapalayam.latitude, 11.11084);
  assert.equal(orathapalayam.longitude, 77.53981);
  assert.equal(orathapalayam.inCanvas, false);
  assert.equal(orathapalayam.coverageStatus, "OUT_OF_CANVAS");

  const hydroJson = readRepoJson("public/geo/noyyal-river.geojson");
  const ctx = makeTestContext(dem);
  ctx.hydrologyDataset = parseGeoJSONToHydrologyDataset(hydroJson, "OpenStreetMap", "OPEN_DATA");
  const hydroRes = buildHydrologyLayers(ctx);
  ctx.activeWaterwayCurve = hydroRes.riverCurve;

  const prevInteractiveLen = ctx.interactiveObjects.length;
  const sensorRes = buildSensorLayer(ctx, [], hydroRes.isGisLoaded, {
    tnpcbStations: parsed,
    bounds,
  });

  // Exactly 2 in-canvas stations batched into 3 InstancedMeshes (1 interactive beacon batch of count 2),
  // with Orathapalayam retained in outOfCanvasStations
  assert.equal(sensorRes.renderedStations.length, 2);
  assert.equal(sensorRes.sensorsGroup.children.length, 3);
  assert.equal(ctx.interactiveObjects.length - prevInteractiveLen, 1);
  const beaconBatch = sensorRes.sensorsGroup.getObjectByName(
    "TNPCB_Station_Beacons_Batch",
  ) as THREE.InstancedMesh;
  assert.ok(beaconBatch?.isInstancedMesh);
  assert.equal(beaconBatch.count, 2);
  assert.equal(sensorRes.outOfCanvasStations.length, 1);
  assert.equal(sensorRes.outOfCanvasStations[0].station_id, "tnpcb_noyyal_003");
  assert.equal(sensorRes.outOfCanvasStations[0].longitude, 77.53981);

  // Verify grounded terrain Y via InstancedMesh base matrix (TNPCB_Station_Bases_Batch sits at gPos.y + 0.03)
  const baseBatch = sensorRes.sensorsGroup.getObjectByName(
    "TNPCB_Station_Bases_Batch",
  ) as THREE.InstancedMesh;
  assert.ok(baseBatch?.isInstancedMesh);
  const stationMat = new THREE.Matrix4();
  const stationPos = new THREE.Vector3();
  for (let i = 0; i < sensorRes.renderedStations.length; i++) {
    const st = sensorRes.renderedStations[i];
    baseBatch.getMatrixAt(i, stationMat);
    stationPos.setFromMatrixPosition(stationMat);
    const groundYAtStation = stationPos.y - 0.03;
    const expected = sampleGroundedWorldPosition(st.latitude, st.longitude, ctx, 0.025);
    assert.equal(expected.available, true);
    assert.ok(Math.abs(groundYAtStation - expected.position.y) < 1e-6);
    const demWorldY = elevationMetersToWorldY(
      sampleTerrainGridMeters(st.latitude, st.longitude, dem)!,
      DEFAULT_VERTICAL_EXAGGERATION,
    );
    assert.ok(groundYAtStation >= demWorldY + 0.024);
  }
});

test("Phase 3A.3E.2: Synthetic datasets resolve ID collisions, fix industrial GeoJSON attribution, and isolate default view", () => {
  // 1. No ID overlap between simulated units and fallback ledger units
  const ledgerIds = new Set(FALLBACK_UNITS.map((u) => u.unit_id));
  for (const simUnit of INDUSTRIAL_UNITS_GEO) {
    assert.equal(simUnit.unit_id.startsWith("sim_unit_"), true);
    assert.equal(ledgerIds.has(simUnit.unit_id), false);
    assert.equal(simUnit.provenance, "SIMULATED_DEMONSTRATION");
    assert.equal(simUnit.ledgerLinked, false);
  }
  for (const outfall of INDUSTRIAL_OUTFALLS) {
    assert.equal(outfall.outfall_id.startsWith("sim_outfall_"), true);
    assert.equal(outfall.provenance, "SIMULATED_DEMONSTRATION");
  }

  // 2. tiruppur-industrial-areas.geojson no longer claims OpenStreetMap provenance
  const indAreas = readRepoJson("public/geo/tiruppur-industrial-areas.geojson");
  assert.equal(indAreas.features.length, 7);
  for (const f of indAreas.features) {
    assert.notEqual(f.properties.source, "OpenStreetMap");
    assert.equal(f.properties.sourceType, "SIMULATED_DEMONSTRATION");
  }

  // 3. Default /terrain layer toggles quarantine synthetic/procedural/modelled overlays
  const pageSrc = readRepoFile("app/terrain/page.tsx");
  assert.match(pageSrc, /units:\s*false/);
  assert.match(pageSrc, /dischargePaths:\s*false/);
  assert.match(pageSrc, /infrastructure:\s*false/);
  assert.match(pageSrc, /vegetation:\s*false/);
  assert.match(pageSrc, /sensors:\s*true/);

  // 4. Viewer removes duplicate RIVER_STATION_POINTS and attaches cluster userData directly to clusterBgMesh
  const viewerSrc = readRepoFile("components/Terrain3DViewer.tsx");
  assert.equal(viewerSrc.includes("RIVER_STATION_POINTS"), false);
  assert.match(viewerSrc, /clusterBgMesh\.userData\s*=\s*\{\s*type:\s*"cluster"/);

  // 5. InspectorPanel removes COMPLIANT, 92% (High), Industrial Density, Dyeing fallbacks & locks ledger button for sim_unit_*
  const inspectorSrc = readRepoFile("components/digital-twin/InspectorPanel.tsx");
  assert.equal(inspectorSrc.includes('92% (High)'), false);
  assert.equal(inspectorSrc.includes('"Industrial Density"'), false);
  assert.equal(inspectorSrc.includes('|| "Dyeing"'), false);
  assert.equal(inspectorSrc.includes('|| "COMPLIANT"'), false);
  assert.match(inspectorSrc, /isSimulatedFacilityId/);
});

test("industrial-area rendering and acquisition preserve source provenance and never invent fallback boundaries", () => {
  const mapPage = readRepoFile("components/TiruppurMap.tsx");
  assert.match(mapPage, /Industrial Areas — simulated demo polygons \(not authoritative\)/);

  const collection = readRepoJson("public/geo/tiruppur-industrial-areas.geojson");
  const metadata = getIndustrialAreaDisplayMetadata(collection.features[0], collection);
  const popup = buildIndustrialAreaPopupContent(metadata);

  assert.equal(metadata.sourceType, "SIMULATED_DEMONSTRATION");
  assert.match(popup, /Data class:<\/strong> SIMULATED_DEMONSTRATION/);
  assert.match(popup, /Source: Simulated Demonstration Polygons/);
  assert.match(popup, /not surveyed boundaries|not an authoritative industrial boundary/i);
  assert.doesNotMatch(popup, /Source: OpenStreetMap|OSM Feature/);

  const osm = osmToGeoJSON({
    elements: [
      { type: "node", id: 1, lon: 77.3, lat: 11.1 },
      { type: "node", id: 2, lon: 77.31, lat: 11.1 },
      { type: "node", id: 3, lon: 77.31, lat: 11.11 },
      { type: "node", id: 4, lon: 77.3, lat: 11.1 },
      { type: "way", id: 123, nodes: [1, 2, 3, 4], tags: { landuse: "industrial" } },
      { type: "way", id: 124, nodes: [1, 2, 3], tags: { landuse: "industrial" } },
    ],
  });

  assert.equal(osm.features.length, 1, "unclosed ways must not be turned into polygons");
  assert.equal(osm.features[0].id, "way/123");
  assert.equal(osm.features[0].properties.osm_id, 123);
  assert.equal(osm.sourceType, "OPEN_DATA");
  assert.equal(osm.license, "Open Database License (ODbL) 1.0");
  assert.equal(osm.features[0].properties.industrial_type, null);
  const osmPopup = buildIndustrialAreaPopupContent(
    getIndustrialAreaDisplayMetadata(osm.features[0], osm),
  );
  assert.match(osmPopup, /OpenStreetMap contributors/);
  assert.match(osmPopup, /Open Database License \(ODbL\) 1\.0/);
  assert.match(osmPopup, /openstreetmap\.org\/copyright/);

  const empty = osmToGeoJSON({ elements: [] });
  assert.equal(empty.features.length, 0, "empty acquisition must not synthesize industrial geometry");
});

test("Phase 3A.3E.2: Industrial, infrastructure, vegetation, and stations ground to Copernicus DEM and skip NoData/out-of-bounds", () => {
  setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  const dem = parseValidatedTerrainGrid(
    readRepoJson("data/dem/derived/tiruppur-copernicus-glo30-grid.json"),
  );
  const ctx = makeTestContext(dem);

  const indRes = buildIndustrialLayer(ctx);
  assert.equal(indRes.renderedCount, 12);
  const padsBatch = indRes.unitsGroup.getObjectByName(
    "Simulated_Units_Pads_Batch",
  ) as THREE.InstancedMesh;
  assert.ok(padsBatch?.isInstancedMesh);
  const unitMat = new THREE.Matrix4();
  const unitPos = new THREE.Vector3();
  for (let i = 0; i < indRes.renderedCount; i++) {
    const u = INDUSTRIAL_UNITS_GEO[i];
    padsBatch.getMatrixAt(i, unitMat);
    unitPos.setFromMatrixPosition(unitMat);
    const groundYAtUnit = unitPos.y - 0.02;
    const expected = sampleGroundedWorldPosition(u.lat, u.lon, ctx, 0.02);
    assert.equal(expected.available, true);
    assert.ok(Math.abs(groundYAtUnit - expected.position.y) < 1e-6);
    const demWorldY = elevationMetersToWorldY(
      sampleTerrainGridMeters(u.lat, u.lon, dem)!,
      DEFAULT_VERTICAL_EXAGGERATION,
    );
    assert.ok(groundYAtUnit >= demWorldY + 0.019);
  }

  const infraRes = buildInfrastructureLayer(ctx);
  assert.ok(infraRes.infrastructureGroup.children.length > 0);
  const vegRes = buildVegetationLayer(ctx);
  assert.ok(vegRes.vegetationGroup.children.length > 0);

  // Sparse NoData DEM grid matching valid min/max range -> skips out-of-coverage station cleanly
  const rawDem = readRepoJson("data/dem/derived/tiruppur-copernicus-glo30-grid.json");
  const sparseRaw = {
    ...rawDem,
    elevations: rawDem.elevations.map((_: number, idx: number) =>
      idx === 0 ? 250 : idx === 1 ? 400 : null,
    ),
    minElevation: 250,
    maxElevation: 400,
    metadata: { ...rawDem.metadata, nodataCount: rawDem.elevations.length - 2 },
  };
  const nodataDem = parseValidatedTerrainGrid(sparseRaw, { allowNoData: true });
  const nodataCtx = makeTestContext(nodataDem);
  const rawStations = readRepoJson("public/geo/tnpcb-noyyal-stations.json");
  const parsedStations = parseTNPCBStationsJson(rawStations, getTerrainCanvasBounds());
  const skippedStations = buildSensorLayer(nodataCtx, [], true, {
    tnpcbStations: parsedStations,
  });
  assert.equal(skippedStations.renderedStations.length, 0);
  assert.equal(skippedStations.unavailableDemStations.length, 2);
  assert.equal(skippedStations.outOfCanvasStations.length, 1);

  const skippedInd = buildIndustrialLayer(nodataCtx);
  assert.equal(skippedInd.renderedCount, 0);
  assert.equal(skippedInd.skippedOutOfBoundsOrNoDataCount, 12);
});
