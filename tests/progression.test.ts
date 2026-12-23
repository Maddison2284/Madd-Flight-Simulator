import { test } from "node:test";
import assert from "node:assert/strict";
import { applyTrialHeartbeat, computeEntitlement, emptyTrial } from "../src/billing.ts";
import { DEFAULT_AIRCRAFT_ID } from "../src/aircraft.ts";
import {
  ALL_FLEET_PRICE_CENTS,
  ALL_FLEET_SKU,
  STARTER_AIRCRAFT_ID,
  VEHICLE_LADDER,
  flightHoursFromMs,
  isVehicleUnlocked,
  mergeVehicleUnlock,
  newlyUnlockedByFlight,
  ownsAllCurrentVehicles,
  progressLabel,
  resolveFlyableAircraftId,
  unlockedVehicleIds,
  vehicleStatus,
} from "../src/progression.ts";

const HOUR = 3_600_000;

test("v1 ladder has 11 aircraft, Cessna starter, and the listed hour/price gates", () => {
  assert.equal(VEHICLE_LADDER.length, 11);
  assert.equal(DEFAULT_AIRCRAFT_ID, "c172");
  assert.equal(STARTER_AIRCRAFT_ID, "c172");
  assert.deepEqual(
    VEHICLE_LADDER.map((v) => [v.id, v.hours, v.priceCents]),
    [
      ["c172", 0, 0],
      ["bell206", 0.5, 199],
      ["evtol", 1, 199],
      ["citation", 2, 299],
      ["a320", 4, 399],
      ["b787", 7, 499],
      ["a380", 10, 499],
      ["fighter", 15, 699],
      ["sr71", 22, 799],
      ["shuttle", 30, 999],
      ["saucer", 40, 999],
    ],
  );
  assert.equal(ALL_FLEET_PRICE_CENTS, 2499);
  const paid = VEHICLE_LADDER.reduce((sum, v) => sum + v.priceCents, 0);
  assert.equal(paid, 5590);
});

test("lifetime flight time accumulates with the same anti-spoof heartbeat for later unlock checks", () => {
  let trial = emptyTrial();
  let now = 10_000;
  for (let i = 0; i < 8; i++) {
    now += 10_000;
    trial = applyTrialHeartbeat(trial, 10_000, now);
  }
  assert.ok(trial.ms >= 70_000);
  const spoof = applyTrialHeartbeat(trial, 60_000, now + 1000);
  assert.ok(spoof.ms - trial.ms <= 15_000);
});

test("flight hours unlock vehicles and Pro does not skip the ladder", () => {
  const fresh = { flightTimeMs: 0 };
  assert.equal(isVehicleUnlocked("c172", fresh), true);
  assert.equal(isVehicleUnlocked("bell206", fresh), false);
  assert.equal(isVehicleUnlocked("citation", { flightTimeMs: 2 * HOUR }), true);
  assert.equal(isVehicleUnlocked("saucer", { flightTimeMs: 39.9 * HOUR }), false);
  assert.equal(isVehicleUnlocked("saucer", { flightTimeMs: 40 * HOUR }), true);
  const pro = computeEntitlement({
    trial: { ms: 10 * 60 * 1000, updatedAt: 1 },
    plan: "pro-month",
    periodEnd: Date.now() + 86_400_000,
    now: Date.now(),
  });
  assert.equal(pro.entitled, true);
  assert.equal(isVehicleUnlocked("fighter", { flightTimeMs: pro.trialUsedMs }), false);
});

test("admins and the All-Fleet Pass unlock every current vehicle", () => {
  assert.equal(unlockedVehicleIds({ admin: true, flightTimeMs: 0 }).length, 11);
  assert.equal(isVehicleUnlocked("saucer", { flightTimeMs: 0, allFleetPass: true }), true);
  assert.equal(ownsAllCurrentVehicles({ flightTimeMs: 0, allFleetPass: true }), true);
});

test("one-time purchases unlock a single vehicle and merge idempotently", () => {
  const first = mergeVehicleUnlock({}, "bell206");
  assert.deepEqual(first.unlockedVehicles, ["c172", "bell206"]);
  const again = mergeVehicleUnlock(first, "bell206");
  assert.deepEqual(again.unlockedVehicles, ["c172", "bell206"]);
  const fleet = mergeVehicleUnlock(again, ALL_FLEET_SKU);
  assert.equal(fleet.allFleetPass, true);
  const fleetAgain = mergeVehicleUnlock(fleet, ALL_FLEET_SKU);
  assert.equal(fleetAgain.allFleetPass, true);
  assert.equal(isVehicleUnlocked("sr71", { flightTimeMs: 0, ...fleetAgain }), true);
});

test("locked or unknown persisted aircraft fall back to the starter", () => {
  assert.equal(resolveFlyableAircraftId("citation", { flightTimeMs: 0 }), "c172");
  assert.equal(resolveFlyableAircraftId("nope", { flightTimeMs: 0 }), "c172");
  assert.equal(resolveFlyableAircraftId("bell206", { flightTimeMs: 0.5 * HOUR }), "bell206");
  assert.equal(resolveFlyableAircraftId("fighter", { admin: true, flightTimeMs: 0 }), "fighter");
});

test("progress labels and newly unlocked vehicles follow flight hours", () => {
  const status = vehicleStatus("citation", { flightTimeMs: 0.3 * HOUR })!;
  assert.equal(status.unlocked, false);
  assert.match(progressLabel(status), /0\.3 \/ 2\.0 hr flown — 1\.7 hr to unlock/);
  assert.deepEqual(newlyUnlockedByFlight(0.4 * HOUR, 0.5 * HOUR, {}), ["bell206"]);
  assert.equal(flightHoursFromMs(HOUR), 1);
});
