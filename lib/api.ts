import {
  GROUNDWATER_PROXY_BASE,
  INFERENCE_PROXY_BASE,
  LEDGER_PROXY_BASE,
  PUBLIC_VERIFY_PROXY_BASE,
} from "./config";
import { adaptHariEvent, mapLedgerEntryToContractEvent } from "./adapter";
import type {
  ContractEvent,
  DppResponse,
  GroundwaterAssessment,
  GroundwaterProvenance,
  GroundwaterZone,
  HariReadingsResponse,
  HariSimulateEventResponse,
  LedgerEntry,
  LedgerUnit,
  RegulatorActionResponse,
  UnitLedgerResponse,
  VerificationOutcome,
  VerifyResponse,
} from "./types";
import { FALLBACK_UNITS, getFallbackUnitDpp } from "@/lib/ledger/fallback-units";
import {
  getFallbackGroundwaterAssessment,
  getFallbackGroundwaterZones,
} from "@/lib/groundwater/firka-registry";
import { isValidStrictIsoTimestamp } from "./provenance/timestamps";

export interface FetchResult<T> {
  data: T | null;
  stale: boolean;
  error: string | null;
  fetchedAt: string | null;
  httpStatus?: number | null;
}

function isAuthDeniedStatus(status?: number | null): boolean {
  return status === 401 || status === 403;
}

const CACHE_PREFIX = "noyyalsense_cache_";
let activeCacheScope: string | null = null;

function sanitizeCacheScopeToken(user: { id: string; role: string }): string {
  const safeId = user.id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  const safeRole = user.role.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 32);
  return `u_${safeId}_${safeRole}`;
}

export function clearApiClientCache(): void {
  if (typeof window === "undefined") return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access failures
  }
}

export function setApiCacheScope(user: { id: string; role: string } | null): void {
  const nextScope = user ? sanitizeCacheScopeToken(user) : null;
  if (activeCacheScope !== nextScope) {
    clearApiClientCache();
  }
  activeCacheScope = nextScope;
}

function buildScopedCacheKey(key: string): string | null {
  if (!activeCacheScope) return null;
  return `${CACHE_PREFIX}${activeCacheScope}_${key}`;
}

