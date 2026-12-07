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

export interface IndustrialUnitInstanceData {
  unit: IndustrialUnitGeo;
  outfall: IndustrialOutfall;
  sourceStrength: number;
  normalizedSourceStrength: number;
  connectionLabel: "SIMULATED DISCHARGE PATH";
  groundElevationMeters: number | null;
  downstreamSensorCount?: number;
  position: THREE.Vector3;
}

export interface IndustrialOutfallInstanceData {
  unit: IndustrialUnitGeo;
  outfall: IndustrialOutfall;
  sourceStrength: number;
  normalizedSourceStrength: number;
  connectionLabel: "SIMULATED DISCHARGE PATH";
  groundElevationMeters: number | null;
  downstreamSensorCount?: number;
}

export interface IndustrialBuilderResult {
  unitsGroup: THREE.Group;
  dischargePathsGroup: THREE.Group;
  outfallConnections: IndustrialOutfallConnection[];
  unitInstances: IndustrialUnitInstanceData[];
  outfallInstances: IndustrialOutfallInstanceData[];
  renderedCount: number;
  skippedOutOfBoundsOrNoDataCount: number;
}

export interface BuildIndustrialLayerOptions {
  bounds?: GeographicBounds;
}

const traceScaleDummy = new THREE.Object3D();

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
 * Resolves a raycast hit against a batched/instanced industrial unit mesh back to its exact facility data.
 */
export function resolveIndustrialUnitHit(
  object: THREE.Object3D,
  instanceId?: number,
): IndustrialUnitInstanceData | null {
  const records = object.userData?.unitRecords as IndustrialUnitInstanceData[] | undefined;
  if (Array.isArray(records) && typeof instanceId === "number") {
    return records[instanceId] ?? null;
  }
  return (object.userData?.data as IndustrialUnitInstanceData | undefined) ?? null;
}

/**
 * Resolves a raycast hit against an instanced outfall disc or batched discharge LineSegments back to its outfall data.
 */
export function resolveOutfallHit(
  object: THREE.Object3D,
  instanceId?: number,
  vertexIndex?: number,
): IndustrialOutfallInstanceData | null {
  const records = object.userData?.outfallRecords as IndustrialOutfallInstanceData[] | undefined;
  if (Array.isArray(records)) {
    if (typeof instanceId === "number") {
      return records[instanceId] ?? null;
    }
    if (typeof vertexIndex === "number" && vertexIndex >= 0) {
      return records[Math.floor(vertexIndex / 2)] ?? null;
    }
  }
  return (object.userData?.data as IndustrialOutfallInstanceData | undefined) ?? null;
}

/**
 * Updates per-instance scales of the 5 instanced industrial unit meshes around each unit's ground anchor
 * without rebuilding geometries during TRACE mode entry/exit. Returns the highlighted unit world position.
 */
export function applyIndustrialTraceHighlight(
  unitsRoot: THREE.Object3D | null | undefined,
  selectedUnitId: string | null,
): THREE.Vector3 | null {
  if (!unitsRoot) return null;

  let activeUnitPos: THREE.Vector3 | null = null;
  unitsRoot.traverse((child) => {
    if (!(child instanceof THREE.InstancedMesh)) return;
    const records = child.userData?.unitRecords as IndustrialUnitInstanceData[] | undefined;
    const localOffset = child.userData?.partOffset as [number, number, number] | undefined;
    if (!Array.isArray(records) || !localOffset) return;

    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const scale = selectedUnitId ? (rec.unit.unit_id === selectedUnitId ? 1.4 : 0.65) : 1.0;
      if (selectedUnitId && rec.unit.unit_id === selectedUnitId && activeUnitPos === null) {
        activeUnitPos = rec.position.clone();
      }
      traceScaleDummy.position.set(
        rec.position.x + localOffset[0] * scale,
        rec.position.y + localOffset[1] * scale,
        rec.position.z + localOffset[2] * scale,
      );
      traceScaleDummy.scale.set(scale, scale, scale);
      traceScaleDummy.updateMatrix();
      child.setMatrixAt(i, traceScaleDummy.matrix);
    }
    child.instanceMatrix.needsUpdate = true;
    child.computeBoundingSphere();
  });

  return activeUnitPos;
}

