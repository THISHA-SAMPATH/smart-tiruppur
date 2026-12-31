import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import {
  DEFAULT_VERTICAL_EXAGGERATION,
  geoTo3D,
  sampleTiruppurElevation,
  setActiveTerrainGrid,
  setVerticalExaggeration,
  vector3DToGeo,
  WORLD_SCALE,
} from "../lib/geo/projection";
import { parseValidatedTerrainGrid } from "../lib/digital-twin/dem-grid";
import {
  buildHydrologyLayers,
  buildSimulatedSourceTransport,
  parseGeoJSONToHydrologyDataset,
} from "../lib/digital-twin/hydrology";
import {
  applyIndustrialTraceHighlight,
  buildIndustrialLayer,
  pointOnRoute,
  INDUSTRIAL_UNITS_GEO,
  resolveIndustrialUnitHit,
  resolveOutfallHit,
} from "../lib/digital-twin/industrial";
import { buildInfrastructureLayer } from "../lib/digital-twin/infrastructure";
import {
  buildSensorLayer,
  parseTNPCBStationsJson,
  resolveStationHit,
} from "../lib/digital-twin/sensors";
import { buildVegetationLayer } from "../lib/digital-twin/vegetation";
import { disposeObject3DResources } from "../lib/digital-twin/renderer-lifecycle";
import type { LayerBuilderContext } from "../lib/digital-twin/types";

interface LayerMetrics {
  meshes: number;
  lines: number;
  instanced: number;
  drawCalls: number;
  uniqueGeometries: number;
  uniqueMaterials: number;
}

function measureLayerGroup(root: THREE.Object3D): LayerMetrics {
  let meshes = 0;
  let lines = 0;
  let instanced = 0;
  const geometries = new Set<string>();
  const materials = new Set<string>();

  root.traverse((obj) => {
    const asAny = obj as unknown as {
      isMesh?: boolean;
      isInstancedMesh?: boolean;
      isLine?: boolean;
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (asAny.isMesh) {
      meshes++;
      if (asAny.isInstancedMesh) instanced++;
    } else if (asAny.isLine) {
      lines++;
    } else {
      return;
    }
    if (asAny.geometry) geometries.add(asAny.geometry.uuid);
    const mats = Array.isArray(asAny.material) ? asAny.material : [asAny.material];
    mats.forEach((m) => {
      if (m) materials.add(m.uuid);
    });
  });

  return {
    meshes,
    lines,
    instanced,
    drawCalls: meshes + lines,
    uniqueGeometries: geometries.size,
    uniqueMaterials: materials.size,
  };
}

function loadRealisticContext(): LayerBuilderContext {
  const demRaw = JSON.parse(
    fs.readFileSync(
      path.join(process.cwd(), "data/dem/derived/tiruppur-copernicus-glo30-grid.json"),
      "utf8",
    ),
  );
  const dem = parseValidatedTerrainGrid(demRaw);
  setActiveTerrainGrid(dem);
  setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);

  const riverRaw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "public/geo/noyyal-river.geojson"), "utf8"),
  );
  const hydroDataset = parseGeoJSONToHydrologyDataset(riverRaw, "OpenStreetMap", "OPEN_DATA");
  const ctx: LayerBuilderContext = {
    scene: new THREE.Scene(),
    interactiveObjects: [],
    geoTo3D,
    vector3DToGeo,
    sampleElevation: sampleTiruppurElevation,
    terrainGrid: dem,
    hydrologyDataset: hydroDataset,
    activeWaterwayCurve: null,
  };
  const hydro = buildHydrologyLayers(ctx);
  ctx.activeWaterwayCurve = hydro.riverCurve;
  return ctx;
}

