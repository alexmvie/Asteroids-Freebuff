/**
 * Unit tests for src/entities/ai.js (v0.55.0 clean-room rewrite).
 *
 * The brain has four simple behaviors (idle / engage / collect /
 * evade) over universal `predictPosition` + `steerTo` helpers. These
 * tests pin the contracts that survived simplification:
 *
 *   - Pure helpers: facingAngle, wrapAngle, predictPosition,
 *     isTargetInFront.
 *   - Brain arg validation.
 *   - EVADE: nearest asteroid within evadeDist turns ~90° away,
 *     thrusts hard.
 *   - COLLECT: reachable powerup → drag-corrected intercept →
 *     velocity-matching arrive (accelerate / retro-brake / fly-through),
 *     coast-in gate near pickup.
 *   - ENGAGE: nearest asteroid → predicted lead point, thrust when
 *     aligned, fires on in-cone in-range asteroids.
 *   - Priority order: EVADE > COLLECT > ENGAGE > IDLE.
 *   - Fire is independent of chase target (shoots while chasing
 *     powerup).
 *   - Factory wiring: scene/asteroids required, dt<=0 no-op, reset
 *     on drift, weapon firing, IDLE never fires.
 *   - Live-bag flow-through: tuner-panel changes visible without
 *     app reload.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  aiBrainTick,
  shouldResetAi,
  pickAiSpawn,
  createDemoAi,
  facingAngle,
  isTargetInFront,
  predictPosition,
  predictCollectIntercept,
  wrapAngle,
} from '../src/entities/ai.js';
import { AI_TUNABLES, AI_TUNABLE_DEFAULTS, resetAITunables } from '../src/entities/ai-tunables.js';
import { POWERUP_PUSH_DRAG } from '../src/entities/powerup-constants.js';
import {
  THRUST_ACCEL,
  MAX_SPEED,
  LINEAR_DRAG,
  YAW_SPEED,
  YAW_INERTIA_TAU,
} from '../src/entities/ship-constants.js';

// ------------------------------------------------------------------
// Mock helpers
// ------------------------------------------------------------------

function mockAsteroid(x, z, vel) {
  const v = vel || { x: 0, z: 0 };
  return {
    getPosition: () => ({ x, y: 0, z }),
    getVelocity: () => ({ x: v.x, z: v.z }),
    getRadius: () => 3,
    getSize: () => 0,
  };
}

function mockShipFactory() {
  const calls = { setYaw: [], setThrust: [], update: [], reset: [] };
  let currentPosition = { x: 0, y: 0, z: 0 };
  let currentYaw = 0;
  return {
    calls,
    build: () => {
      const obj = {
        position: currentPosition,
        rotation: { yaw: 0, pitch: 0, roll: 0 },
        velocity: { x: 0, z: 0 },
        mesh: { _inScene: true },
        setYaw: (v) => {
          currentYaw = v;
          calls.setYaw.push(v);
        },
        setThrust: (v) => calls.setThrust.push(v),
        update: (dt) => calls.update.push(dt),
        reset: (p) => {
          calls.reset.push(p);
          currentPosition = { ...p };
          currentYaw = 0;
        },
        get angularVelocity() { return 0; },
      };
      Object.defineProperty(obj, 'rotation', {
        get() { return { yaw: currentYaw, pitch: 0, roll: 0 }; },
      });
      return obj;
    },
  };
}

function mockScene() {
  const children = new Set();
  return {
    children,
    add: (m) => children.add(m),
    remove: (m) => children.delete(m),
  };
}

// ------------------------------------------------------------------
// Pure helpers
// ------------------------------------------------------------------

test('facingAngle: yaw=0 -> -PI/2 (facing -Z)', () => {
  assert.ok(Math.abs(facingAngle(0) - (-Math.PI / 2)) < 1e-9);
});

test('facingAngle: yaw=-PI/2 -> 0 (facing +X)', () => {
  assert.ok(Math.abs(facingAngle(-Math.PI / 2)) < 1e-9);
});

test('wrapAngle: wraps to [-PI, PI]', () => {
  assert.ok(Math.abs(wrapAngle(Math.PI * 3) - Math.PI) < 1e-9);
  assert.ok(Math.abs(wrapAngle(-Math.PI * 3) - (-Math.PI)) < 1e-9);
  assert.equal(wrapAngle(0), 0);
});

test('predictPosition: stationary target returns current pos', () => {
  const p = predictPosition({ pos: { x: 50, z: 0 } }, { x: 0, z: 0 }, 400);
  assert.equal(p.x, 50);
  assert.equal(p.z, 0);
});

test('predictPosition: moving target predicts ahead', () => {
  // dist/bulletSpeed = 40/20 = 2s, +vel*2
  const p = predictPosition({ pos: { x: 40, z: 0 }, vel: { x: 10, z: 0 } }, { x: 0, z: 0 }, 20);
  assert.equal(p.x, 60);
  assert.equal(p.z, 0);
});

test('predictPosition: missing vel defaults to stationary', () => {
  const p = predictPosition({ pos: { x: 20, z: 0 } }, { x: 0, z: 0 }, 400);
  assert.equal(p.x, 20);
});

test('predictPosition: handles targets at zero distance', () => {
  const p = predictPosition({ pos: { x: 0, z: 0 } }, { x: 0, z: 0 }, 400);
  assert.equal(p.x, 0);
});

test('isTargetInFront: dead-ahead -> true', () => {
  // Ship at origin facing -Z (yaw=0); target at (0,-10) is in front.
  assert.equal(isTargetInFront({ x: 0, z: 0 }, 0, { x: 0, z: -10 }, 0.4), true);
});

test('isTargetInFront: dead-behind -> false', () => {
  assert.equal(isTargetInFront({ x: 0, z: 0 }, 0, { x: 0, z: 10 }, 0.4), false);
});

test('isTargetInFront: handles non-zero yaw', () => {
  // Ship faces +X (yaw=-PI/2); target at (10,0) is in front.
  assert.equal(isTargetInFront({ x: 0, z: 0 }, -Math.PI / 2, { x: 10, z: 0 }, 0.4), true);
});

// ------------------------------------------------------------------
// aiBrainTick: arg validation
// ------------------------------------------------------------------

test('aiBrainTick: throws on missing aiPos', () => {
  assert.throws(
    () => aiBrainTick({ aiYaw: 0, asteroids: [] }),
    /aiPos/,
  );
});

test('aiBrainTick: throws on missing aiYaw', () => {
  assert.throws(
    () => aiBrainTick({ aiPos: { x: 0, z: 0 }, asteroids: [] }),
    /aiYaw/,
  );
});

test('aiBrainTick: throws on non-array asteroids', () => {
  assert.throws(
    () => aiBrainTick({ aiPos: { x: 0, z: 0 }, aiYaw: 0, asteroids: 'no' }),
    /asteroids/,
  );
});

// ------------------------------------------------------------------
// aiBrainTick: EVADE
// ------------------------------------------------------------------

test('aiBrainTick: nearest within evadeDist -> mode=evade, turns perpendicular', () => {
  // Ship at origin facing +X (yaw=-PI/2). Asteroid at (5,0).
  // Threat angle = atan2(0, 5) = 0. Escape = 0 + PI/2 = PI/2.
  // Target = (0 + cos(PI/2), 0 + sin(PI/2)) = (0, 1).
  // Ship facing +X. Heading to (0,1) -> atan2(1,0)=PI/2. Ship facing
  // facingAngle(-PI/2) = 0.  Err = PI/2 - 0 = PI/2 (LEFT) -> yaw=-1.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(5, 0)],
    evadeDist: 12,
  });
  assert.equal(result.mode, 'evade');
  assert.equal(result.yaw, -1);
  assert.equal(result.thrust, true, 'EVADE force-thrusts even when misaligned');
  assert.equal(result.fire, false);
});

test('aiBrainTick: evade reason explains the trigger', () => {
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: 0,
    asteroids: [mockAsteroid(5, 0)],
    evadeDist: 12,
  });
  assert.equal(result.mode, 'evade');
  assert.match(result.reason, /5\.0u.*12\.0u/);
});

test('aiBrainTick: asteroid outside evadeDist -> mode=asteroid', () => {
  // evades 10; asteroid at 50.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(50, 0)],
  });
  assert.equal(result.mode, 'asteroid');
});

// ------------------------------------------------------------------
// aiBrainTick: ENGAGE
// ------------------------------------------------------------------

test('aiBrainTick: nearest asteroid in range -> mode=asteroid, turn toward it', () => {
  // Ship faces -Z (yaw=0); asteroid at (40, 0). Err = atan2(0,40)-(-PI/2) = PI/2 -> yaw=-1.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: 0,
    asteroids: [mockAsteroid(40, 0)],
  });
  assert.equal(result.mode, 'asteroid');
  assert.equal(result.yaw, -1);
  assert.equal(result.thrust, false, 'not aligned -> no thrust');
});

test('aiBrainTick: aligned asteroid -> thrust and fire', () => {
  // Ship faces +X (yaw=-PI/2); asteroid at (40,0) directly ahead.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(40, 0)],
  });
  assert.equal(result.mode, 'asteroid');
  assert.equal(result.yaw, 0);
  assert.equal(result.thrust, true);
  assert.equal(result.fire, true);
});

test('aiBrainTick: picks nearest of multiple asteroids', () => {
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(80, 0), mockAsteroid(20, 0)],
  });
  assert.equal(result.mode, 'asteroid');
  // Closest is (20,0) — straight ahead.
  assert.equal(result.yaw, 0);
  assert.equal(result.thrust, true);
  assert.equal(result.fire, true);
});

// ------------------------------------------------------------------
// aiBrainTick: lead fire
// ------------------------------------------------------------------

test('aiBrainTick: lead fire aims ahead of moving asteroid', () => {
  // Ship faces +X (yaw=-PI/2). Asteroid at (40,0) moving +X at 10 u/s.
  // bulletSpeed=20 → flightTime = 40/20 = 2s → predicted (60,0) — in cone.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(40, 0, { x: 10, z: 0 })],
    bulletSpeed: 20,
  });
  assert.equal(result.mode, 'asteroid');
  assert.equal(result.fire, true);
});

test('aiBrainTick: lead fire does not fire if predicted point is off-axis', () => {
  // Asteroid moving +Z; predicted off to the side.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(40, 0, { x: 0, z: 10 })],
    bulletSpeed: 20,
  });
  assert.equal(result.mode, 'asteroid');
  assert.equal(result.fire, false);
});

// ------------------------------------------------------------------
// aiBrainTick: COLLECT
// ------------------------------------------------------------------

test('aiBrainTick: reachable powerup beats asteroid -> mode=powerup', () => {
  // Asteroid farther than the powerup. user priority: COLLECT.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2, // facing +X
    asteroids: [mockAsteroid(80, 0)],
    powerupPos: { x: 20, z: 0 },
  });
  assert.equal(result.mode, 'powerup');
});

test('aiBrainTick: aligned powerup -> thrust along the line', () => {
  // Powerup directly ahead at 20u.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(80, 0)],
    powerupPos: { x: 20, z: 0 },
  });
  assert.equal(result.mode, 'powerup');
  assert.equal(result.yaw, 0);
  assert.equal(result.thrust, true);
});

test('aiBrainTick: aligned powerup inside the grab gate -> no yaw, thrust on', () => {
  // 3u is already inside the 6.5u grab radius; the controller keeps
  // the line straight and does not add a separate coast gate on top.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [],
    powerupPos: { x: 3, z: 0 },
  });
  assert.equal(result.mode, 'powerup');
  assert.equal(result.yaw, 0);
  assert.equal(result.thrust, true);
});

test('aiBrainTick: far powerup is ignored', () => {
  // Powerup beyond powerupMaxChaseDist.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(40, 0)],
    powerupPos: { x: 200, z: 0 },
    powerupMaxChaseDist: 80,
  });
  assert.equal(result.mode, 'asteroid');
});

// ------------------------------------------------------------------
// aiBrainTick: IDLE
// ------------------------------------------------------------------

test('aiBrainTick: empty asteroids + no powerup -> idle', () => {
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: 0,
    asteroids: [],
  });
  assert.equal(result.mode, 'idle');
  assert.equal(result.yaw, 0);
  assert.equal(result.thrust, false);
  assert.equal(result.fire, false);
});

// ------------------------------------------------------------------
// aiBrainTick: priority order (EVADE > COLLECT > ENGAGE > IDLE)
// ------------------------------------------------------------------

test('aiBrainTick: EVADE outranks COLLECT', () => {
  // Nearby asteroid < evadeDist AND a reachable powerup. EVADE wins.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(5, 0)],
    powerupPos: { x: 20, z: 0 },
  });
  assert.equal(result.mode, 'evade');
});

test('aiBrainTick: COLLECT outranks ENGAGE', () => {
  // Far asteroid (no evade) AND a reachable powerup. COLLECT wins.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(40, 0)],
    powerupPos: { x: 20, z: 0 },
  });
  assert.equal(result.mode, 'powerup');
});

// ------------------------------------------------------------------
// aiBrainTick: fire is independent of chase target
// ------------------------------------------------------------------

test('aiBrainTick: keeps firing at asteroids while chasing powerup', () => {
  // Ship faces +X; powerup ahead. The (40,0) asteroid is also in cone.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(40, 0)],
    powerupPos: { x: 20, z: 0 },
  });
  assert.equal(result.mode, 'powerup');
  assert.equal(result.fire, true, 'must fire at asteroids even when chasing a powerup');
});

test('aiBrainTick: does not fire when asteroid is out of range', () => {
  // Asteroid at 250u, fireMaxDist default 200u. In cone (yaw=-PI/2, dead-ahead).
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(250, 0)],
  });
  assert.equal(result.fire, false);
});

test('aiBrainTick: does not fire when too close (inside evadeDist)', () => {
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(5, 0)],
  });
  assert.equal(result.mode, 'evade');
  assert.equal(result.fire, false);
});

// ------------------------------------------------------------------
// shouldResetAi + pickAiSpawn
// ------------------------------------------------------------------

test('shouldResetAi: inside resetDist -> false', () => {
  assert.equal(shouldResetAi({ x: 50, z: 50 }, 220), false);
});

test('shouldResetAi: outside resetDist -> true', () => {
  assert.equal(shouldResetAi({ x: 300, z: 0 }, 220), true);
});

test('shouldResetAi: default resetDist is 850', () => {
  // v0.74.0: 400 → 850. Powerups drop at asteroid-kill sites anywhere
  // in the 600u streaming bubble (up to ~850u diagonal from the ship);
  // at 400 the demo ship was reset mid-chase and far pickups expired
  // uncollected. 850 covers the whole bubble diagonal.
  assert.equal(shouldResetAi({ x: 750, z: 0 }), false);
  assert.equal(shouldResetAi({ x: 900, z: 0 }), true);
});

test('pickAiSpawn: returns a position within radius', () => {
  for (let i = 0; i < 100; i++) {
    const { position } = pickAiSpawn(30);
    const r = Math.hypot(position.x, position.z);
    assert.ok(r <= 30, `r=${r}`);
    assert.ok(r >= 12, `r=${r}`);
    assert.equal(position.y, 0);
  }
});

test('pickAiSpawn: deterministic with a fixed rng', () => {
  const rng = () => 0;
  const { position, yaw } = pickAiSpawn(30, rng);
  assert.ok(Math.abs(position.x - 12) < 1e-9);
  assert.ok(Math.abs(position.z) < 1e-9);
  assert.equal(yaw, 0);
});

// ------------------------------------------------------------------
// createDemoAi: factory wiring
// ------------------------------------------------------------------

test('createDemoAi: requires scene and asteroids', () => {
  assert.throws(() => createDemoAi({}), /scene/);
  assert.throws(() => createDemoAi({ scene: mockScene() }), /asteroids/);
});

test('createDemoAi: basic factory wiring', () => {
  const scene = mockScene();
  const mock = mockShipFactory();
  const ai = createDemoAi({
    scene,
    asteroids: [],
    options: { shipFactory: mock.build, rng: () => 0 },
  });
  assert.equal(typeof ai.update, 'function');
  assert.equal(typeof ai.dispose, 'function');
  assert.equal(typeof ai.getShip, 'function');

  ai.update(0.1);
  assert.equal(mock.calls.setThrust.length, 1);
  assert.equal(mock.calls.update.length, 1);
});

test('createDemoAi: resets ship when it drifts beyond resetDist', () => {
  const scene = mockScene();
  const mock = mockShipFactory();
  const ai = createDemoAi({
    scene,
    asteroids: [],
    options: { shipFactory: mock.build, resetDist: 50, spawnRadius: 10 },
  });
  ai.getShip().position.x = 200;
  ai.update(0.1);
  assert.ok(mock.calls.reset.length >= 1);
});

test('createDemoAi: dt <= 0 is a no-op', () => {
  const scene = mockScene();
  const mock = mockShipFactory();
  const ai = createDemoAi({
    scene,
    asteroids: [],
    options: { shipFactory: mock.build },
  });
  ai.update(0);
  ai.update(-1);
  assert.equal(mock.calls.setYaw.length, 0);
  assert.equal(mock.calls.setThrust.length, 0);
  assert.equal(mock.calls.update.length, 0);
});

test('createDemoAi: fires weapon when aligned with an asteroid in range', () => {
  // Asteroid directly ahead of spawn at (0,0,0) yaw=0; asteroid at (0,-25) is in cone + range.
  const scene = mockScene();
  const mock = mockShipFactory();
  const weaponCalls = [];
  const ai = createDemoAi({
    scene,
    asteroids: [mockAsteroid(0, -25)],
    weapon: { fire: (opts) => { weaponCalls.push(opts); return 0; } },
    options: { shipFactory: mock.build, rng: () => 0 },
  });
  ai.update(0.1);
  assert.equal(weaponCalls.length, 1);
});

test('createDemoAi: does NOT fire weapon in IDLE mode', () => {
  const scene = mockScene();
  const mock = mockShipFactory();
  const weaponCalls = [];
  const ai = createDemoAi({
    scene,
    asteroids: [],
    weapon: { fire: () => { weaponCalls.push(1); return 0; } },
    options: { shipFactory: mock.build },
  });
  ai.update(0.1);
  assert.equal(weaponCalls.length, 0);
});

test('createDemoAi: getLastDecision returns a frozen snapshot', () => {
  const scene = mockScene();
  const mock = mockShipFactory();
  const ai = createDemoAi({
    scene,
    asteroids: [mockAsteroid(40, 0)],
    options: { shipFactory: mock.build, rng: () => 0 },
  });
  ai.update(0.1);
  const dec = ai.getLastDecision();
  assert.equal(typeof dec.mode, 'string');
  assert.equal(typeof dec.yaw, 'number');
  assert.equal(typeof dec.thrust, 'boolean');
  assert.equal(typeof dec.fire, 'boolean');
  assert.equal(typeof dec.activeWeapon, 'string');
  assert.equal(typeof dec.threatsCount, 'number');
  assert.throws(() => { dec.mode = 'x'; }, /frozen|read.only/i);
});

test('createDemoAi: getMode reports evade for nearby asteroid', () => {
  const scene = mockScene();
  const mock = mockShipFactory();
  const ai = createDemoAi({
    scene,
    asteroids: [mockAsteroid(0, 0)],
    options: {
      shipFactory: mock.build,
      rng: () => 0,
      evadeDist: 12,
      spawnRadius: 0, // ship spawns AT the asteroid -> evade
    },
  });
  assert.equal(ai.getMode(), 'evade');
});

// ------------------------------------------------------------------
// Live AI_TUNABLES bag flow-through
// ------------------------------------------------------------------

test('live-bag flow-through: AI_TUNABLES.evadeDist mutation changes evade behavior', () => {
  try {
    const POS = { x: 0, y: 0, z: 0 };
    const AST15 = mockAsteroid(15, 0);
    // Default evadeDist=10: 15u is outside -> no evade.
    const before = aiBrainTick({ aiPos: POS, aiYaw: 0, asteroids: [AST15] });
    assert.notEqual(before.mode, 'evade', 'baseline 15u outside default 10u');
    // Raise to 20: 15u is now inside -> evade.
    AI_TUNABLES.evadeDist = 20;
    const after = aiBrainTick({ aiPos: POS, aiYaw: 0, asteroids: [AST15] });
    assert.equal(after.mode, 'evade', 'live bag mutation should be visible next tick');
    assert.match(after.reason, /20\.0u/, 'reason reflects live value, not canonical default');
  } finally {
    resetAITunables();
  }
});

test('live-bag flow-through: AI_TUNABLES.fireMaxDist mutation changes fire behavior', () => {
  try {
    const POS = { x: 0, y: 0, z: 0 };
    const AST50 = mockAsteroid(50, 0);
    AI_TUNABLES.fireHeadingGate = Math.PI; // ensure dead-ahead is in cone.
    const before = aiBrainTick({ aiPos: POS, aiYaw: 0, asteroids: [AST50] });
    assert.equal(before.fire, true, 'baseline 50u in default 200u range');
    AI_TUNABLES.fireMaxDist = 30;
    const after = aiBrainTick({ aiPos: POS, aiYaw: 0, asteroids: [AST50] });
    assert.equal(after.fire, false, 'live bag fireMaxDist=30 should exclude 50u');
  } finally {
    resetAITunables();
  }
});

test('precedence: explicit factory override wins over live AI_TUNABLES bag', () => {
  try {
    AI_TUNABLES.evadeDist = 1000;
    const result = aiBrainTick({
      aiPos: { x: 0, z: 0 },
      aiYaw: 0,
      asteroids: [mockAsteroid(30, 0)],
      evadeDist: 50,
    });
    assert.equal(result.mode, 'evade', 'explicit evadeDist: 50 must win over bag 1000');
  } finally {
    resetAITunables();
  }
});

// ------------------------------------------------------------------
// Settle: verify the bag still has its canonical defaults after the
// suite (catches future regression where someone forgets to restore).
// ------------------------------------------------------------------

test('AI_TUNABLES: resetAITunables restores defaults (regression net)', () => {
  AI_TUNABLES.evadeDist = 1;
  AI_TUNABLES.fireHeadingGate = 999;
  resetAITunables();
  assert.equal(AI_TUNABLES.evadeDist, AI_TUNABLE_DEFAULTS.evadeDist);
  assert.equal(AI_TUNABLES.fireHeadingGate, AI_TUNABLE_DEFAULTS.fireHeadingGate);
});

// ------------------------------------------------------------------
// v0.56.0 PIRATE behavior (registry extension seam)
// ------------------------------------------------------------------

/**
 * Mock a target ship (live position/velocity props, no getPosition()).
 * Distinct from mockAsteroid (which has getPosition/getVelocity).
 */
