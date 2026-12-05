import { NextRequest, NextResponse } from "next/server";
import { apiGeneralLimiter, applyRateLimit, requireApiAuth } from "@/lib/api-security";
import {
  GROUNDWATER_ALLOWED_ROLES,
  proxyGroundwaterGetZones,
} from "@/lib/groundwater-proxy";
import {
  PRIVATE_NO_STORE_HEADERS,
  ledgerMethodNotAllowedResponse,
} from "@/lib/ledger-proxy";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, GROUNDWATER_ALLOWED_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(
    apiGeneralLimiter,
    `groundwater_zones:${auth.user.id}`,
  );
  if (limit) return limit;

  const result = await proxyGroundwaterGetZones();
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
