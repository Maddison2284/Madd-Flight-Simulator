/** Touch / pointer helpers for the on-screen flight stick and camera orbit.
 * Coordinates are used so a control still works if the browser delivers the
 * event to the 3D canvas underneath (iOS Safari stacking / hit-testing). */

export type StickSample = { x: number; y: number; roll: number; pitch: number };

export type RectLike = {
  left: number;
  top: number;
  width: number;
  height: number;
};

const DEADZONE = 0.08;
const STICK_RADIUS = 0.36;

export function pointInRect(
  x: number,
  y: number,
  rect: RectLike | null | undefined,
  pad = 0,
): boolean {
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return false;
  return (
    x >= rect.left - pad &&
    x <= rect.left + rect.width + pad &&
    y >= rect.top - pad &&
    y <= rect.top + rect.height + pad
  );
}

/** Map a client point to clamped stick deflection and flight axes. */
export function stickAxesFromPoint(
  clientX: number,
  clientY: number,
  rect: RectLike,
): StickSample {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  let x = (clientX - cx) / (rect.width * STICK_RADIUS);
  let y = (clientY - cy) / (rect.height * STICK_RADIUS);
  const length = Math.hypot(x, y);
  if (length > 1) {
    x /= length;
    y /= length;
  }
  return {
    x,
    y,
    roll: Math.abs(x) < DEADZONE ? 0 : x,
    pitch: Math.abs(y) < DEADZONE ? 0 : y,
  };
}

export const FLIGHT_CONTROL_SELECTOR = [
  ".touch-stick",
  ".stick-group",
  ".touch-power",
  ".vert-buttons",
  ".vert-btn",
  ".hud-top",
  ".flight-actions",
  ".phone-actions",
  ".flight-menu",
  ".touch-toggle",
  ".desktop-boost",
  "header",
  ".instruments",
  ".rotate-hint",
  ".tap-sound",
  "footer",
  "button",
  "a",
  "input",
  "select",
  "textarea",
  ".help",
  ".credits",
  ".clerk-modal",
  ".auth-panel",
  ".paywall-backdrop",
  ".paywall",
  ".billing-panel",
  ".google-settings",
  ".google-settings-backdrop",
  "[role='dialog']",
  "[aria-modal='true']",
].join(",");

export type StickHitKind = "stick" | "canvas" | "other";

/** Classify an event target or hit-test result relative to the flight stick. */
export function classifyStickHit(
  node: EventTarget | null,
  stick: EventTarget | null,
): StickHitKind {
  if (typeof Element !== "undefined" && node instanceof Element) {
    if (stick instanceof Element && (node === stick || stick.contains(node)))
      return "stick";
    if (typeof HTMLCanvasElement !== "undefined" && node instanceof HTMLCanvasElement)
      return "canvas";
    return "other";
  }
  return "other";
}

/** Stick gestures start on the stick itself, or on the scene canvas directly
 * over the stick. Foreground overlays and other controls never drive it. */
export function canClaimStickPointer(input: {
  overStick: boolean;
  target: StickHitKind;
  hit?: StickHitKind | null;
}): boolean {
  if (input.target === "other") return false;
  if (input.hit === "other") return false;
  if (input.target === "stick") return true;
  return input.overStick;
}

export function isFlightControlElement(node: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(node instanceof Element)) return false;
  return Boolean(node.closest(FLIGHT_CONTROL_SELECTOR));
}

/** Visible flight-control boxes that must never start a camera orbit. */
export function flightControlRects(
  root: ParentNode = document,
): RectLike[] {
  const rects: RectLike[] = [];
  for (const el of root.querySelectorAll(FLIGHT_CONTROL_SELECTOR)) {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") continue;
    if (style.pointerEvents === "none") continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) rects.push(r);
  }
  return rects;
}

export function pointOverFlightControl(
  x: number,
  y: number,
  root: ParentNode = document,
): boolean {
  return flightControlRects(root).some((rect) => pointInRect(x, y, rect));
}

/** Camera drag / pinch starts only on the open 3D scene, never on a control. */
export function canStartCameraOrbit(input: {
  target: EventTarget | null;
  clientX: number;
  clientY: number;
  canvas: EventTarget | null;
  hit?: EventTarget | null;
  overControl?: boolean;
}): boolean {
  if (input.overControl) return false;
  if (isFlightControlElement(input.target) || isFlightControlElement(input.hit ?? null))
    return false;
  if (input.canvas && input.target === input.canvas) return true;
  if (typeof HTMLCanvasElement !== "undefined") {
    if (input.hit instanceof HTMLCanvasElement) return true;
    return input.target instanceof HTMLCanvasElement;
  }
  return false;
}

export type StickSession = {
  pointerId: number | null;
};

export function createStickSession(): StickSession {
  return { pointerId: null };
}

/** Begin a stick gesture. A new contact replaces a stale one whose end event
 * never arrived, so the stick cannot stay locked after a lost pointer. */
export function stickPointerDown(
  session: StickSession,
  pointerId: number,
): "start" | "replace" | "ignore" {
  if (session.pointerId === pointerId) return "ignore";
  const replace = session.pointerId !== null;
  session.pointerId = pointerId;
  return replace ? "replace" : "start";
}

export function stickPointerMove(
  session: StickSession,
  pointerId: number,
): boolean {
  return session.pointerId === pointerId;
}

/** End the active stick contact. A missing id (touchcancel with no pointer)
 * always releases so the knob re-centers. */
export function stickPointerUp(
  session: StickSession,
  pointerId?: number | null,
): boolean {
  if (session.pointerId === null) return false;
  if (pointerId != null && pointerId !== session.pointerId) return false;
  session.pointerId = null;
  return true;
}

export function stickForceRelease(session: StickSession): boolean {
  if (session.pointerId === null) return false;
  session.pointerId = null;
  return true;
}
