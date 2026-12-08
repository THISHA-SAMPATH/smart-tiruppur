import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import * as THREE from "three";
import { parseValidatedTerrainGrid } from "../lib/digital-twin/dem-grid";
import {
  buildFirkaGroundwaterOverlay,
  buildSteriRiskOverlay,
  buildTerrainDrapedOutlineSegments,
  buildTerrainDrapedPolygonMeshData,
  createCirclePolygonXZ,
  FIRKA_FILL_CLEARANCE,
  FIRKA_OUTLINE_CLEARANCE,
  resolveFirkaHitByFaceIndex,
  STERI_FILL_CLEARANCE,
  STERI_OUTLINE_CLEARANCE,
} from "../lib/digital-twin/overlays";
import { disposeObject3DResources } from "../lib/digital-twin/renderer-lifecycle";
import { buildTerrainLayer, createTerrainSurfaceSampler } from "../lib/digital-twin/terrain";
import { LayerBuilderContext, TerrainGrid } from "../lib/digital-twin/types";
import {
  DEFAULT_VERTICAL_EXAGGERATION,
  geoTo3D,
  sampleTiruppurElevation,
  setActiveTerrainGrid,
  setVerticalExaggeration,
  vector3DToGeo,
} from "../lib/geo/projection";
import { CGWB_TIRUPPUR_FIRKAS, getFallbackGroundwaterZones } from "../lib/groundwater/firka-registry";
import type { SpatialRiskUnit, SteriCityOverview } from "../lib/steri/types";

const ROOT_DIR = process.cwd();
const DEM_GRID_PATH = path.join(
  ROOT_DIR,
  "data",
  "dem",
  "derived",
  "tiruppur-copernicus-glo30-grid.json",
);
const FIRKA_GEOJSON_PATH = path.join(ROOT_DIR, "public", "geo", "tiruppur-firka-boundaries.geojson");

function createOverlayTestContext(terrainGrid: TerrainGrid | null): LayerBuilderContext {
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

function createSyntheticSlopedGrid(options?: { withNoDataHole?: boolean }): TerrainGrid {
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
      if (options?.withNoDataHole && row >= 29 && row <= 31 && col >= 29 && col <= 31) {
        elevations.push(Number.NaN);
        continue;
      }
      const dx = (lon - 77.34) * 35;
      const dz = (lat - 11.11) * 35;
      const elev = 308 + 16 * Math.exp(-((dx - dz) * (dx - dz)) * 0.35) + 7 * Math.cos(dx * 1.1);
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
    datasetName: "Synthetic Sloped Overlay Test Grid",
  };
}

const REAL_STERI_SECTOR_DEFS = [
  { id: "angeripalayam", name: "Angeripalayam Fabric Processing Sector", type: "industrial_sector" as const, lat: 11.142, lon: 77.331, areaKm2: 14.2, groundwaterStagePct: 104, elevationMetersASL: 298 },
  { id: "kasipalayam", name: "Kasipalayam Noyyal Urban Exit Sector", type: "sub_basin" as const, lat: 11.119, lon: 77.395, areaKm2: 18.5, groundwaterStagePct: 118, elevationMetersASL: 290 },
  { id: "firka_south", name: "Tiruppur South FIRKA", type: "firka" as const, lat: 11.082, lon: 77.355, areaKm2: 32.8, groundwaterStagePct: 112, elevationMetersASL: 305 },
  { id: "firka_north", name: "Tiruppur North FIRKA", type: "firka" as const, lat: 11.132, lon: 77.345, areaKm2: 28.4, groundwaterStagePct: 94, elevationMetersASL: 318 },
  { id: "arulpuram", name: "Arulpuram CETP Dyeing Hub", type: "industrial_sector" as const, lat: 11.0835, lon: 77.321, areaKm2: 12.0, groundwaterStagePct: 82, elevationMetersASL: 312 },
  { id: "mangalam", name: "Mangalam Noyyal Upstream Sector", type: "sub_basin" as const, lat: 11.1065, lon: 77.26, areaKm2: 24.1, groundwaterStagePct: 68, elevationMetersASL: 308 },
];

