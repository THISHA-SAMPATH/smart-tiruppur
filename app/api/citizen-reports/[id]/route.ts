import { NextResponse } from "next/server";
import { DatabaseUnavailableError, db, ReportStatus } from "@/lib/db";
import {
  apiGeneralLimiter,
  applyRateLimit,
  databaseUnavailableResponse,
  logServerError,
  parseJsonBody,
  requireApiAuth,
  verifySameOrigin,
} from "@/lib/api-security";

export const dynamic = "force-dynamic";

const VALID_STATUSES: ReportStatus[] = [
  "SUBMITTED",
  "UNDER_REVIEW",
  "RESOLVED",
  "REJECTED",
];

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const auth = await requireApiAuth(request, ["REGULATOR", "ADMIN"]);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `citizen_report_patch:${auth.user.id}`);
  if (limit) return limit;

  const resolvedParams = await params;
  const reportId = typeof resolvedParams?.id === "string" ? resolvedParams.id.trim() : "";
  if (!reportId || reportId.length > 128) {
    return NextResponse.json({ error: "Valid report ID is required." }, { status: 400 });
  }

  const parsedBody = await parseJsonBody(request, 16 * 1024);
  if (!parsedBody.ok) return parsedBody.response;

  try {
    const rawStatus = parsedBody.data.status;
    const rawNotes = parsedBody.data.notes;

    if (typeof rawStatus !== "string" || !VALID_STATUSES.includes(rawStatus as ReportStatus)) {
      return NextResponse.json(
        { error: `Invalid status. Must be one of: ${VALID_STATUSES.join(", ")}` },
        { status: 400 },
      );
    }

    if (rawNotes !== undefined && (typeof rawNotes !== "string" || rawNotes.length > 2000)) {
      return NextResponse.json(
        { error: "notes must be a string (max 2000 characters)." },
        { status: 400 },
      );
    }

    const status = rawStatus as ReportStatus;
    const notes = typeof rawNotes === "string" ? rawNotes.trim() : undefined;

    const updatedReport = await db.citizenReport.updateStatus({
      id: reportId,
      status,
      updatedBy: `${auth.user.name} (${auth.user.role})`,
      updatedByUserId: auth.user.id,
      notes: notes || `Status updated to ${status} by regulator`,
    });

    if (!updatedReport) {
      return NextResponse.json({ error: "Citizen report not found." }, { status: 404 });
    }

    return NextResponse.json({ ok: true, report: updatedReport });
  } catch (err) {
    if (err instanceof DatabaseUnavailableError) {
      logServerError("PATCH /api/citizen-reports/[id]", err);
      return databaseUnavailableResponse();
    }
    logServerError("PATCH /api/citizen-reports/[id]", err);
    return NextResponse.json(
      { error: "Failed to update report status." },
      { status: 500 },
    );
  }
}
