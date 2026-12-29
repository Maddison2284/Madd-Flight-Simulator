import type { ModelFix } from "./attitude";
import { SAUCER, type RotorcraftParams } from "./heli";
import {
  type Performance,
} from "./physics";

export type EngineKind = "prop" | "jet" | "rotor" | "saucer";

export type AircraftCredit = {
  title: string;
  author: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
  modifications: string;
};

export type Aircraft = {
  id: string;
  name: string;
  shortName: string;
  blurb: string;
  uri: string;
  engine: EngineKind;
  radiusMeters: number;
  /** Model-frame correction so the GLB nose is +X, left wing +Y, top +Z. */
  modelFix: ModelFix;
  /** Pilot eye point in the body frame (m): forward, left, up from model origin. */
  eye: [number, number, number];
  performance: Performance;
  /** Hover flight model for "saucer" aircraft (rotorcraft-style physics). */
  hover?: RotorcraftParams;
  defaultAltFt: number;
  defaultSpeedKt: number;
  plannerMinKt: number;
  plannerMaxKt: number;
  credit: AircraftCredit;
};

export const AIRCRAFT: Aircraft[] = [
  {
    id: "c172",
    name: "Cessna 172",
    shortName: "C172",
    blurb: "High-wing trainer · piston prop",
    uri: "/models/c172.glb",
    engine: "prop",
    radiusMeters: 6,
    modelFix: { heading: -90, pitch: 0, roll: 0 },
    eye: [0.6, 0.35, 0.75],
    performance: {
      stallSpeed: 24,
      minSpeed: 15,
      spawnMax: 75,
      cruiseMax: 80,
      boostMax: 200,
      thrust: 6,
      boostThrust: 40,
      drag: 0.00035,
      boostDrag: 0.00008,
      rollRate: 60,
      pitchRate: 22,
      yawRate: 12,
      stallSink: 0.7,
      gear: 1.4,
    },
    defaultAltFt: 2500,
    defaultSpeedKt: 110,
    plannerMinKt: 60,
    plannerMaxKt: 180,
    credit: {
      title: "Cessna 172",
      author: "e737",
      license: "CC BY 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      sourceUrl: "https://github.com/bilawalsidhu/gods-eye-view",
      modifications:
        "Optimized webp GLB via gods-eye-view (bilawalsidhu); used with original author credit.",
    },
  },
  {
    id: "citation",
    name: "Cessna Citation",
    shortName: "Citation",
    blurb: "Light business jet · twin turbofan",
    uri: "/models/citation2.glb",
    engine: "jet",
    radiusMeters: 9,
    modelFix: { heading: -90, pitch: 0, roll: 0 },
    eye: [3.6, 0.4, 0.7],
    performance: {
      stallSpeed: 42,
      minSpeed: 20,
      spawnMax: 200,
      cruiseMax: 220,
      boostMax: 500,
      thrust: 10,
      boostThrust: 80,
      drag: 0.00016,
      boostDrag: 0.00005,
      rollRate: 55,
      pitchRate: 20,
      yawRate: 10,
      stallSink: 0.6,
    },
    defaultAltFt: 3000,
    defaultSpeedKt: 230,
    plannerMinKt: 110,
    plannerMaxKt: 450,
    credit: {
      title: "private jet / Citation-type",
      author: "BlenderCommunityHead",
      license: "CC BY 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      sourceUrl: "https://github.com/bilawalsidhu/gods-eye-view",
      modifications:
        "Optimized webp GLB via gods-eye-view (bilawalsidhu); landing-gear islands split into named retractable nodes (scripts/rig-gear.mjs).",
    },
  },
  {
    id: "a320",
    name: "Airbus A320",
    shortName: "A320",
    blurb: "Narrow-body airliner · logo-free",
    uri: "/models/a320.glb",
    engine: "jet",
    radiusMeters: 22,
    modelFix: { heading: 90, pitch: 0, roll: 0 },
    eye: [15.5, 0.5, 1.9],
    performance: {
      stallSpeed: 70,
      minSpeed: 40,
      spawnMax: 250,
      cruiseMax: 260,
      boostMax: 400,
      thrust: 12,
      boostThrust: 50,
      drag: 0.00012,
      boostDrag: 0.00005,
      rollRate: 22,
      pitchRate: 12,
      yawRate: 6,
      stallSink: 0.55,
    },
    defaultAltFt: 5000,
    defaultSpeedKt: 250,
    plannerMinKt: 140,
    plannerMaxKt: 520,
    credit: {
      title: "A320 (logo-free)",
      author: "amvlab",
      license: "CC BY 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      sourceUrl: "https://github.com/amvlab/aircraft-models",
      modifications: "Draco + weld optimization for web delivery; no livery changes.",
    },
  },
  {
    id: "fighter",
    name: "Stealth Fighter",
    shortName: "Fighter",
    blurb: "Twin-engine stealth fighter",
    uri: "/models/fighter.glb",
    engine: "jet",
    radiusMeters: 10,
    modelFix: { heading: 0, pitch: 0, roll: 0 },
    eye: [2.8, 0, 1.0],
    performance: {
      stallSpeed: 60,
      minSpeed: 30,
      spawnMax: 350,
      cruiseMax: 400,
      boostMax: 1100,
      thrust: 22,
      boostThrust: 120,
      drag: 0.0001,
      boostDrag: 0.00004,
      rollRate: 270,
      pitchRate: 60,
      yawRate: 20,
      stallSink: 0.5,
      // Pivot re-centred on the fuselage (scripts/recenter-model.mjs), so the
      // origin is 1.9 m above the wheels instead of at ground level.
      gear: 1.9,
    },
    defaultAltFt: 4000,
    defaultSpeedKt: 350,
    plannerMinKt: 140,
    plannerMaxKt: 2000,
    credit: {
      title: "Stealth Fighter",
      author: "tevy.dev",
      license: "CC0 1.0",
      licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
      sourceUrl: "https://tevy.dev/models/stealth-fighter",
      modifications: "LOD0 GLB (meshopt + Basis); pivot re-centred on the fuselage (root translation only).",
    },
  },
  {
    id: "bell206",
    name: "Bell 206",
    shortName: "B206",
    blurb: "Light utility helicopter",
    uri: "/models/bell206.glb",
    engine: "rotor",
    radiusMeters: 7,
    modelFix: { heading: -90, pitch: 0, roll: 0 },
    eye: [2.0, -0.35, 0.25],
    performance: {
      stallSpeed: 8,
      minSpeed: 5,
      spawnMax: 70,
      cruiseMax: 75,
      boostMax: 120,
      thrust: 7,
      boostThrust: 30,
      drag: 0.0004,
      boostDrag: 0.0001,
      rollRate: 28,
      pitchRate: 20,
      yawRate: 20,
      stallSink: 0.4,
    },
    defaultAltFt: 1500,
    defaultSpeedKt: 90,
    plannerMinKt: 40,
    plannerMaxKt: 150,
    credit: {
      title: "Bell 206",
      author: "terran4627",
      license: "CC BY 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      sourceUrl: "https://github.com/bilawalsidhu/gods-eye-view",
      modifications:
        "Optimized webp GLB via gods-eye-view (bilawalsidhu); used with original author credit.",
    },
  },
  {
    id: "evtol",
    name: "eVTOL",
    shortName: "eVTOL",
    blurb: "Electric air taxi · vertical lift",
    uri: "/models/evtol.glb",
    engine: "rotor",
    radiusMeters: 7,
    modelFix: { heading: 90, pitch: 0, roll: 0 },
    eye: [1.4, 0.25, 0.7],
    performance: {
      stallSpeed: 8,
      minSpeed: 4,
      spawnMax: 90,
      cruiseMax: 110,
      boostMax: 160,
      thrust: 8,
      boostThrust: 28,
      drag: 0.00038,
      boostDrag: 0.0001,
      rollRate: 32,
      pitchRate: 22,
      yawRate: 24,
      stallSink: 0.35,
    },
    hover: {
      gear: 1.5,
      collectiveRate: 0.4,
      maxTiltDeg: 20,
      attitudeResponse: 3.2,
      verticalDamping: 1.0,
      dragLinear: 0.018,
      dragQuadratic: 0.0005,
      yawRateMax: 55,
      yawResponse: 2.8,
      rotorDiameter: 8.4,
      groundEffect: 0.18,
      etl: 0.12,
      landing: { maxSinkMs: 3.2, maxTiltDeg: 14, maxSpeedMs: 11 },
    },
    defaultAltFt: 1200,
    defaultSpeedKt: 80,
    plannerMinKt: 0,
    plannerMaxKt: 160,
    credit: {
      title: "EVTOL (logo-free)",
      author: "amvlab",
      license: "CC BY 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      sourceUrl: "https://github.com/amvlab/aircraft-models",
      modifications:
        "Uniform scale to a ~12 m air-taxi size; unsupported material extensions stripped for Cesium; eight boom propeller blade islands split onto spinning nodes with motion-blur discs (scripts/rig-rotors.mjs); no livery changes.",
    },
  },
  {
    id: "b787",
    name: "Boeing 787",
    shortName: "B787",
    blurb: "Wide-body twin · logo-free",
    uri: "/models/b787.glb",
    engine: "jet",
    radiusMeters: 32,
    modelFix: { heading: 90, pitch: 0, roll: 0 },
    eye: [20.5, 0.55, 2.4],
    performance: {
      stallSpeed: 72,
      minSpeed: 42,
      spawnMax: 270,
      cruiseMax: 280,
      boostMax: 420,
      thrust: 11,
      boostThrust: 42,
      drag: 0.00011,
      boostDrag: 0.000045,
      rollRate: 16,
      pitchRate: 9,
      yawRate: 5,
      stallSink: 0.52,
      gear: 4.2,
    },
    defaultAltFt: 6000,
    defaultSpeedKt: 270,
    plannerMinKt: 150,
    plannerMaxKt: 540,
    credit: {
      title: "B787 (logo-free)",
      author: "amvlab",
      license: "CC BY 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      sourceUrl: "https://github.com/amvlab/aircraft-models",
      modifications: "Used as published (B787_nologo.glb); no mesh re-authoring.",
    },
  },
  {
    id: "a380",
    name: "Airbus A380",
    shortName: "A380",
    blurb: "Double-deck airliner · logo-free",
    uri: "/models/a380.glb",
    engine: "jet",
    radiusMeters: 42,
    modelFix: { heading: 90, pitch: 0, roll: 0 },
    eye: [27.5, 0.7, 3.4],
    performance: {
      stallSpeed: 78,
      minSpeed: 45,
      spawnMax: 260,
      cruiseMax: 270,
      boostMax: 380,
      thrust: 10,
      boostThrust: 36,
      drag: 0.0001,
      boostDrag: 0.00004,
      rollRate: 12,
      pitchRate: 7,
      yawRate: 4,
      stallSink: 0.5,
      gear: 4.8,
    },
    defaultAltFt: 7000,
    defaultSpeedKt: 280,
    plannerMinKt: 160,
    plannerMaxKt: 520,
    credit: {
      title: "A380 (logo-free)",
      author: "amvlab",
      license: "CC BY 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      sourceUrl: "https://github.com/amvlab/aircraft-models",
      modifications: "Uniform scale to real-world A380 size; no livery changes.",
    },
  },
  {
    id: "sr71",
    name: "SR-71A Blackbird",
    shortName: "SR-71",
    blurb: "Mach 3 reconnaissance jet",
    uri: "/models/sr71.glb",
    engine: "jet",
    radiusMeters: 18,
    modelFix: { heading: 0, pitch: 0, roll: 0 },
    eye: [8.4, 0, 1.15],
    performance: {
      stallSpeed: 85,
      minSpeed: 50,
      spawnMax: 420,
      cruiseMax: 900,
      boostMax: 1800,
      thrust: 26,
      boostThrust: 140,
      drag: 0.00007,
      boostDrag: 0.00003,
      rollRate: 90,
      pitchRate: 28,
      yawRate: 12,
      stallSink: 0.48,
      gear: 2.4,
    },
    defaultAltFt: 12000,
    defaultSpeedKt: 700,
    plannerMinKt: 180,
    plannerMaxKt: 2000,
    credit: {
      title: "SR-71A Blackbird — 61-7962, Duxford",
      author: "mgg8",
      license: "CC0 1.0",
      licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
      sourceUrl: "https://sketchfab.com/3d-models/sr-71a-blackbird-61-7962-duxford-00c24dd3549a4f429dd1a0a2469e9ba4",
      modifications: "Landing-gear islands split into named retractable nodes (scripts/rig-gear.mjs). Sketchfab download requires login, so the same CC0 GLB was taken from the author's airmuseums.co.uk distribution.",
    },
  },
  {
    id: "shuttle",
    name: "Space Shuttle",
    shortName: "Shuttle",
    blurb: "Orbiter stack · high-speed glide and boost",
    uri: "/models/shuttle.glb",
    engine: "jet",
    radiusMeters: 24,
    modelFix: { heading: 180, pitch: 0, roll: 0 },
    eye: [12.0, 0, 3.2],
    performance: {
      stallSpeed: 95,
      minSpeed: 55,
      spawnMax: 380,
      cruiseMax: 520,
      boostMax: 2400,
      thrust: 24,
      boostThrust: 160,
      drag: 0.00009,
      boostDrag: 0.000035,
      rollRate: 40,
      pitchRate: 16,
      yawRate: 8,
      stallSink: 0.62,
      gear: 3.6,
    },
    defaultAltFt: 15000,
    defaultSpeedKt: 400,
    plannerMinKt: 200,
    plannerMaxKt: 2500,
    credit: {
      title: "Space Shuttle (A)",
      author: "NASA / Michael D. Carbajal",
      license: "CC0 1.0",
      licenseUrl: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
      sourceUrl: "https://github.com/nasa/NASA-3D-Resources",
      modifications: "Decompressed NASA Draco mesh and recompressed with meshopt for Cesium; NASA is acknowledged as the source and does not endorse Madd-Flight.",
    },
  },
  {
    id: "saucer",
    name: "MADD Saucer",
    shortName: "Saucer",
    blurb: "Fictional spacecraft · hover, tilt and warp",
    uri: "/models/saucer.glb",
    engine: "saucer",
    radiusMeters: 9,
    modelFix: { heading: 0, pitch: 0, roll: 0 },
    eye: [1.0, 0, 1.2],
    performance: {
      stallSpeed: 1,
      minSpeed: 0,
      spawnMax: 130,
      cruiseMax: 409, // Mach 1.2
      boostMax: 1361, // Mach 4
      thrust: 0,
      boostThrust: 0,
      drag: 0,
      boostDrag: 0,
      rollRate: 80,
      pitchRate: 70,
      yawRate: 140,
      stallSink: 0,
    },
    hover: SAUCER,
    defaultAltFt: 1500,
    defaultSpeedKt: 0,
    plannerMinKt: 0,
    plannerMaxKt: 2500,
    credit: {
      title: "MADD Saucer",
      author: "MADD Flight",
      license: "CC0 1.0",
      licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
      sourceUrl: "https://maddflight.maddisonempire.com/",
      modifications: "Original procedural model (scripts/build-saucer.mjs).",
    },
  },
];

export const DEFAULT_AIRCRAFT_ID = "c172";
const AIRCRAFT_KEY = "maddflight-aircraft";

export function aircraftById(id: string | null | undefined): Aircraft {
  return (
    AIRCRAFT.find((item) => item.id === id) ??
    AIRCRAFT.find((item) => item.id === DEFAULT_AIRCRAFT_ID)!
  );
}

export function readAircraftId(): string {
  try {
    const value = localStorage.getItem(AIRCRAFT_KEY);
    if (value && AIRCRAFT.some((item) => item.id === value)) return value;
  } catch {}
  return DEFAULT_AIRCRAFT_ID;
}

export function persistAircraftId(id: string) {
  try {
    localStorage.setItem(AIRCRAFT_KEY, id);
  } catch {}
}

export function stallKnots(aircraft: Aircraft): number {
  return Math.round(aircraft.performance.stallSpeed / 0.514444);
}
