import { lookup as dnsLookup } from "node:dns/promises";
import { logServerError } from "./api-security";

export const DEFAULT_UPSTREAM_TIMEOUT_MS = 8_000;
export const DEFAULT_MAX_UPSTREAM_RESPONSE_BYTES = 1024 * 1024; // 1 MB

const REBINDING_TEST_DOMAINS = [
  "localtest.me",
  "lvh.me",
  "nip.io",
  "sslip.io",
  "xip.io",
  "vcap.me",
  "localhost.localdomain",
] as const;

export type DnsLookupAllFn = (
  hostname: string,
  options: { all: true },
) => Promise<Array<{ address: string; family: number }>>;

export function isValidUpstreamSafeId(raw: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(raw);
}

export function parseIpv4Octets(host: string): [number, number, number, number] | null {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return null;
  }
  const parts = host.split(".").map((segment) => Number(segment));
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return [parts[0], parts[1], parts[2], parts[3]];
}

export function isDisallowedIpv4Octets(
  octets: [number, number, number, number],
  isProduction: boolean,
): boolean {
  const [a, b] = octets;

  // Always block link-local / cloud metadata (169.254.0.0/16) and multicast/reserved (224.0.0.0/4+)
  if (a === 169 && b === 254) return true;
  if (a >= 224) return true;

  if (isProduction) {
    // Unspecified (0.0.0.0/8) & loopback (127.0.0.0/8)
    if (a === 0 || a === 127) return true;
    // RFC1918 private networks
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    // Carrier-grade NAT (100.64.0.0/10)
    if (a === 100 && b >= 64 && b <= 127) return true;
    // Benchmarking (198.18.0.0/15) & IETF protocol assignments
    if (a === 198 && (b === 18 || b === 19)) return true;
  }

  return false;
}

