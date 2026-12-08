import * as THREE from "three";
import {
  elevationMetersToWorldY,
  getVerticalExaggeration,
  sampleTerrainGridMeters,
  WORLD_SCALE,
} from "../geo/projection";
import { getTerrainCanvasBounds, sampleRenderedTerrainSurfaceY } from "./terrain";
import {
  BuildingGISDataset,
  BuildingGISFeature,
  BuildingHeightProvenance,
  GeographicBounds,
  LayerBuilderContext,
} from "./types";

export const VIEW_MODE_25D_HEIGHT_SCALE = 0.25;
export const VIEW_MODE_3D_HEIGHT_SCALE = 1.0;

/** Conservative Tiruppur visualization assumptions (metres) when OSM height/levels are absent. */
export const GENERIC_LOW_RISE_FALLBACK_METERS = 5.0;
export const TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS = {
  RESIDENTIAL: 5.0,
  COMMERCIAL: 9.0,
  INDUSTRIAL: 7.5,
  INSTITUTIONAL: 10.5,
  RELIGIOUS: 9.0,
  APARTMENTS: 12.0,
  TRAIN_STATION: 10.5,
  HOTEL: 10.5,
  SHED_OR_SERVICE: 4.5,
} as const;

export const LEVEL_HEIGHT_METERS_BY_TYPOLOGY: Record<BuildingTypology, number> = {
  RESIDENTIAL: 3.0,
  COMMERCIAL: 3.5,
  INDUSTRIAL: 4.2,
  INSTITUTIONAL: 3.5,
  RELIGIOUS: 4.0,
};

const MAX_REASONABLE_OSM_HEIGHT_METERS = 500;
const MAX_REASONABLE_OSM_LEVELS = 150;
const TERRAIN_GROUND_SEAT_EPSILON = 0.015;
const MAX_CONSERVATIVE_SLOPE_RELIEF_METERS = 6.0;

export type LonLatRing = Array<[number, number]>;

export type BuildingTypology =
  | "RESIDENTIAL"
  | "COMMERCIAL"
  | "INDUSTRIAL"
  | "INSTITUTIONAL"
  | "RELIGIOUS";

export interface BuildingTypologyConfig {
  typology: BuildingTypology;
  label: string;
  roofColor: number;
  wallColor: number;
  roofOpacity: number;
  wallOpacity: number;
}

export interface ResolvedBuildingHeight {
  heightMeters: number;
  provenance: BuildingHeightProvenance;
  provenanceLabel: string;
  assumptionNote: string;
  isEstimated: boolean;
  parsedLevels?: number;
}

export interface BuildingBatchFeatureMetadata {
  featureId: string;
  name?: string;
  building?: string;
  typology: BuildingTypology;
  typologyLabel: string;
  heightMeters: number;
  heightWorldUnits: number;
  heightProvenance: BuildingHeightProvenance;
  heightProvenanceLabel: string;
  heightAssumptionNote: string;
  isHeightEstimated: boolean;
  levels?: number;
  groundElevationMeters: number | null;
  slopeReliefMeters: number;
  largeSlopeRelief: boolean;
  demAlignmentNote: string;
  centroidLat: number;
  centroidLon: number;
  source: "OpenStreetMap";
  sourceType: "OPEN_DATA";
  originalProperties: Record<string, any>;
}

export interface BuildingTriangleRange {
  startTriangle: number;
  endTriangle: number;
  metadata: BuildingBatchFeatureMetadata;
}

export interface UrbanBuilderStats {
  inputFeatures: number;
  validPolygonFeatures: number;
  renderedPolygons: number;
  clippedBoundaryPolygons: number;
  clippedOutPolygons: number;
  rejectedCoordinates: number;
  degeneratePolygons: number;
  preservedHoleCount: number;
  unavailableDemPolygons: number;
  highSlopeReliefFeatures: number;
  rooftopTankMeshes: number;
  drawCalls: number;
  typologyBatchCounts: Record<BuildingTypology, number>;
  heightProvenanceCounts: Record<BuildingHeightProvenance, number>;
  totalVertices: number;
  totalTriangles: number;
}

export interface BuildingDatasetCountSummary {
  /** Total raw GeoJSON features across all supplied extracts before geometry filtering or deduplication. */
  rawSourceFeatureCount: number;
  /** Raw Polygon/MultiPolygon features across supplied extracts before deduplication. */
  validPolygonFeatureCount: number;
  /** Unique OSM polygon footprints after normalized ID deduplication. */
  deduplicatedFootprintCount: number;
  /** Deduplicated footprints intersecting the 3D terrain canvas bounds. */
  inCanvasFootprintCount: number;
  /** Deduplicated footprints discarded because they lie completely outside canvas bounds. */
  clippedOutFootprintCount: number;
  /** Buildings actually extruded and added to the 3D scene; null when no 3D render pass ran. */
  rendered3dBuildingCount: number | null;
  /** Building footprint counts falling inside conceptual STERI circular analysis sectors. */
  sectorAnalysisFootprintCounts: Record<string, number>;
  /** Total sector-circle footprint count across defined sectors (non-overlapping sector sum). */
  sectorAnalysisTotalCount: number;
  /** Breakdown of height estimation provenance across the deduplicated footprint dataset. */
  heightProvenanceCounts: Record<BuildingHeightProvenance, number>;
  /** Explicit provenance limitation emphasizing incomplete OSM open-data coverage. */
  coverageProvenanceNote: string;
}

export interface UrbanBuilderResult {
  buildingsGroup: THREE.Group;
  featureCount: number;
  stats: UrbanBuilderStats;
}

export interface BuildUrbanLayerOptions {
  bounds?: GeographicBounds;
  verticalExaggeration?: number;
  heightScaleFactor?: number;
}

function getNormalizedOsmId(feature: any): string | null {
  const p = feature?.properties || {};
  const featId = feature?.id ?? p["@id"] ?? p["id"] ?? p["featureId"];

  if (p.osm_type && p.osm_id) {
    let typePrefix = "way";
    const typeStr = String(p.osm_type).toLowerCase();
    if (typeStr.includes("relation")) typePrefix = "relation";
    else if (typeStr.includes("node")) typePrefix = "node";
    return `${typePrefix}/${p.osm_id}`;
  }

  if (featId !== undefined && featId !== null) {
    const s = String(featId).trim();
    if (!s) return null;
    if (s.includes("/")) return s;
    if (s.includes("_")) return s.replace("_", "/");
    return `way/${s}`;
  }

  return null;
}

