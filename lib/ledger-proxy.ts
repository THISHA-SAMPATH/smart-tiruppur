import { NextResponse } from "next/server";
import type { AuthenticatedServerUser } from "./api-security";
import { logServerError } from "./api-security";
import { mapLedgerEntryToContractEvent } from "./adapter";
import type {
  ContractEvent,
  DppResponse,
  LedgerDppResponse,
  LedgerEntry,
  LedgerUnit,
  RegulatorActionResponse,
  UnitLedgerResponse,
  VerifyResponse,
} from "./types";
import {
  DEFAULT_MAX_UPSTREAM_RESPONSE_BYTES,
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  fetchSafeUpstreamJson,
  isValidUpstreamSafeId,
  resolveSafeUpstreamBaseUrl,
  type SafeUpstreamFetchResult,
} from "./upstream-proxy";
import { FALLBACK_UNITS, getFallbackUnitDpp } from "./ledger/fallback-units";
import { isValidStrictIsoTimestamp } from "./provenance/timestamps";

export const LEDGER_GLOBAL_ROLES = ["ADMIN", "REGULATOR"] as const;
export const LEDGER_UNIT_ROLES = ["ADMIN", "REGULATOR", "INDUSTRY"] as const;
export const LEDGER_WRITE_ROLES = ["ADMIN", "REGULATOR"] as const;

export const PRIVATE_NO_STORE_HEADERS = {
  "Cache-Control": "no-store, private",
} as const;

const MAX_ARRAY_ITEMS = 500;
const PUBLIC_VERIFY_MAX_BYTES = 64 * 1024;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function asNonEmptyString(value: unknown, maxLen = 256): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function sanitizeSafeQrPath(rawQrUrl: unknown, verificationId: string): string | null {
  const safeDefault = `/verify?verification_id=${encodeURIComponent(verificationId)}`;
  if (rawQrUrl === undefined || rawQrUrl === null) return safeDefault;
  if (typeof rawQrUrl !== "string") return null;
  const trimmed = rawQrUrl.trim();
  if (!trimmed || trimmed.length > 256) return null;
  if (/^\/[A-Za-z0-9._~!$&'()*+,;=:@/?%-]*$/.test(trimmed) && !trimmed.startsWith("//")) {
    return trimmed;
  }

  const upstreamBase = resolveUpstreamLedgerBaseUrl();
  if (upstreamBase) {
    try {
      const parsed = new URL(trimmed);
      const expectedOrigin = new URL(upstreamBase).origin;
      if (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        parsed.origin === expectedOrigin
      ) {
        const rel = `${parsed.pathname}${parsed.search}`;
        if (
          rel.length <= 256 &&
          /^\/[A-Za-z0-9._~!$&'()*+,;=:@/?%-]*$/.test(rel) &&
          !rel.startsWith("//")
        ) {
          return rel;
        }
      }
    } catch {
      return null;
    }
  }

  return null;
}

export function resolveUpstreamLedgerBaseUrl(): string | null {
  return resolveSafeUpstreamBaseUrl({
    envKeys: ["LEDGER_INTERNAL_URL"],
    allowedHostsEnvKey: "LEDGER_ALLOWED_HOSTS",
    prodDefaultUrl: null,
    devDefaultUrl: "http://localhost:8000",
  });
}

function getOptionalLedgerBearerToken(): string | null {
  const raw = process.env.LEDGER_INTERNAL_TOKEN;
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

export function authorizeLedgerUnitAccess(
  user: AuthenticatedServerUser,
  rawUnitId: string,
): { ok: true; unitId: string } | { ok: false; response: NextResponse } {
  const trimmed = rawUnitId.trim();
  if (!isValidUpstreamSafeId(trimmed)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Invalid industrial unit identifier." },
        { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
      ),
    };
  }

  if (user.role === "INDUSTRY") {
    if (!user.industryUnitId || trimmed !== user.industryUnitId) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Forbidden: Access is restricted to your assigned industrial unit." },
          { status: 403, headers: PRIVATE_NO_STORE_HEADERS },
        ),
      };
    }
    return { ok: true, unitId: trimmed };
  }

  if (user.role !== "ADMIN" && user.role !== "REGULATOR") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: Insufficient permissions for this resource." },
        { status: 403, headers: PRIVATE_NO_STORE_HEADERS },
      ),
    };
  }

  return { ok: true, unitId: trimmed };
}

