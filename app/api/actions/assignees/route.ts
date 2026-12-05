import { NextRequest, NextResponse } from "next/server";
import { handleActionRouteError } from "@/lib/actions/http";
import { actionService } from "@/lib/actions/service";
import { ACTION_WRITE_ROLES } from "@/lib/actions/validation";
import { apiGeneralLimiter, applyRateLimit, requireApiAuth } from "@/lib/api-security";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, ACTION_WRITE_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(
    apiGeneralLimiter,
    `actions_assignees:${auth.user.id}`,
  );
  if (limit) return limit;

  try {
    const assignees = await actionService.listAssignableUsers();
    return NextResponse.json({ assignees });
  } catch (error) {
    return handleActionRouteError(
      "GET /api/actions/assignees",
      error,
      "Failed to load assignable operational users",
    );
  }
}

