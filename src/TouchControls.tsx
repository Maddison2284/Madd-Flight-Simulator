import { useEffect, useRef, useState } from "react";
import { clamp } from "./physics";
import {
  canClaimStickPointer,
  classifyStickHit,
  createStickSession,
  pointInRect,
  stickAxesFromPoint,
  stickForceRelease,
  stickPointerDown,
  stickPointerMove,
  stickPointerUp,
} from "./touch-input";
export type TouchAxes = { pitch: number; roll: number; yaw: number };
export function TouchControls({
  onAxes,
  throttle,
  onThrottle,
  vertical,
  onHoldKey,
}: {
  onAxes: (axes: TouchAxes) => void;
  throttle: number;
  onThrottle: (value: number) => void;
  /** Hover-capable craft get big hold-to-climb / hold-to-descend buttons. */
  vertical?: "saucer" | "heli";
  /** Press/release a keyboard key (r = up, f = down) while a button is held. */
  onHoldKey?: (key: string, down: boolean) => void;
}) {
  const axes = useRef<TouchAxes>({ pitch: 0, roll: 0, yaw: 0 });
  const session = useRef(createStickSession()),
    rudders = useRef(new Map<number, number>());
  const stickEl = useRef<HTMLDivElement>(null);
  const onAxesRef = useRef(onAxes);
  onAxesRef.current = onAxes;
  const [stick, setStick] = useState({ x: 0, y: 0 });
  const update = (patch: Partial<TouchAxes>) => {
    axes.current = { ...axes.current, ...patch };
    onAxesRef.current(axes.current);
  };
  const reset = () => {
    rudders.current.clear();
    axes.current = { pitch: 0, roll: 0, yaw: 0 };
    stickForceRelease(session.current);
    setStick({ x: 0, y: 0 });
    onAxesRef.current(axes.current);
  };
  const applyPoint = (clientX: number, clientY: number) => {
    const box = stickEl.current?.getBoundingClientRect();
    if (!box) return;
    const sample = stickAxesFromPoint(clientX, clientY, box);
    setStick({ x: sample.x, y: sample.y });
    update({ roll: sample.roll, pitch: sample.pitch });
  };
  useEffect(() => {
    const overStick = (x: number, y: number) =>
      pointInRect(x, y, stickEl.current?.getBoundingClientRect(), 6);
    const claim = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const stick = stickEl.current;
      const hit =
        typeof document.elementFromPoint === "function"
          ? document.elementFromPoint(e.clientX, e.clientY)
          : null;
      if (
        !canClaimStickPointer({
          overStick: overStick(e.clientX, e.clientY),
          target: classifyStickHit(e.target, stick),
          hit: hit ? classifyStickHit(hit, stick) : null,
        })
      )
        return;
      const started = stickPointerDown(session.current, e.pointerId);
      if (started === "ignore") return;
      e.preventDefault();
      e.stopPropagation();
      try {
        stickEl.current?.setPointerCapture(e.pointerId);
      } catch {}
      applyPoint(e.clientX, e.clientY);
    };
    const move = (e: PointerEvent) => {
      if (!stickPointerMove(session.current, e.pointerId)) return;
      e.preventDefault();
      applyPoint(e.clientX, e.clientY);
    };
    const end = (e: PointerEvent) => {
      if (!stickPointerUp(session.current, e.pointerId)) return;
      setStick({ x: 0, y: 0 });
      update({ roll: 0, pitch: 0 });
    };
    const cancelAll = () => {
      if (session.current.pointerId === null && rudders.current.size === 0)
        return;
      reset();
    };
    const visibility = () => {
      if (document.hidden) reset();
    };
    const touchEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) cancelAll();
    };
    window.addEventListener("pointerdown", claim, { capture: true, passive: false });
    window.addEventListener("pointermove", move, { capture: true, passive: false });
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    window.addEventListener("lostpointercapture", end, true);
    window.addEventListener("blur", reset);
    window.addEventListener("pagehide", reset);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("touchcancel", cancelAll, true);
    window.addEventListener("touchend", touchEnd, true);
    return () => {
      window.removeEventListener("pointerdown", claim, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      window.removeEventListener("lostpointercapture", end, true);
      window.removeEventListener("blur", reset);
      window.removeEventListener("pagehide", reset);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("touchcancel", cancelAll, true);
      window.removeEventListener("touchend", touchEnd, true);
      onAxesRef.current({ pitch: 0, roll: 0, yaw: 0 });
    };
  }, []);
  function releaseRudder(e: React.PointerEvent<HTMLButtonElement>) {
    rudders.current.delete(e.pointerId);
    update({
      yaw: clamp(
        [...rudders.current.values()].reduce((a, b) => a + b, 0),
        -1,
        1,
      ),
    });
  }
  const held = useRef(new Map<number, string>());
  const holdDown = (key: string) => (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    held.current.set(e.pointerId, key);
    onHoldKey?.(key, true);
  };
  const holdUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const key = held.current.get(e.pointerId);
    if (!key) return;
    held.current.delete(e.pointerId);
    if (![...held.current.values()].includes(key)) onHoldKey?.(key, false);
  };
  useEffect(
    () => () => {
      for (const k of new Set(held.current.values())) onHoldKey?.(k, false);
      held.current.clear();
    },
    [],
  );
  const vertButtons = vertical && (
    <div className="vert-buttons" role="group" aria-label={vertical === "heli" ? "Collective" : "Vertical thrust"}>
      {([
        ["r", "▲", "UP", vertical === "heli" ? "Hold to climb (raise collective)" : "Hold to go up"],
        ["f", "▼", "DOWN", vertical === "heli" ? "Hold to descend (lower collective)" : "Hold to go down"],
      ] as const).map(([key, arrow, text, label]) => (
        <button
          key={key}
          className={`vert-btn vert-${text.toLowerCase()}`}
          aria-label={label}
          onPointerDown={holdDown(key)}
          onPointerUp={holdUp}
          onPointerCancel={holdUp}
          onLostPointerCapture={holdUp}
          onContextMenu={(e) => e.preventDefault()}
        >
          <b>{arrow}</b>
          <span>{text}</span>
        </button>
      ))}
    </div>
  );
  return (
    <section
      className="touch-controls"
      data-vertical={vertical ?? "none"}
      aria-label="Touch flight controls"
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={(e) => {
        if (e.cancelable && !(e.target as HTMLElement).closest("input"))
          e.preventDefault();
        e.stopPropagation();
      }}
      onPointerUp={(e) => e.stopPropagation()}
    >
      <div className="stick-group">
        <div
          ref={stickEl}
          className="touch-stick"
          role="group"
          aria-label={vertical === "saucer" ? "Flight stick: push up to go up, down to go down, left or right to bank and turn" : "Flight stick: drag down to climb, up to descend, left or right to roll"}
          onContextMenu={(e) => e.preventDefault()}
        >
          <span className="stick-cross">＋</span>
          <span
            className="stick-knob"
            style={{
              transform: `translate(${stick.x * 42}px,${stick.y * 42}px)`,
            }}
          />
        </div>
        <small>{vertical === "saucer" ? "STICK UP = UP · DOWN = DOWN" : "DRAG TO FLY · DOWN = CLIMB"}</small>
      </div>
      {vertButtons}
      <div className="touch-power">
        <label htmlFor="touch-throttle">
          {vertical === "heli" ? "COLLECTIVE" : vertical === "saucer" ? "FORWARD" : "THROTTLE"} <b>{Math.round(throttle * 100)}%</b>
        </label>
        <input
          id="touch-throttle"
          aria-label="Touch throttle"
          type="range"
          min="0"
          max="100"
          step="1"
          value={Math.round(throttle * 100)}
          onChange={(e) => onThrottle(Number(e.target.value) / 100)}
        />
        <div className="rudder-buttons">
          {[
            [-1, "Yaw left"],
            [1, "Yaw right"],
          ].map(([direction, label]) => (
            <button
              key={label}
              aria-label={String(label)}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                rudders.current.set(e.pointerId, Number(direction));
                update({
                  yaw: clamp(
                    [...rudders.current.values()].reduce((a, b) => a + b, 0),
                    -1,
                    1,
                  ),
                });
              }}
              onPointerUp={releaseRudder}
              onPointerCancel={releaseRudder}
              onLostPointerCapture={releaseRudder}
            >
              {direction === -1 ? "↶" : "↷"} <span>{label}</span>
            </button>
          ))}
        </div>
        <small>HOLD RUDDER TO TURN</small>
      </div>
    </section>
  );
}