export function validateLedgerUnit(
  raw: unknown,
  expectedUnitId?: string,
): LedgerUnit | null {
  if (!isPlainRecord(raw)) return null;
  const unit_id = asNonEmptyString(raw.unit_id, 64);
  if (
    expectedUnitId !== undefined &&
    (!unit_id || unit_id.toLowerCase() !== expectedUnitId.trim().toLowerCase())
  ) {
    return null;
  }
  const name = asNonEmptyString(raw.name, 200);
  const cetp_zld_status = asNonEmptyString(raw.cetp_zld_status, 120);
  const compliance_status = asNonEmptyString(raw.compliance_status, 120);
  const reuse_percentage = asFiniteNumber(raw.reuse_percentage);
  const renewable_energy_percentage = asFiniteNumber(raw.renewable_energy_percentage);

  if (
    !unit_id ||
    !name ||
    !cetp_zld_status ||
    !compliance_status ||
    reuse_percentage === null ||
    renewable_energy_percentage === null ||
    reuse_percentage < 0 ||
    reuse_percentage > 100 ||
    renewable_energy_percentage < 0 ||
    renewable_energy_percentage > 100
  ) {
    return null;
  }

  let certifications: string[] = [];
  if (raw.certifications !== undefined) {
    if (!Array.isArray(raw.certifications) || raw.certifications.length > 50) {
      return null;
    }
    const parsedCerts: string[] = [];
    for (const item of raw.certifications) {
      const cert = asNonEmptyString(item, 120);
      if (!cert) return null;
      parsedCerts.push(cert);
    }
    certifications = parsedCerts;
  }

  return {
    unit_id,
    name,
    cetp_zld_status,
    reuse_percentage,
    renewable_energy_percentage,
    compliance_status,
    certifications,
  };
}

export function validateLedgerUnitArray(raw: unknown): LedgerUnit[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_ARRAY_ITEMS) return null;
  const out: LedgerUnit[] = [];
  for (const item of raw) {
    const valid = validateLedgerUnit(item);
    if (!valid) return null;
    out.push(valid);
  }
  return out;
}

