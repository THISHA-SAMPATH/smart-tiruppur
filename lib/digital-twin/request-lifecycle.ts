import type { FetchResult } from "../api";
import type { SteriCityOverview, SteriScenarioInput } from "../steri/types";
import type { GroundwaterZone } from "../types";
import {
  interpretGroundwaterZonesResult,
  shouldCommitAsyncResponse,
  type GroundwaterUiState,
} from "./integrity-controls";

export const SCENARIO_DEBOUNCE_MS = 250;

export interface SteriBaselineState {
  cached: SteriCityOverview | null;
  inFlight: Promise<SteriCityOverview> | null;
}

export function createSteriBaselineState(): SteriBaselineState {
  return { cached: null, inFlight: null };
}

export function resolveSteriEffectTiming(params: {
  mode: "BASELINE" | "SCENARIO";
  scenarioRunNonce: number;
  lastManualRunNonce: number;
}): { delayMs: number; nextHandledManualRunNonce: number } {
  const isManualRun = params.scenarioRunNonce !== params.lastManualRunNonce;
  const delayMs = params.mode !== "SCENARIO" || isManualRun ? 0 : SCENARIO_DEBOUNCE_MS;
  return {
    delayMs,
    nextHandledManualRunNonce: params.scenarioRunNonce,
  };
}

async function resolveBaselineOnce(params: {
  baselineState: SteriBaselineState;
  baselinePayload: SteriScenarioInput;
  signal: AbortSignal;
  postSteri: (body: { scenario: SteriScenarioInput }, signal: AbortSignal) => Promise<SteriCityOverview>;
}): Promise<SteriCityOverview> {
  const { baselineState, baselinePayload, signal, postSteri } = params;

  if (baselineState.cached) {
    return baselineState.cached;
  }

  if (baselineState.inFlight) {
    try {
      return await baselineState.inFlight;
    } catch (err) {
      if (signal.aborted) {
        throw err;
      }
      // Prior caller aborted or failed while this caller is still active; issue a fresh baseline fetch below.
    }
  }

  const currentPromise = postSteri({ scenario: baselinePayload }, signal)
    .then((result) => {
      baselineState.cached = result;
      return result;
    })
    .finally(() => {
      if (baselineState.inFlight === currentPromise) {
        baselineState.inFlight = null;
      }
    });

  baselineState.inFlight = currentPromise;
  return currentPromise;
}

export async function executeSteriFetch(params: {
  mode: "BASELINE" | "SCENARIO";
  scenarioPayload: SteriScenarioInput;
  baselinePayload: SteriScenarioInput;
  baselineState: SteriBaselineState;
  signal: AbortSignal;
  postSteri: (body: { scenario: SteriScenarioInput }, signal: AbortSignal) => Promise<SteriCityOverview>;
}): Promise<{ current: SteriCityOverview; baseline: SteriCityOverview }> {
  const { mode, scenarioPayload, baselinePayload, baselineState, signal, postSteri } = params;

  if (mode === "BASELINE") {
    const baseline = await resolveBaselineOnce({
      baselineState,
      baselinePayload,
      signal,
      postSteri,
    });
    return { current: baseline, baseline };
  }

  const [current, baseline] = await Promise.all([
    postSteri({ scenario: scenarioPayload }, signal),
    resolveBaselineOnce({
      baselineState,
      baselinePayload,
      signal,
      postSteri,
    }),
  ]);

  return { current, baseline };
}

const geoJsonDataCache = new Map<string, unknown>();
const geoJsonInFlightCache = new Map<string, Promise<unknown | null>>();

export function clearGeoJsonCacheForTest(): void {
  geoJsonDataCache.clear();
  geoJsonInFlightCache.clear();
}

export function getGeoJsonCacheStatsForTest(): { cachedCount: number; inFlightCount: number } {
  return {
    cachedCount: geoJsonDataCache.size,
    inFlightCount: geoJsonInFlightCache.size,
  };
}

/**
 * Loads static GeoJSON/JSON GIS assets with module-level caching and in-flight
 * deduplication. Failed or invalid responses are never cached so later retries succeed.
 */
