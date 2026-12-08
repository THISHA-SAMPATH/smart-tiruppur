import { NextResponse } from "next/server";
import { DatabaseUnavailableError, db } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import {
  assertJwtConfigured,
  AuthConfigError,
  createAuthenticatedSession,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import {
  applyRateLimit,
  databaseUnavailableResponse,
  getClientIp,
  isValidEmailFormat,
  logServerError,
  parseJsonBody,
  registerIpLimiter,
  verifySameOrigin,
} from "@/lib/api-security";

const ALLOWED_REGISTER_FIELDS = new Set([
  "name",
  "email",
  "password",
  "confirmPassword",
]);

export async function POST(request: Request) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const clientIp = getClientIp(request);
  const ipLimit = await applyRateLimit(registerIpLimiter, `register_ip:${clientIp}`);
  if (ipLimit) return ipLimit;

  const parsedBody = await parseJsonBody(request, 8 * 1024);
  if (!parsedBody.ok) return parsedBody.response;

  const body = parsedBody.data;
  const unexpectedFields = Object.keys(body).filter(
    (key) => !ALLOWED_REGISTER_FIELDS.has(key),
  );
  if (unexpectedFields.length > 0) {
    return NextResponse.json(
      {
        error:
          "Public registration creates standard citizen accounts only. Privileged or unrecognized fields are not permitted.",
      },
      { status: 400 },
    );
  }

  try {
    const rawName = body.name;
    const rawEmail = body.email;
    const rawPassword = body.password;
    const rawConfirmPassword = body.confirmPassword;

    if (
      typeof rawName !== "string" ||
      rawName.trim().length === 0 ||
      rawName.trim().length > 120 ||
      typeof rawEmail !== "string" ||
      rawEmail.trim().length === 0
    ) {
      return NextResponse.json(
        { error: "A valid name and email address are required." },
        { status: 400 },
      );
    }

    const normalizedName = rawName.trim();
    const normalizedEmail = rawEmail.trim().toLowerCase();
    if (!isValidEmailFormat(normalizedEmail)) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 },
      );
    }

    if (
      typeof rawPassword !== "string" ||
      rawPassword.trim().length === 0 ||
      rawPassword.length < 8 ||
      rawPassword.length > 128
    ) {
      return NextResponse.json(
        { error: "Password must be between 8 and 128 characters." },
        { status: 400 },
      );
    }

    if (rawConfirmPassword !== undefined && rawConfirmPassword !== rawPassword) {
      return NextResponse.json(
        { error: "Passwords do not match." },
        { status: 400 },
      );
    }

    // Verify JWT signing configuration before hashing or creating a user so missing
    // secrets can never leave an orphaned account with a failed 500 response.
    assertJwtConfigured();

    const existingUser = await db.user.findUnique({
      where: { email: normalizedEmail },
    });

    // Uniform 409 response avoids revealing whether an existing email holds a privileged role.
    if (existingUser) {
      return NextResponse.json(
        { error: "An account with this email address already exists." },
        { status: 409 },
      );
    }

    const passwordHash = await hashPassword(rawPassword);

    // Server always forces public self-registration to standard CITIZEN role.
    const newUser = await db.user.create({
      data: {
        name: normalizedName,
        email: normalizedEmail,
        passwordHash,
        role: "CITIZEN",
        industryUnitId: null,
        organization: null,
        active: true,
      },
    });

    const { token, userPayload, cookieOptions } =
      await createAuthenticatedSession(newUser);

    const response = NextResponse.json(
      {
        success: true,
        user: userPayload,
      },
      { status: 201 },
    );

    response.cookies.set(SESSION_COOKIE_NAME, token, cookieOptions);
    return response;
  } catch (error) {
    if (error instanceof AuthConfigError) {
      logServerError("POST /api/auth/register", error);
      return NextResponse.json(
        { error: "Authentication service is misconfigured." },
        { status: 500 },
      );
    }
    if (error instanceof DatabaseUnavailableError) {
      logServerError("POST /api/auth/register", error);
      return databaseUnavailableResponse();
    }
    if (
      typeof error === "object" &&
      error !== null &&
      (error as { code?: unknown }).code === "P2002"
    ) {
      return NextResponse.json(
        { error: "An account with this email address already exists." },
        { status: 409 },
      );
    }
    logServerError("POST /api/auth/register", error);
    return NextResponse.json(
      { error: "Failed to complete registration." },
      { status: 500 },
    );
  }
}
