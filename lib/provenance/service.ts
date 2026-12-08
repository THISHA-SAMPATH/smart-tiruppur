import { DataProvenance } from "./types";
import { buildCanonicalProvenance } from "./adapters";
import { getActiveTerrainGrid } from "@/lib/geo/projection";

export {
  adaptMethodologyMetadata,
  adaptSourceMetadata,
  adaptUncertainty,
  buildCanonicalProvenance,
  fromLegacyDataProvenance,
  isCanonicalProvenance,
  normalizeInputProvenance,
  normalizeMeasurementAvailability,
  normalizeOutputProvenance,
} from "./adapters";

/** Provenance displayed by the Digital Twin: repository-backed inputs only. */
export function getObjectProvenance(objectId: string, objectType = "node"): DataProvenance {
  const base = { provenanceId: `prov_${objectId}`, targetObjectId: objectId, timestamp: null, spatialLocation: "Tiruppur Digital Twin study area" };

  if (objectType === "steri_risk" || objectId.startsWith("steri_")) {
    return {
      ...base,
      targetObjectName: "STERI spatial risk assessment",
      source: "Existing STERI component engines and scenario inputs",
      sourceType: "MODELLED",
      dataStatus: "MODELLED",
      processingStatus: "DERIVED_CALCULATION",
      modelVersion: "STERI-MultiSource-v1.4",
      canonical: buildCanonicalProvenance({
        outputProvenance: "MODELLED",
        inputProvenance: "MIXED",
        measurementAvailability: "UNAVAILABLE",
        sources: [{ name: "STERI spatial risk assessment engine", caveats: ["Depends on active input options (verified observations vs synthetic demo inputs)."] }],
        methodology: {
          name: "Smart Tiruppur Environmental Risk Index (STERI)",
          version: "STERI-MultiSource-v1.4",
          isValidatedAgainstObservations: false,
          assumptions: [],
          limitations: ["Fallback summary by object type; inspect API response for run-specific input basis."],
        },
        uncertainty: { supported: false, basis: "UNAVAILABLE", note: "Run-specific validation confidence is carried in the STERI API response." },
      }),
    };
  }
  if (objectType === "building" || objectType === "road" || objectType === "hydrology") {
    return {
      ...base,
      targetObjectName: `GIS feature (${objectId})`,
      source: "Existing Digital Twin GIS geometry",
      sourceType: "OPEN_DATA",
      dataStatus: "OPEN_DATA",
      processingStatus: "SOURCE_METADATA",
      canonical: buildCanonicalProvenance({
        outputProvenance: "OPEN_DATA",
        inputProvenance: "OPEN_DATA_GEOMETRY",
        measurementAvailability: "METADATA_ONLY",
        sources: [{ name: "Digital Twin GIS vector geometry", datasetStage: objectType, hasTelemetryReadings: false }],
        uncertainty: { supported: false, basis: "UNAVAILABLE" },
      }),
    };
  }
  if (objectType === "sensor" && objectId.startsWith("tnpcb_")) {
    return {
      ...base,
      targetObjectName: `TNPCB Monitoring Station (${objectId})`,
      source: "Tamil Nadu Environment Policy Note (2024) / CPCB NWMP station metadata; measurements unavailable",
      sourceType: "OPEN_DATA",
      dataStatus: "OPEN_DATA",
      processingStatus: "SOURCE_METADATA",
      canonical: buildCanonicalProvenance({
        outputProvenance: "OPEN_DATA",
        inputProvenance: "OPEN_DATA_GEOMETRY",
        measurementAvailability: "METADATA_ONLY",
        sources: [
          {
            name: "TNPCB / CPCB NWMP station metadata",
            authority: "TNPCB",
            hasTelemetryReadings: false,
            caveats: ["Coordinates and station metadata only; observed water-quality readings are unavailable."],
          },
        ],
        uncertainty: { supported: false, basis: "UNAVAILABLE" },
      }),
    };
  }
  if (objectType === "terrain") {
    const isFallbackId = objectId.startsWith("terrain_fallback_");
    const isNoDataId = objectId.startsWith("terrain_nodata_");
    const activeGrid = getActiveTerrainGrid();
    const isRealDem = !isFallbackId && !isNoDataId && (objectId.startsWith("terrain_real_") || activeGrid?.sourceType === "REAL");
    if (isRealDem) {
      return {
        ...base,
        targetObjectName: `Copernicus GLO-30 DSM (${objectId})`,
        source: "Copernicus DEM GLO-30 Digital Surface Model (~92.5 m / 3-arc-sec grid, EPSG:4326, EGM2008 m ASL; includes buildings & canopy, not bare-earth DTM)",
        sourceType: "OPEN_DATA",
        dataStatus: "OPEN_DATA",
        processingStatus: "SOURCE_METADATA",
        modelVersion: "COP-DEM_GLO-30-DGED",
        canonical: buildCanonicalProvenance({
          outputProvenance: "OPEN_DATA",
          inputProvenance: "OPEN_DATA_GEOMETRY",
          measurementAvailability: "AVAILABLE",
          sources: [
            {
              name: "Copernicus DEM GLO-30 Digital Surface Model",
              authority: "ESA / Copernicus",
              spatialResolutionMeters: 92.5,
              hasTelemetryReadings: false,
              caveats: ["Digital Surface Model (includes buildings & canopy), not bare-earth DTM."],
            },
          ],
          methodology: {
            name: "Copernicus GLO-30 DSM Elevation Sampling",
            version: "COP-DEM_GLO-30-DGED",
            isValidatedAgainstObservations: null,
            assumptions: ["Grid elevations referenced to EGM2008 m ASL (~92.5 m posting)."],
            limitations: ["Radar surface model rather than local survey benchmark."],
          },
          uncertainty: { supported: false, basis: "UNAVAILABLE" },
        }),
      };
    }
    return {
      ...base,
      targetObjectName: isNoDataId ? `Terrain NoData (${objectId})` : `Synthetic terrain fallback (${objectId})`,
      source: isNoDataId
        ? "Copernicus GLO-30 DSM — NoData or outside coverage at requested location"
        : "Synthetic procedural terrain fallback (not Copernicus DEM measurements)",
      sourceType: isNoDataId ? "UNAVAILABLE" : "SIMULATED",
      dataStatus: isNoDataId ? "UNAVAILABLE" : "SIMULATED",
      processingStatus: "SIMULATION_MODEL",
      canonical: buildCanonicalProvenance({
        outputProvenance: isNoDataId ? "UNAVAILABLE" : "SIMULATED",
        inputProvenance: isNoDataId ? "UNAVAILABLE" : "SYNTHETIC_DEMO",
        measurementAvailability: "UNAVAILABLE",
        sources: [
          {
            name: isNoDataId ? "Copernicus GLO-30 DSM (NoData cell)" : "Synthetic procedural elevation surface",
            hasTelemetryReadings: false,
          },
        ],
        uncertainty: { supported: false, basis: isNoDataId ? "UNAVAILABLE" : "UNVALIDATED_SYNTHETIC" },
      }),
    };
  }
  if (objectType === "groundwater") {
    return {
      ...base,
      targetObjectName: `Modelled context (${objectId})`,
      source: "Existing CGWB Firka groundwater category-mapping inputs",
      sourceType: "MODELLED",
      dataStatus: "MODELLED",
      processingStatus: "SIMULATION_MODEL",
      canonical: buildCanonicalProvenance({
        outputProvenance: "MODELLED",
        inputProvenance: "HISTORICAL_ASSESSMENT",
        measurementAvailability: "UNAVAILABLE",
        sources: [{ name: "CGWB 2024 FIRKA groundwater baseline", authority: "CGWB", hasTelemetryReadings: false }],
        uncertainty: { supported: false, basis: "UNAVAILABLE" },
      }),
    };
  }
  return {
    ...base,
    targetObjectName: `Digital Twin object (${objectId})`,
    source: "Existing synthetic demonstration inputs",
    sourceType: "SIMULATED",
    dataStatus: "SIMULATED",
    processingStatus: "SIMULATION_MODEL",
    canonical: buildCanonicalProvenance({
      outputProvenance: "SIMULATED",
      inputProvenance: "SYNTHETIC_DEMO",
      measurementAvailability: "UNAVAILABLE",
      sources: [{ name: "Synthetic demonstration object", hasTelemetryReadings: false }],
      uncertainty: { supported: false, basis: "UNVALIDATED_SYNTHETIC" },
    }),
  };
}
