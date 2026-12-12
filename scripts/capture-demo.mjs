#!/usr/bin/env node
/**
 * scripts/capture-demo.mjs
 *
 * Browser capture of the DEMO attract screen for AI powerup-collection
 * analysis (Node + Playwright — the Python capture scripts need a
 * separate `pip install playwright`, this one runs on the installed
 * npm playwright).
 *
 * Records, into artifacts/ai-demo-capture/:
 *   - frames/frame_%03d.jpg   — canvas snapshots (for the MP4)
 *   - capture.mp4              — video, via ffmpeg
 *   - telemetry.json           — per-frame { t, ai:{x,z}, pw:{x,z}|null,
 *                                 dist, powerupsCollected, spawned, score }
 *   - summary.json             — metrics: collections, collection times
 *
 * The AI ship is located via the AI-flight-debug overlay group (the
 * only scene group containing THREE.Line children, positioned at the
 * AI ship every frame); the powerup via its userData.visual tag.
 * Capture markers (yellow powerup ring + green ship ring) are enabled
 * through window._captureState so the video makes the chase visible.
 *
 * Usage:
 *   node scripts/capture-demo.mjs [--seconds 75] [--fps 5] [--url http://localhost:5176/]
 */

import { chromium } from 'playwright';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const OUT = join(ROOT, 'artifacts', 'ai-demo-capture');

const args = process.argv.slice(2);
function opt(name, def) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
}
const SECONDS = parseInt(opt('seconds', '75'), 10);
const FPS = parseInt(opt('fps', '5'), 10);
const URL = opt('url', 'http://localhost:5176/');

function probeScene() {
  const scene = window.__app && window.__app.scene;
  if (!scene) return { ai: null, pw: null };
  let ai = null, pw = null;
  for (const c of scene.children) {
    if (!c || !c.isGroup) continue;
    let hasLine = false;
    c.traverse((o) => { if (o && o.isLine) hasLine = true; });
    if (hasLine) { ai = { x: c.position.x, z: c.position.z }; continue; }
    if (c.userData && c.userData.visual) pw = { x: c.position.x, z: c.position.z };
  }
  return { ai, pw };
}

function grabMode() {
  const q = (k) => {
    const el = document.querySelector(`[data-ai-debug="${k}"]`);
    return el ? el.textContent.trim() : null;
  };
  const fpsEl = document.querySelector('[data-debug="fps"]');
  return {
    mode: q('mode'),
    yaw: q('yaw'),
    thrust: q('thrust'),
    target: q('target'),
    fps: fpsEl ? parseFloat(fpsEl.textContent) : null,
  };
}

function grabFrame() {
  const canvases = Array.from(document.querySelectorAll('canvas'));
  if (!canvases.length) return null;
  const c = canvases.sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
  try { return c.toDataURL('image/jpeg', 0.88); } catch { return null; }
}

