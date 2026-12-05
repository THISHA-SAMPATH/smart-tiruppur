import { NextRequest } from "next/server";
import {
  handleLedgerUnitGet,
  ledgerMethodNotAllowedResponse,
  proxyLedgerGetUnitDpp,
} from "@/lib/ledger-proxy";

export const dynamic = "force-dynamic";

type UnitDppRouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: NextRequest, context: UnitDppRouteContext) {
  const { id } = await context.params;
  return handleLedgerUnitGet(request, id, "ledger_unit_dpp", proxyLedgerGetUnitDpp);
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
