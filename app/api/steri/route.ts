import { NextRequest, NextResponse } from "next/server";
import { calculateSteri, evaluateSteriModels, DEFAULT_STERI_WEIGHTS } from "@/lib/steri/calculator";
import { getServerBuildingPipelineSummary } from "@/lib/digital-twin/building-pipeline";
import { SteriCalculationOptions, SteriScenarioInput, SteriWeights } from "@/lib/steri/types";
import { DatabaseUnavailableError, db } from "@/lib/db";
import {
  apiGeneralLimiter,
  applyRateLimit,
  databaseUnavailableResponse,
  logServerError,
  parseJsonBody,
  requireApiAuth,
  verifySameOrigin,
} from "@/lib/api-security";

export const dynamic = "force-dynamic";

const ALLOWED_STERI_ROLES = ["ADMIN", "REGULATOR", "GROUNDWATER_OFFICER"] as const;

const VALID_FLOOD_PRESETS = new Set([
  "BASELINE",
  "MODERATE_RAIN",
  "HEAVY_RAIN",
  "EXTREME_RAIN",
]);

async function loadGeocodedReports() {
  return db.citizenReport.findGeocodedCoordinates();
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function parseOptionalQueryNumber(
  value: string | null,
  min: number,
  max: number,
  name: string,
): { ok: true; value: number | undefined } | { ok: false; error: string } {
  if (value === null || value.trim() === "") {
    return { ok: true, value: undefined };
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    return { ok: false, error: `${name} must be a finite number between ${min} and ${max}.` };
  }
  return { ok: true, value: parsed };
}

function validateWeightSum(weights: Partial<SteriWeights>): { ok: true } | { ok: false; error: string } {
  const merged = { ...DEFAULT_STERI_WEIGHTS, ...weights };
  const total = Object.values(merged).reduce((sum, val) => sum + val, 0);
  if (!Number.isFinite(total) || total <= 0) {
    return {
      ok: false,
      error: "Custom STERI weights must sum to greater than 0.",
    };
  }
  return { ok: true };
}

function parseBodyWeights(
  input: unknown,
): { ok: true; value: Partial<SteriWeights> } | { ok: false; error: string } {
  if (input === undefined) return { ok: true, value: {} };
  if (!isPlainRecord(input)) {
    return { ok: false, error: "weights must be a plain object." };
  }
  const allowedKeys = new Set<string>(Object.keys(DEFAULT_STERI_WEIGHTS));
  for (const suppliedKey of Object.keys(input)) {
    if (!allowedKeys.has(suppliedKey)) {
      return { ok: false, error: `Unknown weight key: ${suppliedKey}.` };
    }
  }
  const weights: Partial<SteriWeights> = {};
  for (const key of Object.keys(DEFAULT_STERI_WEIGHTS) as Array<keyof SteriWeights>) {
    const rawVal = input[key];
    if (rawVal === undefined) continue;
    if (typeof rawVal !== "number" || !Number.isFinite(rawVal) || rawVal < 0 || rawVal > 1) {
      return { ok: false, error: `Weight ${key} must be a number between 0 and 1.` };
    }
    weights[key] = rawVal;
  }
  const sumCheck = validateWeightSum(weights);
  if (!sumCheck.ok) {
    return sumCheck;
  }
  return { ok: true, value: weights };
}

function parseBodyScenario(
  input: unknown,
): { ok: true; value: SteriScenarioInput } | { ok: false; error: string } {
  if (input === undefined) return { ok: true, value: {} };
  if (!isPlainRecord(input)) {
    return { ok: false, error: "scenario must be a plain object." };
  }

  const floodPreset = input.floodPreset;
  if (
    floodPreset !== undefined &&
    (typeof floodPreset !== "string" || !VALID_FLOOD_PRESETS.has(floodPreset))
  ) {
    return { ok: false, error: "Invalid scenario.floodPreset value." };
  }

  const numericKeys = [
    "rainfallPctChange",
    "industrialLoadPctChange",
    "pollutionLoadPctChange",
    "groundwaterExtractionPctChange",
  ] as const;

  const scenario: SteriScenarioInput = {
    floodPreset: floodPreset as SteriScenarioInput["floodPreset"],
  };

  for (const key of numericKeys) {
    const rawVal = input[key];
    if (rawVal === undefined) continue;
    if (typeof rawVal !== "number" || !Number.isFinite(rawVal) || rawVal < -100 || rawVal > 200) {
      return { ok: false, error: `scenario.${key} must be a number between -100 and 200.` };
    }
    scenario[key] = rawVal;
  }

  return { ok: true, value: scenario };
}

function parseQueryScenario(
  values: URLSearchParams,
): { ok: true; value: SteriScenarioInput } | { ok: false; error: string } {
  const floodPreset = values.get("floodPreset");
  if (floodPreset !== null && floodPreset !== "" && !VALID_FLOOD_PRESETS.has(floodPreset)) {
    return { ok: false, error: "Invalid floodPreset query parameter." };
  }

  const scenario: SteriScenarioInput = {
    floodPreset: floodPreset ? (floodPreset as SteriScenarioInput["floodPreset"]) : undefined,
  };

  const keys = [
    "rainfallPctChange",
    "industrialLoadPctChange",
    "pollutionLoadPctChange",
    "groundwaterExtractionPctChange",
  ] as const;

  for (const key of keys) {
    const res = parseOptionalQueryNumber(values.get(key), -100, 200, key);
    if (!res.ok) return res;
    scenario[key] = res.value;
  }

  return { ok: true, value: scenario };
}

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, ALLOWED_STERI_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `steri_get:${auth.user.id}`);
  if (limit) return limit;

  try {
    const { searchParams } = new URL(request.url);
    const compare = searchParams.get("compare") === "true";

    const customWeights: Partial<SteriWeights> = {};
    const keys: Array<keyof SteriWeights> = [
      "pollution",
      "waterQuality",
      "flood",
      "groundwater",
      "industrialPressure",
      "complaintIntensity",
    ];

    for (const key of keys) {
      const parsed = parseOptionalQueryNumber(searchParams.get(key), 0, 1, key);
      if (!parsed.ok) {
        return NextResponse.json({ error: parsed.error }, { status: 400 });
      }
      if (parsed.value !== undefined) {
        customWeights[key] = parsed.value;
      }
    }

    const sumCheck = validateWeightSum(customWeights);
    if (!sumCheck.ok) {
      return NextResponse.json({ error: sumCheck.error }, { status: 400 });
    }

    const parsedScenario = parseQueryScenario(searchParams);
    if (!parsedScenario.ok) {
      return NextResponse.json({ error: parsedScenario.error }, { status: 400 });
    }

    const allowSyntheticParam = searchParams.get("allowSyntheticInputs");
    const allowDemoComplaintsParam = searchParams.get("allowDemoComplaints");
    if (allowSyntheticParam !== null && allowSyntheticParam !== "true" && allowSyntheticParam !== "false") {
      return NextResponse.json({ error: "allowSyntheticInputs must be true or false." }, { status: 400 });
    }
    if (allowDemoComplaintsParam !== null && allowDemoComplaintsParam !== "true" && allowDemoComplaintsParam !== "false") {
      return NextResponse.json({ error: "allowDemoComplaints must be true or false." }, { status: 400 });
    }
    const calcOptions: SteriCalculationOptions = {
      allowSyntheticInputs: allowSyntheticParam === "true",
      allowDemoComplaints: allowDemoComplaintsParam === "true",
      buildingSummary: getServerBuildingPipelineSummary(),
    };

    if (compare) {
      const comparison = evaluateSteriModels(
        customWeights,
        parsedScenario.value,
        await loadGeocodedReports(),
        calcOptions,
      );
      return NextResponse.json(comparison);
    }

    const overview = calculateSteri(
      customWeights,
      parsedScenario.value,
      await loadGeocodedReports(),
      calcOptions,
    );
    return NextResponse.json(overview);
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) {
      logServerError("GET /api/steri", error);
      return databaseUnavailableResponse();
    }
    logServerError("GET /api/steri", error);
    return NextResponse.json(
      { error: "Failed to calculate Smart Tiruppur Environmental Risk Index (STERI)" },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const auth = await requireApiAuth(request, ALLOWED_STERI_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `steri_post:${auth.user.id}`);
  if (limit) return limit;

  const parsedBody = await parseJsonBody(request, 16 * 1024);
  if (!parsedBody.ok) return parsedBody.response;

  try {
    const payload = parsedBody.data;
    const parsedWeights = parseBodyWeights(payload.weights);
    if (!parsedWeights.ok) {
      return NextResponse.json({ error: parsedWeights.error }, { status: 400 });
    }

    const parsedScenario = parseBodyScenario(payload.scenario);
    if (!parsedScenario.ok) {
      return NextResponse.json({ error: parsedScenario.error }, { status: 400 });
    }

    if (payload.compare !== undefined && typeof payload.compare !== "boolean") {
      return NextResponse.json({ error: "compare must be a boolean." }, { status: 400 });
    }
    if (
      payload.allowSyntheticInputs !== undefined &&
      typeof payload.allowSyntheticInputs !== "boolean"
    ) {
      return NextResponse.json({ error: "allowSyntheticInputs must be a boolean." }, { status: 400 });
    }
    if (
      payload.allowDemoComplaints !== undefined &&
      typeof payload.allowDemoComplaints !== "boolean"
    ) {
      return NextResponse.json({ error: "allowDemoComplaints must be a boolean." }, { status: 400 });
    }

    const compare = payload.compare === true;
    const calcOptions: SteriCalculationOptions = {
      allowSyntheticInputs: payload.allowSyntheticInputs === true,
      allowDemoComplaints: payload.allowDemoComplaints === true,
      buildingSummary: getServerBuildingPipelineSummary(),
    };

    if (compare) {
      const comparison = evaluateSteriModels(
        parsedWeights.value,
        parsedScenario.value,
        await loadGeocodedReports(),
        calcOptions,
      );
      return NextResponse.json(comparison);
    }

    const overview = calculateSteri(
      parsedWeights.value,
      parsedScenario.value,
      await loadGeocodedReports(),
      calcOptions,
    );
    return NextResponse.json(overview);
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) {
      logServerError("POST /api/steri", error);
      return databaseUnavailableResponse();
    }
    logServerError("POST /api/steri", error);
    return NextResponse.json(
      { error: "Failed to calculate Smart Tiruppur Environmental Risk Index (STERI)" },
      { status: 500 },
    );
  }
}
