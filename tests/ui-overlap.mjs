// DEV-ONLY: in-flight HUD overlap / offscreen check across many viewports and
// camera views. Run against the harness dev server (mocked Clerk + API):
//   npx vite --config harness/app/vite.config.ts --port 5211
//   npm run test:overlap   (TAG, WIDTHS, ONLY=desktop|touch, ENT=trial|pro, OUT)
// Exit code 1 on any overlap, offscreen/clipped item, covered credit,
// detached avatar, HUD panel in cockpit, or panel off the bottom edge.
import { chromium } from "playwright";
import fs from "node:fs";
const BASE = process.env.TEST_URL || "http://localhost:5211";
const OUT = process.env.OUT || "test-results/ui-overlap";
const TAG = process.env.TAG || "run";
fs.mkdirSync(OUT, { recursive: true });
const ent = { userId: "u", email: "pilot@example.com", isAdmin: true, entitled: true, trialRemainingMs: 0, token: "t", reason: "admin", hasSubscription: false, lifetime: false, plan: null, periodEnd: null, cancelAtPeriodEnd: false };
if (process.env.ENT === "trial") Object.assign(ent, { isAdmin: false, entitled: false, reason: "trial", trialRemainingMs: 300000 });
if (process.env.ENT === "pro") Object.assign(ent, { isAdmin: false, entitled: true, reason: "subscription", plan: "monthly", periodEnd: Date.now() + 20 * 864e5, hasSubscription: true });
const WIDTHS = (process.env.WIDTHS || "360,390,600,768,820,900,1024,1100,1180,1240,1280,1440,1920,2560").split(",").map(Number);
const sizes = [];
for (const w of WIDTHS) {
  sizes.push([w, w <= 1024 ? Math.min(1366, Math.round((w * 16) / 9)) : Math.round((w * 10) / 16)]);
  sizes.push([w, w < 600 ? Math.round((w * 16) / 9) + 1 : Math.max(360, Math.round((w * 9) / 16))]);
}
if (!process.env.WIDTHS || process.env.EXTRA) sizes.push([1280, 800], [390, 844]);
const PHONE_LAND = [[667, 375], [740, 360], [844, 390], [932, 430]];
const LEAVES = [
  "header .brand", "header .top-right > *", ".flight-actions > *", ".heading-strip", ".touch-toggle", ".desktop-boost",
  ".phone-actions > *", ".phone-hud", ".instruments", ".touch-controls .stick-group", ".touch-controls .touch-power",
  ".touch-controls .vert-buttons", "footer > div", "footer > span", ".cesium-credit-logoContainer", ".cesium-credit-textContainer",
  ".rotate-hint", ".cockpit-art", ".cockpit-nav", ".flight-menu",
];
const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_EXE || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
let fails = 0, checked = 0;
const report = [];
const SHOT_AT = new Set(["1280x800", "390x844", "844x390", "1024x1366", "1100x688", "900x1200", "820x1366", "1180x738", "768x1366"]);
async function measure(page) {
  return page.evaluate((LEAVES) => {
    const vis = (e) => {
      const r = e.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return null;
      for (let n = e; n && n !== document.documentElement; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) return null;
      }
      return r;
    };
    const items = [];
    for (const sel of LEAVES)
      document.querySelectorAll(sel).forEach((e, i) => {
        const r = vis(e);
        if (r) items.push({ sel, i, el: e, r: [r.left, r.top, r.right, r.bottom], label: (e.getAttribute("aria-label") || e.textContent || e.className || "").trim().replace(/\s+/g, " ").slice(0, 28) });
      });
    const issues = [];
    const W = innerWidth, H = innerHeight;
    for (const a of items)
      if (a.sel !== ".cockpit-art" && (a.r[0] < -0.5 || a.r[1] < -0.5 || a.r[2] > W + 0.5 || a.r[3] > H + 0.5))
        issues.push(`OFFSCREEN ${a.sel}#${a.i} "${a.label}" ${a.r.map(Math.round)}`);
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        if (a.sel === ".cockpit-art" || b.sel === ".cockpit-art") continue; // full-screen artwork layer
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const ox = Math.min(a.r[2], b.r[2]) - Math.max(a.r[0], b.r[0]);
        const oy = Math.min(a.r[3], b.r[3]) - Math.max(a.r[1], b.r[1]);
        if (ox > 1 && oy > 1) issues.push(`OVERLAP ${a.sel}#${a.i} "${a.label}" × ${b.sel}#${b.i} "${b.label}" (${Math.round(ox)}x${Math.round(oy)})`);
      }
    const cam = document.querySelector("main")?.dataset.camera;
    const inst = items.find((x) => x.sel === ".instruments");
    const hud = items.find((x) => x.sel === ".phone-hud");
    const credit = items.find((x) => x.sel === ".cesium-credit-logoContainer");
    if (!credit) issues.push("CREDIT not visible");
    const av = document.querySelector("header .cl-userButtonTrigger")?.getBoundingClientRect();
    const cr = [...document.querySelectorAll("header .top-right > button")].map((b) => b.getBoundingClientRect()).find((b) => b.width);
    if (av && av.width && cr) {
      if (Math.abs((av.top + av.bottom) / 2 - (cr.top + cr.bottom) / 2) > 3 || Math.abs(av.height - cr.height) > 2) issues.push(`AVATAR not in row (avatar ${Math.round(av.top)}-${Math.round(av.bottom)}, buttons ${Math.round(cr.top)}-${Math.round(cr.bottom)})`);
      if (cr.left - av.right > 12) issues.push(`AVATAR detached (gap ${Math.round(cr.left - av.right)} px)`);
    }
    for (const el of document.querySelectorAll(".cesium-credit-logoContainer, .cesium-credit-textContainer")) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      for (const fx of [0.2, 0.5, 0.8]) {
        const top = document.elementFromPoint(r.left + r.width * fx, r.top + r.height / 2);
        if (top && !el.contains(top) && !top.contains(el) && !top.closest(".cesium-viewer-bottom")) { issues.push(`CREDIT covered by ${top.className || top.tagName}`); break; }
      }
    }
    for (const el of document.querySelectorAll(".instruments, .phone-hud, .flight-actions, .top-right, header .top-right > button, header .top-right > a, header .top-right > .trial-chip, header .top-right > .plan-chip, .flight-actions > *, .hud-right > *")) {
      const cs = getComputedStyle(el);
      if (cs.display !== "none" && el.scrollWidth > el.clientWidth + 8) issues.push(`CLIPPED ${el.className} content ${el.scrollWidth} > ${el.clientWidth}`);
    }
    if (cam === "cockpit") {
      if (inst) issues.push("COCKPIT shows .instruments panel");
      if (hud) issues.push("COCKPIT shows .phone-hud");
      if (!items.find((x) => x.sel === ".cockpit-art")) issues.push("COCKPIT gauges missing");
      const strip = document.querySelector(".heading-strip");
      if (strip && vis(strip)) issues.push("COCKPIT shows exterior heading strip");
      const dest = document.querySelector("main")?.dataset.destination;
      const navChip = document.querySelector(".cockpit-nav");
      if (dest && !(navChip && vis(navChip))) issues.push("COCKPIT destination readout missing");
      if (navChip && vis(navChip)) {
        const nr = navChip.getBoundingClientRect();
        for (const g of document.querySelectorAll(".ck-panel [data-gauge], .ck-panel [data-display]")) {
          const hit = g.querySelector(".gauge-hit") || g;
          const gr = vis(hit);
          if (!gr) continue;
          const ox = Math.min(nr.right, gr.right) - Math.max(nr.left, gr.left);
          const oy = Math.min(nr.bottom, gr.bottom) - Math.max(nr.top, gr.top);
          if (ox > 2 && oy > 2) issues.push("DESTINATION readout overlaps a gauge");
        }
        const panelBox = document.querySelector(".ck-panel")?.getBoundingClientRect();
        if (panelBox && nr.bottom > panelBox.top + 2) issues.push("DESTINATION readout overlaps cockpit panel");
      }
      const panelBox = document.querySelector(".ck-panel")?.getBoundingClientRect();
      if (panelBox && panelBox.height > 8) {
        const floor = H - (document.querySelector("main")?.dataset.touch === "true" ? 8 : 48);
        const shortTouch = document.querySelector("main")?.dataset.touch === "true" && H <= 500 && W > H;
        if (!shortTouch && panelBox.bottom < H * 0.6) issues.push(`COCKPIT panel floating (bottom ${Math.round(panelBox.bottom)} of ${H})`);
        if (shortTouch) {
          for (const sel of [".touch-controls .stick-group", ".touch-controls .touch-power"]) {
            const box = document.querySelector(sel)?.getBoundingClientRect();
            if (!box) continue;
            const ox = Math.min(panelBox.right, box.right) - Math.max(panelBox.left, box.left);
            const oy = Math.min(panelBox.bottom, box.bottom) - Math.max(panelBox.top, box.top);
            if (ox > 2 && oy > 2) issues.push(`COCKPIT panel overlaps ${sel.includes("stick") ? "touch stick" : "throttle"}`);
          }
        }
        if (panelBox.bottom > floor + 80 && document.querySelector("main")?.dataset.touch !== "true")
          issues.push(`COCKPIT panel below floor (bottom ${Math.round(panelBox.bottom)})`);
      }
      const hudSvg = document.querySelector(".ck-hud");
      if (hudSvg && panelBox) {
        const clip = getComputedStyle(hudSvg).clipPath || "";
        if (!clip || clip === "none") issues.push("HUD ladder not clipped above panel");
      }
      for (const id of ["airspeed", "altitude", "heading", "vsi"]) {
        const g = document.querySelector(`.ck-panel [data-gauge="${id}"]`);
        if (!g || !vis(g.querySelector(".gauge-hit") || g)) continue;
        const ro = g.querySelector("[data-readout]");
        if (!ro || !/\d/.test(ro.textContent || "")) issues.push(`READOUT missing ${id}`);
        else {
          const rr = ro.getBoundingClientRect();
          const face = g.querySelector("circle");
          const fr = face?.getBoundingClientRect();
          if (fr && rr.top < fr.bottom - 2) issues.push(`READOUT overlaps dial ${id}`);
        }
      }
      for (const el of document.querySelectorAll("[data-display]")) {
        const hit = el.querySelector(".gauge-hit");
        const r = hit && vis(hit);
        if (!r) continue;
        const ratio = r.width / Math.max(1, r.height);
        const kind = el.getAttribute("data-display");
        const max = kind === "engine" ? 2.15 : 2.05;
        const min = kind === "nd" ? 1.15 : 1.35;
        if (ratio < min || ratio > max) issues.push(`DISPLAY stretched ${kind} ${ratio.toFixed(2)} (${Math.round(r.width)}x${Math.round(r.height)})`);
        if ((kind === "pfd" || kind === "nd") && r.height < 72) issues.push(`DISPLAY too small ${kind} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      for (const nd of document.querySelectorAll('[data-display="nd"], [data-gauge="tsd"]')) {
        const tas = [...nd.querySelectorAll("text")].find((t) => (t.textContent || "").startsWith("TAS"));
        const ring = nd.querySelector("circle");
        if (!tas || !ring) continue;
        const tr = tas.getBoundingClientRect();
        const rr = ring.getBoundingClientRect();
        const cx = (rr.left + rr.right) / 2, cy = (rr.top + rr.bottom) / 2, rad = rr.width / 2;
        const px = Math.max(tr.left, Math.min(cx, tr.right));
        const py = Math.max(tr.top, Math.min(cy, tr.bottom));
        if (Math.hypot(px - cx, py - cy) < rad - 1) issues.push("TAS overlaps ND compass");
      }
      const texts = [...document.querySelectorAll(".ck-panel text[data-readout], .ck-panel .ck-box, .ck-panel .ck-grn, .ck-panel .ck-tape, .ck-panel .ck-mag")].map((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 ? { t: (el.textContent || "").trim().slice(0, 18), r } : null;
      }).filter(Boolean);
      for (let i = 0; i < texts.length; i++)
        for (let j = i + 1; j < texts.length; j++) {
          const a = texts[i], b = texts[j];
          const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
          const oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
          if (ox > 2 && oy > 2) issues.push(`TEXT overlap "${a.t}" × "${b.t}"`);
        }
      const gauges = [...document.querySelectorAll("[data-gauge]")].map((el, i) => {
        if (el.getAttribute("data-gauge") === "hud") return null;
        const hit = el.querySelector(".gauge-hit") || el;
        const r = vis(hit);
        return r ? { i, id: el.getAttribute("data-gauge"), r: [r.left, r.top, r.right, r.bottom], el } : null;
      }).filter(Boolean);
      for (let i = 0; i < gauges.length; i++)
        for (let j = i + 1; j < gauges.length; j++) {
          const a = gauges[i], b = gauges[j];
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          const ox = Math.min(a.r[2], b.r[2]) - Math.max(a.r[0], b.r[0]);
          const oy = Math.min(a.r[3], b.r[3]) - Math.max(a.r[1], b.r[1]);
          if (ox > 2 && oy > 2) issues.push(`GAUGE OVERLAP ${a.id} × ${b.id} (${Math.round(ox)}x${Math.round(oy)})`);
        }
      for (const g of gauges) {
        if (g.r[0] < -1 || g.r[1] < -1 || g.r[2] > W + 1 || g.r[3] > H + 1)
          issues.push(`GAUGE OFFSCREEN ${g.id} ${g.r.map(Math.round)}`);
        for (const sel of [".cesium-credit-logoContainer", ".cesium-credit-textContainer", "footer"]) {
          for (const el of document.querySelectorAll(sel)) {
            const cr = vis(el);
            if (!cr) continue;
            const ox = Math.min(g.r[2], cr.right) - Math.max(g.r[0], cr.left);
            const oy = Math.min(g.r[3], cr.bottom) - Math.max(g.r[1], cr.top);
            if (ox > 2 && oy > 2) issues.push(`GAUGE under ${sel} ${g.id} (${Math.round(ox)}x${Math.round(oy)})`);
          }
        }
        for (const stick of document.querySelectorAll(".touch-controls .stick-group, .touch-controls .touch-power, .touch-controls .vert-buttons")) {
          const sr = vis(stick);
          if (!sr) continue;
          const ox = Math.min(g.r[2], sr.right) - Math.max(g.r[0], sr.left);
          const oy = Math.min(g.r[3], sr.bottom) - Math.max(g.r[1], sr.top);
          if (ox > 4 && oy > 4) issues.push(`GAUGE under touch ${g.id} (${Math.round(ox)}x${Math.round(oy)})`);
        }
      }
    } else if (inst && document.querySelector("main")?.dataset.touch !== "true") {
      const gap = H - inst.r[3];
      if (gap > 48) issues.push(`INSTRUMENTS not at bottom (gap ${Math.round(gap)} px)`);
    } else if (hud) {
      const gap = H - hud.r[3];
      const limit = H < 520 ? 96 : 220;
      if (gap > limit) issues.push(`PHONE HUD not at bottom (gap ${Math.round(gap)} px)`);
      if (hud.r[1] < H * 0.42) issues.push(`PHONE HUD covers the view (top ${Math.round(hud.r[1])} of ${H})`);
    }
    const panel = document.querySelector(".cockpit-art .ck-panel");
    if (cam === "cockpit" && panel) {
      const pr = vis(panel);
      const ionEl = document.querySelector(".cesium-credit-logoContainer");
      const ir = ionEl && vis(ionEl);
      if (pr && ir) {
        const ox = Math.min(pr.right, ir.right) - Math.max(pr.left, ir.left);
        const oy = Math.min(pr.bottom, ir.bottom) - Math.max(pr.top, ir.top);
        if (ox > 2 && oy > 2) issues.push(`COCKPIT panel overlaps Cesium ion logo (${Math.round(ox)}x${Math.round(oy)})`);
      }
      for (const g of document.querySelectorAll("[data-gauge]")) {
        if (g.getAttribute("data-gauge") === "hud") continue;
        const hit = g.querySelector(".gauge-hit") || g;
        const r = vis(hit);
        if (r && Math.min(r.width, r.height) < 28) issues.push(`GAUGE too small ${g.getAttribute("data-gauge")} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    if (inst && credit) {
      const ox = Math.min(inst.r[2], credit.r[2]) - Math.max(inst.r[0], credit.r[0]);
      const oy = Math.min(inst.r[3], credit.r[3]) - Math.max(inst.r[1], credit.r[1]);
      if (ox > 2 && oy > 2) issues.push(`INSTRUMENTS overlap Cesium ion logo (${Math.round(ox)}x${Math.round(oy)})`);
    }
    const sizePanel = document.querySelector(".gauge-size-panel");
    if (cam !== "cockpit" && document.querySelector("main")?.dataset.touch !== "true" && W <= 420) {
      if (!sizePanel || !vis(sizePanel)) issues.push("SIZE control missing on narrow desktop");
    }
    if (sizePanel && vis(sizePanel) && cam !== "cockpit") {
      const pr = sizePanel.getBoundingClientRect();
      const host = document.querySelector(".instruments")?.getBoundingClientRect();
      if (pr.left < 1 || pr.right > W - 1) issues.push(`SIZE control clipped ${Math.round(pr.left)}-${Math.round(pr.right)}`);
      if (host && (pr.left < host.left - 1 || pr.right > host.right + 1 || pr.top < host.top - 1 || pr.bottom > host.bottom + 1))
        issues.push("SIZE control outside instrument strip");
      for (const btn of sizePanel.querySelectorAll("button")) {
        const br = btn.getBoundingClientRect();
        if (br.width < 1) issues.push("SIZE button hidden");
        if (br.left < pr.left - 1 || br.right > pr.right + 1) issues.push("SIZE button clipped");
      }
    }
    const hint = document.querySelector(".flight-hint");
    const heading = document.querySelector(".heading-strip");
    if (hint && heading && vis(hint) && vis(heading)) {
      const a = hint.getBoundingClientRect(), b = heading.getBoundingClientRect();
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > 2 && oy > 2) issues.push("FLIGHT HINT overlaps heading");
    }
    const instBoxes = [...document.querySelectorAll(".instruments .instrument")].map((el) => {
      const r = vis(el);
      return r ? { t: (el.textContent || "").trim().slice(0, 16), r } : null;
    }).filter(Boolean);
    for (let i = 0; i < instBoxes.length; i++)
      for (let j = i + 1; j < instBoxes.length; j++) {
        const a = instBoxes[i], b = instBoxes[j];
        const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (ox > 2 && oy > 2) issues.push(`INSTRUMENT overlap "${a.t}" × "${b.t}"`);
      }
    for (const el of document.querySelectorAll(".instrument, .phone-hud span, [data-gauge]")) {
      if (!vis(el)) continue;
      if (el.classList.contains("attitude") || el.closest(".attitude")) continue;
      if (el.scrollWidth > el.clientWidth + 3 && el.clientWidth > 0)
        issues.push(`OVERFLOW ${(el.getAttribute("data-gauge") || el.className || el.tagName)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    const terms = [...document.querySelectorAll("footer a, footer .legal-link")].find((a) => /terms/i.test(a.textContent || ""));
    const ion = document.querySelector(".cesium-credit-logoContainer");
    if (terms && ion) {
      const tr = vis(terms), ir = vis(ion);
      if (tr && ir) {
        const ox = Math.min(tr.right, ir.right) - Math.max(tr.left, ir.left);
        const oy = Math.min(tr.bottom, ir.bottom) - Math.max(tr.top, ir.top);
        if (ox > 1 && oy > 1) issues.push("CESIUM ion logo overlaps Terms");
      }
    }
    return { n: items.length, issues, touch: document.querySelector("main")?.dataset.touch, cam, instGap: inst ? Math.round(H - inst.r[3]) : null };
  }, LEAVES);
}
async function setCam(page, want) {
  for (let i = 0; i < 5; i++) {
    if ((await page.evaluate(() => document.querySelector("main")?.dataset.camera)) === want) return;
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press("c");
    await page.waitForTimeout(400);
  }
}
async function run(kind, list) {
  const mobile = kind === "touch";
  const ctx = await browser.newContext({ viewport: { width: list[0][0], height: list[0][1] }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("pageerror", e.message));
  await page.route("https://tile.openstreetmap.org/**", (r) => r.abort());
  await page.route("https://fonts.googleapis.com/**", (r) => r.abort());
  await page.route("https://fonts.gstatic.com/**", (r) => r.abort());
  await page.route("**/api/entitlement", (r) => r.fulfill({ json: ent }));
  await page.addInitScript(() => {
    if (sessionStorage.getItem("__seeded")) return;
    sessionStorage.setItem("__seeded", "1");
    localStorage.clear();
    localStorage.setItem("maddflight-aircraft", "fighter");
  });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  const btn = page.getByRole("button", { name: "Start flight" });
  await btn.waitFor({ timeout: 60000 });
  await page.waitForTimeout(800);
  await btn.click({ force: true });
  await page.locator(".instruments, .phone-hud").locator("visible=true").first().waitFor({ timeout: 40000 });
  await page.waitForTimeout(2500);
  for (const [w, h] of list) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(600);
    const views = SHOT_AT.has(`${w}x${h}`) ? ["chase", "wing", "front", "cockpit"] : ["chase", "cockpit"];
    for (const cam of views) {
      await setCam(page, cam);
      await page.waitForTimeout(500);
      const res = await measure(page);
      checked++;
      const name = `${kind}-${w}x${h}-${cam}`;
      report.push({ name, ...res });
      console.log(`${res.issues.length ? "FAIL" : "PASS"} ${name} (${res.n} el, touch=${res.touch}, instGap=${res.instGap})`);
      for (const s of res.issues) console.log("   ", s);
      if (res.issues.length) fails++;
      if (SHOT_AT.has(`${w}x${h}`) || res.issues.length) await page.screenshot({ path: `${OUT}/${TAG}-${name}.png` });
    }
    await setCam(page, "chase");
  }
  await ctx.close();
}
if (process.env.ONLY !== "touch") await run("desktop", sizes);
if (process.env.ONLY !== "desktop") await run("touch", [...sizes.filter(([w]) => w <= 1024), ...PHONE_LAND]);

async function coverage(page) {
  return page.evaluate(() => {
    const W = innerWidth, H = innerHeight;
    const sels = ["header", ".flight-actions", ".phone-actions", ".heading-strip", ".phone-hud", ".instruments", ".touch-controls .stick-group", ".touch-controls .touch-power", ".touch-controls .vert-buttons", ".hud-right", ".cockpit-art .ck-panel", "footer", ".cesium-viewer-bottom"];
    const boxes = [];
    for (const sel of sels) document.querySelectorAll(sel).forEach((el) => {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) return;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      boxes.push([Math.max(0, r.left), Math.max(0, r.top), Math.min(W, r.right), Math.min(H, r.bottom)]);
    });
    const step = 4;
    let covered = 0, total = 0;
    for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
      total++;
      if (boxes.some(([l, t, r, b]) => x >= l && x < r && y >= t && y < b)) covered++;
    }
    return +(100 * covered / total).toFixed(1);
  });
}

const FLEET = ["c172", "citation", "a320", "fighter", "bell206", "evtol", "b787", "a380", "sr71", "shuttle", "saucer"];
const EXTRA_VIEWS = [[390, 844], [844, 390], [667, 375], [768, 1024], [1280, 720], [360, 640]];
async function fleetPass() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("pageerror", e.message));
  await page.route("https://tile.openstreetmap.org/**", (r) => r.abort());
  await page.route("https://fonts.googleapis.com/**", (r) => r.abort());
  await page.route("https://fonts.gstatic.com/**", (r) => r.abort());
  await page.route("**/api/entitlement", (r) => r.fulfill({ json: { ...ent, allFleetPass: true, unlockedVehicles: FLEET } }));
  await page.addInitScript(() => {
    localStorage.setItem("maddflight-gauge-size", "md");
  });
  for (const ac of FLEET) {
    await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
    await page.evaluate((id) => localStorage.setItem("maddflight-aircraft", id), ac);
    await page.reload({ waitUntil: "domcontentloaded" });
    const btn = page.getByRole("button", { name: "Start flight" });
    await btn.waitFor({ timeout: 60000 });
    await btn.click({ force: true });
    await page.locator(".instruments, .phone-hud, .cockpit-art").locator("visible=true").first().waitFor({ timeout: 40000 });
    await page.waitForTimeout(1200);
    for (const [w, h] of EXTRA_VIEWS) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(400);
      for (const cam of ["chase", "cockpit"]) {
        await setCam(page, cam);
        await page.waitForTimeout(300);
        const res = await measure(page);
        const cov = await coverage(page);
        checked++;
        const name = `fleet-${ac}-${w}x${h}-${cam}`;
        report.push({ name, cov, ...res });
        console.log(`${res.issues.length ? "FAIL" : "PASS"} ${name} cov=${cov}%`);
        for (const s of res.issues) console.log("   ", s);
        if (res.issues.length) fails++;
      }
    }
    for (const size of ["sm", "md", "lg", "xl"]) {
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.evaluate((s) => { const m = document.querySelector("main"); if (m) m.dataset.gaugeSize = s; }, size);
      await page.waitForTimeout(250);
      await setCam(page, "chase");
      const res = await measure(page);
      checked++;
      const name = `size-${ac}-1024x768-${size}`;
      report.push({ name, ...res });
      console.log(`${res.issues.length ? "FAIL" : "PASS"} ${name}`);
      for (const s of res.issues) console.log("   ", s);
      if (res.issues.length) fails++;
    }
    const mapBtn = page.getByRole("button", { name: "Flight planner" });
    if (await mapBtn.count()) await mapBtn.click({ force: true }).catch(() => {});
    await page.waitForTimeout(400);
  }
  await ctx.close();
}
if (process.env.FLEET !== "0") await fleetPass();

async function entitlementPass(label, patch, withDest) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route("https://tile.openstreetmap.org/**", (r) => r.abort());
  await page.route("**/api/entitlement", (r) => r.fulfill({ json: { ...ent, ...patch, allFleetPass: true, unlockedVehicles: ["c172", "a320"] } }));
  await page.addInitScript(() => {
    localStorage.setItem("maddflight-aircraft", "a320");
    localStorage.setItem("maddflight-gauge-size", "md");
  });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  if (withDest) {
    const destBtn = page.getByRole("button", { name: "SFO", exact: true }).last();
    await destBtn.waitFor({ timeout: 30000 });
    await destBtn.click({ force: true });
  }
  const btn = page.getByRole("button", { name: "Start flight" });
  await btn.waitFor({ timeout: 60000 });
  await btn.click({ force: true });
  await page.locator(".instruments, .phone-hud, .cockpit-art").locator("visible=true").first().waitFor({ timeout: 40000 });
  await page.waitForTimeout(800);
  for (const [w, h, cam] of [[1280, 720, "chase"], [1280, 720, "cockpit"], [390, 844, "cockpit"], [768, 1024, "cockpit"], [390, 844, "chase"]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(400);
    await setCam(page, cam);
    await page.waitForTimeout(300);
    const res = await measure(page);
    checked++;
    const name = `${label}-${w}x${h}-${cam}${withDest ? "-dest" : ""}`;
    report.push({ name, ...res });
    console.log(`${res.issues.length ? "FAIL" : "PASS"} ${name}`);
    for (const s of res.issues) console.log("   ", s);
    if (res.issues.length) fails++;
  }
  await ctx.close();
}
async function entitlementTouchPass(label, patch, withDest) {
  const ctx = await browser.newContext({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route("https://tile.openstreetmap.org/**", (r) => r.abort());
  await page.route("**/api/entitlement", (r) => r.fulfill({ json: { ...ent, ...patch, allFleetPass: true, unlockedVehicles: ["c172", "a320"] } }));
  await page.addInitScript(() => {
    localStorage.setItem("maddflight-aircraft", "a320");
    localStorage.setItem("maddflight-gauge-size", "md");
  });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  if (withDest) {
    const destBtn = page.getByRole("button", { name: "SFO", exact: true }).last();
    await destBtn.waitFor({ timeout: 30000 });
    await destBtn.click({ force: true });
  }
  const btn = page.getByRole("button", { name: "Start flight" });
  await btn.waitFor({ timeout: 60000 });
  await btn.click({ force: true });
  await page.locator(".instruments, .phone-hud, .cockpit-art").locator("visible=true").first().waitFor({ timeout: 40000 });
  await page.waitForTimeout(800);
  for (const [w, h, cam] of [[768, 1024, "cockpit"], [390, 844, "cockpit"], [844, 390, "cockpit"], [600, 360, "cockpit"]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(400);
    await setCam(page, cam);
    await page.waitForTimeout(300);
    const res = await measure(page);
    checked++;
    const name = `${label}-touch-${w}x${h}-${cam}${withDest ? "-dest" : ""}`;
    report.push({ name, ...res });
    console.log(`${res.issues.length ? "FAIL" : "PASS"} ${name}`);
    for (const s of res.issues) console.log("   ", s);
    if (res.issues.length) fails++;
  }
  await ctx.close();
}
if (process.env.ENTPASS !== "0") {
  await entitlementPass("trial", { isAdmin: false, entitled: false, reason: "trial", trialRemainingMs: 300000 }, false);
  await entitlementPass("pro", { isAdmin: false, entitled: true, reason: "subscription", plan: "monthly", periodEnd: Date.now() + 20 * 864e5, hasSubscription: true }, false);
  await entitlementPass("dest", { isAdmin: true, entitled: true, reason: "admin" }, true);
  await entitlementTouchPass("trial", { isAdmin: false, entitled: false, reason: "trial", trialRemainingMs: 300000 }, false);
  await entitlementTouchPass("pro", { isAdmin: false, entitled: true, reason: "subscription", plan: "monthly", periodEnd: Date.now() + 20 * 864e5, hasSubscription: true }, false);
  await entitlementTouchPass("dest", { isAdmin: true, entitled: true, reason: "admin" }, true);
}
await browser.close();
fs.writeFileSync(`${OUT}/${TAG}-report.json`, JSON.stringify(report, null, 1));
console.log(`${checked} checks, ${fails} with issues`);
process.exit(fails ? 1 : 0);
