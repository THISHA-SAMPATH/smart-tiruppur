import * as THREE from "three";
import { getTerrainCanvasBounds } from "./terrain";
import { isPointWithinBounds, sampleGroundedWorldPosition } from "./sensors";
import { GeographicBounds, LayerBuilderContext } from "./types";

const SYNTHETIC_SOURCE =
  "Simulated demonstration dataset (placeholder facilities — not a regulatory or industrial registry)";
const INDUSTRIAL_SURFACE_CLEARANCE = 0.02;

export interface IndustrialUnitGeo {
  unit_id: string;
  name: string;
  lat: number;
  lon: number;
  type: string;
  status: "COMPLIANT" | "WARNING" | "INVESTIGATE" | "OFFLINE";
  symbol: string;
  reuse: number;
  flow: number;
  sourceType: "SIMULATED";
  provenance: "SIMULATED_DEMONSTRATION";
  ledgerLinked: false;
  source: string;
  confidence: number;
}

/**
 * Simulated/demo locations only; not a facility registry, cadastral parcel, or measured dataset.
 * Uses `sim_unit_*` identifiers to prevent collision with `/api/ledger/units` (`unit_001..006`).
 */
export const INDUSTRIAL_UNITS_GEO: IndustrialUnitGeo[] = [
  ["sim_unit_001", "Arulpuram CETP Dyeing Unit 001", 11.0835, 77.321, "Dyeing & Bleaching", "COMPLIANT", "●", 92, 145, 0.72],
  ["sim_unit_002", "Veerapandi Dyeing Unit 002", 11.074, 77.352, "Textile Processing", "COMPLIANT", "●", 89, 110, 0.68],
  ["sim_unit_003", "Mangalam Road Unit 003", 11.102, 77.284, "ZLD Dyeing Unit", "WARNING", "▲", 84, 160, 0.64],
  ["sim_unit_004", "Kasipalayam Dyeing Unit 004", 11.119, 77.395, "Garment Washing", "COMPLIANT", "●", 94, 98, 0.74],
  ["sim_unit_005", "Rayapuram Processing Unit 005", 11.114, 77.351, "Yarn Dyeing", "COMPLIANT", "●", 91, 125, 0.7],
  ["sim_unit_006", "Tiruppur North CETP Unit 006", 11.135, 77.348, "CETP Member Facility", "COMPLIANT", "●", 95, 210, 0.73],
  ["sim_unit_007", "Angeripalayam Processing 007", 11.142, 77.331, "Fabric Processing", "INVESTIGATE", "!", 76, 185, 0.6],
  ["sim_unit_008", "Murugampalayam Dyeing 008", 11.089, 77.362, "Textile Finishing", "COMPLIANT", "●", 88, 105, 0.69],
  ["sim_unit_009", "Nallur Industrial Cluster 009", 11.078, 77.378, "Dyeing Unit", "COMPLIANT", "●", 90, 130, 0.67],
  ["sim_unit_010", "Palayakkarai Hub Unit 010", 11.111, 77.442, "Textile Processing", "WARNING", "▲", 81, 140, 0.63],
  ["sim_unit_011", "Uthukuli Road Unit 011", 11.128, 77.412, "Bleaching & Dyeing", "COMPLIANT", "●", 93, 115, 0.71],
  ["sim_unit_012", "Vijayapuram Processing 012", 11.096, 77.338, "ZLD Facility", "COMPLIANT", "●", 96, 175, 0.75],
].map(([unit_id, name, lat, lon, type, status, symbol, reuse, flow, confidence]) => ({
  unit_id: unit_id as string,
  name: name as string,
  lat: lat as number,
  lon: lon as number,
  type: type as string,
  status: status as IndustrialUnitGeo["status"],
  symbol: symbol as string,
  reuse: reuse as number,
  flow: flow as number,
  sourceType: "SIMULATED" as const,
  provenance: "SIMULATED_DEMONSTRATION" as const,
  ledgerLinked: false as const,
  source: SYNTHETIC_SOURCE,
  confidence: confidence as number,
}));

export interface IndustrialOutfall {
  outfall_id: string;
  unit_id: string;
  lat: number;
  lon: number;
  flow_rate: number;
  pollutant: string;
  concentration: number;
  sourceType: "SIMULATED";
  provenance: "SIMULATED_DEMONSTRATION";
  source: string;
  confidence: number;
}

/** Synthetic model inputs. Flow/concentration values are demonstration indices, not observations. */
export const INDUSTRIAL_OUTFALLS: IndustrialOutfall[] = INDUSTRIAL_UNITS_GEO.map((unit, index) => ({
  outfall_id: `sim_outfall_${String(index + 1).padStart(3, "0")}`,
  unit_id: unit.unit_id,
  lat: unit.lat + (index % 2 === 0 ? 0.00018 : -0.00015),
  lon: unit.lon + (index % 3 === 0 ? 0.00016 : -0.00012),
  flow_rate: 22 + index * 3,
  pollutant: "Synthetic dye indicator",
  concentration: 18 + (index % 5) * 6,
  sourceType: "SIMULATED",
  provenance: "SIMULATED_DEMONSTRATION",
  source: SYNTHETIC_SOURCE,
  confidence: unit.confidence,
}));

