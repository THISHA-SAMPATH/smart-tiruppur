import type {
  GroundwaterAssessment,
  GroundwaterRisk,
  GroundwaterZone,
  CgwbBaseline,
  GroundwaterSimulation,
} from "@/lib/types";
import { buildCanonicalProvenance } from "../provenance/adapters";

export interface FirkaMetadata {
  zone_id: string;
  name: string;
  taluk: string;
  cx: number;
  cy: number;
  assessment_year: number;
  num_piezometers: number;
  baseline: CgwbBaseline;
  observations: Array<number | null>;
}

// Baselines for all 33 Tiruppur District FIRKAs, transcribed from CGWB, Report on Dynamic Groundwater
// Resources of Tamil Nadu 2024 (February 2025), Annexure I, rows 975-1007 (GEC-2015 methodology).
// https://cgwb.gov.in/cgwbpnm/public/uploads/documents/17482438881618904436file.pdf
// Only `baseline` comes from that table. Coordinates, piezometer counts and `observations` do not,
// and their origin is not established.
export const CGWB_TIRUPPUR_FIRKAS: FirkaMetadata[] = [
  // 1. Tiruppur North Taluk
  {
    zone_id: "tiruppur_north",
    name: "TIRUPPUR NORTH",
    taluk: "Tiruppur North",
    cx: 77.34,
    cy: 11.135,
    assessment_year: 2024,
    num_piezometers: 3,
    baseline: {
      annual_extractable_resource_ham: 230.69,
      total_extraction_ham: 139.55,
      stage_percent: 60.49,
      category: "Safe",
    },
    observations: [12.8, null, 13.5],
  },
  {
    zone_id: "tiruppur_velampalayam",
    name: "VELAMPALAYAM",
    taluk: "Tiruppur North",
    cx: 77.305,
    cy: 11.15,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 265.93,
      total_extraction_ham: 311.12,
      stage_percent: 116.99,
      category: "Over Exploited",
    },
    observations: [15.0, 14.8],
  },

  // 2. Tiruppur South Taluk
  {
    zone_id: "tiruppur_south",
    name: "TIRUPPUR SOUTH",
    taluk: "Tiruppur South",
    cx: 77.345,
    cy: 11.085,
    assessment_year: 2024,
    num_piezometers: 4,
    baseline: {
      annual_extractable_resource_ham: 403.86,
      total_extraction_ham: 393.88,
      stage_percent: 97.53,
      category: "Critical",
    },
    observations: [14.2, 15.1, null, 16.0],
  },
  {
    zone_id: "tiruppur_nallur_t",
    name: "NALLUR(T)",
    taluk: "Tiruppur South",
    cx: 77.375,
    cy: 11.095,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 342.97,
      total_extraction_ham: 233.34,
      stage_percent: 68.04,
      category: "Safe",
    },
    observations: [13.9, null],
  },
  {
    zone_id: "tiruppur_south_avanashipalayam",
    name: "SOUTH AVANASHIPALAYAM",
    taluk: "Tiruppur South",
    cx: 77.41,
    cy: 10.98,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 2045.54,
      total_extraction_ham: 2204.25,
      stage_percent: 107.76,
      category: "Over Exploited",
    },
    observations: [14.5, 14.1],
  },

  // 3. Avinashi Taluk
  {
    zone_id: "tiruppur_avanashi_east",
    name: "AVANASHI EAST",
    taluk: "Avinashi",
    cx: 77.29,
    cy: 11.21,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 677.76,
      total_extraction_ham: 553.69,
      stage_percent: 81.69,
      category: "Semi Critical",
    },
    observations: [11.2, 11.8],
  },
  {
    zone_id: "tiruppur_avinashi_west",
    name: "AVINASHI WEST",
    taluk: "Avinashi",
    cx: 77.23,
    cy: 11.21,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 1029.44,
      total_extraction_ham: 1215.35,
      stage_percent: 118.06,
      category: "Over Exploited",
    },
    observations: [10.9, 11.4],
  },
  {
    zone_id: "tiruppur_sevur",
    name: "SEVUR",
    taluk: "Avinashi",
    cx: 77.265,
    cy: 11.27,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 1201.35,
      total_extraction_ham: 1145.85,
      stage_percent: 95.38,
      category: "Critical",
    },
    observations: [10.1],
  },
  {
    zone_id: "tiruppur_perumanallur",
    name: "PERUMANALLUR",
    taluk: "Avinashi",
    cx: 77.35,
    cy: 11.185,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 528.8,
      total_extraction_ham: 466.3,
      stage_percent: 88.18,
      category: "Semi Critical",
    },
    observations: [12.6],
  },

  // 4. Uthukuli Taluk
  {
    zone_id: "tiruppur_uthukkuli",
    name: "UTHUKKULI",
    taluk: "Uthukuli",
    cx: 77.42,
    cy: 11.175,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 1226.86,
      total_extraction_ham: 984.8,
      stage_percent: 80.27,
      category: "Semi Critical",
    },
    observations: [12.3, 12.8],
  },
  {
    zone_id: "tiruppur_kunnuthur",
    name: "KUNNUTHUR",
    taluk: "Uthukuli",
    cx: 77.38,
    cy: 11.245,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 1397.26,
      total_extraction_ham: 1482.8,
      stage_percent: 106.12,
      category: "Over Exploited",
    },
    observations: [10.8],
  },

  // 5. Palladam Taluk
  {
    zone_id: "tiruppur_palladam",
    name: "PALLADAM",
    taluk: "Palladam",
    cx: 77.28,
    cy: 11.02,
    assessment_year: 2024,
    num_piezometers: 3,
    baseline: {
      annual_extractable_resource_ham: 955.39,
      total_extraction_ham: 1665.77,
      stage_percent: 174.35,
      category: "Over Exploited",
    },
    observations: [16.4, 15.9, null],
  },
  {
    zone_id: "tiruppur_samalapuram",
    name: "SAMALAPURAM",
    taluk: "Palladam",
    cx: 77.245,
    cy: 11.075,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 829.11,
      total_extraction_ham: 1329.2,
      stage_percent: 160.32,
      category: "Over Exploited",
    },
    observations: [10.5, null],
  },
  {
    zone_id: "tiruppur_karadivavi",
    name: "KARADIVAVI",
    taluk: "Palladam",
    cx: 77.2,
    cy: 10.99,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 513.92,
      total_extraction_ham: 690.56,
      stage_percent: 134.37,
      category: "Over Exploited",
    },
    observations: [14.8],
  },
  {
    zone_id: "tiruppur_pongalore",
    name: "PONGALORE",
    taluk: "Palladam",
    cx: 77.36,
    cy: 11.01,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 2003.94,
      total_extraction_ham: 1728.6,
      stage_percent: 86.26,
      category: "Semi Critical",
    },
    observations: [12.1, 12.7],
  },

  // 6. Kangeyam Taluk
  {
    zone_id: "tiruppur_kangeyam",
    name: "KANGEYAM",
    taluk: "Kangeyam",
    cx: 77.55,
    cy: 11.025,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 1725.96,
      total_extraction_ham: 2483.85,
      stage_percent: 143.91,
      category: "Over Exploited",
    },
    observations: [8.4, 9.1],
  },
  {
    zone_id: "tiruppur_nathakadayur",
    name: "NATHAKADAYUR",
    taluk: "Kangeyam",
    cx: 77.6,
    cy: 11.115,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 1200.84,
      total_extraction_ham: 983.98,
      stage_percent: 81.94,
      category: "Semi Critical",
    },
    observations: [8.0],
  },
  {
    zone_id: "tiruppur_uhiyur",
    name: "UHIYUR",
    taluk: "Kangeyam",
    cx: 77.47,
    cy: 11.03,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 839.56,
      total_extraction_ham: 627.65,
      stage_percent: 74.76,
      category: "Semi Critical",
    },
    observations: [9.5],
  },
  {
    zone_id: "tiruppur_vellakoil",
    name: "VELLAKOIL",
    taluk: "Kangeyam",
    cx: 77.66,
    cy: 10.97,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 2792.67,
      total_extraction_ham: 2142.54,
      stage_percent: 76.72,
      category: "Semi Critical",
    },
    observations: [8.7, 9.3],
  },
  {
    zone_id: "tiruppur_sangarandampalayam",
    name: "SANGARANDAMPALAYAM",
    taluk: "Kangeyam",
    cx: 77.67,
    cy: 10.89,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 1319.02,
      total_extraction_ham: 931.25,
      stage_percent: 70.6,
      category: "Semi Critical",
    },
    observations: [7.8],
  },

  // 7. Dharapuram Taluk
  {
    zone_id: "tiruppur_dharapuram",
    name: "DHARAPURAM",
    taluk: "Dharapuram",
    cx: 77.53,
    cy: 10.725,
    assessment_year: 2024,
    num_piezometers: 3,
    baseline: {
      annual_extractable_resource_ham: 2066.5,
      total_extraction_ham: 1321.15,
      stage_percent: 63.93,
      category: "Safe",
    },
    observations: [10.2, 9.8, 10.5],
  },
  {
    zone_id: "tiruppur_alangiyam_dup",
    name: "ALANGIYAM-DUP",
    taluk: "Dharapuram",
    cx: 77.495,
    cy: 10.645,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 2420.12,
      total_extraction_ham: 1467.65,
      stage_percent: 60.64,
      category: "Safe",
    },
    observations: [8.1, 8.4, 7.9, 8.2, null],
  },
  {
    zone_id: "tiruppur_kannivadi",
    name: "KANNIVADI",
    taluk: "Dharapuram",
    cx: 77.425,
    cy: 10.695,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 1111.02,
      total_extraction_ham: 918.69,
      stage_percent: 82.69,
      category: "Semi Critical",
    },
    observations: [7.9],
  },
  {
    zone_id: "tiruppur_kundadam",
    name: "KUNDADAM",
    taluk: "Dharapuram",
    cx: 77.48,
    cy: 10.815,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 3183.87,
      total_extraction_ham: 2739.06,
      stage_percent: 86.03,
      category: "Semi Critical",
    },
    observations: [11.0, 11.5],
  },
  {
    zone_id: "tiruppur_moolanur",
    name: "MOOLANUR",
    taluk: "Dharapuram",
    cx: 77.66,
    cy: 10.75,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 2190.54,
      total_extraction_ham: 2721.3,
      stage_percent: 124.23,
      category: "Over Exploited",
    },
    observations: [8.6, 9.0],
  },
  {
    zone_id: "tiruppur_ponnapuram",
    name: "PONNAPURAM",
    taluk: "Dharapuram",
    cx: 77.59,
    cy: 10.815,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 1233.14,
      total_extraction_ham: 1081.1,
      stage_percent: 87.67,
      category: "Semi Critical",
    },
    observations: [8.3],
  },

  // 8. Udumalaipettai Taluk
  {
    zone_id: "tiruppur_udumalaipettai",
    name: "UDUMALAIPETTAI",
    taluk: "Udumalaipettai",
    cx: 77.25,
    cy: 10.575,
    assessment_year: 2024,
    num_piezometers: 3,
    baseline: {
      annual_extractable_resource_ham: 2727.35,
      total_extraction_ham: 1199.25,
      stage_percent: 43.97,
      category: "Safe",
    },
    observations: [15.2, 14.9, null],
  },
  {
    zone_id: "tiruppur_gudimangalam",
    name: "GUDIMANGALAM",
    taluk: "Udumalaipettai",
    cx: 77.33,
    cy: 10.675,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 3067.92,
      total_extraction_ham: 2741.34,
      stage_percent: 89.36,
      category: "Semi Critical",
    },
    observations: [13.1, 13.6],
  },
  {
    zone_id: "tiruppur_kurichikottai",
    name: "KURICHIKOTTAI",
    taluk: "Udumalaipettai",
    cx: 77.17,
    cy: 10.545,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 4154.68,
      total_extraction_ham: 1344.99,
      stage_percent: 32.37,
      category: "Safe",
    },
    observations: [8.9],
  },
  {
    zone_id: "tiruppur_peddappampatti",
    name: "PEDDAPPAMPATTI",
    taluk: "Udumalaipettai",
    cx: 77.26,
    cy: 10.66,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 3665.65,
      total_extraction_ham: 3010.18,
      stage_percent: 82.12,
      category: "Semi Critical",
    },
    observations: [11.3],
  },
  {
    zone_id: "tiruppur_periavalavadi",
    name: "PERIAVALAVADI",
    taluk: "Udumalaipettai",
    cx: 77.39,
    cy: 10.49,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 2074.9,
      total_extraction_ham: 2058.37,
      stage_percent: 99.2,
      category: "Critical",
    },
    observations: [8.4],
  },

  // 9. Madathukulam Taluk
  {
    zone_id: "tiruppur_madathukulam",
    name: "MADATHUKULAM",
    taluk: "Madathukulam",
    cx: 77.35,
    cy: 10.565,
    assessment_year: 2024,
    num_piezometers: 2,
    baseline: {
      annual_extractable_resource_ham: 3269.82,
      total_extraction_ham: 2104.79,
      stage_percent: 64.37,
      category: "Safe",
    },
    observations: [9.8, 10.3],
  },
  {
    zone_id: "tiruppur_thungavi",
    name: "THUNGAVI",
    taluk: "Madathukulam",
    cx: 77.44,
    cy: 10.57,
    assessment_year: 2024,
    num_piezometers: 1,
    baseline: {
      annual_extractable_resource_ham: 3247.86,
      total_extraction_ham: 2360.84,
      stage_percent: 72.69,
      category: "Semi Critical",
    },
    observations: [8.7],
  },
];