export function validateAndAdaptDpp(
  raw: unknown,
  expectedUnitId?: string,
): DppResponse | null {
  if (!isPlainRecord(raw)) return null;

  const issue_date = asNonEmptyString(raw.issue_date, 64);
  const verification_id = asNonEmptyString(raw.verification_id, 128);
  if (!isValidStrictIsoTimestamp(issue_date) || !verification_id) {
    return null;
  }

  const qr_url = sanitizeSafeQrPath(raw.qr_url, verification_id);
  if (!qr_url) {
    return null;
  }

  // Dashboard-normalized shape
  if (typeof raw.compliance_summary === "string") {
    const unit_id = asNonEmptyString(raw.unit_id, 64);
    const unit_profile = validateLedgerUnit(raw.unit_profile, expectedUnitId ?? unit_id ?? undefined);
    const compliance_summary = asNonEmptyString(raw.compliance_summary, 500);
    const reuse = isPlainRecord(raw.reuse_and_energy)
      ? asFiniteNumber(raw.reuse_and_energy.reuse_percentage)
      : null;
    const renewable = isPlainRecord(raw.reuse_and_energy)
      ? asFiniteNumber(raw.reuse_and_energy.renewable_energy_percentage)
      : null;
    const ev = isPlainRecord(raw.recent_environmental_evidence)
      ? raw.recent_environmental_evidence
      : null;
    const evStatus = ev ? asNonEmptyString(ev.status, 120) : null;

    if (
      !unit_id ||
      (expectedUnitId !== undefined &&
        unit_id.toLowerCase() !== expectedUnitId.trim().toLowerCase()) ||
      !unit_profile ||
      unit_profile.unit_id.toLowerCase() !== unit_id.toLowerCase() ||
      !compliance_summary ||
      reuse === null ||
      renewable === null ||
      !ev ||
      !evStatus
    ) {
      return null;
    }

    const lastEventId =
      ev.last_event_id === null || ev.last_event_id === undefined
        ? null
        : asNonEmptyString(ev.last_event_id, 128);
    if (ev.last_event_id !== null && ev.last_event_id !== undefined && !lastEventId) {
      return null;
    }

    let confidence: number | null = null;
    if (ev.confidence !== null && ev.confidence !== undefined) {
      const parsedConf = asFiniteNumber(ev.confidence);
      if (parsedConf === null || parsedConf < 0 || parsedConf > 1) return null;
      confidence = parsedConf;
    }

    return {
      unit_id,
      unit_profile,
      compliance_summary,
      reuse_and_energy: {
        reuse_percentage: reuse,
        renewable_energy_percentage: renewable,
      },
      recent_environmental_evidence: {
        status: evStatus,
        last_event_id: lastEventId,
        confidence,
      },
      issue_date,
      verification_id,
      qr_url,
    };
  }

  // Raw external ledger DPP shape
  const unit = validateLedgerUnit(raw.unit, expectedUnitId);
  if (!unit || !isPlainRecord(raw.compliance_summary) || !isPlainRecord(raw.environmental_evidence)) {
    return null;
  }
  if (
    typeof raw.unit_id === "string" &&
    raw.unit_id.trim().toLowerCase() !== unit.unit_id.toLowerCase()
  ) {
    return null;
  }

  const summaryObj = raw.compliance_summary as LedgerDppResponse["compliance_summary"];
  const cetpZldStatus = asNonEmptyString(summaryObj.cetp_zld_status, 120);
  const compStatus = asNonEmptyString(summaryObj.compliance_status, 120);
  if (!cetpZldStatus || !compStatus || !Array.isArray(summaryObj.certifications) || summaryObj.certifications.length > 50) {
    return null;
  }
  const certs: string[] = [];
  for (const c of summaryObj.certifications) {
    const clean = asNonEmptyString(c, 120);
    if (!clean) return null;
    certs.push(clean);
  }

  const evObj = raw.environmental_evidence;
  const evStatus = asNonEmptyString(evObj.status, 120);
  if (!evStatus) return null;

  let latestConf: number | null = null;
  if (evObj.latest_confidence !== null && evObj.latest_confidence !== undefined) {
    const parsedConf = asFiniteNumber(evObj.latest_confidence);
    if (parsedConf === null || parsedConf < 0 || parsedConf > 1) return null;
    latestConf = parsedConf;
  }

  const certificationsText = certs.length > 0 ? ` Certifications: ${certs.join(", ")}.` : "";

  return {
    unit_id: unit.unit_id,
    unit_profile: unit,
    compliance_summary: `CETP / ZLD: ${cetpZldStatus}. Compliance: ${compStatus}.${certificationsText}`,
    reuse_and_energy: {
      reuse_percentage: unit.reuse_percentage,
      renewable_energy_percentage: unit.renewable_energy_percentage,
    },
    recent_environmental_evidence: {
      status: evStatus,
      last_event_id: null,
      confidence: latestConf,
    },
    issue_date,
    verification_id,
    qr_url,
  };
}

const SAFE_LEDGER_HASH_PATTERN = /^[A-Za-z0-9:_-]{4,128}$/;

export function validateLedgerEntry(
  raw: unknown,
  expectedUnitId?: string,
): LedgerEntry | null {
  if (!isPlainRecord(raw)) return null;

  const event_id = asNonEmptyString(raw.event_id, 128);
  const timestamp = asNonEmptyString(raw.timestamp, 64);
  const unit_id = asNonEmptyString(raw.unit_id, 64);
  const decision = asNonEmptyString(raw.decision, 64);
  const confidence = asFiniteNumber(raw.confidence);
  const model_version = asNonEmptyString(raw.model_version, 120);
  const previous_hash = typeof raw.previous_hash === "string" ? raw.previous_hash.trim() : "";
  const current_hash = typeof raw.current_hash === "string" ? raw.current_hash.trim() : "";

  if (
    !event_id ||
    !timestamp ||
    !isValidStrictIsoTimestamp(timestamp) ||
    !unit_id ||
    (expectedUnitId !== undefined &&
      unit_id.toLowerCase() !== expectedUnitId.trim().toLowerCase()) ||
    !decision ||
    confidence === null ||
    confidence < 0 ||
    confidence > 1 ||
    !model_version ||
    !SAFE_LEDGER_HASH_PATTERN.test(current_hash) ||
    (previous_hash !== "" &&
      previous_hash !== "0" &&
      !SAFE_LEDGER_HASH_PATTERN.test(previous_hash))
  ) {
    return null;
  }

  let regulator_action: string | null = null;
  if (raw.regulator_action !== null && raw.regulator_action !== undefined) {
    const cleanAction = asNonEmptyString(raw.regulator_action, 240);
    if (!cleanAction) return null;
    regulator_action = cleanAction;
  }

  return {
    event_id,
    timestamp,
    unit_id,
    decision,
    confidence,
    model_version,
    regulator_action,
    previous_hash,
    current_hash,
  };
}

