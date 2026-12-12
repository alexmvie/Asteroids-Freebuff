#!/usr/bin/env node
/**
 * Before/after perf comparison for the v0.77.0 render changes.
 *
 * Loads the SAME build three times, each with a different URL flag, and
 * reports what the renderer actually submitted:
 *
 *   ?legacy=1   → fixed device resolution + old 600u shadow coverage
 *                 (the pre-v0.77 behaviour, reproduced inside the new build)
 *   (no flag)   → adaptive resolution + 180u shadow coverage (new)
 *   ?capture=1  → capture mode: fixed high resolution, controller off
 *
 * Same start scenario for every run: fresh page, 1280x800 viewport at
 * deviceScaleFactor 2 (retina-like), the deterministic DEMO state, the
 * same 4s settle before sampling so the streaming bubble is full.
 *
 * What is measured (medians over the sample window):
 *   - drawCalls   renderer.info.render.calls    (shadow + SSAO + main)
 *   - drawnTris   renderer.info.render.triangles (actually submitted)
 *   - sceneVerts / sceneTris  scene geometry (content, not passes)
 *   - scale / pixels          the resolution the controller settled on
 *   - fps                     measured in headless Chromium
 *
 * IMPORTANT — how to read the fps column: headless Chromium rasterizes
 * with SwiftShader (software), so absolute fps is NOT representative of
 * a real GPU. The draw-call / triangle / pixel counts are exact and
 * machine-independent-ish; use them to judge the change, and treat fps
 * as a relative signal only.
 *
 * Usage:
 *   node scripts/perf-compare.mjs [--url http://127.0.0.1:4173] [--seconds 8]
 *
 * Requires a server already running (npm run preview, or npm run dev).
 */
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const URL_BASE = opt('url', 'http://127.0.0.1:4173');
const SECONDS = Number(opt('seconds', '10'));
const SETTLE_MS = 3000;
const SAMPLE_MS = 400;

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const num = (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : String(n));