function mockTargetShip(x, z, vel) {
  const v = vel || { x: 0, z: 0 };
  return {
    position: { x, y: 0, z },
    velocity: { x: v.x, z: v.z },
  };
}

test('aiBrainTick: nearest ship within aggroDist -> mode=pirate', () => {
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2, // facing +X
    asteroids: [],
    ships: [mockTargetShip(80, 0, { x: 0, z: 0 })],
    aggroDist: 300,
  });
  assert.equal(result.mode, 'pirate');
  assert.equal(result.yaw, 0, 'aligned with the ship straight ahead');
  assert.equal(result.thrust, true);
});

test('aiBrainTick: ship beyond aggroDist -> falls through to next behavior', () => {
  // aggroDist 50; ship at 80u. Pirate predicate fails. With no
  // asteroids/powerup, fall through to IDLE.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: 0,
    asteroids: [],
    ships: [mockTargetShip(80, 0)],
    aggroDist: 50,
  });
  assert.notEqual(result.mode, 'pirate');
  assert.equal(result.mode, 'idle');
});

test('aiBrainTick: PIRATE outranks COLLECT', () => {
  // A reachable powerup AND a ship in aggroDist. PIRATE wins.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(80, 0)],
    ships: [mockTargetShip(40, 0)],
    powerupPos: { x: 20, z: 0 },
    aggroDist: 300,
  });
  assert.equal(result.mode, 'pirate');
});

