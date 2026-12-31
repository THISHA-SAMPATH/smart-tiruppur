import { computeGroundwaterRiskCategory } from "../groundwater/firka-registry";
import { FLOOD_SCENARIOS, runFloodAnalysisPipeline } from "@/lib/flood/engine";
import { detectComplaintHotspots, calculateDistanceMeters } from "@/lib/citizen/engine";
import { ENVIRONMENTAL_SENSOR_REGISTRY } from "@/lib/digital-twin/sensors";
import { INDUSTRIAL_OUTFALLS, INDUSTRIAL_UNITS_GEO } from "@/lib/digital-twin/industrial";
import type { BuildingDatasetCountSummary } from "@/lib/digital-twin/urban";
import {
  BuildingExposureIndicator,
  ComplaintInputSource,
  ObservedSensorReading,
  SpatialMetrics,
  SteriCalculationOptions,
  SteriComponentProvenance,
  SteriComponentScores,
  SteriScenarioInput,
} from "./types";

export const WATER_QUALITY_ASSUMPTIONS = {
  ecBaselineUsCm: 1500,
  ecHighRiskUsCm: 4000,
  neutralPh: 7,
  phDeviationAtFullRisk: 2,
  turbidityAtFullRisk: 100,
  lowFlowReference: 160,
} as const;

export const DEFAULT_DYNAMIC_SCENARIO: Required<SteriScenarioInput> = {
  floodPreset: "BASELINE",
  rainfallPctChange: 0,
  industrialLoadPctChange: 0,
  pollutionLoadPctChange: 0,
  groundwaterExtractionPctChange: 0,
};

/** Applies optional API/UI scenario fields without allowing `undefined` to erase defaults. */
export function resolveDynamicScenario(scenarioInput?: SteriScenarioInput): Required<SteriScenarioInput> {
  return {
    floodPreset: scenarioInput?.floodPreset ?? DEFAULT_DYNAMIC_SCENARIO.floodPreset,
    rainfallPctChange: scenarioInput?.rainfallPctChange ?? DEFAULT_DYNAMIC_SCENARIO.rainfallPctChange,
    industrialLoadPctChange: scenarioInput?.industrialLoadPctChange ?? DEFAULT_DYNAMIC_SCENARIO.industrialLoadPctChange,
    pollutionLoadPctChange: scenarioInput?.pollutionLoadPctChange ?? DEFAULT_DYNAMIC_SCENARIO.pollutionLoadPctChange,
    groundwaterExtractionPctChange: scenarioInput?.groundwaterExtractionPctChange ?? DEFAULT_DYNAMIC_SCENARIO.groundwaterExtractionPctChange,
  };
}

// FIRKA stages follow the CGWB registry. Stages for the four non-FIRKA sectors are
// illustrative placeholders with no documented source.
export interface SteriSectorDefinition {
  id: string;
  name: string;
  type: "firka" | "industrial_sector" | "sub_basin";
  lat: number;
  lon: number;
  areaKm2: number;
  groundwaterStagePct: number;
  elevationMetersASL: number;
}

export interface SteriComplaintPoint { latitude: number; longitude: number; }

export const STERI_SECTORS: SteriSectorDefinition[] = [
  { id: "angeripalayam", name: "Angeripalayam Fabric Processing Sector", type: "industrial_sector", lat: 11.142, lon: 77.331, areaKm2: 14.2, groundwaterStagePct: 104, elevationMetersASL: 298 },
  { id: "kasipalayam", name: "Kasipalayam Noyyal Urban Exit Sector", type: "sub_basin", lat: 11.119, lon: 77.395, areaKm2: 18.5, groundwaterStagePct: 118, elevationMetersASL: 290 },
  { id: "firka_south", name: "Tiruppur South FIRKA", type: "firka", lat: 11.082, lon: 77.355, areaKm2: 32.8, groundwaterStagePct: 97.53, elevationMetersASL: 305 },
  { id: "firka_north", name: "Tiruppur North FIRKA", type: "firka", lat: 11.132, lon: 77.345, areaKm2: 28.4, groundwaterStagePct: 60.49, elevationMetersASL: 318 },
  { id: "arulpuram", name: "Arulpuram CETP Dyeing Hub", type: "industrial_sector", lat: 11.0835, lon: 77.321, areaKm2: 12, groundwaterStagePct: 82, elevationMetersASL: 312 },
  { id: "mangalam", name: "Mangalam Noyyal Upstream Sector", type: "sub_basin", lat: 11.1065, lon: 77.26, areaKm2: 24.1, groundwaterStagePct: 68, elevationMetersASL: 308 },
];

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const sectorRadiusMeters = (areaKm2: number) => Math.sqrt(areaKm2 / Math.PI) * 1000;