/**
 * Counts deduplicated OSM building polygon centroids within each circular STERI/prototype sector.
 */
export function countDeduplicatedBuildingsInSectors(
  dataset: BuildingGISDataset | null | undefined,
  sectors: ReadonlyArray<{ id: string; lat: number; lon: number; areaKm2: number }>,
): Record<string, number> {
  const counts: Record<string, number> = Object.fromEntries(sectors.map((s) => [s.id, 0]));
  if (!dataset || !Array.isArray(dataset.features)) return counts;

  const haversineKm = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const rKm = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    return 2 * rKm * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  for (const feature of dataset.features) {
    if (
      !feature?.geometry ||
      (feature.geometry.type !== "Polygon" && feature.geometry.type !== "MultiPolygon")
    ) {
      continue;
    }
    const ring: unknown =
      feature.geometry.type === "Polygon"
        ? feature.geometry.coordinates?.[0]
        : feature.geometry.coordinates?.[0]?.[0];
    if (!Array.isArray(ring) || ring.length === 0) continue;

    let sumLon = 0;
    let sumLat = 0;
    let validPts = 0;
    for (const pt of ring) {
      if (Array.isArray(pt) && typeof pt[0] === "number" && typeof pt[1] === "number") {
        sumLon += pt[0];
        sumLat += pt[1];
        validPts++;
      }
    }
    if (validPts === 0) continue;

    const cLat = sumLat / validPts;
    const cLon = sumLon / validPts;
    for (const sector of sectors) {
      const radiusKm = Math.sqrt(sector.areaKm2 / Math.PI);
      if (haversineKm(cLat, cLon, sector.lat, sector.lon) <= radiusKm) {
        counts[sector.id] = (counts[sector.id] ?? 0) + 1;
      }
    }
  }

  return counts;
}

/**
 * Computes canonical, non-interchangeable building counts across every processing stage:
 * raw features -> valid polygons -> deduplicated footprints -> in-canvas footprints ->
 * rendered 3D buildings (null if unrendered) -> sector-analysis footprints.
 */
export function summarizeBuildingGeoJsonPipeline(params: {
  rawGeoJsons: any[];
  bounds?: GeographicBounds;
  urbanStats?: UrbanBuilderStats | null;
  sectors?: ReadonlyArray<{ id: string; lat: number; lon: number; areaKm2: number }>;
}): BuildingDatasetCountSummary {
  const { rawGeoJsons, bounds = getTerrainCanvasBounds(), urbanStats = null, sectors = [] } = params;

  let rawSourceFeatureCount = 0;
  let validPolygonFeatureCount = 0;

  for (const gj of rawGeoJsons) {
    if (!gj || gj.type !== "FeatureCollection" || !Array.isArray(gj.features)) continue;
    rawSourceFeatureCount += gj.features.length;
    for (const feat of gj.features) {
      if (feat?.geometry?.type === "Polygon" || feat?.geometry?.type === "MultiPolygon") {
        validPolygonFeatureCount++;
      }
    }
  }

  const dataset = parseGeoJSONToBuildingDataset(...rawGeoJsons);
  const deduplicatedFootprintCount = dataset?.features.length ?? 0;

  let inCanvasFootprintCount = 0;
  let clippedOutFootprintCount = 0;
  const heightProvenanceCounts: Record<BuildingHeightProvenance, number> = {
    osm_height: 0,
    osm_levels_estimate: 0,
    typology_estimate: 0,
    generic_fallback: 0,
  };

  if (dataset) {
    for (const feature of dataset.features) {
      const resolved = resolveBuildingHeight(feature.properties);
      heightProvenanceCounts[resolved.provenance]++;

      const polygons =
        feature.geometry.type === "Polygon"
          ? [feature.geometry.coordinates]
          : feature.geometry.coordinates;

      let anyInBounds = false;
      for (const rawRings of polygons) {
        const clipped = clipPolygonToBounds(rawRings, bounds);
        if (clipped.status === "inside" || clipped.status === "clipped") {
          anyInBounds = true;
          break;
        }
      }
      if (anyInBounds) inCanvasFootprintCount++;
      else clippedOutFootprintCount++;
    }
  }

  const sectorAnalysisFootprintCounts =
    sectors.length > 0 ? countDeduplicatedBuildingsInSectors(dataset, sectors) : {};
  const sectorAnalysisTotalCount = Object.values(sectorAnalysisFootprintCounts).reduce(
    (sum, n) => sum + n,
    0,
  );

  return {
    rawSourceFeatureCount,
    validPolygonFeatureCount,
    deduplicatedFootprintCount,
    inCanvasFootprintCount,
    clippedOutFootprintCount,
    rendered3dBuildingCount: urbanStats ? urbanStats.renderedPolygons : null,
    sectorAnalysisFootprintCounts,
    sectorAnalysisTotalCount,
    heightProvenanceCounts,
    coverageProvenanceNote:
      "Mapped OpenStreetMap open-data footprint extracts (partial urban coverage of Tiruppur, not a complete citywide survey or municipal building registry).",
  };
}

/**
 * Parses OpenStreetMap/Overpass GeoJSON extracts without altering source IDs, tags, or geometry.
 * Merges multiple extracts with stable normalized OSM identity deduplication (@id / osm_id / featureId).
 */
export function parseGeoJSONToBuildingDataset(...geojsons: any[]): BuildingGISDataset | null {
  const featureMap = new Map<string, BuildingGISFeature>();

  geojsons.forEach((geojson) => {
    if (!geojson || geojson.type !== "FeatureCollection" || !Array.isArray(geojson.features)) return;

    geojson.features.forEach((feature: any) => {
      if (
        !feature?.geometry ||
        (feature.geometry.type !== "Polygon" && feature.geometry.type !== "MultiPolygon")
      ) {
        return;
      }

      const properties = feature.properties || {};
      const normId = getNormalizedOsmId(feature);
      const featureId =
        normId ?? String(feature.id ?? properties["@id"] ?? properties.id ?? `bldg_${featureMap.size}`);
      const rawHeight = properties.height ?? properties["building:height"];
      const rawLevels = properties["building:levels"] ?? properties.levels;

      if (featureMap.has(featureId)) {
        const existing = featureMap.get(featureId)!;
        existing.properties.originalProperties = {
          ...properties,
          ...existing.properties.originalProperties,
        };
        if (!existing.properties.name && properties.name) existing.properties.name = properties.name;
        if (!existing.properties.building && properties.building) {
          existing.properties.building = properties.building;
        }
        if (existing.properties.height === undefined && rawHeight !== undefined) {
          existing.properties.height = rawHeight;
        }
        if (existing.properties.levels === undefined && rawLevels !== undefined) {
          existing.properties.levels = rawLevels;
        }
      } else {
        featureMap.set(featureId, {
          type: "Feature",
          properties: {
            featureId,
            name: properties.name,
            building: properties.building,
            height: rawHeight,
            levels: rawLevels,
            source: "OpenStreetMap",
            sourceType: "OPEN_DATA",
            originalProperties: properties,
          },
          geometry: feature.geometry,
        });
      }
    });
  });

  if (featureMap.size === 0) return null;

  return {
    type: "FeatureCollection",
    datasetName: "Tiruppur OSM Building Footprints (Deduplicated Overpass Extract)",
    sourceType: "OPEN_DATA",
    features: Array.from(featureMap.values()),
  };
}

