import { NextRequest, NextResponse } from "next/server";
import { apiGeneralLimiter, applyRateLimit, requireApiAuth } from "@/lib/api-security";
import {
  GROUNDWATER_ALLOWED_ROLES,
  MAX_BATCH_ZONE_IDS,
  getKnownGroundwaterZoneIds,
  isKnownGroundwaterZoneId,
  parseExtractionMultiplier,
  proxyGroundwaterBatchAssessments,
  proxyGroundwaterGetAssessment,
} from "@/lib/groundwater-proxy";
import {
  PRIVATE_NO_STORE_HEADERS,
  ledgerMethodNotAllowedResponse,
} from "@/lib/ledger-proxy";
import { isValidUpstreamSafeId } from "@/lib/upstream-proxy";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, GROUNDWATER_ALLOWED_ROLES);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const multResult = parseExtractionMultiplier(
    searchParams.get("extraction_multiplier"),
  );
  if (!multResult.ok) {
    return NextResponse.json(
      { error: multResult.error },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
    );
  }

  if (searchParams.get("batch") === "1") {
    const rawZoneIds = searchParams.get("zoneIds");
    let zoneIds: string[];

    if (rawZoneIds !== null && rawZoneIds.trim().length > 0) {
      if (rawZoneIds.length > 2048) {
        return NextResponse.json(
          { error: "zoneIds parameter exceeds maximum allowed length." },
          { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
        );
      }
      const rawEntries = rawZoneIds
        .split(",")
        .map((z) => z.trim())
        .filter(Boolean);

      if (rawEntries.length === 0 || rawEntries.length > MAX_BATCH_ZONE_IDS) {
        return NextResponse.json(
          {
            error: `Batch groundwater requests must specify between 1 and ${MAX_BATCH_ZONE_IDS} zone IDs.`,
          },
          { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
        );
      }

      if (rawEntries.some((z) => !isValidUpstreamSafeId(z) || !isKnownGroundwaterZoneId(z))) {
        return NextResponse.json(
          { error: "Unknown or invalid Tiruppur FIRKA zone identifier." },
          { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
        );
      }

      zoneIds = Array.from(new Set(rawEntries));
    } else {
      zoneIds = getKnownGroundwaterZoneIds();
    }

    // Charge shared rate limiter proportionally to upstream fan-out cost
    const limit = await applyRateLimit(
      apiGeneralLimiter,
      `groundwater_assess:${auth.user.id}`,
      zoneIds.length,
    );
    if (limit) return limit;

    const batchResult = await proxyGroundwaterBatchAssessments(
      zoneIds,
      multResult.value,
    );
    if (batchResult.status !== 200) {
      return NextResponse.json(
        {
          error: batchResult.error || "Upstream groundwater service is unavailable.",
          provenance: batchResult.provenance,
        },
        { status: batchResult.status, headers: PRIVATE_NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      {
        assessments: batchResult.assessments,
        partialErrors: batchResult.partialErrors,
        provenance: batchResult.provenance,
      },
      { status: 200, headers: PRIVATE_NO_STORE_HEADERS },
    );
  }

  const zoneId = (searchParams.get("zoneId") || "").trim();
  if (!isValidUpstreamSafeId(zoneId) || !isKnownGroundwaterZoneId(zoneId)) {
    return NextResponse.json(
      { error: "Unknown or invalid Tiruppur FIRKA zoneId parameter." },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
    );
  }

  const limit = await applyRateLimit(
    apiGeneralLimiter,
    `groundwater_assess:${auth.user.id}`,
    1,
  );
  if (limit) return limit;

  const result = await proxyGroundwaterGetAssessment(
    zoneId,
    multResult.value,
  );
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

export async function POST() {
  return ledgerMethodNotAllowedResponse();
}

export async function PUT() {
  return ledgerMethodNotAllowedResponse();
}

export async function PATCH() {
  return ledgerMethodNotAllowedResponse();
}

export async function DELETE() {
  return ledgerMethodNotAllowedResponse();
}