export function extractMappedIpv4FromIpv6(
  cleanHost: string,
): [number, number, number, number] | null {
  const normalized = cleanHost.toLowerCase();

  // Dotted IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d),
  // expanded zero prefixes, and NAT64 (64:ff9b::a.b.c.d)
  const dottedMatch =
    /^(?:::ffff:|::|(?:0+:){5}ffff:|(?:0+:){6}|64:ff9b::)(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(
      normalized,
    );
  if (dottedMatch) {
    return parseIpv4Octets(dottedMatch[1]);
  }

  // Canonicalized WHATWG URL hex forms:
  // ::ffff:XXXX:YYYY, 0:0:0:0:0:ffff:XXXX:YYYY (IPv4-mapped)
  // ::XXXX:YYYY, 0:0:0:0:0:0:XXXX:YYYY (IPv4-compatible, e.g. [::127.0.0.1] -> ::7f00:1)
  // 64:ff9b::XXXX:YYYY (NAT64)
  const hexMatch =
    /^(?:::ffff:|::|(?:0+:){5}ffff:|(?:0+:){6}|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(
      normalized,
    );
  if (!hexMatch) {
    return null;
  }
  const hi = Number.parseInt(hexMatch[1], 16);
  const lo = Number.parseInt(hexMatch[2], 16);
  return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
}

export function isDisallowedHostname(hostname: string, isProduction: boolean): boolean {
  const cleanHost = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!cleanHost) return true;

  // Always block cloud metadata hostnames and .internal domains
  if (cleanHost === "metadata.google.internal" || cleanHost.endsWith(".internal")) {
    return true;
  }

  const ipv4 = parseIpv4Octets(cleanHost);
  if (ipv4) {
    return isDisallowedIpv4Octets(ipv4, isProduction);
  }

  if (cleanHost.includes(":")) {
    const mappedIpv4 = extractMappedIpv4FromIpv6(cleanHost);
    if (mappedIpv4) {
      return isProduction || isDisallowedIpv4Octets(mappedIpv4, true);
    }

    const firstHextet = Number.parseInt(cleanHost.split(":")[0] || "0", 16);
    if (
      cleanHost.startsWith("fe8") ||
      cleanHost.startsWith("fe9") ||
      cleanHost.startsWith("fea") ||
      cleanHost.startsWith("feb") ||
      cleanHost.startsWith("fc") ||
      cleanHost.startsWith("fd") ||
      cleanHost.startsWith("ff")
    ) {
      return true;
    }
    if (Number.isFinite(firstHextet) && (firstHextet & 0xffc0) === 0xfe80) {
      return true;
    }

    // NAT64 (64:ff9b::/96), Teredo (2001:0::/32), 6to4 (2002::/16)
    if (
      cleanHost.startsWith("64:ff9b:") ||
      cleanHost.startsWith("2001:0:") ||
      cleanHost.startsWith("2001::") ||
      cleanHost.startsWith("2002:")
    ) {
      return true;
    }

    if (isProduction) {
      if (
        cleanHost === "::1" ||
        cleanHost === "::" ||
        cleanHost === "0:0:0:0:0:0:0:1" ||
        /^::[0-9a-f]{1,4}$/i.test(cleanHost) ||
        cleanHost.startsWith("::") ||
        cleanHost.includes(":ffff:")
      ) {
        return true;
      }
    }
    return false;
  }

  if (isProduction) {
    if (
      cleanHost === "localhost" ||
      cleanHost.endsWith(".localhost") ||
      cleanHost.endsWith(".local")
    ) {
      return true;
    }
    for (const domain of REBINDING_TEST_DOMAINS) {
      if (cleanHost === domain || cleanHost.endsWith(`.${domain}`)) {
        return true;
      }
    }
  }

  return false;
}

export interface ResolveUpstreamBaseUrlOptions {
  envKeys: readonly string[];
  prodDefaultUrl: string | null;
  devDefaultUrl: string | null;
  allowedHostsEnvKey?: string;
}

function parseExplicitHostAllowlist(envKey?: string): Set<string> | null {
  if (!envKey) return null;
  const raw = process.env[envKey];
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return new Set<string>();
  return new Set(
    trimmed
      .split(",")
      .map((entry) => entry.trim().toLowerCase().replace(/^\[|\]$/g, ""))
      .filter(Boolean),
  );
}

/**
 * Validates and normalizes an upstream service origin on the server side.
 * In production, requires strict HTTPS, blocks credentials, queries, fragments,
 * extra paths, loopback, RFC1918, link-local, metadata, unsafe IPv6 targets,
 * wildcard loopback DNS domains, and enforces explicit hostname allowlists when configured.
 */
export function resolveSafeUpstreamBaseUrl(
  options: ResolveUpstreamBaseUrlOptions,
): string | null {
  const isProduction = process.env.NODE_ENV === "production";

  let raw: string | undefined;
  let sawConfiguredKey = false;
  for (const key of options.envKeys) {
    const candidate = process.env[key];
    if (candidate !== undefined) {
      sawConfiguredKey = true;
      if (candidate.trim().length > 0) {
        raw = candidate.trim();
        break;
      }
    }
  }

  if (!raw) {
    if (sawConfiguredKey && isProduction) {
      return null;
    }
    raw = (isProduction ? options.prodDefaultUrl : options.devDefaultUrl) ?? undefined;
  }

  if (!raw) {
    return null;
  }

  try {
    const parsed = new URL(raw);
    if (isProduction) {
      if (parsed.protocol !== "https:") {
        return null;
      }
    } else if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }

    if (parsed.username || parsed.password) {
      return null;
    }
    if (parsed.search || parsed.hash) {
      return null;
    }
    if (parsed.pathname !== "/" && parsed.pathname !== "") {
      return null;
    }
    if (isDisallowedHostname(parsed.hostname, isProduction)) {
      return null;
    }

    if (isProduction && options.allowedHostsEnvKey) {
      const allowlist = parseExplicitHostAllowlist(options.allowedHostsEnvKey);
      if (allowlist !== null) {
        const cleanHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
        if (!allowlist.has(cleanHost)) {
          return null;
        }
      }
    }

    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Pre-flight DNS validation for production upstream connections.
 * Blocks hostnames whose DNS records resolve to loopback, private, link-local,
 * metadata, or unsafe IPv6 ranges. Note: global fetch() (Undici) resolves DNS
 * independently without socket-level IP pinning across TTL=0 rebinding, so
 * strict explicit *_ALLOWED_HOSTS allowlisting should also be set in production.
 */
export async function verifyResolvedUpstreamHost(
  baseUrl: string,
  lookupFn: DnsLookupAllFn = dnsLookup,
): Promise<boolean> {
  const isProduction = process.env.NODE_ENV === "production";
  if (!isProduction) return true;

  let hostname: string;
  try {
    hostname = new URL(baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return false;
  }

  if (isDisallowedHostname(hostname, true)) {
    return false;
  }

  // Literal IP already validated by isDisallowedHostname
  if (parseIpv4Octets(hostname) || hostname.includes(":")) {
    return true;
  }

  try {
    const addresses = await lookupFn(hostname, { all: true });
    if (!Array.isArray(addresses) || addresses.length === 0) {
      return false;
    }
    for (const entry of addresses) {
      if (!entry?.address || isDisallowedHostname(entry.address, true)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function isJsonContentType(
  rawHeader: string | null,
  options: { allowMissing?: boolean } = {},
): boolean {
  if (!rawHeader || rawHeader.trim().length === 0) {
    return Boolean(options.allowMissing);
  }
  const mimeType = rawHeader.split(";")[0]?.trim().toLowerCase() || "";
  return (
    mimeType === "application/json" ||
    mimeType === "text/json" ||
    mimeType.endsWith("+json")
  );
}

export async function readBoundedResponseText(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false }> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      await response.body?.cancel().catch(() => {});
      return { ok: false };
    }
  }

  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;

        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false };
        }
        chunks.push(value);
      }
      return {
        ok: true,
        text: Buffer.concat(chunks, totalBytes).toString("utf8"),
      };
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    }
  }

  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) {
    return { ok: false };
  }
  return {
    ok: true,
    text: Buffer.from(buffer).toString("utf8"),
  };
}