/**
 * Parses explicit OSM height values in metres (or feet with `ft` suffix).
 * Rejects non-finite, zero, negative, non-numeric, or out-of-range inputs.
 */
export function parseOsmHeightMeters(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 && value <= MAX_REASONABLE_OSM_HEIGHT_METERS
      ? value
      : null;
  }
  if (typeof value !== "string") return null;

  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;

  const metricMatch = /^(-?\d+(?:\.\d+)?)\s*(?:m|meter|meters|metre|metres)?$/.exec(trimmed);
  if (metricMatch) {
    const parsed = Number.parseFloat(metricMatch[1]);
    return Number.isFinite(parsed) && parsed > 0 && parsed <= MAX_REASONABLE_OSM_HEIGHT_METERS
      ? parsed
      : null;
  }

  const feetMatch = /^(-?\d+(?:\.\d+)?)\s*(?:ft|feet|foot|')$/.exec(trimmed);
  if (feetMatch) {
    const feet = Number.parseFloat(feetMatch[1]);
    const meters = feet * 0.3048;
    return Number.isFinite(meters) && meters > 0 && meters <= MAX_REASONABLE_OSM_HEIGHT_METERS
      ? meters
      : null;
  }

  return null;
}

/**
 * Parses explicit OSM `building:levels` values strictly.
 * Rejects non-finite, zero, negative, non-numeric, or out-of-range inputs.
 */
export function parseOsmLevels(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 && value <= MAX_REASONABLE_OSM_LEVELS ? value : null;
  }
  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  if (!trimmed || !/^-?\d+(?:\.\d+)?$/.test(trimmed)) return null;

  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= MAX_REASONABLE_OSM_LEVELS ? parsed : null;
}

/**
 * Classifies building footprints strictly using existing OSM tags/properties.
 * Does NOT invent buildings or real-world locations.
 */
export function classifyBuildingTypology(props: Record<string, any>): BuildingTypologyConfig {
  const b = String(props.building || "").toLowerCase();
  const amenity = String(props.amenity || "").toLowerCase();
  const shop = String(props.shop || "").toLowerCase();
  const office = String(props.office || "").toLowerCase();
  const industrial = String(props.industrial || "").toLowerCase();
  const landuse = String(props.landuse || "").toLowerCase();
  const buildingUse = String(props["building:use"] || "").toLowerCase();

  // 1. RELIGIOUS
  if (
    amenity === "place_of_worship" ||
    b === "temple" ||
    b === "church" ||
    b === "mosque" ||
    b === "shrine" ||
    buildingUse === "religious"
  ) {
    return {
      typology: "RELIGIOUS",
      label: "Religious / Place of Worship (OSM Tagged)",
      roofColor: 0xfef08a,
      wallColor: 0xe2e8f0,
      roofOpacity: 0.85,
      wallOpacity: 0.75,
    };
  }

  // 2. INSTITUTIONAL (Schools, Hospitals, Offices, Civic)
  if (
    amenity === "school" ||
    amenity === "hospital" ||
    amenity === "clinic" ||
    amenity === "college" ||
    amenity === "university" ||
    amenity === "townhall" ||
    b === "school" ||
    b === "hospital" ||
    b === "college" ||
    b === "civic" ||
    b === "public" ||
    b === "train_station" ||
    office !== ""
  ) {
    return {
      typology: "INSTITUTIONAL",
      label: "Institutional / Public Facility (OSM Tagged)",
      roofColor: 0x94a3b8,
      wallColor: 0xcbd5e1,
      roofOpacity: 0.8,
      wallOpacity: 0.7,
    };
  }

  // 3. INDUSTRIAL
  if (
    b === "industrial" ||
    b === "warehouse" ||
    b === "manufacture" ||
    industrial !== "" ||
    landuse === "industrial" ||
    buildingUse === "industrial"
  ) {
    return {
      typology: "INDUSTRIAL",
      label: "Industrial / Warehouse Shed (OSM Tagged)",
      roofColor: 0x94a3b8,
      wallColor: 0xb45309,
      roofOpacity: 0.85,
      wallOpacity: 0.75,
    };
  }

  // 4. COMMERCIAL
  if (
    b === "commercial" ||
    b === "retail" ||
    b === "supermarket" ||
    b === "hotel" ||
    shop !== "" ||
    buildingUse === "commercial"
  ) {
    return {
      typology: "COMMERCIAL",
      label: "Commercial / Retail Storefront (OSM Tagged)",
      roofColor: 0x64748b,
      wallColor: 0x94a3b8,
      roofOpacity: 0.8,
      wallOpacity: 0.7,
    };
  }

  // 5. RESIDENTIAL (Specific residential tags or untyped fallback)
  const hasExplicitResidentialTag =
    b === "house" ||
    b === "residential" ||
    b === "apartments" ||
    b === "detached" ||
    b === "terrace" ||
    b === "semidetached_house" ||
    buildingUse === "residential";

  return {
    typology: "RESIDENTIAL",
    label: hasExplicitResidentialTag
      ? "Residential Structure (OSM Tagged)"
      : "Generic Low-Rise Structure (Untagged OSM Footprint)",
    roofColor: 0xe2e8f0,
    wallColor: 0xcbd5e1,
    roofOpacity: 0.75,
    wallOpacity: 0.65,
  };
}

/**
 * Resolves building height in metres using the strict four-tier precedence:
 * 1. Explicit valid OSM `height`
 * 2. Valid `building:levels` × typology floor-to-floor assumption
 * 3. Explicitly identified typology visualization estimate
 * 4. Generic low-rise fallback
 */