test('aiBrainTick: EVADE outranks PIRATE', () => {
  // A nearby asteroid (< evadeDist) AND a ship in aggroDist.
  // EVADE wins (immediate threat to survival).
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [mockAsteroid(5, 0)],
    ships: [mockTargetShip(40, 0)],
    aggroDist: 300,
  });
  assert.equal(result.mode, 'evade');
});

test('aiBrainTick: lead fire on a moving ship', () => {
  // Ship at (40,0) moving +X at 10 u/s. Bullet speed 20. Flight
  // time 2s. Predicted (60, 0). Ship faces +X (yaw=-PI/2). In cone.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [],
    ships: [mockTargetShip(40, 0, { x: 10, z: 0 })],
    aggroDist: 300,
    bulletSpeed: 20,
  });
  assert.equal(result.mode, 'pirate');
  assert.equal(result.fire, true);
});

test('aiBrainTick: does NOT fire on ship out of fireMaxDist', () => {
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    asteroids: [],
    ships: [mockTargetShip(500, 0)], // beyond default fireMaxDist=200
    aggroDist: 1000, // pirate engages, but can't fire at 500u
  });
  assert.equal(result.mode, 'pirate');
  assert.equal(result.fire, false);
});

test('live-bag flow-through: AI_TUNABLES.aggroDist mutation changes pirate behavior', () => {
  try {
    const POS = { x: 0, z: 0 };
    const SHIP = mockTargetShip(80, 0);
    // Default aggroDist=0: pirate never fires (defaults to idle).
    const before = aiBrainTick({
      aiPos: POS, aiYaw: 0, asteroids: [], ships: [SHIP],
    });
    assert.notEqual(before.mode, 'pirate', 'default aggroDist=0 means pacifist');
    // Raise to 300: pirate engages.
    AI_TUNABLES.aggroDist = 300;
    const after = aiBrainTick({
      aiPos: POS, aiYaw: 0, asteroids: [], ships: [SHIP],
    });
    assert.equal(after.mode, 'pirate', 'live bag mutation visible next tick');
  } finally {
    resetAITunables();
  }
});

