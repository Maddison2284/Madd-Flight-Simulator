import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ClerkProvider, UserButton, useAuth } from "@clerk/react";
import { AuthPanel, clearClerkHash, isClerkHashRoute, openAuth } from "./AuthPanel";
import * as C from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import "./style.css";
import {
  applyCameraZoom,
  computeExteriorCamera,
  smoothExteriorCamera,
  zoomAfterStep,
  zoomAfterWheel,
  orbitAfterDrag,
  clampCameraZoom,
  type CameraOrbit,
  type ExteriorCameraPose,
  type ExteriorCameraMode,
} from "./camera";
import { keyboardControls } from "./controls";
import { WarpStreaks } from "./WarpStreaks";
import { flightScreenSpaceError, isMobileDevice, tileBudget } from "./device";
import { CrashScreen, ErrorBoundary, recordError } from "./crash";
const MOBILE = isMobileDevice();
const TILE_BUDGET = tileBudget(MOBILE);
import { modelOrientation } from "./attitude";
import { spawn, clamp, type Flight } from "./physics";
import {
  aircraftAutopilot,
  gearHeight,
  isHoverCapable,
  rotorParams,
  spawnAircraft,
  stepAircraft,
} from "./flight-model";
import { hoverTrimCollective, HOVER_COLLECTIVE, machNumber, flightSpeed3d, teleportJump, saucerJumpPitch, cycleWarp, WARP_MACH, JUMP_M, BIG_JUMP_M, JUMP_COOLDOWN_MS, JUMP_GROUND_MARGIN_M } from "./heli";
import {
  type UnitSystem,
  UNIT_SYSTEMS,
  readUnits,
  saveUnits,
  speedFromMs,
  speedFromKt,
  speedToKt,
  altFromM,
  altFromFt,
  altToFt,
  fmtInt,
  fmtVs,
  speedLabel,
  speedUnit,
  altLabel,
  altUnit,
  vsLabel,
  formatDistanceUnits,
} from "./units";
import { ROTOR_PARTS, RotorAnimator } from "./rotors";
import { GearAnimator, gearWarning, hasRetractableGear, initialGearUp, shouldAutoExtend, toggleGear } from "./gear";
import { MAX_START_ALT_FT, altToSlider, sliderToAlt, startAltFt } from "./altitude";
import { TouchControls, type TouchAxes } from "./TouchControls";
import {
  canStartCameraOrbit,
  pointOverFlightControl,
} from "./touch-input";
import { Cockpit } from "./Cockpit";
import {
  AIRCRAFT,
  aircraftById,
  persistAircraftId,
  readAircraftId,
  stallKnots,
} from "./aircraft";
import { flightAudio } from "./audio";
import {
  disengageAutopilot,
  engageAutopilot,
  formatEta,
  greatCirclePositions,
  isManualInput,
  navTo,
  type AutopilotState,
  type NavInfo,
} from "./autopilot";
import {
  AIRPORTS,
  formatAirport,
  searchAirports,
  type Destination,
} from "./destinations";
import { AdminPage } from "./AdminPage";
import { pushRecent, quickAirports, readRecent } from "./recent-airports";
import { Paywall, formatTrialClock } from "./Paywall";
import { BillingPanel, subscriptionSummary } from "./BillingPanel";
import { useEntitlement, type EntitlementState } from "./entitlement-client";
import {
  ALL_FLEET_PRICE_LABEL,
  ALL_FLEET_SKU,
  STARTER_AIRCRAFT_ID,
  VEHICLE_LADDER,
  isVehicleUnlocked,
  ownsAllCurrentVehicles,
  progressLabel,
  resolveFlyableAircraftId,
  vehicleStatus,
  type UnlockState,
} from "./progression";
const cameraModes = ["chase", "cockpit", "wing", "front"] as const;
const cameraLabels: Record<string, string> = {
  chase: "Chase",
  cockpit: "Cockpit",
  wing: "Left wing",
  front: "Front",
};
const initial = spawn(37.807, -122.475, 900, 90, 120);
const rotors = new RotorAnimator();

/** In-flight HUD layout from measured boxes (no hard-coded tops):
 * - data-actions-inline on <main>: the flight buttons fit in the header row
 *   between the brand and the status/account cluster (wide desktops);
 * - --touch-clear: room the on-screen touch controls take at the bottom, so
 *   the instrument panel sits right above them;
 * - --fa-b / --pa-b / --ph-b: bottoms of the phone button rows and compact
 *   HUD, so each phone row stacks under the one above whatever it wraps to. */
/** Per-frame attribute writes on <main> only when the value changes: every
 * write invalidates style for the whole app (lots of main[data-…] rules). */
function setMainAttr(v: C.Viewer, name: string, value: string) {
  const main = v.container.closest("main");
  if (main && main.getAttribute(name) !== value) main.setAttribute(name, value);
}

function layoutFlightHud(root: HTMLElement) {
  const main = document.querySelector("main");
  if (!main) return;
  const vis = (el: Element | null) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== "none" ? r : null;
  };
  const brand = vis(main.querySelector("header .brand"));
  const tr = vis(main.querySelector("header .top-right"));
  const fa = main.querySelector(".flight-actions");
  if (fa && brand && tr) {
    const kids = [...fa.children].filter((c) => vis(c));
    const need = kids.reduce((w, c) => w + (c as HTMLElement).offsetWidth, 0) + 6 * Math.max(0, kids.length - 1);
    const avail = tr.left - brand.right - 24;
    const inline = avail >= need ? "1" : "0";
    if (main.dataset.actionsInline !== inline) main.dataset.actionsInline = inline;
    root.style.setProperty("--brand-right", `${Math.round(brand.right)}px`);
  } else if (main.dataset.actionsInline !== "0") main.dataset.actionsInline = "0";
  const tc = vis(main.querySelector(".touch-controls"));
  root.style.setProperty("--touch-clear", tc ? `${Math.round(window.innerHeight - tc.top + 8)}px` : "0px");
  const fitPanel = (sel: string) => {
    const el = main.querySelector(sel) as HTMLElement | null;
    if (!el || !vis(el)) return 2;
    const natural = el.offsetWidth || 1;
    return (window.innerWidth - 16) / natural;
  };
  const fit = Math.min(2, fitPanel(".instruments"), fitPanel(".phone-hud"));
  root.style.setProperty("--gauge-fit", Math.max(0.55, fit).toFixed(3));
  const stick = vis(main.querySelector(".touch-controls .stick-group"));
  const power = vis(main.querySelector(".touch-controls .touch-power"));
  const landscapeGap = stick && power && window.innerWidth > window.innerHeight && window.innerHeight <= 520;
  root.style.setProperty("--chase-mid", landscapeGap ? `${Math.round((stick.right + power.left) / 2)}px` : "50%");
  const bottom = (sel: string, name: string) => {
    const r = vis(main.querySelector(sel));
    root.style.setProperty(name, r ? `${Math.round(r.bottom)}px` : "0px");
  };
  const panel = vis(main.querySelector(".ck-panel"));
  root.style.setProperty("--ck-panel-top", panel ? `${Math.round(panel.top)}px` : "72vh");
  // Sequential: each var moves the next row, so read after writing.
  bottom(".flight-actions", "--fa-b");
  bottom(".phone-actions", "--pa-b");
  bottom(".phone-hud", "--ph-b");
}
const gearAnim = new GearAnimator();
/** Shortest signed angle from a to b (radians). */
const angleDelta = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
flightAudio.installGestureUnlock();
(window as unknown as { __mfAudio?: () => string }).__mfAudio = () => flightAudio.state;
(window as unknown as { __mfAudioDebug?: () => unknown }).__mfAudioDebug = () => flightAudio.debug();
/** One-line key summary per aircraft, shown at flight start and in Help. */
function controlHint(a: { engine: string; id: string }): string {
  if (a.engine === "saucer")
    return "W / R / Space = Up · S / F = Down · A/D bank & turn · ↑↓ or +/− forward · B = Warp (Mach 1.2 / 4 / 10 / off) · J = Jump 1 mi (Shift+J = 10 mi)";
  if (a.engine === "rotor")
    return "R / + = Up (collective) · F / − = Down · H = hover · W/A/S/D cyclic · Q/E pedals";
  return "+ / − throttle · W/S or ↑↓ pitch · A/D or ←→ roll · Q/E rudder · B boost" + (hasRetractableGear(a.id) ? " · G gear up / down" : "");
}

function unlockStateFromEntitlement(state: EntitlementState | null): UnlockState {
  if (!state) return { flightTimeMs: 0, unlockedVehicles: [STARTER_AIRCRAFT_ID], allFleetPass: false };
  return {
    admin: state.isAdmin,
    flightTimeMs: state.flightTimeMs ?? state.trialUsedMs ?? 0,
    unlockedVehicles: state.unlockedVehicles,
    allFleetPass: Boolean(state.allFleetPass),
  };
}
const clerkPublishableKey = (
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || ""
).trim();

/** Hide the ellipsoid + fallback imagery while Google Photorealistic 3D Tiles
 *  are active so the base globe cannot draw through tile gaps (Cesium/Google guidance). */
function setFallbackGlobeVisible(v: C.Viewer, visible: boolean) {
  v.scene.globe.show = visible;
  v.scene.globe.depthTestAgainstTerrain = visible;
  const layers = v.imageryLayers;
  for (let i = 0; i < layers.length; i++) {
    const layer = layers.get(i);
    if (layer) layer.show = visible;
  }
}
const DEPARTURE_GRACE_MS = 5000;
const DEPARTURE_CLEARANCE_METERS = 150;
/** Reject heights that sit on/above the aircraft when the previous ground was
 *  much lower — that is the aircraft model or a coarse tileset shell, not terrain. */