export type SafeUpstreamFetchResult<T> =
  | {
      ok: true;
      status: number;
      data: T;
    }
  | {
      ok: false;
      status: number;
      upstreamStatus?: number;
      error: string;
    };

export interface FetchSafeUpstreamJsonOptions<T> {
  serviceLabel: string;
  baseUrl: string | null;
  pathAndQuery: string;
  method?: "GET" | "POST";
  body?: unknown;
  bearerToken?: string | null;
  timeoutMs?: number;
  maxBytes?: number;
  allowMissingContentType?: boolean;
  passthroughErrorStatuses?: readonly number[];
  validate: (raw: unknown) => T | null;
  fetchFn?: typeof fetch;
  lookupFn?: DnsLookupAllFn;
}

/**
 * Executes a fail-closed server-to-server JSON request with SSRF-validated baseUrl,
 * pre-flight DNS IP verification, redirect blocking, streaming byte limit,
 * JSON Content-Type validation, AbortController timeout, runtime payload schema
 * validation, and redacted error responses.
 */
export async function fetchSafeUpstreamJson<T>(
  options: FetchSafeUpstreamJsonOptions<T>,
): Promise<SafeUpstreamFetchResult<T>> {
  const {
    serviceLabel,
    baseUrl,
    pathAndQuery,
    method = "GET",
    body,
    bearerToken,
    timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_UPSTREAM_RESPONSE_BYTES,
    allowMissingContentType = false,
    passthroughErrorStatuses = [],
    validate,
    fetchFn = fetch,
    lookupFn,
  } = options;

  if (!baseUrl || !pathAndQuery.startsWith("/")) {
    return {
      ok: false,
      status: 503,
      error: `Upstream ${serviceLabel} service is unavailable or misconfigured.`,
    };
  }

  if (process.env.NODE_ENV === "production" && (fetchFn === fetch || lookupFn)) {
    const dnsAllowed = await verifyResolvedUpstreamHost(baseUrl, lookupFn);
    if (!dnsAllowed) {
      logServerError(
        `upstream_ssrf_dns:${serviceLabel}`,
        new Error("Upstream hostname failed DNS IP validation."),
      );
      return {
        ok: false,
        status: 503,
        error: `Upstream ${serviceLabel} service is unavailable or misconfigured.`,
      };
    }
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (method === "POST") {
    headers["Content-Type"] = "application/json";
  }
  if (bearerToken && bearerToken.trim().length > 0) {
    headers.Authorization = `Bearer ${bearerToken.trim()}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort(new Error(`Upstream ${serviceLabel} request timed out.`));
  }, timeoutMs);

  try {
    const res = await fetchFn(`${baseUrl}${pathAndQuery}`, {
      method,
      headers,
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });

    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      return {
        ok: false,
        status: 502,
        error: `Upstream ${serviceLabel} service returned an invalid redirect.`,
      };
    }

    if (passthroughErrorStatuses.includes(res.status)) {
      await res.body?.cancel().catch(() => {});
      return {
        ok: false,
        status: res.status,
        upstreamStatus: res.status,
        error: `Requested ${serviceLabel} record was not found.`,
      };
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      logServerError(`upstream:${serviceLabel}`, new Error(`HTTP ${res.status}`));
      return {
        ok: false,
        status: 502,
        upstreamStatus: res.status,
        error: `Upstream ${serviceLabel} service failed to process the request.`,
      };
    }

    if (
      !isJsonContentType(res.headers.get("content-type"), {
        allowMissing: allowMissingContentType,
      })
    ) {
      await res.body?.cancel().catch(() => {});
      return {
        ok: false,
        status: 502,
        error: `Upstream ${serviceLabel} service returned an invalid content type.`,
      };
    }

    const bodyResult = await readBoundedResponseText(res, maxBytes);
    if (!bodyResult.ok) {
      return {
        ok: false,
        status: 502,
        error: `Upstream ${serviceLabel} response exceeded size limit.`,
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyResult.text);
    } catch {
      return {
        ok: false,
        status: 502,
        error: `Upstream ${serviceLabel} service returned invalid JSON.`,
      };
    }

    const validated = validate(parsed);
    if (validated === null) {
      return {
        ok: false,
        status: 502,
        error: `Upstream ${serviceLabel} service returned an unexpected response format.`,
      };
    }

    return {
      ok: true,
      status: 200,
      data: validated,
    };
  } catch (error) {
    const isAbort =
      error instanceof Error &&
      (error.name === "AbortError" || error.message.toLowerCase().includes("timed out"));
    logServerError(`upstream:${serviceLabel}`, error);
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      error: isAbort
        ? `Upstream ${serviceLabel} service timed out.`
        : `Upstream ${serviceLabel} service is unavailable.`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
