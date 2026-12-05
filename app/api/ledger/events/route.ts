import { NextRequest, NextResponse } from "next/server";
import {
  apiGeneralLimiter,
  applyRateLimit,
  parseJsonBody,
  requireApiAuth,
  verifySameOrigin,
} from "@/lib/api-security";
import {
  LEDGER_GLOBAL_ROLES,
  LEDGER_WRITE_ROLES,
  PRIVATE_NO_STORE_HEADERS,
  ledgerMethodNotAllowedResponse,
  proxyLedgerGetEvents,
  proxyLedgerPostEvent,
  validateContractEventInput,
} from "@/lib/ledger-proxy";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, LEDGER_GLOBAL_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(
    apiGeneralLimiter,
    `ledger_events_get:${auth.user.id}`,
  );
  if (limit) return limit;

  const result = await proxyLedgerGetEvents();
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

export async function POST(request: NextRequest) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const auth = await requireApiAuth(request, LEDGER_WRITE_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(
    apiGeneralLimiter,
    `ledger_events_post:${auth.user.id}`,
  );
  if (limit) return limit;

  const body = await parseJsonBody(request, 16 * 1024);
  if (!body.ok) return body.response;

  const validatedEvent = validateContractEventInput(body.data);
  if (!validatedEvent) {
    return NextResponse.json(
      { error: "Invalid ledger event payload." },
      { status: 400, headers: PRIVATE_NO_STORE_HEADERS },
    );
  }

  const result = await proxyLedgerPostEvent(validatedEvent, auth.user);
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

export async function PUT() {
  return ledgerMethodNotAllowedResponse();
}

export async function PATCH() {
  return ledgerMethodNotAllowedResponse();
}

export async function DELETE() {
  return ledgerMethodNotAllowedResponse();
}
