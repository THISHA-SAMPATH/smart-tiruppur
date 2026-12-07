import * as THREE from "three";
import { isPointWithinBounds, sampleGroundedWorldPosition } from "./sensors";
import { getTerrainCanvasBounds } from "./terrain";
import { LayerBuilderContext } from "./types";

export interface VegetationBuilderResult {
  vegetationGroup: THREE.Group;
}

const VEGETATION_SURFACE_CLEARANCE = 0.015;

/**
 * Restrained procedural urban tree canopy and riparian green buffer batched into
 * 2 InstancedMesh draw calls (trunks + instance-colored foliage), grounded onto terrain.
 * Explicitly documented as SIMULATED_DEMONSTRATION visual context (not surveyed observations).
 */
export function buildVegetationLayer(ctx: LayerBuilderContext): VegetationBuilderResult {
  const vegetationGroup = new THREE.Group();
  vegetationGroup.name = "Layer_Vegetation";

  const bounds = getTerrainCanvasBounds();
  const treeCount = 45;
  const placed: Array<{ position: THREE.Vector3; index: number }> = [];

  for (let i = 0; i < treeCount; i++) {
    const angle = (i / treeCount) * Math.PI * 2;
    const lat = 11.11 + Math.sin(angle * 3) * 0.022;
    const lon = 77.27 + (i / treeCount) * 0.12;

    if (!isPointWithinBounds(lat, lon, bounds)) continue;
    const ground = sampleGroundedWorldPosition(lat, lon, ctx, VEGETATION_SURFACE_CLEARANCE);
    if (!ground.available) continue;

    placed.push({ position: ground.position, index: i });
  }

  if (placed.length === 0) {
    return { vegetationGroup };
  }

  const count = placed.length;
  const dummy = new THREE.Object3D();

  const trunkGeo = new THREE.CylinderGeometry(0.08, 0.12, 0.7, 6);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 });
  const trunksBatch = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  trunksBatch.name = "Vegetation_Trunks_Batch";
  trunksBatch.userData = {
    type: "vegetation",
    name: "Urban Tree / Riparian Canopy (Procedural)",
    provenance: "SIMULATED_DEMONSTRATION",
  };

  const foliageGeo = new THREE.DodecahedronGeometry(0.45, 1);
  const foliageMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 });
  const foliageBatch = new THREE.InstancedMesh(foliageGeo, foliageMat, count);
  foliageBatch.name = "Vegetation_Foliage_Batch";
  foliageBatch.userData = {
    type: "vegetation",
    name: "Urban Tree / Riparian Canopy (Procedural)",
    provenance: "SIMULATED_DEMONSTRATION",
    provenanceNote: "Representative tree canopy added for spatial visual context. Not a surveyed tree inventory.",
  };

  const colEven = new THREE.Color(0x15803d);
  const colOdd = new THREE.Color(0x16a34a);

  placed.forEach(({ position, index }, slot) => {
    dummy.position.set(position.x, position.y + 0.35, position.z);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    trunksBatch.setMatrixAt(slot, dummy.matrix);

    const sx = 1 + (index % 3) * 0.15;
    const sy = 1 + (index % 2) * 0.2;
    dummy.position.set(position.x, position.y + 0.85, position.z);
    dummy.scale.set(sx, sy, sx);
    dummy.updateMatrix();
    foliageBatch.setMatrixAt(slot, dummy.matrix);
    foliageBatch.setColorAt(slot, index % 2 === 0 ? colEven : colOdd);
  });

  trunksBatch.instanceMatrix.needsUpdate = true;
  foliageBatch.instanceMatrix.needsUpdate = true;
  if (foliageBatch.instanceColor) foliageBatch.instanceColor.needsUpdate = true;
  trunksBatch.computeBoundingSphere();
  foliageBatch.computeBoundingSphere();

  vegetationGroup.add(trunksBatch);
  vegetationGroup.add(foliageBatch);

  return {
    vegetationGroup,
  };
}
