// Splits the baked-in rotor / propeller blades out of the source GLBs into
// separately named nodes (pivot at the hub) and adds translucent motion-blur
// discs, so the app can spin them with Cesium nodeTransformations.
// Usage (deps are not part of the app build):
//   npm i --no-save @gltf-transform/core @gltf-transform/extensions
//   node scripts/rig-rotors.mjs <sourceModelDir> public/models
//   node scripts/rig-rotors.mjs public/models public/models evtol.glb
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import path from "node:path";

const [srcDir, outDir, onlyFile] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** Rig specs in native glTF model coordinates (Y up). axis: spin axis index. */
const RIGS = {
  "bell206.glb": [
    { name: "mf_main_rotor", pivot: [-0.495, 1.32, 0], axis: 1, radius: 5.7,
      pick: (min, max) => min[1] >= 1.14 },
    { name: "mf_tail_rotor", pivot: [5.12, 0.235, 0.17], axis: 2, radius: 0.85,
      pick: (min, max) => min[0] >= 4.2 && max[0] <= 6.0 && min[1] >= 0.05 && max[1] <= 0.45 && min[2] >= 0.1 && max[2] <= 0.25 },
  ],
  "c172.glb": [
    { name: "mf_prop", pivot: [-3.78, -0.13, 0.01], axis: 0, radius: 0.95,
      pick: (min, max) => max[0] <= -3.7 && min[0] >= -4.2 },
  ],
};

function components(prim) {
  const pos = prim.getAttribute("POSITION");
  const n = pos.getCount();
  const idx = prim.getIndices();
  const tri = idx ? Array.from(idx.getArray()) : [...Array(n).keys()];
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  const seen = new Map();
  for (let i = 0; i < n; i++) {
    const k = pos.getElement(i, []).map((x) => Math.round(x * 1000)).join(",");
    if (seen.has(k)) union(i, seen.get(k)); else seen.set(k, i);
  }
  for (let t = 0; t < tri.length; t += 3) { union(tri[t], tri[t + 1]); union(tri[t], tri[t + 2]); }
  const comps = new Map();
  for (let t = 0; t < tri.length; t += 3) {
    const r = find(tri[t]);
    if (!comps.has(r)) comps.set(r, { tris: [], min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] });
    const c = comps.get(r);
    c.tris.push(t);
    for (const j of tri.slice(t, t + 3)) {
      const v = pos.getElement(j, []);
      for (let d = 0; d < 3; d++) { c.min[d] = Math.min(c.min[d], v[d]); c.max[d] = Math.max(c.max[d], v[d]); }
    }
  }
  return { tri, comps: [...comps.values()] };
}

function discMesh(doc, rig, buffer) {
  const seg = 64, r0 = rig.radius * 0.12, R = rig.radius;
  const rings = [r0, R * 0.55, R * 0.9, R];
  const alpha = [0.12, 0.3, 0.42, 0.18];
  const pos = [], col = [], ind = [];
  const [a, b] = [0, 1, 2].filter((d) => d !== rig.axis);
  for (let i = 0; i <= seg; i++) {
    const t = (i / seg) * Math.PI * 2;
    rings.forEach((r, k) => {
      const p = [0, 0, 0]; p[a] = Math.cos(t) * r; p[b] = Math.sin(t) * r;
      pos.push(...p); col.push(0.12, 0.12, 0.13, alpha[k]);
    });
  }
  const per = rings.length;
  for (let i = 0; i < seg; i++)
    for (let k = 0; k < per - 1; k++) {
      const q = i * per + k, w = (i + 1) * per + k;
      ind.push(q, w, q + 1, q + 1, w, w + 1);
    }
  const mat = doc.createMaterial(rig.name + "_disc_mat").setBaseColorFactor([1, 1, 1, 1])
    .setAlphaMode("BLEND").setDoubleSided(true).setMetallicFactor(0).setRoughnessFactor(1);
  const prim = doc.createPrimitive().setMaterial(mat)
    .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(pos)).setBuffer(buffer))
    .setAttribute("COLOR_0", doc.createAccessor().setType("VEC4").setArray(new Float32Array(col)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint16Array(ind)).setBuffer(buffer));
  return doc.createMesh(rig.name + "_disc").addPrimitive(prim);
}

