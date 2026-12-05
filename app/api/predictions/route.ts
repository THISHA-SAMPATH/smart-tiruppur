import { NextRequest, NextResponse } from "next/server";
import { predictionService } from "@/lib/prediction/service";
import { PredictionHorizon, TargetMetricType } from "@/lib/prediction/types";
import {
  apiGeneralLimiter,
  applyRateLimit,
  logServerError,
  requireApiAuth,
} from "@/lib/api-security";

export const dynamic = "force-dynamic";

const VALID_HORIZONS = new Set<PredictionHorizon>(["+1h", "+3h", "+6h", "+24h"]);
const VALID_TARGET_TYPES = new Set<TargetMetricType>([
  "water_quality",
  "pollution",
  "flood",
  "groundwater",
]);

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

    if (rawAll === "true") {
      const results = await predictionService.getAllTargetPredictions(horizon);
      return NextResponse.json(results);
    }

    const prediction = await predictionService.getPrediction(targetId, targetType, {}, horizon);
    return NextResponse.json(prediction);
  } catch (error) {
    logServerError("GET /api/predictions", error);
    return NextResponse.json({ error: "Failed to generate prediction" }, { status: 500 });
  }
}
