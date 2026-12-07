import * as THREE from "three";
import { isPointWithinBounds, sampleGroundedWorldPosition } from "./sensors";
import { getTerrainCanvasBounds } from "./terrain";
import { LayerBuilderContext } from "./types";

export interface InfrastructureBuilderResult {
  infrastructureGroup: THREE.Group;
}

const INFRA_SURFACE_CLEARANCE = 0.015;

/**
 * Restrained procedural city-life infrastructure: streetlights, utility poles, vehicles, and industrial transport,
 * batched into <=6 InstancedMesh draw calls grounded cleanly onto terrain.
 * Explicitly documented as SIMULATED_DEMONSTRATION visual context (not surveyed observations).
 */
export function buildInfrastructureLayer(ctx: LayerBuilderContext): InfrastructureBuilderResult {
  const infrastructureGroup = new THREE.Group();
  infrastructureGroup.name = "Layer_Infrastructure";

  const bounds = getTerrainCanvasBounds();
  const corridorPoints = [
    { lat: 11.108, lon: 77.335 },
    { lat: 11.112, lon: 77.342 },
    { lat: 11.115, lon: 77.35 },
    { lat: 11.118, lon: 77.36 },
    { lat: 11.122, lon: 77.37 },
    { lat: 11.125, lon: 77.38 },
  ];

  const polePositions: THREE.Vector3[] = [];
  const lampPositions: THREE.Vector3[] = [];
  const carPositions: Array<{ pos: THREE.Vector3; isBlue: boolean }> = [];
  const truckPositions: THREE.Vector3[] = [];

  corridorPoints.forEach((pt, idx) => {
    if (!isPointWithinBounds(pt.lat, pt.lon, bounds)) return;
    const ground = sampleGroundedWorldPosition(pt.lat, pt.lon, ctx, INFRA_SURFACE_CLEARANCE);
    if (!ground.available) return;

    const pos = ground.position;
    polePositions.push(new THREE.Vector3(pos.x + 0.6, pos.y + 0.6, pos.z));
    lampPositions.push(new THREE.Vector3(pos.x + 0.6, pos.y + 1.2, pos.z + 0.12));

    const vehBase = new THREE.Vector3(pos.x - 0.4, pos.y, pos.z + (idx % 2 === 0 ? 1.2 : -1.2));
    if (idx % 2 === 0) {
      carPositions.push({ pos: vehBase, isBlue: idx % 4 === 0 });
    } else {
      truckPositions.push(vehBase);
    }
  });

  if (polePositions.length === 0) {
    return { infrastructureGroup };
  }

  const dummy = new THREE.Object3D();
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.6, metalness: 0.4 });

  // 1. Poles (InstancedMesh)
  const polesBatch = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.04, 0.05, 1.2, 6),
    poleMat,
    polePositions.length,
  );
  polesBatch.name = "Infra_Streetlight_Poles_Batch";
  polesBatch.userData = { type: "infrastructure", provenance: "SIMULATED_DEMONSTRATION" };
  polePositions.forEach((p, i) => {
    dummy.position.copy(p);
    dummy.updateMatrix();
    polesBatch.setMatrixAt(i, dummy.matrix);
  });
  polesBatch.instanceMatrix.needsUpdate = true;
  polesBatch.computeBoundingSphere();
  infrastructureGroup.add(polesBatch);

  // 2. Streetlight Lamps (InstancedMesh)
  const lampsBatch = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.18, 0.08, 0.35),
    new THREE.MeshBasicMaterial({ color: 0xfef08a }),
    lampPositions.length,
  );
  lampsBatch.name = "Infra_Streetlight_Lamps_Batch";
  lampsBatch.userData = { type: "infrastructure", provenance: "SIMULATED_DEMONSTRATION" };
  lampPositions.forEach((p, i) => {
    dummy.position.copy(p);
    dummy.updateMatrix();
    lampsBatch.setMatrixAt(i, dummy.matrix);
  });
  lampsBatch.instanceMatrix.needsUpdate = true;
  lampsBatch.computeBoundingSphere();
  infrastructureGroup.add(lampsBatch);

  // 3 & 4. Cars (CarBodies + CarRoofs InstancedMeshes, instance-colored blue/white)
  if (carPositions.length > 0) {
    const carBodiesBatch = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.45, 0.22, 0.9),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 }),
      carPositions.length,
    );
    carBodiesBatch.name = "Infra_Car_Bodies_Batch";
    carBodiesBatch.userData = { type: "vehicle", provenance: "SIMULATED_DEMONSTRATION" };

    const carRoofsBatch = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.38, 0.18, 0.5),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.3 }),
      carPositions.length,
    );
    carRoofsBatch.name = "Infra_Car_Roofs_Batch";
    carRoofsBatch.userData = { type: "vehicle", provenance: "SIMULATED_DEMONSTRATION" };

    const blueColor = new THREE.Color(0x0284c7);
    const whiteColor = new THREE.Color(0xe2e8f0);
    carPositions.forEach(({ pos, isBlue }, i) => {
      dummy.position.set(pos.x, pos.y + 0.11, pos.z);
      dummy.updateMatrix();
      carBodiesBatch.setMatrixAt(i, dummy.matrix);
      carBodiesBatch.setColorAt(i, isBlue ? blueColor : whiteColor);

      dummy.position.set(pos.x, pos.y + 0.28, pos.z - 0.05);
      dummy.updateMatrix();
      carRoofsBatch.setMatrixAt(i, dummy.matrix);
    });
    carBodiesBatch.instanceMatrix.needsUpdate = true;
    if (carBodiesBatch.instanceColor) carBodiesBatch.instanceColor.needsUpdate = true;
    carRoofsBatch.instanceMatrix.needsUpdate = true;
    carBodiesBatch.computeBoundingSphere();
    carRoofsBatch.computeBoundingSphere();
    infrastructureGroup.add(carBodiesBatch);
    infrastructureGroup.add(carRoofsBatch);
  }

  // 5 & 6. Trucks (TruckBodies + TruckCabins InstancedMeshes sharing poleMat)
  if (truckPositions.length > 0) {
    const truckBodiesBatch = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.65, 0.45, 1.5),
      new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.5, metalness: 0.2 }),
      truckPositions.length,
    );
    truckBodiesBatch.name = "Infra_Truck_Bodies_Batch";
    truckBodiesBatch.userData = { type: "vehicle", provenance: "SIMULATED_DEMONSTRATION" };

    const truckCabinsBatch = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.62, 0.35, 0.5),
      poleMat,
      truckPositions.length,
    );
    truckCabinsBatch.name = "Infra_Truck_Cabins_Batch";
    truckCabinsBatch.userData = { type: "vehicle", provenance: "SIMULATED_DEMONSTRATION" };

    truckPositions.forEach((pos, i) => {
      dummy.position.set(pos.x, pos.y + 0.225, pos.z - 0.2);
      dummy.updateMatrix();
      truckBodiesBatch.setMatrixAt(i, dummy.matrix);

      dummy.position.set(pos.x, pos.y + 0.175, pos.z + 0.6);
      dummy.updateMatrix();
      truckCabinsBatch.setMatrixAt(i, dummy.matrix);
    });
    truckBodiesBatch.instanceMatrix.needsUpdate = true;
    truckCabinsBatch.instanceMatrix.needsUpdate = true;
    truckBodiesBatch.computeBoundingSphere();
    truckCabinsBatch.computeBoundingSphere();
    infrastructureGroup.add(truckBodiesBatch);
    infrastructureGroup.add(truckCabinsBatch);
  }

  return {
    infrastructureGroup,
  };
}
