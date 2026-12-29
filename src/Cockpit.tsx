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
/** One set of VSI numbers. The ±max ends sit on top of each other, so only the climb end is labeled. */
const vsiLabel = (s: Live) => (v: number) => (v < 0 && Math.abs(v) >= 20 ? "" : s.u === "metric" ? String(Math.abs(v) / 2) : String(Math.abs(v)));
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
/** Short landscape: the wide deck shrinks to unreadable dials, so use a shallow layout. */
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

function Bezel({ cx, cy, r, children, label, gauge, readout }: { cx: number; cy: number; r: number; children: ReactNode; label?: string; gauge: string; readout?: string }) {
  const extra = readout ? 28 : 16;
  return (
    <g data-gauge={gauge}>
      <rect className="gauge-hit" x={cx - r - 4} y={cy - r - 4} width={(r + 4) * 2} height={(r + 4) * 2 + extra} fill="none" />
      <circle cx={cx} cy={cy} r={r + 6} fill="#15191d" stroke="#3a4148" strokeWidth="2.5" />
      <circle cx={cx} cy={cy} r={r} fill="#07090b" />
      {children}
      {readout && (
        <text x={cx} y={cy + r + 22} textAnchor="middle" className="ck-readout" data-readout={gauge}>
          {readout}
        </text>
      )}
      {label && (
        <text x={cx} y={cy + r + (readout ? 36 : 20)} textAnchor="middle" className="ck-cap">
          {label}
        </text>
      )}
    </g>
  );
}

