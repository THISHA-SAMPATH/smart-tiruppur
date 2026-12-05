import { NextRequest, NextResponse } from "next/server";
import {
  apiGeneralLimiter,
  applyRateLimit,
  parseJsonBody,
  requireApiAuth,
  verifySameOrigin,
} from "./api-security";

const ALLOWED_INFERENCE_ROLES = ["ADMIN", "REGULATOR", "GROUNDWATER_OFFICER"] as const;
const UPSTREAM_TIMEOUT_MS = 10_000;
const MAX_UPSTREAM_RESPONSE_BYTES = 1024 * 1024; // 1 MB

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return null;
  }
  const parts = host.split(".").map((segment) => Number(segment));
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return [parts[0], parts[1], parts[2], parts[3]];
}

function isDisallowedIpv4Octets(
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
    // Benchmarking (198.18.0.0/15) & IETF protocol assignments (192.0.0.0/24, 192.0.2.0/24)
    if (a === 198 && (b === 18 || b === 19)) return true;
  }

  return false;
}

function extractMappedIpv4FromIpv6(cleanHost: string): [number, number, number, number] | null {
  // Handle ::ffff:a.b.c.d (if un-normalized)
  const dottedMatch = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(cleanHost);
  if (dottedMatch) {
    return parseIpv4Octets(dottedMatch[1]);
  }

  // Handle WHATWG URL canonicalized IPv4-mapped IPv6 form like ::ffff:7f00:1 or 0:0:0:0:0:ffff:7f00:1
  const normalized = cleanHost.toLowerCase();
  const hexMatch = /^(?:::ffff:|(?:0+:){5}ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(
    normalized,
  );
  if (!hexMatch) {
    return null;
  }
  const hi = Number.parseInt(hexMatch[1], 16);
  const lo = Number.parseInt(hexMatch[2], 16);
  return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
}

function isDisallowedHostname(hostname: string, isProduction: boolean): boolean {
  const cleanHost = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!cleanHost) return true;

  // Always block cloud metadata hostnames and link-local / ULA / multicast IPv6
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
      // Reject all IPv4-mapped IPv6 addresses in production, and dangerous ranges everywhere
      return isProduction || isDisallowedIpv4Octets(mappedIpv4, true);
    }

    const firstHextet = Number.parseInt(cleanHost.split(":")[0] || "0", 16);
    // Link-local fe80::/10, Unique local fc00::/7, Multicast ff00::/8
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

    if (isProduction) {
      if (cleanHost === "::1" || cleanHost === "::" || cleanHost === "0:0:0:0:0:0:0:1") {
        return true;
      }
      // Reject any ::ffff: prefix in production even in alternate hex spellings
      if (cleanHost.includes(":ffff:")) {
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
  }

  return false;
}

export function resolveUpstreamInferenceBaseUrl(): string | null {
  const isProduction = process.env.NODE_ENV === "production";
  const raw =
    process.env.INFERENCE_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_INFERENCE_BASE_URL ||
    (isProduction ? "https://noyyalsense.onrender.com" : "http://localhost:8001");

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

    return parsed.origin;
  } catch {
    return null;
  }
}

function isJsonContentType(rawHeader: string | null): boolean {
  if (!rawHeader || rawHeader.trim().length === 0) {
    return true;
  }
  const mimeType = rawHeader.split(";")[0]?.trim().toLowerCase() || "";
  return (
    mimeType === "application/json" ||
    mimeType === "text/json" ||
    mimeType.endsWith("+json")
  );
}

