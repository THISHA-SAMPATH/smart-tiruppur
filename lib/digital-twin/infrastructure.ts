import * as THREE from "three";
import { isPointWithinBounds, sampleGroundedWorldPosition } from "./sensors";
import { getTerrainCanvasBounds } from "./terrain";
import { LayerBuilderContext } from "./types";

export interface InfrastructureBuilderResult {
  infrastructureGroup: THREE.Group;
}

const INFRA_SURFACE_CLEARANCE = 0.015;

/**
 * Restrained procedural city-life infrastructure: streetlights, utility poles, vehicles, and industrial transport.
 * Explicitly documented as PROCEDURAL / REPRESENTATIVE visual context (not surveyed observations).
 */
export function buildInfrastructureLayer(ctx: LayerBuilderContext): InfrastructureBuilderResult {
  const infrastructureGroup = new THREE.Group();
  infrastructureGroup.name = "Layer_Infrastructure";

  const bounds = getTerrainCanvasBounds();

  const poleGeo = new THREE.CylinderGeometry(0.04, 0.05, 1.2, 6);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.6, metalness: 0.4 });

  const lampGeo = new THREE.BoxGeometry(0.18, 0.08, 0.35);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

  const carBodyGeo = new THREE.BoxGeometry(0.45, 0.22, 0.9);
  const carRoofGeo = new THREE.BoxGeometry(0.38, 0.18, 0.5);
  const carMat1 = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.3 });
  const carMat2 = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.3 });

  const truckBodyGeo = new THREE.BoxGeometry(0.65, 0.45, 1.5);
  const truckCabinGeo = new THREE.BoxGeometry(0.62, 0.35, 0.5);
  const truckMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.5, metalness: 0.2 });

  const corridorPoints = [
    { lat: 11.108, lon: 77.335 },
    { lat: 11.112, lon: 77.342 },
    { lat: 11.115, lon: 77.35 },
    { lat: 11.118, lon: 77.36 },
    { lat: 11.122, lon: 77.37 },
    { lat: 11.125, lon: 77.38 },
  ];

  let placedCount = 0;

  corridorPoints.forEach((pt, idx) => {
    if (!isPointWithinBounds(pt.lat, pt.lon, bounds)) return;
    const ground = sampleGroundedWorldPosition(pt.lat, pt.lon, ctx, INFRA_SURFACE_CLEARANCE);
    if (!ground.available) return;

    placedCount++;
    const pos = ground.position;

    const lightGroup = new THREE.Group();
    lightGroup.position.set(pos.x + 0.6, pos.y, pos.z);

    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.y = 0.6;
    lightGroup.add(pole);

    const lamp = new THREE.Mesh(lampGeo, lampMat);
    lamp.position.set(0, 1.2, 0.12);
    lightGroup.add(lamp);

    lightGroup.userData = {
      type: "infrastructure",
      name: "Urban Streetlight Pole (Procedural)",
      provenance: "SIMULATED_DEMONSTRATION",
    };
    infrastructureGroup.add(lightGroup);

    const vehGroup = new THREE.Group();
    vehGroup.position.set(pos.x - 0.4, pos.y, pos.z + (idx % 2 === 0 ? 1.2 : -1.2));

    if (idx % 2 === 0) {
      const body = new THREE.Mesh(carBodyGeo, idx % 4 === 0 ? carMat1 : carMat2);
      body.position.y = 0.11;
      const roof = new THREE.Mesh(carRoofGeo, carMat2);
      roof.position.set(0, 0.28, -0.05);
      vehGroup.add(body);
      vehGroup.add(roof);
      vehGroup.userData = {
        type: "vehicle",
        name: "Representative Urban Road Vehicle (Procedural)",
        provenance: "SIMULATED_DEMONSTRATION",
      };
    } else {
      const body = new THREE.Mesh(truckBodyGeo, truckMat);
      body.position.set(0, 0.225, -0.2);
      const cabin = new THREE.Mesh(truckCabinGeo, poleMat);
      cabin.position.set(0, 0.175, 0.6);
      vehGroup.add(body);
      vehGroup.add(cabin);
      vehGroup.userData = {
        type: "vehicle",
        name: "Representative Industrial Transport Truck (Procedural)",
        provenance: "SIMULATED_DEMONSTRATION",
      };
    }

    infrastructureGroup.add(vehGroup);
  });

  if (placedCount === 0) {
    poleGeo.dispose();
    poleMat.dispose();
    lampGeo.dispose();
    lampMat.dispose();
    carBodyGeo.dispose();
    carRoofGeo.dispose();
    carMat1.dispose();
    carMat2.dispose();
    truckBodyGeo.dispose();
    truckCabinGeo.dispose();
    truckMat.dispose();
  }

  return {
    infrastructureGroup,
  };
}
