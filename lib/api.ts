import { GROUNDWATER_BASE_URL, LEDGER_BASE_URL } from "./config";
import { adaptHariEvent, mapLedgerEntryToContractEvent } from "./adapter";
import type {
  ContractEvent,
  DppResponse,
  HariSimulateEventResponse,
  HariReadingsResponse,
  LedgerDppResponse,
  LedgerEntry,
  LedgerUnit,
  RegulatorActionResponse,
  UnitLedgerResponse,
  VerificationOutcome,
  VerifyResponse,
  GroundwaterAssessment,
  GroundwaterZone,
} from "./types";

export interface FetchResult<T> {
  data: T | null;
  stale: boolean;
  error: string | null;
  fetchedAt: string | null;
}

const CACHE_PREFIX = "noyyalsense_cache_";

function readCache<T>(key: string): { data: T; fetchedAt: string } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CACHE_PREFIX + key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCache<T>(key: string, data: T) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      CACHE_PREFIX + key,
      JSON.stringify({ data, fetchedAt: new Date().toISOString() }),
    );
  } catch {
    // localStorage full or unavailable — degrade silently, live data still works
  }
}

const REQUEST_TIMEOUT_MS = 6000;

async function fetchWithFallback<T>(
  key: string,
  url: string,
  init?: RequestInit,
): Promise<FetchResult<T>> {
  // A cached mutation response is unsafe: it can report an action as recorded
  // even when a later request never reached the ledger.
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
    controller.abort(new Error("Request timed out after 6000ms"));
  }, REQUEST_TIMEOUT_MS);

  let skipStaleCache = false;
  try {
    const res = await fetch(url, {
      ...init,
      credentials: url.startsWith("/") ? "same-origin" : "omit",
      headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        skipStaleCache = true;
      }
      throw new Error(`${res.status} ${res.statusText}`);
    }
    const data = (await res.json()) as T;
    if (isReadRequest) writeCache(key, data);
    return {
      data,
      stale: false,
      error: null,
      fetchedAt: new Date().toISOString(),
    };
  } catch (err) {
    const cached = isReadRequest && !skipStaleCache ? readCache<T>(key) : null;
    if (cached) {
      return {
        data: cached.data,
        stale: true,
        error: err instanceof Error ? err.message : "Request failed",
        fetchedAt: cached.fetchedAt,
      };
    }
    return {
      data: null,
      stale: false,
      error: err instanceof Error ? err.message : "Request failed",
      fetchedAt: null,
    };
  } finally {
    clearTimeout(timeoutId);
    if (callerSignal) {
      callerSignal.removeEventListener("abort", onCallerAbort);
    }
  }
}

// ---------------------------------------------------------------------------
// Vamika's ledger service
// ---------------------------------------------------------------------------

import {
  FALLBACK_UNITS,
  getFallbackUnitDpp,
} from "@/lib/ledger/fallback-units";

export async function getUnits() {
  const res = await fetchWithFallback<LedgerUnit[]>("units", `${LEDGER_BASE_URL}/units`);
  if (!res.data || res.data.length === 0) {
    return {
      data: FALLBACK_UNITS,
      stale: true,
      error: res.error,
      fetchedAt: new Date().toISOString(),
    };
  }
  return res;
}

export async function getUnit(unitId: string) {
  const res = await fetchWithFallback<LedgerUnit>(
    `unit_${unitId}`,
    `${LEDGER_BASE_URL}/units/${encodeURIComponent(unitId)}`,
  );
  if (!res.data) {
    const fallback = FALLBACK_UNITS.find((u) => u.unit_id.toLowerCase() === unitId.toLowerCase()) || FALLBACK_UNITS[0];
    return {
      data: fallback,
      stale: true,
      error: res.error,
      fetchedAt: new Date().toISOString(),
    };
  }
  return res;
}

function isDashboardDpp(
  dpp: LedgerDppResponse | DppResponse,
): dpp is DppResponse {
  return typeof dpp.compliance_summary === "string";
}

function adaptLedgerDpp(dpp: LedgerDppResponse | DppResponse): DppResponse {
  if (isDashboardDpp(dpp)) return dpp;

  const { compliance_summary: summary, unit, environmental_evidence } = dpp;
  const certifications = summary.certifications.length
    ? ` Certifications: ${summary.certifications.join(", ")}.`
    : "";

  return {
    unit_id: unit.unit_id,
    unit_profile: unit,
    compliance_summary: `CETP / ZLD: ${summary.cetp_zld_status}. Compliance: ${summary.compliance_status}.${certifications}`,
    reuse_and_energy: {
      reuse_percentage: unit.reuse_percentage,
      renewable_energy_percentage: unit.renewable_energy_percentage,
    },
    recent_environmental_evidence: {
      status: environmental_evidence.status,
      last_event_id: null,
      confidence: environmental_evidence.latest_confidence,
    },
    issue_date: dpp.issue_date,
    verification_id: dpp.verification_id,
    qr_url: dpp.qr_url,
  };
}

export async function getUnitDpp(unitId: string): Promise<FetchResult<DppResponse>> {
  const res = await fetchWithFallback<LedgerDppResponse | DppResponse>(
    `dpp_${unitId}`,
    `${LEDGER_BASE_URL}/units/${encodeURIComponent(unitId)}/dpp`,
  );
  if (!res.data) {
    return {
      data: getFallbackUnitDpp(unitId),
      stale: true,
      error: res.error,
      fetchedAt: new Date().toISOString(),
    };
  }
  return {
    ...res,
    data: adaptLedgerDpp(res.data),
  };
}

