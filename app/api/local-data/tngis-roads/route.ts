import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TNGIS_ROADS_FILE = path.join(
  process.cwd(),
  "data",
  "restricted",
  "tiruppur-roads.tngis.geojson",
);

export function isAuthorizedLocalTngisRoadAccess(
  nodeEnv: string | undefined,
  localAuthorization: string | undefined,
): boolean {
  return nodeEnv === "development" && localAuthorization === "true";
}

/**
 * The source extract has no documented public redistribution permission.
 * Only serve it from an explicitly authorized local development session.
 */
export async function GET() {
  if (
    !isAuthorizedLocalTngisRoadAccess(
      process.env.NODE_ENV,
      process.env.TNGIS_ROADS_LOCAL_AUTHORIZED,
    )
  ) {
    return new Response(null, {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  try {
    const source = await readFile(TNGIS_ROADS_FILE, "utf8");
    const payload = JSON.parse(source);
    return NextResponse.json(payload, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return new Response(null, {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
}