test("Phase 3A.3E.3: All environmental overlays stay within batched draw-call and material budgets", () => {
  const ctx = loadRealisticContext();
  const stationsRaw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "public/geo/tnpcb-noyyal-stations.json"), "utf8"),
  );
  const tnpcbStations = parseTNPCBStationsJson(stationsRaw);

  const industrial = buildIndustrialLayer(ctx);
  const transport = buildSimulatedSourceTransport(industrial.outfallConnections);
  const sensors = buildSensorLayer(ctx, industrial.outfallConnections, true, { tnpcbStations });
  const infrastructure = buildInfrastructureLayer(ctx);
  const vegetation = buildVegetationLayer(ctx);

  const metrics = {
    industrialUnits: measureLayerGroup(industrial.unitsGroup),
    dischargePaths: measureLayerGroup(industrial.dischargePathsGroup),
    simulatedTransport: measureLayerGroup(transport.group),
    monitoringStations: measureLayerGroup(sensors.sensorsGroup),
    sourceInfluence: measureLayerGroup(sensors.sourceSensorInfluenceGroup),
    infrastructure: measureLayerGroup(infrastructure.infrastructureGroup),
    vegetation: measureLayerGroup(vegetation.vegetationGroup),
  };

  assert.ok(metrics.industrialUnits.drawCalls <= 5, `industrialUnits=${metrics.industrialUnits.drawCalls}`);
  assert.equal(metrics.industrialUnits.instanced, 5);
  assert.ok(metrics.dischargePaths.drawCalls <= 5, `dischargePaths=${metrics.dischargePaths.drawCalls}`);
  assert.ok(metrics.simulatedTransport.drawCalls <= 1, `simulatedTransport=${metrics.simulatedTransport.drawCalls}`);
  assert.equal(metrics.simulatedTransport.instanced, 1);
  assert.ok(metrics.monitoringStations.drawCalls <= 3, `monitoringStations=${metrics.monitoringStations.drawCalls}`);
  assert.equal(metrics.monitoringStations.instanced, 3);
  assert.ok(metrics.sourceInfluence.drawCalls <= 2, `sourceInfluence=${metrics.sourceInfluence.drawCalls}`);
  assert.ok(metrics.infrastructure.drawCalls <= 6, `infrastructure=${metrics.infrastructure.drawCalls}`);
  assert.equal(metrics.infrastructure.instanced, 6);
  assert.ok(metrics.vegetation.drawCalls <= 2, `vegetation=${metrics.vegetation.drawCalls}`);
  assert.equal(metrics.vegetation.instanced, 2);

  const combinedOverlayDrawCalls = Object.values(metrics).reduce(
    (sum, entry) => sum + entry.drawCalls,
    0,
  );
  assert.ok(
    combinedOverlayDrawCalls < 25,
    `Expected combined module overlay draw calls < 25, got ${combinedOverlayDrawCalls}`,
  );
});

