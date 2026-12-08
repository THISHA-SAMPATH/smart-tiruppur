import {
  FloodScenarioPreset,
  FloodScenarioConfig,
  FloodAnalysisOptions,
  FloodAnalysisResult,
  AffectedZoneRisk,
} from "./types";
import { buildCanonicalProvenance } from "../provenance/adapters";

export const FLOOD_SCENARIOS: Record<FloodScenarioPreset, FloodScenarioConfig> = {
  BASELINE: {
    preset: "BASELINE",
    rainfallMmDay: 0,
    rainfallDurationHours: 0,
    riverFlowM3s: 10,
    description: "Dry weather baseline conditions with routine Noyyal baseflow.",
  },
  MODERATE_RAIN: {
    preset: "MODERATE_RAIN",
    rainfallMmDay: 50,
    rainfallDurationHours: 6,
    riverFlowM3s: 35,
    description: "Moderate monsoon shower causing localized stormwater runoff.",
  },
  HEAVY_RAIN: {
    preset: "HEAVY_RAIN",
    rainfallMmDay: 150,
    rainfallDurationHours: 12,
    riverFlowM3s: 85,
    description: "Heavy monsoonal downpour with elevation trough accumulation.",
  },
  EXTREME_RAIN: {
    preset: "EXTREME_RAIN",
    rainfallMmDay: 250,
    rainfallDurationHours: 24,
    riverFlowM3s: 160,
    description: "Severe monsoonal inundation event triggering riverbank overtopping.",
  },
};

/**
 * Runs the sector-level multi-criteria flood-risk screening calculation:
 * static estimated sector parameters (elevation, slope, river distance) + rainfall preset -> relative accumulation & risk score.
 */
