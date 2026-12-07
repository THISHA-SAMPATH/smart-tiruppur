import * as THREE from "three";

export interface DisposalStats {
  geometriesDisposed: number;
  materialsDisposed: number;
  texturesDisposed: number;
}

export interface HoverTooltipSnapshot {
  x: number;
  y: number;
  name: string;
  value: string;
  badgeType: string;
}

export interface ClickableObjectCollections {
  clickTargets: THREE.Object3D[];
  hoverTargets: THREE.Object3D[];
}

const TEXTURE_MATERIAL_KEYS = [
  "map",
  "alphaMap",
  "aoMap",
  "bumpMap",
  "displacementMap",
  "emissiveMap",
  "envMap",
  "lightMap",
  "metalnessMap",
  "normalMap",
  "roughnessMap",
  "specularMap",
  "clearcoatMap",
  "clearcoatNormalMap",
  "clearcoatRoughnessMap",
  "sheenColorMap",
  "sheenRoughnessMap",
  "transmissionMap",
  "thicknessMap",
] as const;

const HOVER_TOOLTIP_TYPES = new Set([
  "sensor",
  "river_station",
  "hydrology",
  "cluster",
  "unit",
  "steri_risk",
  "groundwater",
  "road",
  "building",
]);

function collectMaterialTextures(
  material: THREE.Material,
  target: Set<THREE.Texture>,
): void {
  const matRecord = material as unknown as Record<string, unknown>;
  for (const key of TEXTURE_MATERIAL_KEYS) {
    const candidate = matRecord[key];
    if (candidate instanceof THREE.Texture) {
      target.add(candidate);
    }
  }
}

/**
 * Collects all BufferGeometries, Materials, and Textures currently referenced
 * inside `root`, optionally skipping `excludeSubtree`.
 */
export function collectOwnedResources(
  root: THREE.Object3D,
  excludeSubtree?: THREE.Object3D | null,
): {
  geometries: Set<THREE.BufferGeometry>;
  materials: Set<THREE.Material>;
  textures: Set<THREE.Texture>;
} {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  const visit = (node: THREE.Object3D) => {
    if (excludeSubtree && node === excludeSubtree) {
      return;
    }

    const withGeo = node as THREE.Object3D & { geometry?: unknown };
    if (withGeo.geometry instanceof THREE.BufferGeometry) {
      geometries.add(withGeo.geometry);
    }

    const withMat = node as THREE.Object3D & { material?: unknown };
    if (Array.isArray(withMat.material)) {
      for (const item of withMat.material) {
        if (item instanceof THREE.Material) {
          materials.add(item);
          collectMaterialTextures(item, textures);
        }
      }
    } else if (withMat.material instanceof THREE.Material) {
      materials.add(withMat.material);
      collectMaterialTextures(withMat.material, textures);
    }

    for (const child of node.children) {
      visit(child);
    }
  };

  visit(root);
  return { geometries, materials, textures };
}

/**
 * Safely disposes unique GPU resources (BufferGeometry, Material / Material[], Texture)
 * owned by `root`, avoiding double-disposal via `alreadyDisposed` and avoiding disposal
 * of any resource still referenced by `activeSceneRoot` (outside `root`).
 */
export function disposeObject3DResources(
  root: THREE.Object3D,
  options: {
    alreadyDisposed?: Set<object>;
    activeSceneRoot?: THREE.Object3D | null;
    clearChildren?: boolean;
  } = {},
): DisposalStats {
  const alreadyDisposed = options.alreadyDisposed ?? new Set<object>();
  const clearChildren = options.clearChildren ?? true;

  const owned = collectOwnedResources(root);
  const protectedResources = options.activeSceneRoot
    ? collectOwnedResources(options.activeSceneRoot, root)
    : null;

  let geometriesDisposed = 0;
  let materialsDisposed = 0;
  let texturesDisposed = 0;

  for (const tex of owned.textures) {
    if (alreadyDisposed.has(tex) || protectedResources?.textures.has(tex)) {
      continue;
    }
    tex.dispose();
    alreadyDisposed.add(tex);
    texturesDisposed++;
  }

  for (const mat of owned.materials) {
    if (alreadyDisposed.has(mat) || protectedResources?.materials.has(mat)) {
      continue;
    }
    mat.dispose();
    alreadyDisposed.add(mat);
    materialsDisposed++;
  }

  for (const geo of owned.geometries) {
    if (alreadyDisposed.has(geo) || protectedResources?.geometries.has(geo)) {
      continue;
    }
    geo.dispose();
    alreadyDisposed.add(geo);
    geometriesDisposed++;
  }

  root.traverse((node) => {
    if (node instanceof THREE.InstancedMesh && !alreadyDisposed.has(node)) {
      node.dispose();
      alreadyDisposed.add(node);
    }
  });

  if (clearChildren) {
    root.clear();
  }

  return {
    geometriesDisposed,
    materialsDisposed,
    texturesDisposed,
  };
}