for (const [file, rigs] of Object.entries(RIGS)) {
  if (onlyFile && onlyFile !== file) continue;
  const doc = await io.read(path.join(srcDir, file));
  const root = doc.getRoot();
  const buffer = root.listBuffers()[0];
  const scene = root.listScenes()[0];
  for (const rig of rigs) {
    const spun = doc.createNode(rig.name).setTranslation(rig.pivot);
    let moved = 0;
    for (const node of root.listNodes()) {
      const mesh = node.getMesh();
      if (!mesh || node.getName().startsWith("mf_")) continue;
      for (const prim of mesh.listPrimitives()) {
        const { tri, comps } = components(prim);
        const take = new Set();
        for (const c of comps) if (rig.pick(c.min, c.max)) c.tris.forEach((t) => take.add(t));
        if (!take.size) continue;
        const keep = [], picked = [];
        for (let t = 0; t < tri.length; t += 3) (take.has(t) ? picked : keep).push(tri[t], tri[t + 1], tri[t + 2]);
        // New primitive holding only the picked triangles, re-centred on the pivot.
        const remap = new Map(); const order = [];
        for (const v of picked) if (!remap.has(v)) { remap.set(v, order.length); order.push(v); }
        const np = doc.createPrimitive().setMaterial(prim.getMaterial());
        for (const sem of prim.listSemantics()) {
          const src = prim.getAttribute(sem);
          const size = src.getElementSize();
          const arr = new Float32Array(order.length * size);
          order.forEach((v, i) => {
            const el = src.getElement(v, []);
            if (sem === "POSITION") for (let d = 0; d < 3; d++) el[d] -= rig.pivot[d];
            arr.set(el, i * size);
          });
          np.setAttribute(sem, doc.createAccessor().setType(src.getType()).setArray(arr).setBuffer(buffer));
        }
        np.setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(picked.map((v) => remap.get(v)))).setBuffer(buffer));
        const idx = prim.getIndices();
        const KeepArr = order.length > 65535 || prim.getAttribute("POSITION").getCount() > 65535 ? Uint32Array : Uint32Array;
        if (idx) idx.setArray(new KeepArr(keep));
        else prim.setIndices(doc.createAccessor().setType("SCALAR").setArray(new KeepArr(keep)).setBuffer(buffer));
        spun.setMesh(doc.createMesh(rig.name + "_blades").addPrimitive(np));
        moved += picked.length / 3;
      }
    }
    if (!moved) throw new Error(`${file}: nothing picked for ${rig.name}`);
    const disc = doc.createNode(rig.name + "_disc").setTranslation(rig.pivot).setScale([0.001, 0.001, 0.001]).setMesh(discMesh(doc, rig, buffer));
    scene.addChild(spun).addChild(disc);
    console.log(file, rig.name, "triangles moved", moved);
  }
  await io.write(path.join(outDir, file), doc);
}

// --- eVTOL (amvlab): 8 boom props baked into one mesh, with a non-identity
// node transform (rotation + negative scale). Blade islands are picked in
// world space, baked onto scene-root nodes at each hub, and spun about glTF X
// (the fuselage axis after the node transform). No tail pusher on this model.