export function resolveBuildingHeight(
  properties: BuildingGISFeature["properties"],
  typologyConfig?: BuildingTypologyConfig,
): ResolvedBuildingHeight {
  const origProps = properties.originalProperties || {};
  const config = typologyConfig ?? classifyBuildingTypology(origProps);

  // Tier 1: Explicit valid OSM height tag
  const explicitHeightMeters = parseOsmHeightMeters(
    properties.height ?? origProps.height ?? origProps["building:height"],
  );
  if (explicitHeightMeters !== null) {
    return {
      heightMeters: explicitHeightMeters,
      provenance: "osm_height",
      provenanceLabel: "OSM-Supplied Height (Open Data Tag, Unsurveyed)",
      assumptionNote: `OSM-supplied height tag (${explicitHeightMeters.toFixed(1)} m community open data); mapped geometry only, not a municipal building survey.`,
      isEstimated: false,
    };
  }

  // Tier 2: Explicit valid OSM building:levels tag
  const levels = parseOsmLevels(
    properties.levels ?? origProps["building:levels"] ?? origProps.levels,
  );
  if (levels !== null) {
    const floorHeightMeters = LEVEL_HEIGHT_METERS_BY_TYPOLOGY[config.typology];
    const estimatedMeters = levels * floorHeightMeters;
    return {
      heightMeters: estimatedMeters,
      provenance: "osm_levels_estimate",
      provenanceLabel: "OSM-Supplied Levels (Estimated Height)",
      assumptionNote: `Estimated height from OSM-supplied building:levels (${levels} × ${floorHeightMeters.toFixed(1)} m/level = ${estimatedMeters.toFixed(1)} m); not measured or municipal survey data.`,
      isEstimated: true,
      parsedLevels: levels,
    };
  }

  const bTag = String(properties.building ?? origProps.building ?? "").toLowerCase();
  const buildingUse = String(origProps["building:use"] ?? "").toLowerCase();

  // Tier 3: Explicitly identified typology visualization estimate
  if (bTag === "apartments") {
    return {
      heightMeters: TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS.APARTMENTS,
      provenance: "typology_estimate",
      provenanceLabel: "Typology-Derived Estimated Height (Apartments)",
      assumptionNote: `Typology-derived estimated height (${TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS.APARTMENTS.toFixed(1)} m for OSM building=apartments); not measured or surveyed.`,
      isEstimated: true,
    };
  }

  if (config.typology === "RELIGIOUS") {
    return {
      heightMeters: TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS.RELIGIOUS,
      provenance: "typology_estimate",
      provenanceLabel: "Typology-Derived Estimated Height (Religious)",
      assumptionNote: `Typology-derived estimated height (${TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS.RELIGIOUS.toFixed(1)} m for OSM religious structure); not measured or surveyed.`,
      isEstimated: true,
    };
  }

  if (config.typology === "INSTITUTIONAL") {
    return {
      heightMeters: TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS.INSTITUTIONAL,
      provenance: "typology_estimate",
      provenanceLabel: "Typology-Derived Estimated Height (Institutional)",
      assumptionNote: `Typology-derived estimated height (${TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS.INSTITUTIONAL.toFixed(1)} m for OSM institutional facility); not measured or surveyed.`,
      isEstimated: true,
    };
  }

  if (config.typology === "INDUSTRIAL") {
    return {
      heightMeters: TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS.INDUSTRIAL,
      provenance: "typology_estimate",
      provenanceLabel: "Typology-Derived Estimated Height (Industrial)",
      assumptionNote: `Typology-derived estimated height (${TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS.INDUSTRIAL.toFixed(1)} m for OSM industrial structure); not measured or surveyed.`,
      isEstimated: true,
    };
  }

  if (config.typology === "COMMERCIAL") {
    return {
      heightMeters: TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS.COMMERCIAL,
      provenance: "typology_estimate",
      provenanceLabel: "Typology-Derived Estimated Height (Commercial)",
      assumptionNote: `Typology-derived estimated height (${TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS.COMMERCIAL.toFixed(1)} m for OSM commercial building); not measured or surveyed.`,
      isEstimated: true,
    };
  }

  const hasTypedResidentialOrUtilityTag =
    bTag === "house" ||
    bTag === "residential" ||
    bTag === "detached" ||
    bTag === "terrace" ||
    bTag === "semidetached_house" ||
    bTag === "service" ||
    bTag === "shed" ||
    buildingUse === "residential";

  if (hasTypedResidentialOrUtilityTag) {
    const isSmallUtility = bTag === "service" || bTag === "shed";
    const meters = isSmallUtility
      ? TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS.SHED_OR_SERVICE
      : TYPOLOGY_HEIGHT_ASSUMPTIONS_METERS.RESIDENTIAL;
    return {
      heightMeters: meters,
      provenance: "typology_estimate",
      provenanceLabel: `Typology-Derived Estimated Height (${bTag || "residential"})`,
      assumptionNote: `Typology-derived estimated height (${meters.toFixed(1)} m for OSM building=${bTag || "residential"}); not measured or surveyed.`,
      isEstimated: true,
    };
  }

  // Tier 4: Generic low-rise fallback for untagged `building=yes`
  return {
    heightMeters: GENERIC_LOW_RISE_FALLBACK_METERS,
    provenance: "generic_fallback",
    provenanceLabel: "Generic Assumed Height (Low-Rise Default)",
    assumptionNote: `Generic assumed height (${GENERIC_LOW_RISE_FALLBACK_METERS.toFixed(1)} m default; no OSM height, levels, or typology tag — not measured or surveyed).`,
    isEstimated: true,
  };
}

/**
 * Converts physical height in metres directly into Three.js world Y height
 * using the calibrated `WORLD_SCALE * verticalExaggeration` relationship.
 */
export function buildingHeightMetersToWorldUnits(
  heightMeters: number,
  verticalExaggeration: number = getVerticalExaggeration(),
): number {
  return heightMeters * WORLD_SCALE * verticalExaggeration;
}

function signedRingArea(ring: LonLatRing): number {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    area += x1 * y2 - x2 * y1;
  }
  return area * 0.5;
}

