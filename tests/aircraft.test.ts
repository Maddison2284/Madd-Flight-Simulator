import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AIRCRAFT, DEFAULT_AIRCRAFT_ID, aircraftById, stallKnots } from "../src/aircraft.ts";
import { DEFAULT_PERFORMANCE, spawn, step } from "../src/physics.ts";

test("catalog has the 11-aircraft v1 ladder with commercial-ok model files", () => {
  assert.equal(AIRCRAFT.length, 11);
  assert.equal(DEFAULT_AIRCRAFT_ID, "c172");
  for (const item of AIRCRAFT) {
    assert.ok(item.uri.startsWith("/models/"));
    const path = new URL(`../public${item.uri}`, import.meta.url);
    const bytes = readFileSync(path);
    assert.equal(bytes.readUInt32LE(0), 0x46546c67);
    assert.equal(bytes.readUInt32LE(4), 2);
    assert.equal(bytes.readUInt32LE(8), bytes.length);
    assert.ok(bytes.length > 1000);
    const thumb = readFileSync(new URL(`../public/thumbs/${item.id}.webp`, import.meta.url));
    assert.equal(thumb.subarray(0, 4).toString("ascii"), "RIFF");
    assert.equal(thumb.subarray(8, 12).toString("ascii"), "WEBP");
    assert.ok(thumb.length > 400);
    assert.match(item.credit.license, /CC0|CC BY/);
    assert.ok(item.performance.stallSpeed > 0);
    assert.ok(item.radiusMeters > 0);
  }
});

test("removed BJ-35 and unknown saved ids fall back to the default aircraft", () => {
  assert.equal(aircraftById("bj35").id, DEFAULT_AIRCRAFT_ID);
  assert.equal(aircraftById("nope").id, DEFAULT_AIRCRAFT_ID);
  assert.equal(aircraftById(null).id, DEFAULT_AIRCRAFT_ID);
  assert.ok(!AIRCRAFT.some((a) => /bj-?35/i.test(a.id + a.name)));
});

test("per-aircraft stall and spawn clamps differ from the default jet", () => {
  const cessna = aircraftById("c172");
  const stalled = spawn(0, 0, 1000, 0, 10, false, cessna.performance);
  assert.equal(stalled.speed, cessna.performance.stallSpeed);
  const fast = spawn(0, 0, 1000, 0, 400, false, cessna.performance);
  assert.equal(fast.speed, cessna.performance.spawnMax);
  const f = spawn(0, 0, 1000, 0, 120, false, cessna.performance);
  f.speed = 20;
  const n = step(f, { pitch: 0, roll: 0, yaw: 0, throttle: 0 }, 0.05, 0, cessna.performance);
  assert.equal(n.stall, 20 < cessna.performance.stallSpeed);
  assert.ok(stallKnots(cessna) < 55);
});
