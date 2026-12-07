import { DataProvenance } from "./types";
import { getActiveTerrainGrid } from "@/lib/geo/projection";

/** Provenance displayed by the Digital Twin: repository-backed inputs only. */
export function getObjectProvenance(objectId: string, objectType = "node"): DataProvenance {
  const base = { provenanceId: `prov_${objectId}`, targetObjectId: objectId, timestamp: new Date().toISOString(), spatialLocation: "Tiruppur Digital Twin study area" };

  if (objectType === "steri_risk" || objectId.startsWith("steri_")) return { ...base, targetObjectName: "STERI spatial risk assessment", source: "Existing STERI component engines and scenario inputs", sourceType: "MODELLED", dataStatus: "MODELLED", processingStatus: "DERIVED_CALCULATION", modelVersion: "STERI-MultiSource-v1.4" };
  if (objectType === "building" || objectType === "road" || objectType === "hydrology") return { ...base, targetObjectName: `GIS feature (${objectId})`, source: "Existing Digital Twin GIS geometry", sourceType: "OPEN_DATA", dataStatus: "OPEN_DATA", processingStatus: "SOURCE_METADATA" };
  if (objectType === "sensor" && objectId.startsWith("tnpcb_")) {
    return {
      ...base,
      targetObjectName: `TNPCB Monitoring Station (${objectId})`,
      source: "Tamil Nadu Environment Policy Note (2024) / CPCB NWMP station metadata; measurements unavailable",
      sourceType: "OPEN_DATA",
      dataStatus: "OPEN_DATA",
      processingStatus: "SOURCE_METADATA",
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
      };
    }
    return {
      ...base,
      targetObjectName: isNoDataId ? `Terrain NoData (${objectId})` : `Synthetic terrain fallback (${objectId})`,
      source: isNoDataId
        ? "Copernicus GLO-30 DSM — NoData or outside coverage at requested location"
        : "Synthetic procedural terrain fallback (not Copernicus DEM measurements)",
      sourceType: "MODELLED",
      dataStatus: "MODELLED",
      processingStatus: "SIMULATION_MODEL",
    };
  }
  if (objectType === "groundwater") return { ...base, targetObjectName: `Modelled context (${objectId})`, source: "Existing CGWB Firka groundwater category-mapping inputs", sourceType: "MODELLED", dataStatus: "MODELLED", processingStatus: "SIMULATION_MODEL" };
  return { ...base, targetObjectName: `Digital Twin object (${objectId})`, source: "Existing synthetic demonstration inputs", sourceType: "SIMULATED", dataStatus: "SIMULATED", processingStatus: "SIMULATION_MODEL" };
}
