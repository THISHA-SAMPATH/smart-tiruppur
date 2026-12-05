import { NextRequest, NextResponse } from "next/server";
import { MAX_VERIFY_BATCH_SIZE } from "@/lib/actions/audit-verify";
import { handleActionRouteError } from "@/lib/actions/http";
import { actionService } from "@/lib/actions/service";
import { ACTION_WRITE_ROLES, ActionValidationError } from "@/lib/actions/validation";
import { apiGeneralLimiter, applyRateLimit, requireApiAuth } from "@/lib/api-security";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, ACTION_WRITE_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(
    apiGeneralLimiter,
    `actions_ledger_verify:${auth.user.id}`,
  );
  if (limit) return limit;

  try {
    const { searchParams } = new URL(request.url);
    const rawBatchSize = searchParams.get("batchSize");
    let batchSize: number | undefined;

    if (rawBatchSize !== null) {
      const trimmed = rawBatchSize.trim();
      if (!/^\d+$/.test(trimmed)) {
        throw new ActionValidationError(
          `batchSize must be a finite integer between 1 and ${MAX_VERIFY_BATCH_SIZE}.`,
        );
      }
      batchSize = Number(trimmed);
    }

    const result = await actionService.verifyLedger(batchSize);
    return NextResponse.json(result);
  } catch (error) {
    return handleActionRouteError(
      "GET /api/actions/ledger/verify",
      error,
      "Failed to verify action audit ledger",
    );
  }
}

