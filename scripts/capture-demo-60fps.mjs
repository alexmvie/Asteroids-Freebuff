#!/usr/bin/env node
// Capture the DEMO mode as a true 60 fps CFR video.
//
// Why CDP screencast: page.screenshot()/toDataURL run at ~14–18 fps in
// headless-shell. The new headless Chromium casts at ~99 fps, which is
// enough to resample every 60 Hz tick onto a real frame (no duplicates
// from a slow source, no fake interpolation).
//
// Usage:
//   npm run dev                                  # in another terminal
//   node scripts/capture-demo-60fps.mjs --seconds 20 --wait-near
//
// Options: --seconds N (default 20), --out DIR (default artifacts/demo-60fps),
//          --url URL (default http://localhost:5175/), --wait-near (start
//          when a reachable pickup is <160u away and COLLECT is active),
//          --keep-debug (leave the debug panels/overlay in the shot).
//
// Output: demo-60fps.mp4, telemetry.json, capture-stats.json in --out.
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const SECONDS = Number(arg('seconds', 20));
const OUT = arg('out', 'artifacts/demo-60fps');
const URL = arg('url', 'http://localhost:5175/');
const WAIT_NEAR = argv.includes('--wait-near');
const KEEP_DEBUG = argv.includes('--keep-debug');
const W = 1280, H = 720;
const TMP = join(tmpdir(), `demo-60fps-${process.pid}`);

mkdirSync(`${TMP}/cfr`, { recursive: true });
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  // No --disable-gpu-vsync: that flag cut the screencast to 52 fps.
  args: ['--enable-gpu', '--use-angle=metal', '--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.error('PAGE ERROR:', e.message));
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('canvas', { timeout: 20000 });
await page.waitForTimeout(7000); // demo mode boots + first spawns

if (!KEEP_DEBUG) {
  const state = await page.evaluate(() => {
    const btn = document.getElementById('debug-toggle-ai-flight');
    let before = null, after = null;
    if (btn) { before = btn.textContent; btn.click(); after = btn.textContent; }
    for (const sel of ['#debug-column', '#ai-tuners-column', '#ai-debug-overlay', '#debug-hud']) {
      for (const el of document.querySelectorAll(sel)) el.remove();
    }
    return { before, after, left: document.querySelectorAll('#ai-debug-overlay, #debug-hud, #ai-tuners-column').length };
  });
  console.log('debug view:', JSON.stringify(state));
}

if (WAIT_NEAR) {
  await page.waitForFunction(() => {
    const app = window.__app; if (!app) return false;
    const pw = app.powerupSystem.getPendingSpawn(); if (!pw) return false;
    const ai = app.demoAi.getShip(); const p = pw.getPosition();
    return Math.hypot(p.x - ai.position.x, p.z - ai.position.z) < 160
      && app.demoAi.getLastDecision().mode === 'powerup';
  }, null, { timeout: 40000, polling: 200 }).catch(() => console.log('no near pickup within 40s — starting anyway'));
}

await page.evaluate(() => {
  window.__rec = [];
  const app = window.__app, start = performance.now();
  const tick = () => {
    const ai = app.demoAi.getShip(), d = app.demoAi.getLastDecision();
    const pw = app.powerupSystem.getPendingSpawn(), p = pw ? pw.getPosition() : null;
    window.__rec.push({
      t: performance.now() - start, x: ai.position.x, z: ai.position.z, yaw: ai.rotation.yaw,
      vx: ai.velocity.x, vz: ai.velocity.z, omega: ai.angularVelocity,
      steer: d.yaw, thrust: d.thrust ? 1 : 0, mode: d.mode,
      px: p ? p.x : null, pz: p ? p.z : null,
      collected: window._aiMetrics?.powerupsCollected ?? 0,
    });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});

const cdp = await page.context().newCDPSession(page);
const frames = [];
cdp.on('Page.screencastFrame', (f) => {
  frames.push({ b64: f.data, ts: f.metadata.timestamp });
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.enable');
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
await page.waitForTimeout(SECONDS * 1000);
await cdp.send('Page.stopScreencast');

const rec = await page.evaluate(() => window.__rec);
const perf = await page.evaluate(() => (window.__perf ? JSON.parse(JSON.stringify(window.__perf)) : null));
await browser.close();

// CDP frame timestamps are not guaranteed in delivery order.
frames.sort((a, b) => a.ts - b.ts);
const tFirst = frames[0].ts;
const durationS = frames[frames.length - 1].ts - tFirst;
const times = frames.map((f) => (f.ts - tFirst) * 1000);
const cfrCount = Math.round(durationS * 60);
let cursor = 0;
const used = new Set();
for (let k = 0; k < cfrCount; k++) {
  const tick = (k / 60) * 1000;
  while (cursor + 1 < times.length && Math.abs(times[cursor + 1] - tick) <= Math.abs(times[cursor] - tick)) cursor++;
  used.add(cursor);
  writeFileSync(`${TMP}/cfr/f_${String(k).padStart(5, '0')}.jpg`, Buffer.from(frames[cursor].b64, 'base64'));
}

const ffmpeg = process.env.FFMPEG || 'ffmpeg';
execFileSync(ffmpeg, [
  '-y', '-v', 'error', '-framerate', '60', '-i', `${TMP}/cfr/f_%05d.jpg`,
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
  '-movflags', '+faststart', `${OUT}/demo-60fps.mp4`,
], { stdio: 'inherit' });

const durs = [];
for (let i = 1; i < frames.length; i++) durs.push((frames[i].ts - frames[i - 1].ts) * 1000);
durs.sort((a, b) => a - b);
const pct = (q) => durs[Math.min(durs.length - 1, Math.floor(durs.length * q))];
const stats = {
  seconds: +durationS.toFixed(2),
  screencastFrames: frames.length,
  screencastFps: +((frames.length - 1) / durationS).toFixed(1),
  frameMs: {
    mean: +(durs.reduce((a, b) => a + b, 0) / durs.length).toFixed(1),
    p50: +pct(0.5).toFixed(1), p95: +pct(0.95).toFixed(1), max: +durs[durs.length - 1].toFixed(1),
  },
  gameRafFps: +((rec.length - 1) / ((rec[rec.length - 1].t - rec[0].t) / 1000)).toFixed(1),
  cfrFrames: cfrCount,
  distinctFramesUsed: used.size,
  collected: rec.length ? rec[rec.length - 1].collected - rec[0].collected : 0,
  videoBytes: statSync(`${OUT}/demo-60fps.mp4`).size,
  perf,
};
console.log(JSON.stringify(stats, null, 2));
writeFileSync(`${OUT}/capture-stats.json`, JSON.stringify(stats, null, 2));
writeFileSync(`${OUT}/telemetry.json`, JSON.stringify({ rec, perf }, null, 1));
rmSync(TMP, { recursive: true, force: true });
