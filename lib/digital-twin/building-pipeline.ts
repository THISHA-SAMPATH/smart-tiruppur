import fs from "node:fs";
import path from "node:path";
import { STERI_SECTORS } from "@/lib/steri/dynamic";
import {
  summarizeBuildingGeoJsonPipeline,
  type BuildingDatasetCountSummary,
} from "./urban";

const BUILDING_GEOJSON_FILES = [
  "public/geo/tiruppur-buildings.geojson",
  "public/geo/tiruppur-urban-buildings.geojson",
  "public/geo/tiruppur-buildings-expanded-urban-extent.geojson",
  "public/geo/tiruppur-building-points-urban-extent.geojson",
] as const;

let cachedServerSummary: BuildingDatasetCountSummary | null = null;

/**
 * Loads the canonical Tiruppur OSM building GeoJSON extracts on the server and derives
 * distinct pipeline counts (raw features, valid polygons, deduplicated footprints,
 * in-canvas footprints, and sector-analysis counts) without altering deduplication rules.
 * Fails cleanly to `null` if source GeoJSON files cannot be read.
 */
export function getServerBuildingPipelineSummary(): BuildingDatasetCountSummary | null {
  if (cachedServerSummary) {
    return cachedServerSummary;
  }

  try {
    const rawGeoJsons = BUILDING_GEOJSON_FILES.map((relPath) =>
      JSON.parse(fs.readFileSync(path.join(process.cwd(), relPath), "utf8")),
    );

    const summary = summarizeBuildingGeoJsonPipeline({
      rawGeoJsons,
      sectors: STERI_SECTORS,
    });
    cachedServerSummary = summary;
    return summary;
  } catch {
    return null;
  }
}