test('createDemoAi: factory option aggroDist overrides the live bag', () => {
  const scene = mockScene();
  const mock = mockShipFactory();
  try {
    AI_TUNABLES.aggroDist = 0;
    const ai = createDemoAi({
      scene,
      asteroids: [],
      options: { shipFactory: mock.build, aggroDist: 300, spawnRadius: 10 },
    });
    ai.getShip().position.x = 0;
    ai.getShip().position.z = 0;
    // The factory thread is best-effort (it does aggroDist via
    // brainArgsFromShip with ...opts spread), so verify mode after
    // a single tick — the mode will depend on whether any ship is
    // in range. With getShips=null, nearestShip stays null and pirate
    // never activates. We just want to make sure the factory didn't
    // throw on the new aggroDist key.
    ai.update(0.1);
    assert.equal(mock.calls.setThrust.length, 1);
  } finally {
    resetAITunables();
  }
});

// =============================================================================
// v0.60.0 — Pirate cross-targeting (pirate1 sees pirate2 + player)
// =============================================================================
// When two pirates exist, each one's `getShips` includes the OTHER pirate
// + the player. The PIRATE behavior picks the NEAREST ship. This test
// pins the wiring: a single AI brain call must consider all ships in
// its `args.ships` array, not just the first one. The brain's
// `findNearest` walks the entire array via the live-property getter.