/** CGWB categories: Safe <=70%, Semi Critical >70-90%, Critical >90-100%, Over Exploited >100%. */
export function computeGroundwaterRiskCategory(stagePercent: number): GroundwaterRisk {
  if (stagePercent > 100) return "Over Exploited";
  if (stagePercent > 90) return "Critical";
  if (stagePercent > 70) return "Semi Critical";
  return "Safe";
}

export function getGroundwaterRiskColors(category: GroundwaterRisk | string) {
  switch (category) {
    case "Over Exploited":
      return {
        bg: "rgba(220, 38, 38, 0.12)",
        color: "#dc2626",
        border: "rgba(220, 38, 38, 0.28)",
        dot: "#dc2626",
        label: "Over Exploited (>100% extraction)",
      };
    case "Critical":
      return {
        bg: "rgba(234, 88, 12, 0.12)",
        color: "#ea580c",
        border: "rgba(234, 88, 12, 0.28)",
        dot: "#ea580c",
        label: "Critical (90% – 100% extraction)",
      };
    case "Semi Critical":
      return {
        bg: "rgba(202, 138, 4, 0.12)",
        color: "#ca8a04",
        border: "rgba(202, 138, 4, 0.28)",
        dot: "#ca8a04",
        label: "Semi Critical (70% – 90% extraction)",
      };
    case "Safe":
    default:
      return {
        bg: "rgba(16, 185, 129, 0.12)",
        color: "#10b981",
        border: "rgba(16, 185, 129, 0.28)",
        dot: "#10b981",
        label: "Safe (≤70% extraction)",
      };
  }
}