/** Needle dial: value mapped linearly from [min,max] onto [a0,a1] degrees (0 = 12 o'clock, clockwise). */
function Dial({ cx, cy, r, value, min, max, a0, a1, major, minor, labels, unit, arcs, simple }: {
  cx: number; cy: number; r: number; value: number; min: number; max: number; a0: number; a1: number;
  major: number; minor?: number; labels?: (v: number) => string; unit?: string;
  arcs?: { from: number; to: number; color: string }[]; simple?: boolean;
}) {
  const ang = (v: number) => a0 + ((clampN(v, min, max) - min) / (max - min)) * (a1 - a0);
  const pt = (a: number, rr: number) => [cx + Math.sin((a * Math.PI) / 180) * rr, cy - Math.cos((a * Math.PI) / 180) * rr];
  const ticks: ReactNode[] = [];
  const step = simple ? major : minor || major;
  for (let v = min; v <= max + 1e-6; v += step) {
    const isMajor = Math.abs((v - min) / major - Math.round((v - min) / major)) < 1e-6;
    if (simple && !isMajor) continue;
    const [x1, y1] = pt(ang(v), r - (isMajor ? (simple ? 8 : 12) : 6));
    const [x2, y2] = pt(ang(v), r - 1);
    ticks.push(<line key={`t${v}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#f2f2f2" strokeWidth={isMajor ? 2.2 : 1.1} />);
    if (!simple && isMajor && labels) {
      const text = labels(v);
      if (!text) continue;
      const [lx, ly] = pt(ang(v), r - 24);
      ticks.push(<text key={`l${v}`} x={lx} y={ly + 4} textAnchor="middle" className="ck-num">{text}</text>);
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
      {arcs?.map((c, i) => <path key={i} d={arcPath(c.from, c.to, r - 3)} stroke={c.color} strokeWidth={simple ? 4 : 5} fill="none" />)}
      {ticks}
      {!simple && unit && <text x={cx} y={cy - r * 0.34} textAnchor="middle" className="ck-unit">{unit}</text>}
      <g transform={`rotate(${a} ${cx} ${cy})`}>
        <path d={`M${cx - 2.4} ${cy + 8}L${cx} ${cy - r + 12}L${cx + 2.4} ${cy + 8}Z`} fill="#ffffff" />
      </g>
      <circle cx={cx} cy={cy} r={simple ? 3.5 : 5} fill="#2b3036" stroke="#888" />
    </g>
  );
}

/** Mechanical attitude indicator (round). */
function AttitudeBall({ cx, cy, r, pitch, roll, id, simple }: { cx: number; cy: number; r: number; pitch: number; roll: number; id: string; simple?: boolean }) {
  const k = r / 30;
  const p = clampN(pitch, -40, 40) * k;
  const marks = simple ? [-10, 10] : [-20, -10, 10, 20];
  return (
    <g>
      <clipPath id={id}><circle cx={cx} cy={cy} r={r} /></clipPath>
      <g clipPath={`url(#${id})`}>
        <g transform={`rotate(${-roll} ${cx} ${cy}) translate(0 ${p})`}>
          <rect x={cx - r * 1.6} y={cy - r * 2.2} width={r * 3.2} height={r * 2.2} fill="#2f7fd0" />
          <rect x={cx - r * 1.6} y={cy} width={r * 3.2} height={r * 2.2} fill="#7a4a22" />
          <line x1={cx - r * 1.6} y1={cy} x2={cx + r * 1.6} y2={cy} stroke="#fff" strokeWidth="2" />
          {marks.map((d) => (
            <line key={d} x1={cx - r * 0.28} x2={cx + r * 0.28} y1={cy - d * k} y2={cy - d * k} stroke="#fff" strokeWidth="1.5" />
          ))}
        </g>
        <g transform={`rotate(${-roll} ${cx} ${cy})`}>
          <path d={`M${cx} ${cy - r + 2}l-5 10h10z`} fill="#f3c33a" />
        </g>
      </g>
      <path d={`M${cx - r * 0.5} ${cy}h${r * 0.28}l${r * 0.08} ${r * 0.08}l${r * 0.08} ${-r * 0.08}h${r * 0.02}M${cx + r * 0.5} ${cy}h${-r * 0.28}l${-r * 0.08} ${r * 0.08}`} stroke="#f3c33a" strokeWidth="3" fill="none" />
      <circle cx={cx} cy={cy} r="2.5" fill="#f3c33a" />
    </g>
  );
}

function HeadingCard({ cx, cy, r, hdg, simple }: { cx: number; cy: number; r: number; hdg: number; simple?: boolean }) {
  const marks: ReactNode[] = [];
  const step = simple ? 30 : 10;
  for (let d = 0; d < 360; d += step) {
    const major = d % 30 === 0;
    marks.push(<line key={d} transform={`rotate(${d} ${cx} ${cy})`} x1={cx} y1={cy - r} x2={cx} y2={cy - r + (major ? 9 : 5)} stroke="#fff" strokeWidth={major ? 2 : 1} />);
    if (!simple && d % 90 === 0) {
      const t = d === 0 ? "N" : d === 90 ? "E" : d === 180 ? "S" : "W";
      marks.push(<text key={`t${d}`} transform={`rotate(${d} ${cx} ${cy})`} x={cx} y={cy - r + 24} textAnchor="middle" className="ck-num">{t}</text>);
    }
  }
  return (
    <g>
      <g transform={`rotate(${-hdg} ${cx} ${cy})`}>{marks}</g>
      <path d={`M${cx} ${cy - r * 0.42}l-8 22l8 -5l8 5z`} fill="none" stroke="#f3c33a" strokeWidth="2" />
      <path d={`M${cx} ${cy - r - 1}l-5 -7h10z`} fill="#f3c33a" />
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
    ticks.push(<line key={v} x1={tx} x2={right ? tx + (major ? 8 : 5) : tx - (major ? 8 : 5)} y1={ty} y2={ty} stroke="#fff" strokeWidth="1.5" />);
    if (major && v >= 0 && Math.abs(ty - (y + h / 2)) > 16) ticks.push(<text key={`t${v}`} x={right ? x + w - 3 : x + 3} y={ty + 4} textAnchor={right ? "end" : "start"} className="ck-tape">{fmt(v)}</text>);
  }
  const boxH = Math.min(26, h * 0.16);
  return (
    <g>
      <clipPath id={clipId}><rect x={x} y={y} width={w} height={h} /></clipPath>
      <rect x={x} y={y} width={w} height={h} fill="#4a525a" opacity="0.85" />
      <g clipPath={`url(#${clipId})`}>{ticks}</g>
      <rect x={x} y={y + h / 2 - boxH / 2} width={w} height={boxH} fill="#000" stroke="#fff" strokeWidth="1.5" />
      <text x={x + w / 2} y={y + h / 2 + 5} textAnchor="middle" className="ck-box">{fmt(value)}</text>
    </g>
  );
}

function Pfd({ x, y, w, h, s, id }: { x: number; y: number; w: number; h: number; s: Live; id: string }) {
  const tapeW = Math.max(52, Math.min(78, w * 0.2));
  const ax = x + tapeW + 6, aw = w - tapeW * 2 - 12, ay = y + h * 0.1, ah = h * 0.58;
  const cx = ax + aw / 2, cy = ay + ah / 2;
  const k = ah / 50;
  const wing = Math.min(56, aw * 0.28);
  return (
    <g data-gauge={id} data-display="pfd">
      <rect className="gauge-hit" x={x} y={y} width={w} height={h} fill="none" />
      <rect x={x} y={y} width={w} height={h} rx="8" fill="#000" stroke="#2c3238" strokeWidth="4" />
      <clipPath id={id}><rect x={ax} y={ay} width={aw} height={ah} rx="8" /></clipPath>
      <g clipPath={`url(#${id})`}>
        <g transform={`rotate(${-s.roll} ${cx} ${cy}) translate(0 ${clampN(s.pitch, -60, 60) * k})`}>
          <rect x={cx - aw * 2} y={cy - ah * 4} width={aw * 4} height={ah * 4} fill="#1f72c7" />
          <rect x={cx - aw * 2} y={cy} width={aw * 4} height={ah * 4} fill="#7b4b1f" />
          <line x1={cx - aw * 2} x2={cx + aw * 2} y1={cy} y2={cy} stroke="#fff" strokeWidth="2" />
          {[-20, -10, 10, 20].map((d) => (
            <g key={d}>
              <line x1={cx - 28} x2={cx + 28} y1={cy - d * k} y2={cy - d * k} stroke="#fff" strokeWidth="1.5" />
              <text x={cx + 32} y={cy - d * k + 4} className="ck-ladder">{Math.abs(d)}</text>
            </g>
          ))}
        </g>
      </g>
      <path d={`M${cx - wing} ${cy}h${wing * 0.55}v8M${cx + wing} ${cy}h${-wing * 0.55}v8`} stroke="#f3c33a" strokeWidth="4" fill="none" />
      <rect x={cx - 4} y={cy - 4} width="8" height="8" fill="#f3c33a" />
      <Tape x={x + 5} y={ay} w={tapeW} h={ah} value={s.spd} step={10} label={20} fmt={tapeNum} clipId={`${id}-spd`} />
      <Tape x={x + w - tapeW - 5} y={ay} w={tapeW} h={ah} value={s.alt} step={100} label={500} fmt={(v) => tapeNum(Math.round(v / 10) * 10)} right clipId={`${id}-alt`} />
      <text x={x + 8} y={y + h - 28} className="ck-mag">GS {tapeNum(s.spd)}</text>
      <text x={x + w - 8} y={y + h - 28} textAnchor="end" className="ck-mag">VS {fmtVsLive(s)}</text>
      <text x={cx} y={y + 14} textAnchor="middle" className="ck-unit">THR {Math.round(s.thr * 100)}%</text>
      <g>
        <rect x={cx - 36} y={y + h - 24} width="72" height="18" fill="#000" stroke="#fff" />
        <text x={cx} y={y + h - 10} textAnchor="middle" className="ck-box">{pad3(s.hdg)}°</text>
      </g>
    </g>
  );
}

function Nd({ x, y, w, h, s, title, gauge }: { x: number; y: number; w: number; h: number; s: Live; title: string; gauge: string }) {
  const cx = x + w / 2, cy = y + h * 0.50, r = Math.min(w * 0.28, h * 0.26);
  const ticks: ReactNode[] = [];
  for (let d = 0; d < 360; d += 30) {
    const rel = norm(d - s.hdg + 180) - 180;
    if (Math.abs(rel) > 70) continue;
    const major = d % 90 === 0;
    ticks.push(<line key={d} transform={`rotate(${rel} ${cx} ${cy})`} x1={cx} x2={cx} y1={cy - r} y2={cy - r + (major ? 8 : 5)} stroke="#fff" strokeWidth={major ? 2 : 1.2} />);
    if (!major) continue;
    const a = (rel * Math.PI) / 180;
    const lr = Math.max(16, r - 18);
    const lx = cx + Math.sin(a) * lr;
    const ly = cy - Math.cos(a) * lr;
    const t = d === 0 ? "N" : d === 90 ? "E" : d === 180 ? "S" : "W";
    ticks.push(<text key={`t${d}`} x={lx} y={ly + 4} textAnchor="middle" className="ck-num">{t}</text>);
  }
  return (
    <g data-gauge={gauge} data-display="nd">
      <rect className="gauge-hit" x={x} y={y} width={w} height={h} fill="none" />
      <rect x={x} y={y} width={w} height={h} rx="8" fill="#000" stroke="#2c3238" strokeWidth="4" />
      <clipPath id={`${gauge}-clip`}><rect x={x} y={y} width={w} height={h} /></clipPath>
      <g clipPath={`url(#${gauge}-clip)`}>
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="#fff" strokeWidth="1.5" />
        <circle cx={cx} cy={cy} r={r / 2} fill="none" stroke="#fff" strokeDasharray="5 7" opacity="0.6" />
        {ticks}
      </g>
      <path d={`M${cx} ${cy - 16}v28M${cx - 12} ${cy - 2}h24`} stroke="#f3c33a" strokeWidth="3" />
      <text x={x + 10} y={y + 18} className="ck-mag">{title}</text>
      <text x={x + w - 10} y={y + 18} textAnchor="end" className="ck-grn">HDG {pad3(s.hdg)}</text>
      <text x={x + 10} y={y + h - 10} className="ck-grn">TAS {tapeNum(s.spd)}</text>
    </g>
  );
}

function Engine({ x, y, w, h, s, title }: { x: number; y: number; w: number; h: number; s: Live; title: string }) {
  const n1 = 20 + s.thr * 78;
  const r = Math.min(w * 0.16, h * 0.26);
  return (
    <g data-gauge="engine" data-display="engine">
      <rect className="gauge-hit" x={x} y={y} width={w} height={h} fill="none" />
      <rect x={x} y={y} width={w} height={h} rx="8" fill="#000" stroke="#2c3238" strokeWidth="4" />
      <text x={x + w / 2} y={y + 18} textAnchor="middle" className="ck-mag">{title}</text>
      {[0, 1].map((i) => (
        <g key={i}>
          <Dial cx={x + w * (0.28 + i * 0.44)} cy={y + h * 0.48} r={r} value={n1} min={0} max={110} a0={-130} a1={110} major={20} simple arcs={[{ from: 100, to: 110, color: "#d33" }]} />
          <text x={x + w * (0.28 + i * 0.44)} y={y + h * 0.48 + r + 16} textAnchor="middle" className="ck-readout" data-readout={`n1-${i}`}>{n1.toFixed(1)}</text>
          <text x={x + w * (0.28 + i * 0.44)} y={y + h - 10} textAnchor="middle" className="ck-cap">N1 {i + 1}</text>
        </g>
      ))}
    </g>
  );
}

function GlassBand({ s, airbus, x, y, pfdW, ndW, h }: { s: Live; airbus: boolean; x: number; y: number; pfdW: number; ndW: number; h: number }) {
  return (
    <g>
      <Pfd x={x} y={y} w={pfdW} h={h} s={s} id="ck-pfd1" />
      <Nd x={x + pfdW + 10} y={y} w={ndW} h={h} s={s} title={airbus ? "ND" : "MAP"} gauge="nd" />
    </g>
  );
}

/* Windshield stays open: no pillars, roof, or center post. */
function FrameSvg(_props: { kind: CockpitKind }) {
  return null;
}

/* ---------- analog clusters ---------- */

function AnalogRow({ s, xs, y, r, simple, heli, maxKt }: { s: Live; xs: number[]; y: number; r: number; simple: boolean; heli?: boolean; maxKt: number }) {
  const sd = speedDial(s, maxKt);
  return (
    <g>
      <Bezel cx={xs[0]} cy={y} r={r} label="SPD" gauge="airspeed" readout={tapeNum(s.spd)}>
        <Dial cx={xs[0]} cy={y} r={r} value={s.spd} min={0} max={sd.max} a0={-160} a1={160} major={sd.major} minor={sd.minor} labels={simple ? undefined : sd.labels} simple={simple} arcs={simple ? undefined : [arc(s, 55, 129, "#2bb34a")]} />
      </Bezel>
      <Bezel cx={xs[1]} cy={y} r={r} label="ATT" gauge="attitude" readout={`${Math.round(s.pitch)}°`}>
        <AttitudeBall cx={xs[1]} cy={y} r={r} pitch={s.pitch} roll={s.roll} id={heli ? "ck-hai" : "ck-ai"} simple={simple} />
      </Bezel>
      <Bezel cx={xs[2]} cy={y} r={r} label="ALT" gauge="altitude" readout={tapeNum(s.alt)}>
        <Dial cx={xs[2]} cy={y} r={r} value={s.alt % 1000} min={0} max={1000} a0={0} a1={360} major={simple ? 200 : 100} minor={simple ? 200 : 50} labels={simple ? undefined : (v) => (v < 1000 ? String(v / 100) : "")} simple={simple} />
      </Bezel>
      <Bezel cx={xs[3]} cy={y} r={r} label="HDG" gauge="heading" readout={`${pad3(s.hdg)}°`}>
        <HeadingCard cx={xs[3]} cy={y} r={r} hdg={s.hdg} simple={simple} />
      </Bezel>
      <Bezel cx={xs[4]} cy={y} r={r} label="VS" gauge="vsi" readout={fmtVsLive(s)}>
        <Dial cx={xs[4]} cy={y} r={r} value={vsiValue(s)} min={-20} max={20} a0={-260} a1={80} major={simple ? 10 : 5} minor={simple ? 10 : 5} labels={simple ? undefined : vsiLabel(s)} simple={simple} />
      </Bezel>
    </g>
  );
}

function panelBg(w: number, h: number) {
  return <rect x="4" y="4" width={w - 8} height={h - 8} rx="14" fill="#1c2126" stroke="#3c444b" strokeWidth="2" />;
}

function SixPack({ s, compact, phone, short, touch }: { s: Live; compact: boolean; phone?: boolean; short?: boolean; touch?: boolean }) {
  if (phone) {
    return (
      <g>
        {panelBg(420, 132)}
        <AnalogRow s={s} xs={[42, 126, 210, 294, 378]} y={46} r={28} simple heli={false} maxKt={200} />
      </g>
    );
  }
  if (short) {
    return (
      <g>
        {panelBg(640, 148)}
        <AnalogRow s={s} xs={[64, 192, 320, 448, 576]} y={48} r={30} simple maxKt={200} />
      </g>
    );
  }
  if (compact) {
    return (
      <g>
        {panelBg(980, 230)}
        <AnalogRow s={s} xs={[110, 300, 490, 680, 870]} y={72} r={46} simple={false} maxKt={200} />
        {!touch && <ThrottleBar s={s} x={340} y={168} w={300} />}
      </g>
    );
  }
  const xs = [150, 340, 530, 720, 910, 1100];
  const y = 74, r = 54;
  return (
    <g>
      {panelBg(1280, 248)}
      <Bezel cx={xs[0]} cy={y} r={48} label="TACH" gauge="tach" readout={String(Math.round(600 + s.thr * 2100))}>
        <Dial cx={xs[0]} cy={y} r={48} value={600 + s.thr * 2100} min={0} max={3500} a0={-135} a1={135} major={500} labels={(v) => (v % 1000 === 0 ? String(v / 100) : "")} />
      </Bezel>
      <AnalogRow s={s} xs={xs.slice(1)} y={y} r={r} simple={false} maxKt={200} />
      <ThrottleBar s={s} x={470} y={176} w={340} />
    </g>
  );
}

function ThrottleBar({ s, x, y, w }: { s: Live; x: number; y: number; w: number }) {
  return (
    <g data-gauge="throttle">
      <rect className="gauge-hit" x={x} y={y} width={w} height="40" fill="none" />
      <rect x={x} y={y} width={w} height="40" rx="8" fill="#12161a" stroke="#444" />
      <text x={x + 12} y={y + 23} className="ck-cap">THR {Math.round(s.thr * 100)}%</text>
      <rect x={x + 108} y={y + 14} width={w - 124} height="8" rx="4" fill="#000" />
      <rect x={x + 108} y={y + 14} width={(w - 124) * s.thr} height="8" rx="4" fill="#e8e8e8" />
    </g>
  );
}

function GlassDeck({ s, airbus, compact, phone, short }: { s: Live; airbus: boolean; title: string; compact: boolean; phone?: boolean; short?: boolean }) {
  if (phone) {
    return (
      <g>
        {panelBg(420, 164)}
        <GlassBand s={s} airbus={airbus} x={8} y={12} pfdW={214} ndW={180} h={140} />
      </g>
    );
  }
  if (short) {
    return (
      <g>
        {panelBg(456, 156)}
        <GlassBand s={s} airbus={airbus} x={8} y={10} pfdW={230} ndW={200} h={136} />
      </g>
    );
  }
  if (compact) {
    return (
      <g>
        {panelBg(680, 214)}
        <GlassBand s={s} airbus={airbus} x={14} y={10} pfdW={336} ndW={300} h={194} />
      </g>
    );
  }
  return (
    <g>
      {panelBg(1280, 248)}
      <Pfd x={14} y={12} w={400} h={224} s={s} id="ck-pfd1" />
      <Nd x={426} y={12} w={360} h={224} s={s} title={airbus ? "ND  ARC" : "MFD  MAP"} gauge="nd" />
      <Engine x={798} y={12} w={400} h={224} s={s} title={airbus ? "E/WD" : "EICAS"} />
    </g>
  );
}

function HeliPanel({ s, compact, phone, short, touch }: { s: Live; compact: boolean; title: string; phone?: boolean; short?: boolean; touch?: boolean }) {
  if (phone) {
    return (
      <g>
        {panelBg(420, 148)}
        <AnalogRow s={s} xs={[42, 126, 210, 294, 378]} y={44} r={26} simple heli maxKt={150} />
        <text x="210" y="140" textAnchor="middle" className="ck-cap" data-readout="collective">COLL {Math.round(s.thr * 100)}%</text>
      </g>
    );
  }
  if (short) {
    return (
      <g>
        {panelBg(640, 148)}
        <AnalogRow s={s} xs={[64, 192, 320, 448, 576]} y={46} r={28} simple heli maxKt={150} />
      </g>
    );
  }
  if (compact) {
    return (
      <g>
        {panelBg(980, 230)}
        <AnalogRow s={s} xs={[110, 300, 490, 680, 870]} y={78} r={46} simple={false} heli maxKt={150} />
        <text x="490" y="210" textAnchor="middle" className="ck-cap">COLL {Math.round(s.thr * 100)}%</text>
      </g>
    );
  }
  return (
    <g>
      {panelBg(1280, 248)}
      <AnalogRow s={s} xs={[140, 330, 520, 900, 1100]} y={78} r={48} simple={false} heli maxKt={150} />
      <Bezel cx={710} cy={78} r={44} label="RPM" gauge="rpm" readout={`${Math.round(95 + s.thr * 5)}%`}>
        <Dial cx={710} cy={78} r={44} value={95 + s.thr * 5} min={0} max={110} a0={-140} a1={140} major={20} />
      </Bezel>
      {!touch && <text x="640" y="214" textAnchor="middle" className="ck-cap">TORQUE {Math.round(20 + s.thr * 80)}% · COLL {Math.round(s.thr * 100)}%</text>}
    </g>
  );
}

function Hud({ s }: { s: Live }) {
  const cx = 800, cy = 430, k = 14;
  const ladder: ReactNode[] = [];
  for (let d = -20; d <= 20; d += 10) {
    if (d === 0) continue;
    const y = cy - (d - s.pitch) * k;
    const dash = d < 0 ? "10 8" : undefined;
    ladder.push(
      <g key={d}>
        <path d={`M${cx - 120} ${y + (d > 0 ? 8 : -8)}V${y}H${cx - 46}M${cx + 46} ${y}H${cx + 120}V${y + (d > 0 ? 8 : -8)}`} strokeDasharray={dash} />
        <text x={cx - 128} y={y + 5} textAnchor="end" className="ck-hudt">{Math.abs(d)}</text>
        <text x={cx + 128} y={y + 5} className="ck-hudt">{Math.abs(d)}</text>
      </g>,
    );
  }
  const hdgTicks: ReactNode[] = [];
  for (let d = Math.floor(s.hdg / 10) * 10 - 30; d <= s.hdg + 30; d += 10) {
    const x = cx + (d - s.hdg) * 8;
    hdgTicks.push(<line key={d} x1={x} x2={x} y1={150} y2={164} />);
    hdgTicks.push(<text key={`t${d}`} x={x} y={144} textAnchor="middle" className="ck-hudt">{pad3(d)}</text>);
  }
  return (
    <svg className="ck-hud" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid meet" aria-label="Fighter head-up display" data-gauge="hud">
      <g stroke="#6dff8a" strokeWidth="2.4" fill="none" opacity="0.95">
        <clipPath id="hud-clip"><rect x="520" y="170" width="560" height="340" /></clipPath>
        <g clipPath="url(#hud-clip)">
          <g transform={`rotate(${-s.roll} ${cx} ${cy})`}>
            <line x1={cx - 280} x2={cx - 36} y1={cy + s.pitch * k} y2={cy + s.pitch * k} />
            <line x1={cx + 36} x2={cx + 280} y1={cy + s.pitch * k} y2={cy + s.pitch * k} />
            <g>{ladder}</g>
          </g>
        </g>
        <path d={`M${cx - 28} ${cy}h16M${cx + 12} ${cy}h16M${cx} ${cy - 10}v-10`} />
        <circle cx={cx} cy={cy} r="11" />
        {hdgTicks}
        <path d={`M${cx} 168l-6 10h12z`} fill="#6dff8a" />
        <rect x="548" y={cy - 20} width="92" height="40" />
        <text x="594" y={cy + 8} textAnchor="middle" className="ck-hudb">{tapeNum(s.spd)}</text>
        <text x="594" y={cy - 28} textAnchor="middle" className="ck-hudt">{s.su}</text>
        <rect x="960" y={cy - 20} width="108" height="40" />
        <text x="1014" y={cy + 8} textAnchor="middle" className="ck-hudb">{tapeNum(Math.round(s.alt / 10) * 10)}</text>
        <text x="1014" y={cy - 28} textAnchor="middle" className="ck-hudt">ALT {s.au}</text>
      </g>
    </svg>
  );
}

function FighterPanel({ s, compact, phone, short }: { s: Live; compact: boolean; phone?: boolean; short?: boolean }) {
  const items = [
    ["SPD", `${tapeNum(s.spd)} ${s.su}`],
    ["ALT", `${tapeNum(s.alt)} ${s.au}`],
    ["HDG", `${pad3(s.hdg)}°`],
    ["VS", fmtVsLive(s)],
    ["THR", `${Math.round(s.thr * 100)}%`],
  ];
  if (phone || short) {
    const w = phone ? 420 : 640;
    const h = phone ? 132 : 120;
    const boxW = phone ? 74 : 118;
    return (
      <g>
        {panelBg(w, h)}
        <g data-gauge="digital-strip">
          <rect className="gauge-hit" x="10" y="16" width={w - 20} height={h - 28} fill="none" />
          {items.map(([k, v], i) => (
            <g key={k}>
              <rect x={14 + i * (boxW + 6)} y={22} width={boxW} height={h - 40} rx="8" fill="#0b0d0f" stroke="#3d454b" />
              <text x={14 + boxW / 2 + i * (boxW + 6)} y={48} textAnchor="middle" className="ck-unit">{k}</text>
              <text x={14 + boxW / 2 + i * (boxW + 6)} y={78} textAnchor="middle" className="ck-box" data-readout={k}>{v}</text>
            </g>
          ))}
        </g>
      </g>
    );
  }
  if (compact) {
    return (
      <g>
        {panelBg(980, 200)}
        <g data-gauge="digital-strip">
          {items.map(([k, v], i) => (
            <g key={k}>
              <rect x={20 + i * 192} y={28} width="180" height="144" rx="8" fill="#0b0d0f" stroke="#3d454b" />
              <text x={110 + i * 192} y={68} textAnchor="middle" className="ck-unit">{k}</text>
              <text x={110 + i * 192} y={118} textAnchor="middle" className="ck-box" data-readout={k}>{v}</text>
            </g>
          ))}
        </g>
      </g>
    );
  }
  return (
    <g>
      {panelBg(1150, 248)}
      <Pfd x={14} y={12} w={400} h={224} s={s} id="ck-mfd1" />
      <g data-gauge="ufc">
        <rect className="gauge-hit" x="426" y="12" width="300" height="224" fill="none" />
        <rect x="426" y="12" width="300" height="224" rx="8" fill="#0b0d0f" stroke="#3d454b" />
        <text x="576" y="48" textAnchor="middle" className="ck-grn">UFC</text>
        <text x="576" y="88" textAnchor="middle" className="ck-grn" data-readout="ufc-hdg">HDG {pad3(s.hdg)}</text>
        <text x="576" y="124" textAnchor="middle" className="ck-grn" data-readout="ufc-alt">ALT {tapeNum(s.alt)} {s.au}</text>
        <text x="576" y="160" textAnchor="middle" className="ck-grn" data-readout="ufc-mach">MACH {s.mach.toFixed(2)}</text>
        <text x="576" y="196" textAnchor="middle" className="ck-grn" data-readout="ufc-thr">THR {Math.round(s.thr * 100)}%</text>
      </g>
      <Nd x={738} y={12} w={400} h={224} s={s} title="TSD" gauge="tsd" />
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
  const phoneH = kind === "glass" || kind === "airbus" ? 164 : kind === "hud" ? 132 : kind === "heli" ? 148 : 132;
  const shortH = kind === "glass" || kind === "airbus" ? 156 : kind === "hud" ? 120 : 148;
  const compactH = kind === "hud" ? 200 : kind === "glass" || kind === "airbus" ? 214 : 230;
  const compactW = kind === "glass" || kind === "airbus" ? 680 : 980;
  const shortW = kind === "glass" || kind === "airbus" ? 456 : 640;
  const viewBox = phone ? `0 0 420 ${phoneH}` : short ? `0 0 ${shortW} ${shortH}` : compact ? `0 0 ${compactW} ${compactH}` : kind === "hud" ? "0 0 1150 248" : "0 0 1280 248";
  return (
    <div className="cockpit-art" data-cockpit={kind} data-compact={compact || phone || short ? "1" : "0"} data-phone={phone ? "1" : "0"} data-short={short ? "1" : "0"} aria-label={`${aircraft.name} cockpit`}>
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
