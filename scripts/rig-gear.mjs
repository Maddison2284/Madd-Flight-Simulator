// Splits baked-in landing gear out of the Citation and SR-71 GLBs into named
// nodes the app can fold with Cesium nodeTransformations (src/gear.ts).
// Gear islands are disconnected triangle groups that sit entirely inside a
// gear bay; fuselage / wing islands that merely dip low are left alone.
// Usage (deps are not part of the app build):
//   npm i --no-save @gltf-transform/core @gltf-transform/extensions draco3dgltf meshoptimizer
//   node scripts/rig-gear.mjs public/models public/models
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import draco3d from "draco3dgltf";
import { MeshoptDecoder } from "meshoptimizer";
import path from "node:path";

const [srcDir, outDir] = process.argv.slice(2);
if (!srcDir || !outDir) {
  console.error("usage: node scripts/rig-gear.mjs <srcDir> <outDir>");
  process.exit(1);
}

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  "draco3d.decoder": await draco3d.createDecoderModule(),
  "draco3d.encoder": await draco3d.createEncoderModule(),
  "meshopt.decoder": MeshoptDecoder,
});

function mat4FromNode(node) {
  const t = node.getTranslation(),
    r = node.getRotation(),
    s = node.getScale();
  const [x, y, z, w] = r;
  const xx = x * x,
    yy = y * y,
    zz = z * z,
    xy = x * y,
    xz = x * z,
    yz = y * z,
    wx = w * x,
    wy = w * y,
    wz = w * z;
  return [
    (1 - 2 * (yy + zz)) * s[0],
    2 * (xy + wz) * s[0],
    2 * (xz - wy) * s[0],
    0,
    2 * (xy - wz) * s[1],
    (1 - 2 * (xx + zz)) * s[1],
    2 * (yz + wx) * s[1],
    0,
    2 * (xz + wy) * s[2],
    2 * (yz - wx) * s[2],
    (1 - 2 * (xx + yy)) * s[2],
    0,
    t[0],
    t[1],
    t[2],
    1,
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
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function walk(node, parentM, acc) {
  const m = mul(parentM, mat4FromNode(node));
  const mesh = node.getMesh();
  if (mesh) for (const prim of mesh.listPrimitives()) acc.push({ node, prim, worldM: m });
  for (const c of node.listChildren()) walk(c, m, acc);
}

/** Index-connected islands. Position welding is intentionally skipped: gear
 * often shares coordinates with the belly without sharing vertices. */
function islands(prim, worldM) {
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

const inside = (c, box) =>
  c.min[0] >= box.min[0] &&
  c.max[0] <= box.max[0] &&
  c.min[1] >= box.min[1] &&
  c.max[1] <= box.max[1] &&
  c.min[2] >= box.min[2] &&
  c.max[2] <= box.max[2];

function extractPrim(doc, buffer, prim, tri, take, world, pivot) {
  const remap = new Map(),
    order = [],
    ind = [];
  for (const t of take) {
    const face = tri.slice(t, t + 3);
    if (face.length !== 3) continue;
    for (const v of face) {
      if (!remap.has(v)) {
        remap.set(v, order.length);
        order.push(v);
      }
      ind.push(remap.get(v));
    }
  }
  if (ind.length < 3 || ind.length % 3 !== 0) return null;
  const np = doc.createPrimitive().setMaterial(prim.getMaterial());
  for (const sem of prim.listSemantics()) {
    const src = prim.getAttribute(sem),
      size = src.getElementSize();
    const arr = new Float32Array(order.length * size);
    order.forEach((v, i) => {
      const el = src.getElement(v, []);
      if (sem === "POSITION") {
        const w = world[v];
        el[0] = w[0] - pivot[0];
        el[1] = w[1] - pivot[1];
        el[2] = w[2] - pivot[2];
      }
      arr.set(el, i * size);
    });
    np.setAttribute(sem, doc.createAccessor().setType(src.getType()).setArray(arr).setBuffer(buffer));
  }
  const Idx = Math.max(...ind) > 65535 ? Uint32Array : Uint16Array;
  return np.setIndices(doc.createAccessor().setType("SCALAR").setArray(new Idx(ind)).setBuffer(buffer));
}

function rewriteKeep(doc, buffer, prim, tri, drop) {
  const keep = [];
  for (let t = 0; t < tri.length; t += 3) if (!drop.has(t)) keep.push(tri[t], tri[t + 1], tri[t + 2]);
  if (!keep.length) return false;
  const Idx = prim.getAttribute("POSITION").getCount() > 65535 ? Uint32Array : Uint16Array;
  const arr = new Idx(keep);
  if (prim.getIndices()) prim.getIndices().setArray(arr);
  else prim.setIndices(doc.createAccessor().setType("SCALAR").setArray(arr).setBuffer(buffer));
  return true;
}

async function rig(file, groups) {
  const doc = await io.read(path.join(srcDir, file));
  // Decode meshopt on read, then drop the extension so the rewritten GLB can
  // be stored uncompressed (Cesium loads both). Re-encoding needs an encoder
  // this script does not register.
  for (const ext of doc.getRoot().listExtensionsUsed()) {
    if (ext.extensionName === "EXT_meshopt_compression") ext.dispose();
  }
  const root = doc.getRoot();
  const buffer = root.listBuffers()[0];
  const scene = root.getDefaultScene() || root.listScenes()[0];
  if (root.listNodes().some((n) => n.getName().startsWith("gear_"))) {
    console.log(file, "already rigged, skipping");
    return;
  }
  const acc = [];
  for (const n of scene.listChildren()) walk(n, I, acc);

  const picked = Object.fromEntries(groups.map((g) => [g.name, []]));
  for (const item of acc) {
    const nodeName = item.node.getName() || "";
    if (nodeName.startsWith("mf_") || nodeName === "nose_light" || nodeName === "canopy_glass") continue;
    const { tri, world, comps } = islands(item.prim, item.worldM);
    const drop = new Set();
    for (const c of comps) {
      const g = groups.find((gr) => inside(c, gr.box));
      if (!g) continue;
      c.tris.forEach((t) => drop.add(t));
      picked[g.name].push({ item, tri, world, take: c.tris });
    }
    if (drop.size && !rewriteKeep(doc, buffer, item.prim, tri, drop)) item.prim.dispose();
  }
  for (const mesh of root.listMeshes()) {
    if (!mesh.listPrimitives().length) {
      for (const node of root.listNodes()) if (node.getMesh() === mesh) node.setMesh(null);
      mesh.dispose();
    }
  }

  for (const g of groups) {
    const parts = picked[g.name];
    if (!parts.length) throw new Error(`${file}: no gear islands for ${g.name}`);
    let min = [1e9, 1e9, 1e9],
      max = [-1e9, -1e9, -1e9],
      tris = 0;
    for (const p of parts) {
      tris += p.take.length;
      for (const t of p.take)
        for (const v of p.tri.slice(t, t + 3)) {
          const w = p.world[v];
          for (let d = 0; d < 3; d++) {
            min[d] = Math.min(min[d], w[d]);
            max[d] = Math.max(max[d], w[d]);
          }
        }
    }
    const pivot = g.pivot ?? [(min[0] + max[0]) / 2, max[1], (min[2] + max[2]) / 2];
    const mesh = doc.createMesh(g.name + "_mesh");
    const byPrim = new Map();
    for (const p of parts) {
      const key = p.item.prim;
      if (!byPrim.has(key)) byPrim.set(key, { item: p.item, tri: p.tri, world: p.world, take: [] });
      byPrim.get(key).take.push(...p.take);
    }
    for (const p of byPrim.values()) {
      const np = extractPrim(doc, buffer, p.item.prim, p.tri, p.take, p.world, pivot);
      if (np) mesh.addPrimitive(np);
    }
    if (!mesh.listPrimitives().length) throw new Error(`${file}: ${g.name} extracted no triangles`);
    scene.addChild(doc.createNode(g.name).setTranslation(pivot).setMesh(mesh));
    console.log(
      file,
      g.name,
      "tris",
      tris,
      "pivot",
      pivot.map((x) => x.toFixed(3)).join(","),
      "box",
      min.map((x) => x.toFixed(2)).join(","),
      "→",
      max.map((x) => x.toFixed(2)).join(","),
    );
  }

  await io.write(path.join(outDir, file), doc);
}

// Citation native frame: Y up, nose −X, span ±Z. Gear islands sit under the
// nose and the two mains; wing/belly islands are larger and stay put.
await rig("citation2.glb", [
  { name: "gear_nose", box: { min: [-5.7, -3.0, -0.5], max: [-4.4, -1.5, 0.5] } },
  { name: "gear_main_L", box: { min: [0.9, -3.0, 1.0], max: [1.95, -1.4, 2.15] } },
  { name: "gear_main_R", box: { min: [0.9, -3.0, -2.15], max: [1.95, -1.4, -1.0] } },
]);

// SR-71 native frame: Y up, nose +Z. Wheels, struts and door plates are
// separate islands under the nose and the two main bays.
await rig(
  "sr71.glb",
  [
    { name: "gear_nose", box: { min: [-0.45, -0.05, 5.6], max: [0.45, 1.35, 7.45] } },
    { name: "gear_main_L", box: { min: [2.0, -0.05, -6.45], max: [3.05, 1.85, -4.55] } },
    { name: "gear_main_R", box: { min: [-3.05, -0.05, -6.45], max: [-2.0, 1.85, -4.55] } },
  ],
);