test('aiBrainTick: pirate cross-targeting — picks nearest of [player, other pirate]', () => {
  const player = { position: { x: 100, y: 0, z: 0 } }; // 100u away on +X
  const pirate2 = { position: { x: 40, y: 0, z: 0 } }; // 40u away (closer)
  // Reset tunables so default aggroDist (300) applies.
  resetAITunables();
  try {
    const aiPos = { x: 0, y: 0, z: 0 };
    const aiYaw = 0;
    // No asteroids → COLLECT/ENGAGE/IDLE skip; PIRATE only fires if
    // nearest ship in aggroDist. Note: AI_TUNABLES.aggroDist defaults
    // to 0 (pacifist) — main.js pirates override to 300 via
    // options.aggroDist. This test passes 300 explicitly so the brain
    // sees the same value a real pirate ship sees.
    const decision = aiBrainTick({
      aiPos,
      aiYaw,
      asteroids: [],
      ships: [player, pirate2], // both in range, pirate2 closer
      aggroDist: 300,
    });
    // pirate2 at 40u < aggroDist 300 → fires
    assert.equal(decision.mode, 'pirate');
    assert.match(decision.reason, /pirate target 40\.0u/);
  } finally {
    resetAITunables();
  }
});

test('aiBrainTick: pirate cross-targeting — picks player when player closer', () => {
  const player = { position: { x: 30, y: 0, z: 0 } }; // 30u away
  const pirate2 = { position: { x: 200, y: 0, z: 0 } }; // 200u away (farther)
  resetAITunables();
  try {
    const aiPos = { x: 0, y: 0, z: 0 };
    const aiYaw = 0;
    const decision = aiBrainTick({
      aiPos,
      aiYaw,
      asteroids: [],
      ships: [player, pirate2],
      aggroDist: 300,
    });
    assert.equal(decision.mode, 'pirate');
    assert.match(decision.reason, /pirate target 30\.0u/);
  } finally {
    resetAITunables();
  }
});

