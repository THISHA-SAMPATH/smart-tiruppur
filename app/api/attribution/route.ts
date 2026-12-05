import { NextRequest, NextResponse } from "next/server";
import { readFile } from "fs/promises";
import path from "path";
import { buildRiverGraph, rankUpstreamSources } from "@/lib/attribution/engine";
import { ENVIRONMENTAL_SENSOR_REGISTRY } from "@/lib/digital-twin/sensors";
import {
  apiGeneralLimiter,
  applyRateLimit,
  logServerError,
  requireApiAuth,
} from "@/lib/api-security";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, ["ADMIN", "REGULATOR", "GROUNDWATER_OFFICER"]);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `attribution_get:${auth.user.id}`);
  if (limit) return limit;

  try {
    const stationId = new URL(request.url).searchParams.get("stationId")?.trim() || "";
    if (!stationId || !/^[A-Za-z0-9_-]{1,64}$/.test(stationId)) {
      return NextResponse.json({ error: "Valid stationId is required." }, { status: 400 });
    }

    const knownStation = ENVIRONMENTAL_SENSOR_REGISTRY.some(
      (sensor) => sensor.sensor_id === stationId,
    );
    if (!knownStation) {
      return NextResponse.json({ error: "Monitoring station not found." }, { status: 404 });
    }

    const geojson = JSON.parse(
      await readFile(path.join(process.cwd(), "public/geo/noyyal-river.geojson"), "utf8"),
    );

    return NextResponse.json({
      label: "SIMULATED inspection priority — not proof of violation",
      sourceType: "SIMULATED",
      candidates: rankUpstreamSources(buildRiverGraph(geojson), stationId),
    });
  } catch (error) {
    logServerError("GET /api/attribution", error);
    return NextResponse.json(
      { error: "Unable to compute modelled inspection priorities" },
      { status: 500 },
    );
  }
}
