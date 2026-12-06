import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import * as THREE from "three";
import { parseValidatedTerrainGrid } from "../lib/digital-twin/dem-grid";
import {
  createRendererCleanupRegistry,
  disposeObject3DResources,
  filterVisibleTargets,
  hasHoverTooltipChanged,
  isObjectTreeVisible,
  partitionSelectableTargets,
  setSubtreeMaterialOpacity,
  shouldProcessPointerMove,
} from "../lib/digital-twin/renderer-lifecycle";
import { buildTerrainLayer } from "../lib/digital-twin/terrain";
import { buildIndustrialLayer } from "../lib/digital-twin/industrial";
import { buildInfrastructureLayer } from "../lib/digital-twin/infrastructure";
import { buildVegetationLayer } from "../lib/digital-twin/vegetation";
import {
  DEFAULT_VERTICAL_EXAGGERATION,
  elevationMetersToWorldY,
  geoTo3D,
  sampleTerrainGridMeters,
  setActiveTerrainGrid,
  setVerticalExaggeration,
  vector3DToGeo,
} from "../lib/geo/projection";

const DERIVED_GRID_PATH = path.join(
  process.cwd(),
  "data",
  "dem",
  "derived",
  "tiruppur-copernicus-glo30-grid.json",
);

describe("Phase 3A.2D: Three.js Renderer Lifecycle, Disposal & Raycast Optimization", () => {
  afterEach(() => {
    setActiveTerrainGrid(null);
    setVerticalExaggeration(DEFAULT_VERTICAL_EXAGGERATION);
  });

  it("cleans up animation frames, observers, listeners, controls, scene, and renderer idempotently", () => {
    const cancelledRafs: number[] = [];
    let observerDisconnected = false;
    let controlsDisposed = false;
    let rendererDisposed = false;
    let customCleaned = 0;

    const attachedListeners = new Map<string, Set<EventListener>>();
    const makeTarget = (label: string) => ({
      addEventListener(type: string, fn: EventListener) {
        if (!attachedListeners.has(`${label}:${type}`)) {
          attachedListeners.set(`${label}:${type}`, new Set());
        }
        attachedListeners.get(`${label}:${type}`)!.add(fn);
      },
      removeEventListener(type: string, fn: EventListener) {
        attachedListeners.get(`${label}:${type}`)?.delete(fn);
      },
    });

    const canvasEl = {} as HTMLElement;
    let hostContainsCanvas = true;
    let removedChild = false;
    const hostEl = {
      contains: (node: Node | null) => hostContainsCanvas && node === canvasEl,
      removeChild: (node: Node) => {
        if (node === canvasEl) {
          hostContainsCanvas = false;
          removedChild = true;
        }
        return node;
      },
    } as unknown as HTMLElement;

    const cleanup = createRendererCleanupRegistry({
      cancelRaf: (id) => cancelledRafs.push(id),
      hostElement: hostEl,
    });

    const scene = new THREE.Scene();
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const boxMat = new THREE.MeshBasicMaterial({ color: 0x0d9488 });
    let geoDisposeCount = 0;
    let matDisposeCount = 0;
    const origGeoDispose = boxGeo.dispose.bind(boxGeo);
    const origMatDispose = boxMat.dispose.bind(boxMat);
    boxGeo.dispose = () => {
      geoDisposeCount++;
      origGeoDispose();
    };
    boxMat.dispose = () => {
      matDisposeCount++;
      origMatDispose();
    };
    scene.add(new THREE.Mesh(boxGeo, boxMat));

    const canvasTarget = makeTarget("canvas");
    const windowTarget = makeTarget("window");
    const onClick = (() => {}) as EventListener;
    const onMove = (() => {}) as EventListener;
    const onResize = (() => {}) as EventListener;

    cleanup.setScene(scene);
    cleanup.setRenderer({ dispose: () => { rendererDisposed = true; }, domElement: canvasEl });
    cleanup.setControls({ dispose: () => { controlsDisposed = true; } });
    cleanup.setObserver({ disconnect: () => { observerDisconnected = true; } });
    cleanup.setAnimationFrame(101);
    cleanup.setHoverFrame(202);
    cleanup.addListener(canvasTarget, "click", onClick);
    cleanup.addListener(canvasTarget, "mousemove", onMove);
    cleanup.addListener(windowTarget, "resize", onResize);
    cleanup.addCustomCleanup(() => { customCleaned++; });

    const stats1 = cleanup.dispose();
    assert.equal(cleanup.isDisposed(), true);
    assert.deepEqual(cancelledRafs, [101, 202]);
    assert.equal(observerDisconnected, true);
    assert.equal(controlsDisposed, true);
    assert.equal(rendererDisposed, true);
    assert.equal(removedChild, true);
    assert.equal(customCleaned, 1);
    assert.equal(attachedListeners.get("canvas:click")?.size, 0);
    assert.equal(attachedListeners.get("canvas:mousemove")?.size, 0);
    assert.equal(attachedListeners.get("window:resize")?.size, 0);
    assert.equal(geoDisposeCount, 1);
    assert.equal(matDisposeCount, 1);
    assert.equal(stats1.geometriesDisposed, 1);
    assert.equal(stats1.materialsDisposed, 1);
    assert.equal(scene.children.length, 0);

    // Calling dispose again must be a strict no-op (no double disposal)
    const stats2 = cleanup.dispose();
    assert.equal(geoDisposeCount, 1);
    assert.equal(matDisposeCount, 1);
    assert.deepEqual(stats2, {
      geometriesDisposed: 0,
      materialsDisposed: 0,
      texturesDisposed: 0,
    });
  });

  it("deduplicates shared GPU resource disposal and protects resources still used by activeSceneRoot", () => {
    const scene = new THREE.Scene();
    const sharedGroup = new THREE.Group();
    const overlaySubtree = new THREE.Group();
    scene.add(sharedGroup, overlaySubtree);

    const sharedGeo = new THREE.BoxGeometry(1, 1, 1);
    const sharedTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const sharedMat = new THREE.MeshStandardMaterial({ map: sharedTex });
    const uniqueOverlayGeo = new THREE.RingGeometry(1, 2, 16);
    const uniqueOverlayMatA = new THREE.MeshBasicMaterial({ color: 0xff0000 });
    const uniqueOverlayMatB = new THREE.MeshBasicMaterial({ color: 0x00ff00 });

    const disposeCounts = new Map<string, number>();
    const trackDispose = <T extends { dispose: () => void }>(label: string, obj: T): T => {
      const orig = obj.dispose.bind(obj);
      obj.dispose = () => {
        disposeCounts.set(label, (disposeCounts.get(label) ?? 0) + 1);
        orig();
      };
      return obj;
    };

    trackDispose("sharedGeo", sharedGeo);
    trackDispose("sharedTex", sharedTex);
    trackDispose("sharedMat", sharedMat);
    trackDispose("uniqueOverlayGeo", uniqueOverlayGeo);
    trackDispose("uniqueOverlayMatA", uniqueOverlayMatA);
    trackDispose("uniqueOverlayMatB", uniqueOverlayMatB);

    // Sibling meshes sharing resources in static layer + overlay using sharedGeo & unique materials
    sharedGroup.add(new THREE.Mesh(sharedGeo, sharedMat), new THREE.Mesh(sharedGeo, sharedMat));
    overlaySubtree.add(
      new THREE.Mesh(sharedGeo, sharedMat),
      new THREE.Mesh(uniqueOverlayGeo, [uniqueOverlayMatA, uniqueOverlayMatB]),
    );

    // Partial clear of overlaySubtree must dispose unique overlay resources once WITHOUT disposing sharedGeo/sharedMat/sharedTex
    const partialStats = disposeObject3DResources(overlaySubtree, {
      activeSceneRoot: scene,
      clearChildren: true,
    });
    assert.equal(partialStats.geometriesDisposed, 1);
    assert.equal(partialStats.materialsDisposed, 2);
    assert.equal(partialStats.texturesDisposed, 0);
    assert.equal(disposeCounts.get("sharedGeo"), undefined);
    assert.equal(disposeCounts.get("sharedMat"), undefined);
    assert.equal(disposeCounts.get("sharedTex"), undefined);
    assert.equal(disposeCounts.get("uniqueOverlayGeo"), 1);
    assert.equal(disposeCounts.get("uniqueOverlayMatA"), 1);
    assert.equal(disposeCounts.get("uniqueOverlayMatB"), 1);
    assert.equal(overlaySubtree.children.length, 0);

    // Full teardown disposes remaining shared resources strictly once despite two sibling meshes referencing them
    const fullStats = disposeObject3DResources(scene, { clearChildren: true });
    assert.equal(fullStats.geometriesDisposed, 1);
    assert.equal(fullStats.materialsDisposed, 1);
    assert.equal(fullStats.texturesDisposed, 1);
    assert.equal(disposeCounts.get("sharedGeo"), 1);
    assert.equal(disposeCounts.get("sharedMat"), 1);
    assert.equal(disposeCounts.get("sharedTex"), 1);
  });

  it("updates shared multi-material opacity once per unique material instance", () => {
    const group = new THREE.Group();
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xcccccc });
    const geo = new THREE.BoxGeometry(1, 1, 1);
    group.add(new THREE.Mesh(geo, [roofMat, wallMat]), new THREE.Mesh(geo, [roofMat, wallMat]));

    const updatedCount = setSubtreeMaterialOpacity(group, { transparent: true, opacity: 0.12 });
    assert.equal(updatedCount, 2);
    assert.equal(roofMat.transparent, true);
    assert.equal(roofMat.opacity, 0.12);
    assert.equal(wallMat.transparent, true);
    assert.equal(wallMat.opacity, 0.12);

    disposeObject3DResources(group, { clearChildren: true });
  });

  it("partitions selectable click vs hover targets, skips terrain and hidden layers, and deduplicates hover updates", () => {
    const root = new THREE.Group();
    const buildingsGroup = new THREE.Group();
    const unitsGroup = new THREE.Group();
    root.add(buildingsGroup, unitsGroup);

    const terrainMesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial());
    terrainMesh.userData = { type: "terrain" };
    root.add(terrainMesh);

    const buildingMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    buildingMesh.userData = { type: "building", data: { name: "B1" } };
    buildingsGroup.add(buildingMesh);

    const unitMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    unitMesh.userData = { type: "unit", data: { unit: { name: "U1" } } };
    unitsGroup.add(unitMesh);

    const outfallMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    outfallMesh.userData = { type: "outfall" };
    unitsGroup.add(outfallMesh);

    const { clickTargets, hoverTargets } = partitionSelectableTargets(
      [terrainMesh, buildingMesh, unitMesh, outfallMesh, unitMesh],
      terrainMesh,
    );

    assert.equal(clickTargets.length, 4);
    assert.equal(clickTargets.includes(terrainMesh), true);
    assert.equal(hoverTargets.includes(terrainMesh), false);
    assert.equal(hoverTargets.includes(outfallMesh), false);
    assert.deepEqual(hoverTargets, [buildingMesh, unitMesh]);

    // Hiding buildingsGroup excludes buildingMesh from raycast candidates cleanly
    buildingsGroup.visible = false;
    assert.equal(isObjectTreeVisible(buildingMesh), false);
    const scratch: THREE.Object3D[] = [];
    filterVisibleTargets(hoverTargets, scratch);
    assert.deepEqual(scratch, [unitMesh]);

    // Pointer threshold & hover tooltip deduplication
    assert.equal(shouldProcessPointerMove(null, null, 10, 10), true);
    assert.equal(shouldProcessPointerMove(10, 10, 10.5, 10.5, 1.5), false);
    assert.equal(shouldProcessPointerMove(10, 10, 12, 10, 1.5), true);

    assert.equal(hasHoverTooltipChanged(null, null), false);
    const tipA = { x: 100, y: 100, name: "Unit 1", value: "92% Reuse", badgeType: "SIMULATED" };
    assert.equal(hasHoverTooltipChanged(null, tipA), true);
    assert.equal(hasHoverTooltipChanged(tipA, { ...tipA, x: 101, y: 102 }, 3), false);
    assert.equal(hasHoverTooltipChanged(tipA, { ...tipA, x: 105, y: 100 }, 3), true);
    assert.equal(hasHoverTooltipChanged(tipA, { ...tipA, name: "Unit 2" }, 3), true);

    disposeObject3DResources(root, { clearChildren: true });
  });

  it("isolates Terrain3DViewer WebGL setup from autoRotate/onSelectNode deps and preserves DEM layer disposal", () => {
    const viewerSrc = fs.readFileSync(
      path.join(process.cwd(), "components", "Terrain3DViewer.tsx"),
      "utf8",
    );

    // Main WebGL setup effect depends only on [gisDatasets], not [autoRotate, onSelectNode, gisDatasets]
    assert.equal(viewerSrc.includes("}, [autoRotate, onSelectNode, gisDatasets]);"), false);
    assert.match(viewerSrc, /controlsRef\.current\.autoRotate\s*=\s*autoRotate;\s*\}\s*\},\s*\[autoRotate\]\)/);
    assert.match(viewerSrc, /onSelectNodeRef\.current\s*=\s*onSelectNode/);
    assert.match(viewerSrc, /layersRef\.current\s*=\s*layers/);

    // Verify full real Copernicus DEM + shared layer builders build and dispose cleanly
    const realGrid = parseValidatedTerrainGrid(JSON.parse(fs.readFileSync(DERIVED_GRID_PATH, "utf8")));
    setActiveTerrainGrid(realGrid);

    const scene = new THREE.Scene();
    const interactiveObjects: THREE.Object3D[] = [];
    const ctx = {
      scene,
      interactiveObjects,
      geoTo3D,
      vector3DToGeo,
      sampleElevation: (lat: number, lon: number) =>
        elevationMetersToWorldY(sampleTerrainGridMeters(lat, lon, realGrid) ?? 288),
      terrainGrid: realGrid,
    };

    const terrainRes = buildTerrainLayer(ctx);
    const industrialRes = buildIndustrialLayer(ctx);
    const infraRes = buildInfrastructureLayer(ctx);
    const vegRes = buildVegetationLayer(ctx);
    scene.add(
      terrainRes.terrainGroup,
      terrainRes.contourGroup,
      industrialRes.unitsGroup,
      industrialRes.dischargePathsGroup,
      infraRes.infrastructureGroup,
      vegRes.vegetationGroup,
    );

    const disposedSet = new Set<object>();
    const stats = disposeObject3DResources(scene, { alreadyDisposed: disposedSet, clearChildren: true });
    assert.ok(stats.geometriesDisposed > 0);
    assert.ok(stats.materialsDisposed > 0);
    assert.equal(scene.children.length, 0);
  });
});