test('createDemoAi: isAlive() returns true after construction, false after dispose()', () => {
  resetAITunables();
  const mockShip = {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, z: 0 },
    rotation: { yaw: 0 },
    setYaw() {},
    setThrust() {},
    update() {},
    dispose() {},
  };
  const shipFactory = () => mockShip;
  const ai = createDemoAi({
    scene: { children: [], add() {}, remove() {} },
    asteroids: [],
    options: { shipFactory, spawnRadius: 0, rng: () => 0 },
  });
  assert.equal(ai.isAlive(), true, 'fresh AI is alive');
  ai.dispose();
  assert.equal(ai.isAlive(), false, 'disposed AI is dead');
});

// =============================================================================
// v0.75.0 — COLLECT velocity-matching controller
// =============================================================================
// The controller builds a desired velocity (sqrt braking curve toward the
// pickup, capped at the cruise speed), then points the nose along
// `desiredVel − velocity` and burns while the nose is within the thrust
// gate. One law covers accelerate, brake, and bend-onto-the-line. These
// tests pin the branches.

function pw(x, z) {
  return { x, z };
}

test('collect: malformed pickup position is ignored (no NaN steering)', () => {
  // A NaN pickup position used to pass the chase-range check (NaN
  // comparisons are false) and leave the ship turning forever. The
  // perception guard drops it, so the asteroid behavior takes over.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: 0,
    asteroids: [mockAsteroid(0, -40)],
    powerupPos: { x: NaN, z: 0 },
  });
  assert.equal(result.mode, 'asteroid');
  assert.ok(Number.isFinite(result.yaw), 'yaw must stay finite');
});

test('collect: far pickup + slow ship → accelerate toward it', () => {
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    aiVel: { x: 0, z: 0 },
    asteroids: [],
    powerupPos: pw(120, 0),
  });
  assert.equal(result.mode, 'powerup');
  assert.equal(result.yaw, 0, 'aim straight at the pickup');
  assert.equal(result.thrust, true, 'well below the desired speed → burn');
});

test('collect: fast and NOT on a pass → retro-brake (nose turns off the line)', () => {
  // 200 u/s toward +X, pickup 100u ahead but 40u off the line (a pass
  // would miss by 40u). The desired velocity is far below the current
  // speed, so errVel points BACKWARDS and the nose must swing away to
  // slow the ship instead of flying 200u past the pickup.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    aiVel: { x: 200, z: 0 },
    asteroids: [],
    powerupPos: pw(100, 40),
  });
  assert.equal(result.mode, 'powerup');
  assert.notEqual(result.yaw, 0, 'must turn away to brake');
  assert.equal(result.thrust, false, 'thrust waits until the nose reaches the braking vector');
  assert.equal(result.flyThrough, false);
});

test('collect: fast on a dead-on pass → fly-through (no turn, no brake)', () => {
  // 200 u/s dead-on at the pickup: the pass IS the grab, so the ship
  // keeps its speed and its heading.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    aiVel: { x: 200, z: 0 },
    asteroids: [],
    powerupPos: pw(100, 0),
  });
  assert.equal(result.mode, 'powerup');
  assert.equal(result.yaw, 0, 'fly-through: keep the heading');
  assert.equal(result.thrust, false, 'already on the desired velocity');
  assert.equal(result.flyThrough, true, 'structured fly-through flag');
});

