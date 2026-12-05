import { NextResponse } from "next/server";
import {
  applyRateLimit,
  authenticateRequest,
  authMeLimiter,
  databaseUnavailableResponse,
  getClientIp,
  logServerError,
} from "@/lib/api-security";
import { DatabaseUnavailableError } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const clientIp = getClientIp(request);
  const limit = await applyRateLimit(authMeLimiter, `auth_me:${clientIp}`);
  if (limit) return limit;

  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ user: null, error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ user });
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) {
      logServerError("GET /api/auth/me", error);
      return databaseUnavailableResponse();
    }
    logServerError("GET /api/auth/me", error);
    return NextResponse.json({ error: "Authentication check failed." }, { status: 500 });
  }
}
