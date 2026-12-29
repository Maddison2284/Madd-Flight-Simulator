import { useEffect, useState, type ReactNode } from "react";
import type { Aircraft } from "./aircraft";
import type { Flight } from "./physics";
import { type UnitSystem, DEFAULT_UNITS, speedFromMs, altFromM, vsFromMs, fmtInt, fmtFixed, speedLabel, altLabel } from "./units";

/** Original vector flight-deck artwork per aircraft type (no third-party
 * assets). Every instrument is driven live from the flight state. */
export type CockpitKind = "sixpack" | "glass" | "airbus" | "heli" | "hud";

export function cockpitKind(aircraft: Pick<Aircraft, "id" | "engine">): CockpitKind {
  if (aircraft.id === "c172") return "sixpack";
  if (aircraft.id === "a320" || aircraft.id === "b787" || aircraft.id === "a380") return "airbus";
  if (aircraft.id === "fighter" || aircraft.id === "sr71" || aircraft.id === "shuttle" || aircraft.engine === "saucer")
    return "hud";
  if (aircraft.engine === "rotor") return "heli";
  return "glass";
}

const norm = (d: number) => ((d % 360) + 360) % 360;
const clampN = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const pad3 = (n: number) => String(Math.round(norm(n)) % 360).padStart(3, "0");
const fmtVsLive = (s: Live) => (s.u === "metric" ? fmtFixed(s.vsd, 1) : fmtInt(Math.round(s.vsd / 50) * 50));
const tapeNum = (v: number) => String(Math.round(v));
/** Speed dial spec: knot-based range/arcs converted to display units. */
function speedDial(s: Live, maxKt: number) {
  const major = s.u === "metric" ? 40 : 20;
  const max = Math.ceil((maxKt * s.perKt) / major) * major;
  return { max, major, minor: major / 2, labels: (v: number) => (v % (major * 2) === 0 && v ? String(v) : ""), unit: s.u === "imperial" ? "MPH" : s.u === "metric" ? "KM/H" : "KNOTS" };
}
const arc = (s: Live, from: number, to: number, color: string) => ({ from: from * s.perKt, to: to * s.perKt, color });
/** VSI dial: ±2,000 ft/min (±20 ×100) or ±10 m/s mapped onto the same ±20 face. */
const vsiValue = (s: Live) => clampN(s.u === "metric" ? s.vsd * 2 : s.vsd / 100, -20, 20);
const vsiLabel = (s: Live) => (v: number) => (s.u === "metric" ? String(Math.abs(v) / 2) : String(Math.abs(v)));
const vsiUnit = (s: Live) => (s.u === "metric" ? "M/S" : "100 FT/MIN");

function deckTitle(aircraft: Pick<Aircraft, "id" | "name">, airbus: boolean) {
  if (aircraft.id === "citation") return "CITATION · PRO LINE";
  if (aircraft.id === "a320") return "A320 · FBW";
  if (aircraft.id === "b787") return "B787 · FLIGHT DECK";
  if (aircraft.id === "a380") return "A380 · FLIGHT DECK";
  if (airbus) return `${aircraft.name.toUpperCase()} · FBW`;
  return `${aircraft.name.toUpperCase()} · FLIGHT DECK`;
}
function heliTitle(id: string) {
  return id === "evtol" ? "EVTOL · FLIGHT DECK" : "BELL 206 · JETRANGER";
}

/** Compact when the windshield is narrow or short: fewer, larger gauges. */
function useCompactCockpit() {
  const read = () => typeof window !== "undefined" && (window.innerWidth < 900 || window.innerHeight < 560);
  const [compact, setCompact] = useState(read);
  useEffect(() => {
    const on = () => setCompact(read());
    window.addEventListener("resize", on);
    window.addEventListener("orientationchange", on);
    return () => {
      window.removeEventListener("resize", on);
      window.removeEventListener("orientationchange", on);
    };
  }, []);
  return compact;
}
function usePhonePortrait() {
  const read = () => typeof window !== "undefined" && window.innerWidth < 700 && window.innerHeight > window.innerWidth;
  const [phone, setPhone] = useState(read);
  useEffect(() => {
    const on = () => setPhone(read());
    window.addEventListener("resize", on);
    window.addEventListener("orientationchange", on);
    return () => {
      window.removeEventListener("resize", on);
      window.removeEventListener("orientationchange", on);
    };
  }, []);
  return phone;
}
function useTouchHud() {
  const read = () => typeof document !== "undefined" && document.querySelector("main")?.getAttribute("data-touch") === "true";
  const [touch, setTouch] = useState(read);
  useEffect(() => {
    const main = document.querySelector("main");
    const on = () => setTouch(read());
    on();
    const mo = main ? new MutationObserver(on) : null;
    mo?.observe(main!, { attributes: true, attributeFilter: ["data-touch"] });
    return () => mo?.disconnect();
  }, []);
  return touch;
}
/** Short landscape: the 1600-wide deck shrinks to unreadable dials, so use a wide, shallow layout. */
function useShortLandscape() {
  const read = () => typeof window !== "undefined" && window.innerHeight < 520 && window.innerWidth > window.innerHeight;
  const [short, setShort] = useState(read);
  useEffect(() => {
    const on = () => setShort(read());
    window.addEventListener("resize", on);
    window.addEventListener("orientationchange", on);
    return () => {
      window.removeEventListener("resize", on);
      window.removeEventListener("orientationchange", on);
    };
  }, []);
  return short;
}

/** Live values already in the chosen display units (spd, alt, vsd). */
type Live = {
  spd: number; alt: number; vsd: number; mach: number;
  /** display units per knot (scales knot-based dial ranges). */
  perKt: number;
  u: UnitSystem; su: string; au: string;
  hdg: number; pitch: number; roll: number; thr: number;
};
function live(f: Flight, u: UnitSystem): Live {
  return {
    spd: speedFromMs(f.speed, u),
    alt: altFromM(f.alt, u),
    vsd: vsFromMs(f.vs, u),
    mach: f.speed / 340.29,
    perKt: speedFromMs(1852 / 3600, u),
    u,
    su: speedLabel(u),
    au: altLabel(u),
    hdg: norm(f.heading),
    pitch: f.pitch,
    roll: f.roll,
    thr: f.throttle,
  };
}

/* ---------- shared instrument pieces ---------- */

function Bezel({ cx, cy, r, children, label, gauge }: { cx: number; cy: number; r: number; children: ReactNode; label?: string; gauge: string }) {
  return (
    <g data-gauge={gauge}>
      <rect className="gauge-hit" x={cx - r - 4} y={cy - r - 4} width={(r + 4) * 2} height={(r + 4) * 2 + 16} fill="none" />
      <circle cx={cx} cy={cy} r={r + 9} fill="#15191d" stroke="#3a4148" strokeWidth="3" />
      <circle cx={cx} cy={cy} r={r} fill="#07090b" />
      {children}
      {label && (
        <text x={cx} y={cy + r + 22} textAnchor="middle" className="ck-cap">
          {label}
        </text>
      )}
      {[45, 135, 225, 315].map((a) => (
        <circle key={a} cx={cx + Math.cos((a * Math.PI) / 180) * (r + 5)} cy={cy + Math.sin((a * Math.PI) / 180) * (r + 5)} r="2.5" fill="#59626b" />
      ))}
    </g>
  );
}

