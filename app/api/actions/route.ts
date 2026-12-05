import { NextRequest, NextResponse } from "next/server";
import { handleActionRouteError } from "@/lib/actions/http";
import { actionService } from "@/lib/actions/service";
import type { ActionStatus } from "@/lib/actions/types";
import {
  ACTION_READ_ROLES,
  ACTION_WRITE_ROLES,
  ActionValidationError,
  parseActionStatus,
  parseDepartmentRole,
  validateIdempotencyKeyHeader,
} from "@/lib/actions/validation";
import {
  apiGeneralLimiter,
  applyRateLimit,
  parseJsonBody,
  requireApiAuth,
  verifySameOrigin,
} from "@/lib/api-security";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, ACTION_READ_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `actions_get:${auth.user.id}`);
  if (limit) return limit;

  try {
    const { searchParams } = new URL(request.url);
    const rawStatus = searchParams.get("status");
    const rawDepartment = searchParams.get("responsibleDepartment");
    const rawAssignedUser = searchParams.get("assignedToUserId");
    const rawSourceIncident = searchParams.get("sourceIncidentId");

    const statusFilter: ActionStatus | undefined =
      rawStatus !== null && rawStatus.trim() !== ""
        ? parseActionStatus(rawStatus.trim())
        : undefined;

    const departmentFilter =
      rawDepartment !== null && rawDepartment.trim() !== ""
        ? parseDepartmentRole(rawDepartment.trim())
        : undefined;

    let assignedToUserId: string | undefined;
    if (rawAssignedUser !== null && rawAssignedUser.trim() !== "") {
      if (rawAssignedUser.trim().length > 128) {
        throw new ActionValidationError("Invalid assignedToUserId filter.");
      }
      assignedToUserId = rawAssignedUser.trim();
    }

    let sourceIncidentId: string | undefined;
    if (rawSourceIncident !== null && rawSourceIncident.trim() !== "") {
      if (rawSourceIncident.trim().length > 128) {
        throw new ActionValidationError("Invalid sourceIncidentId filter.");
      }
      sourceIncidentId = rawSourceIncident.trim();
    }

    const list = await actionService.listActions({
      status: statusFilter,
      responsibleDepartment: departmentFilter,
      assignedToUserId,
      sourceIncidentId,
    });
    return NextResponse.json(list);
  } catch (error) {
    return handleActionRouteError(
      "GET /api/actions",
      error,
      "Failed to fetch action recommendations",
    );
  }
}

export async function POST(request: NextRequest) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const auth = await requireApiAuth(request, ACTION_WRITE_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `actions_post:${auth.user.id}`);
  if (limit) return limit;

  let idempotencyKey: string | null;
  try {
    idempotencyKey = validateIdempotencyKeyHeader(request.headers.get("idempotency-key"));
  } catch (error) {
    return handleActionRouteError(
      "POST /api/actions",
      error,
      "Invalid Idempotency-Key header.",
    );
  }

  const parsedBody = await parseJsonBody(request, 32 * 1024);
  if (!parsedBody.ok) return parsedBody.response;

  try {
    const result = await actionService.createAction({
      rawBody: parsedBody.data,
      actor: auth.user,
      idempotencyKey,
    });
    return NextResponse.json(result.action, {
      status: result.replayed ? 200 : 201,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (error) {
    return handleActionRouteError(
      "POST /api/actions",
      error,
      "Failed to create action recommendation",
    );
  }
}

export async function PATCH(request: NextRequest) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const auth = await requireApiAuth(request, ACTION_WRITE_ROLES);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `actions_patch:${auth.user.id}`);
  if (limit) return limit;

  let idempotencyKey: string | null;
  try {
    idempotencyKey = validateIdempotencyKeyHeader(request.headers.get("idempotency-key"));
  } catch (error) {
    return handleActionRouteError(
      "PATCH /api/actions",
      error,
      "Invalid Idempotency-Key header.",
    );
  }

  const parsedBody = await parseJsonBody(request, 16 * 1024);
  if (!parsedBody.ok) return parsedBody.response;

  try {
    const result = await actionService.updateAction({
      rawBody: parsedBody.data,
      actor: auth.user,
      idempotencyKey,
    });
    return NextResponse.json(result.action, {
      status: 200,
      headers: result.replayed ? { "X-Idempotent-Replay": "true" } : undefined,
    });
  } catch (error) {
    return handleActionRouteError(
      "PATCH /api/actions",
      error,
      "Failed to update recommendation status",
    );
  }
}

export async function DELETE() {
  return NextResponse.json(
    { error: "Method Not Allowed: Actions cannot be deleted." },
    { status: 405, headers: { Allow: "GET, POST, PATCH" } },
  );
}