function mat4FromNode(node) {
  const t = node.getTranslation(),
    r = node.getRotation(),
    s = node.getScale();
  const [x, y, z, w] = r;
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  return [
    (1 - 2 * (yy + zz)) * s[0], 2 * (xy + wz) * s[0], 2 * (xz - wy) * s[0], 0,
    2 * (xy - wz) * s[1], (1 - 2 * (xx + zz)) * s[1], 2 * (yz + wx) * s[1], 0,
    2 * (xz + wy) * s[2], 2 * (yz - wx) * s[2], (1 - 2 * (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}
function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
function xform(m, p) {
  return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
}
function xformNormal(m, n) {
  // Inverse-transpose of the upper 3×3, then renormalize. Uniform scale
  // (including a negative sign) reduces to rotating the scaled normal.
  const x = m[0] * n[0] + m[4] * n[1] + m[8] * n[2];
  const y = m[1] * n[0] + m[5] * n[1] + m[9] * n[2];
  const z = m[2] * n[0] + m[6] * n[1] + m[10] * n[2];
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}
function det3(m) {
  return (
    m[0] * (m[5] * m[10] - m[9] * m[6]) -
    m[4] * (m[1] * m[10] - m[9] * m[2]) +
    m[8] * (m[1] * m[6] - m[5] * m[2])
  );
}
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function walk(node, parentM, acc) {
  const m = mul(parentM, mat4FromNode(node));
  const mesh = node.getMesh();
  if (mesh) for (const prim of mesh.listPrimitives()) acc.push({ node, prim, worldM: m });
  for (const c of node.listChildren()) walk(c, m, acc);
}

function worldIslands(prim, worldM) {
  const pos = prim.getAttribute("POSITION");
  const n = pos.getCount();
  const idx = prim.getIndices();
  const tri = idx ? Array.from(idx.getArray()) : [...Array(n).keys()];
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a, b) => {
    a = find(a);
    b = find(b);
    if (a !== b) parent[a] = b;
  };
  for (let t = 0; t < tri.length; t += 3) {
    union(tri[t], tri[t + 1]);
    union(tri[t], tri[t + 2]);
  }
  const world = [];
  for (let i = 0; i < n; i++) world.push(xform(worldM, pos.getElement(i, [])));
  const comps = new Map();
  for (let t = 0; t < tri.length; t += 3) {
    const r = find(tri[t]);
    if (!comps.has(r)) comps.set(r, { tris: [], min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] });
    const c = comps.get(r);
    c.tris.push(t);
    for (const j of tri.slice(t, t + 3)) {
      const v = world[j];
      for (let d = 0; d < 3; d++) {
        c.min[d] = Math.min(c.min[d], v[d]);
        c.max[d] = Math.max(c.max[d], v[d]);
      }
    }
  }
  return { tri, world, comps: [...comps.values()] };
}

function centroid(c) {
  return [(c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2, (c.min[2] + c.max[2]) / 2];
}
function sizeOf(c) {
  return [c.max[0] - c.min[0], c.max[1] - c.min[1], c.max[2] - c.min[2]];
}
function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

async function rigEvtol(file) {
  const doc = await io.read(path.join(srcDir, file));
  const root = doc.getRoot();
  if (root.listNodes().some((n) => n.getName().startsWith("mf_rotor_"))) {
    console.log(file, "already rigged, skipping");
    return;
  }
  const buffer = root.listBuffers()[0];
  const scene = root.getDefaultScene() || root.listScenes()[0];
  const acc = [];
  for (const n of scene.listChildren()) walk(n, I, acc);
  if (acc.length !== 1) throw new Error(`${file}: expected one mesh primitive, got ${acc.length}`);
  const { node, prim, worldM } = acc[0];
  const { tri, world, comps } = worldIslands(prim, worldM);
  const flip = det3(worldM) < 0;

  const hubs = comps
    .filter((c) => {
      const s = sizeOf(c);
      return c.tris.length >= 50 && c.tris.length <= 60 && s[0] > 0.6 && s[0] < 0.9 && s[1] < 0.4 && s[2] < 0.4;
    })
    .map((c) => ({ c, pivot: centroid(c) }));
  if (hubs.length !== 8) throw new Error(`${file}: expected 8 prop hubs, found ${hubs.length}`);
  // Rear row (negative X) then front row, each left-to-right in +Z.
  hubs.sort((a, b) => Math.sign(a.pivot[0]) - Math.sign(b.pivot[0]) || a.pivot[2] - b.pivot[2]);

  const assigned = hubs.map(() => []);
  for (const c of comps) {
    const s = sizeOf(c);
    if (s[0] >= 0.08) continue;
    const span = Math.max(s[1], s[2]);
    if (span > 1.25) continue;
    const ctr = centroid(c);
    let best = -1, bestD = 1.35;
    for (let i = 0; i < hubs.length; i++) {
      const d = dist(ctr, hubs[i].pivot);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) assigned[best].push(c);
  }

  const drop = new Set();
  const nrm = prim.getAttribute("NORMAL");
  for (let i = 0; i < hubs.length; i++) {
    const blades = assigned[i];
    if (blades.length < 12) throw new Error(`${file}: hub ${i} picked only ${blades.length} blade islands`);
    const bladeX = blades.reduce((s, c) => s + centroid(c)[0], 0) / blades.length;
    const pivot = [bladeX, hubs[i].pivot[1], hubs[i].pivot[2]];
    const take = [];
    for (const c of blades) for (const t of c.tris) take.push(t);
    take.sort((a, b) => a - b);
    take.forEach((t) => drop.add(t));

    const remap = new Map(), order = [], ind = [];
    for (const t of take) {
      const face = tri.slice(t, t + 3);
      const verts = flip ? [face[0], face[2], face[1]] : face;
      for (const v of verts) {
        if (!remap.has(v)) {
          remap.set(v, order.length);
          order.push(v);
        }
        ind.push(remap.get(v));
      }
    }
    const np = doc.createPrimitive().setMaterial(prim.getMaterial());
    for (const sem of prim.listSemantics()) {
      const src = prim.getAttribute(sem);
      const size = src.getElementSize();
      const arr = new Float32Array(order.length * size);
      order.forEach((v, k) => {
        const el = src.getElement(v, []);
        if (sem === "POSITION") {
          const w = world[v];
          el[0] = w[0] - pivot[0];
          el[1] = w[1] - pivot[1];
          el[2] = w[2] - pivot[2];
        } else if (sem === "NORMAL") {
          const wn = xformNormal(worldM, el);
          el[0] = wn[0];
          el[1] = wn[1];
          el[2] = wn[2];
        } else if (sem === "TEXCOORD_0") {
          // The airframe node keeps its negative scale, which Cesium uses when
          // sampling the atlas. Identity-scale rotor nodes need V flipped so
          // the blades stay the same light gray as the source model.
          el[1] = 1 - el[1];
        }
        arr.set(el, k * size);
      });
      np.setAttribute(sem, doc.createAccessor().setType(src.getType()).setArray(arr).setBuffer(buffer));
    }
    const Idx = order.length > 65535 ? Uint32Array : Uint16Array;
    np.setIndices(doc.createAccessor().setType("SCALAR").setArray(new Idx(ind)).setBuffer(buffer));
    const name = `mf_rotor_${i + 1}`;
    const spun = doc.createNode(name).setTranslation(pivot).setMesh(doc.createMesh(name + "_blades").addPrimitive(np));
    const radius = 1.08;
    const disc = doc
      .createNode(name + "_disc")
      .setTranslation(pivot)
      .setScale([0.001, 0.001, 0.001])
      .setMesh(discMesh(doc, { name, axis: 0, radius }, buffer));
    scene.addChild(spun).addChild(disc);
    console.log(file, name, "islands", blades.length, "tris", take.length, "pivot", pivot.map((x) => x.toFixed(3)).join(","));
  }

  const keep = [];
  for (let t = 0; t < tri.length; t += 3) if (!drop.has(t)) keep.push(tri[t], tri[t + 1], tri[t + 2]);
  const KeepArr = prim.getAttribute("POSITION").getCount() > 65535 ? Uint32Array : Uint16Array;
  prim.getIndices().setArray(new KeepArr(keep));
  // Body mesh stays on the original transformed node; blades are world-space roots.
  void node;
  await io.write(path.join(outDir, file), doc);
}

if (!onlyFile || onlyFile === "evtol.glb") await rigEvtol("evtol.glb");
