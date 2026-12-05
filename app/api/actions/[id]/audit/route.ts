import { NextRequest, NextResponse } from "next/server";
import { handleActionRouteError } from "@/lib/actions/http";
import { actionService } from "@/lib/actions/service";
import { ACTION_WRITE_ROLES } from "@/lib/actions/validation";
import { apiGeneralLimiter, applyRateLimit, requireApiAuth } from "@/lib/api-security";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiAuth(request, ACTION_WRITE_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `actions_audit:${auth.user.id}`);
  if (limit) return limit;

  try {
    const resolved = await params;
    const actionId = typeof resolved?.id === "string" ? resolved.id.trim() : "";
    const entries = await actionService.getActionAuditTrail(actionId);
    return NextResponse.json({ actionId, entries });
  } catch (error) {
    return handleActionRouteError(
      "GET /api/actions/[id]/audit",
      error,
      "Failed to load action audit history",
    );
  }
}

