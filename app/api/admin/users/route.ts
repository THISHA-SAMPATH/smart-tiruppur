import { NextResponse } from "next/server";
import { DatabaseUnavailableError, db, Role, User } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import {
  ALL_VALID_ROLES,
  apiGeneralLimiter,
  applyRateLimit,
  databaseUnavailableResponse,
  isValidEmailFormat,
  logServerError,
  parseJsonBody,
  requireApiAuth,
  sanitizeUser,
  verifySameOrigin,
} from "@/lib/api-security";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request, ["ADMIN"]);
  if (!auth.ok) return auth.response;

  const limit = applyRateLimit(apiGeneralLimiter, `admin_users_get:${auth.user.id}`);
  if (limit) return limit;

  try {
    const users = await db.user.findMany();
    return NextResponse.json({ users: users.map((u: User) => sanitizeUser(u)) });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) {
      logServerError("GET /api/admin/users", error);
      return databaseUnavailableResponse();
    }
    logServerError("GET /api/admin/users", error);
    return NextResponse.json({ error: "Failed to load users." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const auth = await requireApiAuth(request, ["ADMIN"]);
  if (!auth.ok) return auth.response;

  const limit = applyRateLimit(apiGeneralLimiter, `admin_users_post:${auth.user.id}`);
  if (limit) return limit;

  const parsedBody = await parseJsonBody(request, 16 * 1024);
  if (!parsedBody.ok) return parsedBody.response;

  try {
    const { name, email, password, role, industryUnitId, organization } = parsedBody.data;

    if (
      typeof name !== "string" ||
      name.trim().length === 0 ||
      name.trim().length > 120 ||
      typeof email !== "string" ||
      email.trim().length === 0 ||
      typeof password !== "string" ||
      password.length < 8 ||
      password.length > 128 ||
      typeof role !== "string"
    ) {
      return NextResponse.json(
        { error: "Valid name, email, password (8-128 chars), and role are required." },
        { status: 400 },
      );
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmailFormat(normalizedEmail)) {
      return NextResponse.json({ error: "Invalid email format." }, { status: 400 });
    }

    if (!ALL_VALID_ROLES.includes(role as Role)) {
      return NextResponse.json({ error: "Invalid role specified." }, { status: 400 });
    }

    let normalizedUnitId: string | null = null;
    if (industryUnitId !== undefined && industryUnitId !== null) {
      if (typeof industryUnitId !== "string" || industryUnitId.trim().length > 64) {
        return NextResponse.json({ error: "Invalid industryUnitId." }, { status: 400 });
      }
      normalizedUnitId = industryUnitId.trim() || null;
    }

    if (role === "INDUSTRY" && !normalizedUnitId) {
      return NextResponse.json(
        { error: "industryUnitId is required for INDUSTRY users." },
        { status: 400 },
      );
    }

    let normalizedOrganization: string | null = null;
    if (organization !== undefined && organization !== null) {
      if (typeof organization !== "string" || organization.trim().length > 160) {
        return NextResponse.json({ error: "Invalid organization." }, { status: 400 });
      }
      normalizedOrganization = organization.trim() || null;
    }

    const existingUser = await db.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (existingUser) {
      return NextResponse.json(
        { error: "A user with this email address already exists." },
        { status: 400 },
      );
    }

    const passwordHash = await hashPassword(password);

    const newUser = await db.user.create({
      data: {
        name: name.trim(),
        email: normalizedEmail,
        passwordHash,
        role: role as Role,
        industryUnitId: normalizedUnitId,
        organization: normalizedOrganization,
        active: true,
      },
    });

    return NextResponse.json(
      { success: true, user: sanitizeUser(newUser) },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) {
      logServerError("POST /api/admin/users", error);
      return databaseUnavailableResponse();
    }
    if (
      typeof error === "object" &&
      error !== null &&
      (error as { code?: unknown }).code === "P2002"
    ) {
      return NextResponse.json(
        { error: "A user with this email address already exists." },
        { status: 409 },
      );
    }
    logServerError("POST /api/admin/users", error);
    return NextResponse.json({ error: "Failed to create user." }, { status: 500 });
  }
}