async function measure(browser, label, query) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

  await page.goto(`${URL_BASE}/${query}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('canvas', { timeout: 20000 });
  // Same start scenario for every run: press a key to leave DEMO (the AI
  // demo ship flies around, so its camera moves and the visible asteroid
  // set changes between runs). In PLAYING the player ship sits still at
  // the spawn point until a movement key is pressed, so the camera and
  // the visible field are identical across the three runs.
  await page.keyboard.press('Space');
  await page.waitForTimeout(800);
  const state = await page.evaluate(() => (window.__perf ? window.__perf.state : null));
  if (state !== 'PLAYING') {
    console.warn(`[perf-compare] ${label}: expected PLAYING, got ${state}`);
  }
  await page.waitForTimeout(SETTLE_MS);

  const samples = [];
  const startedAt = Date.now();
  while (Date.now() - startedAt < SECONDS * 1000) {
    const snap = await page.evaluate(() => {
      if (!window.__perf) return null;
      return {
        ...window.__perf,
        resolution: { ...window.__perf.resolution },
        t: performance.now(),
      };
    });
    if (snap) samples.push(snap);
    await page.waitForTimeout(SAMPLE_MS);
  }

  await page.screenshot({ path: `/tmp/perf-${label}.png` });
  await page.close();

  if (samples.length === 0) {
    return { label, error: 'no __perf samples', errors: errors.slice(0, 3) };
  }

  const first = samples[0];
  const last = samples[samples.length - 1];
  const fps = first.t !== last.t ? ((samples.length - 1) * 1000) / (last.t - first.t) : 0;

  return {
    label,
    mode: last.mode,
    state: last.state,
    // Median AND minimum for draw calls: muzzle/impact particles add one
    // draw call per live sprite, so the median includes whatever burst
    // happened to be alive. The minimum is the closest sample to the
    // steady-state scene cost.
    drawCalls: Math.round(median(samples.map((s) => s.drawCalls))),
    drawCallsMin: Math.round(Math.min(...samples.map((s) => s.drawCalls))),
    drawnTris: Math.round(median(samples.map((s) => s.drawnTris))),
    sceneVerts: Math.round(median(samples.map((s) => s.sceneVerts))),
    sceneTris: Math.round(median(samples.map((s) => s.sceneTris))),
    asteroids: Math.round(median(samples.map((s) => s.asteroids))),
    scale: last.resolution.scale,
    pixelRatio: last.resolution.pixelRatio,
    width: last.resolution.width,
    height: last.resolution.height,
    pixels: last.resolution.pixels,
    avgFrameMs: last.resolution.avgFrameMs,
    fps: Math.round(fps * 10) / 10,
    errors: errors.slice(0, 3),
  };
}

const browser = await chromium.launch();
const rows = [];
for (const [label, query] of [
  ['legacy', '?legacy=1'],
  ['adaptive', ''],
  ['capture', '?capture=1'],
]) {
  const row = await measure(browser, label, query);
  rows.push(row);
  console.log(`[perf-compare] ${label} done`, row.errors && row.errors.length ? row.errors : 'no console errors');
}
/**
 * Phase 2 — same-scene A/B of each lever.
 *
 * Phase 1 loads three separate pages, so the two runs are not in exactly
 * the same world state (asteroids drift, particles come and go). This
 * phase flips ONE lever at a time inside ONE page and measures the page's
 * own requestAnimationFrame rate, which is the cleanest comparison
 * available in a headless browser.
 *
 * Note: headless Chromium rasterizes with SwiftShader (software), so this
 * over-weights pixel/fill cost compared to a real GPU. The relative
 * direction is valid; the absolute fps is not.
 */
async function measureFps(page, ms) {
  await page.evaluate(() => {
    window.__ab = { frames: 0, start: performance.now() };
    const tick = () => { window.__ab.frames += 1; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await page.waitForTimeout(ms);
  return page.evaluate(() => {
    const elapsed = performance.now() - window.__ab.start;
    return {
      fps: Math.round((window.__ab.frames / (elapsed / 1000)) * 10) / 10,
      state: window.__perf.state,
      calls: window.__perf.drawCalls,
      tris: window.__perf.drawnTris,
      scale: window.__perf.resolution.scale,
      pixels: window.__perf.resolution.pixels,
      shadows: !!window.__app.renderer.shadowMap.enabled,
    };
  });
}

async function runAb(browser) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
  });
  await page.goto(`${URL_BASE}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('canvas', { timeout: 20000 });
  await page.keyboard.press('Space');
  await page.waitForTimeout(3000);

  const rows2 = [];
  const step = async (label, setup) => {
    await page.evaluate(setup);
    await page.waitForTimeout(1500); // let the controller settle
    rows2.push({ label, ...(await measureFps(page, 5000)) });
  };

  // Resolution lever. `RENDER_SCALE` pins the controller (no auto steps).
  await step('scale 1.00', () => { window.RENDER_SCALE = 1; });
  await step('scale 0.50', () => { window.RENDER_SCALE = 0.5; });
  // Shadow lever, resolution pinned back to full so only one variable moves.
  await step('scale 1.00 · shadows off', () => {
    window.RENDER_SCALE = 1;
    window.__app.renderer.shadowMap.enabled = false;
  });
  await step('scale 1.00 · shadows on', () => {
    window.__app.renderer.shadowMap.enabled = true;
  });

  await page.close();

  console.log('');
  console.log('lever                  state      scale  pixels        calls  tris      fps');
  console.log('---------------------  ---------  -----  ------------  -----  --------  ----');
  for (const r of rows2) {
    console.log(
      `${r.label.padEnd(21)}  ${String(r.state).padEnd(9)}  ${String(r.scale).padStart(5)}  ` +
      `${String(r.pixels).padStart(12)}  ${String(r.calls).padStart(5)}  ${num(r.tris).padStart(8)}  ${String(r.fps).padStart(4)}`,
    );
  }
  console.log('');
}

if (!args.includes('--no-ab')) {
  await runAb(browser);
}

await browser.close();

console.log('');
console.log('run       state     drawCalls(med/min)  drawnTris   sceneVerts  sceneTris   scale  pixels        fps');
console.log('--------  --------  ------------------  ---------   ----------  ---------   -----  ------------  ----');
for (const r of rows) {
  console.log(
    `${r.label.padEnd(9)} ${String(r.state).padEnd(8)}  ${`${num(r.drawCalls)}/${num(r.drawCallsMin)}`.padStart(18)}  ${num(r.drawnTris).padStart(9)}   ` +
    `${num(r.sceneVerts).padStart(10)}  ${num(r.sceneTris).padStart(9)}   ` +
    `${String(r.scale).padStart(5)}  ${`${r.width}x${r.height}`.padStart(12)}  ${String(r.fps).padStart(4)}`,
  );
}
console.log('');
