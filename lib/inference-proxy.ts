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

export function resolveUpstreamInferenceBaseUrl(): string | null {
  const raw =
    process.env.INFERENCE_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_INFERENCE_BASE_URL ||
    (process.env.NODE_ENV === "production"
      ? "https://noyyalsense.onrender.com"
      : "http://localhost:8001");

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (
      process.env.NODE_ENV === "production" &&
      (parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "0.0.0.0" ||
        parsed.hostname === "::1" ||
        parsed.hostname === "[::1]")
    ) {
      return null;
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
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
  let upstreamInit: RequestInit = { method: request.method, cache: "no-store" };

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
    };
  } else if (endpoint === "readings" || endpoint === "simulate_event" || endpoint === "infer") {
    return NextResponse.json({ error: "Method not allowed." }, { status: 405 });
  } else {
    return NextResponse.json({ error: "Inference endpoint not found." }, { status: 404 });
  }

  const baseUrl = resolveUpstreamInferenceBaseUrl();
  if (!baseUrl) {
    return NextResponse.json(
      { error: "Inference service URL is misconfigured." },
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
      signal: controller.signal,
    });

    if (!upstreamRes.ok) {
      return NextResponse.json(
        { error: "Upstream inference service failed to process the request." },
        { status: 502 },
      );
    }

    const rawText = await upstreamRes.text();
    if (Buffer.byteLength(rawText, "utf8") > MAX_UPSTREAM_RESPONSE_BYTES) {
      return NextResponse.json(
        { error: "Upstream inference response exceeded size limit." },
        { status: 502 },
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawText);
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