export function runFloodAnalysisPipeline(
  preset: FloodScenarioPreset = "HEAVY_RAIN",
  options: FloodAnalysisOptions = {},
): FloodAnalysisResult {
  const scenario = FLOOD_SCENARIOS[preset];

  // Static estimated sector parameters (hardcoded profile assumptions, not sampled from raster DEM or GIS layers)
  const baseSectors = [
    {
      id: "kasipalayam",
      name: "Kasipalayam Noyyal Exit Trough",
      elev: 290,
      slope: 0.8,
      riverDist: 45,
      infra: ["Kasipalayam Bridge Telemetry", "Kasipalayam Market Access Road", "Drain Segment D-183"],
      segments: ["Segment D-183", "Segment D-184"],
    },
    {
      id: "angeripalayam",
      name: "Angeripalayam Fabric Sector Slope",
      elev: 298,
      slope: 1.8,
      riverDist: 120,
      infra: ["Angeripalayam Bridge Approach", "Unit 007 Effluent Drain"],
      segments: ["Segment D-112"],
    },
    {
      id: "firka_south",
      name: "Tiruppur South Plain",
      elev: 305,
      slope: 2.2,
      riverDist: 450,
      infra: ["Nallur Road Drainage Line", "Piezometer Station #TN-TPR-08"],
      segments: ["Segment D-095"],
    },
    {
      id: "firka_north",
      name: "Tiruppur North Foothills",
      elev: 318,
      slope: 3.5,
      riverDist: 620,
      infra: ["North Tiruppur Primary Storm Drain"],
      segments: ["Segment D-042"],
    },
    {
      id: "arulpuram",
      name: "Arulpuram CETP Industrial Sector",
      elev: 312,
      slope: 2.5,
      riverDist: 800,
      infra: ["Arulpuram CETP Storm Canal"],
      segments: ["Segment D-088"],
    },
    {
      id: "mangalam",
      name: "Mangalam Upstream Floodplain",
      elev: 308,
      slope: 1.2,
      riverDist: 20,
      infra: ["Mangalam Bridge Telemetry Station", "Upstream Agricultural Channel"],
      segments: ["Segment D-012"],
    },
  ];

  const affectedZones: AffectedZoneRisk[] = baseSectors.map((sec) => {
    // Terrain-based Accumulation Estimation Formula:
    // Low elevation (< 300m) + low slope (< 1.5 deg) + river proximity (< 100m) + rainfall
    const elevDepressionFactor = Math.max(0, (315 - sec.elev) / 25);
    const riverProximityFactor = Math.max(0, (500 - sec.riverDist) / 500);
    const rainFactor = scenario.rainfallMmDay / 250;

    const accumDepth = Number(
      (elevDepressionFactor * 0.8 + riverProximityFactor * 0.6) * rainFactor * 1.8
    ).toFixed(2);

    const depthNum = parseFloat(accumDepth);
    const score = Number(Math.min(1.0, depthNum / 1.5).toFixed(2));

    let riskCategory: "LOW" | "MODERATE" | "HIGH" | "VERY HIGH" | "CRITICAL" = "LOW";
    if (score >= 0.80) riskCategory = "CRITICAL";
    else if (score >= 0.60) riskCategory = "VERY HIGH";
    else if (score >= 0.40) riskCategory = "HIGH";
    else if (score >= 0.20) riskCategory = "MODERATE";

    const rawCount = options.citizenComplaintCountsByZone?.[sec.id];
    const hasObservedComplaintCount =
      typeof rawCount === "number" && Number.isFinite(rawCount) && rawCount >= 0;

    return {
      zoneId: sec.id,
      zoneName: sec.name,
      elevationMetersASL: sec.elev,
      slopeDegrees: sec.slope,
      riverProximityMeters: sec.riverDist,
      accumulationDepthMeters: depthNum,
      floodRiskScore: score,
      riskCategory,
      estimatedAffectedInfrastructure: sec.infra,
      nearbyCitizenComplaintsCount: hasObservedComplaintCount ? rawCount : null,
      observedComplaintsProvenance: hasObservedComplaintCount ? "DERIVED" : "UNAVAILABLE",
      inspectionSegmentsRequired: sec.segments,
    };
  });

  const maxDepth = Math.max(...affectedZones.map((z) => z.accumulationDepthMeters));
  const highRiskCount = affectedZones.filter((z) => z.floodRiskScore >= 0.6).length;

  const methodologyProvenance = {
    outputProvenance: "MODELLED" as const,
    parameterProvenance: "ESTIMATED" as const,
    rasterDemProvenance: "UNAVAILABLE" as const,
    elevationInputSource: "STATIC_SECTOR_PARAMETERS" as const,
    demResolutionMeters: null,
    demDatasetStatus:
      "Unavailable in flood engine — no raster DEM grid is loaded or sampled; predefined estimated sector elevation constants are used instead.",
    riverGeometrySource:
      "Estimated static sector-to-river distance constants (OpenStreetMap Noyyal GIS geometry is not parsed by this calculation)",
    drainageNetworkSource:
      "Static placeholder segment labels only (no municipal stormwater drainage GIS registry is loaded or evaluated)",
    disclaimer:
      "Modelled screening output calculated from predefined estimated sector parameters (elevation, slope, and river-distance constants) and scenario rainfall assumptions. Raster DEM sampling, hydrometric flow measurements, and verified municipal drainage GIS are unavailable to this calculation; it is not a physically validated 2D hydrodynamic simulation.",
  };

  return {
    scenario,
    modelType: "Terrain-based flood risk estimation",
    modelDescription:
      "Modelled multi-criteria sector flood-risk screening derived from static estimated sector elevation, slope, and river-distance parameters under rainfall scenarios (no raster DEM grid is sampled).",
    citywideMaxAccumulationMeters: maxDepth,
    highRiskZonesCount: highRiskCount,
    affectedZones,
    methodologyProvenance,
    canonicalProvenance: buildCanonicalProvenance({
      outputProvenance: "MODELLED",
      inputProvenance: "STATIC_ESTIMATED_PARAMS",
      measurementAvailability: "UNAVAILABLE",
      sources: [
        {
          name: "Predefined static Tiruppur sector profile parameters (elevation, slope, river distance)",
          authority: null,
          datasetStage: "static_sector_parameters",
          spatialResolutionMeters: null,
          observedAt: null,
          hasTelemetryReadings: false,
          caveats: [
            "No raster DEM grid (Copernicus GLO-30) is sampled by this engine.",
            "No measured rainfall gauge, river discharge gauge, or municipal drainage GIS is consumed.",
          ],
        },
        {
          name: `Hypothetical rainfall scenario preset (${scenario.preset}: ${scenario.rainfallMmDay} mm/day)`,
          authority: null,
          datasetStage: "scenario_preset",
          hasTelemetryReadings: false,
        },
      ],
      methodology: {
        name: "Terrain-based flood risk estimation",
        version: null,
        isValidatedAgainstObservations: false,
        assumptions: [
          "Uses fixed depression threshold (315 m ASL) and 500 m river-distance decay over static sector parameters.",
        ],
        limitations: [methodologyProvenance.disclaimer],
      },
      uncertainty: {
        supported: false,
        basis: "UNAVAILABLE",
        note: "Modelled screening output has not been validated against observed flood depths.",
      },
      timestamp: null,
      disclaimer: methodologyProvenance.disclaimer,
    }),
    timestamp: new Date().toISOString(),
  };
}