function sanitizeOpenRing(
  rawRing: unknown,
): { ring: LonLatRing; rejectedCoordinates: number } | null {
  if (!Array.isArray(rawRing) || rawRing.length < 3) {
    return { ring: [], rejectedCoordinates: Array.isArray(rawRing) ? rawRing.length : 1 };
  }

  const out: LonLatRing = [];
  let rejectedCoordinates = 0;

  for (const pt of rawRing) {
    if (!Array.isArray(pt) || pt.length < 2) {
      rejectedCoordinates++;
      continue;
    }
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    if (
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      rejectedCoordinates++;
      continue;
    }
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(lon - prev[0], lat - prev[1]) > 1e-11) {
      out.push([lon, lat]);
    }
  }

  if (
    out.length > 1 &&
    Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-11
  ) {
    out.pop();
  }

  if (out.length < 3 || Math.abs(signedRingArea(out)) <= 1e-13) {
    return { ring: [], rejectedCoordinates };
  }

  return { ring: out, rejectedCoordinates };
}

type ClipEdge = "LEFT" | "RIGHT" | "BOTTOM" | "TOP";

function isInsideEdge(pt: [number, number], edge: ClipEdge, bounds: GeographicBounds): boolean {
  switch (edge) {
    case "LEFT":
      return pt[0] >= bounds.minLon;
    case "RIGHT":
      return pt[0] <= bounds.maxLon;
    case "BOTTOM":
      return pt[1] >= bounds.minLat;
    case "TOP":
      return pt[1] <= bounds.maxLat;
  }
}

function intersectEdge(
  a: [number, number],
  b: [number, number],
  edge: ClipEdge,
  bounds: GeographicBounds,
): [number, number] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];

  switch (edge) {
    case "LEFT": {
      const t = Math.abs(dx) > 1e-18 ? (bounds.minLon - a[0]) / dx : 0;
      return [bounds.minLon, a[1] + t * dy];
    }
    case "RIGHT": {
      const t = Math.abs(dx) > 1e-18 ? (bounds.maxLon - a[0]) / dx : 0;
      return [bounds.maxLon, a[1] + t * dy];
    }
    case "BOTTOM": {
      const t = Math.abs(dy) > 1e-18 ? (bounds.minLat - a[1]) / dy : 0;
      return [a[0] + t * dx, bounds.minLat];
    }
    case "TOP": {
      const t = Math.abs(dy) > 1e-18 ? (bounds.maxLat - a[1]) / dy : 0;
      return [a[0] + t * dx, bounds.maxLat];
    }
  }
}

function clipRingSutherlandHodgman(ring: LonLatRing, bounds: GeographicBounds): LonLatRing {
  let output: LonLatRing = ring;
  const edges: ClipEdge[] = ["LEFT", "RIGHT", "BOTTOM", "TOP"];

  for (const edge of edges) {
    if (output.length < 3) return [];
    const input = output;
    output = [];
    let prev = input[input.length - 1];
    let prevInside = isInsideEdge(prev, edge, bounds);

    for (const curr of input) {
      const currInside = isInsideEdge(curr, edge, bounds);
      if (currInside) {
        if (!prevInside) {
          output.push(intersectEdge(prev, curr, edge, bounds));
        }
        output.push(curr);
      } else if (prevInside) {
        output.push(intersectEdge(prev, curr, edge, bounds));
      }
      prev = curr;
      prevInside = currInside;
    }
  }

  // Deduplicate near-identical boundary vertices after clipping
  const cleaned: LonLatRing = [];
  for (const pt of output) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-11) {
      cleaned.push(pt);
    }
  }
  if (
    cleaned.length > 1 &&
    Math.hypot(
      cleaned[0][0] - cleaned[cleaned.length - 1][0],
      cleaned[0][1] - cleaned[cleaned.length - 1][1],
    ) <= 1e-11
  ) {
    cleaned.pop();
  }

  return cleaned.length >= 3 && Math.abs(signedRingArea(cleaned)) > 1e-13 ? cleaned : [];
}

export interface ClippedPolygonResult {
  status: "inside" | "clipped" | "outside" | "degenerate";
  rings: LonLatRing[];
  rejectedCoordinates: number;
}

/**
 * Clips a polygon (exterior ring + optional interior courtyard holes) strictly to `bounds`
 * via Sutherland–Hodgman clipping without ever clamping external coordinates onto borders.
 */
export function clipPolygonToBounds(
  rawRings: unknown,
  bounds: GeographicBounds,
): ClippedPolygonResult {
  if (!Array.isArray(rawRings) || rawRings.length === 0) {
    return { status: "degenerate", rings: [], rejectedCoordinates: 0 };
  }

  let rejectedCoordinates = 0;
  const sanitizedExt = sanitizeOpenRing(rawRings[0]);
  if (!sanitizedExt) {
    return { status: "degenerate", rings: [], rejectedCoordinates: 0 };
  }
  rejectedCoordinates += sanitizedExt.rejectedCoordinates;
  if (sanitizedExt.ring.length < 3) {
    return { status: "degenerate", rings: [], rejectedCoordinates };
  }

  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of sanitizedExt.ring) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  // Completely outside canvas bounds -> drop cleanly (never clamp)
  if (
    maxLon < bounds.minLon ||
    minLon > bounds.maxLon ||
    maxLat < bounds.minLat ||
    minLat > bounds.maxLat
  ) {
    return { status: "outside", rings: [], rejectedCoordinates };
  }

  const completelyInside =
    minLon >= bounds.minLon &&
    maxLon <= bounds.maxLon &&
    minLat >= bounds.minLat &&
    maxLat <= bounds.maxLat;

  const clippedExt = completelyInside
    ? sanitizedExt.ring
    : clipRingSutherlandHodgman(sanitizedExt.ring, bounds);
  if (clippedExt.length < 3) {
    return { status: "outside", rings: [], rejectedCoordinates };
  }

  const outRings: LonLatRing[] = [clippedExt];
  for (const rawHole of rawRings.slice(1)) {
    const sanitizedHole = sanitizeOpenRing(rawHole);
    if (!sanitizedHole) continue;
    rejectedCoordinates += sanitizedHole.rejectedCoordinates;
    if (sanitizedHole.ring.length < 3) continue;

    const clippedHole = completelyInside
      ? sanitizedHole.ring
      : clipRingSutherlandHodgman(sanitizedHole.ring, bounds);
    if (clippedHole.length >= 3) {
      outRings.push(clippedHole);
    }
  }

  return {
    status: completelyInside ? "inside" : "clipped",
    rings: outRings,
    rejectedCoordinates,
  };
}

interface BuildingGroundProfile {
  available: boolean;
  baseBottomY: number;
  plinthAnchorY: number;
  anchorElevationMeters: number | null;
  slopeReliefMeters: number;
  largeSlopeRelief: boolean;
  centroidLat: number;
  centroidLon: number;
}