export function validateLedgerEntryArray(
  raw: unknown,
  expectedUnitId?: string,
): LedgerEntry[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_ARRAY_ITEMS) return null;
  const out: LedgerEntry[] = [];
  for (const item of raw) {
    const valid = validateLedgerEntry(item, expectedUnitId);
    if (!valid) return null;
    out.push(valid);
  }
  return out;
}

export function validateUnitLedgerResponse(
  raw: unknown,
  expectedUnitId?: string,
): UnitLedgerResponse | null {
  if (!isPlainRecord(raw)) return null;
  const unit_id = asNonEmptyString(raw.unit_id, 64);
  if (
    !unit_id ||
    (expectedUnitId !== undefined &&
      unit_id.toLowerCase() !== expectedUnitId.trim().toLowerCase()) ||
    typeof raw.chain_valid !== "boolean"
  ) {
    return null;
  }
  const entries = validateLedgerEntryArray(raw.entries, expectedUnitId ?? unit_id);
  if (!entries) return null;

  return {
    unit_id,
    entries,
    chain_valid: raw.chain_valid,
    upstream_chain_valid: raw.chain_valid,
    independently_verified: false,
  };
}

export function validateVerifyResponse(
  raw: unknown,
  requestedId: string,
): VerifyResponse | null {
  if (!isPlainRecord(raw) || typeof raw.valid !== "boolean") {
    return null;
  }

  if (raw.valid === false) {
    return {
      verification_id:
        typeof raw.verification_id === "string" ? raw.verification_id.trim().slice(0, 128) : "",
      unit_id: typeof raw.unit_id === "string" ? raw.unit_id.trim().slice(0, 64) : "",
      valid: false,
      issue_date: typeof raw.issue_date === "string" ? raw.issue_date.slice(0, 64) : "",
      compliance_status:
        typeof raw.compliance_status === "string" && raw.compliance_status.trim().length > 0
          ? raw.compliance_status.trim().slice(0, 120)
          : "Not Valid / Rejected by Ledger",
    };
  }

  const verification_id = asNonEmptyString(raw.verification_id, 128);
  const unit_id = asNonEmptyString(raw.unit_id, 64);
  const issue_date = asNonEmptyString(raw.issue_date, 64);
  const compliance_status = asNonEmptyString(raw.compliance_status, 120);

  if (
    !verification_id ||
    !unit_id ||
    !issue_date ||
    !isValidStrictIsoTimestamp(issue_date) ||
    !compliance_status
  ) {
    return null;
  }

  if (verification_id.toLowerCase() !== requestedId.trim().toLowerCase()) {
    return null;
  }

  return {
    verification_id,
    unit_id,
    valid: true,
    issue_date,
    compliance_status,
  };
}