export function getUnitLedger(unitId: string) {
  return fetchWithFallback<UnitLedgerResponse>(
    `ledger_${unitId}`,
    `${LEDGER_BASE_URL}/units/${encodeURIComponent(unitId)}/ledger`,
  );
}

export async function getGlobalEvents(): Promise<FetchResult<ContractEvent[]>> {
  const res = await fetchWithFallback<LedgerEntry[]>(
    "global_events",
    `${LEDGER_BASE_URL}/ledger/events`,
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
): { kind: "valid"; data: VerifyResponse } | { kind: "invalid"; data: VerifyResponse } | { kind: "malformed"; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { kind: "malformed", error: "Malformed or incomplete verification response from ledger." };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.valid !== "boolean") {
    return { kind: "malformed", error: "Malformed or incomplete verification response from ledger." };
  }

  if (obj.valid === false) {
    return {
      kind: "invalid",
      data: {
        verification_id: typeof obj.verification_id === "string" ? obj.verification_id.trim() : "",
        unit_id: typeof obj.unit_id === "string" ? obj.unit_id.trim() : "",
        valid: false,
        issue_date: typeof obj.issue_date === "string" ? obj.issue_date : "",
        compliance_status:
          typeof obj.compliance_status === "string" && obj.compliance_status.trim().length > 0
            ? obj.compliance_status.trim()
            : "Not Valid / Rejected by Ledger",
      },
    };
  }

  const verificationId = typeof obj.verification_id === "string" ? obj.verification_id.trim() : "";
  const unitId = typeof obj.unit_id === "string" ? obj.unit_id.trim() : "";
  const issueDate = typeof obj.issue_date === "string" ? obj.issue_date.trim() : "";
  const complianceStatus = typeof obj.compliance_status === "string" ? obj.compliance_status.trim() : "";

  if (!verificationId || !unitId || !issueDate || Number.isNaN(Date.parse(issueDate)) || !complianceStatus) {
    return { kind: "malformed", error: "Malformed or incomplete verification response from ledger." };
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
 * Verify a passport ID fail-closed against the live ledger without localStorage
 * or synthetic fallback overrides.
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
    const res = await fetchFn(`${LEDGER_BASE_URL}/verify/${encodeURIComponent(cleanId)}`, {
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });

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
        error: `Ledger service could not verify passport (HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}).`,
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
        error: "Malformed JSON response from ledger service.",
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
    return {
      status: "UNVERIFIABLE",
      verification_id: cleanId,
      data: null,
      httpStatus: null,
      error: err instanceof Error ? err.message : "Ledger service unreachable",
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
    `post_event_${event.event_id}`,
    `${LEDGER_BASE_URL}/ledger/events`,
    { method: "POST", body: JSON.stringify(event) },
  );
}

/** Records the regulator's disposition against an already-flagged ledger event. */
export function postRegulatorAction(eventId: string, regulatorAction: string) {
  return fetchWithFallback<RegulatorActionResponse>(
    `regulator_action_${eventId}`,
    `${LEDGER_BASE_URL}/ledger/events/${encodeURIComponent(eventId.trim())}/action`,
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
    "last_simulated_raw",
    "/api/inference/simulate_event",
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
  const adapted = adaptHariEvent(raw.data);
  return {
    data: adapted,
    stale: raw.stale,
    error: raw.error,
    fetchedAt: raw.fetchedAt,
  };
}

export async function inferForUnit(
  hariUnitId: string,
): Promise<FetchResult<ContractEvent>> {
  const raw = await fetchWithFallback<HariSimulateEventResponse>(
    `last_infer_${hariUnitId}`,
    "/api/inference/infer",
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
  const adapted = adaptHariEvent(raw.data);
  return {
    data: adapted,
    stale: raw.stale,
    error: raw.error,
    fetchedAt: raw.fetchedAt,
  };
}

/**
 * Gets the sensor series produced by the latest inference/simulation run
 * via the authenticated Next.js server proxy.
 */
export function getSensorReadings(sensor = "S_A", interval = 1) {
  const params = new URLSearchParams({ sensor, interval: String(interval) });
  return fetchWithFallback<HariReadingsResponse>(
    `readings_${sensor}_${interval}`,
    `/api/inference/readings?${params.toString()}`,
  );
}

// ---------------------------------------------------------------------------
// Groundwater service
// ---------------------------------------------------------------------------

import {
  getFallbackGroundwaterZones,
  getFallbackGroundwaterAssessment,
} from "@/lib/groundwater/firka-registry";

export async function getGroundwaterZones() {
  const res = await fetchWithFallback<GroundwaterZone[]>(
    "groundwater_zones",
    `${GROUNDWATER_BASE_URL}/zones`,
  );
  if (!res.data || res.data.length === 0) {
    return {
      data: getFallbackGroundwaterZones(),
      stale: true,
      error: res.error,
      fetchedAt: new Date().toISOString(),
    };
  }
  return res;
}

export async function getGroundwaterAssessment(
  zoneId: string,
  extractionMultiplier = 1,
) {
  const params = new URLSearchParams({
    extraction_multiplier: String(extractionMultiplier),
  });
  const res = await fetchWithFallback<GroundwaterAssessment>(
    `groundwater_assessment_${zoneId}_${extractionMultiplier}`,
    `${GROUNDWATER_BASE_URL}/zones/${encodeURIComponent(zoneId)}/assess?${params.toString()}`,
  );
  if (!res.data) {
    return {
      data: getFallbackGroundwaterAssessment(zoneId, extractionMultiplier),
      stale: true,
      error: res.error,
      fetchedAt: new Date().toISOString(),
    };
  }
  return res;
}
