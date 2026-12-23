/** Vehicle ladder, flight-hour unlocks, and All-Fleet Pass helpers.
 * Shared by the Worker, the client, and unit tests. Pro removes the trial
 * cap only; vehicles still unlock by lifetime flight hours or a one-time
 * purchase. Admins always have every vehicle. */

export const STARTER_AIRCRAFT_ID = "c172";
export const ALL_FLEET_SKU = "all-fleet";
export const ALL_FLEET_PRICE_CENTS = 2499;
export const ALL_FLEET_PRICE_LABEL = "$24.99";

export type VehicleSku = {
  id: string;
  hours: number;
  priceCents: number;
  priceLabel: string;
  envKey: string | null;
};

/** Existing 6 plus the five v1 additions, in hangar order. */
export const VEHICLE_LADDER: VehicleSku[] = [
  { id: "c172", hours: 0, priceCents: 0, priceLabel: "Free", envKey: null },
  { id: "bell206", hours: 0.5, priceCents: 199, priceLabel: "$1.99", envKey: "STRIPE_PRICE_UNLOCK_BELL206" },
  { id: "evtol", hours: 1, priceCents: 199, priceLabel: "$1.99", envKey: "STRIPE_PRICE_UNLOCK_EVTOL" },
  { id: "citation", hours: 2, priceCents: 299, priceLabel: "$2.99", envKey: "STRIPE_PRICE_UNLOCK_CITATION" },
  { id: "a320", hours: 4, priceCents: 399, priceLabel: "$3.99", envKey: "STRIPE_PRICE_UNLOCK_A320" },
  { id: "b787", hours: 7, priceCents: 499, priceLabel: "$4.99", envKey: "STRIPE_PRICE_UNLOCK_B787" },
  { id: "a380", hours: 10, priceCents: 499, priceLabel: "$4.99", envKey: "STRIPE_PRICE_UNLOCK_A380" },
  { id: "fighter", hours: 15, priceCents: 699, priceLabel: "$6.99", envKey: "STRIPE_PRICE_UNLOCK_FIGHTER" },
  { id: "sr71", hours: 22, priceCents: 799, priceLabel: "$7.99", envKey: "STRIPE_PRICE_UNLOCK_SR71" },
  { id: "shuttle", hours: 30, priceCents: 999, priceLabel: "$9.99", envKey: "STRIPE_PRICE_UNLOCK_SHUTTLE" },
  { id: "saucer", hours: 40, priceCents: 999, priceLabel: "$9.99", envKey: "STRIPE_PRICE_UNLOCK_SAUCER" },
];

export const VEHICLE_IDS = VEHICLE_LADDER.map((v) => v.id);
export const PAID_VEHICLE_IDS = VEHICLE_LADDER.filter((v) => v.priceCents > 0).map((v) => v.id);

export type UnlockState = {
  admin?: boolean;
  flightTimeMs: number;
  unlockedVehicles?: string[] | null;
  allFleetPass?: boolean;
};

export type VehicleStatus = {
  id: string;
  unlocked: boolean;
  hoursRequired: number;
  hoursFlown: number;
  hoursRemaining: number;
  progress: number;
  priceCents: number;
  priceLabel: string;
  purchased: boolean;
};

const HOUR_MS = 3_600_000;

export function flightHoursFromMs(ms: number): number {
  return Math.max(0, Number(ms) || 0) / HOUR_MS;
}

export function vehicleById(id: string | null | undefined): VehicleSku | undefined {
  return VEHICLE_LADDER.find((v) => v.id === id);
}

export function isKnownUnlockSku(sku: string): boolean {
  return sku === ALL_FLEET_SKU || PAID_VEHICLE_IDS.includes(sku);
}

export function purchasedSet(unlockedVehicles: string[] | null | undefined): Set<string> {
  return new Set((unlockedVehicles || []).filter((id) => VEHICLE_IDS.includes(id)));
}

export function isVehicleUnlocked(id: string, state: UnlockState): boolean {
  const spec = vehicleById(id);
  if (!spec) return false;
  if (state.admin || state.allFleetPass) return true;
  if (spec.hours <= 0) return true;
  if (purchasedSet(state.unlockedVehicles).has(id)) return true;
  return flightHoursFromMs(state.flightTimeMs) + 1e-9 >= spec.hours;
}