export function validateContractEventInput(raw: unknown): ContractEvent | null {
  if (!isPlainRecord(raw)) return null;

  const event_id = asNonEmptyString(raw.event_id, 128);
  const timestamp = asNonEmptyString(raw.timestamp, 64);
  const status = raw.status;
  const decision = raw.decision;
  const explanation = asNonEmptyString(raw.explanation, 1000);
  const model_version = asNonEmptyString(raw.model_version, 120);
  const confidence = asFiniteNumber(raw.confidence);
  const evidence_sufficiency = raw.evidence_sufficiency;
  const source = raw.source;

  if (
    !event_id ||
    !isValidUpstreamSafeId(event_id) ||
    !timestamp ||
    !isValidStrictIsoTimestamp(timestamp) ||
    (status !== "flagged" && status !== "normal") ||
    (decision !== "investigate" && decision !== "abstain" && decision !== "normal") ||
    !explanation ||
    !model_version ||
    confidence === null ||
    confidence < 0 ||
    confidence > 1 ||
    (evidence_sufficiency !== "adequate" && evidence_sufficiency !== "insufficient") ||
    (source !== "ledger" && source !== "adapter")
  ) {
    return null;
  }

  let most_likely_source: string | null = null;
  if (raw.most_likely_source !== null && raw.most_likely_source !== undefined) {
    const cleanSource = asNonEmptyString(raw.most_likely_source, 64);
    if (!cleanSource || !isValidUpstreamSafeId(cleanSource)) return null;
    most_likely_source = cleanSource;
  }

  let source_probability: number | null = null;
  if (raw.source_probability !== null && raw.source_probability !== undefined) {
    const prob = asFiniteNumber(raw.source_probability);
    if (prob === null || prob < 0 || prob > 1) return null;
    source_probability = prob;
  }

  if (!Array.isArray(raw.top_candidates) || raw.top_candidates.length > 20) {
    return null;
  }
  const top_candidates: ContractEvent["top_candidates"] = [];
  for (const cand of raw.top_candidates) {
    if (!isPlainRecord(cand)) return null;
    const unitId = asNonEmptyString(cand.unit_id, 64);
    const prob = asFiniteNumber(cand.probability);
    if (!unitId || !isValidUpstreamSafeId(unitId) || prob === null || prob < 0 || prob > 1) {
      return null;
    }
    top_candidates.push({ unit_id: unitId, probability: prob });
  }

  const sev = raw.estimated_release_severity;
  if (sev !== null && sev !== undefined && sev !== "low" && sev !== "medium" && sev !== "high") {
    return null;
  }

  if (!isPlainRecord(raw.sensor_conditions)) return null;
  const missingCount = asFiniteNumber(raw.sensor_conditions.missing_sensor_count);
  const driftDetected = raw.sensor_conditions.drift_detected;
  if (
    missingCount === null ||
    !Number.isInteger(missingCount) ||
    missingCount < 0 ||
    missingCount > 1000 ||
    typeof driftDetected !== "boolean"
  ) {
    return null;
  }

  let regulator_action: string | null = null;
  if (raw.regulator_action !== null && raw.regulator_action !== undefined) {
    const cleanAction = asNonEmptyString(raw.regulator_action, 240);
    if (!cleanAction) return null;
    regulator_action = cleanAction;
  }

  return {
    event_id,
    timestamp,
    status,
    decision,
    most_likely_source,
    source_probability,
    top_candidates,
    estimated_release_severity: sev ?? null,
    confidence,
    evidence_sufficiency,
    sensor_conditions: {
      missing_sensor_count: missingCount,
      drift_detected: driftDetected,
    },
    explanation,
    model_version,
    source,
    regulator_action,
  };
}

export function validatePostEventResult(raw: unknown): { ok: boolean } | null {
  if (!isPlainRecord(raw) || typeof raw.ok !== "boolean") return null;
  return { ok: raw.ok };
}

export function validateRegulatorActionResult(raw: unknown): RegulatorActionResponse | null {
  if (!isPlainRecord(raw) || typeof raw.ok !== "boolean") return null;
  let regulator_action: string | null | undefined;
  if (raw.regulator_action !== undefined) {
    if (raw.regulator_action === null) {
      regulator_action = null;
    } else {
      const clean = asNonEmptyString(raw.regulator_action, 240);
      if (!clean) return null;
      regulator_action = clean;
    }
  }
  return regulator_action !== undefined ? { ok: raw.ok, regulator_action } : { ok: raw.ok };
}