interface ValidatedObservedSensor {
  sensor_id: string;
  name: string;
  lat: number;
  lon: number;
  ph: number;
  ec: number;
  turbidity: number;
  flow: number;
  confidence: number | null;
}

function getValidatedObservedSensors(raw?: ObservedSensorReading[]): ValidatedObservedSensor[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (s): s is ValidatedObservedSensor =>
      Boolean(s) &&
      Number.isFinite(s.lat) &&
      Number.isFinite(s.lon) &&
      typeof s.ph === "number" &&
      Number.isFinite(s.ph) &&
      typeof s.ec === "number" &&
      Number.isFinite(s.ec) &&
      typeof s.turbidity === "number" &&
      Number.isFinite(s.turbidity) &&
      typeof s.flow === "number" &&
      Number.isFinite(s.flow),
  );
}

function nearestFromList<T extends { lat: number; lon: number }>(
  sector: SteriSectorDefinition,
  sensors: T[],
): T {
  return sensors.reduce((nearest, sensor) =>
    calculateDistanceMeters(sector.lat, sector.lon, sensor.lat, sensor.lon) <
    calculateDistanceMeters(sector.lat, sector.lon, nearest.lat, nearest.lon)
      ? sensor
      : nearest,
  );
}

const groundwaterCategoryScore: Record<string, number> = { Safe: 0.2, "Semi Critical": 0.45, Critical: 0.7, "Over Exploited": 0.9 };

function buildingExposure(
  sector: SteriSectorDefinition,
  buildingSummary?: BuildingDatasetCountSummary | null,
): BuildingExposureIndicator {
  const sectorCount = buildingSummary?.sectorAnalysisFootprintCounts?.[sector.id];
  const hasCount = typeof sectorCount === "number" && Number.isFinite(sectorCount);
  return {
    label: "OSM building exposure indicator",
    buildingCount: hasCount ? sectorCount : null,
    methodology: buildingSummary
      ? `Counts centroids from the deduplicated mapped OSM polygon dataset (${buildingSummary.deduplicatedFootprintCount} footprints from ${buildingSummary.rawSourceFeatureCount} raw source features across local extracts) inside the equivalent-area circular analysis footprint for this sector.`
      : "Building GeoJSON pipeline summary not supplied to calculator; sector-level mapped footprint count is unavailable (fail-closed, no static count substituted).",
    sourceType: hasCount ? "DERIVED" : "UNAVAILABLE",
    countStageLabel: hasCount
      ? "Deduplicated OSM footprints in circular sector analysis radius (partial Tiruppur coverage)"
      : "Unavailable (building GeoJSON pipeline summary not supplied)",
    rawSourceFeatureCount: buildingSummary?.rawSourceFeatureCount ?? null,
    validPolygonFeatureCount: buildingSummary?.validPolygonFeatureCount ?? null,
    deduplicatedDatasetCount: buildingSummary?.deduplicatedFootprintCount ?? null,
    inCanvasFootprintCount: buildingSummary?.inCanvasFootprintCount ?? null,
    limitation:
      "OSM community mapped open-data geometry with incomplete Tiruppur city coverage — not municipal engineering survey records, occupancy, population, structural damage, or flood exposure.",
  };
}