/**
 * Returns true if `object` and all of its ancestors in the scene graph are visible.
 */
export function isObjectTreeVisible(object: THREE.Object3D): boolean {
  let cursor: THREE.Object3D | null = object;
  while (cursor) {
    if (!cursor.visible) {
      return false;
    }
    cursor = cursor.parent;
  }
  return true;
}

/**
 * Partitions raw interactive objects into dedicated click targets vs hover-tooltip targets,
 * excluding non-tooltipped meshes (such as the terrain surface mesh) from hover raycasting.
 */
export function partitionSelectableTargets(
  interactiveObjects: readonly THREE.Object3D[],
  terrainMesh?: THREE.Object3D | null,
): ClickableObjectCollections {
  const clickTargets: THREE.Object3D[] = [];
  const hoverTargets: THREE.Object3D[] = [];
  const seenClick = new Set<THREE.Object3D>();
  const seenHover = new Set<THREE.Object3D>();

  for (const obj of interactiveObjects) {
    if (!obj) continue;
    if (!seenClick.has(obj)) {
      seenClick.add(obj);
      clickTargets.push(obj);
    }

    if (obj === terrainMesh) continue;
    const type = obj.userData?.type;
    if (typeof type === "string" && HOVER_TOOLTIP_TYPES.has(type) && !seenHover.has(obj)) {
      seenHover.add(obj);
      hoverTargets.push(obj);
    }
  }

  return { clickTargets, hoverTargets };
}

/**
 * Populates `out` in place with only visible objects from `candidates` so hidden layers
 * and zero-allocation hover loops skip invisible geometry cleanly.
 */
export function filterVisibleTargets(
  candidates: readonly THREE.Object3D[],
  out: THREE.Object3D[] = [],
): THREE.Object3D[] {
  out.length = 0;
  for (let i = 0; i < candidates.length; i++) {
    const obj = candidates[i];
    if (isObjectTreeVisible(obj)) {
      out.push(obj);
    }
  }
  return out;
}

/**
 * Returns true when pointer movement exceeds `minDeltaPx`, avoiding redundant hover raycasts.
 */
export function shouldProcessPointerMove(
  prevX: number | null,
  prevY: number | null,
  nextX: number,
  nextY: number,
  minDeltaPx = 1.5,
): boolean {
  if (prevX === null || prevY === null) {
    return true;
  }
  const dx = nextX - prevX;
  const dy = nextY - prevY;
  return dx * dx + dy * dy >= minDeltaPx * minDeltaPx;
}

/**
 * Avoids redundant React tooltip state updates when clearing an already-null tooltip
 * or moving fewer than `positionTolerancePx` across the identical feature label.
 */
export function hasHoverTooltipChanged(
  prev: HoverTooltipSnapshot | null,
  next: HoverTooltipSnapshot | null,
  positionTolerancePx = 3,
): boolean {
  if (prev === null && next === null) {
    return false;
  }
  if (prev === null || next === null) {
    return true;
  }
  if (
    prev.name !== next.name ||
    prev.value !== next.value ||
    prev.badgeType !== next.badgeType
  ) {
    return true;
  }
  return (
    Math.abs(prev.x - next.x) >= positionTolerancePx ||
    Math.abs(prev.y - next.y) >= positionTolerancePx
  );
}

/**
 * Applies material transparency and opacity across unique materials inside `root`,
 * handling single and array materials without mutating shared instances multiple times.
 */
