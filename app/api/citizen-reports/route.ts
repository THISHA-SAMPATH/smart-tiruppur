import { NextResponse } from "next/server";
import { DatabaseUnavailableError, db } from "@/lib/db";
import {
  apiGeneralLimiter,
  applyRateLimit,
  citizenReportWriteLimiter,
  databaseUnavailableResponse,
  logServerError,
  parseJsonBody,
  requireApiAuth,
  verifySameOrigin,
} from "@/lib/api-security";

export const dynamic = "force-dynamic";

function parseStrictCoordinate(
  raw: unknown,
  min: number,
  max: number,
  fieldName: string,
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: null };
  }

  let num: number;
  if (typeof raw === "number") {
    num = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
      return { ok: false, error: `${fieldName} must be a valid finite number.` };
    }
    num = Number(trimmed);
  } else {
    return { ok: false, error: `${fieldName} must be a valid finite number.` };
  }

  if (!Number.isFinite(num) || num < min || num > max) {
    return { ok: false, error: `${fieldName} must be between ${min} and ${max}.` };
  }

  return { ok: true, value: num };
}

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(apiGeneralLimiter, `citizen_reports_get:${auth.user.id}`);
  if (limit) return limit;

  try {
    if (auth.user.role === "CITIZEN") {
      const userReports = await db.citizenReport.findMany({
        where: { reporterId: auth.user.id },
      });
      const sanitizedReports = userReports.map(({ reporterEmail: _email, ...rest }) => rest);
      return NextResponse.json({ reports: sanitizedReports });
    }

    if (auth.user.role === "REGULATOR" || auth.user.role === "ADMIN") {
      const allReports = await db.citizenReport.findMany();
      return NextResponse.json({ reports: allReports });
    }

    return NextResponse.json(
      { error: "Forbidden: Role does not have access to citizen reports" },
      { status: 403 },
    );
  } catch (err) {
    if (err instanceof DatabaseUnavailableError) {
      logServerError("GET /api/citizen-reports", err);
      return databaseUnavailableResponse();
    }
    logServerError("GET /api/citizen-reports", err);
    return NextResponse.json(
      { error: "Failed to fetch citizen reports." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const auth = await requireApiAuth(request, ["CITIZEN", "ADMIN"]);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(citizenReportWriteLimiter, `citizen_reports_post:${auth.user.id}`);
  if (limit) return limit;

  const parsedBody = await parseJsonBody(request, 32 * 1024);
  if (!parsedBody.ok) return parsedBody.response;

  try {
    const body = parsedBody.data;

    if (
      typeof body.title !== "string" ||
      typeof body.description !== "string" ||
      typeof body.locationDescription !== "string"
    ) {
      return NextResponse.json(
        { error: "Title, description, and location description must be strings." },
        { status: 400 },
      );
    }

    const title = body.title.trim();
    const description = body.description.trim();
    const locationDescription = body.locationDescription.trim();

    if (title.length < 3 || title.length > 200) {
      return NextResponse.json(
        { error: "Title must be between 3 and 200 characters." },
        { status: 400 },
      );
    }

    if (description.length < 5 || description.length > 4000) {
      return NextResponse.json(
        { error: "Description must be between 5 and 4000 characters." },
        { status: 400 },
      );
    }

    if (locationDescription.length < 2 || locationDescription.length > 300) {
      return NextResponse.json(
        { error: "Location description must be between 2 and 300 characters." },
        { status: 400 },
      );
    }

    let pollutionType = "Water Pollution";
    if (body.pollutionType !== undefined) {
      if (typeof body.pollutionType !== "string" || body.pollutionType.trim().length > 100) {
        return NextResponse.json(
          { error: "pollutionType must be a string (max 100 characters)." },
          { status: 400 },
        );
      }
      if (body.pollutionType.trim().length > 0) {
        pollutionType = body.pollutionType.trim();
      }
    }

    const parsedLat = parseStrictCoordinate(body.latitude, -90, 90, "latitude");
    if (!parsedLat.ok) {
      return NextResponse.json({ error: parsedLat.error }, { status: 400 });
    }

    const parsedLng = parseStrictCoordinate(body.longitude, -180, 180, "longitude");
    if (!parsedLng.ok) {
      return NextResponse.json({ error: parsedLng.error }, { status: 400 });
    }

    // Derive reporter identity and initial status exclusively from server auth state.
    const report = await db.citizenReport.create({
      data: {
        title,
        description,
        pollutionType,
        locationDescription,
        latitude: parsedLat.value,
        longitude: parsedLng.value,
        reporterId: auth.user.id,
        reporterName: auth.user.name,
        reporterEmail: auth.user.email,
        updatedByUserId: auth.user.id,
      },
    });

    return NextResponse.json({ ok: true, report }, { status: 201 });
  } catch (err) {
    if (err instanceof DatabaseUnavailableError) {
      logServerError("POST /api/citizen-reports", err);
      return databaseUnavailableResponse();
    }
    logServerError("POST /api/citizen-reports", err);
    return NextResponse.json(
      { error: "Failed to create citizen report." },
      { status: 500 },
    );
  }
}