export function calculateDynamicSectorInputs(
  sector: SteriSectorDefinition,
  scenarioInput?: SteriScenarioInput,
  realComplaintPoints?: SteriComplaintPoint[],
  options: SteriCalculationOptions = {},
) {
  const scenario = resolveDynamicScenario(scenarioInput);
  const allowSynthetic = options.allowSyntheticInputs === true;
  const allowDemoComplaints = options.allowDemoComplaints === true;
  const observedSensors = getValidatedObservedSensors(options.observedSensors);
  const hasObservedSensors = observedSensors.length > 0;
  const loadMultiplier = Math.max(0, 1 + scenario.industrialLoadPctChange / 100);
  const pollutionMultiplier = Math.max(0, 1 + scenario.pollutionLoadPctChange / 100);
  const radius = sectorRadiusMeters(sector.areaKm2);

  // 1. Water Quality & Pollution (fail closed unless verified observedSensors exist or synthetic opt-in is explicitly enabled)
  const activeStation = hasObservedSensors
    ? nearestFromList(sector, observedSensors)
    : allowSynthetic
      ? nearestFromList(sector, ENVIRONMENTAL_SENSOR_REGISTRY)
      : null;

  let waterQuality: number | null = null;
  let waterQualityProv: SteriComponentProvenance;
  if (hasObservedSensors && activeStation) {
    const ec = clamp((activeStation.ec - WATER_QUALITY_ASSUMPTIONS.ecBaselineUsCm) / (WATER_QUALITY_ASSUMPTIONS.ecHighRiskUsCm - WATER_QUALITY_ASSUMPTIONS.ecBaselineUsCm));
    const ph = clamp(Math.abs(activeStation.ph - WATER_QUALITY_ASSUMPTIONS.neutralPh) / WATER_QUALITY_ASSUMPTIONS.phDeviationAtFullRisk);
    const turbidity = clamp(activeStation.turbidity / WATER_QUALITY_ASSUMPTIONS.turbidityAtFullRisk);
    const lowFlow = clamp((WATER_QUALITY_ASSUMPTIONS.lowFlowReference - activeStation.flow) / WATER_QUALITY_ASSUMPTIONS.lowFlowReference);
    waterQuality = Number((0.45 * ec + 0.2 * ph + 0.2 * turbidity + 0.15 * lowFlow).toFixed(3));
    waterQualityProv = {
      sourceType: "MEASURED",
      inputProvenance: "VERIFIED_OBSERVATIONS",
      measurementAvailability: "AVAILABLE",
      sourceDescription: `Measured water-quality risk from verified ${activeStation.name} observations (pH, EC, turbidity, flow).`,
      assumptions: [`EC ${WATER_QUALITY_ASSUMPTIONS.ecBaselineUsCm}–${WATER_QUALITY_ASSUMPTIONS.ecHighRiskUsCm} µS/cm; pH deviation ${WATER_QUALITY_ASSUMPTIONS.phDeviationAtFullRisk}; turbidity ${WATER_QUALITY_ASSUMPTIONS.turbidityAtFullRisk}; low-flow reference ${WATER_QUALITY_ASSUMPTIONS.lowFlowReference}.`],
    };
  } else if (allowSynthetic && activeStation) {
    const ec = clamp((activeStation.ec - WATER_QUALITY_ASSUMPTIONS.ecBaselineUsCm) / (WATER_QUALITY_ASSUMPTIONS.ecHighRiskUsCm - WATER_QUALITY_ASSUMPTIONS.ecBaselineUsCm));
    const ph = clamp(Math.abs(activeStation.ph - WATER_QUALITY_ASSUMPTIONS.neutralPh) / WATER_QUALITY_ASSUMPTIONS.phDeviationAtFullRisk);
    const turbidity = clamp(activeStation.turbidity / WATER_QUALITY_ASSUMPTIONS.turbidityAtFullRisk);
    const lowFlow = clamp((WATER_QUALITY_ASSUMPTIONS.lowFlowReference - activeStation.flow) / WATER_QUALITY_ASSUMPTIONS.lowFlowReference);
    waterQuality = Number((0.45 * ec + 0.2 * ph + 0.2 * turbidity + 0.15 * lowFlow).toFixed(3));
    waterQualityProv = {
      sourceType: "SIMULATED",
      inputProvenance: "SYNTHETIC_DEMO",
      measurementAvailability: "UNAVAILABLE",
      sourceDescription: `Simulated water-quality demonstration input from synthetic ${activeStation.name} registry values (explicit scenario/demo opt-in; not observed telemetry).`,
      assumptions: [`EC ${WATER_QUALITY_ASSUMPTIONS.ecBaselineUsCm}–${WATER_QUALITY_ASSUMPTIONS.ecHighRiskUsCm} µS/cm; pH deviation ${WATER_QUALITY_ASSUMPTIONS.phDeviationAtFullRisk}; turbidity ${WATER_QUALITY_ASSUMPTIONS.turbidityAtFullRisk}; low-flow reference ${WATER_QUALITY_ASSUMPTIONS.lowFlowReference}.`, "Uses synthetic demonstration sensor constants, not physical station measurements."],
      fallback: "Explicit synthetic demonstration sensor registry association.",
    };
  } else {
    waterQualityProv = {
      sourceType: "UNAVAILABLE",
      inputProvenance: "UNAVAILABLE",
      measurementAvailability: "UNAVAILABLE",
      sourceDescription: "Unavailable — no verified TNPCB water-quality measurements supplied (TNPCB station metadata contains null parameters; synthetic sensor registry is isolated).",
      assumptions: ["Fail-closed: synthetic ENVIRONMENTAL_SENSOR_REGISTRY values are excluded unless explicit demonstration/scenario opt-in is enabled."],
      fallback: "Component returned as UNAVAILABLE (null).",
    };
  }

  let pollution: number | null = null;
  let pollutionProv: SteriComponentProvenance;
  let industrialPressure: number | null = null;
  let industrialProv: SteriComponentProvenance;
  let industrialUnitCount: number | null = null;

  if (allowSynthetic && activeStation) {
    const maxSourceStrength = Math.max(...INDUSTRIAL_OUTFALLS.map((outfall) => outfall.flow_rate * outfall.concentration));
    const sourceInfluence = INDUSTRIAL_OUTFALLS.reduce((total, outfall) => {
      const sourceStrength = (outfall.flow_rate * outfall.concentration) / maxSourceStrength;
      const sensorDistance = calculateDistanceMeters(activeStation.lat, activeStation.lon, outfall.lat, outfall.lon);
      return total + sourceStrength * Math.exp(-sensorDistance / 8000);
    }, 0);
    pollution = clamp(sourceInfluence * loadMultiplier * pollutionMultiplier);
    pollutionProv = {
      sourceType: "SIMULATED",
      inputProvenance: "SYNTHETIC_DEMO",
      measurementAvailability: "UNAVAILABLE",
      sourceDescription: "Relative simulated outfall source influence aggregated at associated demonstration sensor (explicit scenario/demo opt-in).",
      scenario: `Industrial ${scenario.industrialLoadPctChange >= 0 ? "+" : ""}${scenario.industrialLoadPctChange}%, pollution ${scenario.pollutionLoadPctChange >= 0 ? "+" : ""}${scenario.pollutionLoadPctChange}%`,
      assumptions: ["Synthetic outfall strength = simulated flow × synthetic dye indicator.", "Distance-decay is a relative demonstration proxy, not calibrated effluent dispersion."],
      fallback: "Explicit synthetic demonstration opt-in using synthetic outfalls.",
    };

    const nearbyUnits = INDUSTRIAL_UNITS_GEO.map((unit) => ({ unit, distance: calculateDistanceMeters(sector.lat, sector.lon, unit.lat, unit.lon) }));
    const industrialRaw = nearbyUnits.reduce((total, item) => total + (item.distance <= radius ? 1 : Math.exp(-(item.distance - radius) / 5000) * 0.25) * (item.unit.flow / 210), 0) * loadMultiplier;
    const allIndustrialRaw = STERI_SECTORS.map((other) => {
      const otherRadius = sectorRadiusMeters(other.areaKm2);
      return INDUSTRIAL_UNITS_GEO.reduce((total, unit) => {
        const distance = calculateDistanceMeters(other.lat, other.lon, unit.lat, unit.lon);
        return total + (distance <= otherRadius ? 1 : Math.exp(-(distance - otherRadius) / 5000) * 0.25) * (unit.flow / 210);
      }, 0);
    });
    industrialPressure = clamp(industrialRaw / Math.max(...allIndustrialRaw, 1));
    industrialUnitCount = nearbyUnits.filter((item) => item.distance <= radius).length;
    industrialProv = {
      sourceType: "SIMULATED",
      inputProvenance: "SYNTHETIC_DEMO",
      measurementAvailability: "UNAVAILABLE",
      sourceDescription: "Relative simulated industrial pressure from the 12 synthetic demo units, flow proxies, and sector proximity (explicit scenario/demo opt-in).",
      scenario: `Industrial load ${scenario.industrialLoadPctChange >= 0 ? "+" : ""}${scenario.industrialLoadPctChange}%`,
      assumptions: ["Sector footprint is an equivalent-area circle.", "Unit flow is a simulated demonstration strength, not an official factory registry or OCEMS record."],
    };
  } else {
    pollutionProv = {
      sourceType: "UNAVAILABLE",
      inputProvenance: "UNAVAILABLE",
      measurementAvailability: "UNAVAILABLE",
      sourceDescription: "Unavailable — observed effluent discharge measurements and routed telemetry are unavailable (synthetic outfalls require explicit demonstration opt-in).",
      assumptions: ["Fail-closed: synthetic INDUSTRIAL_OUTFALLS are isolated unless allowSyntheticInputs is explicitly enabled."],
      fallback: "Component returned as UNAVAILABLE (null).",
    };
    industrialProv = {
      sourceType: "UNAVAILABLE",
      inputProvenance: "UNAVAILABLE",
      measurementAvailability: "UNAVAILABLE",
      sourceDescription: "Unavailable — official facility loading and OCEMS compliance measurements are unavailable (synthetic 12 demo units require explicit demonstration opt-in).",
      assumptions: ["Fail-closed: synthetic INDUSTRIAL_UNITS_GEO are isolated unless allowSyntheticInputs is explicitly enabled."],
      fallback: "Component returned as UNAVAILABLE (null).",
    };
  }

  // 2. Flood & Groundwater (non-sensor components)
  const floodZone = runFloodAnalysisPipeline(scenario.floodPreset).affectedZones.find((zone) => zone.zoneId === sector.id);
  const flood = floodZone
    ? clamp(floodZone.floodRiskScore * Math.max(0, 1 + scenario.rainfallPctChange / 100))
    : null;
  const adjustedStage = sector.groundwaterStagePct * Math.max(0, 1 + scenario.groundwaterExtractionPctChange / 100);
  const groundwater = groundwaterCategoryScore[computeGroundwaterRiskCategory(adjustedStage)];

  // 3. Complaint Intensity (never silently falls back to DEMO_GEOSPATIAL_COMPLAINTS when realComplaintPoints is empty)
  const hasRealComplaints = Array.isArray(realComplaintPoints) && realComplaintPoints.length > 0;
  let complaintIntensity: number | null = null;
  let complaintCount: number | null = null;
  let complaintInputSource: ComplaintInputSource = "UNAVAILABLE";
  let complaintProv: SteriComponentProvenance;

  if (hasRealComplaints) {
    const complaintPoints = realComplaintPoints;
    complaintCount = complaintPoints.filter((complaint) => calculateDistanceMeters(sector.lat, sector.lon, complaint.latitude, complaint.longitude) <= radius).length;
    const allComplaintCounts = STERI_SECTORS.map((other) => complaintPoints.filter((complaint) => calculateDistanceMeters(other.lat, other.lon, complaint.latitude, complaint.longitude) <= sectorRadiusMeters(other.areaKm2)).length);
    complaintIntensity = clamp(complaintCount / Math.max(...allComplaintCounts, 1));
    complaintInputSource = "PERSISTED_REPORTS";
    complaintProv = {
      sourceType: "DERIVED",
      inputProvenance: "PERSISTED_REPORTS",
      measurementAvailability: "PARTIAL",
      sourceDescription: "Persisted geocoded citizen reports aggregated within the sector analysis footprint.",
      assumptions: ["Sector footprint is an equivalent-area circle."],
    };
  } else if (allowDemoComplaints) {
    const demoPoints = detectComplaintHotspots(undefined, 500, { allowDemoData: true }).flatMap((hotspot) => hotspot.complaints);
    complaintCount = demoPoints.filter((complaint) => calculateDistanceMeters(sector.lat, sector.lon, complaint.latitude, complaint.longitude) <= radius).length;
    const allComplaintCounts = STERI_SECTORS.map((other) => demoPoints.filter((complaint) => calculateDistanceMeters(other.lat, other.lon, complaint.latitude, complaint.longitude) <= sectorRadiusMeters(other.areaKm2)).length);
    complaintIntensity = clamp(complaintCount / Math.max(...allComplaintCounts, 1));
    complaintInputSource = "DEMO_HOTSPOTS";
    complaintProv = {
      sourceType: "SIMULATED",
      inputProvenance: "SYNTHETIC_DEMO",
      measurementAvailability: "UNAVAILABLE",
      sourceDescription: "Seeded demonstration complaint hotspots aggregated within the sector analysis footprint (explicit demo opt-in; not real citizen reports).",
      assumptions: ["Sector footprint is an equivalent-area circle.", "Uses DEMO_GEOSPATIAL_COMPLAINTS rather than verified persisted grievances."],
      fallback: "Explicit demonstration complaint dataset opt-in.",
    };
  } else {
    complaintProv = {
      sourceType: "UNAVAILABLE",
      inputProvenance: "UNAVAILABLE",
      measurementAvailability: "UNAVAILABLE",
      sourceDescription: "Unavailable — no persisted geocoded citizen complaints supplied; synthetic DEMO_GEOSPATIAL_COMPLAINTS fallback is disabled.",
      assumptions: ["Empty real complaint data never silently triggers demo complaint scoring."],
      fallback: "Component returned as UNAVAILABLE (null).",
    };
  }

  const componentScores: SteriComponentScores = { pollution, waterQuality, flood, groundwater, industrialPressure, complaintIntensity };
  const componentProvenance: Record<keyof SteriComponentScores, SteriComponentProvenance> = {
    pollution: pollutionProv,
    waterQuality: waterQualityProv,
    flood:
      flood !== null
        ? {
            sourceType: "MODELLED",
            inputProvenance: "STATIC_ESTIMATED_PARAMS",
            measurementAvailability: "UNAVAILABLE",
            sourceDescription: "Modelled flood-engine sector score from static estimated sector elevation, slope, and river-distance parameters (no raster DEM sampled).",
            scenario: `${scenario.floodPreset}: ${FLOOD_SCENARIOS[scenario.floodPreset].description}`,
            assumptions: ["Rainfall percentage scales the modelled sector flood score.", "Underlying flood-engine elevation, slope, and river-distance inputs are predefined estimated constants, not raster DEM measurements."],
          }
        : {
            sourceType: "UNAVAILABLE",
            inputProvenance: "UNAVAILABLE",
            measurementAvailability: "UNAVAILABLE",
            sourceDescription: "Unavailable — no matching flood-engine sector exists for this sector identifier.",
            assumptions: ["Fail-closed: missing flood zone returns null instead of coercing to zero."],
            fallback: "Component returned as UNAVAILABLE (null).",
          },
    groundwater: {
      sourceType: "DERIVED",
      inputProvenance: "HISTORICAL_ASSESSMENT",
      measurementAvailability: "UNAVAILABLE",
      sourceDescription: "Existing groundwater assessment category mapping represented by sector baseline stage metadata.",
      scenario: `Extraction ${scenario.groundwaterExtractionPctChange >= 0 ? "+" : ""}${scenario.groundwaterExtractionPctChange}%`,
      assumptions: ["Safe=0.20, Semi Critical=0.45, Critical=0.70, Over Exploited=0.90.", "The local calculator does not fetch new groundwater observations."],
    },
    industrialPressure: industrialProv,
    complaintIntensity: complaintProv,
  };

  const metrics: SpatialMetrics = {
    activeSensors: hasObservedSensors ? observedSensors.length : allowSynthetic ? 1 : 0,
    industrialUnits: industrialUnitCount,
    groundwaterStagePct: Number(adjustedStage.toFixed(1)),
    recentComplaints: complaintCount,
    noyyalProximityMeters: activeStation ? Math.round(calculateDistanceMeters(sector.lat, sector.lon, activeStation.lat, activeStation.lon)) : null,
    elevationMetersASL: sector.elevationMetersASL,
  };

  // Never fabricate numeric confidence from synthetic sensor constants; only pass validated observed confidence if present.
  const observedConfidence =
    hasObservedSensors && !allowSynthetic && typeof activeStation?.confidence === "number" && Number.isFinite(activeStation.confidence)
      ? activeStation.confidence
      : null;

  return {
    componentScores,
    componentProvenance,
    metrics,
    buildingExposure: buildingExposure(sector, options.buildingSummary),
    confidence: observedConfidence,
    hasSyntheticInputs: allowSynthetic || complaintInputSource === "DEMO_HOTSPOTS",
    hasMeasuredSensorInputs: hasObservedSensors,
    hasObservedComplaints: hasRealComplaints,
    complaintInputSource,
  };
}
