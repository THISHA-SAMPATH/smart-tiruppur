import { NextRequest, NextResponse } from "next/server";
import {
  PredictionInputValidationError,
  predictionService,
} from "@/lib/prediction/service";
import {
  PredictionHorizon,
  PredictionInputs,
  TargetMetricType,
} from "@/lib/prediction/types";
import {
  apiGeneralLimiter,
  applyRateLimit,
  logServerError,
  requireApiAuth,
} from "@/lib/api-security";
import { parseStrictIsoTimestamp } from "@/lib/provenance/timestamps";

export const dynamic = "force-dynamic";

const VALID_HORIZONS = new Set<PredictionHorizon>(["+1h", "+3h", "+6h", "+24h"]);
const VALID_TARGET_TYPES = new Set<TargetMetricType>([
  "water_quality",
  "pollution",
  "flood",
  "groundwater",
]);

function parseOptionalFloat(searchParams: URLSearchParams, name: string): number | undefined {
  const raw = searchParams.get(name);
  if (raw === null || raw.trim() === "") return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new PredictionInputValidationError(`${name} must be a finite number.`);
  }
  return n;
}

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, ["ADMIN", "REGULATOR", "GROUNDWATER_OFFICER"]);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `predictions_get:${auth.user.id}`);
  if (limit) return limit;

  try {
    const { searchParams } = new URL(request.url);
    const rawTargetId = searchParams.get("targetId");
    const rawTargetType = searchParams.get("targetType");
    const rawHorizon = searchParams.get("horizon");
    const rawAll = searchParams.get("all");
    const rawAllowSimulation = searchParams.get("allowSimulation");
    const rawObservedAt = searchParams.get("observedAt");

    const targetId = rawTargetId?.trim() || "tnpcb_noyyal_002";
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(targetId)) {
      return NextResponse.json({ error: "Invalid targetId parameter." }, { status: 400 });
    }

    const targetType = (rawTargetType?.trim() || "water_quality") as TargetMetricType;
    if (!VALID_TARGET_TYPES.has(targetType)) {
      return NextResponse.json({ error: "Invalid targetType parameter." }, { status: 400 });
    }

    const horizon = (rawHorizon?.trim() || "+3h") as PredictionHorizon;
    if (!VALID_HORIZONS.has(horizon)) {
      return NextResponse.json({ error: "Invalid horizon parameter." }, { status: 400 });
    }

    if (rawAll !== null && rawAll !== "true" && rawAll !== "false") {
      return NextResponse.json({ error: "Invalid all parameter." }, { status: 400 });
    }
    if (
      rawAllowSimulation !== null &&
      rawAllowSimulation !== "true" &&
      rawAllowSimulation !== "false"
    ) {
      return NextResponse.json(
        { error: "allowSimulation must be true or false." },
        { status: 400 },
      );
    }

    let observedAt: string | null = null;
    if (rawObservedAt !== null && rawObservedAt.trim() !== "") {
      const parsed = parseStrictIsoTimestamp(rawObservedAt);
      if (!parsed) {
        return NextResponse.json(
          { error: "observedAt must be a valid ISO timestamp." },
          { status: 400 },
        );
      }
      observedAt = parsed.normalizedIso;
    }

    const allowSimulation = rawAllowSimulation === "true";

    if (rawAll === "true") {
      const results = await predictionService.getAllTargetPredictions(horizon, {
        allowSimulation,
        observedAt,
      });
      return NextResponse.json(results);
    }

    const suppliedInputs: Partial<PredictionInputs> = {
      ph: parseOptionalFloat(searchParams, "ph"),
      ec: parseOptionalFloat(searchParams, "ec"),
      turbidity: parseOptionalFloat(searchParams, "turbidity"),
      flow: parseOptionalFloat(searchParams, "flow"),
      rainfallMmDay: parseOptionalFloat(searchParams, "rainfallMmDay"),
      riverFlowM3s: parseOptionalFloat(searchParams, "riverFlowM3s"),
      industrialActivityLoadPct: parseOptionalFloat(searchParams, "industrialActivityLoadPct"),
      groundwaterStagePct: parseOptionalFloat(searchParams, "groundwaterStagePct"),
    };

    const prediction = await predictionService.getPrediction(
      targetId,
      targetType,
      suppliedInputs,
      horizon,
      { allowSimulation, observedAt },
    );
    return NextResponse.json(prediction);
  } catch (error) {
    if (error instanceof PredictionInputValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    logServerError("GET /api/predictions", error);
    return NextResponse.json({ error: "Failed to generate prediction" }, { status: 500 });
  }
}
