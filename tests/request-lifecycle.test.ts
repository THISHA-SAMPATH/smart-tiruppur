import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test, { before } from "node:test";
import { shouldCommitAsyncResponse } from "../lib/digital-twin/integrity-controls";
import {
  clearGeoJsonCacheForTest,
  createSteriBaselineState,
  executeSteriFetch,
  getGeoJsonCacheStatsForTest,
  loadCachedGeoJson,
  resolveSteriEffectTiming,
  runGuardedAttributionFetch,
  runGuardedGroundwaterZonesFetch,
  SCENARIO_DEBOUNCE_MS,
  type AttributionCandidate,
} from "../lib/digital-twin/request-lifecycle";
import type { SteriCityOverview, SteriScenarioInput } from "../lib/steri/types";
import type { GroundwaterZone } from "../lib/types";

type ApiModule = typeof import("../lib/api");
let getGroundwaterZones: ApiModule["getGroundwaterZones"];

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

  const apiMod = (await import("../lib/api")) as ApiModule;
  getGroundwaterZones = apiMod.getGroundwaterZones;
});

function makeFakeOverview(citywideScore: number, scenarioLabel = "BASELINE"): SteriCityOverview {
  return {
    citywideScore,
    citywideCategory: "MODERATE",
    totalSpatialUnits: 1,
    dominantCitywideFactor: "pollution",
    weights: {
      pollution: 0.2,
      waterQuality: 0.2,
      flood: 0.15,
      groundwater: 0.15,
      industrialPressure: 0.15,
      complaintIntensity: 0.15,
    },
    units: [],
    timestamp: `2026-12-08T00:00:00.000Z-${scenarioLabel}`,
    scenario: {
      floodPreset: "BASELINE",
      rainfallPctChange: 0,
      industrialLoadPctChange: 0,
      pollutionLoadPctChange: 0,
      groundwaterExtractionPctChange: 0,
    },
    baselineCitywideScore: 0.42,
    scenarioDelta: Number((citywideScore - 0.42).toFixed(3)),
    modelInfo: {
      name: "STERI",
      version: "1.0",
      formula: "weighted-sum",
      description: "Test model overview",
    },
  };
}

const BASELINE_PAYLOAD: SteriScenarioInput = {
  floodPreset: "BASELINE",
  rainfallPctChange: 0,
  industrialLoadPctChange: 0,
  pollutionLoadPctChange: 0,
  groundwaterExtractionPctChange: 0,
};

const SCENARIO_PAYLOAD: SteriScenarioInput = {
  floodPreset: "HEAVY_RAIN",
  rainfallPctChange: 140,
  industrialLoadPctChange: 15,
  pollutionLoadPctChange: 15,
  groundwaterExtractionPctChange: 10,
};

test("1. STERI initial baseline makes exactly one POST request and reuses baseline in scenario mode", async () => {
  const baselineState = createSteriBaselineState();
  const requests: Array<{ scenario: SteriScenarioInput }> = [];

  const postSteri = async (body: { scenario: SteriScenarioInput }) => {
    requests.push(body);
    if (body.scenario.floodPreset === "BASELINE") {
      return makeFakeOverview(0.42, "BASE");
    }
    return makeFakeOverview(0.71, "SCEN");
  };

  // Initial mount in BASELINE mode must send only 1 POST /api/steri
  const controller1 = new AbortController();
  const initialRes = await executeSteriFetch({
    mode: "BASELINE",
    scenarioPayload: BASELINE_PAYLOAD,
    baselinePayload: BASELINE_PAYLOAD,
    baselineState,
    signal: controller1.signal,
    postSteri,
  });

  assert.equal(requests.length, 1);
  assert.equal(initialRes.current.citywideScore, 0.42);
  assert.equal(initialRes.baseline.citywideScore, 0.42);
  assert.equal(baselineState.cached?.citywideScore, 0.42);

  // Switching to SCENARIO reuses cached baseline and fires only 1 scenario POST
  const controller2 = new AbortController();
  const scenarioRes = await executeSteriFetch({
    mode: "SCENARIO",
    scenarioPayload: SCENARIO_PAYLOAD,
    baselinePayload: BASELINE_PAYLOAD,
    baselineState,
    signal: controller2.signal,
    postSteri,
  });

  assert.equal(requests.length, 2);
  assert.equal(requests[1].scenario.floodPreset, "HEAVY_RAIN");
  assert.equal(scenarioRes.current.citywideScore, 0.71);
  assert.equal(scenarioRes.baseline.citywideScore, 0.42);

  // Concurrent initial baseline calls coalesce to 1 in-flight request
  const freshState = createSteriBaselineState();
  let concurrentCalls = 0;
  let releaseGate!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });
  const gatedPost = async () => {
    concurrentCalls += 1;
    await gate;
    return makeFakeOverview(0.45, "COALESCED");
  };

  const p1 = executeSteriFetch({
    mode: "BASELINE",
    scenarioPayload: BASELINE_PAYLOAD,
    baselinePayload: BASELINE_PAYLOAD,
    baselineState: freshState,
    signal: new AbortController().signal,
    postSteri: gatedPost,
  });
  const p2 = executeSteriFetch({
    mode: "BASELINE",
    scenarioPayload: BASELINE_PAYLOAD,
    baselinePayload: BASELINE_PAYLOAD,
    baselineState: freshState,
    signal: new AbortController().signal,
    postSteri: gatedPost,
  });
  releaseGate();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(concurrentCalls, 1);
  assert.equal(r1.current.citywideScore, 0.45);
  assert.equal(r2.current.citywideScore, 0.45);
});