/**
 * Builds instanced simulated demonstration facilities (5 draw calls) and batched outfall/discharge
 * geometry (<=2 draw calls), grounded onto Copernicus DEM / rendered terrain surface inside canvas bounds.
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

  const unitInstances: IndustrialUnitInstanceData[] = [];
  const outfallInstances: IndustrialOutfallInstanceData[] = [];
  const outfallPositions: THREE.Vector3[] = [];
  const lineOutfallRecords: IndustrialOutfallInstanceData[] = [];
  const dischargeLinePositions: number[] = [];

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

    const unitRecord: IndustrialUnitInstanceData = {
      unit,
      outfall: INDUSTRIAL_OUTFALLS[index],
      sourceStrength: strengths[index],
      normalizedSourceStrength: strengths[index] / maxStrength,
      connectionLabel: "SIMULATED DISCHARGE PATH",
      groundElevationMeters:
        facilityGround.elevationMeters !== null
          ? Number(facilityGround.elevationMeters.toFixed(1))
          : null,
      position: facilityGround.position.clone(),
    };
    unitInstances.push(unitRecord);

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

    const outfallRecord: IndustrialOutfallInstanceData = {
      unit,
      outfall,
      sourceStrength: strengths[index],
      normalizedSourceStrength: strengths[index] / maxStrength,
      connectionLabel: "SIMULATED DISCHARGE PATH",
      groundElevationMeters:
        outfallGround.elevationMeters !== null
          ? Number(outfallGround.elevationMeters.toFixed(1))
          : null,
    };
    outfallInstances.push(outfallRecord);
    outfallPositions.push(outfallGround.position.clone());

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

      dischargeLinePositions.push(
        outfallGround.position.x,
        outfallGround.position.y,
        outfallGround.position.z,
        nearest.position.x,
        nearest.position.y,
        nearest.position.z,
      );
      lineOutfallRecords.push(outfallRecord);
    }
  });

  // 1. Emit 5 InstancedMesh draw calls for simulated facility assemblies
  if (unitInstances.length > 0) {
    const count = unitInstances.length;
    const dummy = new THREE.Object3D();

    const makeUnitBatch = (
      name: string,
      geometry: THREE.BufferGeometry,
      material: THREE.Material,
      partOffset: [number, number, number],
      options: { castShadow?: boolean; receiveShadow?: boolean; interactive?: boolean } = {},
    ) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.name = name;
      mesh.castShadow = Boolean(options.castShadow);
      mesh.receiveShadow = Boolean(options.receiveShadow);
      mesh.frustumCulled = false;
      mesh.userData = {
        ...(options.interactive ? { type: "unit" } : { type: "unit_visual" }),
        provenance: "SIMULATED_DEMONSTRATION",
        isSimulated: true,
        isInstancedUnits: true,
        partOffset,
        unitRecords: unitInstances,
      };
      for (let i = 0; i < count; i++) {
        const pos = unitInstances[i].position;
        dummy.position.set(
          pos.x + partOffset[0],
          pos.y + partOffset[1],
          pos.z + partOffset[2],
        );
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
      unitsGroup.add(mesh);
      if (options.interactive) {
        ctx.interactiveObjects.push(mesh);
      }
      return mesh;
    };

    makeUnitBatch(
      "Simulated_Units_Pads_Batch",
      new THREE.CylinderGeometry(0.65, 0.65, 0.04, 24),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5 }),
      [0, 0.02, 0],
    );
    makeUnitBatch(
      "Simulated_Units_Bodies_Batch",
      new THREE.BoxGeometry(1.2, 0.65, 0.9),
      new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.6, metalness: 0.05 }),
      [0, 0.35, 0],
      { castShadow: true, receiveShadow: true, interactive: true },
    );
    makeUnitBatch(
      "Simulated_Units_Roofs_Batch",
      new THREE.BoxGeometry(1.1, 0.2, 0.7),
      new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.5, metalness: 0.05 }),
      [0, 0.75, 0],
      { castShadow: true },
    );
    makeUnitBatch(
      "Simulated_Units_Stacks_Batch",
      new THREE.CylinderGeometry(0.08, 0.1, 0.9, 12),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.5, metalness: 0.2 }),
      [0.38, 0.65, 0.2],
      { castShadow: true },
    );

    const statusDotsMesh = makeUnitBatch(
      "Simulated_Units_Status_Dots_Batch",
      new THREE.CylinderGeometry(0.25, 0.25, 0.1, 24),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.3,
        emissive: 0x0f172a,
        emissiveIntensity: 0.12,
      }),
      [0, 0.88, 0],
      { interactive: true },
    );
    const col = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const status = unitInstances[i].unit.status;
      const hex =
        status === "INVESTIGATE"
          ? 0xb91c1c
          : status === "WARNING"
            ? 0xfdba74
            : 0x0d9488;
      col.setHex(hex);
      statusDotsMesh.setColorAt(i, col);
    }
    if (statusDotsMesh.instanceColor) statusDotsMesh.instanceColor.needsUpdate = true;
  }

  // 2. Emit 1 InstancedMesh for outfall markers + 1 LineSegments batch for discharge paths
  if (outfallInstances.length > 0) {
    const dummy = new THREE.Object3D();
    const outfallMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.3, 0.3, 0.08, 16),
      new THREE.MeshStandardMaterial({ color: 0xfdba74, roughness: 0.3 }),
      outfallInstances.length,
    );
    outfallMesh.name = "Simulated_Outfalls_Batch";
    outfallMesh.frustumCulled = false;
    outfallMesh.userData = {
      type: "outfall",
      provenance: "SIMULATED_DEMONSTRATION",
      isSimulated: true,
      isInstancedOutfalls: true,
      outfallRecords: outfallInstances,
    };
    for (let i = 0; i < outfallInstances.length; i++) {
      dummy.position.copy(outfallPositions[i]);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      outfallMesh.setMatrixAt(i, dummy.matrix);
    }
    outfallMesh.instanceMatrix.needsUpdate = true;
    outfallMesh.computeBoundingBox();
    outfallMesh.computeBoundingSphere();
    dischargePathsGroup.add(outfallMesh);
    ctx.interactiveObjects.push(outfallMesh);
  }

  if (dischargeLinePositions.length >= 6) {
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(dischargeLinePositions, 3));
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x0d9488,
      transparent: true,
      opacity: 0.5,
    });
    const lineSegments = new THREE.LineSegments(lineGeo, lineMat);
    lineSegments.name = "Simulated_Discharge_Lines_Batch";
    lineSegments.userData = {
      type: "outfall",
      provenance: "SIMULATED_DEMONSTRATION",
      isSimulated: true,
      isBatchedDischargeLines: true,
      outfallRecords: lineOutfallRecords,
    };
    dischargePathsGroup.add(lineSegments);
    ctx.interactiveObjects.push(lineSegments);
  }

  return {
    unitsGroup,
    dischargePathsGroup,
    outfallConnections: connections,
    unitInstances,
    outfallInstances,
    renderedCount: unitInstances.length,
    skippedOutOfBoundsOrNoDataCount,
  };
}