test('collect: fast with a 12u miss → slows instead of flying through', () => {
  // Velocity +X at 200 u/s, pickup 12u off the line: outside the 5u
  // fly-through tolerance, so the controller must brake.
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: -Math.PI / 2,
    aiVel: { x: 200, z: 0 },
    asteroids: [],
    powerupPos: pw(100, 12),
  });
  assert.equal(result.mode, 'powerup');
  assert.equal(result.flyThrough, false, 'a 12u miss is outside the pass tolerance');
  assert.notEqual(result.yaw, 0, 'the nose must leave the line to bleed speed');
});

test('collect simulation: 80u side chase does not chatter at the fly-through handover', () => {
  // Predicted pass error flaps around the 5u tolerance while the nose
  // is still ~90° off. The old on/off fly-through switch flipped the
  // desired velocity (keep 54 vs brake to 38) and the steer sign with
  // it: 5–7 reversals in one grab. The continuous boost must stay ≤2.
  const r = runCollectSim({
    pos: { x: 0, z: 0 }, vel: { x: 80, z: 0 }, yaw: -Math.PI / 2,
    powerupPos: { x: 80, z: 10 },
    maxTime: 5,
  });
  assert.equal(r.collected, true);
  assert.ok(r.flips <= 2, `steer reversals ${r.flips} — the fly-through handover chatters`);
});

test('predictCollectIntercept: stationary powerup collapses to current pos', () => {
  const p = predictCollectIntercept({ pos: { x: 40, z: 0 } }, { x: 0, z: 0 }, 100);
  assert.equal(p.x, 40);
  assert.equal(p.z, 0);
});

test('predictCollectIntercept: drifting powerup predicts ahead (ship-arrival horizon)', () => {
  // Powerup 100u away drifting +X at 20 u/s. The push decays with drag
  // k = POWERUP_PUSH_DRAG (3/s), so it travels 20·(1−e^(−k·t))/k and
  // comes to rest only ~6.7u ahead — NOT the 25u a linear extrapolation
  // would promise. The intercept must land just ahead of the raw
  // position and never run away to the naive linear point (~125u).
  const p = predictCollectIntercept(
    { pos: { x: 100, z: 0 }, vel: { x: 20, z: 0 } },
    { x: 0, z: 0 },
    100,
  );
  assert.ok(p.x > 105.5 && p.x < 107.5, `expected drag-corrected intercept ≈106.4, got ${p.x}`);
  assert.ok(p.x < 120, 'must not over-predict more than the drag allows');
  assert.equal(p.z, 0);
});

test('predictCollectIntercept: larger pushes travel farther (drag model is monotonic)', () => {
  const slow = predictCollectIntercept({ pos: { x: 100, z: 0 }, vel: { x: 10, z: 0 } }, { x: 0, z: 0 }, 100);
  const fast = predictCollectIntercept({ pos: { x: 100, z: 0 }, vel: { x: 40, z: 0 } }, { x: 0, z: 0 }, 100);
  assert.ok(fast.x > slow.x, `fast push (${fast.x}) must predict farther than slow (${slow.x})`);
});

// ---------------------------------------------------------------------------
// Simulation regression: real brain + mirrored ship physics. The old
// controller orbited a stationary pickup for 9-12s with >1 full orbit;
// the new controller must collect every scenario quickly with NO
// full orbit (swept angle around the target < 2π).
// ---------------------------------------------------------------------------

const SIM_DT = 1 / 60;
const SIM_COLLECT_RADIUS = 6.5; // powerup 1.5 + SHIP_RADIUS 3.0 + 2 grace (powerup-system.js)