test("2-3. Manual scenario Run executes immediately while subsequent slider changes keep 250ms debounce", () => {
  // Initial baseline loads immediately
  const init = resolveSteriEffectTiming({
    mode: "BASELINE",
    scenarioRunNonce: 0,
    lastManualRunNonce: 0,
  });
  assert.equal(init.delayMs, 0);

  // Slider adjustment in SCENARIO mode is debounced (250ms)
  const slider1 = resolveSteriEffectTiming({
    mode: "SCENARIO",
    scenarioRunNonce: 0,
    lastManualRunNonce: 0,
  });
  assert.equal(slider1.delayMs, SCENARIO_DEBOUNCE_MS);
  assert.equal(SCENARIO_DEBOUNCE_MS, 250);

  // Clicking manual Run increments scenarioRunNonce -> executes immediately (0ms)
  const manualRun1 = resolveSteriEffectTiming({
    mode: "SCENARIO",
    scenarioRunNonce: 1,
    lastManualRunNonce: slider1.nextHandledManualRunNonce,
  });
  assert.equal(manualRun1.delayMs, 0);
  assert.equal(manualRun1.nextHandledManualRunNonce, 1);

  // Subsequent slider change after manual Run returns to 250ms debounce
  const sliderAfterManualRun = resolveSteriEffectTiming({
    mode: "SCENARIO",
    scenarioRunNonce: 1,
    lastManualRunNonce: manualRun1.nextHandledManualRunNonce,
  });
  assert.equal(sliderAfterManualRun.delayMs, SCENARIO_DEBOUNCE_MS);

  // Second manual Run increments nonce to 2 -> executes immediately again
  const manualRun2 = resolveSteriEffectTiming({
    mode: "SCENARIO",
    scenarioRunNonce: 2,
    lastManualRunNonce: sliderAfterManualRun.nextHandledManualRunNonce,
  });
  assert.equal(manualRun2.delayMs, 0);

  // Slider drag after second manual Run is still debounced
  const sliderAfterSecondRun = resolveSteriEffectTiming({
    mode: "SCENARIO",
    scenarioRunNonce: 2,
    lastManualRunNonce: manualRun2.nextHandledManualRunNonce,
  });
  assert.equal(sliderAfterSecondRun.delayMs, SCENARIO_DEBOUNCE_MS);
});

test("4. Rapid out-of-order scenario responses cannot overwrite newer results", async () => {
  const baselineState = createSteriBaselineState();
  baselineState.cached = makeFakeOverview(0.42, "BASE");

  let latestSeq = 0;
  let committedScore: number | null = null;
  let releaseSlow!: () => void;
  const slowGate = new Promise<void>((resolve) => {
    releaseSlow = resolve;
  });

  const c1 = new AbortController();
  const seq1 = ++latestSeq;
  const req1 = executeSteriFetch({
    mode: "SCENARIO",
    scenarioPayload: { ...SCENARIO_PAYLOAD, rainfallPctChange: 50 },
    baselinePayload: BASELINE_PAYLOAD,
    baselineState,
    signal: c1.signal,
    postSteri: async () => {
      await slowGate;
      return makeFakeOverview(0.31, "SLOW_STALE");
    },
  }).then((res) => {
    if (shouldCommitAsyncResponse(seq1, latestSeq, c1.signal.aborted)) {
      committedScore = res.current.citywideScore;
    }
  });

  // Newer rapid request #2 supersedes #1 and resolves first
  const c2 = new AbortController();
  const seq2 = ++latestSeq;
  const req2 = executeSteriFetch({
    mode: "SCENARIO",
    scenarioPayload: { ...SCENARIO_PAYLOAD, rainfallPctChange: 180 },
    baselinePayload: BASELINE_PAYLOAD,
    baselineState,
    signal: c2.signal,
    postSteri: async () => makeFakeOverview(0.88, "FAST_NEW"),
  }).then((res) => {
    if (shouldCommitAsyncResponse(seq2, latestSeq, c2.signal.aborted)) {
      committedScore = res.current.citywideScore;
    }
  });

  await req2;
  assert.equal(committedScore, 0.88);

  // Even if slow request #1 finishes without throwing AbortError, stale sequence blocks commit
  releaseSlow();
  await req1;
  assert.equal(committedScore, 0.88);
});