function sampleBuildingGroundProfile(
  rings: LonLatRing[],
  ctx: LayerBuilderContext,
  verticalExaggeration: number,
): BuildingGroundProfile {
  const exterior = rings[0];
  let sumLon = 0;
  let sumLat = 0;
  for (const [lon, lat] of exterior) {
    sumLon += lon;
    sumLat += lat;
  }
  const centroidLon = sumLon / exterior.length;
  const centroidLat = sumLat / exterior.length;

  const samplePoints: Array<[number, number]> = [...exterior, [centroidLon, centroidLat]];
  const verticalScale = WORLD_SCALE * verticalExaggeration;

  if (ctx.terrainGrid && ctx.terrainGrid.sourceType === "REAL") {
    let minGroundY = Infinity;
    let maxGroundY = -Infinity;
    let minDemMeters = Infinity;
    let maxDemMeters = -Infinity;
    let centroidGroundY: number | null = null;
    let centroidMeters: number | null = null;
    let validCount = 0;

    for (let i = 0; i < samplePoints.length; i++) {
      const [lon, lat] = samplePoints[i];
      const demMeters = sampleTerrainGridMeters(lat, lon, ctx.terrainGrid);
      if (demMeters === null) continue;

      const worldPt = ctx.geoTo3D(lat, lon, 0);
      const demY = elevationMetersToWorldY(demMeters, verticalExaggeration);
      const triY = sampleRenderedTerrainSurfaceY(
        worldPt.x,
        worldPt.z,
        ctx,
        verticalExaggeration,
      );
      const lowY = triY !== null ? Math.min(demY, triY) : demY;
      const highY = triY !== null ? Math.max(demY, triY) : demY;

      if (lowY < minGroundY) minGroundY = lowY;
      if (highY > maxGroundY) maxGroundY = highY;
      if (demMeters < minDemMeters) minDemMeters = demMeters;
      if (demMeters > maxDemMeters) maxDemMeters = demMeters;
      validCount++;

      if (i === samplePoints.length - 1) {
        centroidGroundY = highY;
        centroidMeters = demMeters;
      }
    }

    if (validCount === 0 || !Number.isFinite(minGroundY) || !Number.isFinite(maxGroundY)) {
      return {
        available: false,
        baseBottomY: 0,
        plinthAnchorY: 0,
        anchorElevationMeters: null,
        slopeReliefMeters: 0,
        largeSlopeRelief: false,
        centroidLat,
        centroidLon,
      };
    }

    const reliefMeters = Math.max(0, maxDemMeters - minDemMeters);
    const largeSlopeRelief = reliefMeters > MAX_CONSERVATIVE_SLOPE_RELIEF_METERS;
    const anchorY = centroidGroundY ?? (minGroundY + maxGroundY) * 0.5;

    let baseBottomY: number;
    let plinthAnchorY: number;
    if (!largeSlopeRelief) {
      baseBottomY = minGroundY - TERRAIN_GROUND_SEAT_EPSILON;
      plinthAnchorY = maxGroundY;
    } else {
      const halfSkirt = MAX_CONSERVATIVE_SLOPE_RELIEF_METERS * 0.5 * verticalScale;
      plinthAnchorY = Math.max(anchorY, minGroundY + halfSkirt);
      baseBottomY = plinthAnchorY - halfSkirt - TERRAIN_GROUND_SEAT_EPSILON;
    }

    return {
      available: true,
      baseBottomY,
      plinthAnchorY,
      anchorElevationMeters: centroidMeters ?? (minDemMeters + maxDemMeters) * 0.5,
      slopeReliefMeters: Number(reliefMeters.toFixed(2)),
      largeSlopeRelief,
      centroidLat,
      centroidLon,
    };
  }

  // Non-REAL fallback context (used in unit tests with procedural elevation)
  let minY = Infinity;
  let maxY = -Infinity;
  let centroidY = 0;
  for (let i = 0; i < samplePoints.length; i++) {
    const [lon, lat] = samplePoints[i];
    const y = ctx.sampleElevation(lat, lon);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (i === samplePoints.length - 1) centroidY = y;
  }
  const reliefWorld = Math.max(0, maxY - minY);
  const reliefMeters = verticalScale > 0 ? reliefWorld / verticalScale : 0;
  const largeSlopeRelief = reliefMeters > MAX_CONSERVATIVE_SLOPE_RELIEF_METERS;

  let baseBottomY: number;
  let plinthAnchorY: number;
  if (!largeSlopeRelief) {
    baseBottomY = minY - TERRAIN_GROUND_SEAT_EPSILON;
    plinthAnchorY = maxY;
  } else {
    const halfSkirt = MAX_CONSERVATIVE_SLOPE_RELIEF_METERS * 0.5 * verticalScale;
    plinthAnchorY = Math.max(centroidY, minY + halfSkirt);
    baseBottomY = plinthAnchorY - halfSkirt - TERRAIN_GROUND_SEAT_EPSILON;
  }

  return {
    available: true,
    baseBottomY,
    plinthAnchorY,
    anchorElevationMeters: null,
    slopeReliefMeters: Number(reliefMeters.toFixed(2)),
    largeSlopeRelief,
    centroidLat,
    centroidLon,
  };
}

function makeFootprintShape(rings: LonLatRing[], ctx: LayerBuilderContext): THREE.Shape | null {
  const toPath = (ring: LonLatRing): THREE.Path | null => {
    if (ring.length < 3) return null;
    const pts = ring.map(([lon, lat]) => ctx.geoTo3D(lat, lon, 0));
    const path = new THREE.Path();
    path.moveTo(pts[0].x, -pts[0].z);
    for (let i = 1; i < pts.length; i++) {
      path.lineTo(pts[i].x, -pts[i].z);
    }
    path.closePath();
    return path;
  };

  const extPath = toPath(rings[0]);
  if (!extPath) return null;

  const shape = new THREE.Shape(extPath.getPoints());
  for (const holeRing of rings.slice(1)) {
    const holePath = toPath(holeRing);
    if (holePath) {
      shape.holes.push(holePath);
    }
  }
  return shape;
}

interface BuildingBatchAccumulator {
  typology: BuildingTypology;
  config: BuildingTypologyConfig;
  positions: number[];
  normals: number[];
  colors: number[];
  baseYs: number[];
  heightDeltas: number[];
  triangleRanges: BuildingTriangleRange[];
}