mkdirSync(join(OUT, 'frames'), { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('pageerror', (e) => console.error('PAGE ERROR:', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.error('CONSOLE ERROR:', m.text()); });

// v0.76.0 — `?capture=1` enables the renderer's preserveDrawingBuffer,
// which is OFF by default in the game (one buffer copy per frame).
// Without it the canvas.toDataURL() grab above returns a cleared buffer.
const captureUrl = URL + (URL.includes('?') ? '&' : '?') + 'capture=1';
console.log(`[capture-demo] loading ${captureUrl} …`);
await page.goto(captureUrl, { wait_until: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('canvas', { timeout: 20000 });
await page.waitForTimeout(4000); // let the world stream in + AI settle

// Per-frame RAF counter to measure the page's ACTUAL render rate. The
// game clamps physics dt to 1/30s, so at low headless FPS the game
// simulates slower than wall-clock — telemetry timestamps must be
// interpreted in game-time (wall × fps/30) or the AI looks 4-5×
// slower than it really is.
await page.evaluate(`
  window.__rafCount = 0;
  (function count() {
    window.__rafCount += 1;
    requestAnimationFrame(count);
  })();
`).catch(() => {});

// Enable capture markers (video visibility) via the automation hook.
await page.evaluate(`window._captureState = { recording: true, enabled: true, mode: 'AI TUNING', totalS: ${SECONDS}, fps: ${FPS} };`).catch(() => {});

let rafCount0 = 0;
let lastRaf = 0;

const telemetry = [];
const frameInterval = 1000 / FPS;
const startMs = Date.now();
const endMs = startMs + SECONDS * 1000;
let t0 = null;

while (Date.now() < endMs) {
  const loopStart = Date.now();
  const t = t0 === null ? 0 : (loopStart - startMs) / 1000;
  if (t0 === null) t0 = loopStart;

  const [probe, metrics, dataUrl, mode, raf] = await Promise.all([
    page.evaluate(probeScene).catch(() => ({ ai: null, pw: null })),
    page.evaluate('window._aiMetrics || {}').catch(() => ({})),
    page.evaluate(grabFrame).catch(() => null),
    page.evaluate(grabMode).catch(() => null),
    page.evaluate('window.__rafCount || 0').catch(() => 0),
  ]);
  if (lastRaf === 0) rafCount0 = raf;
  const rafFps = lastRaf > 0 ? (raf - lastRaf) / ((t - telemetry[telemetry.length - 1].t) || 0.25) : null;
  lastRaf = raf;

  const dist = probe.ai && probe.pw
    ? Math.hypot(probe.pw.x - probe.ai.x, probe.pw.z - probe.ai.z)
    : null;
  telemetry.push({
    t: +t.toFixed(2),
    ai: probe.ai ? { x: +probe.ai.x.toFixed(1), z: +probe.ai.z.toFixed(1) } : null,
    pw: probe.pw ? { x: +probe.pw.x.toFixed(1), z: +probe.pw.z.toFixed(1) } : null,
    dist: dist === null ? null : +dist.toFixed(1),
    mode: mode ? mode.mode : null,
    aiYaw: mode ? mode.yaw : null,
    aiThrust: mode ? mode.thrust : null,
    aiTarget: mode ? mode.target : null,
    collected: metrics.powerupsCollected ?? 0,
    spawned: metrics.powerupsSpawned ?? 0,
    score: metrics.score ?? 0,
    hudFps: mode ? mode.fps : null,
    rafFps: rafFps === null || !Number.isFinite(rafFps) ? null : +rafFps.toFixed(1),
  });

  if (dataUrl) {
    const frameIdx = telemetry.length - 1;
    const b64 = dataUrl.split(',')[1];
    writeFileSync(join(OUT, 'frames', `frame_${String(frameIdx).padStart(3, '0')}.jpg`), Buffer.from(b64, 'base64'));
  }

  const elapsed = Date.now() - loopStart;
  const sleep = Math.max(0, frameInterval - elapsed);
  await new Promise((r) => setTimeout(r, sleep));
}

await page.evaluate(`window._captureState.recording = false; window._captureState.enabled = false;`).catch(() => {});
await browser.close();

writeFileSync(join(OUT, 'telemetry.json'), JSON.stringify(telemetry, null, 1));

// ---- Assemble the video ------------------------------------------------
let video = null;
try {
  execFileSync('ffmpeg', [
    '-y', '-framerate', String(FPS),
    '-i', join(OUT, 'frames', 'frame_%03d.jpg'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    join(OUT, 'capture.mp4'),
  ], { stdio: 'ignore' });
  video = join(OUT, 'capture.mp4');
} catch {
  console.error('[capture-demo] ffmpeg failed — frames kept, no video.');
}

// ---- Summarize ----------------------------------------------------------
const collected = telemetry.filter((r) => r.collected > 0);
const spawnEvents = telemetry.filter((r) => r.spawned > 0);
// Collection timing: count pickup moments (collected counter increments).
const picks = [];
for (let i = 1; i < telemetry.length; i++) {
  if (telemetry[i].collected > telemetry[i - 1].collected) {
    picks.push(telemetry[i].t);
  }
}
// Approach quality: when a powerup exists, how long is the AI within
// 100u of it before it disappears (collected)? Report the max dist
// excursions and the near-approach durations.
const pwSegments = [];
let segStart = null;
for (const r of telemetry) {
  if (r.pw) {
    if (segStart === null) segStart = r.t;
  } else if (segStart !== null) {
    pwSegments.push({ from: segStart, to: r.t, len: r.t - segStart });
    segStart = null;
  }
}

const summary = {
  url: URL,
  seconds: SECONDS,
  fps: FPS,
  frames: telemetry.length,
  video,
  powerupsCollected: collected.length ? collected[collected.length - 1].collected : 0,
  powerupsSpawned: spawnEvents.length ? spawnEvents[spawnEvents.length - 1].spawned : 0,
  collectionTimes: picks,
  score: telemetry.length ? telemetry[telemetry.length - 1].score : 0,
  // Time each powerup was visible on the field before being collected
  // (from first probe frame with a powerup to the pickup tick).
  fieldLifetimes: pwSegments,
};
writeFileSync(join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
