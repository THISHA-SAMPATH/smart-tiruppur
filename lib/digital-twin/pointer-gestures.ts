/**
 * Default maximum pointer travel distance (in CSS pixels) between `pointerdown`
 * and `pointerup` that still qualifies as a tap/click rather than a drag/orbit.
 * Chosen to tolerate sub-8px touch finger roll while rejecting intentional drags.
 */
export const DEFAULT_TAP_MAX_MOVE_PX = 8;

/**
 * Minimum camera position/target displacement (in Three.js world units) during
 * an active non-animated user pointer gesture before OrbitControls is treated
 * as having handled a camera orbit, pan, or zoom gesture.
 */
export const DEFAULT_ORBIT_CAMERA_DELTA_THRESHOLD = 0.15;

export interface PointerGestureConfig {
  /** Maximum CSS-pixel travel distance allowed for a tap/click. Default: 8. */
  tapMaxMovePx?: number;
  /** Minimum world-unit camera/target delta indicating an OrbitControls gesture. Default: 0.15. */
  orbitCameraDeltaThreshold?: number;
  /** Require primary mouse button (`button === 0`) for mouse selection. Default: true. */
  requirePrimaryMouseButton?: boolean;
}

export interface PointerSample {
  pointerId: number;
  pointerType: string;
  button?: number;
  clientX: number;
  clientY: number;
  timestampMs?: number;
}

export interface TrackedPointerState {
  pointerId: number;
  pointerType: string;
  button: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  maxDistanceSq: number;
  downTimestampMs: number;
}

export type GestureRejectReason =
  | "unknown_pointer"
  | "non_primary_button"
  | "multi_touch"
  | "exceeded_move_threshold"
  | "orbit_gesture"
  | "cancelled"
  | "no_candidate";

export interface GestureResolution {
  shouldSelect: boolean;
  reason: "tap" | GestureRejectReason;
  pointerId: number;
  pointerType: string;
  clientX: number;
  clientY: number;
  moveDistancePx: number;
  durationMs: number;
}

export interface PointerGestureDiagnosticState {
  activePointerCount: number;
  hasCandidate: boolean;
  gestureInvalidated: boolean;
  orbitGestureActive: boolean;
  lastRejectReason: GestureRejectReason | null;
  tapMaxMovePx: number;
  orbitCameraDeltaThreshold: number;
}

export interface PointerGestureClassifier {
  onPointerDown: (sample: PointerSample) => void;
  onPointerMove: (sample: PointerSample) => void;
  onPointerUp: (sample: PointerSample) => GestureResolution;
  onPointerCancel: (pointerId: number) => void;
  notifyOrbitCameraDelta: (cameraDeltaWorld: number) => void;
  reset: () => void;
  hasActivePointer: () => boolean;
  getDiagnostics: () => PointerGestureDiagnosticState;
}

/**
 * Classifies pointer sequences into taps/clicks vs drags, multi-touch pinches,
 * OrbitControls gestures, or cancelled interactions without relying solely on timeouts.
 */
