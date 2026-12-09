import type {
  CanonicalInputProvenance,
  CanonicalMethodologyMetadata,
  CanonicalOutputProvenance,
  CanonicalProvenance,
  CanonicalSourceMetadata,
  CanonicalUncertaintyMetadata,
  DataProvenance,
  MeasurementAvailability,
  UncertaintyBasis,
} from "./types";

export const CANONICAL_OUTPUT_PROVENANCE_VALUES: readonly CanonicalOutputProvenance[] = [
  "MEASURED",
  "MODELLED",
  "SIMULATED",
  "ESTIMATED",
  "DERIVED",
  "OPEN_DATA",
  "HISTORICAL",
  "UNAVAILABLE",
] as const;

export const CANONICAL_INPUT_PROVENANCE_VALUES: readonly CanonicalInputProvenance[] = [
  "VERIFIED_OBSERVATIONS",
  "PERSISTED_REPORTS",
  "OPEN_DATA_GEOMETRY",
  "HISTORICAL_ASSESSMENT",
  "STATIC_ESTIMATED_PARAMS",
  "SYNTHETIC_DEMO",
  "MIXED",
  "UNAVAILABLE",
] as const;

export const MEASUREMENT_AVAILABILITY_VALUES: readonly MeasurementAvailability[] = [
  "AVAILABLE",
  "PARTIAL",
  "METADATA_ONLY",
  "UNAVAILABLE",
] as const;

const VALID_OUTPUT_SET = new Set<string>(CANONICAL_OUTPUT_PROVENANCE_VALUES);
const VALID_INPUT_SET = new Set<string>(CANONICAL_INPUT_PROVENANCE_VALUES);
const VALID_AVAILABILITY_SET = new Set<string>(MEASUREMENT_AVAILABILITY_VALUES);

const OUTPUT_ALIAS_MAP: Record<string, CanonicalOutputProvenance> = {
  SIMULATED_DEMONSTRATION: "SIMULATED",
  DEMO_HOTSPOTS: "SIMULATED",
  PROCEDURAL_FALLBACK: "SIMULATED",
  PERSISTED_REPORTS: "DERIVED",
  OPEN_DATA_GIS: "OPEN_DATA",
  METADATA_ONLY: "OPEN_DATA",
  STATIC_SECTOR_PARAMETERS: "ESTIMATED",
};

const INPUT_ALIAS_MAP: Record<string, CanonicalInputProvenance> = {
  MEASURED: "VERIFIED_OBSERVATIONS",
  VERIFIED_MEASUREMENTS: "VERIFIED_OBSERVATIONS",
  PERSISTED_REPORTS: "PERSISTED_REPORTS",
  OPEN_DATA: "OPEN_DATA_GEOMETRY",
  OPEN_DATA_GIS: "OPEN_DATA_GEOMETRY",
  HISTORICAL: "HISTORICAL_ASSESSMENT",
  ESTIMATED: "STATIC_ESTIMATED_PARAMS",
  STATIC_SECTOR_PARAMETERS: "STATIC_ESTIMATED_PARAMS",
  SIMULATED: "SYNTHETIC_DEMO",
  SIMULATED_DEMONSTRATION: "SYNTHETIC_DEMO",
  DEMO_HOTSPOTS: "SYNTHETIC_DEMO",
  PROCEDURAL_FALLBACK: "SYNTHETIC_DEMO",
};

/**
 * Normalizes a provenance token to CanonicalOutputProvenance.
 * Fails closed to UNAVAILABLE on unknown/missing values or ambiguous legacy flags
 * such as "REAL" or "AVAILABLE" (never infers MEASURED or HISTORICAL).
 */
export function normalizeOutputProvenance(raw: unknown): CanonicalOutputProvenance {
  if (typeof raw !== "string") return "UNAVAILABLE";
  const token = raw.trim().toUpperCase();
  if (!token) return "UNAVAILABLE";
  if (VALID_OUTPUT_SET.has(token)) {
    return token as CanonicalOutputProvenance;
  }
  return OUTPUT_ALIAS_MAP[token] ?? "UNAVAILABLE";
}

/**
 * Normalizes an input basis token to CanonicalInputProvenance.
 * Fails closed to UNAVAILABLE when missing or unrecognized.
 */
export function normalizeInputProvenance(raw: unknown): CanonicalInputProvenance {
  if (typeof raw !== "string") return "UNAVAILABLE";
  const token = raw.trim().toUpperCase();
  if (!token) return "UNAVAILABLE";
  if (VALID_INPUT_SET.has(token)) {
    return token as CanonicalInputProvenance;
  }
  return INPUT_ALIAS_MAP[token] ?? "UNAVAILABLE";
}

/**
 * Normalizes measurement availability cleanly; never promotes METADATA_ONLY or unknown values to AVAILABLE.
 */