function appendExtrusionToBatch(
  batch: BuildingBatchAccumulator,
  shape: THREE.Shape,
  groundProfile: BuildingGroundProfile,
  fullHeightWorld: number,
  heightScaleFactor: number,
  metadata: BuildingBatchFeatureMetadata,
): { verticesAdded: number; trianglesAdded: number } {
  const extrudedGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 1,
    bevelEnabled: false,
    curveSegments: 1,
  });

  try {
    // Shape points are laid out in (x, -z); rotateX(-PI/2) lifts +Z extrusion into +Y world space.
    extrudedGeo.rotateX(-Math.PI / 2);

    const posAttr = extrudedGeo.getAttribute("position");
    const normAttr = extrudedGeo.getAttribute("normal");
    if (!posAttr || !normAttr || posAttr.count < 3) {
      return { verticesAdded: 0, trianglesAdded: 0 };
    }

    const roofColor = new THREE.Color(batch.config.roofColor);
    const wallColor = new THREE.Color(batch.config.wallColor);

    const groups = extrudedGeo.groups.length
      ? extrudedGeo.groups
      : [{ start: 0, count: posAttr.count, materialIndex: 0 }];

    const startVertex = batch.positions.length / 3;
    const startTriangle = startVertex / 3;

    const pushVertex = (vIdx: number, col: THREE.Color) => {
      const vx = posAttr.getX(vIdx);
      const rawY = posAttr.getY(vIdx);
      const vz = posAttr.getZ(vIdx);

      const isTop = rawY > 0.5;
      const baseY = isTop ? groundProfile.plinthAnchorY : groundProfile.baseBottomY;
      const heightDelta = isTop ? fullHeightWorld : 0;
      const worldY = baseY + heightDelta * heightScaleFactor;

      batch.positions.push(vx, worldY, vz);
      batch.normals.push(normAttr.getX(vIdx), normAttr.getY(vIdx), normAttr.getZ(vIdx));
      batch.colors.push(col.r, col.g, col.b);
      batch.baseYs.push(baseY);
      batch.heightDeltas.push(heightDelta);
    };

    if (extrudedGeo.index) {
      const indexAttr = extrudedGeo.index;
      for (const group of groups) {
        const col = group.materialIndex === 0 ? roofColor : wallColor;
        const end = Math.min(indexAttr.count, group.start + group.count);
        for (let k = group.start; k < end; k++) {
          pushVertex(indexAttr.getX(k), col);
        }
      }
    } else {
      for (const group of groups) {
        const col = group.materialIndex === 0 ? roofColor : wallColor;
        const end = Math.min(posAttr.count, group.start + group.count);
        for (let vIdx = group.start; vIdx < end; vIdx++) {
          pushVertex(vIdx, col);
        }
      }
    }

    const endVertex = batch.positions.length / 3;
    const verticesAdded = endVertex - startVertex;
    const trianglesAdded = Math.floor(verticesAdded / 3);
    if (trianglesAdded > 0) {
      batch.triangleRanges.push({
        startTriangle,
        endTriangle: startTriangle + trianglesAdded - 1,
        metadata,
      });
    }
    return { verticesAdded, trianglesAdded };
  } finally {
    extrudedGeo.dispose();
  }
}

/**
 * Resolves a raycast `faceIndex` on a batched building mesh back to its exact source building metadata.
 */
export function resolveBuildingHitByFaceIndex(
  object: THREE.Object3D,
  faceIndex: number | undefined | null,
): BuildingBatchFeatureMetadata | null {
  if (typeof faceIndex !== "number" || !Number.isInteger(faceIndex) || faceIndex < 0) {
    return null;
  }
  const ranges = object.userData?.triangleRanges as BuildingTriangleRange[] | undefined;
  if (!Array.isArray(ranges) || ranges.length === 0) {
    return null;
  }

  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = ranges[mid];
    if (faceIndex < r.startTriangle) {
      hi = mid - 1;
    } else if (faceIndex > r.endTriangle) {
      lo = mid + 1;
    } else {
      return r.metadata;
    }
  }
  return null;
}

/**
 * Updates building heights in place for `2.5D` (`0.25`) vs `3D` (`1.0`) mode around each
 * building's terrain plinth anchor (`baseY + heightDelta * factor`), keeping terrain bases anchored.
 */
export function applyBuildingViewModeScale(
  buildingsRoot: THREE.Object3D | null | undefined,
  heightScaleFactor: number,
): number {
  if (!buildingsRoot) return 0;

  let updatedMeshes = 0;
  buildingsRoot.scale.set(1.0, 1.0, 1.0);

  buildingsRoot.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.userData?.isBatchedBuildings) {
      return;
    }
    const geo = child.geometry;
    if (!(geo instanceof THREE.BufferGeometry)) return;

    const posAttr = geo.getAttribute("position");
    const baseYAttr = geo.getAttribute("baseY");
    const deltaAttr = geo.getAttribute("heightDelta");
    if (!posAttr || !baseYAttr || !deltaAttr) return;

    for (let i = 0; i < posAttr.count; i++) {
      posAttr.setY(i, baseYAttr.getX(i) + deltaAttr.getX(i) * heightScaleFactor);
    }
    posAttr.needsUpdate = true;
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    child.userData.heightScaleFactor = heightScaleFactor;
    updatedMeshes++;
  });

  return updatedMeshes;
}

/**
 * Builds clipped, calibrated, terrain-grounded, batched OSM building extrusions (<=5 draw calls)
 * with preserved courtyard holes, exact per-building triangle-range metadata, and transparent height provenance.
 */
