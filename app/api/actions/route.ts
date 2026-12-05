import { NextRequest, NextResponse } from "next/server";
import { actionService } from "@/lib/actions/service";
import { ActionStatus } from "@/lib/actions/types";
import {
  apiGeneralLimiter,
  applyRateLimit,
  logServerError,
  parseJsonBody,
  requireApiAuth,
  verifySameOrigin,
} from "@/lib/api-security";

export const dynamic = "force-dynamic";

const VALID_ACTION_STATUSES = new Set<ActionStatus>([
  "OPEN",
  "ASSIGNED",
  "IN_PROGRESS",
  "VERIFIED",
  "RESOLVED",
  "REJECTED",
]);

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, ["ADMIN", "REGULATOR", "GROUNDWATER_OFFICER"]);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `actions_get:${auth.user.id}`);
  if (limit) return limit;

  try {
    const { searchParams } = new URL(request.url);
    const rawStatus = searchParams.get("status");

    if (rawStatus !== null && rawStatus !== "" && !VALID_ACTION_STATUSES.has(rawStatus as ActionStatus)) {
      return NextResponse.json({ error: "Invalid status filter." }, { status: 400 });
    }

    const statusFilter = rawStatus ? (rawStatus as ActionStatus) : undefined;
    const list = actionService.getRecommendations(statusFilter);
    return NextResponse.json(list);
  } catch (error) {
    logServerError("GET /api/actions", error);
    return NextResponse.json({ error: "Failed to fetch action recommendations" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const auth = await requireApiAuth(request, ["ADMIN", "REGULATOR"]);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `actions_patch:${auth.user.id}`);
  if (limit) return limit;

  const parsedBody = await parseJsonBody(request, 16 * 1024);
  if (!parsedBody.ok) return parsedBody.response;

  try {
    const { id, status, notes, assignedTo } = parsedBody.data;

    if (typeof id !== "string" || id.trim().length === 0 || id.trim().length > 128) {
      return NextResponse.json({ error: "Valid action recommendation id is required." }, { status: 400 });
    }

    if (typeof status !== "string" || !VALID_ACTION_STATUSES.has(status as ActionStatus)) {
      return NextResponse.json(
        { error: "Invalid status. Must be a valid ActionStatus." },
        { status: 400 },
      );
    }

    if (notes !== undefined && (typeof notes !== "string" || notes.length > 2000)) {
      return NextResponse.json({ error: "notes must be a string (max 2000 chars)." }, { status: 400 });
    }

    if (assignedTo !== undefined && (typeof assignedTo !== "string" || assignedTo.trim().length > 120)) {
      return NextResponse.json({ error: "assignedTo must be a string (max 120 chars)." }, { status: 400 });
    }

    const updated = actionService.updateStatus(
      id.trim(),
      status as ActionStatus,
      typeof notes === "string" ? notes.trim() : undefined,
      typeof assignedTo === "string" ? assignedTo.trim() : undefined,
    );
    if (!updated) {
      return NextResponse.json({ error: "Recommendation not found" }, { status: 404 });
    }

    return NextResponse.json(updated);
  } catch (error) {
    logServerError("PATCH /api/actions", error);
    return NextResponse.json({ error: "Failed to update recommendation status" }, { status: 500 });
  }
}