test("Phase 3A.3E.3: Instanced raycast hit resolution, outfall LineSegments lookup, and TRACE highlight isolation", () => {
  const ctx = loadRealisticContext();
  const stationsRaw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "public/geo/tnpcb-noyyal-stations.json"), "utf8"),
  );
  const tnpcbStations = parseTNPCBStationsJson(stationsRaw);

  const industrial = buildIndustrialLayer(ctx);
  const sensors = buildSensorLayer(ctx, industrial.outfallConnections, true, { tnpcbStations });

  // 1. Industrial unit instance resolution
  const bodiesBatch = industrial.unitsGroup.getObjectByName(
    "Simulated_Units_Bodies_Batch",
  ) as THREE.InstancedMesh;
  assert.ok(bodiesBatch?.isInstancedMesh);
  assert.equal(bodiesBatch.count, INDUSTRIAL_UNITS_GEO.length);

  const hit0 = resolveIndustrialUnitHit(bodiesBatch, 0);
  const hit6 = resolveIndustrialUnitHit(bodiesBatch, 6);
  const hitInvalid = resolveIndustrialUnitHit(bodiesBatch, 999);
  assert.equal(hit0?.unit.unit_id, "sim_unit_001");
  assert.equal(hit6?.unit.unit_id, "sim_unit_007");
  assert.equal(hitInvalid, null);

  // 2. Outfall InstancedMesh + LineSegments vertex-pair hit resolution
  const outfallMesh = industrial.dischargePathsGroup.getObjectByName(
    "Simulated_Outfalls_Batch",
  ) as THREE.InstancedMesh;
  const dischargeLines = industrial.dischargePathsGroup.getObjectByName(
    "Simulated_Discharge_Lines_Batch",
  ) as THREE.LineSegments;
  assert.ok(outfallMesh?.isInstancedMesh);
  assert.ok(dischargeLines instanceof THREE.LineSegments);

  const outfallByInstance = resolveOutfallHit(outfallMesh, 3);
  const outfallByLineVertexA = resolveOutfallHit(dischargeLines, undefined, 6);
  const outfallByLineVertexB = resolveOutfallHit(dischargeLines, undefined, 7);
  assert.equal(outfallByInstance?.outfall.outfall_id, "sim_outfall_004");
  assert.equal(outfallByLineVertexA?.outfall.outfall_id, "sim_outfall_004");
  assert.equal(outfallByLineVertexB?.outfall.outfall_id, "sim_outfall_004");

  // 3. TNPCB station hit resolution preserves null measurements and out-of-canvas Orathapalayam filter
  const beaconBatch = sensors.sensorsGroup.getObjectByName(
    "TNPCB_Station_Beacons_Batch",
  ) as THREE.InstancedMesh;
  assert.ok(beaconBatch?.isInstancedMesh);
  assert.equal(sensors.renderedStations.length, 2);
  assert.equal(sensors.outOfCanvasStations.length, 1);

  const st0 = resolveStationHit(beaconBatch, 0);
  const st1 = resolveStationHit(beaconBatch, 1);
  assert.ok(st0);
  assert.ok(st1);
  assert.equal(st0.parameters.ph, null);
  assert.equal(st1.parameters.tds_mg_l, null);
  assert.equal(resolveStationHit(beaconBatch, 2), null);

  // 4. TRACE highlight scales selected unit instance to 1.4x and siblings to 0.65x
  const tracePos = applyIndustrialTraceHighlight(industrial.unitsGroup, "sim_unit_007");
  assert.ok(tracePos);
  const mSelected = new THREE.Matrix4();
  const mSibling = new THREE.Matrix4();
  const sSelected = new THREE.Vector3();
  const sSibling = new THREE.Vector3();
  bodiesBatch.getMatrixAt(6, mSelected);
  bodiesBatch.getMatrixAt(0, mSibling);
  sSelected.setFromMatrixScale(mSelected);
  sSibling.setFromMatrixScale(mSibling);
  assert.ok(Math.abs(sSelected.x - 1.4) < 1e-5);
  assert.ok(Math.abs(sSibling.x - 0.65) < 1e-5);

  applyIndustrialTraceHighlight(industrial.unitsGroup, null);
  bodiesBatch.getMatrixAt(6, mSelected);
  bodiesBatch.getMatrixAt(0, mSibling);
  sSelected.setFromMatrixScale(mSelected);
  sSibling.setFromMatrixScale(mSibling);
  assert.ok(Math.abs(sSelected.x - 1.0) < 1e-5);
  assert.ok(Math.abs(sSibling.x - 1.0) < 1e-5);
});