export function createPointerGestureClassifier(
  config: PointerGestureConfig = {},
): PointerGestureClassifier {
  const tapMaxMovePx =
    typeof config.tapMaxMovePx === "number" && Number.isFinite(config.tapMaxMovePx) && config.tapMaxMovePx >= 0
      ? config.tapMaxMovePx
      : DEFAULT_TAP_MAX_MOVE_PX;
  const tapMaxMoveSq = tapMaxMovePx * tapMaxMovePx;

  const orbitCameraDeltaThreshold =
    typeof config.orbitCameraDeltaThreshold === "number" &&
    Number.isFinite(config.orbitCameraDeltaThreshold) &&
    config.orbitCameraDeltaThreshold > 0
      ? config.orbitCameraDeltaThreshold
      : DEFAULT_ORBIT_CAMERA_DELTA_THRESHOLD;

  const requirePrimaryMouseButton = config.requirePrimaryMouseButton ?? true;

  const activePointers = new Map<number, TrackedPointerState>();
  let candidatePointerId: number | null = null;
  let gestureInvalidated = false;
  let orbitGestureActive = false;
  let lastRejectReason: GestureRejectReason | null = null;

  const clearLatchesIfIdle = () => {
    if (activePointers.size === 0) {
      candidatePointerId = null;
      gestureInvalidated = false;
      orbitGestureActive = false;
    }
  };

  return {
    onPointerDown(sample) {
      const timestamp = sample.timestampMs ?? Date.now();
      const button = sample.button ?? 0;

      // Fresh gesture start when no pointers were currently active.
      if (activePointers.size === 0) {
        gestureInvalidated = false;
        orbitGestureActive = false;
        candidatePointerId = null;
      }

      const pointerState: TrackedPointerState = {
        pointerId: sample.pointerId,
        pointerType: sample.pointerType || "mouse",
        button,
        startX: sample.clientX,
        startY: sample.clientY,
        lastX: sample.clientX,
        lastY: sample.clientY,
        maxDistanceSq: 0,
        downTimestampMs: timestamp,
      };
      activePointers.set(sample.pointerId, pointerState);

      // A second simultaneous pointer (pinch/pan/chord) invalidates any pending tap.
      if (activePointers.size > 1) {
        candidatePointerId = null;
        gestureInvalidated = true;
        lastRejectReason = "multi_touch";
        return;
      }

      // Only primary mouse button (left-click) may initiate selection.
      if (requirePrimaryMouseButton && pointerState.pointerType === "mouse" && button !== 0) {
        candidatePointerId = null;
        gestureInvalidated = true;
        lastRejectReason = "non_primary_button";
        return;
      }

      candidatePointerId = sample.pointerId;
    },

    onPointerMove(sample) {
      const tracked = activePointers.get(sample.pointerId);
      if (!tracked) return;

      tracked.lastX = sample.clientX;
      tracked.lastY = sample.clientY;
      const dx = sample.clientX - tracked.startX;
      const dy = sample.clientY - tracked.startY;
      const distSq = dx * dx + dy * dy;
      if (distSq > tracked.maxDistanceSq) {
        tracked.maxDistanceSq = distSq;
      }

      if (candidatePointerId === sample.pointerId && tracked.maxDistanceSq > tapMaxMoveSq) {
        candidatePointerId = null;
        gestureInvalidated = true;
        lastRejectReason = "exceeded_move_threshold";
      }
    },

    notifyOrbitCameraDelta(cameraDeltaWorld) {
      if (activePointers.size === 0 || !Number.isFinite(cameraDeltaWorld)) return;
      // Ignore residual damping coasting during a stationary (< 2 CSS px) single-pointer tap.
      let maxTrackedSq = 0;
      for (const ptr of activePointers.values()) {
        if (ptr.maxDistanceSq > maxTrackedSq) {
          maxTrackedSq = ptr.maxDistanceSq;
        }
      }
      if (activePointers.size === 1 && maxTrackedSq < 4) return;
      if (cameraDeltaWorld >= orbitCameraDeltaThreshold) {
        orbitGestureActive = true;
        candidatePointerId = null;
        gestureInvalidated = true;
        lastRejectReason = "orbit_gesture";
      }
    },

    onPointerCancel(pointerId) {
      activePointers.delete(pointerId);
      if (candidatePointerId === pointerId || activePointers.size > 0) {
        candidatePointerId = null;
        gestureInvalidated = true;
      }
      lastRejectReason = "cancelled";
      clearLatchesIfIdle();
    },

    onPointerUp(sample) {
      const timestamp = sample.timestampMs ?? Date.now();
      const tracked = activePointers.get(sample.pointerId);

      if (!tracked) {
        // Ignore orphan pointerup (e.g. already cancelled or pressed outside canvas).
        clearLatchesIfIdle();
        return {
          shouldSelect: false,
          reason: lastRejectReason ?? "unknown_pointer",
          pointerId: sample.pointerId,
          pointerType: sample.pointerType || "mouse",
          clientX: sample.clientX,
          clientY: sample.clientY,
          moveDistancePx: 0,
          durationMs: 0,
        };
      }

      const dx = sample.clientX - tracked.startX;
      const dy = sample.clientY - tracked.startY;
      const releaseDistSq = dx * dx + dy * dy;
      const peakDistSq = Math.max(tracked.maxDistanceSq, releaseDistSq);
      const moveDistancePx = Math.sqrt(peakDistSq);
      const durationMs = Math.max(0, timestamp - tracked.downTimestampMs);

      const wasCandidate = candidatePointerId === sample.pointerId;
      const wasInvalidated = gestureInvalidated;
      const wasOrbitActive = orbitGestureActive;

      activePointers.delete(sample.pointerId);

      let rejectReason: GestureRejectReason | null = null;
      if (activePointers.size > 0) {
        // Another finger is still down -> part of a multi-touch sequence.
        candidatePointerId = null;
        gestureInvalidated = true;
        rejectReason = "multi_touch";
      } else if (wasOrbitActive) {
        rejectReason = "orbit_gesture";
      } else if (wasInvalidated || !wasCandidate) {
        rejectReason = lastRejectReason ?? "no_candidate";
      } else if (peakDistSq > tapMaxMoveSq) {
        rejectReason = "exceeded_move_threshold";
      }

      clearLatchesIfIdle();

      if (rejectReason) {
        lastRejectReason = rejectReason;
        return {
          shouldSelect: false,
          reason: rejectReason,
          pointerId: sample.pointerId,
          pointerType: tracked.pointerType,
          clientX: sample.clientX,
          clientY: sample.clientY,
          moveDistancePx,
          durationMs,
        };
      }

      lastRejectReason = null;
      return {
        shouldSelect: true,
        reason: "tap",
        pointerId: sample.pointerId,
        pointerType: tracked.pointerType,
        clientX: sample.clientX,
        clientY: sample.clientY,
        moveDistancePx,
        durationMs,
      };
    },

    reset() {
      activePointers.clear();
      candidatePointerId = null;
      gestureInvalidated = false;
      orbitGestureActive = false;
      lastRejectReason = "cancelled";
    },

    hasActivePointer() {
      return activePointers.size > 0;
    },

    getDiagnostics() {
      return {
        activePointerCount: activePointers.size,
        hasCandidate: candidatePointerId !== null,
        gestureInvalidated,
        orbitGestureActive,
        lastRejectReason,
        tapMaxMovePx,
        orbitCameraDeltaThreshold,
      };
    },
  };
}
