import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import * as THREE from "three";
import {
  DEFAULT_VERTICAL_EXAGGERATION,
  METERS_PER_DEG_LAT,
  METERS_PER_DEG_LON,
  TIRUPPUR_CENTER_LAT,
  TIRUPPUR_CENTER_LON,
  TIRUPPUR_REFERENCE_ELEVATION_METERS,
  WORLD_SCALE,
  elevationMetersToWorldY,
  geoTo3D,
  getActiveTerrainGrid,
  getVerticalExaggeration,
  getVerticalScaleUnitsPerMeter,
  sampleProceduralElevationMeters,
  sampleRealElevationMeters,
  sampleTerrainGridMeters,
  sampleTiruppurElevation,
  sampleTiruppurElevationMeters,
  setActiveTerrainGrid,
  setVerticalExaggeration,
  vector3DToGeo,
  worldYToElevationMeters,
} from "../lib/geo/projection";
import {
  buildTerrainLayer,
  createProceduralTerrainGrid,
  resolveTerrainMeshResolution,
  sampleGridElevation,
} from "../lib/digital-twin/terrain";
import type { TerrainGrid } from "../lib/digital-twin/types";

describe("Phase 3A.2A: Geographic projection and vertical elevation calibration", () => {
  afterEach(() => {
    setActiveTerrainGrid(null);
    setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  });

  it("performs accurate geo <-> 3D coordinate round trips across Tiruppur", () => {
    const samples = [
      { lat: TIRUPPUR_CENTER_LAT, lon: TIRUPPUR_CENTER_LON },
      { lat: 11.142, lon: 77.331 }, // Angeripalayam
      { lat: 11.11975, lon: 77.39716 }, // Kasipalayam Bridge
      { lat: 11.062, lon: 77.238 }, // Samalapuram
      { lat: 11.192, lon: 77.438 }, // Northeast basin
    ];

    for (const pt of samples) {
      const vec = geoTo3D(pt.lat, pt.lon, 0);
      const inverted = vector3DToGeo(vec.x, vec.z);
      assert.ok(Math.abs(inverted.lat - pt.lat) < 1e-10, `lat drift for ${pt.lat}`);
      assert.ok(Math.abs(inverted.lon - pt.lon) < 1e-10, `lon drift for ${pt.lon}`);
    }
  });

  it("matches known tangent-plane horizontal scale at origin and 1 km steps", () => {
    const origin = geoTo3D(TIRUPPUR_CENTER_LAT, TIRUPPUR_CENTER_LON, 0);
    assert.equal(Object.is(origin.x, 0), true);
    assert.equal(Object.is(origin.z, 0), true);

    // 1000 m North and 1000 m East in tangent-plane coordinates
    const deltaLat1Km = 1000 / METERS_PER_DEG_LAT;
    const deltaLon1Km = 1000 / METERS_PER_DEG_LON;

    const north1Km = geoTo3D(TIRUPPUR_CENTER_LAT + deltaLat1Km, TIRUPPUR_CENTER_LON, 0);
    assert.ok(Math.abs(north1Km.x) < 1e-12);
    assert.ok(Math.abs(north1Km.z - -1000 * WORLD_SCALE) < 1e-10);
    assert.ok(Math.abs(north1Km.z - -3.5) < 1e-10);

    const east1Km = geoTo3D(TIRUPPUR_CENTER_LAT, TIRUPPUR_CENTER_LON + deltaLon1Km, 0);
    assert.ok(Math.abs(east1Km.z) < 1e-12);
    assert.ok(Math.abs(east1Km.x - 1000 * WORLD_SCALE) < 1e-10);
    assert.ok(Math.abs(east1Km.x - 3.5) < 1e-10);
  });

  it("round-trips elevation meters <-> world Y accurately across exaggeration factors", () => {
    assert.equal(DEFAULT_VERTICAL_EXAGGERATION, 10);
    assert.ok(
      Math.abs(getVerticalScaleUnitsPerMeter(1) - WORLD_SCALE) < 1e-12,
    );
    assert.ok(
      Math.abs(getVerticalScaleUnitsPerMeter(10) - 0.035) < 1e-12,
    );

    for (const exaggeration of [1, 5, 10, 25]) {
      for (const meters of [275, 288, 290, 300, 318.4, 350.75]) {
        const y = elevationMetersToWorldY(meters, exaggeration);
        const expectedY =
          (meters - TIRUPPUR_REFERENCE_ELEVATION_METERS) *
          WORLD_SCALE *
          exaggeration;
        assert.ok(Math.abs(y - expectedY) < 1e-12);

        const recovered = worldYToElevationMeters(y, exaggeration);
        assert.ok(Math.abs(recovered - meters) < 1e-9);
      }
    }
  });

  it("guarantees zero exaggeration offset at the chosen 288 m ASL reference datum", () => {
    for (const exaggeration of [1, 2.5, 10, 50, 200]) {
      const refY = elevationMetersToWorldY(
        TIRUPPUR_REFERENCE_ELEVATION_METERS,
        exaggeration,
      );
      assert.equal(Object.is(refY, 0), true);
      assert.equal(
        worldYToElevationMeters(0, exaggeration),
        TIRUPPUR_REFERENCE_ELEVATION_METERS,
      );
    }

    const flatDatumGrid: TerrainGrid = {
      width: 2,
      height: 2,
      elevations: new Float32Array([288, 288, 288, 288]),
      minElevation: 288,
      maxElevation: 288,
      bounds: { minLat: 11.0, maxLat: 11.2, minLon: 77.2, maxLon: 77.5 },
      sourceType: "REAL",
      datasetName: "Flat 288m Reference Test Grid",
    };
    setActiveTerrainGrid(flatDatumGrid);

    assert.equal(sampleTiruppurElevation(TIRUPPUR_CENTER_LAT, TIRUPPUR_CENTER_LON, 1), 0);
    assert.equal(sampleTiruppurElevation(TIRUPPUR_CENTER_LAT, TIRUPPUR_CENTER_LON, 50), 0);
    assert.equal(sampleRealElevationMeters(TIRUPPUR_CENTER_LAT, TIRUPPUR_CENTER_LON, 50), 288);
  });

  it("rejects invalid, missing, and out-of-range coordinates, elevations, and exaggeration values", () => {
    const badInputs = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      undefined as unknown as number,
      null as unknown as number,
    ];

    for (const bad of badInputs) {
      assert.throws(() => elevationMetersToWorldY(bad), RangeError);
      assert.throws(() => worldYToElevationMeters(bad), RangeError);
      assert.throws(() => setVerticalExaggeration(bad), RangeError);
      assert.throws(() => geoTo3D(bad, 77.3411), RangeError);
      assert.throws(() => geoTo3D(11.1085, bad), RangeError);
      if (bad !== undefined) {
        assert.throws(() => geoTo3D(11.1085, 77.3411, bad), RangeError);
      }
      assert.throws(() => vector3DToGeo(bad, 0), RangeError);
      assert.throws(() => vector3DToGeo(0, bad), RangeError);
    }

    // Out-of-range elevations and exaggeration factors
    assert.throws(() => elevationMetersToWorldY(-501), RangeError);
    assert.throws(() => elevationMetersToWorldY(9001), RangeError);
    assert.throws(() => worldYToElevationMeters(1000, 10), RangeError);
    assert.throws(() => setVerticalExaggeration(0), RangeError);
    assert.throws(() => setVerticalExaggeration(-5), RangeError);
    assert.throws(() => setVerticalExaggeration(1001), RangeError);

    // Out-of-range lat/lon
    assert.throws(() => geoTo3D(-90.1, 77.3411), RangeError);
    assert.throws(() => geoTo3D(90.1, 77.3411), RangeError);
    assert.throws(() => geoTo3D(11.1085, -180.1), RangeError);
    assert.throws(() => geoTo3D(11.1085, 180.1), RangeError);

    // Invalid or incomplete REAL TerrainGrid cells safely fall back instead of producing NaN
    const corruptedGrid: TerrainGrid = {
      width: 2,
      height: 2,
      elevations: new Float32Array([300, Number.NaN, 310, 315]),
      minElevation: 300,
      maxElevation: 315,
      bounds: { minLat: 11.0, maxLat: 11.2, minLon: 77.2, maxLon: 77.5 },
      sourceType: "REAL",
    };
    assert.equal(sampleTerrainGridMeters(11.1, 77.35, corruptedGrid), null);
    assert.equal(sampleTerrainGridMeters(10.5, 77.35, corruptedGrid), null);

    setActiveTerrainGrid(corruptedGrid);
    const fallbackY = sampleTiruppurElevation(11.1, 77.35);
    assert.equal(Number.isFinite(fallbackY), true);
  });

  it("keeps terrain mesh sampling, procedural grid, REAL DEM bilinear grid, and inverse reporting consistent", () => {
    const testPoint = { lat: 11.115, lon: 77.348 };
    const proceduralMeters = sampleProceduralElevationMeters(testPoint.lat, testPoint.lon);
    assert.ok(proceduralMeters >= TIRUPPUR_REFERENCE_ELEVATION_METERS);

    // Switching exaggeration scales world Y proportionally while reported meters ASL stay invariant
    setVerticalExaggeration(1);
    const y1x = sampleTiruppurElevation(testPoint.lat, testPoint.lon);
    const m1x = sampleRealElevationMeters(testPoint.lat, testPoint.lon);

    setVerticalExaggeration(15);
    const y15x = sampleTiruppurElevation(testPoint.lat, testPoint.lon);
    const m15x = sampleRealElevationMeters(testPoint.lat, testPoint.lon);

    assert.ok(Math.abs(y15x - y1x * 15) < 1e-10);
    assert.equal(m1x, m15x);
    assert.equal(m1x, Math.round(proceduralMeters));

    // Procedural TerrainGrid stores meters ASL and renders identical Y via buildTerrainLayer
    setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
    const procGrid = createProceduralTerrainGrid(10, 10);
    assert.equal(procGrid.sourceType, "PROCEDURAL_FALLBACK");
    assert.ok(procGrid.minElevation >= TIRUPPUR_REFERENCE_ELEVATION_METERS);
    assert.ok(
      Math.abs(
        sampleGridElevation(testPoint.lat, testPoint.lon, procGrid) -
          sampleTiruppurElevation(testPoint.lat, testPoint.lon),
      ) < 1e-10,
    );

    // Real bilinear TerrainGrid in meters ASL converts cleanly to world Y and back
    const slopedRealGrid: TerrainGrid = {
      width: 2,
      height: 2,
      elevations: new Float32Array([
        320, 300, // maxLat row (W -> E)
        310, 290, // minLat row (W -> E)
      ]),
      minElevation: 290,
      maxElevation: 320,
      bounds: { minLat: 11.0, maxLat: 11.2, minLon: 77.2, maxLon: 77.5 },
      sourceType: "REAL",
      datasetName: "Test Sloped DEM (m ASL)",
    };
    setActiveTerrainGrid(slopedRealGrid);
    assert.equal(getActiveTerrainGrid()?.datasetName, "Test Sloped DEM (m ASL)");

    // Exact midpoint of slopedRealGrid should average (320 + 300 + 310 + 290) / 4 = 305 m ASL
    const midMeters = sampleTiruppurElevationMeters(11.1, 77.35);
    assert.ok(Math.abs(midMeters - 305) < 1e-9);
    assert.equal(sampleRealElevationMeters(11.1, 77.35), 305);
    assert.ok(
      Math.abs(
        sampleTiruppurElevation(11.1, 77.35) -
          (305 - TIRUPPUR_REFERENCE_ELEVATION_METERS) * WORLD_SCALE * DEFAULT_VERTICAL_EXAGGERATION,
      ) < 1e-10,
    );

    const terrainRes = buildTerrainLayer({
      scene: new THREE.Scene(),
      interactiveObjects: [],
      geoTo3D,
      vector3DToGeo,
      sampleElevation: sampleTiruppurElevation,
      terrainGrid: slopedRealGrid,
    });
    assert.equal(terrainRes.terrainGrid, slopedRealGrid);
    const posAttr = terrainRes.terrainMesh.geometry.attributes.position;
    // The resolved source-grid mesh retains an exact center vertex at the origin.
    const resolution = resolveTerrainMeshResolution(slopedRealGrid);
    const stride = resolution.segmentsX + 1;
    const centerIdx = (resolution.segmentsZ / 2) * stride + resolution.segmentsX / 2;
    const expectedCenterY = sampleGridElevation(
      TIRUPPUR_CENTER_LAT,
      TIRUPPUR_CENTER_LON,
      slopedRealGrid,
    );
    assert.ok(Math.abs(posAttr.getX(centerIdx)) < 1e-5);
    assert.ok(Math.abs(posAttr.getZ(centerIdx)) < 1e-5);
    assert.ok(Math.abs(posAttr.getY(centerIdx) - expectedCenterY) < 1e-5);
  });
});