export function buildUrbanLayer(
  ctx: LayerBuilderContext,
  options: BuildUrbanLayerOptions = {},
): UrbanBuilderResult {
  const buildingsGroup = new THREE.Group();
  buildingsGroup.name = "Layer_Urban_Fabric";

  const bounds = options.bounds ?? getTerrainCanvasBounds();
  const verticalExaggeration = options.verticalExaggeration ?? getVerticalExaggeration();
  const heightScaleFactor = options.heightScaleFactor ?? VIEW_MODE_3D_HEIGHT_SCALE;

  const stats: UrbanBuilderStats = {
    inputFeatures: 0,
    validPolygonFeatures: 0,
    renderedPolygons: 0,
    clippedBoundaryPolygons: 0,
    clippedOutPolygons: 0,
    rejectedCoordinates: 0,
    degeneratePolygons: 0,
    preservedHoleCount: 0,
    unavailableDemPolygons: 0,
    highSlopeReliefFeatures: 0,
    rooftopTankMeshes: 0,
    drawCalls: 0,
    typologyBatchCounts: {
      RESIDENTIAL: 0,
      COMMERCIAL: 0,
      INDUSTRIAL: 0,
      INSTITUTIONAL: 0,
      RELIGIOUS: 0,
    },
    heightProvenanceCounts: {
      osm_height: 0,
      osm_levels_estimate: 0,
      typology_estimate: 0,
      generic_fallback: 0,
    },
    totalVertices: 0,
    totalTriangles: 0,
  };

  const batches = new Map<BuildingTypology, BuildingBatchAccumulator>();
  const ensureBatch = (config: BuildingTypologyConfig): BuildingBatchAccumulator => {
    const existing = batches.get(config.typology);
    if (existing) return existing;
    const created: BuildingBatchAccumulator = {
      typology: config.typology,
      config,
      positions: [],
      normals: [],
      colors: [],
      baseYs: [],
      heightDeltas: [],
      triangleRanges: [],
    };
    batches.set(config.typology, created);
    return created;
  };

  const features = ctx.buildingsDataset?.features ?? [];
  stats.inputFeatures = features.length;

  for (const feature of features) {
    if (
      !feature?.geometry ||
      (feature.geometry.type !== "Polygon" && feature.geometry.type !== "MultiPolygon")
    ) {
      continue;
    }
    stats.validPolygonFeatures++;

    const origProps = feature.properties.originalProperties || {};
    const config = classifyBuildingTypology(origProps);
    const resolvedHeight = resolveBuildingHeight(feature.properties, config);
    const fullHeightWorld = buildingHeightMetersToWorldUnits(
      resolvedHeight.heightMeters,
      verticalExaggeration,
    );

    const polygons =
      feature.geometry.type === "Polygon"
        ? [feature.geometry.coordinates]
        : feature.geometry.coordinates;

    for (const rawRings of polygons) {
      const clipped = clipPolygonToBounds(rawRings, bounds);
      stats.rejectedCoordinates += clipped.rejectedCoordinates;

      if (clipped.status === "degenerate") {
        stats.degeneratePolygons++;
        continue;
      }
      if (clipped.status === "outside") {
        stats.clippedOutPolygons++;
        continue;
      }
      if (clipped.status === "clipped") {
        stats.clippedBoundaryPolygons++;
      }

      const groundProfile = sampleBuildingGroundProfile(clipped.rings, ctx, verticalExaggeration);
      if (!groundProfile.available) {
        stats.unavailableDemPolygons++;
        continue;
      }

      const shape = makeFootprintShape(clipped.rings, ctx);
      if (!shape) {
        stats.degeneratePolygons++;
        continue;
      }

      if (groundProfile.largeSlopeRelief) {
        stats.highSlopeReliefFeatures++;
      }

      const featureId = String(feature.properties.featureId ?? `bldg_${stats.renderedPolygons}`);
      const demAlignmentNote = groundProfile.largeSlopeRelief
        ? `Copernicus GLO-30 DSM footprint relief is ${groundProfile.slopeReliefMeters} m (> ${MAX_CONSERVATIVE_SLOPE_RELIEF_METERS} m threshold); conservatively seated near footprint centroid without inventing surveyed plinth elevations.`
        : "Grounded to Copernicus GLO-30 DSM + rendered terrain triangle envelope (reflects DSM surface, not bare-earth DTM or surveyed plinth).";

      const metadata: BuildingBatchFeatureMetadata = {
        featureId,
        name: feature.properties.name,
        building: feature.properties.building,
        typology: config.typology,
        typologyLabel: config.label,
        heightMeters: Number(resolvedHeight.heightMeters.toFixed(2)),
        heightWorldUnits: Number(fullHeightWorld.toFixed(4)),
        heightProvenance: resolvedHeight.provenance,
        heightProvenanceLabel: resolvedHeight.provenanceLabel,
        heightAssumptionNote: resolvedHeight.assumptionNote,
        isHeightEstimated: resolvedHeight.isEstimated,
        levels: resolvedHeight.parsedLevels,
        groundElevationMeters:
          groundProfile.anchorElevationMeters !== null
            ? Number(groundProfile.anchorElevationMeters.toFixed(1))
            : null,
        slopeReliefMeters: groundProfile.slopeReliefMeters,
        largeSlopeRelief: groundProfile.largeSlopeRelief,
        demAlignmentNote,
        centroidLat: groundProfile.centroidLat,
        centroidLon: groundProfile.centroidLon,
        source: "OpenStreetMap",
        sourceType: "OPEN_DATA",
        originalProperties: origProps,
      };

      const batch = ensureBatch(config);
      const added = appendExtrusionToBatch(
        batch,
        shape,
        groundProfile,
        fullHeightWorld,
        heightScaleFactor,
        metadata,
      );

      if (added.trianglesAdded > 0) {
        stats.renderedPolygons++;
        stats.preservedHoleCount += Math.max(0, clipped.rings.length - 1);
        stats.typologyBatchCounts[config.typology]++;
        stats.heightProvenanceCounts[resolvedHeight.provenance]++;
        stats.totalVertices += added.verticesAdded;
        stats.totalTriangles += added.trianglesAdded;
      }
    }
  }

  for (const batch of batches.values()) {
    if (batch.positions.length === 0) continue;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(batch.positions, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(batch.normals, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(batch.colors, 3));
    geo.setAttribute("baseY", new THREE.Float32BufferAttribute(batch.baseYs, 1));
    geo.setAttribute("heightDelta", new THREE.Float32BufferAttribute(batch.heightDeltas, 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.62,
      metalness: batch.typology === "INDUSTRIAL" ? 0.22 : 0.05,
      transparent: false,
      opacity: 1.0,
    });
    mat.userData = {
      baseTransparent: false,
      baseOpacity: 1.0,
      typology: batch.typology,
    };

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `OSM_Buildings_${batch.typology}_Batch`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = {
      type: "building",
      source: "OpenStreetMap",
      sourceType: "OPEN_DATA",
      isGisFeature: true,
      isBatchedBuildings: true,
      typology: batch.typology,
      typologyLabel: batch.config.label,
      heightScaleFactor,
      triangleRanges: batch.triangleRanges,
    };

    buildingsGroup.add(mesh);
    ctx.interactiveObjects.push(mesh);
    stats.drawCalls++;
  }

  return {
    buildingsGroup,
    featureCount: stats.renderedPolygons,
    stats,
  };
}
