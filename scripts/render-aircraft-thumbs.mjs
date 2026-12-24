// Render hangar thumbnails from the same GLBs the simulator loads.
//   node scripts/render-aircraft-thumbs.mjs
// Needs Playwright Chromium (or PLAYWRIGHT_CHROMIUM_EXECUTABLE / google-chrome)
// and sharp. Writes public/thumbs/<id>.webp.
import { chromium } from "playwright";
import sharp from "sharp";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "public/thumbs");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "madd-thumbs-"));
const models = [
  { id: "c172", uri: "/models/c172.glb", heading: -90, light: 6.5 },
  { id: "bell206", uri: "/models/bell206.glb", heading: -90, light: 6.5 },
  { id: "evtol", uri: "/models/evtol.glb", heading: 90, light: 6.5 },
  { id: "citation", uri: "/models/citation2.glb", heading: -90, light: 6.5 },
  { id: "a320", uri: "/models/a320.glb", heading: 90, light: 6.5 },
  { id: "b787", uri: "/models/b787.glb", heading: 90, light: 6.5 },
  { id: "a380", uri: "/models/a380.glb", heading: 90, light: 6.5 },
  { id: "fighter", uri: "/models/fighter.glb", heading: 0, light: 6.5 },
  { id: "sr71", uri: "/models/sr71.glb", heading: 0, light: 22 },
  { id: "shuttle", uri: "/models/shuttle.glb", heading: 180, light: 6.5 },
  { id: "saucer", uri: "/models/saucer.glb", heading: 0, light: 6.5 },
];

const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
  ".json": "application/json",
  ".png": "image/png",
  ".webp": "image/webp",
};

const html = `<!doctype html>
<html><head>
  <meta charset="utf-8" />
  <link rel="stylesheet" href="/cesium/Widgets/widgets.css" />
  <style>
    html,body { margin:0; background:#0d1a22; }
    #c { width:320px; height:240px; }
    .cesium-viewer-bottom, .cesium-viewer-toolbar { display:none !important; }
  </style>
</head>
<body>
  <div id="c"></div>
  <script>window.CESIUM_BASE_URL = "/cesium/";</script>
  <script src="/cesium/Cesium.js"></script>
</body></html>`;

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = decodeURIComponent((req.url || "/").split("?")[0]);
      let file;
      if (url === "/" || url === "/index.html") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(html);
        return;
      }
      if (url.startsWith("/cesium/")) file = path.join(root, "node_modules/cesium/Build/Cesium", url.slice(8));
      else if (url.startsWith("/models/")) file = path.join(root, "public", url);
      else file = path.join(tmpDir, url);
      fs.readFile(file, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end("not found");
          return;
        }
        res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
        res.end(data);
      });
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function cropAndWrite(src, dest) {
  const image = sharp(src);
  const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const bg = [13, 26, 34];
  let minX = info.width;
  let minY = info.height;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * info.channels;
      const delta = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
      if (delta > 18) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX <= minX || maxY <= minY) throw new Error(`blank thumbnail ${src}`);
  const pad = 28;
  const left = Math.max(0, minX - pad);
  const top = Math.max(0, minY - pad);
  const width = Math.min(info.width - left, maxX - minX + 1 + pad * 2);
  const height = Math.min(info.height - top, maxY - minY + 1 + pad * 2);
  await sharp(src)
    .extract({ left, top, width, height })
    .resize({ width: 320, height: 180, fit: "inside", withoutEnlargement: false })
    .webp({ quality: 82 })
    .toFile(dest);
}

const server = await serve();
const { port } = server.address();
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/usr/local/bin/google-chrome",
  args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 240 }, deviceScaleFactor: 2 });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.Cesium && window.Cesium.Viewer);
  await page.evaluate(() => {
    const C = window.Cesium;
    const viewer = new C.Viewer("c", {
      globe: false,
      baseLayer: false,
      skyBox: false,
      skyAtmosphere: false,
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
      creditContainer: document.createElement("div"),
    });
    viewer.scene.backgroundColor = C.Color.fromCssColorString("#0d1a22");
    viewer.scene.fog.enabled = false;
    viewer.scene.highDynamicRange = false;
    window.__viewer = viewer;
  });
  for (const model of models) {
    await page.evaluate(async (model) => {
      const C = window.Cesium;
      const viewer = window.__viewer;
      viewer.scene.primitives.removeAll();
      const origin = C.Cartesian3.fromDegrees(0, 0, 0);
      const primitive = await C.Model.fromGltfAsync({
        url: model.uri,
        modelMatrix: C.Transforms.eastNorthUpToFixedFrame(origin),
      });
      primitive.lightColor = new C.Cartesian3(model.light, model.light, model.light);
      primitive.imageBasedLighting.imageBasedLightingFactor = new C.Cartesian2(1, 1);
      primitive.imageBasedLighting.luminanceAtZenith = 1.8;
      viewer.scene.primitives.add(primitive);
      await new Promise((resolve, reject) => {
        const start = Date.now();
        const tick = () => {
          if (primitive.ready) return resolve();
          if (Date.now() - start > 25000) return reject(new Error("timeout " + model.id));
          requestAnimationFrame(tick);
        };
        tick();
      });
      const hpr = new C.HeadingPitchRoll(C.Math.toRadians(model.heading), 0, 0);
      const local = C.Matrix4.fromRotationTranslation(C.Matrix3.fromHeadingPitchRoll(hpr), C.Cartesian3.ZERO);
      primitive.modelMatrix = C.Matrix4.multiply(C.Transforms.eastNorthUpToFixedFrame(origin), local, new C.Matrix4());
      viewer.camera.lookAt(
        primitive.boundingSphere.center,
        new C.HeadingPitchRange(C.Math.toRadians(225), C.Math.toRadians(-20), primitive.boundingSphere.radius * 1.88),
      );
      const lightDir = C.Cartesian3.normalize(
        C.Cartesian3.add(viewer.camera.direction, new C.Cartesian3(0.15, 0.05, -0.35), new C.Cartesian3()),
        new C.Cartesian3(),
      );
      viewer.scene.light = new C.DirectionalLight({ direction: lightDir, intensity: 8 });
      viewer.scene.render();
    }, model);
    await page.waitForTimeout(300);
    const png = path.join(tmpDir, `${model.id}.png`);
    await page.locator("#c canvas").screenshot({ path: png });
    await cropAndWrite(png, path.join(outDir, `${model.id}.webp`));
    console.log("wrote", model.id);
  }
} finally {
  await browser.close();
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