export async function loadCachedGeoJson<T = unknown>(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<T | null> {
  if (geoJsonDataCache.has(url)) {
    return geoJsonDataCache.get(url) as T;
  }

  const existingInFlight = geoJsonInFlightCache.get(url);
  if (existingInFlight) {
    return (await existingInFlight) as T | null;
  }

  let promise: Promise<unknown | null> | undefined;
  promise = (async (): Promise<unknown | null> => {
    try {
      const response = await fetchImpl(url);
      if (!response.ok) return null;
      const parsed: unknown = await response.json();
      if (parsed === null || parsed === undefined) return null;
      geoJsonDataCache.set(url, parsed);
      return parsed;
    } catch {
      return null;
    } finally {
      if (geoJsonInFlightCache.get(url) === promise) {
        geoJsonInFlightCache.delete(url);
      }
    }
  })();

  geoJsonInFlightCache.set(url, promise);
  return (await promise) as T | null;
}

export async function runGuardedGroundwaterZonesFetch(params: {
  requestSeq: number;
  getLatestSeq: () => number;
  signal: AbortSignal;
  fetchZones: (options?: { signal?: AbortSignal }) => Promise<FetchResult<GroundwaterZone[]>>;
  onCommit: (nextState: GroundwaterUiState) => void;
}): Promise<boolean> {
  try {
    const zonesRes = await params.fetchZones({ signal: params.signal });
    if (!shouldCommitAsyncResponse(params.requestSeq, params.getLatestSeq(), params.signal.aborted)) {
      return false;
    }
    params.onCommit(interpretGroundwaterZonesResult(zonesRes));
    return true;
  } catch (err) {
    if ((err as { name?: string })?.name === "AbortError" || params.signal.aborted) {
      return false;
    }
    if (!shouldCommitAsyncResponse(params.requestSeq, params.getLatestSeq(), params.signal.aborted)) {
      return false;
    }
    params.onCommit({
      status: "unavailable",
      zones: [],
      criticalZoneCount: null,
      error: "Groundwater zones service unavailable.",
    });
    return true;
  }
}

export interface AttributionCandidate {
  unitId: string;
  unitName: string;
  score: number;
  distanceMeters: number;
  travelTimeHours: number;
  confidence?: number | null;
  provenance?: "MEASURED" | "MODELLED" | "SIMULATED" | "ESTIMATED" | "UNAVAILABLE";
  observedAt?: string | null;
  isVerifiedCausalProof?: false;
  caveat: string;
}

export async function runGuardedAttributionFetch(params: {
  stationId: string;
  requestSeq: number;
  getLatestSeq: () => number;
  signal: AbortSignal;
  allowSyntheticInputs?: boolean;
  fetchImpl?: typeof fetch;
  onCommit: (candidates: AttributionCandidate[]) => void;
}): Promise<boolean> {
  if (!params.stationId.trim()) {
    if (shouldCommitAsyncResponse(params.requestSeq, params.getLatestSeq(), params.signal.aborted)) {
      params.onCommit([]);
      return true;
    }
    return false;
  }

  const fetchFn = params.fetchImpl ?? fetch;
  const query = new URLSearchParams({ stationId: params.stationId });
  if (params.allowSyntheticInputs) {
    query.set("allowSyntheticInputs", "true");
  }
  try {
    const response = await fetchFn(`/api/attribution?${query.toString()}`, {
      signal: params.signal,
    });
    const payload = response.ok
      ? ((await response.json()) as { candidates?: AttributionCandidate[] })
      : null;
    if (!shouldCommitAsyncResponse(params.requestSeq, params.getLatestSeq(), params.signal.aborted)) {
      return false;
    }
    params.onCommit(Array.isArray(payload?.candidates) ? payload.candidates : []);
    return true;
  } catch (err) {
    if ((err as { name?: string })?.name === "AbortError" || params.signal.aborted) {
      return false;
    }
    if (!shouldCommitAsyncResponse(params.requestSeq, params.getLatestSeq(), params.signal.aborted)) {
      return false;
    }
    params.onCommit([]);
    return true;
  }
}
