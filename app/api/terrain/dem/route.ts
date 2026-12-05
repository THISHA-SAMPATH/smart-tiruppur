import { readFile } from "fs/promises";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import {
  apiGeneralLimiter,
  applyRateLimit,
  logServerError,
  requireApiAuth,
} from "@/lib/api-security";
import {
  parseValidatedTerrainGrid,
  terrainGridCoversBounds,
} from "@/lib/digital-twin/dem-grid";
import { getTerrainCanvasBounds } from "@/lib/digital-twin/terrain";

export const dynamic = "force-dynamic";

const DEM_GRID_FILE = path.join(
  process.cwd(),
  "data",
  "dem",
  "derived",
  "tiruppur-copernicus-glo30-grid.json",
);

let cachedDemJsonText: string | null = null;
let cachedDemLoadPromise: Promise<string> | null = null;

async function getValidatedDemJsonText(): Promise<string> {
  if (cachedDemJsonText !== null) {
    return cachedDemJsonText;
  }
  if (cachedDemLoadPromise !== null) {
    return cachedDemLoadPromise;
  }

  cachedDemLoadPromise = (async () => {
    const rawText = await readFile(DEM_GRID_FILE, "utf8");
    const parsed = JSON.parse(rawText);
    const validated = parseValidatedTerrainGrid(parsed);
    const requiredBounds = getTerrainCanvasBounds();
    if (!terrainGridCoversBounds(validated, requiredBounds)) {
      throw new Error("Copernicus DEM grid does not cover Tiruppur terrain canvas bounds");
    }
    cachedDemJsonText = rawText;
    return rawText;
  })();

  try {
    return await cachedDemLoadPromise;
  } finally {
    cachedDemLoadPromise = null;
  }
}

export async function GET(request: NextRequest) {
  const auth = await requireApiAuth(request, [
    "ADMIN",
    "REGULATOR",
    "GROUNDWATER_OFFICER",
  ]);
  if (!auth.ok) return auth.response;

  const limit = await applyRateLimit(
    apiGeneralLimiter,
    `terrain_dem_get:${auth.user.id}`,
  );
  if (limit) return limit;

  try {
    const payload = await getValidatedDemJsonText();
    return new NextResponse(payload, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, max-age=3600",
        "X-Terrain-Source": "COPERNICUS_GLO30_DSM",
      },
    });
  } catch (error) {
    logServerError("GET /api/terrain/dem", error);
    return NextResponse.json(
      { error: "Validated Copernicus DEM grid is currently unavailable." },
      { status: 500 },
    );
  }
}