test("3D twin draws no pathway, particles or sensor links beyond the 2,500 m limit", () => {
  const ctx = loadRealisticContext();
  const industrial = buildIndustrialLayer(ctx);
  const connected = new Set(industrial.outfallConnections.map((c) => c.unit.unit_id));

  assert.equal(industrial.unitInstances.length, 12);
  assert.equal(industrial.outfallConnections.length, 11);
  assert.ok(!connected.has("sim_unit_009"));
  const refused = industrial.outfallRoutes.get("sim_unit_009");
  assert.equal(refused?.status, "TOO_FAR");
  assert.ok(Math.abs(refused!.distanceMeters! - 3740) < 10);
  assert.equal(
    industrial.outfallInstances.find((r) => r.unit.unit_id === "sim_unit_009")?.connectionLabel,
    "NO PATHWAY DRAWN",
  );

  const transport = buildSimulatedSourceTransport(industrial.outfallConnections);
  assert.ok(transport.particles.every((p) => p.connection.unit.unit_id !== "sim_unit_009"));

  // Every route runs along the terrain from the outfall's own waterway to the main river.
  assert.ok(industrial.outfallConnections.every((c) => c.joinsMainRiver));
  const onTributary = industrial.outfallConnections.filter((c) => !c.waterwayName.startsWith("Noyyal"));
  assert.equal(onTributary.length, 5);
  assert.ok(onTributary.every((c) => c.tributaryLength > 0));
  for (const { route, outfallPosition, overlandDistanceMeters } of industrial.outfallConnections) {
    const drawn = Math.hypot(route.points[0].x - outfallPosition.x, route.points[0].z - outfallPosition.z) / WORLD_SCALE;
    assert.ok(Math.abs(drawn - overlandDistanceMeters) < 5 + overlandDistanceMeters * 0.01, `${drawn} vs ${overlandDistanceMeters}`);
    assert.ok(pointOnRoute(route, 0).distanceTo(route.points[0]) < 1e-9);
    assert.ok(pointOnRoute(route, 1).distanceTo(route.points[route.points.length - 1]) < 1e-9);
  }

  // Without mapped waterways nothing is drawn, even when a fallback river curve exists.
  const unmapped = buildIndustrialLayer({ ...ctx, hydrologyDataset: null });
  assert.equal(unmapped.outfallConnections.length, 0);
});

test("Phase 3A.3E.3: disposeObject3DResources disposes InstancedMesh and LineSegments geometries/materials cleanly", () => {
  const ctx = loadRealisticContext();
  const stationsRaw = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "public/geo/tnpcb-noyyal-stations.json"), "utf8"),
  );
  const tnpcbStations = parseTNPCBStationsJson(stationsRaw);

  const root = new THREE.Group();
  const industrial = buildIndustrialLayer(ctx);
  const transport = buildSimulatedSourceTransport(industrial.outfallConnections);
  const sensors = buildSensorLayer(ctx, industrial.outfallConnections, true, { tnpcbStations });
  const infrastructure = buildInfrastructureLayer(ctx);
  const vegetation = buildVegetationLayer(ctx);

  root.add(
    industrial.unitsGroup,
    industrial.dischargePathsGroup,
    transport.group,
    sensors.sensorsGroup,
    sensors.sourceSensorInfluenceGroup,
    infrastructure.infrastructureGroup,
    vegetation.vegetationGroup,
  );

  const disposedGeo = new Set<string>();
  const disposedMat = new Set<string>();
  let instancedDisposeCalls = 0;

  root.traverse((node) => {
    const asAny = node as unknown as {
      isInstancedMesh?: boolean;
      dispose?: () => void;
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (asAny.isInstancedMesh && typeof asAny.dispose === "function") {
      const origDispose = asAny.dispose.bind(asAny);
      asAny.dispose = () => {
        instancedDisposeCalls++;
        origDispose();
      };
    }
    if (asAny.geometry) {
      const origG = asAny.geometry.dispose.bind(asAny.geometry);
      asAny.geometry.dispose = () => {
        disposedGeo.add(asAny.geometry!.uuid);
        origG();
      };
    }
    const mats = Array.isArray(asAny.material) ? asAny.material : [asAny.material];
    mats.forEach((m) => {
      if (!m) return;
      const origM = m.dispose.bind(m);
      m.dispose = () => {
        disposedMat.add(m.uuid);
        origM();
      };
    });
  });

  const stats = disposeObject3DResources(root);
  assert.ok(instancedDisposeCalls >= 17, `Expected >=17 InstancedMesh.dispose calls, got ${instancedDisposeCalls}`);
  assert.ok(stats.geometriesDisposed >= 19, `Expected >=19 disposed geometries, got ${stats.geometriesDisposed}`);
  assert.ok(stats.materialsDisposed >= 18, `Expected >=18 disposed materials, got ${stats.materialsDisposed}`);
  assert.equal(disposedGeo.size, stats.geometriesDisposed);
  assert.equal(disposedMat.size, stats.materialsDisposed);
});