export interface IndustrialOutfallConnection {
  unit: IndustrialUnitGeo;
  outfall: IndustrialOutfall;
  outfallPosition: THREE.Vector3;
  waterwayPosition: THREE.Vector3;
  waterwayT: number;
  sourceStrength: number;
  normalizedSourceStrength: number;
  connectionLabel: "SIMULATED DISCHARGE PATH";
}

export interface IndustrialBuilderResult {
  unitsGroup: THREE.Group;
  dischargePathsGroup: THREE.Group;
  outfallConnections: IndustrialOutfallConnection[];
  renderedCount: number;
  skippedOutOfBoundsOrNoDataCount: number;
}

export interface BuildIndustrialLayerOptions {
  bounds?: GeographicBounds;
}

function nearestPointOnCurve(curve: THREE.CatmullRomCurve3, point: THREE.Vector3) {
  const steps = 512;
  let nearest = curve.getPoint(0);
  let nearestT = 0;
  let nearestDistance = Infinity;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const candidate = curve.getPoint(t);
    const distance = candidate.distanceToSquared(point);
    if (distance < nearestDistance) {
      nearest = candidate;
      nearestT = t;
      nearestDistance = distance;
    }
  }
  return { position: nearest, t: nearestT };
}

/**
 * Builds explicitly labelled simulated demonstration facilities and hypothetical discharge paths,
 * grounded onto Copernicus DEM / rendered terrain surface inside canvas bounds.
 */
