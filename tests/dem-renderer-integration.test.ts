import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { NextRequest } from "next/server";
import * as THREE from "three";
import {
  clearCachedRealTerrainGrid,
  describeTerrainSource,
  getCachedRealTerrainGrid,
  loadRealTiruppurTerrainGrid,
  parseValidatedTerrainGrid,
  terrainGridCoversBounds,
} from "../lib/digital-twin/dem-grid";
import {
  buildTerrainLayer,
  createProceduralTerrainGrid,
  getTerrainCanvasBounds,
  resolveTerrainMeshResolution,
} from "../lib/digital-twin/terrain";
import type { TerrainGrid } from "../lib/digital-twin/types";
import {
  DEFAULT_VERTICAL_EXAGGERATION,
  elevationMetersToWorldY,
  geoTo3D,
  inspectTerrainElevation,
  sampleProceduralElevationMeters,
  sampleTerrainGridMeters,
  setActiveTerrainGrid,
  setVerticalExaggeration,
  TIRUPPUR_CENTER_LAT,
  TIRUPPUR_CENTER_LON,
  vector3DToGeo,
  worldYToElevationMeters,
} from "../lib/geo/projection";

const ROOT_DIR = process.cwd();
const DERIVED_GRID_PATH = path.join(
  ROOT_DIR,
  "data",
  "dem",
  "derived",
  "tiruppur-copernicus-glo30-grid.json",
);

type DemRouteModule = typeof import("../app/api/terrain/dem/route");
type AuthModule = typeof import("../lib/auth");
type DbModule = typeof import("../lib/db");
type ProvenanceServiceModule = typeof import("../lib/provenance/service");

const mutableEnv = process.env as Record<string, string | undefined>;
const originalJwtSecret = mutableEnv.JWT_SECRET;
const originalRateLimitSecret = mutableEnv.RATE_LIMIT_KEY_SECRET;
const originalDbUrl = mutableEnv.DATABASE_URL;

let getDemRoute: DemRouteModule["GET"];
let authMod: AuthModule;
let dbMod: DbModule;
let provenanceServiceMod: ProvenanceServiceModule;
let origResolveFilename: ((...args: unknown[]) => string) | null = null;

function makeAuthedRequest(token?: string) {
  const headers = new Headers();
  if (token) {
    headers.set("cookie", `${authMod.SESSION_COOKIE_NAME}=${token}`);
  }
  return new NextRequest("http://localhost:3000/api/terrain/dem", { headers });
}