/** Needle dial: value mapped linearly from [min,max] onto [a0,a1] degrees (0 = 12 o'clock, clockwise). */
function Dial({ cx, cy, r, value, min, max, a0, a1, major, minor, labels, unit, arcs, digital }: {
  cx: number; cy: number; r: number; value: number; min: number; max: number; a0: number; a1: number;
  major: number; minor?: number; labels?: (v: number) => string; unit?: string;
  arcs?: { from: number; to: number; color: string }[]; digital?: string;
}) {
  const ang = (v: number) => a0 + ((clampN(v, min, max) - min) / (max - min)) * (a1 - a0);
  const pt = (a: number, rr: number) => [cx + Math.sin((a * Math.PI) / 180) * rr, cy - Math.cos((a * Math.PI) / 180) * rr];
  const ticks: ReactNode[] = [];
  const step = minor || major;
  for (let v = min; v <= max + 1e-6; v += step) {
    const isMajor = Math.abs((v - min) / major - Math.round((v - min) / major)) < 1e-6;
    const [x1, y1] = pt(ang(v), r - (isMajor ? 13 : 7));
    const [x2, y2] = pt(ang(v), r - 1);
    ticks.push(<line key={`t${v}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#f2f2f2" strokeWidth={isMajor ? 2.4 : 1.2} />);
    if (isMajor && labels) {
      const [lx, ly] = pt(ang(v), r - 27);
      ticks.push(<text key={`l${v}`} x={lx} y={ly + 5} textAnchor="middle" className="ck-num">{labels(v)}</text>);
    }
  }
  const arcPath = (from: number, to: number, rr: number) => {
    const [x1, y1] = pt(ang(from), rr);
    const [x2, y2] = pt(ang(to), rr);
    const large = Math.abs(ang(to) - ang(from)) > 180 ? 1 : 0;
    return `M${x1} ${y1}A${rr} ${rr} 0 ${large} 1 ${x2} ${y2}`;
  };
  const a = ang(value);
  return (
    <g>
      {arcs?.map((c, i) => <path key={i} d={arcPath(c.from, c.to, r - 4)} stroke={c.color} strokeWidth="6" fill="none" />)}
      {ticks}
      {unit && <text x={cx} y={cy - r * 0.32} textAnchor="middle" className="ck-unit">{unit}</text>}
      {digital && <text x={cx} y={cy + r * 0.5} textAnchor="middle" className="ck-dig">{digital}</text>}
      <g transform={`rotate(${a} ${cx} ${cy})`}>
        <path d={`M${cx - 3} ${cy + 12}L${cx} ${cy - r + 14}L${cx + 3} ${cy + 12}Z`} fill="#ffffff" />
      </g>
      <circle cx={cx} cy={cy} r="6" fill="#2b3036" stroke="#888" />
    </g>
  );
}

/** Mechanical attitude indicator (round). */
function AttitudeBall({ cx, cy, r, pitch, roll, id }: { cx: number; cy: number; r: number; pitch: number; roll: number; id: string }) {
  const k = r / 30; // px per degree
  const p = clampN(pitch, -40, 40) * k;
  return (
    <g>
      <clipPath id={id}><circle cx={cx} cy={cy} r={r} /></clipPath>
      <g clipPath={`url(#${id})`}>
        <g transform={`rotate(${-roll} ${cx} ${cy}) translate(0 ${p})`}>
          <rect x={cx - r * 1.6} y={cy - r * 2.2} width={r * 3.2} height={r * 2.2} fill="#2f7fd0" />
          <rect x={cx - r * 1.6} y={cy} width={r * 3.2} height={r * 2.2} fill="#7a4a22" />
          <line x1={cx - r * 1.6} y1={cy} x2={cx + r * 1.6} y2={cy} stroke="#fff" strokeWidth="2" />
          {[-20, -10, 10, 20].map((d) => (
            <line key={d} x1={cx - (Math.abs(d) === 10 ? r * 0.25 : r * 0.4)} x2={cx + (Math.abs(d) === 10 ? r * 0.25 : r * 0.4)} y1={cy - d * k} y2={cy - d * k} stroke="#fff" strokeWidth="1.6" />
          ))}
        </g>
        <g transform={`rotate(${-roll} ${cx} ${cy})`}>
          <path d={`M${cx} ${cy - r + 2}l-6 12h12z`} fill="#f3c33a" />
        </g>
        {[-60, -30, -20, -10, 10, 20, 30, 60].map((d) => (
          <line key={d} transform={`rotate(${d} ${cx} ${cy})`} x1={cx} y1={cy - r} x2={cx} y2={cy - r + (Math.abs(d) % 30 === 0 ? 12 : 7)} stroke="#fff" strokeWidth="2" />
        ))}
      </g>
      <path d={`M${cx - r * 0.55} ${cy}h${r * 0.33}l${r * 0.1} ${r * 0.1}l${r * 0.1} ${-r * 0.1}h${r * 0.02}M${cx + r * 0.55} ${cy}h${-r * 0.33}l${-r * 0.1} ${r * 0.1}`} stroke="#f3c33a" strokeWidth="4" fill="none" />
      <circle cx={cx} cy={cy} r="3" fill="#f3c33a" />
    </g>
  );
}

function HeadingCard({ cx, cy, r, hdg }: { cx: number; cy: number; r: number; hdg: number }) {
  const marks: ReactNode[] = [];
  for (let d = 0; d < 360; d += 5) {
    const major = d % 30 === 0;
    marks.push(<line key={d} transform={`rotate(${d} ${cx} ${cy})`} x1={cx} y1={cy - r} x2={cx} y2={cy - r + (major ? 12 : d % 10 === 0 ? 8 : 5)} stroke="#fff" strokeWidth={major ? 2 : 1} />);
    if (major) {
      const t = d === 0 ? "N" : d === 90 ? "E" : d === 180 ? "S" : d === 270 ? "W" : String(d / 10);
      marks.push(<text key={`t${d}`} transform={`rotate(${d} ${cx} ${cy})`} x={cx} y={cy - r + 30} textAnchor="middle" className="ck-num">{t}</text>);
    }
  }
  return (
    <g>
      <g transform={`rotate(${-hdg} ${cx} ${cy})`}>{marks}</g>
      <path d={`M${cx} ${cy - 30}l-14 40l14 -8l14 8z`} fill="none" stroke="#f3c33a" strokeWidth="2.5" />
      <path d={`M${cx} ${cy - r - 2}l-6 -9h12z`} fill="#f3c33a" />
    </g>
  );
}

function TurnCoordinator({ cx, cy, r, roll }: { cx: number; cy: number; r: number; roll: number }) {
  return (
    <g>
      <line transform={`rotate(-70 ${cx} ${cy})`} x1={cx - r + 6} y1={cy} x2={cx - r + 20} y2={cy} stroke="#fff" strokeWidth="3" />
      <line transform={`rotate(70 ${cx} ${cy})`} x1={cx + r - 6} y1={cy} x2={cx + r - 20} y2={cy} stroke="#fff" strokeWidth="3" />
      <line x1={cx - r + 6} y1={cy} x2={cx - r + 20} y2={cy} stroke="#fff" strokeWidth="3" />
      <line x1={cx + r - 6} y1={cy} x2={cx + r - 20} y2={cy} stroke="#fff" strokeWidth="3" />
      <g transform={`rotate(${clampN(roll, -45, 45) * 0.9} ${cx} ${cy})`}>
        <path d={`M${cx - r * 0.7} ${cy}h${r * 1.4}M${cx} ${cy - 10}v18`} stroke="#fff" strokeWidth="5" strokeLinecap="round" />
        <circle cx={cx} cy={cy} r="8" fill="#fff" />
      </g>
      <rect x={cx - r * 0.5} y={cy + r * 0.45} width={r} height="14" rx="7" fill="#d7d2a2" />
      <circle cx={cx} cy={cy + r * 0.45 + 7} r="6" fill="#111" />
      <text x={cx} y={cy - r * 0.45} textAnchor="middle" className="ck-unit">TURN COORD</text>
      <text x={cx - r + 18} y={cy + 32} className="ck-unit">L</text>
      <text x={cx + r - 26} y={cy + 32} className="ck-unit">R</text>
    </g>
  );
}

/* ---------- Glass PFD (bizjet / airliner) ---------- */

function Tape({ x, y, w, h, value, step, label, fmt, right, clipId }: { x: number; y: number; w: number; h: number; value: number; step: number; label: number; fmt: (v: number) => string; right?: boolean; clipId: string }) {
  const pxPer = h / (step * 8);
  const ticks: ReactNode[] = [];
  const base = Math.floor(value / step) * step;
  for (let v = base - step * 6; v <= base + step * 6; v += step) {
    const ty = y + h / 2 - (v - value) * pxPer;
    if (ty < y + 8 || ty > y + h - 8) continue;
    const major = Math.round(v / step) % Math.round(label / step) === 0;
    const tx = right ? x : x + w;
    ticks.push(<line key={v} x1={tx} x2={right ? tx + (major ? 10 : 6) : tx - (major ? 10 : 6)} y1={ty} y2={ty} stroke="#fff" strokeWidth="1.6" />);
    if (major && v >= 0 && Math.abs(ty - (y + h / 2)) > 18) ticks.push(<text key={`t${v}`} x={right ? x + w - 4 : x + 4} y={ty + 4} textAnchor={right ? "end" : "start"} className="ck-tape">{fmt(v)}</text>);
  }
  const boxH = 26;
  return (
    <g>
      <clipPath id={clipId}><rect x={x} y={y} width={w} height={h} /></clipPath>
      <rect x={x} y={y} width={w} height={h} fill="#4a525a" opacity="0.85" />
      <g clipPath={`url(#${clipId})`}>{ticks}</g>
      <rect x={x} y={y + h / 2 - boxH / 2} width={w} height={boxH} fill="#000" stroke="#fff" strokeWidth="1.5" />
      <text x={x + w / 2} y={y + h / 2 + 6} textAnchor="middle" className="ck-box">{fmt(value)}</text>
    </g>
  );
}

function Pfd({ x, y, w, h, s, id }: { x: number; y: number; w: number; h: number; s: Live; id: string }) {
  const tapeW = Math.max(64, w * 0.22);
  const ax = x + tapeW + 8, aw = w - tapeW * 2 - 16, ay = y + h * 0.08, ah = h * 0.62;
  const cx = ax + aw / 2, cy = ay + ah / 2;
  const k = ah / 50;
  return (
    <g data-gauge={id}>
      <rect className="gauge-hit" x={x} y={y} width={w} height={h} fill="none" />
      <rect x={x} y={y} width={w} height={h} rx="8" fill="#000" stroke="#2c3238" strokeWidth="6" />
      <clipPath id={id}><rect x={ax} y={ay} width={aw} height={ah} rx="10" /></clipPath>
      <g clipPath={`url(#${id})`}>
        <g transform={`rotate(${-s.roll} ${cx} ${cy}) translate(0 ${clampN(s.pitch, -60, 60) * k})`}>
          <rect x={cx - aw * 2} y={cy - ah * 4} width={aw * 4} height={ah * 4} fill="#1f72c7" />
          <rect x={cx - aw * 2} y={cy} width={aw * 4} height={ah * 4} fill="#7b4b1f" />
          <line x1={cx - aw * 2} x2={cx + aw * 2} y1={cy} y2={cy} stroke="#fff" strokeWidth="2" />
          {[-30, -20, -10, -5, 5, 10, 20, 30].map((d) => (
            <g key={d}>
              <line x1={cx - (d % 10 ? 18 : 40)} x2={cx + (d % 10 ? 18 : 40)} y1={cy - d * k} y2={cy - d * k} stroke="#fff" strokeWidth="1.6" />
              {d % 10 === 0 && <text x={cx + 46} y={cy - d * k + 5} className="ck-ladder">{Math.abs(d)}</text>}
            </g>
          ))}
        </g>
      </g>
      <path d={`M${cx - 70} ${cy}h42v10M${cx + 70} ${cy}h-42v10`} stroke="#f3c33a" strokeWidth="5" fill="none" />
      <rect x={cx - 5} y={cy - 5} width="10" height="10" fill="#f3c33a" />
      <g transform={`rotate(${-s.roll} ${cx} ${cy})`}><path d={`M${cx} ${ay + 6}l-9 15h18z`} fill="#fff" /></g>
      <Tape x={x + 6} y={ay} w={tapeW} h={ah} value={s.spd} step={10} label={20} fmt={tapeNum} clipId={`${id}-spd`} />
      <Tape x={x + w - tapeW - 6} y={ay} w={tapeW} h={ah} value={s.alt} step={100} label={500} fmt={(v) => tapeNum(Math.round(v / 10) * 10)} right clipId={`${id}-alt`} />
      <text x={x + w - 10} y={ay + ah + 20} textAnchor="end" className="ck-mag">VS {fmtVsLive(s)}</text>
      <text x={x + 10} y={ay + ah + 20} className="ck-mag">GS {tapeNum(s.spd)} {s.su}</text>
      <text x={cx} y={y + 16} textAnchor="middle" className="ck-unit">THR {Math.round(s.thr * 100)}%</text>
      <g>
        <rect x={cx - 46} y={y + h - 36} width="92" height="28" fill="#000" stroke="#fff" />
        <text x={cx} y={y + h - 16} textAnchor="middle" className="ck-box">{pad3(s.hdg)}°</text>
      </g>
    </g>
  );
}

function Nd({ x, y, w, h, s, title, gauge }: { x: number; y: number; w: number; h: number; s: Live; title: string; gauge: string }) {
  const cx = x + w / 2, cy = y + h * 0.78, r = h * 0.58;
  const ticks: ReactNode[] = [];
  for (let d = 0; d < 360; d += 10) {
    const rel = norm(d - s.hdg + 180) - 180;
    if (Math.abs(rel) > 60) continue;
    ticks.push(<line key={d} transform={`rotate(${rel} ${cx} ${cy})`} x1={cx} x2={cx} y1={cy - r} y2={cy - r + (d % 30 ? 8 : 15)} stroke="#fff" strokeWidth="2" />);
    if (d % 30 === 0) ticks.push(<text key={`t${d}`} transform={`rotate(${rel} ${cx} ${cy})`} x={cx} y={cy - r + 34} textAnchor="middle" className="ck-num">{d / 10}</text>);
  }
  return (
    <g data-gauge={gauge}>
      <rect className="gauge-hit" x={x} y={y} width={w} height={h} fill="none" />
      <rect x={x} y={y} width={w} height={h} rx="8" fill="#000" stroke="#2c3238" strokeWidth="6" />
      <clipPath id={`${gauge}-clip`}><rect x={x} y={y} width={w} height={h} /></clipPath>
      <g clipPath={`url(#${gauge}-clip)`}>
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="#fff" strokeWidth="1.5" />
        <circle cx={cx} cy={cy} r={r / 2} fill="none" stroke="#fff" strokeDasharray="6 8" opacity="0.6" />
        {ticks}
      </g>
      <path d={`M${cx} ${cy - 22}v40M${cx - 18} ${cy - 4}h36M${cx - 8} ${cy + 16}h16`} stroke="#f3c33a" strokeWidth="4" />
      <text x={x + 14} y={y + 28} className="ck-mag">{title}</text>
      <text x={x + w - 14} y={y + 28} textAnchor="end" className="ck-grn">HDG {pad3(s.hdg)}</text>
      <text x={x + 14} y={y + h - 14} className="ck-grn">TAS {tapeNum(s.spd)} {s.su}</text>
    </g>
  );
}

function Engine({ x, y, w, h, s, title }: { x: number; y: number; w: number; h: number; s: Live; title: string }) {
  const n1 = 20 + s.thr * 78;
  return (
    <g data-gauge="engine">
      <rect className="gauge-hit" x={x} y={y} width={w} height={h} fill="none" />
      <rect x={x} y={y} width={w} height={h} rx="8" fill="#000" stroke="#2c3238" strokeWidth="6" />
      <text x={x + w / 2} y={y + 28} textAnchor="middle" className="ck-mag">{title}</text>
      {[0, 1].map((i) => (
        <g key={i}>
          <Dial cx={x + w * (0.28 + i * 0.44)} cy={y + h * 0.5} r={Math.min(w * 0.18, h * 0.28)} value={n1} min={0} max={110} a0={-130} a1={110} major={20} arcs={[{ from: 100, to: 110, color: "#d33" }]} digital={n1.toFixed(1)} />
          <text x={x + w * (0.28 + i * 0.44)} y={y + h * 0.9} textAnchor="middle" className="ck-cap">N1 {i + 1}</text>
        </g>
      ))}
    </g>
  );
}

function DigitalStrip({ s, y = 300 }: { s: Live; y?: number }) {
  const items = [
    ["SPD", `${tapeNum(s.spd)} ${s.su}`],
    ["ALT", `${tapeNum(s.alt)} ${s.au}`],
    ["HDG", `${pad3(s.hdg)}°`],
    ["VS", fmtVsLive(s)],
    ["THR", `${Math.round(s.thr * 100)}%`],
  ];
  return (
    <g data-gauge="digital-strip">
      <rect className="gauge-hit" x="80" y={y} width="1480" height="70" fill="none" />
      {items.map(([k, v], i) => (
        <g key={k}>
          <rect x={80 + i * 300} y={y} width="280" height="70" rx="8" fill="#0b0d0f" stroke="#3d454b" />
          <text x={220 + i * 300} y={y + 26} textAnchor="middle" className="ck-unit" style={{ fontSize: 18 }}>{k}</text>
          <text x={220 + i * 300} y={y + 56} textAnchor="middle" className="ck-box" style={{ fontSize: 28 }}>{v}</text>
        </g>
      ))}
    </g>
  );
}

/* ---------- frames ---------- */

function FrameSvg({ kind }: { kind: CockpitKind }) {
  return (
    <svg className="windshield" viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="ck-trim" x2="1" y2="1">
          <stop stopColor="#5d666d" />
          <stop offset=".35" stopColor="#262d33" />
          <stop offset="1" stopColor="#0b0f13" />
        </linearGradient>
      </defs>
      {kind === "sixpack" && (
        <g fill="url(#ck-trim)" stroke="#6c757c" strokeWidth="2">
          <path d="M0 0H1600V95Q800 60 0 95Z" />
          <path d="M0 0L95 95L210 560L120 900H0Z M1600 0L1505 95L1390 560L1480 900H1600Z" />
          <path d="M792 70L796 520H804L808 70Z" />
          <path d="M0 150L260 105L250 160L0 230Z" fill="#c9ced2" opacity="0.92" />
        </g>
      )}
      {(kind === "glass" || kind === "airbus") && (
        <g fill="url(#ck-trim)" stroke="#6c757c" strokeWidth="2">
          <path d="M0 0H1600V85Q1200 40 800 52Q400 40 0 85Z" />
          <path d="M0 0L70 70L190 560L90 900H0Z M1600 0L1530 70L1410 560L1510 900H1600Z" />
          <path d="M786 52L800 520L814 52Z" />
          <path d="M150 300L380 110L400 120L210 480Z M1450 300L1220 110L1200 120L1390 480Z" opacity="0.9" />
        </g>
      )}
      {kind === "heli" && (
        <g fill="url(#ck-trim)" stroke="#6c757c" strokeWidth="2">
          <path d="M0 0H1600V40Q800 0 0 40Z" />
          <path d="M0 0Q90 300 60 900H0Z M1600 0Q1510 300 1540 900H1600Z" />
          <path d="M780 30Q790 260 790 520H810Q810 260 820 30Z" />
          <path d="M0 520Q400 470 790 520L780 560Q400 520 0 580Z M1600 520Q1200 470 810 520L820 560Q1200 520 1600 580Z" />
        </g>
      )}
      {kind === "hud" && (
        <g fill="url(#ck-trim)" stroke="#6c757c" strokeWidth="2">
          <path d="M0 0H1600V24Q800 -6 0 24Z" />
          <path d="M0 0Q40 450 0 900Z M1600 0Q1560 450 1600 900Z" />
        </g>
      )}
    </svg>
  );
}

/* ---------- panels ---------- */

function SixPack({ s, compact, phone, short, touch }: { s: Live; compact: boolean; phone?: boolean; short?: boolean; touch?: boolean }) {
  if (phone) {
    const r = 30, y = 76;
    const xs = [42, 126, 210, 294, 378];
    const bottom = touch ? 156 : 230;
    return (
      <g>
        <path d={`M0 18Q210 -4 420 18V${bottom}H0Z`} fill="#23272b" stroke="#4b5257" strokeWidth="3" />
        <Bezel cx={xs[0]} cy={y} r={r} label="SPD" gauge="airspeed">
          <Dial cx={xs[0]} cy={y} r={r} value={s.spd} min={0} max={speedDial(s, 200).max} a0={-160} a1={160} major={speedDial(s, 200).major} minor={speedDial(s, 200).minor} labels={() => ""} unit={speedDial(s, 200).unit} />
        </Bezel>
        <Bezel cx={xs[1]} cy={y} r={r} label="ATT" gauge="attitude"><AttitudeBall cx={xs[1]} cy={y} r={r} pitch={s.pitch} roll={s.roll} id="ck-ai" /></Bezel>
        <Bezel cx={xs[2]} cy={y} r={r} label="ALT" gauge="altitude">
          <Dial cx={xs[2]} cy={y} r={r} value={s.alt % 1000} min={0} max={1000} a0={0} a1={360} major={100} minor={20} labels={() => ""} digital={tapeNum(s.alt)} />
        </Bezel>
        <Bezel cx={xs[3]} cy={y} r={r} label="HDG" gauge="heading"><HeadingCard cx={xs[3]} cy={y} r={r} hdg={s.hdg} /></Bezel>
        <Bezel cx={xs[4]} cy={y} r={r} label="VS" gauge="vsi">
          <Dial cx={xs[4]} cy={y} r={r} value={vsiValue(s)} min={-20} max={20} a0={-260} a1={80} major={5} minor={1} labels={() => ""} unit={vsiUnit(s)} />
        </Bezel>
        {!touch && <g data-gauge="throttle">
          <rect className="gauge-hit" x="70" y="168" width="280" height="42" fill="none" />
          <rect x="70" y="168" width="280" height="42" rx="8" fill="#15181b" stroke="#444" />
          <text x="210" y="186" textAnchor="middle" className="ck-cap">THR {Math.round(s.thr * 100)}%</text>
          <rect x="90" y="194" width="240" height="8" rx="4" fill="#000" />
          <rect x="90" y="194" width={240 * s.thr} height="8" rx="4" fill="#e8e8e8" />
        </g>}
      </g>
    );
  }
  if (short) {
    const r = 34, y = 58;
    const xs = [64, 192, 320, 448, 576];
    return (
      <g>
        <path d="M0 10Q320 -4 640 10V168H0Z" fill="#23272b" stroke="#4b5257" strokeWidth="3" />
        <Bezel cx={xs[0]} cy={y} r={r} label="SPD" gauge="airspeed">
          <Dial cx={xs[0]} cy={y} r={r} value={s.spd} min={0} max={speedDial(s, 200).max} a0={-160} a1={160} major={speedDial(s, 200).major} minor={speedDial(s, 200).minor} labels={() => ""} unit={speedDial(s, 200).unit} />
        </Bezel>
        <Bezel cx={xs[1]} cy={y} r={r} label="ATT" gauge="attitude"><AttitudeBall cx={xs[1]} cy={y} r={r} pitch={s.pitch} roll={s.roll} id="ck-ai" /></Bezel>
        <Bezel cx={xs[2]} cy={y} r={r} label="ALT" gauge="altitude">
          <Dial cx={xs[2]} cy={y} r={r} value={s.alt % 1000} min={0} max={1000} a0={0} a1={360} major={100} minor={20} labels={() => ""} digital={tapeNum(s.alt)} />
        </Bezel>
        <Bezel cx={xs[3]} cy={y} r={r} label="HDG" gauge="heading"><HeadingCard cx={xs[3]} cy={y} r={r} hdg={s.hdg} /></Bezel>
        <Bezel cx={xs[4]} cy={y} r={r} label="VS" gauge="vsi">
          <Dial cx={xs[4]} cy={y} r={r} value={vsiValue(s)} min={-20} max={20} a0={-260} a1={80} major={5} minor={1} labels={() => ""} unit={vsiUnit(s)} />
        </Bezel>
        <g data-gauge="throttle">
          <rect className="gauge-hit" x="150" y="128" width="340" height="32" fill="none" />
          <rect x="150" y="128" width="340" height="32" rx="8" fill="#15181b" stroke="#444" />
          <text x="320" y="142" textAnchor="middle" className="ck-cap">THR {Math.round(s.thr * 100)}%</text>
          <rect x="168" y="148" width="304" height="7" rx="3" fill="#000" />
          <rect x="168" y="148" width={304 * s.thr} height="7" rx="3" fill="#e8e8e8" />
        </g>
      </g>
    );
  }
  if (compact) {
    const r = 58, y = 118;
    const xs = [220, 500, 780, 1060, 1340];
    return (
      <g>
        <path d="M0 28Q800 -8 1600 28V360H0Z" fill="#23272b" stroke="#4b5257" strokeWidth="3" />
        <Bezel cx={xs[0]} cy={y} r={r} label="AIRSPEED" gauge="airspeed">
          <Dial cx={xs[0]} cy={y} r={r} value={s.spd} min={0} max={speedDial(s, 200).max} a0={-160} a1={160} major={speedDial(s, 200).major} minor={speedDial(s, 200).minor} labels={speedDial(s, 200).labels} unit={speedDial(s, 200).unit} arcs={[arc(s, 48, 85, "#ddd"), arc(s, 55, 129, "#2bb34a"), arc(s, 129, 163, "#e6c229"), arc(s, 163, 166, "#d33")]} />
        </Bezel>
        <Bezel cx={xs[1]} cy={y} r={r} label="ATTITUDE" gauge="attitude"><AttitudeBall cx={xs[1]} cy={y} r={r} pitch={s.pitch} roll={s.roll} id="ck-ai" /></Bezel>
        <Bezel cx={xs[2]} cy={y} r={r} label="ALTITUDE" gauge="altitude">
          <Dial cx={xs[2]} cy={y} r={r} value={s.alt % 1000} min={0} max={1000} a0={0} a1={360} major={100} minor={20} labels={(v) => (v < 1000 ? String(v / 100) : "")} digital={`${tapeNum(s.alt)} ${s.au}`} />
        </Bezel>
        <Bezel cx={xs[3]} cy={y} r={r} label="HEADING" gauge="heading"><HeadingCard cx={xs[3]} cy={y} r={r} hdg={s.hdg} /></Bezel>
        <Bezel cx={xs[4]} cy={y} r={r} label="VERT SPEED" gauge="vsi">
          <Dial cx={xs[4]} cy={y} r={r} value={vsiValue(s)} min={-20} max={20} a0={-260} a1={80} major={5} minor={1} labels={vsiLabel(s)} unit={vsiUnit(s)} />
        </Bezel>
        <g data-gauge="throttle">
          <rect className="gauge-hit" x="560" y="250" width="480" height="70" fill="none" />
          <rect x="560" y="250" width="480" height="70" rx="8" fill="#15181b" stroke="#444" />
          <text x="800" y="276" textAnchor="middle" className="ck-cap">THROTTLE {Math.round(s.thr * 100)}%</text>
          <rect x="600" y="292" width="400" height="14" rx="7" fill="#000" />
          <rect x="600" y="292" width={400 * s.thr} height="14" rx="7" fill="#e8e8e8" />
        </g>
      </g>
    );
  }
  const r = 68, y = 128;
  const xs = [200, 430, 660, 890, 1120, 1350];
  return (
    <g>
      <path d="M0 24Q800 -8 1600 24V360H0Z" fill="#23272b" stroke="#4b5257" strokeWidth="3" />
      <Bezel cx={xs[0]} cy={y} r={54} label="TACH" gauge="tach"><Dial cx={xs[0]} cy={y} r={54} value={600 + s.thr * 2100} min={0} max={3500} a0={-135} a1={135} major={500} arcs={[{ from: 2100, to: 2700, color: "#2bb34a" }, { from: 2700, to: 2750, color: "#d33" }]} labels={(v) => (v % 1000 === 0 ? String(v / 100) : "")} unit="RPM" /></Bezel>
      <Bezel cx={xs[1]} cy={y} r={r} label="AIRSPEED" gauge="airspeed">
        <Dial cx={xs[1]} cy={y} r={r} value={s.spd} min={0} max={speedDial(s, 200).max} a0={-160} a1={160} major={speedDial(s, 200).major} minor={speedDial(s, 200).minor} labels={speedDial(s, 200).labels} unit={speedDial(s, 200).unit} arcs={[arc(s, 48, 85, "#ddd"), arc(s, 55, 129, "#2bb34a"), arc(s, 129, 163, "#e6c229"), arc(s, 163, 166, "#d33")]} />
      </Bezel>
      <Bezel cx={xs[2]} cy={y} r={r} label="ATTITUDE" gauge="attitude"><AttitudeBall cx={xs[2]} cy={y} r={r} pitch={s.pitch} roll={s.roll} id="ck-ai" /></Bezel>
      <Bezel cx={xs[3]} cy={y} r={r} label="ALTITUDE" gauge="altitude">
        <Dial cx={xs[3]} cy={y} r={r} value={s.alt % 1000} min={0} max={1000} a0={0} a1={360} major={100} minor={20} labels={(v) => (v < 1000 ? String(v / 100) : "")} digital={`${tapeNum(s.alt)} ${s.au}`} />
        <g transform={`rotate(${((s.alt % 10000) / 10000) * 360} ${xs[3]} ${y})`}><path d={`M${xs[3] - 5} ${y}L${xs[3]} ${y - r * 0.5}L${xs[3] + 5} ${y}Z`} fill="#fff" /></g>
      </Bezel>
      <Bezel cx={xs[4]} cy={y} r={r} label="HEADING" gauge="heading"><HeadingCard cx={xs[4]} cy={y} r={r} hdg={s.hdg} /></Bezel>
      <Bezel cx={xs[5]} cy={y} r={r} label="VERT SPEED" gauge="vsi">
        <Dial cx={xs[5]} cy={y} r={r} value={vsiValue(s)} min={-20} max={20} a0={-260} a1={80} major={5} minor={1} labels={vsiLabel(s)} unit={vsiUnit(s)} />
      </Bezel>
      <g data-gauge="throttle">
        <rect className="gauge-hit" x="560" y="268" width="480" height="62" fill="none" />
        <rect x="560" y="268" width="480" height="62" rx="8" fill="#15181b" stroke="#444" />
        <text x="800" y="292" textAnchor="middle" className="ck-cap">THROTTLE {Math.round(s.thr * 100)}%</text>
        <rect x="600" y="306" width="400" height="12" rx="6" fill="#000" />
        <rect x="600" y="306" width={400 * s.thr} height="12" rx="6" fill="#e8e8e8" />
      </g>
      <text x="800" y="348" textAnchor="middle" className="ck-brand">CESSNA 172 · SKYHAWK</text>
    </g>
  );
}

function GlassDeck({ s, airbus, title, compact, phone, short }: { s: Live; airbus: boolean; title: string; compact: boolean; phone?: boolean; short?: boolean }) {
  if (phone) {
    return (
      <g>
        <path d="M0 12Q210 -4 420 12V230H0Z" fill="#2a3036" stroke="#50585f" strokeWidth="3" />
        <Pfd x={16} y={22} w={388} h={196} s={s} id="ck-pfd1" />
      </g>
    );
  }
  if (short) {
    return (
      <g>
        <path d="M0 8Q320 -4 640 8V168H0Z" fill="#2a3036" stroke="#50585f" strokeWidth="3" />
        <Pfd x={16} y={10} w={608} h={150} s={s} id="ck-pfd1" />
      </g>
    );
  }
  if (compact) {
    return (
      <g>
        <path d="M0 20Q800 -8 1600 20V360H0Z" fill="#2a3036" stroke="#50585f" strokeWidth="3" />
        <Pfd x={280} y={36} w={1040} h={300} s={s} id="ck-pfd1" />
      </g>
    );
  }
  return (
    <g>
      <path d="M0 18Q800 -8 1600 18V360H0Z" fill="#2a3036" stroke="#50585f" strokeWidth="3" />
      <path d="M260 18Q800 0 1340 18L1320 48H280Z" fill="#14181b" />
      <text x="800" y="40" textAnchor="middle" className="ck-cap">{airbus ? "FCU   SPD ---   HDG " + pad3(s.hdg) + "   ALT " + tapeNum(Math.round(s.alt / 100) * 100) + "   V/S " + (s.u === "metric" ? fmtFixed(s.vsd, 1) : tapeNum(Math.round(s.vsd / 100) * 100)) : "AFCS   HDG " + pad3(s.hdg) + "   ALT " + tapeNum(Math.round(s.alt / 100) * 100)}</text>
      <Pfd x={70} y={58} w={500} h={280} s={s} id="ck-pfd1" />
      <Nd x={590} y={58} w={420} h={280} s={s} title={airbus ? "ND  ARC" : "MFD  MAP"} gauge="nd" />
      <Engine x={1030} y={58} w={500} h={280} s={s} title={airbus ? "E/WD" : "EICAS"} />
      <text x="800" y="352" textAnchor="middle" className="ck-brand">{title}</text>
    </g>
  );
}

function HeliPanel({ s, compact, title, phone, short, touch }: { s: Live; compact: boolean; title: string; phone?: boolean; short?: boolean; touch?: boolean }) {
  if (phone) {
    const r = 28, y = 72;
    const xs = [42, 126, 210, 294, 378];
    const bottom = touch ? 168 : 230;
    return (
      <g>
        <path d={`M8 16Q210 -2 412 16L400 ${bottom}H20Z`} fill="#202427" stroke="#4b5257" strokeWidth="3" />
        <Bezel cx={xs[0]} cy={y} r={r} label="SPD" gauge="airspeed"><Dial cx={xs[0]} cy={y} r={r} value={s.spd} min={0} max={speedDial(s, 150).max} a0={-160} a1={160} major={speedDial(s, 150).major} labels={() => ""} /></Bezel>
        <Bezel cx={xs[1]} cy={y} r={r} label="ATT" gauge="attitude"><AttitudeBall cx={xs[1]} cy={y} r={r} pitch={s.pitch} roll={s.roll} id="ck-hai" /></Bezel>
        <Bezel cx={xs[2]} cy={y} r={r} label="ALT" gauge="altitude"><Dial cx={xs[2]} cy={y} r={r} value={s.alt % 1000} min={0} max={1000} a0={0} a1={360} major={100} labels={() => ""} digital={tapeNum(s.alt)} /></Bezel>
        <Bezel cx={xs[3]} cy={y} r={r} label="HDG" gauge="heading"><HeadingCard cx={xs[3]} cy={y} r={r} hdg={s.hdg} /></Bezel>
        <Bezel cx={xs[4]} cy={y} r={r} label="VS" gauge="vsi"><Dial cx={xs[4]} cy={y} r={r} value={vsiValue(s)} min={-20} max={20} a0={-260} a1={80} major={5} labels={() => ""} /></Bezel>
        <text x="210" y={touch ? 150 : 168} textAnchor="middle" className="ck-cap">COLL {Math.round(s.thr * 100)}%</text>
      </g>
    );
  }
  if (short) {
    const r = 32, y = 56;
    const xs = [64, 192, 320, 448, 576];
    return (
      <g>
        <path d="M12 10Q320 -2 628 10L616 168H24Z" fill="#202427" stroke="#4b5257" strokeWidth="3" />
        <Bezel cx={xs[0]} cy={y} r={r} label="SPD" gauge="airspeed"><Dial cx={xs[0]} cy={y} r={r} value={s.spd} min={0} max={speedDial(s, 150).max} a0={-160} a1={160} major={speedDial(s, 150).major} labels={() => ""} /></Bezel>
        <Bezel cx={xs[1]} cy={y} r={r} label="ATT" gauge="attitude"><AttitudeBall cx={xs[1]} cy={y} r={r} pitch={s.pitch} roll={s.roll} id="ck-hai" /></Bezel>
        <Bezel cx={xs[2]} cy={y} r={r} label="ALT" gauge="altitude"><Dial cx={xs[2]} cy={y} r={r} value={s.alt % 1000} min={0} max={1000} a0={0} a1={360} major={100} labels={() => ""} digital={tapeNum(s.alt)} /></Bezel>
        <Bezel cx={xs[3]} cy={y} r={r} label="HDG" gauge="heading"><HeadingCard cx={xs[3]} cy={y} r={r} hdg={s.hdg} /></Bezel>
        <Bezel cx={xs[4]} cy={y} r={r} label="VS" gauge="vsi"><Dial cx={xs[4]} cy={y} r={r} value={vsiValue(s)} min={-20} max={20} a0={-260} a1={80} major={5} labels={() => ""} /></Bezel>
        <text x="320" y="150" textAnchor="middle" className="ck-cap">COLL {Math.round(s.thr * 100)}%</text>
      </g>
    );
  }
  if (compact) {
    const r = 52, y = 110;
    const xs = [240, 520, 800, 1080, 1360];
    return (
      <g>
        <path d="M40 36Q800 8 1560 36L1520 360H80Z" fill="#202427" stroke="#4b5257" strokeWidth="3" />
        <Bezel cx={xs[0]} cy={y} r={r} label="AIRSPEED" gauge="airspeed"><Dial cx={xs[0]} cy={y} r={r} value={s.spd} min={0} max={speedDial(s, 150).max} a0={-160} a1={160} major={speedDial(s, 150).major} labels={speedDial(s, 150).labels} unit={speedDial(s, 150).unit} arcs={[arc(s, 0, 130, "#2bb34a"), arc(s, 130, 133, "#d33")]} /></Bezel>
        <Bezel cx={xs[1]} cy={y} r={r} label="ATTITUDE" gauge="attitude"><AttitudeBall cx={xs[1]} cy={y} r={r} pitch={s.pitch} roll={s.roll} id="ck-hai" /></Bezel>
        <Bezel cx={xs[2]} cy={y} r={r} label="ALTITUDE" gauge="altitude"><Dial cx={xs[2]} cy={y} r={r} value={s.alt % 1000} min={0} max={1000} a0={0} a1={360} major={100} labels={(v) => (v < 1000 ? String(v / 100) : "")} digital={`${tapeNum(s.alt)} ${s.au}`} /></Bezel>
        <Bezel cx={xs[3]} cy={y} r={r} label="HEADING" gauge="heading"><HeadingCard cx={xs[3]} cy={y} r={r} hdg={s.hdg} /></Bezel>
        <Bezel cx={xs[4]} cy={y} r={r} label="VERT SPEED" gauge="vsi"><Dial cx={xs[4]} cy={y} r={r} value={vsiValue(s)} min={-20} max={20} a0={-260} a1={80} major={5} labels={(v) => (v % 10 === 0 ? vsiLabel(s)(v) : "")} unit={vsiUnit(s)} /></Bezel>
        <text x="800" y="250" textAnchor="middle" className="ck-cap">COLL {Math.round(s.thr * 100)}%</text>
      </g>
    );
  }
  const r = 56, y = 118;
  const xs = [280, 500, 720, 940, 1160, 1380];
  return (
    <g>
      <path d="M120 28Q800 4 1480 28L1440 360H160Z" fill="#202427" stroke="#4b5257" strokeWidth="3" />
      <Bezel cx={xs[0]} cy={y} r={r} label="AIRSPEED" gauge="airspeed"><Dial cx={xs[0]} cy={y} r={r} value={s.spd} min={0} max={speedDial(s, 150).max} a0={-160} a1={160} major={speedDial(s, 150).major} labels={speedDial(s, 150).labels} unit={speedDial(s, 150).unit} arcs={[arc(s, 0, 130, "#2bb34a"), arc(s, 130, 133, "#d33")]} /></Bezel>
      <Bezel cx={xs[1]} cy={y} r={r} label="ATTITUDE" gauge="attitude"><AttitudeBall cx={xs[1]} cy={y} r={r} pitch={s.pitch} roll={s.roll} id="ck-hai" /></Bezel>
      <Bezel cx={xs[2]} cy={y} r={r} label="ALTITUDE" gauge="altitude"><Dial cx={xs[2]} cy={y} r={r} value={s.alt % 1000} min={0} max={1000} a0={0} a1={360} major={100} labels={(v) => (v < 1000 ? String(v / 100) : "")} digital={`${tapeNum(s.alt)} ${s.au}`} /></Bezel>
      <Bezel cx={xs[3]} cy={y} r={r} label="RPM" gauge="rpm"><Dial cx={xs[3]} cy={y} r={r} value={95 + s.thr * 5} min={0} max={110} a0={-140} a1={140} major={20} arcs={[{ from: 95, to: 100, color: "#2bb34a" }, { from: 100, to: 110, color: "#d33" }]} unit="% RPM" /></Bezel>
      <Bezel cx={xs[4]} cy={y} r={r} label="HEADING" gauge="heading"><HeadingCard cx={xs[4]} cy={y} r={r} hdg={s.hdg} /></Bezel>
      <Bezel cx={xs[5]} cy={y} r={r} label="VERT SPEED" gauge="vsi"><Dial cx={xs[5]} cy={y} r={r} value={vsiValue(s)} min={-20} max={20} a0={-260} a1={80} major={5} labels={(v) => (v % 10 === 0 ? vsiLabel(s)(v) : "")} unit={vsiUnit(s)} /></Bezel>
      <text x="800" y="268" textAnchor="middle" className="ck-cap">TORQUE {Math.round(20 + s.thr * 80)}% · COLL {Math.round(s.thr * 100)}%</text>
      <text x="800" y="340" textAnchor="middle" className="ck-brand">{title}</text>
    </g>
  );
}

function Hud({ s }: { s: Live }) {
  const cx = 800, cy = 450, k = 15;
  const ladder: ReactNode[] = [];
  for (let d = -30; d <= 30; d += 5) {
    if (d === 0) continue;
    const y = cy - (d - s.pitch) * k;
    const dash = d < 0 ? "10 8" : undefined;
    ladder.push(
      <g key={d}>
        <path d={`M${cx - 130} ${y + (d > 0 ? 10 : -10)}V${y}H${cx - 50}M${cx + 50} ${y}H${cx + 130}V${y + (d > 0 ? 10 : -10)}`} strokeDasharray={dash} />
        <text x={cx - 140} y={y + 6} textAnchor="end" className="ck-hudt">{Math.abs(d)}</text>
        <text x={cx + 140} y={y + 6} className="ck-hudt">{Math.abs(d)}</text>
      </g>,
    );
  }
  const hdgTicks: ReactNode[] = [];
  for (let d = Math.floor(s.hdg / 5) * 5 - 30; d <= s.hdg + 30; d += 5) {
    const x = cx + (d - s.hdg) * 8;
    hdgTicks.push(<line key={d} x1={x} x2={x} y1={168} y2={d % 10 ? 178 : 186} />);
    if (d % 10 === 0) hdgTicks.push(<text key={`t${d}`} x={x} y={160} textAnchor="middle" className="ck-hudt">{pad3(d)}</text>);
  }
  return (
    <svg className="ck-hud" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet" aria-label="Fighter head-up display" data-gauge="hud">
      <g stroke="#6dff8a" strokeWidth="2.5" fill="none" opacity="0.95">
        <clipPath id="hud-clip"><rect x="500" y="190" width="600" height="480" /></clipPath>
        <g clipPath="url(#hud-clip)">
          <g transform={`rotate(${-s.roll} ${cx} ${cy})`}>
            <line x1={cx - 400} x2={cx - 40} y1={cy + s.pitch * k} y2={cy + s.pitch * k} />
            <line x1={cx + 40} x2={cx + 400} y1={cy + s.pitch * k} y2={cy + s.pitch * k} />
            <g>{ladder}</g>
          </g>
        </g>
        <path d={`M${cx - 30} ${cy}h18M${cx + 12} ${cy}h18M${cx} ${cy - 12}v-12`} />
        <circle cx={cx} cy={cy} r="12" />
        <path d={`M${cx - 70} ${cy + 4}l20 0l10 10l10 -10l10 10l10 -10l20 0`} opacity="0.5" />
        {hdgTicks}
        <path d={`M${cx} 188l-7 12h14z`} fill="#6dff8a" />
        <rect x="560" y={cy - 22} width="96" height="44" />
        <text x="608" y={cy + 10} textAnchor="middle" className="ck-hudb">{tapeNum(s.spd)}</text>
        <text x="608" y={cy - 32} textAnchor="middle" className="ck-hudt">{s.su}</text>
        <rect x="940" y={cy - 22} width="110" height="44" />
        <text x="995" y={cy + 10} textAnchor="middle" className="ck-hudb">{tapeNum(Math.round(s.alt / 10) * 10)}</text>
        <text x="995" y={cy - 32} textAnchor="middle" className="ck-hudt">ALT {s.au}</text>
        <text x="560" y="660" className="ck-hudt">M {s.mach.toFixed(2)}   G {(1 / Math.max(0.3, Math.cos((s.roll * Math.PI) / 180))).toFixed(1)}</text>
        <text x="1050" y="660" textAnchor="end" className="ck-hudt">VS {fmtVsLive(s)}</text>
        <text x="800" y="690" textAnchor="middle" className="ck-hudt">THR {Math.round(s.thr * 100)}%</text>
      </g>
    </svg>
  );
}

function FighterPanel({ s, compact, phone, short }: { s: Live; compact: boolean; phone?: boolean; short?: boolean }) {
  if (phone) {
    const items = [
      ["SPD", `${tapeNum(s.spd)}`],
      ["ALT", `${tapeNum(s.alt)}`],
      ["HDG", `${pad3(s.hdg)}`],
      ["VS", fmtVsLive(s)],
      ["THR", `${Math.round(s.thr * 100)}%`],
    ];
    return (
      <g>
        <path d="M0 16Q210 0 420 16V230H0Z" fill="#16191c" stroke="#3d454b" strokeWidth="3" />
        <g data-gauge="digital-strip">
          <rect className="gauge-hit" x="12" y="36" width="396" height="168" fill="none" />
          {items.map(([k, v], i) => (
            <g key={k}>
              <rect x={16 + (i % 3) * 132} y={40 + Math.floor(i / 3) * 78} width="124" height="70" rx="8" fill="#0b0d0f" stroke="#3d454b" />
              <text x={78 + (i % 3) * 132} y={64 + Math.floor(i / 3) * 78} textAnchor="middle" className="ck-unit">{k}</text>
              <text x={78 + (i % 3) * 132} y={94 + Math.floor(i / 3) * 78} textAnchor="middle" className="ck-box">{v}</text>
            </g>
          ))}
        </g>
      </g>
    );
  }
  if (short) {
    const items = [
      ["SPD", `${tapeNum(s.spd)} ${s.su}`],
      ["ALT", `${tapeNum(s.alt)} ${s.au}`],
      ["HDG", `${pad3(s.hdg)}°`],
      ["VS", fmtVsLive(s)],
      ["THR", `${Math.round(s.thr * 100)}%`],
    ];
    return (
      <g>
        <path d="M0 16Q320 0 640 16V168H0Z" fill="#16191c" stroke="#3d454b" strokeWidth="3" />
        <g data-gauge="digital-strip">
          <rect className="gauge-hit" x="16" y="48" width="608" height="88" fill="none" />
          {items.map(([k, v], i) => (
            <g key={k}>
              <rect x={20 + i * 122} y={52} width="114" height="80" rx="8" fill="#0b0d0f" stroke="#3d454b" />
              <text x={77 + i * 122} y={78} textAnchor="middle" className="ck-unit">{k}</text>
              <text x={77 + i * 122} y={112} textAnchor="middle" className="ck-box">{v}</text>
            </g>
          ))}
        </g>
      </g>
    );
  }
  if (compact) {
    return (
      <g>
        <path d="M0 80Q800 20 1600 80V360H0Z" fill="#16191c" stroke="#3d454b" strokeWidth="3" />
        <DigitalStrip s={s} y={140} />
      </g>
    );
  }
  return (
    <g>
      <path d="M0 70Q800 16 1600 70V360H0Z" fill="#16191c" stroke="#3d454b" strokeWidth="3" />
      <path d="M600 70L640 8H960L1000 70Z" fill="#2c4a3a" opacity="0.25" stroke="#4f6b5c" strokeWidth="3" />
      <Pfd x={180} y={88} w={420} h={250} s={s} id="ck-mfd1" />
      <g data-gauge="ufc">
        <rect className="gauge-hit" x="630" y="88" width="340" height="160" fill="none" />
        <rect x="630" y="88" width="340" height="160" rx="6" fill="#0b0d0f" stroke="#3d454b" />
        <text x="800" y="128" textAnchor="middle" className="ck-grn">UFC</text>
        <text x="800" y="168" textAnchor="middle" className="ck-grn">HDG {pad3(s.hdg)}  ALT {tapeNum(s.alt)} {s.au}</text>
        <text x="800" y="208" textAnchor="middle" className="ck-grn">MACH {s.mach.toFixed(2)}  THR {Math.round(s.thr * 100)}%</text>
      </g>
      <Nd x={1000} y={88} w={420} h={250} s={s} title="TSD" gauge="tsd" />
    </g>
  );
}

export function Cockpit({ flight, aircraft, units = DEFAULT_UNITS }: { flight: Flight; aircraft: Pick<Aircraft, "id" | "engine" | "name">; units?: UnitSystem }) {
  const kind = cockpitKind(aircraft);
  const s = live(flight, units);
  const compact = useCompactCockpit();
  const phone = usePhonePortrait();
  const short = useShortLandscape() && !phone;
  const touch = useTouchHud();
  const phoneH = phone && touch && kind === "sixpack" ? 156 : phone && touch && kind === "heli" ? 168 : 230;
  const viewBox = phone ? `0 0 420 ${phoneH}` : short ? "0 0 640 168" : "0 0 1600 360";
  return (
    <div className="cockpit-art" data-cockpit={kind} data-compact={compact || phone || short ? "1" : "0"} data-phone={phone ? "1" : "0"} data-short={short ? "1" : "0"} data-touch-panel={phone && touch && (kind === "sixpack" || kind === "heli") ? "1" : "0"} aria-label={`${aircraft.name} cockpit`}>
      <FrameSvg kind={kind} />
      {kind === "hud" && <Hud s={s} />}
      <svg className="ck-panel" viewBox={viewBox} preserveAspectRatio="xMidYMax meet" aria-hidden="true">
        {kind === "sixpack" && <SixPack s={s} compact={compact} phone={phone} short={short} touch={touch} />}
        {kind === "glass" && <GlassDeck s={s} airbus={false} title={deckTitle(aircraft, false)} compact={compact} phone={phone} short={short} />}
        {kind === "airbus" && <GlassDeck s={s} airbus title={deckTitle(aircraft, true)} compact={compact} phone={phone} short={short} />}
        {kind === "heli" && <HeliPanel s={s} compact={compact} title={heliTitle(aircraft.id)} phone={phone} short={short} touch={touch} />}
        {kind === "hud" && <FighterPanel s={s} compact={compact} phone={phone} short={short} />}
      </svg>
    </div>
  );
}