export function buildIndustrialLayer(
  ctx: LayerBuilderContext,
  options: BuildIndustrialLayerOptions = {},
): IndustrialBuilderResult {
  const unitsGroup = new THREE.Group();
  unitsGroup.name = "Layer_Industrial_Units_Simulated";
  const dischargePathsGroup = new THREE.Group();
  dischargePathsGroup.name = "Layer_Simulated_Discharge_Paths";

  const bounds = options.bounds ?? getTerrainCanvasBounds();
  const connections: IndustrialOutfallConnection[] = [];
  const strengths = INDUSTRIAL_OUTFALLS.map((outfall) => outfall.flow_rate * outfall.concentration);
  const maxStrength = Math.max(...strengths, 1);

  // Shared geometries & base materials across all simulated industrial facility assemblies
  const padGeo = new THREE.CylinderGeometry(0.65, 0.65, 0.04, 24);
  const padMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5 });
  const buildingGeo = new THREE.BoxGeometry(1.2, 0.65, 0.9);
  const buildingMat = new THREE.MeshStandardMaterial({
    color: 0xd1d5db,
    roughness: 0.6,
    metalness: 0.05,
  });
  const roofGeo = new THREE.BoxGeometry(1.1, 0.2, 0.7);
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x9ca3af,
    roughness: 0.5,
    metalness: 0.05,
  });
  const stackGeo = new THREE.CylinderGeometry(0.08, 0.1, 0.9, 12);
  const stackMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.5,
    metalness: 0.2,
  });
  const dotGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.1, 24);
  const outfallGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.08, 16);
  const outfallMat = new THREE.MeshStandardMaterial({ color: 0xfdba74, roughness: 0.3 });
  const lineMat = new THREE.LineBasicMaterial({
    color: 0x0d9488,
    transparent: true,
    opacity: 0.5,
  });

  const statusMatCache = new Map<number, THREE.MeshStandardMaterial>();
  const getStatusMaterial = (hex: number) => {
    const cached = statusMatCache.get(hex);
    if (cached) return cached;
    const mat = new THREE.MeshStandardMaterial({
      color: hex,
      roughness: 0.3,
      emissive: hex,
      emissiveIntensity: 0.2,
    });
    statusMatCache.set(hex, mat);
    return mat;
  };

  let renderedCount = 0;
  let skippedOutOfBoundsOrNoDataCount = 0;

  INDUSTRIAL_UNITS_GEO.forEach((unit, index) => {
    if (!isPointWithinBounds(unit.lat, unit.lon, bounds)) {
      skippedOutOfBoundsOrNoDataCount++;
      return;
    }

    const facilityGround = sampleGroundedWorldPosition(
      unit.lat,
      unit.lon,
      ctx,
      INDUSTRIAL_SURFACE_CLEARANCE,
    );
    if (!facilityGround.available) {
      skippedOutOfBoundsOrNoDataCount++;
      return;
    }

    renderedCount++;
    const group = new THREE.Group();
    group.position.copy(facilityGround.position);

    const statusColor =
      unit.status === "INVESTIGATE"
        ? 0xb91c1c
        : unit.status === "WARNING"
          ? 0xfdba74
          : 0x0d9488;

    const padMesh = new THREE.Mesh(padGeo, padMat);
    padMesh.position.y = 0.02;
    group.add(padMesh);

    const mainBuilding = new THREE.Mesh(buildingGeo, buildingMat);
    mainBuilding.position.y = 0.35;
    mainBuilding.castShadow = true;
    mainBuilding.receiveShadow = true;
    group.add(mainBuilding);

    const roofMesh = new THREE.Mesh(roofGeo, roofMat);
    roofMesh.position.y = 0.75;
    roofMesh.castShadow = true;
    group.add(roofMesh);

    const stackMesh = new THREE.Mesh(stackGeo, stackMat);
    stackMesh.position.set(0.38, 0.65, 0.2);
    stackMesh.castShadow = true;
    group.add(stackMesh);

    const innerDot = new THREE.Mesh(dotGeo, getStatusMaterial(statusColor));
    innerDot.position.y = 0.88;
    innerDot.userData = {
      type: "unit",
      provenance: "SIMULATED_DEMONSTRATION",
      isSimulated: true,
      data: {
        unit,
        outfall: INDUSTRIAL_OUTFALLS[index],
        sourceStrength: strengths[index],
        normalizedSourceStrength: strengths[index] / maxStrength,
        connectionLabel: "SIMULATED DISCHARGE PATH",
        groundElevationMeters:
          facilityGround.elevationMeters !== null
            ? Number(facilityGround.elevationMeters.toFixed(1))
            : null,
      },
    };
    group.add(innerDot);
    ctx.interactiveObjects.push(innerDot);
    unitsGroup.add(group);

    const outfall = INDUSTRIAL_OUTFALLS[index];
    if (!isPointWithinBounds(outfall.lat, outfall.lon, bounds)) {
      return;
    }
    const outfallGround = sampleGroundedWorldPosition(
      outfall.lat,
      outfall.lon,
      ctx,
      INDUSTRIAL_SURFACE_CLEARANCE,
    );
    if (!outfallGround.available) {
      return;
    }

    const outfallMarker = new THREE.Mesh(outfallGeo, outfallMat);
    outfallMarker.position.copy(outfallGround.position);
    outfallMarker.userData = {
      type: "outfall",
      provenance: "SIMULATED_DEMONSTRATION",
      isSimulated: true,
      data: {
        unit,
        outfall,
        sourceStrength: strengths[index],
        normalizedSourceStrength: strengths[index] / maxStrength,
        connectionLabel: "SIMULATED DISCHARGE PATH",
        groundElevationMeters:
          outfallGround.elevationMeters !== null
            ? Number(outfallGround.elevationMeters.toFixed(1))
            : null,
      },
    };
    dischargePathsGroup.add(outfallMarker);
    ctx.interactiveObjects.push(outfallMarker);

    if (ctx.activeWaterwayCurve) {
      const nearest = nearestPointOnCurve(ctx.activeWaterwayCurve, outfallGround.position);
      const connection: IndustrialOutfallConnection = {
        unit,
        outfall,
        outfallPosition: outfallGround.position,
        waterwayPosition: nearest.position,
        waterwayT: nearest.t,
        sourceStrength: strengths[index],
        normalizedSourceStrength: strengths[index] / maxStrength,
        connectionLabel: "SIMULATED DISCHARGE PATH",
      };
      connections.push(connection);

      const geometry = new THREE.BufferGeometry().setFromPoints([
        outfallGround.position,
        nearest.position,
      ]);
      const path = new THREE.Line(geometry, lineMat);
      path.userData = {
        type: "outfall",
        provenance: "SIMULATED_DEMONSTRATION",
        isSimulated: true,
        data: {
          unit,
          outfall,
          sourceStrength: connection.sourceStrength,
          normalizedSourceStrength: connection.normalizedSourceStrength,
          connectionLabel: connection.connectionLabel,
        },
      };
      dischargePathsGroup.add(path);
      ctx.interactiveObjects.push(path);
    }
  });

  if (renderedCount === 0) {
    padGeo.dispose();
    padMat.dispose();
    buildingGeo.dispose();
    buildingMat.dispose();
    roofGeo.dispose();
    roofMat.dispose();
    stackGeo.dispose();
    stackMat.dispose();
    dotGeo.dispose();
    outfallGeo.dispose();
    outfallMat.dispose();
    lineMat.dispose();
    for (const mat of statusMatCache.values()) {
      mat.dispose();
    }
  } else if (connections.length === 0) {
    lineMat.dispose();
  }

  return {
    unitsGroup,
    dischargePathsGroup,
    outfallConnections: connections,
    renderedCount,
    skippedOutOfBoundsOrNoDataCount,
  };
}
