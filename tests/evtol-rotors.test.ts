import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aircraftById } from "../src/aircraft.ts";
import { spawnAircraft } from "../src/flight-model.ts";
import { ROTOR_PARTS, partNodes, targetRpm } from "../src/rotors.ts";

function glbNodeNames(path: URL) {
  const bytes = readFileSync(path);
  const jsonLen = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLen).toString("utf8"));
  return new Set((json.nodes as { name?: string }[]).map((n) => n.name));
}

test("eVTOL rotors are rigged with alternating directions and readable spin rates", () => {
  const parts = ROTOR_PARTS.evtol;
  assert.equal(parts.length, 8);
  assert.deepEqual(
    parts.map((p) => p.node),
    ["mf_rotor_1", "mf_rotor_2", "mf_rotor_3", "mf_rotor_4", "mf_rotor_5", "mf_rotor_6", "mf_rotor_7", "mf_rotor_8"],
  );
  for (const p of parts) {
    assert.equal(p.axis.x, 1);
    assert.equal(p.axis.y, 0);
    assert.equal(p.axis.z, 0);
    // Under ~60°/frame at 60 fps so a 3-blade prop does not alias.
    assert.ok((p.rps * 360) / 60 < 60, `${p.node} rps ${p.rps}`);
  }
  // Checkerboard: neighbours along a row and front/rear on the same boom oppose.
  for (let i = 0; i < 4; i++) {
    assert.equal(parts[i].dir, i % 2 === 0 ? 1 : -1);
    assert.equal(parts[i + 4].dir, -parts[i].dir);
    if (i < 3) assert.equal(parts[i].dir, -parts[i + 1].dir);
  }
  const names = glbNodeNames(new URL("../public/models/evtol.glb", import.meta.url));
  for (const name of parts.flatMap(partNodes)) assert.ok(names.has(name), name);
});

test("eVTOL rotor RPM follows the governed rotorcraft curve", () => {
  const a = aircraftById("evtol");
  const f = spawnAircraft(a, 37, -122, 300, 90, 0, false, false);
  f.throttle = 0;
  assert.ok(Math.abs(targetRpm(a, f) - 0.92) < 1e-9);
  f.throttle = 1;
  assert.equal(targetRpm(a, f), 1);
  f.crashed = true;
  assert.equal(targetRpm(a, f), 0);
});