async function readBoundedResponseText(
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

export async function handleInferenceProxy(
  request: NextRequest,
  pathSegments: string[] | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<NextResponse> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    const originError = verifySameOrigin(request);
    if (originError) return originError;
  }

  const auth = await requireApiAuth(request, ALLOWED_INFERENCE_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `inference_proxy:${auth.user.id}`);
  if (limit) return limit;

  const segments = Array.isArray(pathSegments) ? pathSegments : [];
  if (
    segments.length !== 1 ||
    !segments[0] ||
    segments[0].includes("..") ||
    segments[0].includes("/") ||
    segments[0].includes("\\")
  ) {
    return NextResponse.json({ error: "Inference endpoint not found." }, { status: 404 });
  }

  const endpoint = segments[0];
  let upstreamPathAndQuery: string | null = null;
  let upstreamInit: RequestInit = {
    method: request.method,
    cache: "no-store",
    redirect: "error",
  };

  if (request.method === "GET" && endpoint === "readings") {
    const { searchParams } = new URL(request.url);
    const sensor = (searchParams.get("sensor") || "S_A").trim();
    const intervalRaw = (searchParams.get("interval") || "1").trim();

    if (!/^[A-Za-z0-9_-]{1,32}$/.test(sensor)) {
      return NextResponse.json({ error: "Invalid sensor parameter." }, { status: 400 });
    }
    const interval = Number(intervalRaw);
    if (!Number.isInteger(interval) || interval < 1 || interval > 1440) {
      return NextResponse.json(
        { error: "interval must be an integer between 1 and 1440." },
        { status: 400 },
      );
    }

    const params = new URLSearchParams({ sensor, interval: String(interval) });
    upstreamPathAndQuery = `/readings?${params.toString()}`;
    upstreamInit = {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
    };
  } else if (request.method === "POST" && endpoint === "simulate_event") {
    const parsedBody = await parseJsonBody(request, 8 * 1024);
    if (!parsedBody.ok) return parsedBody.response;

    upstreamPathAndQuery = "/simulate_event";
    upstreamInit = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({}),
      cache: "no-store",
      redirect: "error",
    };
  } else if (request.method === "POST" && endpoint === "infer") {
    const parsedBody = await parseJsonBody(request, 8 * 1024);
    if (!parsedBody.ok) return parsedBody.response;

    const sourceUnit = parsedBody.data.source_unit;
    if (typeof sourceUnit !== "string" || !/^[A-Za-z0-9_-]{1,32}$/.test(sourceUnit.trim())) {
      return NextResponse.json(
        { error: "source_unit must be an alphanumeric unit identifier." },
        { status: 400 },
      );
    }

    upstreamPathAndQuery = "/infer";
    upstreamInit = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ source_unit: sourceUnit.trim() }),
      cache: "no-store",
      redirect: "error",
    };
  } else if (endpoint === "readings" || endpoint === "simulate_event" || endpoint === "infer") {
    return NextResponse.json({ error: "Method not allowed." }, { status: 405 });
  } else {
    return NextResponse.json({ error: "Inference endpoint not found." }, { status: 404 });
  }

  const baseUrl = resolveUpstreamInferenceBaseUrl();
  if (!baseUrl) {
    return NextResponse.json(
      { error: "Inference service is misconfigured." },
      { status: 500 },
    );
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort(new Error("Upstream inference request timed out."));
  }, UPSTREAM_TIMEOUT_MS);

  try {
    const upstreamRes = await fetchFn(`${baseUrl}${upstreamPathAndQuery}`, {
      ...upstreamInit,
      redirect: "error",
      signal: controller.signal,
    });

    if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
      await upstreamRes.body?.cancel().catch(() => {});
      return NextResponse.json(
        { error: "Upstream inference service returned an invalid redirect." },
        { status: 502 },
      );
    }

    if (!upstreamRes.ok) {
      await upstreamRes.body?.cancel().catch(() => {});
      return NextResponse.json(
        { error: "Upstream inference service failed to process the request." },
        { status: 502 },
      );
    }

    if (!isJsonContentType(upstreamRes.headers.get("content-type"))) {
      await upstreamRes.body?.cancel().catch(() => {});
      return NextResponse.json(
        { error: "Upstream inference service returned an invalid content type." },
        { status: 502 },
      );
    }

    const bodyResult = await readBoundedResponseText(upstreamRes, MAX_UPSTREAM_RESPONSE_BYTES);
    if (!bodyResult.ok) {
      return NextResponse.json(
        { error: "Upstream inference response exceeded size limit." },
        { status: 502 },
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(bodyResult.text);
    } catch {
      return NextResponse.json(
        { error: "Upstream inference service returned invalid JSON." },
        { status: 502 },
      );
    }

    return NextResponse.json(payload, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const isAbort =
      error instanceof Error &&
      (error.name === "AbortError" || error.message.toLowerCase().includes("timed out"));
    return NextResponse.json(
      {
        error: isAbort
          ? "Upstream inference service timed out."
          : "Upstream inference service is unavailable.",
      },
      { status: isAbort ? 504 : 502 },
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
