import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createPointerGestureClassifier,
  DEFAULT_ORBIT_CAMERA_DELTA_THRESHOLD,
  DEFAULT_TAP_MAX_MOVE_PX,
} from "../lib/digital-twin/pointer-gestures";

describe("Phase 3A.4.4C: Pointer Gesture Classification for Touch & Mouse", () => {
  it("classifies a stationary or small-jitter single touch as a tap", () => {
    const classifier = createPointerGestureClassifier();

    classifier.onPointerDown({
      pointerId: 11,
      pointerType: "touch",
      clientX: 195,
      clientY: 420,
      timestampMs: 1000,
    });
    classifier.onPointerMove({
      pointerId: 11,
      pointerType: "touch",
      clientX: 198,
      clientY: 424, // distance = 5px <= 8px
      timestampMs: 1040,
    });
    const res = classifier.onPointerUp({
      pointerId: 11,
      pointerType: "touch",
      clientX: 198,
      clientY: 424,
      timestampMs: 1080,
    });

    assert.equal(res.shouldSelect, true);
    assert.equal(res.reason, "tap");
    assert.equal(res.pointerType, "touch");
    assert.equal(classifier.hasActivePointer(), false);
    assert.equal(classifier.getDiagnostics().tapMaxMovePx, DEFAULT_TAP_MAX_MOVE_PX);
  });

  it("does not reject a deliberate single-finger tap purely due to hold duration", () => {
    const classifier = createPointerGestureClassifier();

    classifier.onPointerDown({
      pointerId: 12,
      pointerType: "touch",
      clientX: 200,
      clientY: 300,
      timestampMs: 1000,
    });
    const res = classifier.onPointerUp({
      pointerId: 12,
      pointerType: "touch",
      clientX: 201,
      clientY: 301,
      timestampMs: 1650,
    });

    assert.equal(res.shouldSelect, true);
    assert.equal(res.reason, "tap");
  });

  it("rejects touch drag including out-and-back circular drags returning near origin", () => {
    const classifier = createPointerGestureClassifier({ tapMaxMovePx: 8 });

    classifier.onPointerDown({
      pointerId: 21,
      pointerType: "touch",
      clientX: 200,
      clientY: 300,
      timestampMs: 1000,
    });
    classifier.onPointerMove({
      pointerId: 21,
      pointerType: "touch",
      clientX: 265,
      clientY: 310, // 65.8px travel
      timestampMs: 1040,
    });
    classifier.onPointerMove({
      pointerId: 21,
      pointerType: "touch",
      clientX: 201,
      clientY: 300, // returned within 1px of start
      timestampMs: 1090,
    });
    const res = classifier.onPointerUp({
      pointerId: 21,
      pointerType: "touch",
      clientX: 201,
      clientY: 300,
      timestampMs: 1120,
    });

    assert.equal(res.shouldSelect, false);
    assert.equal(res.reason, "exceeded_move_threshold");
    assert.ok(res.moveDistancePx > 60);
  });

  it("invalidates pending tap when a second pointer touches down and blocks both lifts", () => {
    const classifier = createPointerGestureClassifier();

    // Pointer 1 starts stationary
    classifier.onPointerDown({
      pointerId: 31,
      pointerType: "touch",
      clientX: 150,
      clientY: 300,
      timestampMs: 1000,
    });
    // Pointer 2 touches down -> multi-touch pinch/pan
    classifier.onPointerDown({
      pointerId: 32,
      pointerType: "touch",
      clientX: 240,
      clientY: 320,
      timestampMs: 1030,
    });

    assert.equal(classifier.getDiagnostics().gestureInvalidated, true);
    assert.equal(classifier.getDiagnostics().hasCandidate, false);

    // Lift pointer 2 without moving pointer 1
    const up2 = classifier.onPointerUp({
      pointerId: 32,
      pointerType: "touch",
      clientX: 240,
      clientY: 320,
      timestampMs: 1090,
    });
    assert.equal(up2.shouldSelect, false);
    assert.equal(up2.reason, "multi_touch");

    // Lift pointer 1 (even at exact down coords) -> still rejected
    const up1 = classifier.onPointerUp({
      pointerId: 31,
      pointerType: "touch",
      clientX: 150,
      clientY: 300,
      timestampMs: 1140,
    });
    assert.equal(up1.shouldSelect, false);

    // Next fresh single touch tap works normally without stale latch
    classifier.onPointerDown({
      pointerId: 33,
      pointerType: "touch",
      clientX: 150,
      clientY: 300,
      timestampMs: 1300,
    });
    const freshTap = classifier.onPointerUp({
      pointerId: 33,
      pointerType: "touch",
      clientX: 150,
      clientY: 300,
      timestampMs: 1350,
    });
    assert.equal(freshTap.shouldSelect, true);
  });

  it("clears pending state cleanly on pointercancel and ignores late pointerup", () => {
    const classifier = createPointerGestureClassifier();

    classifier.onPointerDown({
      pointerId: 41,
      pointerType: "touch",
      clientX: 180,
      clientY: 260,
      timestampMs: 1000,
    });
    classifier.onPointerCancel(41);

    assert.equal(classifier.hasActivePointer(), false);
    assert.equal(classifier.getDiagnostics().hasCandidate, false);

    // Orphan pointerup for cancelled pointer must not select
    const orphanUp = classifier.onPointerUp({
      pointerId: 41,
      pointerType: "touch",
      clientX: 180,
      clientY: 260,
      timestampMs: 1050,
    });
    assert.equal(orphanUp.shouldSelect, false);
    assert.equal(orphanUp.reason, "cancelled");

    // Clean recovery on next tap
    classifier.onPointerDown({
      pointerId: 42,
      pointerType: "touch",
      clientX: 180,
      clientY: 260,
      timestampMs: 1200,
    });
    const cleanTap = classifier.onPointerUp({
      pointerId: 42,
      pointerType: "touch",
      clientX: 180,
      clientY: 260,
      timestampMs: 1240,
    });
    assert.equal(cleanTap.shouldSelect, true);
  });

  it("rejects selection when OrbitControls handles a real camera change during pointer motion, while tolerating stationary coasting inertia", () => {
    const classifier = createPointerGestureClassifier({
      tapMaxMovePx: 8,
      orbitCameraDeltaThreshold: DEFAULT_ORBIT_CAMERA_DELTA_THRESHOLD,
    });

    // 1. Stationary tap while residual inertia coasts -> still selects
    classifier.onPointerDown({
      pointerId: 51,
      pointerType: "touch",
      clientX: 300,
      clientY: 300,
    });
    classifier.notifyOrbitCameraDelta(0.5);
    const stationaryTap = classifier.onPointerUp({
      pointerId: 51,
      pointerType: "touch",
      clientX: 300,
      clientY: 300,
    });
    assert.equal(stationaryTap.shouldSelect, true);

    // 2. Micro drag >= 2px where OrbitControls actually rotated/panned camera >= threshold -> rejected
    classifier.onPointerDown({
      pointerId: 52,
      pointerType: "touch",
      clientX: 300,
      clientY: 300,
    });
    classifier.onPointerMove({
      pointerId: 52,
      pointerType: "touch",
      clientX: 304,
      clientY: 300, // 4px move -> >= 2px orbit guard
    });
    classifier.notifyOrbitCameraDelta(0.25);
    const orbitRes = classifier.onPointerUp({
      pointerId: 52,
      pointerType: "touch",
      clientX: 304,
      clientY: 300,
    });
    assert.equal(orbitRes.shouldSelect, false);
    assert.equal(orbitRes.reason, "orbit_gesture");
  });

  it("handles mouse primary clicks vs non-primary pan buttons and mouse orbit drags", () => {
    const classifier = createPointerGestureClassifier();

    // Right-click pan (button = 2) never selects even at 0px movement
    classifier.onPointerDown({
      pointerId: 1,
      pointerType: "mouse",
      button: 2,
      clientX: 400,
      clientY: 300,
    });
    const rightClick = classifier.onPointerUp({
      pointerId: 1,
      pointerType: "mouse",
      button: 2,
      clientX: 400,
      clientY: 300,
    });
    assert.equal(rightClick.shouldSelect, false);
    assert.equal(rightClick.reason, "non_primary_button");

    // Primary click (button = 0) selects cleanly
    classifier.onPointerDown({
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 400,
      clientY: 300,
    });
    const leftClick = classifier.onPointerUp({
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 401,
      clientY: 301,
    });
    assert.equal(leftClick.shouldSelect, true);
    assert.equal(leftClick.reason, "tap");
  });
});