function isPlausibleGroundHeight(
  height: number,
  aircraftAlt: number,
  previousGround: number,
) {
  if (!Number.isFinite(height)) return false;
  if (height >= aircraftAlt - 5 && height > previousGround + 20) return false;
  return true;
}
const GAUGE_SIZES = ["sm", "md", "lg", "xl"] as const;
type GaugeSize = (typeof GAUGE_SIZES)[number];
const GAUGE_SIZE_KEY = "maddflight-gauge-size";
function isGaugeSize(value: string | null): value is GaugeSize {
  return !!value && (GAUGE_SIZES as readonly string[]).includes(value);
}
function readGaugeSize(): GaugeSize {
  try {
    const value = localStorage.getItem(GAUGE_SIZE_KEY);
    if (isGaugeSize(value)) return value;
  } catch {}
  return "md";
}
function stepGaugeSize(current: GaugeSize, direction: 1 | -1): GaugeSize {
  const index = GAUGE_SIZES.indexOf(current);
  return GAUGE_SIZES[Math.max(0, Math.min(GAUGE_SIZES.length - 1, index + direction))];
}
function cycleGaugeSize(current: GaugeSize): GaugeSize {
  return GAUGE_SIZES[(GAUGE_SIZES.indexOf(current) + 1) % GAUGE_SIZES.length];
}
const presets = [
  ["San Francisco", 37.807, -122.475],
  ["New York", 40.705, -74.015],
  ["London", 51.505, -0.12],
  ["Dubai", 25.197, 55.274],
  ["Tokyo", 35.68, 139.76],
  ["Sydney", -33.856, 151.215],
] as const;
function App() {
  const host = useRef<HTMLDivElement>(null),
    viewer = useRef<C.Viewer | null>(null),
    flight = useRef<Flight>(initial),
    keys = useRef(new Set<string>()),
    touch = useRef<TouchAxes>({ pitch: 0, roll: 0, yaw: 0 }),
    camera = useRef("chase"),
    active = useRef(false),
    paused = useRef(false),
    ground = useRef(0),
    pending = useRef(false),
    tiles = useRef<C.Cesium3DTileset | null>(null),
    cameraZoom = useRef(1),
    orbit = useRef<CameraOrbit>({ yaw: 0, pitch: 0 }),
    orbitTarget = useRef<CameraOrbit>({ yaw: 0, pitch: 0 }),
    orbitInteractAt = useRef(0),
    cameraZoomTarget = useRef(1),
    heightExclude = useRef<object[]>([]),
    airborneSince = useRef(0),
    planeEntity = useRef<C.Entity | null>(null),
    destRef = useRef<Destination | null>(null),
    clickModeRef = useRef<"departure" | "destination">("departure"),
    apRef = useRef<AutopilotState>({
      engaged: false,
      holding: false,
      targetAlt: 0,
      targetSpeed: 0,
    }),
    aircraftRef = useRef(aircraftById(readAircraftId())),
    navRef = useRef<NavInfo | null>(null),
    snapCamera = useRef(false),
    jumpAt = useRef(0),
    teleportRef = useRef<(big: boolean) => void>(() => {}),
    gearToggleRef = useRef<() => void>(() => {}),
    gearBeepAt = useRef(0);
  const [f, setF] = useState(initial),
    [ready, setReady] = useState(false),
    [flying, setFlying] = useState(false),
    [pause, setPause] = useState(false),
    [cam, setCam] = useState("chase"),
    [status, setStatus] = useState("Free global scenery"),
    [query, setQuery] = useState(""),
    [results, setResults] = useState<
      { name: string; lat: number; lon: number }[]
    >([]),
    [searching, setSearching] = useState(false),
    [error, setError] = useState(""),
    [photo, setPhoto] = useState(false),
    [help, setHelp] = useState(false),
    [sonic, setSonic] = useState(false),
    [gearNotice, setGearNotice] = useState(""),
    [gearAnimStatus, setGearAnimStatus] = useState<"down" | "up" | "moving">("down"),
    [crash, setCrash] = useState<null | "render" | "context">(null),
    [startOnGround, setStartOnGround] = useState(false),
    [billingOpen, setBillingOpen] = useState(false),
    [billingMessage, setBillingMessage] = useState("");
  const [location, setLocation] = useState({
      lat: initial.lat,
      lon: initial.lon,
      name: "San Francisco Bay",
    }),
    [alt, setAlt] = useState(() => aircraftById(readAircraftId()).defaultAltFt),
    [heading, setHeading] = useState(90),
    [speed, setSpeed] = useState(() => aircraftById(readAircraftId()).defaultSpeedKt);
  const [touchVisible, setTouchVisible] = useState(
    () =>
      window.matchMedia("(any-pointer: coarse)").matches ||
      navigator.maxTouchPoints > 0,
  );
  const [googleKey, setGoogleKey] = useState("");
  const [googleSettings, setGoogleSettings] = useState(false);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [gaugesExpanded, setGaugesExpanded] = useState(false);
  const [gaugeSize, setGaugeSize] = useState<GaugeSize>(readGaugeSize);
  const [units, setUnitsState] = useState<UnitSystem>(readUnits);
  const setUnits = (u: UnitSystem) => {
    setUnitsState(u);
    saveUnits(u);
  };
  const [audioState, setAudioState] = useState(() => flightAudio.state);
  const [jumpFx, setJumpFx] = useState(0);
  const persistGaugeSize = (size: GaugeSize) => {
    setGaugeSize(size);
    try {
      localStorage.setItem(GAUGE_SIZE_KEY, size);
    } catch {}
  };
  const [aircraftId, setAircraftId] = useState(readAircraftId);
  const aircraft = aircraftById(aircraftId);
  aircraftRef.current = aircraft;
  const [destination, setDestination] = useState<Destination | null>(null);
  destRef.current = destination;
  const [destQuery, setDestQuery] = useState("");
  const [recentAirports, setRecentAirports] = useState<string[]>(() => readRecent());
  const [depIata, setDepIata] = useState("");
  const [depMatches, setDepMatches] = useState<Destination[]>([]);
  const [destResults, setDestResults] = useState<Destination[]>([]);
  const [clickMode, setClickMode] = useState<"departure" | "destination">(
    "departure",
  );
  clickModeRef.current = clickMode;
  const [apMode, setApMode] = useState<"off" | "nav" | "hold">("off");
  const [nav, setNav] = useState<NavInfo | null>(null);
  const [muted, setMuted] = useState(() => flightAudio.muted);
  useEffect(
    () =>
      flightAudio.subscribe(() => {
        setAudioState(flightAudio.state);
        setMuted(flightAudio.muted);
      }),
    [],
  );
  const [credits, setCredits] = useState(false);
  const [flightMenu, setFlightMenu] = useState(false);
  const [flightHint, setFlightHint] = useState(false);
  const [unlockToast, setUnlockToast] = useState("");
  const [unlockBusy, setUnlockBusy] = useState("");
  const [unlockError, setUnlockError] = useState("");
  const [paywall, setPaywall] = useState(false);
  // Reopen the sign-in box when Clerk returns to one of its hash steps
  // (Google OAuth return, email verification, etc.); otherwise nothing is
  // mounted to finish the flow.
  const [authOpen, setAuthOpen] = useState(() => isClerkHashRoute());
  const closeAuth = () => {
    setAuthOpen(false);
    clearClerkHash();
  };
  useEffect(() => {
    const onHash = () => {
      if (isClerkHashRoute()) setAuthOpen(true);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const invertPitch = useRef(readInvertPitch());
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingError, setBillingError] = useState("");
  const [trialMs, setTrialMs] = useState<number | null>(null);
  const [priceIds, setPriceIds] = useState({ month: "", year: "" });
  const { isLoaded: authLoaded, isSignedIn, getToken } = useAuth();
  useEffect(() => {
    if (isSignedIn && isClerkHashRoute()) clearClerkHash();
  }, [isSignedIn]);
  const entitlement = useEntitlement();
  const [orientationHint, setOrientationHint] = useState(
    "Rotate your phone for a wider view.",
  );
  // Rotate hint: auto-hides 5 s into each flight; ✕ hides it right away.
  const [rotateHidden, setRotateHidden] = useState(false);
  useEffect(() => {
    if (!flying) return;
    setRotateHidden(false);
    const timer = window.setTimeout(() => setRotateHidden(true), 5000);
    return () => window.clearTimeout(timer);
  }, [flying]);
  useEffect(() => {
    if (!flying) return;
    document.documentElement.classList.add("in-flight");
    const preventPagePan = (event: TouchEvent) => {
      if (
        !(event.target as HTMLElement)?.closest(
          "input,select,.help,.google-settings,.credits,.paywall",
        )
      )
        event.preventDefault();
    };
    document.addEventListener("touchmove", preventPagePan, { passive: false });
    return () => {
      document.documentElement.classList.remove("in-flight");
      document.removeEventListener("touchmove", preventPagePan);
    };
  }, [flying]);
  async function requestLandscape() {
    try {
      if (
        !document.fullscreenElement &&
        document.documentElement.requestFullscreen
      )
        await document.documentElement.requestFullscreen();
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (value: string) => Promise<void>;
      };
      if (orientation?.lock) {
        await orientation.lock("landscape");
        setOrientationHint("Landscape requested. Rotate your phone if needed.");
      } else
        setOrientationHint(
          "Rotate your phone sideways; this browser cannot lock orientation.",
        );
    } catch {
      setOrientationHint(
        "Rotate your phone sideways; this browser cannot lock orientation.",
      );
    }
  }
  const selected = useRef(location);
  selected.current = location;
  const lastSearch = useRef(0);
  useEffect(() => {
    if (!host.current) return;
    C.Ion.defaultAccessToken = import.meta.env.VITE_CESIUM_ION_TOKEN || "";
    const v = new C.Viewer(host.current, {
      baseLayer: false,
      terrainProvider: new C.EllipsoidTerrainProvider(),
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      shouldAnimate: true,
      // We show our own friendly recover screen instead of Cesium's panel.
      showRenderLoopErrors: false,
    });
    viewer.current = v;
    // Memory: render at CSS-pixel resolution (never the 3× retina buffer) and
    // keep fewer globe tiles on phones.
    v.useBrowserRecommendedResolution = true;
    v.resolutionScale = 1;
    v.scene.globe.tileCacheSize = TILE_BUDGET.globeTileCacheSize;
    v.scene.globe.preloadSiblings = false;
    v.scene.renderError.addEventListener((_s: unknown, err: unknown) => {
      recordError(err);
      setCrash("render");
    });
    const canvasEl = v.scene.canvas;
    const contextLost = (e: Event) => {
      e.preventDefault();
      recordError("webglcontextlost");
      setCrash("context");
    };
    canvasEl.addEventListener("webglcontextlost", contextLost, false);
    (host.current as HTMLDivElement & { __viewer?: C.Viewer }).__viewer = v;
    C.TileMapServiceImageryProvider.fromUrl(
      C.buildModuleUrl("Assets/Textures/NaturalEarthII"),
    ).then((provider) => {
      if (v.isDestroyed()) return;
      const layer = v.imageryLayers.addImageryProvider(provider, 0);
      layer.show = v.scene.globe.show;
    });
    v.imageryLayers.addImageryProvider(
      new C.OpenStreetMapImageryProvider({
        url: "https://tile.openstreetmap.org/",
        credit: new C.Credit("© OpenStreetMap contributors", true),
      }),
    );
    v.scene.globe.depthTestAgainstTerrain = true;
    v.scene.globe.baseColor = C.Color.fromCssColorString("#244453");
    v.camera.setView({
      destination: C.Cartesian3.fromDegrees(initial.lon, initial.lat, 45000),
      orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
    });
    if (import.meta.env.VITE_CESIUM_ION_TOKEN)
      C.createWorldTerrainAsync()
        .then((t) => {
          if (!v.isDestroyed()) v.terrainProvider = t;
        })
        .catch(() => setStatus("Terrain unavailable · ellipsoid fallback"));
    const position = new C.CallbackPositionProperty(
      () =>
        C.Cartesian3.fromDegrees(
          flight.current.lon,
          flight.current.lat,
          flight.current.alt,
        ),
      false,
    );
    const plane = v.entities.add({
      position,
      orientation: new C.CallbackProperty(() => {
        const a = flight.current;
        const spec = aircraftRef.current;
        return modelOrientation(
          C.Cartesian3.fromDegrees(a.lon, a.lat, a.alt),
          a.heading,
          a.pitch,
          a.roll,
          spec.modelFix,
        );
      }, false),
      model: {
        uri: aircraftRef.current.uri,
        minimumPixelSize: 80,
        maximumScale: 1,
        nodeTransformations: rotors.nodeTransformations(() => aircraftRef.current, gearAnim),
      },
      show: false,
    });
    planeEntity.current = plane;
    const marker = v.entities.add({
      position: new C.CallbackPositionProperty(
        () =>
          C.Cartesian3.fromDegrees(selected.current.lon, selected.current.lat),
        false,
      ),
      point: {
        pixelSize: 12,
        color: C.Color.CYAN,
        outlineColor: C.Color.WHITE,
        outlineWidth: 2,
        heightReference: C.HeightReference.CLAMP_TO_GROUND,
      },
    });
    const destMarker = v.entities.add({
      position: new C.CallbackPositionProperty(() => {
        const dest = destRef.current;
        return dest
          ? C.Cartesian3.fromDegrees(dest.lon, dest.lat)
          : undefined;
      }, false),
      point: {
        pixelSize: 13,
        color: C.Color.fromCssColorString("#f3c14a"),
        outlineColor: C.Color.WHITE,
        outlineWidth: 2,
        heightReference: C.HeightReference.CLAMP_TO_GROUND,
      },
      label: {
        text: new C.CallbackProperty(() => {
          const dest = destRef.current;
          return dest ? dest.iata || dest.name : "";
        }, false),
        font: "12px sans-serif",
        fillColor: C.Color.WHITE,
        outlineColor: C.Color.BLACK,
        outlineWidth: 3,
        style: C.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new C.Cartesian2(0, -18),
        heightReference: C.HeightReference.CLAMP_TO_GROUND,
        show: new C.CallbackProperty(() => !!destRef.current, false),
      },
      show: true,
    });
    const destLine = v.entities.add({
      polyline: {
        positions: new C.CallbackProperty(() => {
          const dest = destRef.current;
          if (!dest) return [];
          const from = active.current ? flight.current : selected.current;
          const alt = active.current ? flight.current.alt : 2500;
          return greatCirclePositions(from.lat, from.lon, alt, dest).map((pt) =>
            C.Cartesian3.fromDegrees(pt.lon, pt.lat, pt.alt),
          );
        }, false),
        width: 3,
        material: C.Color.fromCssColorString("#a4f4be").withAlpha(0.8),
        arcType: C.ArcType.NONE,
        clampToGround: false,
      },
    });
    heightExclude.current = [plane, marker, destMarker, destLine];
    const pickLocation = (position: C.Cartesian2) => {
      let p: C.Cartesian3 | undefined;
      if (tiles.current && v.scene.pickPositionSupported)
        p = v.scene.pickPosition(position);
      if (!p) {
        const ray = v.camera.getPickRay(position);
        if (ray && v.scene.globe.show) p = v.scene.globe.pick(ray, v.scene);
        else if (ray)
          p =
            v.camera.pickEllipsoid(position, v.scene.globe.ellipsoid) ||
            undefined;
      }
      if (!p) return null;
      const c = C.Cartographic.fromCartesian(p);
      return {
        lat: C.Math.toDegrees(c.latitude),
        lon: C.Math.toDegrees(c.longitude),
      };
    };
    const click = new C.ScreenSpaceEventHandler(v.scene.canvas);
    const applyMapPick = (
      position: C.Cartesian2,
      mode: "departure" | "destination",
    ) => {
      if (active.current) return;
      const picked = pickLocation(position);
      if (!picked) return;
      if (mode === "destination") {
        setDestination({
          name: "Map point",
          city: "Custom",
          icao: "",
          iata: "",
          lat: picked.lat,
          lon: picked.lon,
        });
        return;
      }
      setDepIata("");
      setLocation({
        lat: picked.lat,
        lon: picked.lon,
        name: "Custom departure",
      });
    };
    click.setInputAction((e: { position: C.Cartesian2 }) => {
      applyMapPick(e.position, clickModeRef.current);
    }, C.ScreenSpaceEventType.LEFT_CLICK);
    click.setInputAction((e: { position: C.Cartesian2 }) => {
      applyMapPick(e.position, "destination");
    }, C.ScreenSpaceEventType.RIGHT_CLICK);
    teleportRef.current = (big: boolean) => {
      if (!active.current || paused.current || flight.current.crashed) return;
      if (aircraftRef.current.engine !== "saucer") return;
      const now = performance.now();
      if (now - jumpAt.current < JUMP_COOLDOWN_MS) return;
      jumpAt.current = now;
      const from = flight.current;
      const groundAt = (lat: number, lon: number) => {
        const h = v.scene.globe.getHeight(C.Cartographic.fromDegrees(lon, lat));
        // Unknown terrain at the landing point: never go below today's ground.
        return Number.isFinite(h) ? (h as number) : ground.current;
      };
      const to = teleportJump(from, big ? BIG_JUMP_M : JUMP_M, groundAt, JUMP_GROUND_MARGIN_M, saucerJumpPitch(from));
      flight.current = to;
      ground.current = Math.min(ground.current, to.alt - JUMP_GROUND_MARGIN_M);
      apRef.current = disengageAutopilot(apRef.current);
      snapCamera.current = true;
      (window as unknown as { __mfLastJump?: unknown }).__mfLastJump = {
        from: { lat: from.lat, lon: from.lon, alt: from.alt },
        to: { lat: to.lat, lon: to.lon, alt: to.alt },
        at: now,
      };
      setJumpFx((n) => n + 1);
      setF({ ...to });
      flightAudio.zap(big);
      // Refine: sample detailed terrain / 3D tiles at the landing point and
      // lift out if the jump ended inside a hill or building. Debounced, so
      // holding Jump does not force full-detail tiles at every hop.
      window.clearTimeout(refineTimer);
      refineTimer = window.setTimeout(() => refineJump(to), 450);
    };
    let refineTimer = 0;
    // Ground height from the Google tiles already loaded, on the CPU
    // (ray vs. the selected tiles' triangles). scene.sampleHeight /
    // sampleHeightMostDetailed render an offscreen pick pass and block on
    // readPixels — measured 6–8 s main-thread stalls per call in the
    // software-GL profile, the in-flight "loading" hitches.
    const syncTileHeight = (cart: C.Cartographic): (C.Cartographic | undefined)[] => {
      try {
        const t3d = tiles.current;
        const h = t3d ? t3d.getHeight(cart, v.scene) : undefined;
        return Number.isFinite(h) ? [C.Cartographic.fromRadians(cart.longitude, cart.latitude, h)] : [];
      } catch {
        return [];
      }
    };
    const refineJump = (to: Flight) => {
      if (v.isDestroyed() || !active.current) return;
      const warpingNow = (flight.current.warp ?? 0) > 0;
      const cart = C.Cartographic.fromDegrees(to.lon, to.lat);
      const terrain = v.terrainProvider.availability
        ? C.sampleTerrainMostDetailed(v.terrainProvider, [cart]).catch(() => [cart])
        : Promise.resolve([] as C.Cartographic[]);
      const tileH =
        tiles.current && v.scene.sampleHeightSupported
          ? warpingNow
            ? Promise.resolve(syncTileHeight(cart))
            : v.scene.sampleHeightMostDetailed([cart], heightExclude.current).catch(() => [])
          : Promise.resolve([] as (C.Cartographic | undefined)[]);
      void Promise.all([terrain, tileH]).then(([tp, hp]) => {
        const c = flight.current;
        if (Math.abs(c.lat - to.lat) > 0.02 || Math.abs(c.lon - to.lon) > 0.02) return;
        const hs = [tp[0]?.height, hp[0]?.height].filter((x): x is number => Number.isFinite(x));
        if (!hs.length) return;
        const g = Math.max(...hs);
        ground.current = g;
        if (c.alt < g + JUMP_GROUND_MARGIN_M)
          flight.current = { ...c, alt: g + JUMP_GROUND_MARGIN_M, crashed: false, onGround: false };
      });
    };
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches("input,select,textarea,button"))
        return;
      const k = e.key.toLowerCase();
      if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k))
        e.preventDefault();
      keys.current.add(k);
      if (k === "pageup" || k === "pagedown") {
        e.preventDefault();
        if (!active.current) {
          const height = v.camera.positionCartographic.height;
          const amount = Math.max(80, Math.abs(height) * 0.12);
          if (k === "pageup") v.camera.zoomIn(amount);
          else v.camera.zoomOut(amount);
        } else {
          cameraZoomTarget.current = zoomAfterStep(
            cameraZoomTarget.current,
            k === "pageup" ? -1 : 1,
          );
        }
        return;
      }
      if (k === "j" && aircraftRef.current.engine === "saucer") {
        // Jump warp (teleport); holding J repeats (cooldown-limited), even
        // where the OS has key auto-repeat turned off.
        teleportRef.current(e.shiftKey);
        if (!e.repeat) {
          const big = e.shiftKey;
          const timer = window.setInterval(() => {
            if (!keys.current.has("j") || !active.current) return window.clearInterval(timer);
            teleportRef.current(big);
          }, JUMP_COOLDOWN_MS + 20);
        }
        return;
      }
      if (e.repeat) return;
      if (k === "g" && active.current && hasRetractableGear(aircraftRef.current.id)) {
        e.preventDefault();
        gearToggleRef.current();
        return;
      }
      if (k === "c") {
        camera.current =
          cameraModes[
            (cameraModes.indexOf(
              camera.current as (typeof cameraModes)[number],
            ) +
              1) %
              cameraModes.length
          ];
        setCam(camera.current);
      }
      if (k === "b") {
        if (aircraftRef.current.engine === "saucer") {
          const warp = cycleWarp(flight.current.warp ?? 0, e.shiftKey);
          flight.current = { ...flight.current, warp, boost: warp > 0 };
        } else {
          flight.current = { ...flight.current, boost: !flight.current.boost };
        }
        setF({ ...flight.current });
      }
      if (k === "h" && active.current && aircraftRef.current.engine === "saucer") {
        flight.current = { ...flight.current, throttle: 0, vn: 0, ve: 0, vs: 0, speed: 0 };
        setF({ ...flight.current });
      } else if (k === "h" && active.current) {
        const rotor = rotorParams(aircraftRef.current);
        if (rotor && !flight.current.crashed) {
          flight.current = {
            ...flight.current,
            throttle: hoverTrimCollective(flight.current, ground.current, rotor),
          };
          setF({ ...flight.current });
        }
      }
      if (k === "p") {
        paused.current = !paused.current;
        setPause(paused.current);
      }
      if (k === "i") {
        invertPitch.current = !invertPitch.current;
        try {
          localStorage.setItem(INVERT_KEY, invertPitch.current ? "1" : "0");
        } catch {}
        setError(
          invertPitch.current
            ? "Pitch inverted: ↑ / W now raises the nose (arcade style). Press I to switch back."
            : "Pitch normal: ↓ / S raises the nose (flight-sim style). Press I to invert.",
        );
      }
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase());
    const blur = () => keys.current.clear();
    const scrollableZoomTarget = (target: EventTarget | null) =>
      Boolean(
        (target as HTMLElement | null)?.closest?.(
          "input,select,textarea,.help,.google-settings,.dispatch,.places,.results",
        ),
      );
    const wheel = (event: WheelEvent) => {
      if (scrollableZoomTarget(event.target)) return;
      event.preventDefault();
      if (!active.current) return;
      cameraZoomTarget.current = zoomAfterWheel(
        cameraZoomTarget.current,
        event.deltaY,
        event.deltaMode,
      );
    };
    const contextMenu = (event: Event) => {
      if ((event.target as HTMLElement)?.closest?.(".globe"))
        event.preventDefault();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    window.addEventListener("wheel", wheel, { passive: false });
    host.current.addEventListener("contextmenu", contextMenu);
    // Mouse / touch orbit, only on the 3D canvas and only while flying an
    // exterior view: drag orbits, pinch zooms, double-click (or double-tap)
    // resets to the default view. UI controls and flight keys are untouched.
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    let lastTap = 0;
    const orbitEnabled = () => active.current && camera.current !== "cockpit";
    const resetOrbit = () => {
      orbitTarget.current = { yaw: 0, pitch: 0 };
      cameraZoomTarget.current = 1;
      orbitInteractAt.current = 0;
    };
    const pointerDown = (e: PointerEvent) => {
      if (!orbitEnabled()) return;
      const canvas = host.current?.querySelector("canvas") ?? null;
      if (
        e.target instanceof Node &&
        host.current &&
        !host.current.contains(e.target)
      )
        return;
      const hit =
        typeof document.elementFromPoint === "function"
          ? document.elementFromPoint(e.clientX, e.clientY)
          : null;
      if (
        !canStartCameraOrbit({
          target: e.target,
          clientX: e.clientX,
          clientY: e.clientY,
          canvas,
          hit,
          overControl: pointOverFlightControl(e.clientX, e.clientY),
        })
      )
        return;
      if (e.pointerType !== "mouse") {
        const now = performance.now();
        if (pointers.size === 0 && now - lastTap < 300) resetOrbit();
        lastTap = now;
      } else if (e.button !== 0) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      (e.target as Element).setPointerCapture?.(e.pointerId);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
      orbitInteractAt.current = performance.now();
      e.preventDefault();
    };
    const pointerMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev || !orbitEnabled()) return;
      const next = { x: e.clientX, y: e.clientY };
      pointers.set(e.pointerId, next);
      orbitInteractAt.current = performance.now();
      if (pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && d > 0)
          cameraZoomTarget.current = clampCameraZoom(cameraZoomTarget.current * (pinch / d));
        pinch = d;
        return;
      }
      orbitTarget.current = orbitAfterDrag(
        orbitTarget.current,
        camera.current as ExteriorCameraMode,
        next.x - prev.x,
        next.y - prev.y,
      );
    };
    const pointerUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = 0;
    };
    const dblClick = (e: MouseEvent) => {
      if (!orbitEnabled() || !(e.target instanceof HTMLCanvasElement)) return;
      resetOrbit();
    };
    const hostEl = host.current;
    hostEl.addEventListener("pointerdown", pointerDown);
    window.addEventListener("pointermove", pointerMove);
    window.addEventListener("pointerup", pointerUp);
    window.addEventListener("pointercancel", pointerUp);
    hostEl.addEventListener("dblclick", dblClick);
    let last = performance.now(),
      ui = 0,
      lastMach = 0,
      terrainTime = 0,
      accumulator = 0;
    let previousCamera: ExteriorCameraPose | undefined;
    const tick = () => {
      const now = performance.now(),
        // Up to 0.25 s per frame so slow phones (low fps over 3D tiles at
        // Mach 10) still fly in real time instead of slow motion.
        dt = Math.min((now - last) / 1000, 0.25);
      last = now;
      plane.show = active.current && camera.current !== "cockpit";
      rotors.update(aircraftRef.current, flight.current, dt, active.current && !paused.current);
      {
        const fc = flight.current;
        const up = Boolean(fc.gearUp);
        // Touchdown forced the gear down (or a ground start): no fold-down
        // animation while sitting on the wheels.
        if (fc.onGround && !up && gearAnim.pos > 0) gearAnim.reset(aircraftRef.current.id, false);
        gearAnim.update(aircraftRef.current.id, up, active.current && !paused.current ? dt : 0);
        (window as unknown as { __mfGear?: unknown }).__mfGear = {
          aircraft: aircraftRef.current.id,
          retractable: hasRetractableGear(aircraftRef.current.id),
          up,
          pos: gearAnim.pos,
          status: gearAnim.status(up),
        };
      }
      if (active.current) rotors.check(v.scene, aircraftRef.current);
      (window as unknown as { __mfRotors?: unknown }).__mfRotors = {
        matched: rotors.matched,
        rpm: rotors.rpm,
        angles: Object.fromEntries(
          (ROTOR_PARTS[aircraftRef.current.id] ?? []).map((p) => [p.node, rotors.angle(p.node)]),
        ),
      };
      v.scene.screenSpaceCameraController.enableInputs = !active.current;
      v.scene.screenSpaceCameraController.enableZoom = true;
      v.scene.screenSpaceCameraController.enableCollisionDetection =
        !active.current;
      marker.show = !active.current;
      if (!active.current) {
        previousCamera = undefined;
        accumulator = 0;
        return;
      }
      const a = flight.current;
      const cart = C.Cartographic.fromDegrees(a.lon, a.lat);
      // When Google 3D is active the globe is hidden, so do not sample it
      // (or the synchronous tileset height, which can hit a coarse LOD).
      // Launch refine + the periodic sampleHeightMostDetailed path below
      // provide ground height from the detailed tiles.
      if (!tiles.current || !v.scene.sampleHeightSupported) {
        const h = v.scene.globe.getHeight(cart);
        if (h !== undefined) ground.current = h;
      }
      const warping = (a.warp ?? 0) > 0;
      if (now - terrainTime > (warping ? 600 : 2000) && !pending.current) {
        terrainTime = now;
        pending.current = true;
        const sampledLat = a.lat,
          sampledLon = a.lon;
        const terrain = v.terrainProvider.availability
          ? C.sampleTerrainMostDetailed(v.terrainProvider, [cart])
          : Promise.resolve([cart]);
        // Read heights from the tiles already loaded (CPU, syncTileHeight)
        // instead of sampleHeightMostDetailed: that forces max-detail tiles
        // under the aircraft and an offscreen pick render + readPixels stall
        // every 2 s. Loaded tiles under a low aircraft are already the
        // detailed ones; launch / jump still refine with MostDetailed once.
        const tileHeight =
          tiles.current
            ? Promise.resolve(syncTileHeight(cart))
            : Promise.resolve([] as (C.Cartographic | undefined)[]);
        Promise.all([terrain, tileHeight])
          .then(([points, tilePoints]) => {
            if (
              Math.abs(flight.current.lat - sampledLat) < (warping ? 0.5 : 0.02) &&
              Math.abs(flight.current.lon - sampledLon) < (warping ? 0.5 : 0.02)
            ) {
              const terrainH = points[0]?.height;
              const tileH = tilePoints[0]?.height;
              const candidate = Number.isFinite(tileH)
                ? (tileH as number)
                : Number.isFinite(terrainH)
                  ? (terrainH as number)
                  : undefined;
              if (
                candidate === undefined ||
                !isPlausibleGroundHeight(
                  candidate,
                  flight.current.alt,
                  ground.current,
                )
              )
                return;
              ground.current = candidate;
              if (
                performance.now() - airborneSince.current < DEPARTURE_GRACE_MS &&
                !flight.current.onGround &&
                flight.current.alt <= candidate + 3
              ) {
                flight.current = {
                  ...flight.current,
                  alt: Math.max(
                    flight.current.alt,
                    candidate + DEPARTURE_CLEARANCE_METERS,
                  ),
                  crashed: false,
                };
              }
            }
          })
          .catch(() => {})
          .finally(() => (pending.current = false));
      }
      const keyboard = keyboardControls(keys.current, aircraftRef.current.engine === "saucer" ? "saucer" : undefined);
      const perf = aircraftRef.current.performance;
      const dest = destRef.current;
      const pilot: {
        pitch: number;
        roll: number;
        yaw: number;
        throttle: number;
        brake?: number;
        vertical?: number;
        forward?: number;
      } = aircraftRef.current.engine === "saucer" ? {
        // Saucer: W / stick UP = go up, S / stick DOWN = go down.
        pitch: 0,
        roll: clamp(keyboard.roll + touch.current.roll, -1, 1),
        yaw: clamp(keyboard.yaw + touch.current.yaw, -1, 1),
        throttle: keyboard.throttle,
        vertical: clamp((keyboard.vertical ?? 0) - touch.current.pitch, -1, 1),
        forward: keyboard.forward,
        brake: 0,
      } : {
        pitch: clamp(
          (invertPitch.current ? -keyboard.pitch : keyboard.pitch) + touch.current.pitch,
          -1,
          1,
        ),
        roll: clamp(keyboard.roll + touch.current.roll, -1, 1),
        yaw: clamp(keyboard.yaw + touch.current.yaw, -1, 1),
        throttle: keyboard.throttle,
        brake: keyboard.brake,
      };
      let controls = pilot;
      if (apRef.current.engaged && dest) {
        if (isManualInput(pilot)) {
          apRef.current = disengageAutopilot(apRef.current);
        } else {
          const result = aircraftAutopilot(
            aircraftRef.current,
            flight.current,
            dest,
            apRef.current,
            ground.current,
          );
          apRef.current = result.state;
          controls = result.controls;
          navRef.current = result.nav;
        }
      } else if (dest) {
        navRef.current = navTo(flight.current, dest, false);
      } else {
        navRef.current = null;
      }
      const inGrace =
        now - airborneSince.current < DEPARTURE_GRACE_MS;
      if (
        inGrace &&
        !flight.current.crashed &&
        !flight.current.onGround &&
        flight.current.alt <= ground.current + 3
      ) {
        flight.current = {
          ...flight.current,
          alt: Math.max(
            flight.current.alt,
            ground.current + DEPARTURE_CLEARANCE_METERS,
          ),
          crashed: false,
        };
      }
      if (!paused.current) {
        // Fixed-count substeps (<= 1/120 s) that sum to this frame's dt, so
        // per-frame motion is proportional to real time (no 2-vs-3-step
        // judder that strobes the scenery at Mach speeds).
        const steps = Math.max(1, Math.ceil(dt * 120 - 1e-6));
        const h = dt / steps;
        accumulator = 0;
        for (let i = 0; i < steps; i++) {
          flight.current = stepAircraft(
            aircraftRef.current,
            flight.current,
            controls,
            h,
            ground.current,
          );
          if (inGrace && flight.current.crashed) {
            flight.current = {
              ...flight.current,
              crashed: false,
              alt: Math.max(
                flight.current.alt,
                ground.current + DEPARTURE_CLEARANCE_METERS,
              ),
            };
          }
        }
      } else accumulator = 0;
      if (
        flight.current.gearUp &&
        shouldAutoExtend(flight.current, flight.current.alt - ground.current, aircraftRef.current.performance.stallSpeed)
      ) {
        flight.current = { ...flight.current, gearUp: false };
        setGearNotice("GEAR AUTO-EXTENDED");
        flightAudio.gearClunk();
      }
      // Viewer evaluates entity callbacks before this listener. Render camera
      // from that same pre-step pose so fast motion cannot outrun the model.
      const b = a;
      if (camera.current !== "cockpit") {
        const aspect =
          v.scene.canvas.clientWidth / Math.max(1, v.scene.canvas.clientHeight);
        // Ease back to the default view ~3 s after the last drag.
        if (
          orbitInteractAt.current &&
          performance.now() - orbitInteractAt.current > 3000 &&
          pointers.size === 0
        ) {
          const k = Math.exp(-dt / 0.8);
          orbitTarget.current = {
            yaw: orbitTarget.current.yaw * k,
            pitch: orbitTarget.current.pitch * k,
          };
        }
        const oa = 1 - Math.exp(-dt / 0.08);
        orbit.current = {
          yaw: orbit.current.yaw + angleDelta(orbit.current.yaw, orbitTarget.current.yaw) * oa,
          pitch: orbit.current.pitch + (orbitTarget.current.pitch - orbit.current.pitch) * oa,
        };
        const desired = computeExteriorCamera(
          { ...b, mode: camera.current as ExteriorCameraMode },
          aspect,
          aircraftRef.current.radiusMeters,
          orbit.current,
        );
        setMainAttr(
          v,
          "data-camera-orbit",
          `${orbit.current.yaw.toFixed(3)},${orbit.current.pitch.toFixed(3)}`,
        );
        if (snapCamera.current) {
          // Teleport: no lerp lag behind the saucer.
          previousCamera = undefined;
          snapCamera.current = false;
        }
        previousCamera = smoothExteriorCamera(previousCamera, desired, dt);
        const zoomAlpha = 1 - Math.exp(-dt / 0.18);
        cameraZoom.current +=
          (cameraZoomTarget.current - cameraZoom.current) * zoomAlpha;
        const view = applyCameraZoom(previousCamera, cameraZoom.current);
        setMainAttr(v, "data-camera-zoom", cameraZoom.current.toFixed(3));
        v.camera.setView({
          destination: view.destination,
          orientation: {
            direction: view.direction,
            up: view.up,
          },
        });
      } else {
        previousCamera = undefined;
        // First-person view from the pilot seat, built from the same body
        // axes as the model so the view always matches the aircraft attitude.
        const origin = C.Cartesian3.fromDegrees(b.lon, b.lat, b.alt);
        const body = C.Matrix3.fromQuaternion(
          modelOrientation(origin, b.heading, b.pitch, b.roll),
        );
        const [ex, ey, ez] = aircraftRef.current.eye;
        const eye = C.Matrix3.multiplyByVector(
          body,
          new C.Cartesian3(ex, ey, ez),
          new C.Cartesian3(),
        );
        v.camera.setView({
          destination: C.Cartesian3.add(origin, eye, new C.Cartesian3()),
          orientation: {
            direction: C.Matrix3.multiplyByVector(body, C.Cartesian3.UNIT_X, new C.Cartesian3()),
            up: C.Matrix3.multiplyByVector(body, C.Cartesian3.UNIT_Z, new C.Cartesian3()),
          },
        });
      }
      const frustum = v.camera.frustum as { fov?: number };
      if (typeof frustum.fov === "number") {
        const base = Math.PI / 3;
        // Quick FOV punch for ~200 ms after a teleport jump.
        const since = performance.now() - jumpAt.current;
        const punch = jumpAt.current && since < 220 ? 0.3 * (1 - since / 220) : 0;
        const stretch = 1 + (flight.current.warp ?? 0) * 0.06 + punch;
        // Frame-rate independent easing; skip sub-visible changes so the
        // projection is not rebuilt every frame once settled.
        const target = base * stretch;
        const diff = target - frustum.fov;
        if (Math.abs(diff) > 1e-4) frustum.fov += diff * (1 - Math.exp(-dt / (punch ? 0.06 : 0.45)));
      }
      // Google 3D tiles at warp speed: coarser detail so Mach 10 does not
      // stream (and cache) full-detail cities faster than a phone can hold.
      const t3d = tiles.current;
      if (t3d) {
        const w = flight.current.warp ?? 0;
        const sse = flightScreenSpaceError(
          TILE_BUDGET.maximumScreenSpaceError,
          active.current ? flightSpeed3d(flight.current) : 0,
          w,
        );
        if (t3d.maximumScreenSpaceError !== sse) t3d.maximumScreenSpaceError = sse;
      }
      const machNow = machNumber(flight.current);
      if (active.current && lastMach < 1 && machNow >= 1) setSonic(true);
      lastMach = active.current ? machNow : 0;
      if (now - ui > 100) {
        setF({ ...flight.current });
        setGearAnimStatus(gearAnim.status(Boolean(flight.current.gearUp)));
        if (
          gearWarning(flight.current, flight.current.alt - ground.current) &&
          now - gearBeepAt.current > 1500
        ) {
          gearBeepAt.current = now;
          flightAudio.gearWarning();
        }
        setNav(navRef.current);
        const ap = apRef.current;
        setApMode(ap.engaged ? (ap.holding ? "hold" : "nav") : "off");
        flightAudio.update({
          flying: active.current,
          crashed: flight.current.crashed,
          stall: flight.current.stall && !isHoverCapable(aircraftRef.current),
          throttle: flight.current.throttle,
          speed: flight.current.speed,
          speedMs: flightSpeed3d(flight.current),
          warp: flight.current.warp ?? 0,
          boost: flight.current.boost,
          engine: aircraftRef.current.engine,
          afterburner:
            (aircraftRef.current.id === "fighter" ||
              aircraftRef.current.id === "sr71" ||
              aircraftRef.current.id === "shuttle") &&
            (flight.current.throttle > 0.85 || flight.current.boost),
        });
        ui = now;
      }
    };
    v.clock.onTick.addEventListener(tick);
    setReady(true);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
      window.removeEventListener("wheel", wheel);
      host.current?.removeEventListener("contextmenu", contextMenu);
      hostEl.removeEventListener("pointerdown", pointerDown);
      window.removeEventListener("pointermove", pointerMove);
      window.removeEventListener("pointerup", pointerUp);
      window.removeEventListener("pointercancel", pointerUp);
      hostEl.removeEventListener("dblclick", dblClick);
      canvasEl.removeEventListener("webglcontextlost", contextLost, false);
      window.clearTimeout(refineTimer);
      click.destroy();
      planeEntity.current = null;
      if (host.current)
        delete (host.current as HTMLDivElement & { __viewer?: C.Viewer }).__viewer;
      heightExclude.current = [];
      v.destroy();
      viewer.current = null;
    };
  }, []);
  const locate = (lat: number, lon: number, name: string) => {
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      Math.abs(lat) > 89.9 ||
      Math.abs(lon) > 180
    ) {
      setError("Use latitude −89.9…89.9 and longitude −180…180.");
      return;
    }
    setError("");
    setDepIata("");
    setLocation({ lat, lon, name });
    viewer.current?.camera.flyTo({
      destination: C.Cartesian3.fromDegrees(lon, lat, 35000),
      duration: 1.2,
      orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
    });
    setResults([]);
  };
  const pickDeparture = (r: Destination) => {
    locate(r.lat, r.lon, formatAirport(r));
    setDepIata(r.iata);
    setQuery("");
    setDepMatches([]);
    setRecentAirports((list) => pushRecent(r.iata, list));
  };
  const pickDestination = (r: Destination) => {
    setDestination(r);
    setDestQuery(r.iata ? `${r.iata} ${r.city}` : r.name);
    setDestResults([]);
    if (r.iata) setRecentAirports((list) => pushRecent(r.iata, list));
  };
  const swapRoute = () => {
    if (!destination) return;
    const dep = location;
    const depAirport = AIRPORTS.find((a) => a.iata === depIata);
    const nextDest: Destination = depAirport ?? {
      name: dep.name,
      city: dep.name,
      icao: "",
      iata: "",
      lat: dep.lat,
      lon: dep.lon,
    };
    const d = destination;
    locate(d.lat, d.lon, d.iata ? formatAirport(d) : d.name);
    setDepIata(d.iata || "");
    setDestination(nextDest);
    setDestQuery(nextDest.iata ? `${nextDest.iata} ${nextDest.city}` : nextDest.name);
  };
  async function search() {
    const pair = query.split(",").map(Number);
    if (
      pair.length === 2 &&
      query.includes(",") &&
      pair.every(Number.isFinite)
    ) {
      locate(pair[0], pair[1], "Coordinates");
      return;
    }
    if (query.trim().length < 3) {
      setError("Enter a place name or latitude, longitude.");
      return;
    }
    if (searching || Date.now() - lastSearch.current < 1100) return;
    lastSearch.current = Date.now();
    setSearching(true);
    setError("");
    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(query)}`,
        { signal: AbortSignal.timeout(10000) },
      );
      if (!response.ok) throw Error();
      const data = await response.json();
      setResults(
        data.map((r: { display_name: string; lat: string; lon: string }) => ({
          name: r.display_name,
          lat: Number(r.lat),
          lon: Number(r.lon),
        })),
      );
      if (!data.length) setError("No locations found. Try coordinates.");
    } catch {
      setError(
        "Search unavailable. Enter latitude, longitude or select the globe.",
      );
    } finally {
      setSearching(false);
    }
  }
  function launch() {
    if (!authLoaded) return;
    if (!isSignedIn) {
      setAuthOpen(true);
      setBillingError("");
      return;
    }
    if (!entitlement.canFly) {
      setPaywall(true);
      setBillingError("");
      return;
    }
    const unlocks = unlockStateFromEntitlement(entitlement.state);
    if (!isVehicleUnlocked(aircraft.id, unlocks)) {
      const fallback = resolveFlyableAircraftId(aircraft.id, unlocks);
      chooseAircraft(fallback);
      setUnlockError(
        `${aircraft.name} is locked. Fly more hours or unlock it, or continue in the ${aircraftById(fallback).name}.`,
      );
      return;
    }
    const v = viewer.current;
    if (!v) return;
    v.camera.cancelFlight();
    setError("");
    keys.current.clear();
    touch.current = { pitch: 0, roll: 0, yaw: 0 };
    const p = C.Cartographic.fromDegrees(location.lon, location.lat);
    const cached = v.scene.globe.show
      ? v.scene.globe.getHeight(p) || 0
      : 0;
    ground.current = Number.isFinite(cached) ? cached : 0;
    airborneSince.current = performance.now();
    setFlightHint(true);
    apRef.current = disengageAutopilot(apRef.current);
    setApMode("off");
    const gear = gearHeight(aircraft);
    flight.current = spawnAircraft(
      aircraft,
      location.lat,
      location.lon,
      startOnGround ? cached + gear : Math.max(alt * 0.3048, cached + 150),
      heading,
      speed * 0.514444,
      speed > 480,
      startOnGround,
    );
    if (startOnGround) flight.current = { ...flight.current, alt: cached + gear };
    {
      // Gear down on the ground; up when starting airborne above ~500 ft.
      const gearUp = initialGearUp(aircraft.id, startOnGround, flight.current.alt - cached);
      flight.current = { ...flight.current, gearUp };
      gearAnim.reset(aircraft.id, gearUp);
      setGearAnimStatus(gearUp ? "up" : "down");
      setGearNotice("");
    }
    setF({ ...flight.current });
    void flightAudio.start().then(() =>
      flightAudio.update({
        flying: true,
        crashed: false,
        stall: false,
        throttle: flight.current.throttle,
        speed: flight.current.speed,
        boost: flight.current.boost,
        engine: aircraft.engine,
      }),
    );
    active.current = true;
    paused.current = false;
    setPause(false);
    setFlying(true);
    setStatus(photo ? "Google photorealistic 3D" : "Free global scenery");
    // Spawn immediately; refine height without blocking departure on network requests.
    const departure = flight.current;
    const refine = async () => {
      let height = cached;
      if (v.terrainProvider.availability) {
        const points = await C.sampleTerrainMostDetailed(v.terrainProvider, [
          p,
        ]);
        height = Math.max(height, points[0]?.height || 0);
      }
      if (tiles.current && v.scene.sampleHeightSupported) {
        const points = await v.scene.sampleHeightMostDetailed(
          [p],
          heightExclude.current,
        );
        const tileH = points[0]?.height;
        if (
          Number.isFinite(tileH) &&
          isPlausibleGroundHeight(
            tileH as number,
            flight.current.alt,
            height,
          )
        )
          height = Math.max(height, tileH as number);
      }
      if (
        active.current &&
        Math.abs(flight.current.lat - departure.lat) < 0.01 &&
        Math.abs(flight.current.lon - departure.lon) < 0.01 &&
        Number.isFinite(height)
      ) {
        ground.current = height;
        flight.current = flight.current.onGround
          ? { ...flight.current, alt: height + gear, crashed: false }
          : {
              ...flight.current,
              alt: Math.max(
                flight.current.alt,
                height + DEPARTURE_CLEARANCE_METERS,
              ),
              crashed: false,
            };
      }
    };
    void refine().catch(() =>
      setStatus("Flying · available terrain clearance only"),
    );
    (document.activeElement as HTMLElement)?.blur();
  }
  async function togglePhoto(keyOverride?: string) {
    if (photoLoading) return;
    const v = viewer.current;
    if (!v) return;
    if (photo && tiles.current) {
      v.scene.primitives.remove(tiles.current);
      tiles.current = null;
      setFallbackGlobeVisible(v, true);
      setPhoto(false);
      setStatus("Free global scenery");
      if (!keyOverride) return;
    }
    const key = keyOverride || googleKey.trim();
    if (!key) {
      setGoogleSettings(true);
      setError(
        "Enter your Map Tiles API key to load Google 3D. Free scenery is ready to fly.",
      );
      return;
    }
    setError("");
    setGoogleSettings(false);
    setPhotoLoading(true);
    setStatus("Loading Google 3D…");
    try {
      const t = await C.createGooglePhotorealistic3DTileset(
        { key },
        {
          maximumScreenSpaceError: TILE_BUDGET.maximumScreenSpaceError,
          cacheBytes: TILE_BUDGET.cacheBytes,
          maximumCacheOverflowBytes: TILE_BUDGET.maximumCacheOverflowBytes,
          dynamicScreenSpaceError: true,
          preloadFlightDestinations: false,
          loadSiblings: false,
          // The Google helper turns this on: Cesium then ray-picks the tiles
          // under the camera every frame the camera moves (GPU vertex-buffer
          // readback). The sim places its own camera, so it is pure cost.
          enableCollision: false,
          // Defaults, stated: coarser detail in the screen edges and no new
          // requests for tiles the camera is about to leave.
          foveatedScreenSpaceError: true,
          cullRequestsWhileMoving: true,
        },
      );
      if (v.isDestroyed()) {
        setPhotoLoading(false);
        return;
      }
      v.scene.primitives.add(t);
      tiles.current = t;
      setFallbackGlobeVisible(v, false);
      setPhoto(true);
      setStatus("Loading Google 3D tiles…");
      const finishLoading = () => {
        if (v.isDestroyed() || tiles.current !== t) return;
        setStatus("Google photorealistic 3D");
        setPhotoLoading(false);
      };
      t.initialTilesLoaded.addEventListener(finishLoading);
      window.setTimeout(finishLoading, 10000);
      t.tileFailed.addEventListener(() =>
        setStatus("3D tiles unavailable here · global map fallback"),
      );
    } catch {
      setFallbackGlobeVisible(v, true);
      setStatus("Free global scenery");
      setError(
        "Google 3D could not load. Check API key, billing and domain restrictions.",
      );
      setPhotoLoading(false);
    }
  }

  const autoEnabledGoogle = useRef(false);
  useEffect(() => {
    if (!ready || !entitlement.canFly || autoEnabledGoogle.current || photo || photoLoading)
      return;
    let cancelled = false;
    const enable = async () => {
      try {
        const token = await getToken();
        if (!token) return;
        const res = await fetch("/api/maps-key", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = (await res.json().catch(() => ({}))) as { key?: string; error?: string };
        if (!res.ok || !data.key || cancelled) return;
        autoEnabledGoogle.current = true;
        setGoogleKey(data.key);
        void togglePhoto(data.key);
      } catch {}
    };
    void enable();
    return () => {
      cancelled = true;
    };
  }, [ready, entitlement.canFly, photo, photoLoading, getToken]);
  useEffect(() => {
    void fetch("/api/config")
      .then((res) => res.json())
      .then((data) => {
        if (data?.prices?.month?.id && data?.prices?.year?.id) {
          setPriceIds({ month: data.prices.month.id, year: data.prices.year.id });
        }
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (entitlement.state) setTrialMs(entitlement.state.trialRemainingMs);
  }, [entitlement.state]);
  useEffect(() => {
    if (!entitlement.state) return;
    const unlocks = unlockStateFromEntitlement(entitlement.state);
    if (!isVehicleUnlocked(aircraftId, unlocks)) {
      chooseAircraft(resolveFlyableAircraftId(aircraftId, unlocks));
    }
  }, [entitlement.state, aircraftId]);
  useEffect(() => {
    if (!unlockToast) return;
    const timer = window.setTimeout(() => setUnlockToast(""), 5000);
    return () => window.clearTimeout(timer);
  }, [unlockToast]);
  useEffect(() => {
    if (!isSignedIn) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("checkout") !== "success") return;
    const sessionId = params.get("session_id") || "";
    if (!sessionId) return;
    setBillingBusy(true);
    void entitlement
      .withToken(`/api/checkout/verify?session_id=${encodeURIComponent(sessionId)}`)
      .then(async () => {
        window.history.replaceState({}, "", "/");
        setPaywall(false);
        setBillingError("");
        await entitlement.refresh();
      })
      .catch((err) =>
        setBillingError(err instanceof Error ? err.message : "Could not verify checkout."),
      )
      .finally(() => setBillingBusy(false));
  }, [isSignedIn]);
  useEffect(() => {
    if (!flying || !isSignedIn) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      if (paused.current) {
        last = performance.now();
        return;
      }
      const now = performance.now();
      const elapsedMs = now - last;
      last = now;
      void entitlement
        .withToken("/api/trial/heartbeat", {
          method: "POST",
          body: JSON.stringify({ elapsedMs, aircraftId: aircraftRef.current.id }),
        })
        .then((data) => {
          const remaining = (data as { trialRemainingMs?: number }).trialRemainingMs ?? 0;
          setTrialMs(remaining);
          const unlockedNow = (data as { newlyUnlocked?: string[] }).newlyUnlocked || [];
          if (unlockedNow.length) {
            const names = unlockedNow.map((id) => aircraftById(id).name).join(", ");
            setUnlockToast(`Unlocked ${names} by flying`);
          }
          if ((data as { aircraftDenied?: boolean }).aircraftDenied) {
            const fallback = (data as { flyableAircraftId?: string }).flyableAircraftId || STARTER_AIRCRAFT_ID;
            chooseAircraft(fallback);
          }
          if (remaining <= 0 && !(data as { entitled?: boolean }).entitled) {
            paused.current = true;
            setPause(true);
            setPaywall(true);
            const v = viewer.current;
            if (v && tiles.current) {
              v.scene.primitives.remove(tiles.current);
              tiles.current = null;
              setFallbackGlobeVisible(v, true);
              setPhoto(false);
              setStatus("Free global scenery");
              autoEnabledGoogle.current = false;
            }
          }
        })
        .catch(() => {});
    }, 8000);
    return () => window.clearInterval(timer);
  }, [flying, isSignedIn]);
  const chooseAircraft = (id: string) => {
    const next = aircraftById(id);
    setAircraftId(next.id);
    persistAircraftId(next.id);
    setAlt(next.defaultAltFt);
    setSpeed(next.defaultSpeedKt);
    setUnlockError("");
    const plane = planeEntity.current;
    if (plane?.model) plane.model.uri = new C.ConstantProperty(next.uri);
  };
  const buyUnlock = async (sku: string) => {
    if (!isSignedIn) {
      setAuthOpen(true);
      return;
    }
    setUnlockBusy(sku);
    setUnlockError("");
    try {
      const session = await entitlement.withToken<{ url: string }>("/api/unlock/checkout", {
        method: "POST",
        body: JSON.stringify({ sku }),
      });
      if (session.url) window.location.href = session.url;
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : "Could not start unlock checkout.");
    } finally {
      setUnlockBusy("");
    }
  };
  const soundLabel = muted ? "🔇 Sound off" : audioState === "running" ? "🔊 Sound on" : "🔈 Tap for sound";
  const toggleMute = () => {
    if (!flightAudio.muted && flightAudio.state !== "running") {
      // Not muted, just locked/suspended: this tap unlocks instead of muting.
      flightAudio.unlock();
      flightAudio.beep();
      return;
    }
    const next = !flightAudio.muted;
    // Synchronous inside the click/tap (iOS needs that to unlock audio).
    flightAudio.unlock();
    flightAudio.setMuted(next);
    setMuted(next);
  };
  const toggleAutopilot = () => {
    if (!active.current || flight.current.crashed) return;
    if (apRef.current.engaged) {
      apRef.current = disengageAutopilot(apRef.current);
      setApMode("off");
      return;
    }
    if (!destRef.current) {
      setError("Set a destination before engaging autopilot.");
      return;
    }
    apRef.current = engageAutopilot(flight.current);
    setApMode("nav");
  };
  // Jump button: tap = one jump, hold = repeat (cooldown-limited).
  const jumpTimer = useRef<number | null>(null);
  const stopJumpHold = () => {
    if (jumpTimer.current !== null) window.clearInterval(jumpTimer.current);
    jumpTimer.current = null;
  };
  const jumpHold = {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      teleportRef.current(e.shiftKey);
      stopJumpHold();
      jumpTimer.current = window.setInterval(() => {
        // Safety: never keep jumping after the flight ends or the page hides
        // (iOS can drop the pointerup).
        if (!active.current || document.hidden) return stopJumpHold();
        teleportRef.current(false);
      }, JUMP_COOLDOWN_MS + 20);
    },
    onPointerUp: stopJumpHold,
    onPointerCancel: stopJumpHold,
    onPointerLeave: stopJumpHold,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") teleportRef.current(e.shiftKey);
    },
  };
  useEffect(() => stopJumpHold, []);
  const toggleLandingGear = () => {
    if (!active.current) return;
    const r = toggleGear(flight.current, aircraftRef.current.id);
    if (r.refused === "ground") {
      setGearNotice("GEAR LOCKED DOWN ON THE GROUND");
      return;
    }
    if (r.refused) return;
    if (r.gearUp !== Boolean(flight.current.gearUp)) {
      flight.current = { ...flight.current, gearUp: r.gearUp };
      setGearNotice("");
      flightAudio.gearClunk();
      setF({ ...flight.current });
    }
  };
  gearToggleRef.current = toggleLandingGear;
  useEffect(() => {
    if (!gearNotice) return;
    const timer = window.setTimeout(() => setGearNotice(""), 3000);
    return () => window.clearTimeout(timer);
  }, [gearNotice]);
  const toggleWarp = (toMax = false) => {
    if (aircraft.engine === "saucer") {
      const warp = cycleWarp(flight.current.warp ?? 0, toMax);
      flight.current = { ...flight.current, warp, boost: warp > 0 };
    } else {
      flight.current = { ...flight.current, boost: !flight.current.boost };
    }
    setF({ ...flight.current });
  };
  useEffect(() => {
    const layout = () => {
      const header = document.querySelector("main > header");
      const footer = document.querySelector("main > footer");
      const root = document.documentElement;
      if (header) {
        root.style.setProperty("--chrome-top", `${Math.round(header.getBoundingClientRect().bottom)}px`);
      }
      if (footer) {
        const r = footer.getBoundingClientRect();
        root.style.setProperty("--chrome-bottom", `${Math.round(window.innerHeight - r.top)}px`);
      }
      layoutFlightHud(root);
    };
    layout();
    const ro = new ResizeObserver(layout);
    const header = document.querySelector("main > header");
    const footer = document.querySelector("main > footer");
    if (header) ro.observe(header);
    if (footer) ro.observe(footer);
    for (const sel of [".top-right", "header .brand", ".flight-actions", ".phone-actions", ".phone-hud", ".touch-controls", ".instruments", ".ck-panel"]) {
      const el = document.querySelector(sel);
      if (el) ro.observe(el);
    }
    window.addEventListener("resize", layout);
    window.addEventListener("orientationchange", layout);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", layout);
      window.removeEventListener("orientationchange", layout);
    };
  }, [flying, help, credits, paywall, billingOpen, authOpen, touchVisible, cam]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement).matches("input,select,textarea,button"))
        return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "[" || event.key === "]") {
        event.preventDefault();
        const direction = event.key === "]" ? 1 : -1;
        setGaugeSize((current) => {
          const next = stepGaugeSize(current, direction);
          try {
            localStorage.setItem(GAUGE_SIZE_KEY, next);
          } catch {}
          return next;
        });
        return;
      }
      if ((event.key === "g" || event.key === "G") && !(active.current && hasRetractableGear(aircraftRef.current.id))) {
        event.preventDefault();
        setGaugeSize((current) => {
          const next = cycleGaugeSize(current);
          try {
            localStorage.setItem(GAUGE_SIZE_KEY, next);
          } catch {}
          return next;
        });
        return;
      }
      if (event.key === "o" || event.key === "O") {
        event.preventDefault();
        toggleAutopilot();
        return;
      }
      if (event.key === "m" || event.key === "M") {
        event.preventDefault();
        toggleMute();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (!flightHint) return;
    const timer = window.setTimeout(() => setFlightHint(false), 4000);
    const hide = () => setFlightHint(false);
    window.addEventListener("pointerdown", hide, { once: true });
    window.addEventListener("keydown", hide, { once: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", hide);
      window.removeEventListener("keydown", hide);
    };
  }, [flightHint]);
  const returnMap = () => {
    active.current = false;
    setFlying(false);
    setFlightHint(false);
    apRef.current = disengageAutopilot(apRef.current);
    setApMode("off");
    flightAudio.stopLoops();
    const a = flight.current;
    locate(a.lat, a.lon, "Current position");
  };
  return (
    <main
      data-camera={flying ? cam : "planner"}
      data-touch={flying && touchVisible ? "true" : "false"}
      data-gauges={gaugesExpanded ? "expanded" : "compact"}
      data-gauge-size={gaugeSize}
      data-aircraft={aircraftId}
      data-autopilot={apMode}
      data-muted={muted ? "true" : "false"}
      data-destination={destination ? destination.iata || destination.name : ""}
      data-auth={isSignedIn ? "in" : "out"}
      data-entitled={entitlement.state?.entitled ? "true" : "false"}
      data-trial-ms={String(trialMs ?? entitlement.state?.trialRemainingMs ?? "")}
      data-warp={String(f.warp ?? 0)}
      data-gear={hasRetractableGear(aircraftId) ? gearAnimStatus : "fixed"}
      data-jumps={String(jumpFx)}
      data-audio={audioState}
      data-units={units}
      data-sonic={sonic ? "true" : "false"}
    >
      <div ref={host} className="globe" />
      {crash && (
        <CrashScreen
          kind={crash}
          onResume={
            crash === "render"
              ? () => {
                  const v = viewer.current;
                  if (v && !v.isDestroyed()) v.useDefaultRenderLoop = true;
                  setCrash(null);
                }
              : undefined
          }
        />
      )}
      {flying && (f.warp ?? 0) > 0 && <WarpStreaks level={f.warp ?? 0} />}
      {flying && jumpFx > 0 && (
        <div key={jumpFx} className="teleport-fx" data-jump={jumpFx} aria-hidden="true">
          <div className="teleport-streaks" />
        </div>
      )}
      {flying && !muted && audioState !== "running" && (
        <button
          className="tap-sound"
          onClick={() => {
            flightAudio.unlock();
            flightAudio.beep();
          }}
        >
          🔇 Tap for sound
        </button>
      )}
      {sonic && (
        <div
          className="sonic-boom"
          aria-hidden="true"
          onAnimationEnd={() => setSonic(false)}
        />
      )}
      {(photoLoading || status.startsWith("Loading Google")) && (
        <div className="scenery-loading" role="status">
          Loading Google 3D tiles…
        </div>
      )}
      <header>
        <a className="brand" href="#" onClick={(e) => e.preventDefault()}>
          <img className="brand-logo" src="/brand/logo-dark.png" alt="MADD FLIGHT" width="216" height="34" />
          <small className="brand-tag">THE WORLD IS YOUR RUNWAY</small>
        </a>
        <div className="top-right">
          <span className="live-dot" /> <span>{status}</span>
          {isSignedIn && entitlement.state && !entitlement.state.entitled && (
            <span className="trial-chip" data-trial={formatTrialClock(entitlement.state.trialRemainingMs)}>
              <span className="plan-full">Trial {formatTrialClock(trialMs ?? entitlement.state.trialRemainingMs)}</span>
              <span className="plan-short">Trial</span>
            </span>
          )}
          {isSignedIn ? (
            <>
              {entitlement.state?.isAdmin && (
                <a className="admin-link" href="/admin">
                  Admin
                </a>
              )}
              {entitlement.state?.entitled && entitlement.state.reason !== "admin" && (
                <button
                  type="button"
                  className="plan-chip"
                  data-cancelling={entitlement.state.cancelAtPeriodEnd ? "1" : undefined}
                  onClick={() => {
                    setBillingMessage("");
                    setBillingError("");
                    setBillingOpen(true);
                  }}
                >
                  <span className="plan-full">{subscriptionSummary(entitlement.state)}</span>
                  <span className="plan-short">{entitlement.state.lifetime ? "Life" : entitlement.state.cancelAtPeriodEnd ? "Until" : "Pro"}</span>
                </button>
              )}
              <UserButton>
                <UserButton.MenuItems>
                  <UserButton.Action
                    label={
                      entitlement.state?.hasSubscription
                        ? "Manage / cancel subscription"
                        : "Subscription"
                    }
                    labelIcon={<span aria-hidden="true">★</span>}
                    onClick={() => {
                      setBillingMessage("");
                      setBillingError("");
                      setBillingOpen(true);
                    }}
                  />
                </UserButton.MenuItems>
              </UserButton>
            </>
          ) : (
            <>
              <button
                onClick={() => {
                  openAuth("signIn");
                  setAuthOpen(true);
                }}
              >
                Sign in
              </button>
              <button
                className="signup-btn"
                onClick={() => {
                  openAuth("signUp");
                  setAuthOpen(true);
                }}
              >
                Sign up
              </button>
            </>
          )}
          <button onClick={() => setCredits(!credits)}>Credits</button>
          <button onClick={() => setHelp(!help)}>
            Controls <kbd>?</kbd>
          </button>
        </div>
      </header>
      {flying && flightHint && (
        <div className="flight-hint" role="note">
          <b>{controlHint(aircraft)}</b>
          <br />
          Drag to look around · scroll to zoom · O autopilot · M mute · [ ] or G for gauges · ? for controls
        </div>
      )}
      {unlockToast && (
        <div className="unlock-toast" role="status">
          {unlockToast}
        </div>
      )}
      {!flying ? (
        <>
          <section className="panel dispatch">
            <div className="dispatch-head">
            <div className="eyebrow">
              FLIGHT PLANNER <span>01 / DEPARTURE</span>
            </div>
            <h1>
              Anywhere.
              <br />
              <em>From here.</em>
            </h1>
            <p className="intro">Pick a place on Earth. Take the controls.</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                search();
              }}
              className="search"
            >
              <span>⌕</span>
              <input
                aria-label="Search worldwide"
                placeholder="Search city, landmark or coordinates"
                value={query}
                onChange={(e) => {
                  const value = e.target.value;
                  setQuery(value);
                  setDepMatches(value.trim() ? searchAirports(value, 6) : []);
                }}
              />
              <button aria-label="Find location" disabled={searching}>
                {searching ? "…" : "↗"}
              </button>
            </form>
            {depMatches.length > 0 && (
              <div className="results dep-results" aria-label="Matching airports">
                {depMatches.map((r) => (
                  <button key={`dep-${r.icao}`} type="button" onClick={() => pickDeparture(r)}>
                    {formatAirport(r)} — {r.name}
                  </button>
                ))}
              </div>
            )}
            {results.length > 0 && (
              <div className="results">
                {results.map((r) => (
                  <button
                    key={`${r.lat},${r.lon}`}
                    onClick={() => locate(r.lat, r.lon, r.name)}
                  >
                    {r.name}
                  </button>
                ))}
              </div>
            )}
            <div className="destination">
              <span className="pin">⌖</span>
              <div>
                <strong>{location.name}</strong>
                <small>
                  {location.lat.toFixed(4)}° / {location.lon.toFixed(4)}°
                </small>
              </div>
              <span className="tag tag-dep">DEPARTURE</span>
            </div>
            <div className="quick-dest quick-dep" role="group" aria-label="Quick departure airports">
              {quickAirports(recentAirports).map(({ airport: r, recent }) => (
                <button
                  key={`dep-${r.iata}`}
                  type="button"
                  title={`${r.name}${recent ? " (recent)" : ""}`}
                  aria-pressed={depIata === r.iata}
                  data-recent={recent ? "1" : undefined}
                  onClick={() => pickDeparture(r)}
                >
                  {r.iata}
                </button>
              ))}
            </div>
            <div className="click-mode" role="group" aria-label="Map click sets">
              <button
                type="button"
                aria-pressed={clickMode === "departure"}
                onClick={() => setClickMode("departure")}
              >
                Click sets departure
              </button>
              <button
                type="button"
                aria-pressed={clickMode === "destination"}
                onClick={() => setClickMode("destination")}
              >
                Click sets destination
              </button>
            </div>
            <p className="hint">
              Left-click the globe to set {clickMode}. Right-click always sets
              the destination.
            </p>
            <div className="route-swap">
              <button
                type="button"
                onClick={swapRoute}
                disabled={!destination}
                title="Swap departure and destination"
              >
                ⇅ Swap departure / destination
              </button>
            </div>
            <form
              className="search dest-search"
              onSubmit={(e) => {
                e.preventDefault();
                setDestResults(searchAirports(destQuery, 8));
              }}
            >
              <span>◎</span>
              <input
                aria-label="Search destination airport or city"
                placeholder="Destination: SFO, LAX, London…"
                value={destQuery}
                onChange={(e) => {
                  const value = e.target.value;
                  setDestQuery(value);
                  setDestResults(value.trim() ? searchAirports(value, 8) : []);
                }}
              />
              <button type="submit" aria-label="Find destination">
                ↗
              </button>
            </form>
            {destResults.length > 0 && (
              <div className="results dest-results">
                {destResults.map((r) => (
                  <button
                    key={`${r.icao}-${r.lat}`}
                    onClick={() => pickDestination(r)}
                  >
                    {formatAirport(r)} — {r.name}
                  </button>
                ))}
              </div>
            )}
            <div className="destination dest-target">
              <span className="pin pin-dest">◎</span>
              <div>
                <strong>
                  {destination
                    ? destination.iata
                      ? formatAirport(destination)
                      : destination.name
                    : "No destination"}
                </strong>
                <small>
                  {destination
                    ? `${destination.lat.toFixed(4)}° / ${destination.lon.toFixed(4)}°`
                    : "Search or click the map"}
                </small>
              </div>
              {destination ? (
                <button
                  type="button"
                  className="clear-dest"
                  onClick={() => {
                    setDestination(null);
                    setDestQuery("");
                    setDestResults([]);
                  }}
                >
                  Clear
                </button>
              ) : (
                <span className="tag">DEST</span>
              )}
            </div>
            <div className="quick-dest" role="group" aria-label="Quick destination airports">
              {quickAirports(recentAirports).map(({ airport: r, recent }) => (
                <button
                  key={`dest-${r.iata}`}
                  type="button"
                  title={`${r.name}${recent ? " (recent)" : ""}`}
                  aria-pressed={destination?.iata === r.iata}
                  data-recent={recent ? "1" : undefined}
                  onClick={() => pickDestination(r)}
                >
                  {r.iata}
                </button>
              ))}
            </div>
            <div className="settings">
              <label>
                ALTITUDE <span>{altLabel(units)} MSL</span>
                <input
                  type="number"
                  min={Math.round(altFromFt(100, units))}
                  max={Math.round(altFromFt(MAX_START_ALT_FT, units))}
                  step={units === "metric" ? 50 : 100}
                  key={`${alt}-${units}`}
                  defaultValue={Math.round(altFromFt(alt, units))}
                  // Commit on blur / Enter so typing 2000000 isn't clamped per keystroke.
                  onBlur={(e) => {
                    const typed = Number(String(e.target.value).replace(/[,\s]/g, ""));
                    const v = startAltFt(Number.isFinite(typed) ? altToFt(typed, units) : e.target.value);
                    e.target.value = String(Math.round(altFromFt(v, units)));
                    setAlt(v);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                />
                <input
                  className="alt-slider"
                  type="range"
                  aria-label="Start altitude (log scale)"
                  min="0"
                  max="1000"
                  value={altToSlider(alt)}
                  onChange={(e) => setAlt(sliderToAlt(Number(e.target.value)))}
                />
                <small className="alt-readout">
                  {fmtInt(altFromFt(alt, units))} {altUnit(units)}
                  {alt >= 330000 ? " · space" : alt >= 100000 ? " · near space" : ""}
                </small>
              </label>
              <label>
                HEADING <span>DEG</span>
                <input
                  type="number"
                  min="0"
                  max="359"
                  value={heading}
                  onChange={(e) =>
                    setHeading(clamp(Number(e.target.value), 0, 359))
                  }
                />
              </label>
              <label>
                AIRSPEED <span>{speedLabel(units)}</span>
                <input
                  type="number"
                  min={Math.ceil(speedFromKt(aircraft.plannerMinKt, units))}
                  max={Math.floor(speedFromKt(aircraft.plannerMaxKt, units))}
                  value={Math.round(speedFromKt(speed, units))}
                  onChange={(e) =>
                    setSpeed(
                      clamp(
                        speedToKt(Number(e.target.value), units),
                        aircraft.plannerMinKt,
                        aircraft.plannerMaxKt,
                      ),
                    )
                  }
                />
              </label>
              <label className="units-setting">
                UNITS <span>{UNIT_SYSTEMS.find((x) => x.id === units)?.detail}</span>
                <select
                  aria-label="Units"
                  value={units}
                  onChange={(e) => setUnits(e.target.value as UnitSystem)}
                >
                  {UNIT_SYSTEMS.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label} ({x.detail})
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="ground-start">
              <input
                type="checkbox"
                checked={startOnGround}
                onChange={(e) => setStartOnGround(e.target.checked)}
              />
              Start on the ground{" "}
              <span>
                {isHoverCapable(aircraft)
                  ? "(vertical takeoff)"
                  : "(take off from here)"}
              </span>
            </label>
            </div>
            <div className="aircraft-picker" role="listbox" aria-label="Aircraft">
              <div className="aircraft-picker-label">AIRCRAFT · FLY TO UNLOCK OR PAY TO UNLOCK</div>
              {VEHICLE_LADDER.map((slot) => {
                const item = aircraftById(slot.id);
                const unlocks = unlockStateFromEntitlement(entitlement.state);
                const status = vehicleStatus(item.id, unlocks)!;
                const locked = !status.unlocked;
                return (
                  <div
                    key={item.id}
                    className={`aircraft-card${locked ? " locked" : ""}`}
                    data-aircraft-card={item.id}
                    data-locked={locked ? "1" : "0"}
                    onClick={() => chooseAircraft(item.id)}
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={aircraftId === item.id}
                      data-aircraft-option={item.id}
                      onClick={() => chooseAircraft(item.id)}
                    >
                      <img
                        className="aircraft-thumb"
                        src={`/thumbs/${item.id}.webp`}
                        alt=""
                        width={280}
                        height={210}
                        loading="lazy"
                        decoding="async"
                        data-aircraft-thumb={item.id}
                      />
                      <span className="aircraft-copy">
                        <strong>{item.name}</strong>
                        <small>{item.blurb}</small>
                        <small className="aircraft-state">
                          {status.hoursRequired <= 0
                            ? "Free starter"
                            : locked
                              ? progressLabel(status)
                              : status.purchased
                                ? "Unlocked · purchased"
                                : "Unlocked"}
                        </small>
                        {locked && (
                          <span className="unlock-progress" aria-hidden="true">
                            <i style={{ width: `${Math.round(status.progress * 100)}%` }} />
                          </span>
                        )}
                      </span>
                    </button>
                    {locked && slot.priceCents > 0 ? (
                      <button
                        type="button"
                        className="unlock-buy"
                        data-unlock-sku={item.id}
                        disabled={unlockBusy === item.id}
                        aria-label={
                          unlockBusy === item.id
                            ? `Starting checkout for ${item.name}`
                            : `Unlock ${item.name} for ${slot.priceLabel}`
                        }
                        onClick={(event) => {
                          event.stopPropagation();
                          void buyUnlock(item.id);
                        }}
                      >
                        {unlockBusy === item.id ? "Starting checkout…" : `Unlock ${slot.priceLabel}`}
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <div className="dispatch-footer">
              {!ownsAllCurrentVehicles(unlockStateFromEntitlement(entitlement.state)) &&
                !entitlement.state?.allFleetPass &&
                !entitlement.state?.isAdmin && (
                  <button
                    type="button"
                    className="all-fleet-pass"
                    data-unlock-sku={ALL_FLEET_SKU}
                    disabled={unlockBusy === ALL_FLEET_SKU}
                    onClick={() => void buyUnlock(ALL_FLEET_SKU)}
                  >
                    All-Fleet Pass {ALL_FLEET_PRICE_LABEL}
                    <small>One-time · unlocks every current and future aircraft</small>
                  </button>
                )}
              {unlockError && (
                <p className="unlock-error" role="alert">
                  {unlockError}
                </p>
              )}
              <button className="launch" disabled={!ready} onClick={launch}>
                Start flight <span>↗</span>
              </button>
              <div className="panel-foot">
                NO RUNWAY REQUIRED <span>SPAWN & FLY</span>
              </div>
            </div>
          </section>
          <aside className="places">
            <span className="eyebrow">EXPLORE A DEPARTURE</span>
            {presets.map(([name, lat, lon], i) => (
              <button onClick={() => locate(lat, lon, name)} key={name}>
                <span>0{i + 1}</span>
                {name}
                <b>↗</b>
              </button>
            ))}
          </aside>
        </>
      ) : (
        <>
          {/* Desktop / tablet: a grid under the header (flight buttons · heading
           * tape · Touch/Boost/Gear stack). Phones: display: contents, so the
           * children keep their own absolute phone positions. */}
          <div className="hud-top">
          <div className="flight-actions">
            <button aria-label="Flight planner" onClick={returnMap}>
              <span className="planner-full">← Flight planner</span>
              <span className="planner-compact">Map</span>
            </button>
            <button
              onClick={() => {
                paused.current = !paused.current;
                setPause(paused.current);
              }}
            >
              {pause ? "▶ Resume" : "Ⅱ Pause"}
            </button>
            <button
              onClick={() => {
                camera.current =
                  cameraModes[
                    (cameraModes.indexOf(cam as (typeof cameraModes)[number]) +
                      1) %
                      cameraModes.length
                  ];
                setCam(camera.current);
              }}
            >
              <span className="cam-full">{`◉ ${cameraLabels[cam]}`}</span>
              <span className="cam-compact">{cameraLabels[cam]}</span>{" "}
              <kbd>C</kbd>
            </button>
            <select
              aria-label="Camera view"
              value={cam}
              onChange={(e) => {
                camera.current = e.target.value;
                setCam(e.target.value);
                e.target.blur();
              }}
            >
              {cameraModes.map((mode) => (
                <option key={mode} value={mode}>
                  {cameraLabels[mode]}
                </option>
              ))}
            </select>
            <button
              className="ap-toggle"
              aria-pressed={apMode !== "off"}
              data-ap={apMode}
              onClick={toggleAutopilot}
            >
              AP {apMode === "off" ? "off" : apMode === "hold" ? "hold" : "on"}{" "}
              <kbd>O</kbd>
            </button>
            <button
              className="mute-toggle"
              aria-pressed={muted}
              aria-label={muted ? "Unmute" : "Mute"}
              onClick={toggleMute}
            >
              {soundLabel} <kbd>M</kbd>
            </button>
          </div>
          <div
            className="heading-strip"
            data-nav={destination ? "on" : "off"}
            data-ap={apMode}
          >
            <div className="hdg-tape" aria-hidden="true">
              {Array.from({ length: 36 }, (_, i) => {
                const deg = i * 10;
                const offset = ((deg - f.heading + 540) % 360) - 180;
                if (Math.abs(offset) > 100) return null;
                const major = deg % 30 === 0;
                return (
                  <span
                    key={deg}
                    className={major ? "hdg-tick major" : "hdg-tick"}
                    style={{ left: `calc(50% + ${offset * 3}px)` }}
                  >
                    {major
                      ? deg === 0
                        ? "N"
                        : deg === 90
                          ? "E"
                          : deg === 180
                            ? "S"
                            : deg === 270
                              ? "W"
                              : String(deg).padStart(3, "0")
                      : ""}
                  </span>
                );
              })}
              {nav && (
                <span
                  className="hdg-bug"
                  style={{
                    left: `calc(50% + ${Math.max(-90, Math.min(90, nav.bugOffsetDeg)) * 3}px)`,
                  }}
                />
              )}
              <span className="hdg-caret" />
            </div>
            <div className="hdg-readout">
              {String(Math.round(f.heading) % 360).padStart(3, "0")}°
              <small>HEADING</small>
            </div>
            {nav && destination && (
              <div className="nav-readout">
                <span>
                  BRG {String(Math.round(nav.bearing) % 360).padStart(3, "0")}°
                </span>
                <span>{formatDistanceUnits(nav.distanceMeters, units)}</span>
                <span>
                  {nav.holding ? "HOLD" : `ETA ${formatEta(nav.etaSec)}`}
                </span>
              </div>
            )}
          </div>
          <div className="hud-right">
          <button
            className="touch-toggle"
            aria-pressed={touchVisible}
            onClick={() => setTouchVisible(!touchVisible)}
          >
            Touch controls {touchVisible ? "on" : "off"}
          </button>
          <button
            className="desktop-boost"
            aria-pressed={aircraft.engine === "saucer" ? (f.warp ?? 0) > 0 : f.boost}
            aria-label={aircraft.engine === "saucer" ? "Warp" : "Speed boost"}
            onClick={() => toggleWarp()}
          >
            {aircraft.engine === "saucer"
              ? `Warp ${f.warp ? `${f.warp} · Mach ${WARP_MACH[f.warp]}` : "off"} · B`
              : `Boost ${f.boost ? "on" : "off"} · B`}
          </button>
          {hasRetractableGear(aircraft.id) && (
            <button
              className="desktop-boost desktop-gear"
              aria-label="Landing gear"
              aria-pressed={Boolean(f.gearUp)}
              data-gear={gearAnimStatus}
              onClick={toggleLandingGear}
            >
              {gearAnimStatus === "moving" ? (f.gearUp ? "Gear ▲ retracting" : "Gear ▼ extending") : f.gearUp ? "Gear up ▲" : "Gear down ▼"} · G
            </button>
          )}
          {aircraft.engine === "saucer" && (
            <button
              className="desktop-boost desktop-jump"
              aria-label="Jump"
              {...jumpHold}
            >
              Jump 1 mi · J
            </button>
          )}
          </div>
          <div className="phone-actions">
            <button
              aria-label={aircraft.engine === "saucer" ? "Warp" : "Speed boost"}
              aria-pressed={aircraft.engine === "saucer" ? (f.warp ?? 0) > 0 : f.boost}
              onClick={() => toggleWarp()}
            >
              {aircraft.engine === "saucer" ? (f.warp ? `WARP ${f.warp}` : "Warp") : "Boost"}
            </button>
            {hasRetractableGear(aircraft.id) && (
              <button
                aria-label="Landing gear"
                className="gear-btn"
                aria-pressed={Boolean(f.gearUp)}
                data-gear={gearAnimStatus}
                onClick={toggleLandingGear}
              >
                GEAR {f.gearUp ? "▲" : "▼"}
              </button>
            )}
            {aircraft.engine === "saucer" && (
              <button aria-label="Jump" className="jump-btn" {...jumpHold}>
                Jump
              </button>
            )}
            <button
              aria-pressed={apMode !== "off"}
              onClick={toggleAutopilot}
            >
              AP
            </button>
            <button
              type="button"
              className="phone-menu-btn"
              aria-expanded={flightMenu}
              aria-label="Flight menu"
              onClick={() => setFlightMenu(!flightMenu)}
            >
              Menu
            </button>
            <button
              className="phone-secondary"
              aria-pressed={muted}
              onClick={toggleMute}
            >
              {soundLabel}
            </button>
            <button
              className="phone-secondary"
              aria-expanded={gaugesExpanded}
              onClick={() => setGaugesExpanded(!gaugesExpanded)}
            >
              Gauges
            </button>
            <div className="gauge-size phone-secondary" role="group" aria-label="Instrument size">
              <button
                type="button"
                aria-label="Smaller gauges"
                disabled={gaugeSize === "sm"}
                onClick={() => persistGaugeSize(stepGaugeSize(gaugeSize, -1))}
              >
                [
              </button>
              <span aria-live="polite">{gaugeSize.toUpperCase()}</span>
              <button
                type="button"
                aria-label="Larger gauges"
                disabled={gaugeSize === "xl"}
                onClick={() => persistGaugeSize(stepGaugeSize(gaugeSize, 1))}
              >
                ]
              </button>
            </div>
          </div>
          {flightMenu && (
            <div className="flight-menu" role="dialog" aria-label="Flight menu">
              <button type="button" aria-pressed={muted} onClick={toggleMute}>{soundLabel}</button>
              <button type="button" aria-expanded={gaugesExpanded} onClick={() => setGaugesExpanded(!gaugesExpanded)}>Gauges</button>
              <div className="gauge-size" role="group" aria-label="Instrument size">
                <button type="button" aria-label="Smaller gauges" disabled={gaugeSize === "sm"} onClick={() => persistGaugeSize(stepGaugeSize(gaugeSize, -1))}>[</button>
                <span aria-live="polite">{gaugeSize.toUpperCase()}</span>
                <button type="button" aria-label="Larger gauges" disabled={gaugeSize === "xl"} onClick={() => persistGaugeSize(stepGaugeSize(gaugeSize, 1))}>]</button>
              </div>
              <button type="button" onClick={() => { setCredits(true); setFlightMenu(false); }}>Credits</button>
              <button type="button" onClick={() => { setHelp(true); setFlightMenu(false); }}>Controls</button>
              {isSignedIn ? (
                <UserButton />
              ) : (
                <button type="button" onClick={() => { openAuth("signIn"); setAuthOpen(true); setFlightMenu(false); }}>Sign in</button>
              )}
            </div>
          )}
          </div>
          <div className="phone-hud" aria-label="Compact flight instruments">
            <span>
              <small>{speedLabel(units)}</small>
              {fmtInt(speedFromMs(f.speed, units))}
            </span>
            {(aircraft.engine === "saucer" || machNumber(f) >= 0.8) && (
              <span data-mach={machNumber(f) >= 1 ? "1" : "0"}>
                <small>MACH</small>
                {machNumber(f).toFixed(2)}
              </span>
            )}
            <span>
              <small>{altLabel(units)} MSL</small>
              {fmtInt(altFromM(f.alt, units))}
            </span>
            <span>
              <small>HDG</small>
              {String(Math.round(f.heading) % 360).padStart(3, "0")}°
            </span>
            <span className="hud-att" aria-label={`Attitude pitch ${Math.round(f.pitch)} roll ${Math.round(f.roll)}`}>
              <small>ATT</small>
              <i style={{ transform: `rotate(${-f.roll}deg) translateY(${Math.max(-6, Math.min(6, f.pitch * 0.25))}px)` }} />
            </span>
            <span>
              <small>VS</small>
              {fmtVs(f.vs, units)}
            </span>
            <span className="hud-agl">
              <small>{altLabel(units)} AGL</small>
              {fmtInt(altFromM(f.alt - ground.current, units))}
            </span>
            {hasRetractableGear(aircraft.id) && (
              <span className="hud-gear" data-gear={gearAnimStatus}>
                <small>GEAR</small>
                {gearAnimStatus === "moving" ? "⇅" : gearAnimStatus === "up" ? "UP" : "DN"}
              </span>
            )}
          </div>
          <div className="rotate-hint" data-hidden={rotateHidden ? "true" : "false"}>
            <span>{orientationHint}</span>
            <button onClick={requestLandscape}>Landscape</button>
            <button className="rotate-close" aria-label="Dismiss rotate hint" onClick={() => setRotateHidden(true)}>
              ✕
            </button>
          </div>
          <div className="reticle">
            ┈┈ <span>⌖</span> ┈┈
          </div>
          {cam === "cockpit" && destination && nav && (
            <div className="cockpit-nav" role="status" aria-label="Destination">
              <span>{destination.iata || destination.name}</span>
              <span>BRG {String(Math.round(nav.bearing) % 360).padStart(3, "0")}°</span>
              <span>{formatDistanceUnits(nav.distanceMeters, units)}</span>
              <span>{nav.holding ? "HOLD" : `ETA ${formatEta(nav.etaSec)}`}</span>
            </div>
          )}
          {cam === "cockpit" && <Cockpit flight={f} aircraft={aircraft} units={units} />}
          {touchVisible && (
            <TouchControls
              vertical={aircraft.engine === "saucer" ? "saucer" : isHoverCapable(aircraft) ? "heli" : undefined}
              onHoldKey={(key, down) => {
                if (down) keys.current.add(key);
                else keys.current.delete(key);
              }}
              throttle={f.throttle}
              onAxes={(axes) => {
                touch.current = axes;
              }}
              onThrottle={(value) => {
                flight.current = { ...flight.current, throttle: value };
                setF({ ...flight.current });
              }}
            />
          )}
          <div className="instruments">
            <div
              className="gauge-size gauge-size-panel"
              role="group"
              aria-label="Instrument size"
            >
              <button
                type="button"
                aria-label="Smaller gauges"
                disabled={gaugeSize === "sm"}
                onClick={() => persistGaugeSize(stepGaugeSize(gaugeSize, -1))}
              >
                [
              </button>
              <span aria-live="polite">{gaugeSize.toUpperCase()}</span>
              <button
                type="button"
                aria-label="Larger gauges"
                disabled={gaugeSize === "xl"}
                onClick={() => persistGaugeSize(stepGaugeSize(gaugeSize, 1))}
              >
                ]
              </button>
            </div>
            <Instrument
              label="AIRSPEED"
              value={fmtInt(speedFromMs(f.speed, units))}
              unit={speedLabel(units)}
            />
            {(aircraft.engine === "saucer" || machNumber(f) >= 0.8) && (
              <Instrument
                label="MACH"
                value={machNumber(f).toFixed(2)}
                unit={(f.warp ?? 0) > 0 ? `WARP ${f.warp}` : machNumber(f) >= 1 ? "SUPERSONIC" : "TAS"}
              />
            )}
            <div className="attitude" data-gauge="attitude">
              <div
                style={{
                  transform: `rotate(${-f.roll}deg) translateY(${f.pitch * 1.2}px)`,
                }}
              />
              <span>─ ⊕ ─</span>
            </div>
            <Instrument
              label="ALTITUDE"
              value={fmtInt(altFromM(f.alt, units))}
              unit={`${altLabel(units)} MSL`}
            />
            <Instrument
              label="VERTICAL SPEED"
              value={fmtVs(f.vs, units)}
              unit={vsLabel(units)}
            />
            <Instrument
              label={aircraft.engine === "saucer" ? "FORWARD" : isHoverCapable(aircraft) ? "COLLECTIVE" : "THROTTLE"}
              value={Math.round(f.throttle * 100)}
              unit={aircraft.engine !== "saucer" && isHoverCapable(aircraft) ? `% · HOVER ${Math.round(HOVER_COLLECTIVE * 100)}` : "%"}
            />
            <div className="inst-agl">
            <Instrument
              label="CLEARANCE"
              value={fmtInt(altFromM(f.alt - ground.current, units))}
              unit={`${altLabel(units)} AGL`}
            />
            </div>
            {hasRetractableGear(aircraft.id) && (
              <div className="gear-ind" data-gear={gearAnimStatus} aria-label={`Landing gear ${gearAnimStatus}`}>
                <small>GEAR</small>
                <i aria-hidden="true">
                  <b />
                  <b />
                  <b />
                </i>
                <span>{gearAnimStatus === "moving" ? "MOVING" : gearAnimStatus === "up" ? "UP" : "DOWN"}</span>
              </div>
            )}
          </div>
          {(gearNotice || (hasRetractableGear(aircraft.id) && gearWarning(f, f.alt - ground.current))) && !f.crashed && (
            <div className="gear-warn" role="alert">
              {gearNotice || (touchVisible ? "GEAR UP · tap GEAR to lower it" : "GEAR UP · press G to lower it")}
            </div>
          )}
          {f.onGround && !f.crashed && !pause && (
            <div className="ground-chip" data-on-ground="1">
              {isHoverCapable(aircraft)
                ? "ON GROUND · R / + raise collective to lift off"
                : f.speed < 1
                  ? "ON GROUND · + throttle to roll, ↓ / S to rotate"
                  : "ROLLING · Space brakes · ↓ / S to rotate"}
            </div>
          )}
          {(f.crashed || pause || (f.stall && !isHoverCapable(aircraft))) && (
            <div className="alert">
              {f.crashed ? (
                <>
                  <strong>Flight ended · ground contact</strong>
                  <button onClick={launch}>Restart departure ↗</button>
                </>
              ) : pause ? (
                "FLIGHT PAUSED"
              ) : (
                "STALL · LOWER NOSE & ADD THROTTLE"
              )}
            </div>
          )}
        </>
      )}
      <Paywall
        open={paywall || Boolean(isSignedIn && entitlement.state && !entitlement.canFly && !flying)}
        state={entitlement.state}
        busy={billingBusy}
        error={billingError || entitlement.error}
        signedIn={Boolean(isSignedIn)}
        onSignIn={() => setAuthOpen(true)}
        onCheckout={async (plan) => {
          setBillingBusy(true);
          setBillingError("");
          try {
            const priceId = plan === "month" ? priceIds.month : priceIds.year;
            const session = await entitlement.withToken<{ url: string }>("/api/checkout", {
              method: "POST",
              body: JSON.stringify({ priceId }),
            });
            if (session.url) window.location.href = session.url;
          } catch (err) {
            setBillingError(err instanceof Error ? err.message : "Could not start checkout.");
          } finally {
            setBillingBusy(false);
          }
        }}
        onRestore={async (email) => {
          setBillingBusy(true);
          setBillingError("");
          try {
            await entitlement.withToken("/api/restore", {
              method: "POST",
              body: JSON.stringify({ email }),
            });
            setPaywall(false);
          } catch (err) {
            setBillingError(err instanceof Error ? err.message : "Could not restore the purchase.");
          } finally {
            setBillingBusy(false);
          }
        }}
        onRedeem={async (code) => {
          setBillingBusy(true);
          setBillingError("");
          try {
            const result = await entitlement.withToken<{ message?: string }>("/api/codes/redeem", {
              method: "POST",
              body: JSON.stringify({ code }),
            });
            setPaywall(false);
            if (result?.message) setError(result.message);
          } catch (err) {
            setBillingError(err instanceof Error ? err.message : "Could not redeem that code.");
          } finally {
            setBillingBusy(false);
          }
        }}
      />
      {billingOpen && isSignedIn && (
        <BillingPanel
          state={entitlement.state}
          busy={billingBusy}
          error={billingError}
          message={billingMessage}
          onClose={() => setBillingOpen(false)}
          onCancel={async () => {
            setBillingBusy(true);
            setBillingError("");
            try {
              const r = await entitlement.withToken<{ message?: string }>("/api/subscription/cancel", {
                method: "POST",
              });
              setBillingMessage(r?.message || "");
            } catch (err) {
              setBillingError(err instanceof Error ? err.message : "Could not cancel the subscription.");
            } finally {
              setBillingBusy(false);
            }
          }}
          onPortal={async () => {
            setBillingBusy(true);
            setBillingError("");
            try {
              const r = await entitlement.withToken<{ url?: string }>("/api/billing/portal", { method: "POST" });
              if (r?.url) window.location.href = r.url;
            } catch (err) {
              setBillingError(err instanceof Error ? err.message : "Could not open the billing portal.");
            } finally {
              setBillingBusy(false);
            }
          }}
          onResume={async () => {
            setBillingBusy(true);
            setBillingError("");
            try {
              const r = await entitlement.withToken<{ message?: string }>("/api/subscription/resume", {
                method: "POST",
              });
              setBillingMessage(r?.message || "");
            } catch (err) {
              setBillingError(err instanceof Error ? err.message : "Could not resume the subscription.");
            } finally {
              setBillingBusy(false);
            }
          }}
        />
      )}
      {authOpen && !isSignedIn && (
        <div className="clerk-modal" role="dialog" aria-modal="true" aria-label="Sign in">
          <div className="clerk-modal-backdrop" onClick={closeAuth} />
          <div className="clerk-modal-card">
            <button className="close" onClick={closeAuth} aria-label="Close sign in">
              ×
            </button>
            <AuthPanel />
          </div>
        </div>
      )}
      {error && (
        <div role="alert" className="error" onClick={() => setError("")}>
          {error} <span>×</span>
        </div>
      )}
      {help && (
        <section className="help panel">
          <button className="close" onClick={() => setHelp(false)}>
            ×
          </button>
          <h2>You have the controls.</h2>
          <p>
            Click the flight view to focus. Keyboard controls work while flying.
          </p>
          <p className="control-hint">
            <b>{aircraft.name}:</b> {controlHint(aircraft)}
            {isHoverCapable(aircraft) && (
              <>
                <br />
                On a phone or iPad, hold the big ▲ UP and ▼ DOWN buttons to go up and down.
              </>
            )}
          </p>
          {(aircraft.engine === "saucer"
            ? [
                ["W / R / Space", "Go UP (hold)"],
                ["S / F", "Go DOWN (hold)"],
                ["↑ / ↓", "Push forward / back"],
                ["+ / −", "Forward throttle (cruise speed)"],
                ["H", "Stop: hover in place at this altitude"],
                ["← → / A D", "Bank and turn left / right"],
                ["Q / E", "Yaw left / right"],
                ["B", "Speed warp: Mach 1.2 → Mach 4 → Mach 10 → off"],
                ["Shift+B", "Straight to Mach 10 warp (or off)"],
                ["J", "Jump: teleport 1 mile the way you're flying (hold to repeat)"],
                ["Shift+J", "Big jump: 10 miles"],
                ["I", "Invert pitch keys"],
                ["Scroll wheel", "Zoom camera in / out"],
                ["Drag on the view", "Orbit the camera (pinch to zoom on touch)"],
                ["Double-click", "Reset to the default camera"],
                ["Page Up / Page Down", "Zoom camera in / out"],
                ["[ / ]", "Smaller / larger gauges"],
                ["G", "Cycle gauge size"],
                ["C", "Cycle chase / cockpit / wing / front"],
                ["P", "Pause / resume"],
                ["O", "Autopilot on / off (set a destination first)"],
                ["M", "Mute / unmute sound"],
              ]
            : isHoverCapable(aircraft)
            ? [
                ["R / +", "Collective up: climb (hold to raise)"],
                ["F / −", "Collective down: descend / land"],
                ["H", "Hover trim: set collective to hold altitude"],
                ["↑ ↓ / W S", "Cyclic forward / back (tilt to fly)"],
                ["← → / A D", "Cyclic left / right (sideways)"],
                ["Q / E", "Pedals: yaw left / right (tail rotor)"],
                ["I", "Invert pitch keys"],
                ["Scroll wheel", "Zoom camera in / out"],
                ["Drag on the view", "Orbit the camera (pinch to zoom on touch)"],
                ["Double-click", "Reset to the default camera"],
                ["Page Up / Page Down", "Zoom camera in / out"],
                ["[ / ]", "Smaller / larger gauges"],
                ["G", "Cycle gauge size"],
                ["C", "Cycle chase / cockpit / wing / front"],
                ["P", "Pause / resume"],
                ["O", "Autopilot on / off (set a destination first)"],
                ["M", "Mute / unmute sound"],
              ]
            : [
            ["↑ / W", "Push nose down (aircraft-relative)"],
            ["↓ / S", "Pull nose up (aircraft-relative)"],
            ["← → / A D", "Roll left / right"],
            ["Q / E", "Rudder left / right"],
            ["I", "Invert pitch keys (↑ / W climbs)"],
            ["+ / − (R / F)", "Increase / decrease throttle"],
            ["Space", "Wheel brakes on the ground"],
            ["Scroll wheel", "Zoom camera in / out"],
            ["Page Up / Page Down", "Zoom camera in / out"],
            ["[ / ]", "Smaller / larger gauges"],
            ...(hasRetractableGear(aircraft.id)
              ? [["G", "Landing gear up / down (GEAR button on touch)"]]
              : [["G", "Cycle gauge size"]]),
            ["C", "Cycle chase / cockpit / wing / front"],
            ["B", "Toggle arcade speed boost"],
            ["P", "Pause / resume"],
            ["O", "Autopilot on / off (set a destination first)"],
            ["M", "Mute / unmute sound"],
          ]).map(([k, t]) => (
            <div key={k}>
              <kbd>{k}</kbd>
              <span>{t}</span>
            </div>
          ))}
          {aircraft.engine === "saucer" ? (
            <p>
              The saucer holds its altitude when you let go. W (or R or Space)
              goes straight up; S (or F) goes straight down. On a phone or iPad,
              push the stick up to go up and down to go down, or hold the big
              ▲ UP / ▼ DOWN buttons. A/D (stick left/right) bank and turn, Q and
              E yaw. Forward speed comes from the throttle (+/− or the FORWARD
              slider) and the ↑/↓ arrows; H stops and hovers. B (or the Warp
              button) is speed warp: press once for Mach 1.2, twice for Mach 4,
              three times for Mach 10, and a fourth time to turn it off. J (or
              the Jump button) teleports you 1 mile the way you are flying,
              including up or down if you are climbing or descending; hold it to
              keep jumping, and Shift+J jumps 10 miles. You keep your speed and attitude and never land
              underground. Crossing Mach 1 makes a sonic boom. It does not
              stall, and it flies at any altitude, including space.
            </p>
          ) : isHoverCapable(aircraft) ? (
            <p>
              Collective sets lift: at about {Math.round(HOVER_COLLECTIVE * 100)}%
              the {aircraft.name} hovers and holds altitude (press H to trim).
              Raise it to climb straight up, lower it to descend. Tilt the
              cyclic to fly that way; let go and the helicopter levels and
              slows to a hover. Ground effect adds lift near the ground, and
              you gain extra lift above about {fmtInt(speedFromKt(20, units))} {speedUnit(units)}. Land gently (under
              about {units === "metric" ? "3.5 m/s" : "700 ft/min"}, level, slow) anywhere flat and you stay put;
              raise the collective to take off again. Helicopters do not stall.
            </p>
          ) : (
          <p>
            Bank to turn. Touch down gently (under about {units === "metric" ? "5 m/s" : "1,000 ft/min"}, wings
            level) to land and roll out; Space brakes. Keep airspeed above {fmtInt(speedFromKt(stallKnots(aircraft), units))} {speedUnit(units)} in
            the {aircraft.name}. Autopilot holds altitude and speed and flies a
            great-circle to your destination, then circles in a hold. Manual
            stick or throttle input disengages it. Spawn height automatically
            clears terrain by at least {units === "metric" ? "150 m" : "500 ft"}. Simplified recreational physics.
            {hasRetractableGear(aircraft.id) && (
              <>
                {" "}Landing gear: press G (or tap GEAR) to retract or extend it; it
                folds up in about 1.6 s and trims a little drag. It starts down on
                the ground and up when you start in the air. Below{" "}
                {units === "metric" ? "150 m" : "500 ft"} with the gear up and
                descending you get a GEAR UP warning; on a slow, low approach it
                extends automatically, and it is locked down while on the ground.
              </>
            )}
          </p>
          )}
        </section>
      )}
      {credits && (
        <section className="credits panel" role="dialog" aria-label="Credits">
          <button className="close" onClick={() => setCredits(false)}>
            ×
          </button>
          <h2>Aircraft credits</h2>
          <p>
            Models are used under open licenses. Sounds are procedural (no
            sampled recordings).
          </p>
          {AIRCRAFT.map((item) => (
            <div key={item.id} className="credit-row">
              <strong>{item.name}</strong>
              <span>
                {item.credit.title} by {item.credit.author} ·{" "}
                <a href={item.credit.licenseUrl} target="_blank" rel="noreferrer">
                  {item.credit.license}
                </a>
              </span>
              <small>
                {item.credit.modifications}{" "}
                <a href={item.credit.sourceUrl} target="_blank" rel="noreferrer">
                  Source
                </a>
              </small>
            </div>
          ))}
        </section>
      )}
      {googleSettings && (
        <div className="google-settings-backdrop">
          <section
            className="google-settings panel"
            role="dialog"
            aria-modal="true"
            aria-label="Google 3D settings"
          >
            <button
              className="close"
              aria-label="Close Google settings"
              onClick={() => {
                setGoogleSettings(false);
                setError("");
              }}
            >
              ×
            </button>
            <h2>Connect Google 3D</h2>
            <p>
              Paste your Google Maps Platform <strong>Map Tiles API</strong>{" "}
              key. Restrict it to this website in Google Cloud.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void togglePhoto(googleKey.trim());
              }}
            >
              <label htmlFor="google-key">Google Maps API key</label>
              <input
                id="google-key"
                type="password"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                required
                minLength={10}
                value={googleKey}
                onChange={(e) => setGoogleKey(e.target.value)}
                placeholder="Paste your API key"
              />
              <small>
                Used only in this browser session. No key is saved to the
                repository.
              </small>
              <p className="billing-note">
                Loading Google tiles can incur Google usage charges.
              </p>
              <button
                className="launch"
                disabled={photoLoading || !googleKey.trim()}
                type="submit"
              >
                Load Google 3D ↗
              </button>
            </form>
          </section>
        </div>
      )}
      <footer>
        <span>
          ◈ WORLD EXPLORER <span className="muted">/</span>{" "}
          {flying ? "IN FLIGHT" : "PREFLIGHT"}
        </span>
        <div>
          <button
            disabled={photoLoading}
            onClick={() => {
              if (!entitlement.canFly) {
                if (!isSignedIn) setAuthOpen(true);
                else setPaywall(true);
                return;
              }
              void togglePhoto(googleKey || undefined);
            }}
          >
            {photoLoading
              ? "Loading Google 3D…"
              : photo
                ? "● Google 3D"
                : "○ Enable Google 3D"}
          </button>
          {!entitlement.canFly && isSignedIn && (
            <button onClick={() => setPaywall(true)}>Unlock Google 3D</button>
          )}
          <button
            className="mute-toggle"
            aria-pressed={muted}
            onClick={toggleMute}
          >
            {soundLabel} · M
          </button>
          <span className="muted">
            {photo
              ? "Google usage may be billed"
              : "Free scenery · no key required"}
          </span>
          <a className="legal-link" href="/terms">Terms</a>
          <a className="legal-link" href="/privacy">Privacy</a>
        </div>
      </footer>
    </main>
  );
}
const SHORT_LABEL: Record<string, string> = {
  AIRSPEED: "SPD",
  ALTITUDE: "ALT",
  "VERTICAL SPEED": "VS",
  THROTTLE: "THR",
  COLLECTIVE: "COLL",
  FORWARD: "FWD",
  CLEARANCE: "AGL",
};
function Instrument({
  label,
  value,
  unit,
}: {
  label: string;
  value: string | number;
  unit: string;
}) {
  return (
    <div className="instrument">
      <small>
        <span className="lbl-full">{label}</span>
        <span className="lbl-short">{SHORT_LABEL[label] || label}</span>
      </small>
      <strong>{value}</strong>
      <span>{unit}</span>
    </div>
  );
}
const clerkAppearance = {
  // Clerk Core 3 renamed appearance.layout to appearance.options.
  options: {
    logoImageUrl: "/brand/logo-dark.png",
    logoPlacement: "inside" as const,
  },
  variables: {
    colorPrimary: "#a4f4be",
    colorPrimaryForeground: "#04140b",
    colorBackground: "#0f1f2a",
    colorForeground: "#ffffff",
    colorText: "#ffffff",
    colorTextSecondary: "#c9dde6",
    colorMutedForeground: "#c9dde6",
    colorInput: "#183342",
    colorInputBackground: "#183342",
    colorInputForeground: "#ffffff",
    colorInputText: "#ffffff",
    colorNeutral: "#ffffff",
    colorDanger: "#ff8a8a",
    fontSize: "15px",
    borderRadius: "8px",
  },
  elements: {
    rootBox: { width: "100%" },
    cardBox: {
      width: "100%",
      background: "#0f1f2a",
      border: "1px solid #3b5a6b",
      boxShadow: "0 24px 60px rgba(0,0,0,0.6)",
    },
    card: { background: "#0f1f2a", boxShadow: "none" },
    footer: { background: "#0b1820" },
    logoBox: { height: "40px", justifyContent: "center" },
    logoImage: { height: "36px", width: "auto" },
    headerTitle: { color: "#ffffff", fontSize: "20px" },
    headerSubtitle: { color: "#c9dde6" },
    formFieldLabel: { color: "#ffffff", fontWeight: 600 },
    formFieldInput: {
      background: "#183342",
      color: "#ffffff",
      border: "1px solid #4d7487",
    },
    formButtonPrimary: { color: "#04140b", fontWeight: 700 },
    footerActionText: { color: "#c9dde6" },
    footerActionLink: { color: "#a4f4be", fontWeight: 600 },
    dividerText: { color: "#c9dde6" },
    socialButtonsBlockButton: { color: "#ffffff", border: "1px solid #4d7487" },
  },
};
const INVERT_KEY = "maddflight-invert-pitch";
function readInvertPitch(): boolean {
  try {
    return localStorage.getItem(INVERT_KEY) === "1";
  } catch {
    return false;
  }
}
function Root() {
  if (window.location.pathname.startsWith("/admin")) return <AdminPage />;
  return <App />;
}
createRoot(document.getElementById("root")!).render(
  <ClerkProvider
    publishableKey={clerkPublishableKey}
    proxyUrl={window.location.origin + "/__clerk"}
    appearance={clerkAppearance}
    signInUrl="/"
    signUpUrl="/"
  >
    <ErrorBoundary>
      <Root />
    </ErrorBoundary>
  </ClerkProvider>,
);
