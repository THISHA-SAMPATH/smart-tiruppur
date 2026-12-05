import { NextRequest, NextResponse } from "next/server";
import { apiGeneralLimiter, applyRateLimit, requireApiAuth } from "@/lib/api-security";
import {
  GROUNDWATER_ALLOWED_ROLES,
  MAX_BATCH_ZONE_IDS,
  getKnownGroundwaterZoneIds,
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

  const limit = await applyRateLimit(
    apiGeneralLimiter,
    `groundwater_assess:${auth.user.id}`,
  );
  if (limit) return limit;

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
    const zoneIds =
      rawZoneIds && rawZoneIds.trim().length > 0
        ? Array.from(
            new Set(
              rawZoneIds
                .split(",")
                .map((z) => z.trim())
                .filter(Boolean),
            ),
          )
        : getKnownGroundwaterZoneIds();

    if (
      zoneIds.length === 0 ||
      zoneIds.length > MAX_BATCH_ZONE_IDS ||
      zoneIds.some((z) => !isValidUpstreamSafeId(z))
    ) {
      return NextResponse.json(
        { error: "Invalid zoneIds parameter for batch groundwater assessment." },
        { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
      );
    }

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
  if (!isValidUpstreamSafeId(zoneId)) {
    return NextResponse.json(
      { error: "Invalid zoneId parameter." },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
    );
  }

  const result = await proxyGroundwaterGetAssessment(zoneId, multResult.value);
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
