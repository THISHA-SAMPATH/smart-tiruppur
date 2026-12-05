import { NextRequest, NextResponse } from "next/server";
import {
  apiGeneralLimiter,
  applyRateLimit,
  parseJsonBody,
  requireApiAuth,
  verifySameOrigin,
} from "@/lib/api-security";
import {
  LEDGER_WRITE_ROLES,
  PRIVATE_NO_STORE_HEADERS,
  ledgerMethodNotAllowedResponse,
  proxyLedgerPostRegulatorAction,
  validateRegulatorActionBody,
} from "@/lib/ledger-proxy";
import { isValidUpstreamSafeId } from "@/lib/upstream-proxy";

export const dynamic = "force-dynamic";

type EventActionContext = {
  params: Promise<{ id: string }>;
};

export async function POST(request: NextRequest, context: EventActionContext) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const auth = await requireApiAuth(request, LEDGER_WRITE_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(
    apiGeneralLimiter,
    `ledger_event_action:${auth.user.id}`,
  );
  if (limit) return limit;

  const { id } = await context.params;
  const eventId = id.trim();
  if (!isValidUpstreamSafeId(eventId)) {
    return NextResponse.json(
      { error: "Invalid ledger event identifier." },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
    );
  }

  const body = await parseJsonBody(request, 4096);
  if (!body.ok) return body.response;

  const regulatorAction = validateRegulatorActionBody(body.data);
  if (!regulatorAction) {
    return NextResponse.json(
      { error: "regulator_action must be a non-empty string under 240 characters." },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
    );
  }

  const result = await proxyLedgerPostRegulatorAction(
    eventId,
    regulatorAction,
    auth.user,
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

export async function GET() {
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