export function validateRegulatorActionBody(raw: Record<string, unknown>): string | null {
  const value = raw.regulator_action;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 240 || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function ledgerMethodNotAllowedResponse(): NextResponse {
  return NextResponse.json(
    { error: "Method not allowed." },
    { status: 405, headers: PRIVATE_NO_STORE_HEADERS },
  );
}

export async function handleLedgerUnitGet<T>(
  request: Request,
  rawUnitId: string,
  rateScope: string,
  fetcher: (unitId: string) => Promise<SafeUpstreamFetchResult<T>>,
): Promise<NextResponse> {
  const { apiGeneralLimiter, applyRateLimit, requireApiAuth } = await import("./api-security");

  const auth = await requireApiAuth(request, LEDGER_UNIT_ROLES);
  if (!auth.ok) return auth.response;

  const access = authorizeLedgerUnitAccess(auth.user, rawUnitId);
  if (!access.ok) return access.response;

  const limit = await applyRateLimit(
    apiGeneralLimiter,
    `${rateScope}:${auth.user.id}`,
  );
  if (limit) return limit;

  const result = await fetcher(access.unitId);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: PRIVATE_NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(result.data, {
    status: 200,
    headers: PRIVATE_NO_STORE_HEADERS,
  });
}

export async function proxyLedgerGetUnits(
  fetchFn: typeof fetch = fetch,
): Promise<SafeUpstreamFetchResult<LedgerUnit[]>> {
  return fetchSafeUpstreamJson({
    serviceLabel: "ledger",
    baseUrl: resolveUpstreamLedgerBaseUrl(),
    pathAndQuery: "/units",
    method: "GET",
    bearerToken: getOptionalLedgerBearerToken(),
    timeoutMs: DEFAULT_UPSTREAM_TIMEOUT_MS,
    maxBytes: DEFAULT_MAX_UPSTREAM_RESPONSE_BYTES,
    validate: validateLedgerUnitArray,
    fetchFn,
  });
}

export async function proxyLedgerGetUnit(
  unitId: string,
  fetchFn: typeof fetch = fetch,
): Promise<SafeUpstreamFetchResult<LedgerUnit>> {
  return fetchSafeUpstreamJson({
    serviceLabel: "ledger",
    baseUrl: resolveUpstreamLedgerBaseUrl(),
    pathAndQuery: `/units/${encodeURIComponent(unitId)}`,
    method: "GET",
    bearerToken: getOptionalLedgerBearerToken(),
    passthroughErrorStatuses: [404],
    validate: (raw) => validateLedgerUnit(raw, unitId),
    fetchFn,
  });
}

export async function proxyLedgerGetUnitDpp(
  unitId: string,
  fetchFn: typeof fetch = fetch,
): Promise<SafeUpstreamFetchResult<DppResponse>> {
  return fetchSafeUpstreamJson({
    serviceLabel: "ledger",
    baseUrl: resolveUpstreamLedgerBaseUrl(),
    pathAndQuery: `/units/${encodeURIComponent(unitId)}/dpp`,
    method: "GET",
    bearerToken: getOptionalLedgerBearerToken(),
    passthroughErrorStatuses: [404],
    validate: (raw) => validateAndAdaptDpp(raw, unitId),
    fetchFn,
  });
}

export async function proxyLedgerGetUnitLedger(
  unitId: string,
  fetchFn: typeof fetch = fetch,
): Promise<SafeUpstreamFetchResult<UnitLedgerResponse>> {
  return fetchSafeUpstreamJson({
    serviceLabel: "ledger",
    baseUrl: resolveUpstreamLedgerBaseUrl(),
    pathAndQuery: `/units/${encodeURIComponent(unitId)}/ledger`,
    method: "GET",
    bearerToken: getOptionalLedgerBearerToken(),
    passthroughErrorStatuses: [404],
    validate: (raw) => validateUnitLedgerResponse(raw, unitId),
    fetchFn,
  });
}

export async function proxyLedgerGetEvents(
  fetchFn: typeof fetch = fetch,
): Promise<SafeUpstreamFetchResult<LedgerEntry[]>> {
  return fetchSafeUpstreamJson({
    serviceLabel: "ledger",
    baseUrl: resolveUpstreamLedgerBaseUrl(),
    pathAndQuery: "/ledger/events",
    method: "GET",
    bearerToken: getOptionalLedgerBearerToken(),
    validate: validateLedgerEntryArray,
    fetchFn,
  });
}

export async function proxyLedgerPostEvent(
  event: ContractEvent,
  actor: AuthenticatedServerUser,
  fetchFn: typeof fetch = fetch,
): Promise<SafeUpstreamFetchResult<{ ok: boolean }>> {
  const result = await fetchSafeUpstreamJson({
    serviceLabel: "ledger",
    baseUrl: resolveUpstreamLedgerBaseUrl(),
    pathAndQuery: "/ledger/events",
    method: "POST",
    body: event,
    bearerToken: getOptionalLedgerBearerToken(),
    validate: validatePostEventResult,
    fetchFn,
  });

  if (result.ok) {
    console.info(
      `[ledger_audit] actor=${actor.id} role=${actor.role} op=POST_EVENT eventId=${event.event_id} status=ok`,
    );
  } else {
    logServerError(`ledger_audit:POST_EVENT:${actor.id}`, new Error(result.error));
  }

  return result;
}

export async function proxyLedgerPostRegulatorAction(
  eventId: string,
  regulatorAction: string,
  actor: AuthenticatedServerUser,
  fetchFn: typeof fetch = fetch,
): Promise<SafeUpstreamFetchResult<RegulatorActionResponse>> {
  const result = await fetchSafeUpstreamJson({
    serviceLabel: "ledger",
    baseUrl: resolveUpstreamLedgerBaseUrl(),
    pathAndQuery: `/ledger/events/${encodeURIComponent(eventId)}/action`,
    method: "POST",
    body: { regulator_action: regulatorAction },
    bearerToken: getOptionalLedgerBearerToken(),
    passthroughErrorStatuses: [404],
    validate: validateRegulatorActionResult,
    fetchFn,
  });

  if (result.ok) {
    console.info(
      `[ledger_audit] actor=${actor.id} role=${actor.role} op=POST_ACTION eventId=${eventId} status=ok`,
    );
  } else {
    logServerError(`ledger_audit:POST_ACTION:${actor.id}`, new Error(result.error));
  }

  return result;
}

export async function proxyPublicVerifyPassport(
  verificationId: string,
  fetchFn: typeof fetch = fetch,
): Promise<SafeUpstreamFetchResult<VerifyResponse>> {
  const cleanId = verificationId.trim();
  return fetchSafeUpstreamJson({
    serviceLabel: "ledger",
    baseUrl: resolveUpstreamLedgerBaseUrl(),
    pathAndQuery: `/verify/${encodeURIComponent(cleanId)}`,
    method: "GET",
    bearerToken: getOptionalLedgerBearerToken(),
    maxBytes: PUBLIC_VERIFY_MAX_BYTES,
    passthroughErrorStatuses: [404, 410],
    validate: (raw) => validateVerifyResponse(raw, cleanId),
    fetchFn,
  });
}

// ---------------------------------------------------------------------------
// Server Component data loaders (no browser URL exposure, safe SSR fallback)
// ---------------------------------------------------------------------------

export interface ServerServiceResult<T> {
  data: T | null;
  stale: boolean;
  error: string | null;
  fetchedAt: string | null;
}

export async function fetchServerLedgerUnits(): Promise<ServerServiceResult<LedgerUnit[]>> {
  const res = await proxyLedgerGetUnits();
  if (res.ok && res.data.length > 0) {
    return {
      data: res.data,
      stale: false,
      error: null,
      fetchedAt: new Date().toISOString(),
    };
  }
  return {
    data: FALLBACK_UNITS,
    stale: true,
    error: res.ok ? "Upstream ledger returned an empty unit list." : res.error,
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchServerGlobalEvents(): Promise<ServerServiceResult<ContractEvent[]>> {
  const res = await proxyLedgerGetEvents();
  if (res.ok) {
    return {
      data: res.data.map(mapLedgerEntryToContractEvent),
      stale: false,
      error: null,
      fetchedAt: new Date().toISOString(),
    };
  }
  return {
    data: null,
    stale: false,
    error: res.error,
    fetchedAt: null,
  };
}

export async function fetchServerUnitBundle(unitId: string): Promise<{
  unit: ServerServiceResult<LedgerUnit>;
  dpp: ServerServiceResult<DppResponse>;
  ledger: ServerServiceResult<UnitLedgerResponse>;
}> {
  const [unitRes, dppRes, ledgerRes] = await Promise.all([
    proxyLedgerGetUnit(unitId),
    proxyLedgerGetUnitDpp(unitId),
    proxyLedgerGetUnitLedger(unitId),
  ]);

  const now = new Date().toISOString();

  const unit: ServerServiceResult<LedgerUnit> = unitRes.ok
    ? { data: unitRes.data, stale: false, error: null, fetchedAt: now }
    : {
        data:
          FALLBACK_UNITS.find((u) => u.unit_id.toLowerCase() === unitId.toLowerCase()) ||
          FALLBACK_UNITS[0],
        stale: true,
        error: unitRes.error,
        fetchedAt: now,
      };

  const dpp: ServerServiceResult<DppResponse> = dppRes.ok
    ? { data: dppRes.data, stale: false, error: null, fetchedAt: now }
    : {
        data: getFallbackUnitDpp(unitId),
        stale: true,
        error: dppRes.error,
        fetchedAt: now,
      };

  const ledger: ServerServiceResult<UnitLedgerResponse> = ledgerRes.ok
    ? { data: ledgerRes.data, stale: false, error: null, fetchedAt: now }
    : {
        data: null,
        stale: false,
        error: ledgerRes.error,
        fetchedAt: null,
      };

  return { unit, dpp, ledger };
}
