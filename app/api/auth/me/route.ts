import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/api-security";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await authenticateRequest(request);
  if (!user) {
    return NextResponse.json({ user: null, error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ user });
}