export function getFallbackGroundwaterZones(): GroundwaterZone[] {
  return CGWB_TIRUPPUR_FIRKAS.map((firka) => ({
    zone_id: firka.zone_id,
    name: firka.name,
    assessment_year: firka.assessment_year,
    num_piezometers: firka.num_piezometers,
  }));
}

export function getFallbackGroundwaterAssessment(
  zoneId: string,
  multiplier = 1.0,
): GroundwaterAssessment {
  const firka =
    CGWB_TIRUPPUR_FIRKAS.find((f) => f.zone_id === zoneId) ||
    CGWB_TIRUPPUR_FIRKAS[2]; // tiruppur_south default

  const estimatedExtraction = Number(
    (firka.baseline.total_extraction_ham * multiplier).toFixed(2),
  );
  const unroundedStage =
    (estimatedExtraction / firka.baseline.annual_extractable_resource_ham) * 100;
  const estimatedStage = Number(unroundedStage.toFixed(2));
  const simulatedRisk = computeGroundwaterRiskCategory(unroundedStage);

  const validObs = firka.observations.filter((o) => o !== null).length;
  const totalObs = firka.observations.length;
  const dataCompleteness = calculateGroundwaterDataCompleteness(validObs, totalObs);

  const simulation: GroundwaterSimulation = {
    status: "assessed",
    estimated_extraction_ham: estimatedExtraction,
    resource_ham: firka.baseline.annual_extractable_resource_ham,
    estimated_stage_percent: estimatedStage,
    confidence: null,
    data_completeness: dataCompleteness,
    risk: simulatedRisk,
    observations: firka.observations,
    valid_observations: validObs,
    total_observations: totalObs,
  };

  return {
    zone_id: firka.zone_id,
    name: firka.name,
    assessment_year: firka.assessment_year,
    num_piezometers: firka.num_piezometers,
    cgwb_baseline: firka.baseline,
    simulation,
    provenance: {
      source: "local_cgwb_baseline",
      has_live_observation_timestamps: false,
      has_station_provenance: false,
      limitation:
        "Local FIRKA registry reference values are shown as stored. The source of individual observation entries is not established; they have no per-reading station identifiers or timestamps and are not a live telemetry feed.",
    },
    canonicalProvenance: buildCanonicalProvenance({
      outputProvenance: "MODELLED",
      inputProvenance: "UNAVAILABLE",
      measurementAvailability: "UNAVAILABLE",
      sources: [
        {
          name: "Local FIRKA reference registry",
          hasTelemetryReadings: false,
          caveats: [
            "Baseline fields are transcribed from the CGWB Tamil Nadu 2024 report, Annexure I rows 975-1007; the origin of individual observation entries is not established.",
            "Per-reading station identifiers and timestamps are unavailable.",
          ],
        },
      ],
      methodology: {
        name: "Local FIRKA baseline extraction scenario",
        isValidatedAgainstObservations: null,
        assumptions: ["Applies the selected extraction multiplier to registry baseline values."],
        limitations: ["Individual registry observation entries are not independently station- or time-verified."],
      },
      uncertainty: {
        supported: false,
        basis: "UNAVAILABLE",
        note: "Calibrated model confidence and measurement verification are not established.",
      },
      timestamp: null,
    }),
  };
}

/** Completeness ratio = valid non-null entries / total entries; null for empty or invalid counts. */
export function calculateGroundwaterDataCompleteness(
  validEntries: number,
  totalEntries: number,
): number | null {
  if (
    !Number.isInteger(validEntries) ||
    !Number.isInteger(totalEntries) ||
    validEntries < 0 ||
    totalEntries <= 0 ||
    validEntries > totalEntries
  ) {
    return null;
  }
  return validEntries / totalEntries;
}