function createTestSteriOverview(scoreShift = 0): SteriCityOverview {
  const units: SpatialRiskUnit[] = REAL_STERI_SECTOR_DEFS.map((s, idx) => {
    const score = Math.max(0.1, Math.min(0.95, 0.35 + idx * 0.08 + scoreShift));
    return {
      ...s,
      steriScore: Number(score.toFixed(3)),
      riskCategory: score >= 0.8 ? "CRITICAL" : score >= 0.6 ? "VERY HIGH" : score >= 0.4 ? "HIGH" : "MODERATE",
      dominantFactor: "pollution",
      dominantFactorLabel: "Relative Simulated Pollution Influence",
      componentScores: {
        pollution: score,
        waterQuality: 0.5,
        flood: 0.3,
        groundwater: 0.6,
        industrialPressure: 0.5,
        complaintIntensity: 0.4,
      },
      componentProvenance: {} as SpatialRiskUnit["componentProvenance"],
      metrics: {
        activeSensors: 1,
        industrialUnits: 2,
        groundwaterStagePct: s.groundwaterStagePct,
        recentComplaints: 3,
        noyyalProximityMeters: 1200,
        elevationMetersASL: s.elevationMetersASL,
      },
      buildingExposure: {
        label: "OSM building exposure indicator",
        buildingCount: 10,
        methodology: "Circle count",
        sourceType: "OPEN_DATA",
        limitation: "No authoritative boundary polygons.",
      },
      recommendation: "Review simulated sector.",
      confidence: 0.7,
      timestamp: new Date().toISOString(),
      provenance: {
        realDataSources: [],
        simulatedDataSources: [],
        derivedDataSources: [],
        historicalDataSources: [],
      },
    };
  });
  return {
    citywideScore: 0.52,
    citywideCategory: "HIGH",
    totalSpatialUnits: units.length,
    dominantCitywideFactor: "Relative Simulated Pollution Influence",
    weights: { pollution: 0.2, waterQuality: 0.2, flood: 0.15, groundwater: 0.15, industrialPressure: 0.15, complaintIntensity: 0.15 },
    units,
    timestamp: new Date().toISOString(),
    scenario: {
      floodPreset: "BASELINE",
      rainfallPctChange: 0,
      industrialLoadPctChange: 0,
      pollutionLoadPctChange: 0,
      groundwaterExtractionPctChange: 0,
    },
    baselineCitywideScore: 0.52,
    scenarioDelta: Number(scoreShift.toFixed(3)),
    modelInfo: {
      name: "STERI",
      version: "v1.3",
      formula: "SUM",
      description: "Modelled risk index",
    },
  };
}