function readCache<T>(key: string): { data: T; fetchedAt: string } | null {
  if (typeof window === "undefined") return null;
  const scopedKey = buildScopedCacheKey(key);
  if (!scopedKey) return null;
  try {
    const raw = window.localStorage.getItem(scopedKey);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCache<T>(key: string, data: T): void {
  if (typeof window === "undefined") return;
  const scopedKey = buildScopedCacheKey(key);
  if (!scopedKey) return;
  try {
    window.localStorage.setItem(
      scopedKey,
      JSON.stringify({ data, fetchedAt: new Date().toISOString() }),
    );
  } catch {
    // localStorage full or unavailable — degrade silently
  }
}

const REQUEST_TIMEOUT_MS = 8_000;

function sanitizeErrorMessage(status: number, bodyError?: unknown): string {
  if (status === 401) return "Authentication required.";
  if (status === 403) return "Access denied for this resource.";
  if (status === 404) return "Requested record was not found.";
  if (status === 429) return "Rate limit exceeded. Please try again shortly.";
  if (typeof bodyError === "string") {
    const trimmed = bodyError.trim();
    if (trimmed.length > 0 && trimmed.length <= 160 && !/https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
  }
  return "Service is temporarily unavailable.";
}

async function fetchWithFallback<T>(
  key: string | null,
  url: string,
  init?: RequestInit,
): Promise<FetchResult<T>> {
  const isReadRequest = !init?.method || init.method.toUpperCase() === "GET";

  const controller = new AbortController();
  const callerSignal = init?.signal;

  if (callerSignal?.aborted) {
    controller.abort(callerSignal.reason);
  }

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal && !callerSignal.aborted) {
    callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }

  const timeoutId = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${REQUEST_TIMEOUT_MS}ms`));
  }, REQUEST_TIMEOUT_MS);

  let skipStaleCache = false;
  let lastHttpStatus: number | null = null;
  let errorMessage = "Service is temporarily unavailable.";

  try {
    const res = await fetch(url, {
      ...init,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
      cache: "no-store",
      signal: controller.signal,
    });
    lastHttpStatus = res.status;

    if (!res.ok) {
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        skipStaleCache = true;
      }
      let parsedError: unknown;
      try {
        const body = (await res.json()) as { error?: unknown };
        parsedError = body?.error;
      } catch {
        parsedError = undefined;
      }
      errorMessage = sanitizeErrorMessage(res.status, parsedError);
      throw new Error(errorMessage);
    }

    const data = (await res.json()) as T;
    if (isReadRequest && key !== null) {
      writeCache(key, data);
    }
    return {
      data,
      stale: false,
      error: null,
      fetchedAt: new Date().toISOString(),
      httpStatus: lastHttpStatus,
    };
  } catch {
    if (callerSignal?.aborted) {
      return {
        data: null,
        stale: false,
        error: "Request aborted.",
        fetchedAt: null,
        httpStatus: null,
      };
    }
    const cached =
      isReadRequest && key !== null && !skipStaleCache ? readCache<T>(key) : null;
    if (cached) {
      return {
        data: cached.data,
        stale: true,
        error: errorMessage,
        fetchedAt: cached.fetchedAt,
        httpStatus: lastHttpStatus,
      };
    }
    return {
      data: null,
      stale: false,
      error: errorMessage,
      fetchedAt: null,
      httpStatus: lastHttpStatus,
    };
  } finally {
    clearTimeout(timeoutId);
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

// ---------------------------------------------------------------------------
// Authenticated Ledger API (routed exclusively through /api/ledger/*)
// ---------------------------------------------------------------------------

export async function getUnits() {
  const res = await fetchWithFallback<LedgerUnit[]>(
    "units",
    `${LEDGER_PROXY_BASE}/units`,
  );
  if (isAuthDeniedStatus(res.httpStatus)) {
    return {
      data: null,
      stale: false,
      error: res.error,
      fetchedAt: null,
      httpStatus: res.httpStatus,
    };
  }
  if (!res.data || res.data.length === 0) {
    return {
      data: FALLBACK_UNITS,
      stale: true,
      error: res.error,
      fetchedAt: new Date().toISOString(),
      httpStatus: res.httpStatus,
    };
  }
  return res;
}

export async function getUnit(unitId: string) {
  const res = await fetchWithFallback<LedgerUnit>(
    null,
    `${LEDGER_PROXY_BASE}/units/${encodeURIComponent(unitId)}`,
  );
  if (isAuthDeniedStatus(res.httpStatus)) {
    return {
      data: null,
      stale: false,
      error: res.error,
      fetchedAt: null,
      httpStatus: res.httpStatus,
    };
  }
  if (!res.data) {
    const fallback =
      FALLBACK_UNITS.find((u) => u.unit_id.toLowerCase() === unitId.toLowerCase()) ||
      FALLBACK_UNITS[0];
    return {
      data: fallback,
      stale: true,
      error: res.error,
      fetchedAt: new Date().toISOString(),
      httpStatus: res.httpStatus,
    };
  }
  return res;
}

export async function getUnitDpp(unitId: string): Promise<FetchResult<DppResponse>> {
  const res = await fetchWithFallback<DppResponse>(
    null,
    `${LEDGER_PROXY_BASE}/units/${encodeURIComponent(unitId)}/dpp`,
  );
  if (isAuthDeniedStatus(res.httpStatus)) {
    return {
      data: null,
      stale: false,
      error: res.error,
      fetchedAt: null,
      httpStatus: res.httpStatus,
    };
  }
  if (!res.data) {
    return {
      data: getFallbackUnitDpp(unitId),
      stale: true,
      error: res.error,
      fetchedAt: new Date().toISOString(),
      httpStatus: res.httpStatus,
    };
  }
  return res;
}

export function getUnitLedger(unitId: string) {
  return fetchWithFallback<UnitLedgerResponse>(
    null,
    `${LEDGER_PROXY_BASE}/units/${encodeURIComponent(unitId)}/ledger`,
  );
}

export async function getGlobalEvents(): Promise<FetchResult<ContractEvent[]>> {
  const res = await fetchWithFallback<LedgerEntry[]>(
    null,
    `${LEDGER_PROXY_BASE}/events`,
  );
  return {
    data: res.data ? res.data.map(mapLedgerEntryToContractEvent) : null,
    stale: res.stale,
    error: res.error,
    fetchedAt: res.fetchedAt,
  };
}

export interface GetVerifyOptions {
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

function parseVerifyPayload(
  raw: unknown,
  requestedId: string,
):
  | { kind: "valid"; data: VerifyResponse }
  | { kind: "invalid"; data: VerifyResponse }
  | { kind: "malformed"; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      kind: "malformed",
      error: "Malformed or incomplete verification response from ledger.",
    };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.valid !== "boolean") {
    return {
      kind: "malformed",
      error: "Malformed or incomplete verification response from ledger.",
    };
  }

  if (obj.valid === false) {
    return {
      kind: "invalid",
      data: {
        verification_id:
          typeof obj.verification_id === "string" ? obj.verification_id.trim() : "",
        unit_id: typeof obj.unit_id === "string" ? obj.unit_id.trim() : "",
        valid: false,
        issue_date: typeof obj.issue_date === "string" ? obj.issue_date : "",
        compliance_status:
          typeof obj.compliance_status === "string" &&
          obj.compliance_status.trim().length > 0
            ? obj.compliance_status.trim()
            : "Not Valid / Rejected by Ledger",
      },
    };
  }

  const verificationId =
    typeof obj.verification_id === "string" ? obj.verification_id.trim() : "";
  const unitId = typeof obj.unit_id === "string" ? obj.unit_id.trim() : "";
  const issueDate = typeof obj.issue_date === "string" ? obj.issue_date.trim() : "";
  const complianceStatus =
    typeof obj.compliance_status === "string" ? obj.compliance_status.trim() : "";

  if (
    !verificationId ||
    !unitId ||
    !issueDate ||
    !isValidStrictIsoTimestamp(issueDate) ||
    !complianceStatus
  ) {
    return {
      kind: "malformed",
      error: "Malformed or incomplete verification response from ledger.",
    };
  }

  const normalizedRequestedId = requestedId.trim().toLowerCase();
  if (!normalizedRequestedId || verificationId.toLowerCase() !== normalizedRequestedId) {
    return {
      kind: "malformed",
      error: "Ledger response verification_id did not match the requested passport ID.",
    };
  }

  return {
    kind: "valid",
    data: {
      verification_id: verificationId,
      unit_id: unitId,
      valid: true,
      issue_date: issueDate,
      compliance_status: complianceStatus,
    },
  };
}

/**
 * Verify a passport ID fail-closed against the public server proxy
 * (/api/public/verify/[id]) without localStorage or synthetic fallback overrides.
 */
export async function getVerify(
  verificationId: string,
  options?: GetVerifyOptions,
): Promise<VerificationOutcome> {
  const cleanId = verificationId.trim();
  if (!cleanId) {
    return {
      status: "INVALID",
      verification_id: "",
      data: null,
      httpStatus: null,
      error: "Verification ID is required.",
      fetchedAt: null,
    };
  }

  const controller = new AbortController();
  const callerSignal = options?.signal;
  if (callerSignal?.aborted) {
    controller.abort(callerSignal.reason);
  }
  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };
  if (callerSignal && !callerSignal.aborted) {
    callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }

  const timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const timeoutId = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const fetchFn = options?.fetchFn ?? fetch;

  try {
    const res = await fetchFn(
      `${PUBLIC_VERIFY_PROXY_BASE}/${encodeURIComponent(cleanId)}`,
      {
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      },
    );

    const fetchedAt = new Date().toISOString();

    if (res.status === 404 || res.status === 410) {
      return {
        status: "INVALID",
        verification_id: cleanId,
        data: null,
        httpStatus: res.status,
        error: `Passport verification ID was not found in the ledger (HTTP ${res.status}).`,
        fetchedAt,
      };
    }

    if (!res.ok) {
      return {
        status: "UNVERIFIABLE",
        verification_id: cleanId,
        data: null,
        httpStatus: res.status,
        error: sanitizeErrorMessage(res.status),
        fetchedAt,
      };
    }

    let rawJson: unknown;
    try {
      rawJson = await res.json();
    } catch {
      return {
        status: "UNVERIFIABLE",
        verification_id: cleanId,
        data: null,
        httpStatus: res.status,
        error: "Malformed JSON response from verification gateway.",
        fetchedAt,
      };
    }

    const parsed = parseVerifyPayload(rawJson, cleanId);
    if (parsed.kind === "valid") {
      return {
        status: "VERIFIED",
        verification_id: parsed.data.verification_id,
        data: parsed.data,
        httpStatus: res.status,
        error: null,
        fetchedAt,
      };
    }
    if (parsed.kind === "invalid") {
      return {
        status: "INVALID",
        verification_id: parsed.data.verification_id || cleanId,
        data: parsed.data,
        httpStatus: res.status,
        error: parsed.data.compliance_status,
        fetchedAt,
      };
    }

    return {
      status: "UNVERIFIABLE",
      verification_id: cleanId,
      data: null,
      httpStatus: res.status,
      error: parsed.error,
      fetchedAt,
    };
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "AbortError" ||
        err.message.toLowerCase().includes("timed out"));
    return {
      status: "UNVERIFIABLE",
      verification_id: cleanId,
      data: null,
      httpStatus: null,
      error: isTimeout
        ? "Verification request timed out."
        : "Verification gateway is unavailable.",
      fetchedAt: null,
    };
  } finally {
    clearTimeout(timeoutId);
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

export function postEventToLedger(event: ContractEvent) {
  return fetchWithFallback<{ ok: boolean }>(
    null,
    `${LEDGER_PROXY_BASE}/events`,
    { method: "POST", body: JSON.stringify(event) },
  );
}

/** Records the regulator's disposition against an already-flagged ledger event. */
export function postRegulatorAction(eventId: string, regulatorAction: string) {
  return fetchWithFallback<RegulatorActionResponse>(
    null,
    `${LEDGER_PROXY_BASE}/events/${encodeURIComponent(eventId.trim())}/action`,
    {
      method: "POST",
      body: JSON.stringify({ regulator_action: regulatorAction }),
    },
  );
}

// ---------------------------------------------------------------------------
// Inference service (routed exclusively through authenticated /api/inference)
// ---------------------------------------------------------------------------

export async function simulateInferenceEvent(): Promise<
  FetchResult<ContractEvent>
> {
  const raw = await fetchWithFallback<HariSimulateEventResponse>(
    null,
    `${INFERENCE_PROXY_BASE}/simulate_event`,
    { method: "POST", body: JSON.stringify({}) },
  );
  if (!raw.data) {
    return {
      data: null,
      stale: raw.stale,
      error: raw.error,
      fetchedAt: raw.fetchedAt,
    };
  }
  return {
    data: adaptHariEvent(raw.data),
    stale: raw.stale,
    error: raw.error,
    fetchedAt: raw.fetchedAt,
  };
}

export async function inferForUnit(
  hariUnitId: string,
): Promise<FetchResult<ContractEvent>> {
  const raw = await fetchWithFallback<HariSimulateEventResponse>(
    null,
    `${INFERENCE_PROXY_BASE}/infer`,
    { method: "POST", body: JSON.stringify({ source_unit: hariUnitId }) },
  );
  if (!raw.data) {
    return {
      data: null,
      stale: raw.stale,
      error: raw.error,
      fetchedAt: raw.fetchedAt,
    };
  }
  return {
    data: adaptHariEvent(raw.data),
    stale: raw.stale,
    error: raw.error,
    fetchedAt: raw.fetchedAt,
  };
}

export function getSensorReadings(sensor = "S_A", interval = 1) {
  const params = new URLSearchParams({ sensor, interval: String(interval) });
  return fetchWithFallback<HariReadingsResponse>(
    null,
    `${INFERENCE_PROXY_BASE}/readings?${params.toString()}`,
  );
}

// ---------------------------------------------------------------------------
// Authenticated Groundwater API (routed exclusively through /api/groundwater/*)
// ---------------------------------------------------------------------------

export async function getGroundwaterZones(options?: { signal?: AbortSignal }) {
  const signal = options?.signal;
  if (signal?.aborted) {
    return {
      data: null,
      stale: false,
      error: "Request aborted.",
      fetchedAt: null,
      httpStatus: null,
    };
  }
  const res = await fetchWithFallback<GroundwaterZone[]>(
    "groundwater_zones",
    `${GROUNDWATER_PROXY_BASE}/zones`,
    signal ? { signal } : undefined,
  );
  if (signal?.aborted) {
    return {
      data: null,
      stale: false,
      error: "Request aborted.",
      fetchedAt: null,
      httpStatus: null,
    };
  }
  if (isAuthDeniedStatus(res.httpStatus)) {
    return {
      data: null,
      stale: false,
      error: res.error,
      fetchedAt: null,
      httpStatus: res.httpStatus,
    };
  }
  if (!res.data || res.data.length === 0) {
    return {
      data: getFallbackGroundwaterZones(),
      stale: true,
      error: res.error,
      fetchedAt: new Date().toISOString(),
      httpStatus: res.httpStatus,
    };
  }
  return res;
}

export async function getGroundwaterAssessment(
  zoneId: string,
  extractionMultiplier = 1,
) {
  const params = new URLSearchParams({
    zoneId,
    extraction_multiplier: String(extractionMultiplier),
  });
  const res = await fetchWithFallback<GroundwaterAssessment>(
    `groundwater_assessment_${zoneId}_${extractionMultiplier}`,
    `${GROUNDWATER_PROXY_BASE}/assess?${params.toString()}`,
  );
  if (isAuthDeniedStatus(res.httpStatus)) {
    return {
      data: null,
      stale: false,
      error: res.error,
      fetchedAt: null,
      httpStatus: res.httpStatus,
    };
  }
  if (!res.data) {
    return {
      data: getFallbackGroundwaterAssessment(zoneId, extractionMultiplier),
      stale: true,
      error: res.error,
      fetchedAt: new Date().toISOString(),
      httpStatus: res.httpStatus,
    };
  }
  return res;
}

export async function getGroundwaterAssessmentsBatch(
  extractionMultiplier = 1,
  zoneIds?: string[],
): Promise<{
  assessments: Record<string, GroundwaterAssessment>;
  stale: boolean;
  error: string | null;
  provenance: GroundwaterProvenance;
  httpStatus?: number | null;
}> {
  const params = new URLSearchParams({
    batch: "1",
    extraction_multiplier: String(extractionMultiplier),
  });
  if (zoneIds && zoneIds.length > 0) {
    params.set("zoneIds", zoneIds.join(","));
  }
  const res = await fetchWithFallback<{
    assessments: Record<string, GroundwaterAssessment>;
    partialErrors?: number;
    provenance: GroundwaterProvenance;
  }>(
    `groundwater_batch_${extractionMultiplier}`,
    `${GROUNDWATER_PROXY_BASE}/assess?${params.toString()}`,
  );

  if (isAuthDeniedStatus(res.httpStatus)) {
    return {
      assessments: {},
      stale: false,
      error: res.error,
      httpStatus: res.httpStatus,
      provenance: {
        source: "local_cgwb_baseline",
        has_live_observation_timestamps: false,
        has_station_provenance: false,
        limitation: res.error || "Access denied by groundwater service.",
      },
    };
  }

  if (!res.data || Object.keys(res.data.assessments || {}).length === 0) {
    const targetIds =
      zoneIds && zoneIds.length > 0
        ? zoneIds
        : getFallbackGroundwaterZones().map((z) => z.zone_id);
    const fallbackMap: Record<string, GroundwaterAssessment> = {};
    for (const id of targetIds) {
      fallbackMap[id] = getFallbackGroundwaterAssessment(id, extractionMultiplier);
    }
    return {
      assessments: fallbackMap,
      stale: true,
      error: res.error,
      httpStatus: res.httpStatus,
      provenance: {
        source: "local_cgwb_baseline",
        has_live_observation_timestamps: false,
        has_station_provenance: false,
        limitation:
          "Showing local CGWB 2024 baseline fallback (external groundwater service unreachable or unauthenticated).",
      },
    };
  }

  return {
    assessments: res.data.assessments,
    stale: res.stale || (res.data.partialErrors ?? 0) > 0,
    error: res.error,
    httpStatus: res.httpStatus,
    provenance: res.data.provenance,
  };
}
