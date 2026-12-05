import { NextRequest, NextResponse } from "next/server";
import {
  applyRateLimit,
  getClientIp,
  publicVerifyIpLimiter,
} from "@/lib/api-security";
import {
  PRIVATE_NO_STORE_HEADERS,
  ledgerMethodNotAllowedResponse,
  proxyPublicVerifyPassport,
} from "@/lib/ledger-proxy";

export const dynamic = "force-dynamic";

type VerifyRouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: NextRequest, context: VerifyRouteContext) {
  const clientIp = getClientIp(request);
  const limit = await applyRateLimit(
    publicVerifyIpLimiter,
    `public_verify:${clientIp}`,
  );
  if (limit) return limit;

  const { id } = await context.params;
  const cleanId = id.trim();
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(cleanId)) {
    return NextResponse.json(
      { error: "Invalid verification identifier." },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
    );
  }

  const result = await proxyPublicVerifyPassport(cleanId);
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