describe("Phase 3A.4.2B.3: Terrain-Aware STERI & FIRKA Draping", () => {
  afterEach(() => {
    setActiveTerrainGrid(null);
    setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  });

  it("drapes STERI sector interiors and perimeter outlines across both terrain triangle halves without sinking or floating", () => {
    const grid = createSyntheticSlopedGrid();
    const ctx = createOverlayTestContext(grid);
    const terrainRes = buildTerrainLayer(ctx);
    terrainRes.terrainMesh.updateMatrixWorld(true);
    const sampler = createTerrainSurfaceSampler(grid);

    const baseline = createTestSteriOverview(-0.08);
    const scenario = createTestSteriOverview(0.12);

    const res = buildSteriRiskOverlay(ctx, {
      steriOverview: scenario,
      steriBaseline: baseline,
      selectedSectorId: scenario.units[0].id,
    });

    assert.equal(res.interactiveMeshes.length, 6);
    assert.ok(res.drawCalls >= 12);

    const raycaster = new THREE.Raycaster();
    for (const mesh of res.interactiveMeshes) {
      assert.equal(mesh.userData.type, "steri_risk");
      assert.equal(mesh.userData.provenance, "MODELLED");
      assert.equal(mesh.userData.data.isSimulated, undefined);
      assert.equal(mesh.userData.data.outputProvenance, "MODELLED");
      assert.match(mesh.userData.data.boundaryProvenanceNote, /not an administrative boundary/i);

      const pos = mesh.geometry.getAttribute("position");
      const idx = mesh.geometry.getIndex()!;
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
          Math.abs(my - (hits[0].point.y + STERI_FILL_CLEARANCE)) < 1e-3,
          `STERI interior midpoint deviated from terrain: my=${my}, expected=${hits[0].point.y + STERI_FILL_CLEARANCE}`,
        );
      }

      // Inspect perimeter & delta LineSegments
      for (const child of mesh.children) {
        if (!(child instanceof THREE.LineSegments)) continue;
        const lp = child.geometry.getAttribute("position");
        for (let i = 0; i < lp.count; i++) {
          const x = lp.getX(i);
          const y = lp.getY(i);
          const z = lp.getZ(i);
          const groundY = sampler.sampleWorldY(x, z)!;
          assert.ok(groundY !== null);
          assert.ok(
            y >= groundY + STERI_OUTLINE_CLEARANCE - 1e-3 &&
              y <= groundY + STERI_OUTLINE_CLEARANCE + 0.02,
            `STERI outline vertex deviated from terrain: y=${y}, groundY=${groundY}`,
          );
        }
      }
    }

    disposeObject3DResources(terrainRes.terrainGroup);
    disposeObject3DResources(res.group);
  });

  it("handles polygon interior holes, canvas boundary clipping, NoData cells, and out-of-bounds shapes without extrapolation", () => {
    const gridWithNoData = createSyntheticSlopedGrid({ withNoDataHole: true });
    const sampler = createTerrainSurfaceSampler(gridWithNoData);

    // Polygon with an interior courtyard hole overlapping terrain NoData near center & extending beyond x=-70 edge
    const polyWithHole = {
      outer: [
        { x: -78, z: -8 },
        { x: -58, z: -8 },
        { x: -58, z: 8 },
        { x: -78, z: 8 },
      ],
      holes: [
        [
          { x: -67, z: -3 },
          { x: -63, z: -3 },
          { x: -63, z: 3 },
          { x: -67, z: 3 },
        ],
      ],
    };

    const clippedFill = buildTerrainDrapedPolygonMeshData(polyWithHole, sampler, STERI_FILL_CLEARANCE);
    assert.ok(clippedFill.triangleCount > 0);
    for (let ti = 0; ti < clippedFill.triangleCount; ti++) {
      const i0 = clippedFill.indices[ti * 3];
      const i1 = clippedFill.indices[ti * 3 + 1];
      const i2 = clippedFill.indices[ti * 3 + 2];
      const mx = (clippedFill.positions[i0 * 3] + clippedFill.positions[i1 * 3] + clippedFill.positions[i2 * 3]) / 3;
      const my = (clippedFill.positions[i0 * 3 + 1] + clippedFill.positions[i1 * 3 + 1] + clippedFill.positions[i2 * 3 + 1]) / 3;
      const mz = (clippedFill.positions[i0 * 3 + 2] + clippedFill.positions[i1 * 3 + 2] + clippedFill.positions[i2 * 3 + 2]) / 3;

      // Clipped strictly inside [-70, 70]
      assert.ok(mx >= -70 - 1e-6 && mx <= 70 + 1e-6, `Expected clipped X >= -70, got ${mx}`);
      // Must NOT fall inside interior courtyard hole [-67..-63] x [-3..3]
      const inHole = mx > -66.95 && mx < -63.05 && mz > -2.95 && mz < 2.95;
      assert.equal(inHole, false, `Emitted triangle inside polygon hole at (${mx}, ${mz})`);

      const triY = sampler.sampleWorldY(mx, mz)!;
      assert.ok(Math.abs(my - (triY + STERI_FILL_CLEARANCE)) < 1e-4);
    }

    // NoData hole near (0, 0) must be omitted from draped discs & outlines
    const centerCircle = createCirclePolygonXZ(0, 0, 6.0, 48);
    const noDataFill = buildTerrainDrapedPolygonMeshData(centerCircle, sampler, STERI_FILL_CLEARANCE);
    for (let i = 0; i < noDataFill.positions.length; i += 3) {
      const x = noDataFill.positions[i];
      const z = noDataFill.positions[i + 2];
      assert.ok(Math.hypot(x, z) > 0.5, "NoData vertices at (0,0) should be omitted rather than extrapolated");
    }
    const noDataOutline = buildTerrainDrapedOutlineSegments(
      createCirclePolygonXZ(0, 0, 1.0, 32).outer,
      sampler,
      STERI_OUTLINE_CLEARANCE,
      true,
    );
    // All sample points around r=1 near NoData void return null -> zero bridged segments
    assert.equal(noDataOutline.length, 0);

    // Strictly out-of-bounds polygon yields zero geometry
    const oobCircle = createCirclePolygonXZ(120, 0, 5, 32);
    const oobFill = buildTerrainDrapedPolygonMeshData(oobCircle, sampler, STERI_FILL_CLEARANCE);
    assert.equal(oobFill.triangleCount, 0);
    assert.equal(
      buildTerrainDrapedOutlineSegments(oobCircle.outer, sampler, STERI_OUTLINE_CLEARANCE, true).length,
      0,
    );
  });

  it("drapes STERI and FIRKA overlays accurately over Copernicus GLO-30 DEM with zero below-terrain geometry and honest provenance", () => {
    const terrainGrid = parseValidatedTerrainGrid(JSON.parse(fs.readFileSync(DEM_GRID_PATH, "utf8")));
    const ctx = createOverlayTestContext(terrainGrid);
    const sampler = createTerrainSurfaceSampler(terrainGrid);

    const firkaBoundaryRaw = JSON.parse(fs.readFileSync(FIRKA_GEOJSON_PATH, "utf8"));
    assert.equal(firkaBoundaryRaw.features.length, 0, "Expected empty authoritative FIRKA boundaries dataset");

    const steriCalculatorSrc = fs.readFileSync(
      path.join(ROOT_DIR, "lib", "steri", "calculator.ts"),
      "utf8",
    );
    assert.equal(
      /realDataSources:.*tiruppur-firka-boundaries/i.test(steriCalculatorSrc),
      false,
      "Empty tiruppur-firka-boundaries.geojson must not be listed in realDataSources",
    );

    const steriOverview = createTestSteriOverview(0);

    const steriRes = buildSteriRiskOverlay(ctx, { steriOverview, selectedSectorId: null });
    assert.equal(steriRes.drawCalls, 12);
    for (const mesh of steriRes.interactiveMeshes) {
      const pos = mesh.geometry.getAttribute("position");
      const idx = mesh.geometry.getIndex()!;
      for (let ti = 0; ti < idx.count / 3; ti++) {
        const i0 = idx.getX(ti * 3);
        const i1 = idx.getX(ti * 3 + 1);
        const i2 = idx.getX(ti * 3 + 2);
        const mx = (pos.getX(i0) + pos.getX(i1) + pos.getX(i2)) / 3;
        const my = (pos.getY(i0) + pos.getY(i1) + pos.getY(i2)) / 3;
        const mz = (pos.getZ(i0) + pos.getZ(i1) + pos.getZ(i2)) / 3;
        const triY = sampler.sampleWorldY(mx, mz)!;
        assert.ok(triY !== null);
        assert.ok(my >= triY + STERI_FILL_CLEARANCE - 1e-4 && my <= triY + STERI_FILL_CLEARANCE + 1e-4);
      }
    }

    const zones = getFallbackGroundwaterZones();
    const firkaRes = buildFirkaGroundwaterOverlay(ctx, {
      groundwaterZones: zones,
      firkaMetadataList: CGWB_TIRUPPUR_FIRKAS,
    });
    assert.equal(firkaRes.drawCalls, 2);
    assert.ok(firkaRes.renderedCount >= 14 && firkaRes.skippedCount >= 15);

    const firkaMesh = firkaRes.group.getObjectByName("Groundwater_Firkas_Batch") as THREE.Mesh;
    const firkaOutline = firkaRes.group.getObjectByName("Groundwater_Firkas_Outlines_Batch") as THREE.LineSegments;
    assert.ok(firkaMesh && firkaOutline);

    const fPos = firkaMesh.geometry.getAttribute("position");
    const fIdx = firkaMesh.geometry.getIndex()!;
    for (let ti = 0; ti < fIdx.count / 3; ti++) {
      const i0 = fIdx.getX(ti * 3);
      const i1 = fIdx.getX(ti * 3 + 1);
      const i2 = fIdx.getX(ti * 3 + 2);
      const mx = (fPos.getX(i0) + fPos.getX(i1) + fPos.getX(i2)) / 3;
      const my = (fPos.getY(i0) + fPos.getY(i1) + fPos.getY(i2)) / 3;
      const mz = (fPos.getZ(i0) + fPos.getZ(i1) + fPos.getZ(i2)) / 3;
      const triY = sampler.sampleWorldY(mx, mz)!;
      assert.ok(triY !== null);
      assert.ok(my >= triY + FIRKA_FILL_CLEARANCE - 1e-4 && my <= triY + FIRKA_FILL_CLEARANCE + 1e-4);
    }

    const foPos = firkaOutline.geometry.getAttribute("position");
    for (let i = 0; i < foPos.count; i++) {
      const x = foPos.getX(i);
      const y = foPos.getY(i);
      const z = foPos.getZ(i);
      const triY = sampler.sampleWorldY(x, z)!;
      assert.ok(triY !== null);
      assert.ok(Math.abs(y - (triY + FIRKA_OUTLINE_CLEARANCE)) < 1e-4);
    }

    // Batched triangle lookup resolves exact FIRKA metadata & provenance note
    const hit0 = resolveFirkaHitByFaceIndex(firkaMesh, 0);
    assert.ok(hit0 && hit0.id);
    assert.equal(hit0.isConceptualBoundary, true);
    assert.match(hit0.boundaryProvenanceNote, /tiruppur-firka-boundaries\.geojson is empty/i);
    assert.equal(resolveFirkaHitByFaceIndex(firkaMesh, -1), null);

    // Offline / unavailable groundwater produces zero meshes & draw calls
    const emptyFirka = buildFirkaGroundwaterOverlay(ctx, {
      groundwaterZones: [],
      firkaMetadataList: CGWB_TIRUPPUR_FIRKAS,
    });
    assert.equal(emptyFirka.drawCalls, 0);
    assert.equal(emptyFirka.renderedCount, 0);

    disposeObject3DResources(steriRes.group);
    disposeObject3DResources(firkaRes.group);
  });
});
