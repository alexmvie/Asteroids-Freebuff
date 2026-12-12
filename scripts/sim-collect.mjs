#!/usr/bin/env node
/**
 * scripts/sim-collect.mjs
 *
 * Headless xypos simulation for the AI powerup-collection (COLLECT)
 * behavior. Runs the REAL `aiBrainTick` (src/entities/ai.js) against a
 * mirror of the ship physics (src/entities/ship.js) and records the
 * ship's XZ trace — the "xypos recording" used to SEE whether the AI
 * collects powerups cleanly or orbits them forever.
 *
 * Per scenario it writes:
 *   - artifacts/collect-sim/<name>/trace.json     — per-tick xypos +
 *     speed/dist/mode/thrust
 *   - artifacts/collect-sim/<name>/trace.svg      — top-down path plot
 *   - artifacts/collect-sim/<name>/metrics.json   — quality metrics
 *
 * Metrics:
 *   - collected / timeToCollect  — did it grab the powerup, how fast
 *   - pathRatio                  — path length / straight-line distance
 *                                  (1.0 = perfect; >1.5 = wasteful)
 *   - sweptAngle                 — cumulative angular travel around the
 *                                  target (0 = direct approach; a full
 *                                  orbit = 2π; "flies in circles" shows
 *                                  as multiple 2π wraps)
 *   - overshoot                  — max distance from target AFTER the
 *                                  ship first came within 2× pickup
 *                                  radius (0 = no fly-past)
 *   - maxSpeedNear               — max speed within 20u of the target
 *                                  (high = blowing through the pickup)
 *
 * Usage:
 *   node scripts/sim-collect.mjs                # all scenarios
 *   node scripts/sim-collect.mjs head-on lateral # subset
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { aiBrainTick } from '../src/entities/ai.js';
import {
  THRUST_ACCEL,
  MAX_SPEED,
  LINEAR_DRAG,
  YAW_SPEED,
  YAW_INERTIA_TAU,
} from '../src/entities/ship-constants.js';
import { POWERUP_PUSH_DRAG } from '../src/entities/powerup.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const OUT = join(ROOT, 'artifacts', 'collect-sim');

const DT = 1 / 60;
// Pickup gate from powerup-system.js: getRadius() 1.5 + SHIP_RADIUS 2 + 2.
const COLLECT_RADIUS = 6.5;
const MAX_TIME_S = 45;

// ---------------------------------------------------------------------------
// Ship physics mirror (must match src/entities/ship.js update() exactly for
// the 2DOF path: yaw inertia, thrust, drag, speed cap, integration).
// ---------------------------------------------------------------------------
function stepShip(ship, { yaw, thrust }, dt) {
  const targetAngularVel = yaw * YAW_SPEED;
  if (YAW_INERTIA_TAU > 0) {
    const aT = 1 - Math.exp(-dt / YAW_INERTIA_TAU);
    ship.angularVelocity += (targetAngularVel - ship.angularVelocity) * aT;
  } else {
    ship.angularVelocity = targetAngularVel;
  }
  ship.yaw += ship.angularVelocity * dt;

  const fwdX = -Math.sin(ship.yaw);
  const fwdZ = -Math.cos(ship.yaw);
  if (thrust) {
    ship.vx += fwdX * THRUST_ACCEL * dt;
    ship.vz += fwdZ * THRUST_ACCEL * dt;
  }
  const drag = Math.exp(-LINEAR_DRAG * dt);
  ship.vx *= drag;
  ship.vz *= drag;
  const speed = Math.hypot(ship.vx, ship.vz);
  if (speed > MAX_SPEED) {
    const k = MAX_SPEED / speed;
    ship.vx *= k;
    ship.vz *= k;
  }
  ship.x += ship.vx * dt;
  ship.z += ship.vz * dt;
}

function wrapAngle(a) {
  const TAU = Math.PI * 2;
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  else if (r < -Math.PI) r += TAU;
  return r;
}

// ---------------------------------------------------------------------------
// Scenario runner
// ---------------------------------------------------------------------------
function runScenario({ name, shipStart, powerupStart, powerupVel = { x: 0, z: 0 }, powerupTtl = null, maxTimeS = MAX_TIME_S }) {
  const ship = {
    x: shipStart.position.x,
    z: shipStart.position.z,
    vx: shipStart.velocity?.x ?? 0,
    vz: shipStart.velocity?.z ?? 0,
    yaw: shipStart.yaw ?? 0,
    angularVelocity: shipStart.angularVelocity ?? 0,
  };
  const pw = { x: powerupStart.x, z: powerupStart.z, vx: powerupVel.x, vz: powerupVel.z };
  let ttl = powerupTtl;

  const trace = [];
  let collected = false;
  let expired = false;
  let collectTime = -1;
  let prevAngle = null;
  let sweptAngle = 0;
  let pathLen = 0;
  let prevX = ship.x;
  let prevZ = ship.z;
  let maxSpeedNear = 0;
  let firstCloseDist = Infinity;
  let postFirstCloseMax = 0;
  let minDist = Infinity;
  let distWhenCollected = Infinity;
  let yawFlips = 0;
  let lastYawCmd = 0;
  let noseTravel = 0;
  let prevYaw = ship.yaw;

  const steps = Math.floor(maxTimeS / DT);
  for (let i = 0; i < steps; i++) {
    const t = i * DT;
    const dx = pw.x - ship.x;
    const dz = pw.z - ship.z;
    const dist = Math.hypot(dx, dz);
    minDist = Math.min(minDist, dist);
    const speed = Math.hypot(ship.vx, ship.vz);

    // Angular travel around the target (orbit detection).
    if (dist > 1e-6) {
      const a = Math.atan2(dz, dx);
      if (prevAngle !== null) {
        sweptAngle += Math.abs(wrapAngle(a - prevAngle));
      }
      prevAngle = a;
    }

    if (dist < COLLECT_RADIUS && !collected) {
      collected = true;
      collectTime = t;
      distWhenCollected = dist;
    }
    if (ttl !== null && ttl <= 0 && !collected) {
      expired = true;
      break;
    }

    // Overshoot: max distance reached AFTER first coming close.
    if (dist < 2 * COLLECT_RADIUS && firstCloseDist === Infinity) {
      firstCloseDist = dist;
    }
    if (firstCloseDist !== Infinity && dist > postFirstCloseMax) {
      postFirstCloseMax = dist;
    }
    if (dist < 20) {
      maxSpeedNear = Math.max(maxSpeedNear, speed);
    }

    if (collected) break;

    const decision = aiBrainTick({
      aiPos: { x: ship.x, z: ship.z },
      aiYaw: ship.yaw,
      aiVel: { x: ship.vx, z: ship.vz },
      // v0.78.0 — the COLLECT heading loop is rate-damped; without the
      // live yaw rate the simulation would measure the old bang-bang law.
      aiAngularVelocity: ship.angularVelocity,
      asteroids: [],
      powerupPos: { x: pw.x, z: pw.z },
      powerupVel: { x: pw.vx, z: pw.vz },
    });

    trace.push({
      t: +t.toFixed(3),
      x: +ship.x.toFixed(2),
      z: +ship.z.toFixed(2),
      yaw: +ship.yaw.toFixed(3),
      speed: +speed.toFixed(2),
      dist: +dist.toFixed(2),
      mode: decision.mode,
      yawCmd: decision.yaw,
      thrust: decision.thrust,
    });

    // v0.78.0 — steering smoothness: command reversals and total nose
    // travel. A limit cycle shows up as many reversals + high travel.
    if (decision.yaw !== 0 && lastYawCmd !== 0 && decision.yaw !== lastYawCmd) yawFlips += 1;
    if (decision.yaw !== 0) lastYawCmd = decision.yaw;

    stepShip(ship, decision, DT);
    noseTravel += Math.abs(wrapAngle(ship.yaw - prevYaw));
    prevYaw = ship.yaw;

    // Powerup push-drift decay (same as powerup.js).
    pw.x += pw.vx * DT;
    pw.z += pw.vz * DT;
    if (ttl !== null) ttl -= DT;
    const pd = Math.exp(-POWERUP_PUSH_DRAG * DT);
    pw.vx *= pd;
    pw.vz *= pd;

    pathLen += Math.hypot(ship.x - prevX, ship.z - prevZ);
    prevX = ship.x;
    prevZ = ship.z;
  }

  // Push the last position (post-collect) onto the trace for the SVG.
  trace.push({
    t: +(trace.length * DT).toFixed(3),
    x: +ship.x.toFixed(2),
    z: +ship.z.toFixed(2),
    speed: +Math.hypot(ship.vx, ship.vz).toFixed(2),
    dist: +Math.hypot(pw.x - ship.x, pw.z - ship.z).toFixed(2),
    mode: collected ? 'collected' : 'timeout',
    yawCmd: 0,
    thrust: false,
  });

  const startDist = Math.hypot(powerupStart.x - shipStart.position.x, powerupStart.z - shipStart.position.z);
  const overshootAfterClose = firstCloseDist !== Infinity ? postFirstCloseMax : 0;

  return {
    name,
    collected,
    expired,
    timeToCollect: collected ? +collectTime.toFixed(2) : null,
    startDist: +startDist.toFixed(1),
    minDist: +minDist.toFixed(2),
    pathLength: +pathLen.toFixed(1),
    pathRatio: +(pathLen / Math.max(startDist, 1e-6)).toFixed(2),
    sweptAngle: +sweptAngle.toFixed(1),
    orbitWraps: +(sweptAngle / (2 * Math.PI)).toFixed(2),
    overshoot: +overshootAfterClose.toFixed(1),
    maxSpeedNear: +maxSpeedNear.toFixed(1),
    distWhenCollected: +distWhenCollected.toFixed(2),
    yawFlips,
    yawFlipsPerS: +(yawFlips / Math.max(trace.length * DT, 1e-6)).toFixed(2),
    noseTravelDeg: +(noseTravel * 180 / Math.PI).toFixed(0),
    noseTravelDegPerS: +(noseTravel * 180 / Math.PI / Math.max(trace.length * DT, 1e-6)).toFixed(1),
    trace,
  };
}

// ---------------------------------------------------------------------------
// SVG path plot
// ---------------------------------------------------------------------------
function svgTrace(run, target, pad = 12) {
  const pts = run.trace;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  const spanX = Math.max(maxX - minX, 1);
  const spanZ = Math.max(maxZ - minZ, 1);
  const scale = Math.min(760 / spanX, 760 / spanZ);
  const W = spanX * scale + pad * 2;
  const H = spanZ * scale + pad * 2;
  const px = (x) => +(pad + (x - minX) * scale).toFixed(1);
  const py = (z) => +(pad + (z - minZ) * scale).toFixed(1);

  const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${px(p.x)} ${py(p.z)}`).join(' ');
  const start = pts[0];
  const end = pts[pts.length - 1];
  const cx = target.x;
  const cz = target.z;

  const title = `${run.name} — ${run.collected ? `collected @ ${run.timeToCollect}s` : 'TIMEOUT'} · path ${run.pathRatio}× · orbit ${run.orbitWraps} wraps · overshoot ${run.overshoot}u`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W.toFixed(0)}" height="${H.toFixed(0)}" viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}">
  <rect width="100%" height="100%" fill="#0b1220"/>
  <text x="${pad}" y="${pad - 2}" fill="#8fa3bf" font-family="monospace" font-size="11">${title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</text>
  <path d="${path}" fill="none" stroke="#48dbfb" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="${px(cx)}" cy="${py(cz)}" r="5.5" fill="none" stroke="#ffd166" stroke-width="1.5"/>
  <circle cx="${px(cx)}" cy="${py(cz)}" r="2.2" fill="#ffd166"/>
  <circle cx="${px(start.x)}" cy="${py(start.z)}" r="3.5" fill="none" stroke="#6effa8" stroke-width="1.5"/>
  <circle cx="${px(end.x)}" cy="${py(end.z)}" r="2.5" fill="#6effa8"/>
</svg>
`;
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------
const SCENARIOS = {
  'head-on': {
    shipStart: { position: { x: -120, z: 0 }, yaw: Math.PI / 2 }, // facing -X, straight at origin
    powerupStart: { x: 0, z: 0 },
  },
  'head-on-fast': {
    // Cruising at top speed straight INTO the pickup — the fly-through
    // exemption should grab it on the pass.
    shipStart: { position: { x: -60, z: 0 }, velocity: { x: 150, z: 0 }, yaw: Math.PI / 2 },
    powerupStart: { x: 0, z: 0 },
  },
  'near-fast': {
    // High speed, very close, aimed at the pickup.
    shipStart: { position: { x: -25, z: 0 }, velocity: { x: 140, z: 0 }, yaw: Math.PI / 2 },
    powerupStart: { x: 0, z: 0 },
  },
  'cruise': {
    // Mid-speed cruise when the powerup appears ahead.
    shipStart: { position: { x: -100, z: 0 }, velocity: { x: 100, z: 0 }, yaw: Math.PI / 2 },
    powerupStart: { x: 0, z: 0 },
  },
  'lateral': {
    shipStart: { position: { x: 0, z: -100 }, yaw: -Math.PI / 2 }, // facing +X, perpendicular to target
    powerupStart: { x: 0, z: 0 },
  },
  'behind-away': {
    // Moving away fast, pickup behind — must turn around.
    shipStart: { position: { x: 80, z: 0 }, velocity: { x: 120, z: 0 }, yaw: -Math.PI / 2 },
    powerupStart: { x: 0, z: 0 },
  },
  'drift': {
    shipStart: { position: { x: -100, z: 0 }, yaw: Math.PI / 2 },
    powerupStart: { x: 0, z: 0 },
    powerupVel: { x: 15, z: 0 },
  },
  'close-offset': {
    // The real-game hover case: fast, close, slightly offset (would
    // pass 9u away). Must NOT brake-hover; the tight turn grapples it.
    shipStart: { position: { x: -18, z: -6 }, velocity: { x: 25, z: 0 }, yaw: Math.PI / 2 },
    powerupStart: { x: 0, z: 0 },
  },
  'real-near-miss': {
    // Reproduced from the 100s browser capture (chase 2): the ship
    // coasts in at ~90 u/s with its FACING aligned on the powerup but
    // its VELOCITY 18° off the target line (velErr ≈ -0.31 rad). The
    // controller only thrusts when the FACING is aligned, so the
    // velocity never bends and the ship sweeps past at 7.3u — just
    // outside the 5.5u grab radius — then loops back to collect.
    shipStart: { position: { x: 135.2, z: -389.7 }, velocity: { x: 58.6, z: -70.3 }, yaw: -1.0 },
    powerupStart: { x: 221.4, z: -445.0 },
  },
  'fast-side': {
    // Cruising at 150 u/s with the powerup 300u ahead and 100u to the
    // side (18° velocity error). The ship must bend onto the target
    // line and collect on the pass — not sweep past and orbit.
    shipStart: { position: { x: 0, z: 0 }, velocity: { x: 150, z: 0 }, yaw: -Math.PI / 2 },
    powerupStart: { x: 300, z: 100 },
  },
  'far-drop': {
    // Real-game case: a kill drop 450u away while the ship idles.
    shipStart: { position: { x: 0, z: 0 }, yaw: 0 },
    powerupStart: { x: -450, z: 120 },
    powerupTtl: 20,
  },
  'crossing': {
    // A pushed pickup drifting across the approach line.
    shipStart: { position: { x: -220, z: 0 }, yaw: Math.PI / 2 },
    powerupStart: { x: 0, z: 0 },
    powerupVel: { x: 0, z: 60 },
    powerupTtl: 20,
  },
  'after-kill': {
    // The ship just blew past an asteroid (150 u/s) and the drop sits
    // 60u behind it. The controller must bleed the speed instead of
    // looping 5× the straight-line distance.
    shipStart: { position: { x: 0, z: 0 }, velocity: { x: 150, z: 0 }, yaw: -Math.PI / 2 },
    powerupStart: { x: -60, z: 0 },
    powerupTtl: 20,
  },
  'slow-off-line': {
    // 90u away, 15 u/s drift with the velocity 25° off the target line.
    shipStart: { position: { x: 0, z: 0 }, velocity: { x: 15, z: 0 }, yaw: -Math.PI / 2 },
    powerupStart: { x: 90, z: 40 },
    powerupTtl: 20,
  },
};

const names = process.argv.slice(2);
const toRun = names.length ? names : Object.keys(SCENARIOS);

for (const name of toRun) {
  const sc = SCENARIOS[name];
  if (!sc) {
    console.error(`Unknown scenario "${name}". Available: ${Object.keys(SCENARIOS).join(', ')}`);
    process.exitCode = 1;
    continue;
  }
  const run = runScenario({ name, ...sc });
  const dir = join(OUT, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'trace.json'), JSON.stringify(run.trace, null, 1));
  writeFileSync(join(dir, 'metrics.json'), JSON.stringify({
    name: run.name,
    collected: run.collected,
    timeToCollect: run.timeToCollect,
    startDist: run.startDist,
    minDist: run.minDist,
    pathLength: run.pathLength,
    pathRatio: run.pathRatio,
    sweptAngle: run.sweptAngle,
    orbitWraps: run.orbitWraps,
    overshoot: run.overshoot,
    maxSpeedNear: run.maxSpeedNear,
    distWhenCollected: run.distWhenCollected,
  }, null, 2));
  writeFileSync(join(dir, 'trace.svg'), svgTrace(run, sc.powerupStart));

  const status = run.collected
    ? `COLLECTED in ${run.timeToCollect}s`
    : run.expired ? 'EXPIRED (no pickup)' : 'TIMEOUT (no collection)';
  console.log(
    `${name.padEnd(14)} ${status.padEnd(22)} path ${String(run.pathRatio).padStart(5)}×  ` +
    `orbit ${String(run.orbitWraps).padStart(5)} wraps  overshoot ${String(run.overshoot).padStart(6)}u  ` +
    `near-speed ${String(run.maxSpeedNear).padStart(5)} u/s  minDist ${run.minDist}u`,
  );
}
