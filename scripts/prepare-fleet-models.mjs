// One-shot prep for the v1 fleet GLBs: copy verified sources into public/models
// and apply a uniform scale when the authoring units are not metres.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { getBounds } from "@gltf-transform/functions";
import draco3d from "draco3dgltf";
import { MeshoptDecoder } from "meshoptimizer";
import { copyFileSync } from "node:fs";

await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    "draco3d.decoder": await draco3d.createDecoderModule(),
    "draco3d.encoder": await draco3d.createEncoderModule(),
    "meshopt.decoder": MeshoptDecoder,
  });

async function writeScaled(src, dest, scale) {
  if (scale === 1) {
    copyFileSync(src, dest);
  } else {
    const doc = await io.read(src);
    const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
    for (const node of scene.listChildren()) {
      const s = node.getScale();
      node.setScale([s[0] * scale, s[1] * scale, s[2] * scale]);
      const t = node.getTranslation();
      node.setTranslation([t[0] * scale, t[1] * scale, t[2] * scale]);
    }
    await io.write(dest, doc);
  }
  const doc = await io.read(dest);
  const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
  const b = getBounds(scene);
  const size = b.max.map((v, i) => +(v - b.min[i]).toFixed(2));
  console.log(dest, "size", size);
}

const jobs = [
  // eVTOL authored ~1.4 m long: scale to a ~12 m class air taxi.
  ["/tmp/mf-models/EVTOL_nologo.glb", "public/models/evtol.glb", 12 / 1.416],
  ["/tmp/mf-models/B787_nologo.glb", "public/models/b787.glb", 1],
  // A380 nologo is ~2.4× real size.
  ["/tmp/mf-models/A380_nologo.glb", "public/models/a380.glb", 79.75 / 191.485],
  ["/tmp/mf-models/sr71.glb", "public/models/sr71.glb", 1],
  ["/tmp/mf-models/shuttle-a.glb", "public/models/shuttle.glb", 37.2 / 41.9],
];

for (const [src, dest, scale] of jobs) await writeScaled(src, dest, scale);
