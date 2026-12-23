/**
 * v0.96.0 — galaxy / star systems data layer + celestial body renderer.
 * Pure Node tests (no DOM): galaxy.js is pure, celestial-bodies.js runs with
 * a real THREE.Scene and falls back to flat colours without a canvas.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  HOME_SYSTEM,
  HOME_SYSTEM_NAME,
  HOME_SYSTEM_SEED,
  INITIAL_SYSTEM_SEED,
  HYPERJUMP_RANGE_SECTORS,
  SYSTEM_TYPES,
  SYSTEM_TYPE_ORDER,
  SYSTEM_TYPE_LABELS,
  getSystem,
  hashSystem,
  systemKey,
  getJumpTargets,
  minBodySurfaceDistance,
} from '../src/world/index.js';
import { BODY_MIN_SURFACE_DISTANCE } from '../src/world/galaxy.js';
import { createGalaxyNavigation } from '../src/systems/galaxy-navigation.js';
import { createCelestialBodies } from '../src/systems/celestial-bodies.js';

function findSystem(predicate) {
  for (let gz = -8; gz <= 8; gz++) {
    for (let gx = -8; gx <= 8; gx++) {
      const s = getSystem(gx, gz);
      if (predicate(s)) return s;
    }
  }
  return null;
}

test('v0.96.0 — home system (0,0): Kestrel, historical seed, station, three planets', () => {
  const home = getSystem(HOME_SYSTEM.gx, HOME_SYSTEM.gz);
  assert.equal(home.name, HOME_SYSTEM_NAME);
  assert.equal(home.id, '0,0');
  assert.equal(home.seed, HOME_SYSTEM_SEED);
  assert.equal(home.seed, INITIAL_SYSTEM_SEED, 'home field seed is unchanged from pre-galaxy builds');
  assert.equal(home.hasStation, true);
  assert.equal(home.isHome, true);
  assert.equal(home.type, SYSTEM_TYPES.PLANETARY);
  assert.equal(home.bodies.length, 3);
  for (const b of home.bodies) assert.equal(b.kind, 'planet');
  assert.ok(minBodySurfaceDistance(home) >= BODY_MIN_SURFACE_DISTANCE);
  assert.equal(getSystem(0, 0), home, 'home system is cached (stable identity)');
});

test('v0.96.0 — systems are deterministic per sector, distinct across sectors', () => {
  const a = getSystem(3, -4);
  const b = getSystem(3, -4);
  assert.equal(a, b);
  assert.equal(a.seed, hashSystem(3, -4));
  assert.equal(systemKey(3, -4), '3,-4');
  assert.equal(a.id, '3,-4');

  const seeds = new Set();
  for (let gz = -3; gz <= 3; gz++) {
    for (let gx = -3; gx <= 3; gx++) {
      const s = getSystem(gx, gz);
      assert.equal(seeds.has(s.seed), false, `seed collision at ${s.id}`);
      seeds.add(s.seed);
      if (!(gx === 0 && gz === 0)) {
        assert.equal(s.seed, hashSystem(gx, gz));
      }
    }
  }
  assert.equal(seeds.size, 49);
  assert.equal(getSystem(0, 1).seed === HOME_SYSTEM_SEED, false, 'no other system reuses the home seed');
  assert.throws(() => getSystem(1.5, 0), /integers/);
  assert.throws(() => hashSystem(0, 1.2), /integers/);
});

test('v0.96.0 — every sampled sector holds a valid system with far bodies', () => {
  const kinds = new Set();
  for (let gz = -6; gz <= 6; gz++) {
    for (let gx = -6; gx <= 6; gx++) {
      const s = getSystem(gx, gz);
      assert.ok(SYSTEM_TYPE_ORDER.includes(s.type), `bad type ${s.type} at ${s.id}`);
      assert.equal(s.typeLabel, SYSTEM_TYPE_LABELS[s.type]);
      assert.ok(typeof s.name === 'string' && s.name.length >= 3, `name at ${s.id}`);
      assert.ok(s.description.length > 5);
      assert.equal(typeof s.star.color, 'number');
      assert.equal(s.star.visible, s.type !== SYSTEM_TYPES.BLACK_HOLE);
      assert.ok(Array.isArray(s.bodies));
      assert.ok(s.bodies.length >= 1, `system ${s.id} has bodies`);
      assert.ok(minBodySurfaceDistance(s) >= BODY_MIN_SURFACE_DISTANCE,
        `bodies stay outside the play area in ${s.id}`);
      for (const body of s.bodies) {
        kinds.add(body.kind);
        assert.ok(Number.isFinite(body.position.x) && Number.isFinite(body.position.z));
        assert.equal(body.position.y, 0);
        assert.ok(body.radius > 0);
        assert.ok(Math.abs(Math.hypot(body.position.x, body.position.z) - body.distance) < 1e-6);
        assert.ok(body.distance - body.radius >= BODY_MIN_SURFACE_DISTANCE);
      }
      if (s.type === SYSTEM_TYPES.BLACK_HOLE) {
        assert.ok(s.bodies.some((b) => b.kind === 'black_hole'));
      }
      if (s.type === SYSTEM_TYPES.MAGNETAR) {
        assert.ok(s.bodies.some((b) => b.kind === 'magnetar'));
      }
      if (s.type === SYSTEM_TYPES.PLANETARY) {
        assert.ok(s.bodies.every((b) => b.kind === 'planet'));
        assert.ok(s.bodies.length >= 2);
      }
    }
  }
  assert.deepEqual([...kinds].sort(), ['black_hole', 'magnetar', 'planet']);
});

test('v0.96.0 — all four system archetypes occur across the galaxy, planetary is the most common', () => {
  const counts = {};
  for (const t of SYSTEM_TYPE_ORDER) counts[t] = 0;
  for (let gz = -10; gz <= 10; gz++) {
    for (let gx = -10; gx <= 10; gx++) counts[getSystem(gx, gz).type]++;
  }
  for (const t of SYSTEM_TYPE_ORDER) {
    assert.ok(counts[t] > 0, `type ${t} appears (${counts[t]})`);
  }
  for (const t of SYSTEM_TYPE_ORDER) {
    if (t !== SYSTEM_TYPES.PLANETARY) {
      assert.ok(counts[SYSTEM_TYPES.PLANETARY] > counts[t], `planetary is more common than ${t}`);
    }
  }
});

test('v0.96.0 — jump targets: the 8 neighbours, sorted, range 2 gives 24', () => {
  const targets = getJumpTargets(getSystem(0, 0));
  assert.equal(targets.length, 8);
  assert.equal(HYPERJUMP_RANGE_SECTORS, 1);
  const ids = new Set();
  for (const t of targets) {
    assert.equal(t.system.id === '0,0', false);
    assert.ok(Math.max(Math.abs(t.dx), Math.abs(t.dz)) === 1);
    assert.ok(t.distanceSectors >= 1 && t.distanceSectors <= Math.SQRT2 + 1e-9);
    assert.ok(t.distanceLy > 0);
    ids.add(t.system.id);
  }
  assert.equal(ids.size, 8);
  for (let i = 1; i < targets.length; i++) {
    assert.ok(targets[i - 1].distanceSectors <= targets[i].distanceSectors);
  }
  assert.equal(targets[0].distanceSectors, 1);
  assert.equal(targets[targets.length - 1].distanceSectors, Math.SQRT2);
  assert.equal(getJumpTargets(getSystem(-2, 5), 2).length, 24);
  assert.throws(() => getJumpTargets(getSystem(0, 0), 0), /positive integer/);
});

test('v0.96.0 — navigation: jump only to neighbours, reset is unconditional', () => {
  const events = [];
  const nav = createGalaxyNavigation({ onChange: (e) => events.push(e) });
  assert.equal(nav.getCurrent().name, HOME_SYSTEM_NAME);
  assert.equal(nav.getTargets().length, 8);
  assert.equal(nav.canJumpTo(0, 0), false);
  assert.equal(nav.canJumpTo(5, 5), false);
  assert.equal(nav.canJumpTo(1, 0), true);
  assert.throws(() => nav.jumpTo(5, 5), /outside hyperjump range/);
  assert.throws(() => nav.jumpTo(0.5, 0), /integers/);

  const res = nav.jumpTo(1, 0);
  assert.equal(res.from.id, '0,0');
  assert.equal(res.to.id, '1,0');
  assert.equal(nav.getCurrent().id, '1,0');
  assert.equal(events.length, 1);
  assert.equal(events[0].reason, 'hyperjump');
  assert.equal(events[0].from.id, '0,0');
  assert.equal(events[0].to.id, '1,0');
  assert.equal(nav.canJumpTo(0, 0), true, 'home is a neighbour of (1,0)');
  assert.equal(nav.canJumpTo(2, 0), true);

  const reset = nav.resetTo(HOME_SYSTEM.gx, HOME_SYSTEM.gz);
  assert.equal(reset.to.id, '0,0');
  assert.equal(events[events.length - 1].reason, 'reset');
});

test('v0.96.0 — celestial bodies renderer builds every body, recolours the star, disposes cleanly', () => {
  const scene = new THREE.Scene();
  const calls = [];
  const lighting = { setStarVisual: (o) => calls.push(o) };
  const bodies = createCelestialBodies({ scene });

  const planetary = getSystem(2, 1);
  bodies.setSystem(planetary, lighting);
  assert.equal(bodies.getGroup().parent, scene);
  assert.equal(bodies.getBodies().length, planetary.bodies.length);
  assert.equal(bodies.getGroup().children.length, planetary.bodies.length);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].color, planetary.star.color);
  assert.equal(calls[0].visible, true);

  bodies.update(0.1);
  bodies.update(0.1);

  // Switch to black hole + magnetar systems: star hidden for the black hole,
  // visible again for the magnetar; old meshes are removed.
  const bh = findSystem((s) => s.type === SYSTEM_TYPES.BLACK_HOLE);
  assert.ok(bh);
  bodies.setSystem(bh, lighting);
  assert.equal(calls[calls.length - 1].visible, false);
  assert.equal(bodies.getGroup().children.length, bh.bodies.length);

  const mag = findSystem((s) => s.type === SYSTEM_TYPES.MAGNETAR);
  assert.ok(mag);
  bodies.setSystem(mag, lighting);
  assert.equal(calls[calls.length - 1].visible, true);
  assert.equal(bodies.getGroup().children.length, mag.bodies.length);
  bodies.update(0.16);

  bodies.dispose();
  assert.equal(bodies.getGroup().parent, null);
  assert.equal(bodies.getGroup().children.length, 0);
});
