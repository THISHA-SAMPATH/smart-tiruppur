import { NextResponse } from "next/server";
import { DatabaseUnavailableError, db } from "@/lib/db";
import { comparePassword } from "@/lib/password";
import { AuthConfigError, createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  applyRateLimit,
  databaseUnavailableResponse,
  getClientIp,
  isValidEmailFormat,
  logServerError,
  loginAccountFailureLimiter,
  loginGlobalEmailFailureLimiter,
  loginIpLimiter,
  parseJsonBody,
  rateLimitExceededResponse,
  verifySameOrigin,
} from "@/lib/api-security";

export async function POST(request: Request) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const clientIp = getClientIp(request);
  const ipLimit = await applyRateLimit(loginIpLimiter, `login_ip:${clientIp}`);
  if (ipLimit) return ipLimit;

  const parsedBody = await parseJsonBody(request, 8 * 1024);
  if (!parsedBody.ok) return parsedBody.response;

  try {
    const rawEmail = parsedBody.data.email;
    const rawPassword = parsedBody.data.password;

    if (
      typeof rawEmail !== "string" ||
      rawEmail.trim().length === 0 ||
      typeof rawPassword !== "string" ||
      rawPassword.length === 0
    ) {
      return NextResponse.json(
        { error: "Email and password are required." },
        { status: 400 },
      );
    }

    const normalizedEmail = rawEmail.trim().toLowerCase();
    if (!isValidEmailFormat(normalizedEmail) || rawPassword.length > 256) {
      return NextResponse.json(
        { error: "Invalid email or password format." },
        { status: 400 },
      );
    }

    const accountKey = `login_acct:${clientIp}:${normalizedEmail}`;
    const globalEmailKey = `login_email:${normalizedEmail}`;
    const [accountCheck, globalEmailCheck] = await Promise.all([
      loginAccountFailureLimiter.check(accountKey),
      loginGlobalEmailFailureLimiter.check(globalEmailKey),
    ]);
    if (!accountCheck.allowed) {
      return rateLimitExceededResponse(accountCheck.retryAfterSeconds);
    }
    if (!globalEmailCheck.allowed) {
      return rateLimitExceededResponse(globalEmailCheck.retryAfterSeconds);
    }

    const recordFailedAttempt = async () => {
      await Promise.all([
        loginAccountFailureLimiter.consume(accountKey),
        loginGlobalEmailFailureLimiter.consume(globalEmailKey),
      ]);
    };

    const user = await db.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!user) {
      await recordFailedAttempt();
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 },
      );
    }

    if (!user.active) {
      await recordFailedAttempt();
      return NextResponse.json(
        { error: "This user account has been deactivated." },
        { status: 403 },
      );
    }

    const isMatch = await comparePassword(rawPassword, user.passwordHash);
    if (!isMatch) {
      await recordFailedAttempt();
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 },
      );
    }

    await Promise.all([
      loginAccountFailureLimiter.resetKey(accountKey),
      loginGlobalEmailFailureLimiter.resetKey(globalEmailKey),
    ]);

    const userPayload = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      industryUnitId: user.industryUnitId,
      organization: user.organization,
    };

    const token = await createSessionToken({
      ...userPayload,
      tokenVersion: typeof user.tokenVersion === "number" ? user.tokenVersion : 0,
    });

    const response = NextResponse.json({
      success: true,
      user: userPayload,
    });

    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });

    return response;
  } catch (error) {
    if (error instanceof AuthConfigError) {
      logServerError("POST /api/auth/login", error);
      return NextResponse.json(
        { error: "Authentication service is misconfigured." },
        { status: 500 },
      );
    }
    if (error instanceof DatabaseUnavailableError) {
      logServerError("POST /api/auth/login", error);
      return databaseUnavailableResponse();
    }
    logServerError("POST /api/auth/login", error);
    return NextResponse.json(
      { error: "An error occurred during authentication." },
      { status: 500 },
    );
  }
}