export function setSubtreeMaterialOpacity(
  root: THREE.Object3D,
  options: { transparent: boolean; opacity: number },
): number {
  const seen = new Set<THREE.Material>();
  root.traverse((child) => {
    const withMat = child as THREE.Object3D & { material?: unknown };
    const mats = Array.isArray(withMat.material)
      ? withMat.material
      : withMat.material
      ? [withMat.material]
      : [];
    for (const mat of mats) {
      if (mat instanceof THREE.Material && !seen.has(mat)) {
        seen.add(mat);
        mat.transparent = options.transparent;
        mat.opacity = options.opacity;
      }
    }
  });
  return seen.size;
}

export interface RendererCleanupHandle {
  addListener: (
    target: { addEventListener: (type: string, fn: EventListener) => void; removeEventListener: (type: string, fn: EventListener) => void },
    type: string,
    fn: EventListener,
  ) => void;
  setAnimationFrame: (id: number | null) => void;
  setHoverFrame: (id: number | null) => void;
  setObserver: (observer: { disconnect: () => void } | null) => void;
  setControls: (controls: { dispose: () => void } | null) => void;
  setRenderer: (renderer: { dispose: () => void; domElement?: HTMLElement | null } | null) => void;
  setScene: (scene: THREE.Scene | null) => void;
  addCustomCleanup: (fn: () => void) => void;
  dispose: () => DisposalStats;
  isDisposed: () => boolean;
}

/**
 * Idempotent lifecycle registry ensuring animation loops, listeners, ResizeObservers,
 * OrbitControls, Three.js GPU buffers, and WebGLRenderer clean up cleanly on unmount
 * or partial initialization failure without double-disposal.
 */
export function createRendererCleanupRegistry(
  options: {
    cancelRaf?: (id: number) => void;
    hostElement?: HTMLElement | null;
  } = {},
): RendererCleanupHandle {
  const cancelRaf = options.cancelRaf ?? ((id: number) => cancelAnimationFrame(id));
  const listeners: Array<{
    target: { removeEventListener: (type: string, fn: EventListener) => void };
    type: string;
    fn: EventListener;
  }> = [];
  const customCleanups: Array<() => void> = [];

  let animFrameId: number | null = null;
  let hoverFrameId: number | null = null;
  let resizeObserver: { disconnect: () => void } | null = null;
  let controls: { dispose: () => void } | null = null;
  let renderer: { dispose: () => void; domElement?: HTMLElement | null } | null = null;
  let scene: THREE.Scene | null = null;
  let disposed = false;

  return {
    addListener(target, type, fn) {
      if (disposed) return;
      target.addEventListener(type, fn);
      listeners.push({ target, type, fn });
    },
    setAnimationFrame(id) {
      animFrameId = id;
    },
    setHoverFrame(id) {
      hoverFrameId = id;
    },
    setObserver(observer) {
      resizeObserver = observer;
    },
    setControls(ctrl) {
      controls = ctrl;
    },
    setRenderer(r) {
      renderer = r;
    },
    setScene(s) {
      scene = s;
    },
    addCustomCleanup(fn) {
      if (!disposed) {
        customCleanups.push(fn);
      }
    },
    isDisposed() {
      return disposed;
    },
    dispose() {
      if (disposed) {
        return { geometriesDisposed: 0, materialsDisposed: 0, texturesDisposed: 0 };
      }
      disposed = true;

      if (animFrameId !== null) {
        cancelRaf(animFrameId);
        animFrameId = null;
      }
      if (hoverFrameId !== null) {
        cancelRaf(hoverFrameId);
        hoverFrameId = null;
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      for (const entry of listeners) {
        entry.target.removeEventListener(entry.type, entry.fn);
      }
      listeners.length = 0;

      for (const fn of customCleanups) {
        fn();
      }
      customCleanups.length = 0;

      if (controls) {
        controls.dispose();
        controls = null;
      }

      let stats: DisposalStats = {
        geometriesDisposed: 0,
        materialsDisposed: 0,
        texturesDisposed: 0,
      };
      if (scene) {
        stats = disposeObject3DResources(scene, { clearChildren: true });
        scene = null;
      }

      if (renderer) {
        const canvas = renderer.domElement;
        if (canvas && options.hostElement && options.hostElement.contains(canvas)) {
          options.hostElement.removeChild(canvas);
        }
        renderer.dispose();
        renderer = null;
      }

      return stats;
    },
  };
}