describe("Phase 3A.2C: Real Copernicus DEM Renderer Integration", () => {
  const roleTokens: Record<string, string> = {};

  before(async () => {
    mutableEnv.DATABASE_URL = "";
    mutableEnv.JWT_SECRET = "phase3a2c-dem-test-jwt-secret-min-32chars!";
    mutableEnv.RATE_LIMIT_KEY_SECRET = "phase3a2c-dem-test-rate-secret-32-chars!";

    const buildRoot = path.resolve(__dirname, "..");
    const moduleInternals = Module as unknown as {
      _resolveFilename: (
        request: string,
        parent: unknown,
        isMain: boolean,
        options?: unknown,
      ) => string;
    };
    const origResolve = moduleInternals._resolveFilename;
    origResolveFilename = origResolve as (...args: unknown[]) => string;
    moduleInternals._resolveFilename = function (request, parent, isMain, options) {
      if (request.startsWith("@/")) {
        return origResolve.call(this, path.join(buildRoot, request.slice(2)), parent, isMain, options);
      }
      return origResolve.call(this, request, parent, isMain, options);
    };

    authMod = await import("../lib/auth");
    dbMod = await import("../lib/db");
    provenanceServiceMod = await import("../lib/provenance/service");
    const demRouteMod = await import("../app/api/terrain/dem/route");
    getDemRoute = demRouteMod.GET;

    const specs = [
      { key: "REGULATOR", email: "3a2c.reg@test.local", role: "REGULATOR" as const, unit: null },
      { key: "GROUNDWATER_OFFICER", email: "3a2c.gw@test.local", role: "GROUNDWATER_OFFICER" as const, unit: null },
      { key: "INDUSTRY", email: "3a2c.ind@test.local", role: "INDUSTRY" as const, unit: "unit_001" },
      { key: "CITIZEN", email: "3a2c.cit@test.local", role: "CITIZEN" as const, unit: null },
    ];
    for (const spec of specs) {
      const created = await dbMod.db.user.create({
        data: {
          name: `DEM Test ${spec.key}`,
          email: spec.email,
          passwordHash: "not-used-in-token-test",
          role: spec.role,
          industryUnitId: spec.unit,
          organization: "Phase 3A.2C Test",
          active: true,
        },
      });
      roleTokens[spec.key] = await authMod.createSessionToken({
        id: created.id,
        name: created.name,
        email: created.email,
        role: created.role,
        industryUnitId: created.industryUnitId,
        organization: created.organization,
      });
    }
  });

  after(() => {
    if (origResolveFilename) {
      const moduleInternals = Module as unknown as {
        _resolveFilename: (...args: unknown[]) => string;
      };
      moduleInternals._resolveFilename = origResolveFilename;
    }
    mutableEnv.JWT_SECRET = originalJwtSecret;
    mutableEnv.RATE_LIMIT_KEY_SECRET = originalRateLimitSecret;
    mutableEnv.DATABASE_URL = originalDbUrl;
  });

  afterEach(() => {
    setActiveTerrainGrid(null);
    setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
    clearCachedRealTerrainGrid();
  });

  it("loads and validates Copernicus DEM via /api/terrain/dem with auth gating and single-fetch client caching", async () => {
    // 1. Unauthenticated access rejected with 401
    const unauthRes = await getDemRoute(makeAuthedRequest());
    assert.equal(unauthRes.status, 401);

    // 2. Non-terrain roles (INDUSTRY, CITIZEN) rejected with 403 matching middleware
    const industryRes = await getDemRoute(makeAuthedRequest(roleTokens.INDUSTRY));
    assert.equal(industryRes.status, 403);
    const citizenRes = await getDemRoute(makeAuthedRequest(roleTokens.CITIZEN));
    assert.equal(citizenRes.status, 403);

    // 3. Authorized role receives validated Copernicus GLO-30 TerrainGrid
    const okRes = await getDemRoute(makeAuthedRequest(roleTokens.REGULATOR));
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("X-Terrain-Source"), "COPERNICUS_GLO30_DSM");
    assert.match(okRes.headers.get("Cache-Control") || "", /private/);

    const payload = await okRes.json();
    let fetchCount = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCount++;
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    // Concurrent + sequential calls must reuse the same fetch/parse cache
    const [g1, g2] = await Promise.all([
      loadRealTiruppurTerrainGrid({ fetcher: mockFetch }),
      loadRealTiruppurTerrainGrid({ fetcher: mockFetch }),
    ]);
    const g3 = await loadRealTiruppurTerrainGrid({ fetcher: mockFetch });
    assert.equal(fetchCount, 1);
    assert.ok(g1 && g2 && g3);
    assert.equal(g1, g2);
    assert.equal(g1, g3);
    assert.equal(getCachedRealTerrainGrid(), g1);

    // Failing HTTP or invalid payload must return null cleanly without poisoning cache
    clearCachedRealTerrainGrid();
    const failRes = await loadRealTiruppurTerrainGrid({
      fetcher: async () => new Response("nope", { status: 503 }),
    });
    assert.equal(failRes, null);
    assert.equal(getCachedRealTerrainGrid(), null);

    const invalidBoundsPayload = {
      ...payload,
      bounds: { minLat: 11.05, maxLat: 11.15, minLon: 77.30, maxLon: 77.40 },
    };
    const uncoveredRes = await loadRealTiruppurTerrainGrid({
      fetcher: async () => new Response(JSON.stringify(invalidBoundsPayload), { status: 200 }),
    });
    assert.equal(uncoveredRes, null);
  });

  it("verifies terrain canvas coverage, valid mesh winding/normals/UVs, and geographic alignment", () => {
    const rawJson = JSON.parse(fs.readFileSync(DERIVED_GRID_PATH, "utf8"));
    const realGrid = parseValidatedTerrainGrid(rawJson);
    const canvasBounds = getTerrainCanvasBounds();

    assert.equal(terrainGridCoversBounds(realGrid, canvasBounds), true);

    setActiveTerrainGrid(realGrid);
    const interactiveObjects: THREE.Object3D[] = [];
    const terrainRes = buildTerrainLayer({
      scene: new THREE.Scene(),
      interactiveObjects,
      geoTo3D,
      vector3DToGeo,
      sampleElevation: (lat, lon) =>
        elevationMetersToWorldY(sampleTerrainGridMeters(lat, lon, realGrid) ?? 288),
      terrainGrid: realGrid,
    });

    assert.equal(terrainRes.sourceType, "REAL");
    assert.equal(terrainRes.nodataVertexCount, 0);
    assert.equal(interactiveObjects.includes(terrainRes.terrainMesh), true);
    assert.equal(terrainRes.terrainMesh.userData.sourceType, "REAL");

    const geo = terrainRes.terrainMesh.geometry;
    const posAttr = geo.attributes.position;
    const normAttr = geo.attributes.normal;
    const uvAttr = geo.attributes.uv;
    const indexAttr = geo.index;

    const { segmentsX, segmentsZ } = resolveTerrainMeshResolution(realGrid);
    const stride = segmentsX + 1;
    assert.equal(posAttr.count, stride * (segmentsZ + 1));
    assert.ok(indexAttr && indexAttr.count === segmentsX * segmentsZ * 6);
    assert.ok(uvAttr && uvAttr.count === posAttr.count);

    // Every vertex must have finite Y and upward-pointing unit normal (CCW +Y face winding)
    for (let i = 0; i < posAttr.count; i++) {
      assert.equal(Number.isFinite(posAttr.getY(i)), true);
      const ny = normAttr.getY(i);
      const nx = normAttr.getX(i);
      const nz = normAttr.getZ(i);
      const len = Math.hypot(nx, ny, nz);
      assert.ok(ny > 0, `expected upward normal at vertex ${i}, got ny=${ny}`);
      assert.ok(Math.abs(len - 1) < 1e-4);
    }

    // UV boundaries: NW (index 0) -> (0, 1), SE (last index) -> (1, 0)
    assert.ok(Math.abs(uvAttr.getX(0) - 0) < 1e-6 && Math.abs(uvAttr.getY(0) - 1) < 1e-6);
    const lastIdx = posAttr.count - 1;
    assert.ok(Math.abs(uvAttr.getX(lastIdx) - 1) < 1e-6 && Math.abs(uvAttr.getY(lastIdx) - 0) < 1e-6);

    // Center vertex corresponds cleanly to Tiruppur City Hall (real elevation ~305.9 m -> Y > 0)
    const centerIdx = (segmentsZ / 2) * stride + segmentsX / 2;
    const centerLatLon = vector3DToGeo(posAttr.getX(centerIdx), posAttr.getZ(centerIdx));
    assert.ok(Math.abs(centerLatLon.lat - TIRUPPUR_CENTER_LAT) < 1e-6);
    assert.ok(Math.abs(centerLatLon.lon - TIRUPPUR_CENTER_LON) < 1e-6);

    const centerInspect = inspectTerrainElevation(centerLatLon.lat, centerLatLon.lon, realGrid);
    assert.equal(centerInspect.available, true);
    assert.equal(centerInspect.sourceType, "REAL");
    assert.ok(Math.abs(posAttr.getY(centerIdx) - centerInspect.worldY!) < 1e-5);
    assert.ok(
      Math.abs(worldYToElevationMeters(posAttr.getY(centerIdx)) - centerInspect.exactElevationMeters!) <
        1e-4,
    );

    // Verify sample vertices across all 4 quadrants match mesh Y -> metres ASL exact round trip
    const probeVertices = [
      0,
      segmentsX,
      Math.floor(segmentsZ / 2) * stride + Math.floor(segmentsX / 4),
      Math.floor(segmentsZ / 2) * stride + Math.floor((segmentsX * 3) / 4),
      segmentsZ * stride,
      segmentsZ * stride + segmentsX,
    ];
    for (const vIdx of probeVertices) {
      const { lat, lon } = vector3DToGeo(posAttr.getX(vIdx), posAttr.getZ(vIdx));
      const sampled = inspectTerrainElevation(lat, lon, realGrid);
      assert.equal(sampled.available, true);
      assert.ok(Math.abs(posAttr.getY(vIdx) - sampled.worldY!) < 1e-5);
      assert.ok(
        Math.abs(worldYToElevationMeters(posAttr.getY(vIdx)) - sampled.exactElevationMeters!) < 1e-3,
      );
    }
  });

  it("maintains vertical scale consistency and keeps source TerrainGrid unmutated", () => {
    const rawJson = JSON.parse(fs.readFileSync(DERIVED_GRID_PATH, "utf8"));
    const realGrid = parseValidatedTerrainGrid(rawJson);
    const elevSnapshot = Float32Array.from(realGrid.elevations);
    Object.freeze(realGrid.bounds);
    Object.freeze(realGrid.metadata);

    setVerticalExaggeration(1);
    const res1x = buildTerrainLayer({
      scene: new THREE.Scene(),
      interactiveObjects: [],
      geoTo3D,
      vector3DToGeo,
      sampleElevation: (lat, lon) =>
        elevationMetersToWorldY(sampleTerrainGridMeters(lat, lon, realGrid) ?? 288, 1),
      terrainGrid: realGrid,
    });
    const inspect1x = inspectTerrainElevation(TIRUPPUR_CENTER_LAT, TIRUPPUR_CENTER_LON, realGrid, 1);

    setVerticalExaggeration(10);
    const res10x = buildTerrainLayer({
      scene: new THREE.Scene(),
      interactiveObjects: [],
      geoTo3D,
      vector3DToGeo,
      sampleElevation: (lat, lon) =>
        elevationMetersToWorldY(sampleTerrainGridMeters(lat, lon, realGrid) ?? 288, 10),
      terrainGrid: realGrid,
    });
    const inspect10x = inspectTerrainElevation(TIRUPPUR_CENTER_LAT, TIRUPPUR_CENTER_LON, realGrid, 10);

    const resolution = resolveTerrainMeshResolution(realGrid);
    const centerIdx = (resolution.segmentsZ / 2) * (resolution.segmentsX + 1) +
      resolution.segmentsX / 2;
    const y1 = res1x.terrainMesh.geometry.attributes.position.getY(centerIdx);
    const y10 = res10x.terrainMesh.geometry.attributes.position.getY(centerIdx);
    assert.ok(Math.abs(y10 - y1 * 10) < 1e-5);
    assert.equal(inspect1x.elevationMeters, inspect10x.elevationMeters);

    // Ensure source Float32Array elevations were never mutated in place
    assert.equal(realGrid.elevations.length, elevSnapshot.length);
    for (let i = 0; i < elevSnapshot.length; i++) {
      assert.equal(realGrid.elevations[i], elevSnapshot[i]);
    }
  });

  it("preserves NoData/unavailable behavior without silent synthetic substitution and distinguishes provenance labels", () => {
    const realWithHole: TerrainGrid = {
      width: 3,
      height: 3,
      elevations: new Float32Array([
        310, 308, 305,
        309, Number.NaN, 302,
        306, 303, 300,
      ]),
      minElevation: 300,
      maxElevation: 310,
      bounds: { minLat: 11.0, maxLat: 11.2, minLon: 77.2, maxLon: 77.5 },
      sourceType: "REAL",
      datasetName: "Test Copernicus GLO-30 With Void",
    };

    // NoData center and out-of-coverage point must return UNAVAILABLE + null meters
    const holeInspection = inspectTerrainElevation(11.1, 77.35, realWithHole);
    assert.equal(holeInspection.available, false);
    assert.equal(holeInspection.nodata, true);
    assert.equal(holeInspection.sourceType, "UNAVAILABLE");
    assert.equal(holeInspection.elevationMeters, null);
    assert.equal(holeInspection.worldY, null);

    const outsideInspection = inspectTerrainElevation(10.8, 77.35, realWithHole);
    assert.equal(outsideInspection.available, false);
    assert.equal(outsideInspection.sourceType, "UNAVAILABLE");
    assert.equal(outsideInspection.elevationMeters, null);

    // Mesh builder tracks NoData vertices without mixing synthetic hills into REAL terrain
    const voidMeshRes = buildTerrainLayer({
      scene: new THREE.Scene(),
      interactiveObjects: [],
      geoTo3D,
      vector3DToGeo,
      sampleElevation: () => 0,
      terrainGrid: realWithHole,
    });
    assert.equal(voidMeshRes.sourceType, "REAL");
    assert.ok(voidMeshRes.nodataVertexCount > 0);
    assert.ok(
      (voidMeshRes.terrainMesh.geometry.index?.count ?? 0) <
        resolveTerrainMeshResolution(realWithHole).segmentsX *
          resolveTerrainMeshResolution(realWithHole).segmentsZ *
          6,
      "NoData-adjacent terrain triangles must be omitted from the rendered mesh",
    );
    const pos = voidMeshRes.terrainMesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      assert.equal(Number.isFinite(pos.getY(i)), true);
    }

    // Explicit synthetic fallback mode uses procedural elevation and distinct provenance labels
    setActiveTerrainGrid(null);
    const fallbackRes = buildTerrainLayer({
      scene: new THREE.Scene(),
      interactiveObjects: [],
      geoTo3D,
      vector3DToGeo,
      sampleElevation: (lat, lon) =>
        elevationMetersToWorldY(sampleProceduralElevationMeters(lat, lon)),
      terrainGrid: null,
    });
    assert.equal(fallbackRes.sourceType, "PROCEDURAL_FALLBACK");
    const procInspect = inspectTerrainElevation(TIRUPPUR_CENTER_LAT, TIRUPPUR_CENTER_LON, null);
    assert.equal(procInspect.sourceType, "PROCEDURAL_FALLBACK");
    assert.equal(
      procInspect.elevationMeters,
      Math.round(sampleProceduralElevationMeters(TIRUPPUR_CENTER_LAT, TIRUPPUR_CENTER_LON)),
    );

    const rawJson = JSON.parse(fs.readFileSync(DERIVED_GRID_PATH, "utf8"));
    const realGrid = parseValidatedTerrainGrid(rawJson);
    const realSummary = describeTerrainSource(realGrid);
    assert.equal(realSummary.sourceType, "REAL");
    assert.equal(realSummary.badgeType, "OPEN_DATA");
    assert.equal(realSummary.canonicalProvenance?.outputProvenance, "OPEN_DATA");
    assert.match(realSummary.surfaceModelLabel, /Digital Surface Model/i);
    assert.match(realSummary.limitation, /not a bare-earth DTM/i);

    const fallbackSummary = describeTerrainSource(createProceduralTerrainGrid(4, 4));
    assert.equal(fallbackSummary.sourceType, "PROCEDURAL_FALLBACK");
    assert.equal(fallbackSummary.badgeType, "SIMULATED");
    assert.equal(fallbackSummary.canonicalProvenance?.outputProvenance, "SIMULATED");
    assert.match(fallbackSummary.shortLabel, /Synthetic Procedural Fallback/i);
    assert.match(fallbackSummary.limitation, /not Copernicus DEM/i);

    // Provenance card helper distinguishes real DSM vs fallback/NoData
    const realCardProv = provenanceServiceMod.getObjectProvenance(
      "terrain_real_11.1085_77.3411",
      "terrain",
    );
    assert.equal(realCardProv.dataStatus, "OPEN_DATA");
    assert.match(realCardProv.source, /Copernicus DEM GLO-30 Digital Surface Model/i);
    assert.match(realCardProv.source, /not bare-earth DTM/i);

    const noDataCardProv = provenanceServiceMod.getObjectProvenance(
      "terrain_nodata_11.1_77.35",
      "terrain",
    );
    assert.equal(noDataCardProv.sourceType, "UNAVAILABLE");
    assert.equal(noDataCardProv.dataStatus, noDataCardProv.canonical?.outputProvenance);
    assert.equal(noDataCardProv.canonical?.outputProvenance, "UNAVAILABLE");

    const fallbackCardProv = provenanceServiceMod.getObjectProvenance(
      "terrain_fallback_11.1085_77.3411",
      "terrain",
    );
    assert.equal(fallbackCardProv.sourceType, "SIMULATED");
    assert.equal(fallbackCardProv.dataStatus, fallbackCardProv.canonical?.outputProvenance);
    assert.equal(fallbackCardProv.canonical?.outputProvenance, "SIMULATED");
    assert.match(fallbackCardProv.source, /Synthetic procedural terrain fallback/i);
  });
});