test("5. GeoJSON module cache avoids refetching across TABLE -> 3D remounts and does not cache failures", async () => {
  clearGeoJsonCacheForTest();
  const staticPaths = [
    "/geo/noyyal-river.geojson",
    "/geo/tiruppur-roads.geojson",
    "/geo/tiruppur-urban-roads.geojson",
    "/geo/tiruppur-buildings.geojson",
    "/geo/tiruppur-urban-buildings.geojson",
    "/geo/tiruppur-buildings-expanded-urban-extent.geojson",
    "/geo/tnpcb-noyyal-stations.json",
  ];

  const fetchCounts = new Map<string, number>();
  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    fetchCounts.set(url, (fetchCounts.get(url) ?? 0) + 1);
    return new Response(JSON.stringify({ type: "FeatureCollection", source: url }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  // Initial mount loads all 7 assets
  const firstMountResults = await Promise.all(
    staticPaths.map((p) => loadCachedGeoJson<{ source: string }>(p, mockFetch)),
  );
  assert.equal(firstMountResults.every((item) => Boolean(item?.source)), true);
  assert.equal(getGeoJsonCacheStatsForTest().cachedCount, 7);

  // Simulated TABLE -> 3D remount must hit cache with 0 refetches
  const secondMountResults = await Promise.all(
    staticPaths.map((p) => loadCachedGeoJson<{ source: string }>(p, mockFetch)),
  );
  assert.equal(secondMountResults.every((item) => Boolean(item?.source)), true);
  for (const p of staticPaths) {
    assert.equal(fetchCounts.get(p), 1, `${p} should be fetched only once across remounts`);
  }

  // Transient HTTP 500 or network error must NOT cache null and must retry cleanly
  clearGeoJsonCacheForTest();
  let attempt = 0;
  const flakyFetch = (async () => {
    attempt += 1;
    if (attempt === 1) {
      return new Response("upstream error", { status: 500 });
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof fetch;

  const failedFirst = await loadCachedGeoJson<{ ok: boolean }>("/geo/flaky.geojson", flakyFetch);
  assert.equal(failedFirst, null);
  assert.equal(getGeoJsonCacheStatsForTest().cachedCount, 0);

  const succeededRetry = await loadCachedGeoJson<{ ok: boolean }>("/geo/flaky.geojson", flakyFetch);
  assert.deepEqual(succeededRetry, { ok: true });
  assert.equal(getGeoJsonCacheStatsForTest().cachedCount, 1);
  clearGeoJsonCacheForTest();
});

test("6. Groundwater fetch propagates AbortSignal and aborted or stale responses never update state", async () => {
  const origFetch = globalThis.fetch;
  let capturedSignal: AbortSignal | null | undefined;
  const controller = new AbortController();

  try {
    let wasAbortedBeforeCancel = true;
    let wasAbortedAfterCancel = false;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedSignal = init?.signal;
      wasAbortedBeforeCancel = Boolean(capturedSignal?.aborted);
      controller.abort();
      wasAbortedAfterCancel = Boolean(capturedSignal?.aborted);
      throw new DOMException("The operation was aborted.", "AbortError");
    }) as typeof fetch;

    const abortedResult = await getGroundwaterZones({ signal: controller.signal });
    assert.ok(capturedSignal);
    assert.equal(wasAbortedBeforeCancel, false);
    assert.equal(wasAbortedAfterCancel, true);
    assert.equal(abortedResult.data, null);
    assert.equal(abortedResult.stale, false);
    assert.equal(abortedResult.error, "Request aborted.");
  } finally {
    globalThis.fetch = origFetch;
  }

  // runGuardedGroundwaterZonesFetch must never commit when aborted or superseded
  let commitCount = 0;
  const abortCtrl = new AbortController();
  let latestSeq = 1;
  let releaseGw!: () => void;
  const gwGate = new Promise<void>((resolve) => {
    releaseGw = resolve;
  });

  const staleRun = runGuardedGroundwaterZonesFetch({
    requestSeq: 1,
    getLatestSeq: () => latestSeq,
    signal: abortCtrl.signal,
    fetchZones: async () => {
      await gwGate;
      return {
        data: [
          {
            zone_id: "tiruppur_north",
            zone_name: "Tiruppur North",
            firka_name: "Tiruppur North",
            extraction_pct: 92,
            stage_of_extraction: "Critical",
            depth_to_water_m: 18,
          } as unknown as GroundwaterZone,
        ],
        stale: false,
        error: null,
        fetchedAt: new Date().toISOString(),
        httpStatus: 200,
      };
    },
    onCommit: () => {
      commitCount += 1;
    },
  });

  // Supersede and abort before response arrives
  latestSeq = 2;
  abortCtrl.abort();
  releaseGw();
  const committed = await staleRun;
  assert.equal(committed, false);
  assert.equal(commitCount, 0);
});

test("7. Stale or aborted attribution responses are ignored", async () => {
  let latestSeq = 0;
  let committed: AttributionCandidate[] = [];
  let releaseSlowStation!: () => void;
  const slowStationGate = new Promise<void>((resolve) => {
    releaseSlowStation = resolve;
  });

  const stationACandidate: AttributionCandidate = {
    unitId: "unit_A",
    unitName: "Unit A",
    score: 0.9,
    distanceMeters: 400,
    travelTimeHours: 1.5,
    caveat: "Modelled",
  };
  const stationBCandidate: AttributionCandidate = {
    unitId: "unit_B",
    unitName: "Unit B",
    score: 0.75,
    distanceMeters: 620,
    travelTimeHours: 2.1,
    caveat: "Modelled",
  };

  const capturedSignals: AbortSignal[] = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.signal) capturedSignals.push(init.signal);
    const url = String(input);
    if (url.includes("stationA")) {
      await slowStationGate;
      return new Response(JSON.stringify({ candidates: [stationACandidate] }), { status: 200 });
    }
    return new Response(JSON.stringify({ candidates: [stationBCandidate] }), { status: 200 });
  }) as typeof fetch;

  const ctrlA = new AbortController();
  const seqA = ++latestSeq;
  const fetchA = runGuardedAttributionFetch({
    stationId: "stationA",
    requestSeq: seqA,
    getLatestSeq: () => latestSeq,
    signal: ctrlA.signal,
    fetchImpl: mockFetch,
    onCommit: (next) => {
      committed = next;
    },
  });

  // User switches to stationB before stationA completes
  ctrlA.abort();
  const ctrlB = new AbortController();
  const seqB = ++latestSeq;
  const fetchB = runGuardedAttributionFetch({
    stationId: "stationB",
    requestSeq: seqB,
    getLatestSeq: () => latestSeq,
    signal: ctrlB.signal,
    fetchImpl: mockFetch,
    onCommit: (next) => {
      committed = next;
    },
  });

  const committedB = await fetchB;
  assert.equal(committedB, true);
  assert.deepEqual(committed.map((c) => c.unitId), ["unit_B"]);

  // Slow stationA resolves afterwards; must be ignored
  releaseSlowStation();
  const committedA = await fetchA;
  assert.equal(committedA, false);
  assert.deepEqual(committed.map((c) => c.unitId), ["unit_B"]);
  assert.equal(capturedSignals.length, 2);
});

test("8. Terrain page, viewer, and AttributionList wire up Phase 3A.4.5B lifecycle guards", () => {
  const terrainPageSrc = fs.readFileSync(
    path.join(process.cwd(), "app", "terrain", "page.tsx"),
    "utf8",
  );
  assert.doesNotMatch(terrainPageSrc, /scenarioRunNonce\s*===\s*0/);
  assert.match(terrainPageSrc, /executeSteriFetch/);
  assert.match(terrainPageSrc, /resolveSteriEffectTiming/);
  assert.match(terrainPageSrc, /runGuardedGroundwaterZonesFetch/);

  const viewerSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "Terrain3DViewer.tsx"),
    "utf8",
  );
  assert.match(viewerSrc, /loadCachedGeoJson/);

  const attributionSrc = fs.readFileSync(
    path.join(process.cwd(), "components", "digital-twin", "AttributionList.tsx"),
    "utf8",
  );
  assert.match(attributionSrc, /new AbortController/);
  assert.match(attributionSrc, /runGuardedAttributionFetch/);
});
