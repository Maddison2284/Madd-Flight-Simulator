import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canClaimStickPointer,
  canStartCameraOrbit,
  createStickSession,
  pointInRect,
  stickAxesFromPoint,
  stickForceRelease,
  stickPointerDown,
  stickPointerMove,
  stickPointerUp,
} from "../src/touch-input.ts";

const box = { left: 10, top: 20, width: 100, height: 100 };

test("stick center is idle and edges clamp to the unit circle", () => {
  const mid = stickAxesFromPoint(60, 70, box);
  assert.equal(mid.x, 0);
  assert.equal(mid.y, 0);
  assert.equal(mid.roll, 0);
  assert.equal(mid.pitch, 0);
  const right = stickAxesFromPoint(160, 70, box);
  assert.ok(right.x > 0.9);
  assert.equal(right.roll, right.x);
  const diag = stickAxesFromPoint(160, 170, box);
  assert.ok(Math.hypot(diag.x, diag.y) <= 1 + 1e-9);
});

test("small stick deflections stay inside the deadzone", () => {
  const sample = stickAxesFromPoint(61, 70, box);
  assert.equal(sample.roll, 0);
});

test("pointInRect includes padding and rejects empty boxes", () => {
  assert.equal(pointInRect(10, 20, box), true);
  assert.equal(pointInRect(4, 20, box, 6), true);
  assert.equal(pointInRect(3, 20, box, 6), false);
  assert.equal(pointInRect(0, 0, { left: 0, top: 0, width: 0, height: 10 }), false);
});

test("stick session re-centers on release, cancel, and a replacement contact", () => {
  const session = createStickSession();
  assert.equal(stickPointerDown(session, 4), "start");
  assert.equal(stickPointerMove(session, 4), true);
  assert.equal(stickPointerMove(session, 9), false);
  assert.equal(stickPointerUp(session, 9), false);
  assert.equal(session.pointerId, 4);
  assert.equal(stickPointerUp(session, 4), true);
  assert.equal(session.pointerId, null);

  stickPointerDown(session, 1);
  assert.equal(stickPointerUp(session), true, "cancel without an id still releases");
  stickPointerDown(session, 2);
  assert.equal(stickPointerDown(session, 3), "replace");
  assert.equal(session.pointerId, 3);
  assert.equal(stickForceRelease(session), true);
  assert.equal(stickForceRelease(session), false);
});

test("camera orbit starts on the canvas and never on a flight control", () => {
  const canvas = { id: "scene" };
  assert.equal(
    canStartCameraOrbit({
      target: canvas as unknown as EventTarget,
      clientX: 200,
      clientY: 200,
      canvas: canvas as unknown as EventTarget,
    }),
    true,
  );
  assert.equal(
    canStartCameraOrbit({
      target: canvas as unknown as EventTarget,
      clientX: 40,
      clientY: 500,
      canvas: canvas as unknown as EventTarget,
      overControl: true,
    }),
    false,
    "a canvas-targeted touch over the stick must not orbit",
  );
});

test("stick claims canvas recovery over the stick and ignores foreground overlays", () => {
  assert.equal(
    canClaimStickPointer({ overStick: true, target: "stick", hit: "stick" }),
    true,
  );
  assert.equal(
    canClaimStickPointer({ overStick: true, target: "canvas", hit: "canvas" }),
    true,
    "canvas-targeted recovery still flies when the finger is over the stick",
  );
  assert.equal(
    canClaimStickPointer({ overStick: true, target: "other", hit: "other" }),
    false,
    "a Controls / Credits / sign-in overlay over the stick must not drive it",
  );
  assert.equal(
    canClaimStickPointer({ overStick: true, target: "canvas", hit: "other" }),
    false,
    "a canvas-targeted event whose hit is an overlay must not drive the stick",
  );
  assert.equal(
    canClaimStickPointer({ overStick: false, target: "canvas", hit: "canvas" }),
    false,
  );
});