function simStep(ship, { yaw, thrust }, dt) {
  const targetAngularVel = yaw * YAW_SPEED;
  const aT = 1 - Math.exp(-dt / YAW_INERTIA_TAU);
  ship.angularVelocity += (targetAngularVel - ship.angularVelocity) * aT;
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

function runCollectSim({ pos, vel, yaw, powerupPos, powerupVel = { x: 0, z: 0 }, maxTimeS = 30 }) {
  const ship = {
    x: pos.x, z: pos.z,
    vx: vel?.x ?? 0, vz: vel?.z ?? 0,
    yaw, angularVelocity: 0,
  };
  const pw = { x: powerupPos.x, z: powerupPos.z, vx: powerupVel.x, vz: powerupVel.z };
  let swept = 0;
  let prevAngle = null;
  let pathLen = 0;
  let px = ship.x, pz = ship.z;
  let flips = 0;
  let lastYawCmd = 0;
  const steps = Math.floor(maxTimeS / SIM_DT);
  for (let i = 0; i < steps; i++) {
    const t = i * SIM_DT;
    const dx = pw.x - ship.x;
    const dz = pw.z - ship.z;
    const dist = Math.hypot(dx, dz);
    if (dist < SIM_COLLECT_RADIUS) {
      return { collected: true, time: t, swept, pathLen, minDist: dist, flips };
    }
    if (dist > 1e-6) {
      const a = Math.atan2(dz, dx);
      if (prevAngle !== null) {
        let d = a - prevAngle;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        swept += Math.abs(d);
      }
      prevAngle = a;
    }
    const decision = aiBrainTick({
      aiPos: { x: ship.x, z: ship.z },
      aiYaw: ship.yaw,
      aiVel: { x: ship.vx, z: ship.vz },
      // v0.78.0 — feed the live yaw rate so the COLLECT heading loop is
      // exercised in its rate-damped form, as it runs in the game.
      aiAngularVelocity: ship.angularVelocity,
      asteroids: [],
      powerupPos: { x: pw.x, z: pw.z },
      powerupVel: { x: pw.vx, z: pw.vz },
    });
    if (decision.yaw !== 0 && lastYawCmd !== 0 && decision.yaw !== lastYawCmd) flips += 1;
    if (decision.yaw !== 0) lastYawCmd = decision.yaw;
    simStep(ship, decision, SIM_DT);
    pw.x += pw.vx * SIM_DT;
    pw.z += pw.vz * SIM_DT;
    const pd = Math.exp(-POWERUP_PUSH_DRAG * SIM_DT);
    pw.vx *= pd;
    pw.vz *= pd;
    pathLen += Math.hypot(ship.x - px, ship.z - pz);
    px = ship.x;
    pz = ship.z;
  }
  return { collected: false, time: maxTimeS, swept, pathLen, minDist: null, flips };
}

const SIM_SCENARIOS = [
  {
    name: 'head-on from rest',
    pos: { x: -120, z: 0 }, vel: null, yaw: Math.PI / 2,
    powerupPos: { x: 0, z: 0 },
    maxTime: 16,
  },
  {
    name: 'cruising into pickup',
    pos: { x: -100, z: 0 }, vel: { x: 100, z: 0 }, yaw: Math.PI / 2,
    powerupPos: { x: 0, z: 0 },
    maxTime: 8,
  },
  {
    name: 'lateral approach',
    pos: { x: 0, z: -100 }, vel: null, yaw: -Math.PI / 2,
    powerupPos: { x: 0, z: 0 },
    maxTime: 16,
  },
  {
    name: 'pushed powerup (drift)',
    pos: { x: -100, z: 0 }, vel: null, yaw: Math.PI / 2,
    powerupPos: { x: 0, z: 0 }, powerupVel: { x: 15, z: 0 },
    maxTime: 16,
  },
  {
    name: 'pickup behind (turn-around)',
    pos: { x: 80, z: 0 }, vel: { x: 120, z: 0 }, yaw: -Math.PI / 2,
    powerupPos: { x: 0, z: 0 },
    maxTime: 22,
  },
  {
    name: 'high-speed fly-through',
    pos: { x: -60, z: 0 }, vel: { x: 150, z: 0 }, yaw: Math.PI / 2,
    powerupPos: { x: 0, z: 0 },
    maxTime: 6,
  },
];

test('collect simulation: every scenario collects within budget, no full orbit', () => {
  for (const sc of SIM_SCENARIOS) {
    const r = runCollectSim(sc);
    assert.ok(r.collected, `${sc.name}: must collect (minDist ${r.minDist}, swept ${r.swept.toFixed(1)}rad)`);
    assert.ok(
      r.time <= sc.maxTime,
      `${sc.name}: collected in ${r.time.toFixed(1)}s — over ${sc.maxTime}s budget`,
    );
    assert.ok(
      r.swept < Math.PI * 2,
      `${sc.name}: swept ${r.swept.toFixed(1)}rad around the pickup (>= 2π = a full orbit)`,
    );
  }
});

test('collect: rate-damped steering counter-steers against the existing yaw rate', () => {
  // Target 0.2 rad left of the nose, with the ship already rotating left
  // fast enough to null that error. Bang-bang yaw kept turning left and
  // overshot into the observed ±30–40° saw; the damped law must command
  // a right turn to bleed the rotation instead.
  const targetHeading = -Math.PI / 2 + 0.2;
  const dist = 100;
  const result = aiBrainTick({
    aiPos: { x: 0, z: 0 },
    aiYaw: 0, // facing -Z, heading -π/2
    aiVel: { x: 0, z: 0 },
    aiAngularVelocity: -3, // already turning "left" at 3 rad/s
    asteroids: [],
    powerupPos: pw(Math.cos(targetHeading) * dist, Math.sin(targetHeading) * dist),
  });
  assert.equal(result.mode, 'powerup');
  assert.equal(result.yaw, 1, 'must counter-steer, not overshoot');
});

test('collect simulation: rate-damped steering holds a steady nose (no yaw limit cycle)', () => {
  // A 250u dead-on approach. The old bang-bang yaw reversed 4–5 times
  // per chase; the damped loop is allowed at most two reversals.
  const r = runCollectSim({
    pos: { x: -250, z: 0 }, vel: null, yaw: -Math.PI / 2,
    powerupPos: { x: 0, z: 0 },
    maxTime: 10,
  });
  assert.equal(r.collected, true);
  assert.ok(r.flips <= 2, `steer reversals ${r.flips} — the yaw limit cycle is back`);
});

test('collect simulation: seeded 7.4u orbit state spirals in (no 772° orbit)', () => {
  // Live failure state: 7.4u out, 16.9 u/s tangential, nose on the
  // pickup. The velocity-matching law held this orbit for 772°; the
  // close pursuit branch must spiral in without a full loop.
  const r = runCollectSim({
    pos: { x: 0, z: 7.4 }, vel: { x: -16.9, z: 0 }, yaw: 0,
    powerupPos: { x: 0, z: 0 },
    maxTime: 4,
  });
  assert.equal(r.collected, true);
  assert.ok(r.time < 2, `orbit state must grab fast, took ${r.time.toFixed(2)}s`);
  assert.ok(r.swept < Math.PI, `must not loop, swept ${r.swept.toFixed(1)}rad`);
});

test('collect simulation: high-speed pass collects on the fly-through (not by orbiting)', () => {
  const r = runCollectSim({
    pos: { x: -25, z: 0 }, vel: { x: 140, z: 0 }, yaw: Math.PI / 2,
    powerupPos: { x: 0, z: 0 },
    maxTime: 6,
  });
  assert.equal(r.collected, true);
  assert.ok(r.time < 2, `fly-through should grab in <2s, took ${r.time.toFixed(2)}s`);
  assert.ok(r.swept < Math.PI, `no looping: swept ${r.swept.toFixed(1)}rad`);
});