export function unlockedVehicleIds(state: UnlockState): string[] {
  return VEHICLE_LADDER.filter((v) => isVehicleUnlocked(v.id, state)).map((v) => v.id);
}

export function vehicleStatus(id: string, state: UnlockState): VehicleStatus | null {
  const spec = vehicleById(id);
  if (!spec) return null;
  const hoursFlown = flightHoursFromMs(state.flightTimeMs);
  const unlocked = isVehicleUnlocked(id, state);
  const hoursRemaining = unlocked ? 0 : Math.max(0, spec.hours - hoursFlown);
  const progress = spec.hours <= 0 ? 1 : Math.max(0, Math.min(1, hoursFlown / spec.hours));
  return {
    id,
    unlocked,
    hoursRequired: spec.hours,
    hoursFlown,
    hoursRemaining,
    progress: unlocked ? 1 : progress,
    priceCents: spec.priceCents,
    priceLabel: spec.priceLabel,
    purchased: Boolean(state.allFleetPass || purchasedSet(state.unlockedVehicles).has(id)),
  };
}

export function fleetStatus(state: UnlockState): VehicleStatus[] {
  return VEHICLE_LADDER.map((v) => vehicleStatus(v.id, state)!);
}

/** Highest ladder aircraft the player can fly, else the starter. */
export function highestUnlockedId(state: UnlockState): string {
  let best = STARTER_AIRCRAFT_ID;
  for (const v of VEHICLE_LADDER) {
    if (isVehicleUnlocked(v.id, state)) best = v.id;
  }
  return best;
}

/** Keep a requested id only when it exists and is unlocked. */
export function resolveFlyableAircraftId(
  requested: string | null | undefined,
  state: UnlockState,
): string {
  if (requested && isVehicleUnlocked(requested, state)) return requested;
  if (requested && vehicleById(requested)) return STARTER_AIRCRAFT_ID;
  return STARTER_AIRCRAFT_ID;
}

export function newlyUnlockedByFlight(
  prevMs: number,
  nextMs: number,
  state: Omit<UnlockState, "flightTimeMs">,
): string[] {
  const before = new Set(unlockedVehicleIds({ ...state, flightTimeMs: prevMs }));
  return unlockedVehicleIds({ ...state, flightTimeMs: nextMs }).filter((id) => !before.has(id));
}

export function formatHours(hours: number): string {
  const n = Math.max(0, hours);
  return n >= 10 ? n.toFixed(1) : n.toFixed(1);
}

export function progressLabel(status: VehicleStatus): string {
  if (status.unlocked) return "Unlocked";
  return `${formatHours(status.hoursFlown)} / ${status.hoursRequired.toFixed(1)} hr flown — ${formatHours(status.hoursRemaining)} hr to unlock`;
}

export type UnlockMeta = {
  unlockedVehicles?: string[];
  allFleetPass?: boolean;
};

/** Idempotent grant: repeating the same purchase never removes unlocks. */
export function mergeVehicleUnlock(meta: UnlockMeta, sku: string): UnlockMeta {
  if (sku === ALL_FLEET_SKU) {
    return {
      ...meta,
      allFleetPass: true,
      unlockedVehicles: [...VEHICLE_IDS],
    };
  }
  if (!PAID_VEHICLE_IDS.includes(sku)) return { ...meta };
  const next = new Set(meta.unlockedVehicles || []);
  next.add(sku);
  next.add(STARTER_AIRCRAFT_ID);
  return {
    ...meta,
    unlockedVehicles: VEHICLE_IDS.filter((id) => next.has(id) || id === STARTER_AIRCRAFT_ID),
    allFleetPass: Boolean(meta.allFleetPass),
  };
}

export function ownsAllCurrentVehicles(state: UnlockState): boolean {
  return VEHICLE_LADDER.every((v) => isVehicleUnlocked(v.id, state));
}

export const UNLOCK_UNCONFIGURED_MESSAGE =
  "Paid vehicle unlocks are not available yet. Keep flying to unlock this aircraft with flight hours, or try again after checkout is configured.";
