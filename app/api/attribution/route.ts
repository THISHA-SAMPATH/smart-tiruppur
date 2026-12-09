import { NextRequest, NextResponse } from "next/server";
import { readFile } from "fs/promises";
import path from "path";
import {
  buildRiverGraph,
  DEFAULT_FLOW_VELOCITY_MPS,
  evaluateUpstreamInspectionPriority,
} from "@/lib/attribution/engine";
import {
  ENVIRONMENTAL_SENSOR_REGISTRY,
  parseTNPCBStationsJson,
} from "@/lib/digital-twin/sensors";
import {
  apiGeneralLimiter,
  applyRateLimit,
  logServerError,
  requireApiAuth,
} from "@/lib/api-security";
import { parseStrictIsoTimestamp } from "@/lib/provenance/timestamps";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, ["ADMIN", "REGULATOR", "GROUNDWATER_OFFICER"]);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `attribution_get:${auth.user.id}`);
  if (limit) return limit;

  try {
    const searchParams = new URL(request.url).searchParams;
    const stationId = searchParams.get("stationId")?.trim() || "";
    if (!stationId || !/^[A-Za-z0-9_-]{1,64}$/.test(stationId)) {
      return NextResponse.json({ error: "Valid stationId is required." }, { status: 400 });
    }

    const allowSyntheticParam = searchParams.get("allowSyntheticInputs");
    if (
      allowSyntheticParam !== null &&
      allowSyntheticParam !== "true" &&
      allowSyntheticParam !== "false"
    ) {
      return NextResponse.json(
        { error: "allowSyntheticInputs must be true or false." },
        { status: 400 },
      );
    }
    const allowSyntheticInputs = allowSyntheticParam === "true";

    const rawObservedAt = searchParams.get("observedAt");
    let observedAt: string | null = null;
    if (rawObservedAt !== null && rawObservedAt.trim() !== "") {
      const parsed = parseStrictIsoTimestamp(rawObservedAt);
      if (!parsed) {
        return NextResponse.json({ error: "observedAt must be a valid ISO timestamp." }, { status: 400 });
      }
      observedAt = parsed.normalizedIso;
    }

    const rawStationsJson = JSON.parse(
      await readFile(path.join(process.cwd(), "public/geo/tnpcb-noyyal-stations.json"), "utf8"),
    );
    const tnpcbStations = parseTNPCBStationsJson(rawStationsJson);
    const tnpcbMatch = tnpcbStations.find((s) => s.station_id === stationId);
    const syntheticMatch = ENVIRONMENTAL_SENSOR_REGISTRY.find(
      (sensor) => sensor.sensor_id === stationId,
    );

    if (!tnpcbMatch && !syntheticMatch) {
      return NextResponse.json({ error: "Monitoring station not found." }, { status: 404 });
    }

    const stationInput = tnpcbMatch
      ? {
          sensor_id: tnpcbMatch.station_id,
          name: tnpcbMatch.station_name,
          lat: tnpcbMatch.latitude,
          lon: tnpcbMatch.longitude,
          measurementsAvailable: tnpcbMatch.measurementsAvailable,
          sourceType: tnpcbMatch.measurementsAvailable ? "MEASURED" : "OPEN_DATA",
          authority: tnpcbMatch.monitoring_agency,
          license: "Public agency station metadata",
        }
      : syntheticMatch
        ? {
            sensor_id: syntheticMatch.sensor_id,
            name: syntheticMatch.name,
            lat: syntheticMatch.lat,
            lon: syntheticMatch.lon,
            measurementsAvailable: false,
            sourceType: "SIMULATED" as const,
            authority: null,
            license: null,
          }
        : null;

    const geojson = JSON.parse(
      await readFile(path.join(process.cwd(), "public/geo/noyyal-river.geojson"), "utf8"),
    );

    const evaluation = evaluateUpstreamInspectionPriority(
      buildRiverGraph(geojson),
      stationId,
      observedAt,
      DEFAULT_FLOW_VELOCITY_MPS,
      { allowSyntheticInputs, station: stationInput },
    );

    return NextResponse.json({
      status: evaluation.status,
      provenance: evaluation.provenance,
      sourceType: evaluation.provenance,
      label:
        evaluation.provenance === "UNAVAILABLE"
          ? "UNAVAILABLE — observed monitoring telemetry required (synthetic ranking withheld)"
          : `${evaluation.provenance} heuristic inspection priority — proximity/load estimate, not causal attribution`,
      inputBasis: evaluation.inputBasis,
      method: evaluation.method,
      observedAt: evaluation.observedAt,
      candidates: evaluation.candidates,
      sourceAttribution: evaluation.sourceAttribution,
      canonicalProvenance: evaluation.canonicalProvenance,
    });
  } catch (error) {
    logServerError("GET /api/attribution", error);
    return NextResponse.json(
      { error: "Unable to compute upstream inspection priorities" },
      { status: 500 },
    );
  }
}