export function normalizeMeasurementAvailability(raw: unknown): MeasurementAvailability {
  if (raw === true) return "AVAILABLE";
  if (raw === false) return "UNAVAILABLE";
  if (typeof raw !== "string") return "UNAVAILABLE";
  const token = raw.trim().toUpperCase();
  if (!token) return "UNAVAILABLE";
  if (VALID_AVAILABILITY_SET.has(token)) {
    return token as MeasurementAvailability;
  }
  if (token === "STATION_METADATA_ONLY") return "METADATA_ONLY";
  return "UNAVAILABLE";
}

function cleanOptionalString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

const ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/i;

function cleanOptionalTimestamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const match = ISO_TIMESTAMP_PATTERN.exec(trimmed);
  if (!match) return null;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = hourText === undefined ? 0 : Number(hourText);
  const minute = minuteText === undefined ? 0 : Number(minuteText);
  const second = secondText === undefined ? 0 : Number(secondText);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  if (
    month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1] ||
    hour > 23 || minute > 59 || second > 59 || !Number.isFinite(Date.parse(trimmed))
  ) {
    return null;
  }

  return trimmed;
}

function cleanStringArray(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((item) => item.length > 0);
}

/**
 * Normalizes uncertainty metadata while ensuring unsupported confidence and
 * uncertainty margins remain strictly null.
 */
export function adaptUncertainty(input?: {
  available?: unknown;
  confidence?: unknown;
  uncertaintyMargin?: unknown;
  supported?: boolean;
  basis?: UncertaintyBasis;
  note?: unknown;
}): CanonicalUncertaintyMetadata {
  const basis: UncertaintyBasis = input?.basis ?? "UNAVAILABLE";
  const isSupported =
    input?.supported === true &&
    input?.available !== false &&
    basis !== "UNAVAILABLE" &&
    basis !== "UNVALIDATED_SYNTHETIC";

  const validConfidence =
    isSupported &&
    typeof input?.confidence === "number" &&
    Number.isFinite(input.confidence) &&
    input.confidence >= 0 &&
    input.confidence <= 1
      ? input.confidence
      : null;

  const validMargin =
    isSupported &&
    typeof input?.uncertaintyMargin === "number" &&
    Number.isFinite(input.uncertaintyMargin) &&
    input.uncertaintyMargin >= 0
      ? input.uncertaintyMargin
      : null;

  const available = validConfidence !== null || validMargin !== null;

  return {
    available,
    confidence: validConfidence,
    uncertaintyMargin: validMargin,
    basis: available ? basis : basis === "UNVALIDATED_SYNTHETIC" ? "UNVALIDATED_SYNTHETIC" : "UNAVAILABLE",
    note: cleanOptionalString(input?.note),
  };
}

export function adaptSourceMetadata(
  raw: Partial<CanonicalSourceMetadata> & { name: string },
): CanonicalSourceMetadata {
  const res = raw.spatialResolutionMeters;
  return {
    name: raw.name.trim() || "Unspecified source",
    authority: cleanOptionalString(raw.authority),
    datasetStage: cleanOptionalString(raw.datasetStage),
    spatialResolutionMeters:
      typeof res === "number" && Number.isFinite(res) && res > 0 ? res : null,
    observedAt: cleanOptionalTimestamp(raw.observedAt),
    hasTelemetryReadings: raw.hasTelemetryReadings === true,
    caveats: cleanStringArray(raw.caveats),
  };
}

export function adaptMethodologyMetadata(
  raw: (Partial<CanonicalMethodologyMetadata> & { name: string }) | null | undefined,
): CanonicalMethodologyMetadata | null {
  if (!raw || typeof raw.name !== "string" || !raw.name.trim()) {
    return null;
  }
  return {
    name: raw.name.trim(),
    version: cleanOptionalString(raw.version),
    isValidatedAgainstObservations:
      typeof raw.isValidatedAgainstObservations === "boolean"
        ? raw.isValidatedAgainstObservations
        : null,
    assumptions: cleanStringArray(raw.assumptions),
    limitations: cleanStringArray(raw.limitations),
  };
}

export interface BuildCanonicalProvenanceInput {
  outputProvenance?: unknown;
  inputProvenance?: unknown;
  measurementAvailability?: unknown;
  sources?: Array<Partial<CanonicalSourceMetadata> & { name: string }>;
  methodology?: (Partial<CanonicalMethodologyMetadata> & { name: string }) | null;
  uncertainty?: Parameters<typeof adaptUncertainty>[0];
  timestamp?: unknown;
  disclaimer?: unknown;
}

/**
 * Builds a complete CanonicalProvenance object with fail-closed nullable defaults.
 * Never fabricates timestamps, authorities, validation claims, or confidence values.
 */
