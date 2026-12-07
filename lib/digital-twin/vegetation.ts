import * as THREE from "three";
import { isPointWithinBounds, sampleGroundedWorldPosition } from "./sensors";
import { getTerrainCanvasBounds } from "./terrain";
import { LayerBuilderContext } from "./types";

export interface VegetationBuilderResult {
  vegetationGroup: THREE.Group;
}

const VEGETATION_SURFACE_CLEARANCE = 0.015;

/**
 * Restrained procedural urban tree canopy and riparian green buffer.
 * Explicitly documented as SIMULATED_DEMONSTRATION visual context (not surveyed observations).
 */
export function buildVegetationLayer(ctx: LayerBuilderContext): VegetationBuilderResult {
  const vegetationGroup = new THREE.Group();
  vegetationGroup.name = "Layer_Vegetation";

  const bounds = getTerrainCanvasBounds();

  const trunkGeo = new THREE.CylinderGeometry(0.08, 0.12, 0.7, 6);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 });

  const foliageGeo = new THREE.DodecahedronGeometry(0.45, 1);
  const foliageMat1 = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.7 });
  const foliageMat2 = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.7 });

  const treeCount = 45;
  let placedCount = 0;

  for (let i = 0; i < treeCount; i++) {
    const angle = (i / treeCount) * Math.PI * 2;
    const lat = 11.11 + Math.sin(angle * 3) * 0.022;
    const lon = 77.27 + (i / treeCount) * 0.12;

    if (!isPointWithinBounds(lat, lon, bounds)) continue;
    const ground = sampleGroundedWorldPosition(lat, lon, ctx, VEGETATION_SURFACE_CLEARANCE);
    if (!ground.available) continue;

    placedCount++;
    const treeGroup = new THREE.Group();
    treeGroup.position.copy(ground.position);

    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.y = 0.35;
    treeGroup.add(trunk);

    const foliage = new THREE.Mesh(foliageGeo, i % 2 === 0 ? foliageMat1 : foliageMat2);
    foliage.position.y = 0.85;
    foliage.scale.set(1 + (i % 3) * 0.15, 1 + (i % 2) * 0.2, 1 + (i % 3) * 0.15);
    treeGroup.add(foliage);

    treeGroup.userData = {
      type: "vegetation",
      name: "Urban Tree / Riparian Canopy (Procedural)",
      provenance: "SIMULATED_DEMONSTRATION",
      provenanceNote: "Representative tree canopy added for spatial visual context. Not a surveyed tree inventory.",
    };

    vegetationGroup.add(treeGroup);
  }

  if (placedCount === 0) {
    trunkGeo.dispose();
    trunkMat.dispose();
    foliageGeo.dispose();
    foliageMat1.dispose();
    foliageMat2.dispose();
  }

  return {
    vegetationGroup,
  };
}
