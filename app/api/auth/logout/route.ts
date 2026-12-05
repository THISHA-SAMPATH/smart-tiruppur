import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth";
import {
  applyRateLimit,
  authLogoutLimiter,
  databaseUnavailableResponse,
  getClientIp,
  logServerError,
  parseCookieToken,
  verifySameOrigin,
} from "@/lib/api-security";
import { DatabaseUnavailableError, db } from "@/lib/db";

function clearSessionCookie(response: NextResponse) {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: new Date(0),
    maxAge: 0,
  });
}

/**
 * NOTE ON REVOCATION SCOPE:
 * Logout increments `User.tokenVersion` atomically in the database, which
 * revokes ALL active sessions for that user across every browser/device
 * (global session invalidation, not single-device selective revocation).
 */
export async function POST(request: Request) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const clientIp = getClientIp(request);
  const limit = await applyRateLimit(authLogoutLimiter, `auth_logout:${clientIp}`);
  if (limit) return limit;

  const cookieHeader = request.headers.get("cookie");
  let token = parseCookieToken(cookieHeader, SESSION_COOKIE_NAME);
  if (!token && !cookieHeader) {
    try {
      const cookieStore = await cookies();
      token = cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null;
    } catch {
      token = null;
    }
  }

  if (token) {
    const sessionUser = await verifySessionToken(token);
    if (sessionUser) {
      try {
        await db.user.revokeSessionsIfTokenVersionMatches(
          sessionUser.id,
          sessionUser.tokenVersion,
        );
      } catch (error) {
        if (error instanceof DatabaseUnavailableError) {
          logServerError("POST /api/auth/logout", error);
          const unavailable = databaseUnavailableResponse();
          clearSessionCookie(unavailable);
          return unavailable;
        }
        logServerError("POST /api/auth/logout", error);
        const failed = NextResponse.json(
          { error: "Failed to revoke authentication session." },
          { status: 500 },
        );
        clearSessionCookie(failed);
        return failed;
      }
    }
  }

  const response = NextResponse.json({ success: true, message: "Logged out successfully." });
  clearSessionCookie(response);
  return response;
}