export function buildCanonicalProvenance(
  input: BuildCanonicalProvenanceInput,
): CanonicalProvenance {
  return {
    outputProvenance: normalizeOutputProvenance(input.outputProvenance),
    inputProvenance: normalizeInputProvenance(input.inputProvenance),
    measurementAvailability: normalizeMeasurementAvailability(input.measurementAvailability),
    sources: Array.isArray(input.sources) ? input.sources.map(adaptSourceMetadata) : [],
    methodology: adaptMethodologyMetadata(input.methodology),
    uncertainty: adaptUncertainty(input.uncertainty),
    timestamp: cleanOptionalTimestamp(input.timestamp),
    disclaimer: cleanOptionalString(input.disclaimer),
  };
}

/**
 * Converts a legacy DataProvenance record (or null/undefined) into CanonicalProvenance.
 * Preserves existing valid fields without upgrading OPEN_DATA -> MEASURED or MODELLED -> SIMULATED,
 * and fails closed on missing or unknown provenance tokens.
 */
export function fromLegacyDataProvenance(
  legacy: Partial<DataProvenance> | null | undefined,
): CanonicalProvenance {
  if (!legacy) {
    return buildCanonicalProvenance({});
  }

  if (legacy.canonical) {
    return buildCanonicalProvenance({
      outputProvenance: legacy.canonical.outputProvenance,
      inputProvenance: legacy.canonical.inputProvenance,
      measurementAvailability: legacy.canonical.measurementAvailability,
      sources: legacy.canonical.sources,
      methodology: legacy.canonical.methodology,
      uncertainty: {
        ...legacy.canonical.uncertainty,
        supported:
          legacy.canonical.uncertainty.available &&
          legacy.canonical.uncertainty.basis !== "UNVALIDATED_SYNTHETIC" &&
          legacy.canonical.uncertainty.basis !== "UNAVAILABLE",
      },
      timestamp: legacy.canonical.timestamp,
      disclaimer: legacy.canonical.disclaimer,
    });
  }

  const rawStatus = legacy.dataStatus ?? legacy.sourceType;
  const outputProvenance = normalizeOutputProvenance(rawStatus);

  const inferredInput: CanonicalInputProvenance =
    outputProvenance === "OPEN_DATA"
      ? "OPEN_DATA_GEOMETRY"
      : outputProvenance === "SIMULATED"
        ? "SYNTHETIC_DEMO"
        : "UNAVAILABLE";

  const measurementAvailability: MeasurementAvailability =
    outputProvenance === "OPEN_DATA" && legacy.processingStatus === "SOURCE_METADATA"
      ? "METADATA_ONLY"
      : "UNAVAILABLE";

  const sourceName = cleanOptionalString(legacy.source);
  const version = cleanOptionalString(legacy.modelVersion) ?? cleanOptionalString(legacy.calculationVersion);

  return buildCanonicalProvenance({
    outputProvenance,
    inputProvenance: inferredInput,
    measurementAvailability,
    sources: sourceName
      ? [
          {
            name: sourceName,
            authority: null,
            datasetStage: legacy.processingStatus ?? null,
            spatialResolutionMeters: null,
            observedAt: null,
            hasTelemetryReadings: false,
            caveats: [],
          },
        ]
      : [],
    methodology: version
      ? {
          name: cleanOptionalString(legacy.targetObjectName) ?? "Legacy computational descriptor",
          version,
          isValidatedAgainstObservations: null,
          assumptions: [],
          limitations: [],
        }
      : null,
    uncertainty: {
      supported: false,
      basis: "UNAVAILABLE",
      note: null,
    },
    timestamp: legacy.timestamp,
    disclaimer: null,
  });
}

export function isCanonicalProvenance(value: unknown): value is CanonicalProvenance {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.outputProvenance === "string" &&
    VALID_OUTPUT_SET.has(v.outputProvenance) &&
    typeof v.inputProvenance === "string" &&
    VALID_INPUT_SET.has(v.inputProvenance) &&
    typeof v.measurementAvailability === "string" &&
    VALID_AVAILABILITY_SET.has(v.measurementAvailability) &&
    (v.timestamp === undefined || v.timestamp === null || cleanOptionalTimestamp(v.timestamp) !== null) &&
    Array.isArray(v.sources) &&
    v.sources.every((source) =>
      !!source && typeof source === "object" &&
      typeof (source as Record<string, unknown>).name === "string" &&
      ((source as Record<string, unknown>).observedAt === undefined ||
        (source as Record<string, unknown>).observedAt === null ||
        cleanOptionalTimestamp((source as Record<string, unknown>).observedAt) !== null),
    ) &&
    typeof v.uncertainty === "object" &&
    v.uncertainty !== null
  );
}
