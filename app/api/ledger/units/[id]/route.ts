import { NextRequest } from "next/server";
import {
  handleLedgerUnitGet,
  ledgerMethodNotAllowedResponse,
  proxyLedgerGetUnit,
} from "@/lib/ledger-proxy";

export const dynamic = "force-dynamic";

type UnitRouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: NextRequest, context: UnitRouteContext) {
  const { id } = await context.params;
  return handleLedgerUnitGet(request, id, "ledger_unit", proxyLedgerGetUnit);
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
