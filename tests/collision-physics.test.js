/**
 * Unit tests for the v0.80.0 physical-response layer in
 * src/systems/collision.js: ship↔ship, ship↔asteroid and laser↔ship.
 *
 * Pure logic only — no Three.js, no DOM. Ships are plain objects with a
 * live `position` + `velocity`; asteroids use the duck-typed
 * getPosition/getRadius/getVelocity/setVelocity API.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  findShipPairs,
  resolveShipCollision,
  findShipAsteroidHits,
  resolveShipAsteroidImpact,
  impactDamage,
  findLaserShipHits,
  beamHitsSphere,
  SHIP_SHIP_RESTITUTION,
  IMPACT_DAMAGE_MIN,
  IMPACT_DAMAGE_MAX,
} from '../src/systems/collision.js';
import { createSpatialHash } from '../src/systems/spatial-hash.js';

// ---- Helpers ------------------------------------------------------------

function fakeShip(x, z, radius = 3) {
  return {
    position: { x, y: 0, z },
    velocity: { x: 0, y: 0, z: 0 },
    collisionRadius: radius,
  };
}

function fakeRock(x, z, radius, vel = { x: 0, z: 0 }) {
  // Live position object, like the real asteroid (its getPosition() is the
  // mesh position the collision response may push).
  const pos = { x, y: 0, z };
  const state = { x: vel.x, z: vel.z };
  return {
    getPosition: () => pos,
    getRadius: () => radius,
    getVelocity: () => ({ x: state.x, z: state.z }),
    setVelocity: (vx, vz) => {
      state.x = vx;
      state.z = vz;
    },
  };
}

function speed(ship) {
  return Math.hypot(ship.velocity.x, ship.velocity.z);
}

// ---- findShipPairs ------------------------------------------------------

test('findShipPairs: overlapping hulls produce one pair', () => {
  const ships = [fakeShip(0, 0), fakeShip(2, 0)];
  assert.deepEqual(findShipPairs(ships), [{ i: 0, j: 1 }]);
});

test('findShipPairs: separated hulls produce no pair', () => {
  const ships = [fakeShip(0, 0), fakeShip(20, 0)];
  assert.deepEqual(findShipPairs(ships), []);
});

test('findShipPairs: three touching hulls produce three pairs, never a duplicate', () => {
  const ships = [fakeShip(0, 0), fakeShip(2, 0), fakeShip(-2, 0)];
  const pairs = findShipPairs(ships);
  assert.equal(pairs.length, 3);
  const keys = pairs.map((p) => `${p.i}-${p.j}`);
  assert.equal(new Set(keys).size, keys.length);
  for (const p of pairs) assert.ok(p.i < p.j);
});

test('spatial hash: indexes entities that only expose getPosition()', () => {
  const hash = createSpatialHash({ cellSize: 16 });
  hash.rebuild([fakeRock(10, 10, 2), fakeRock(200, 200, 2)]);
  assert.equal(hash.getStats().entities, 2, 'getPosition-only entities must be indexed');
  assert.equal(hash.queryCandidates(10, 10).length, 1);
});

test('findShipPairs: spatial-hash path matches the O(n²) path', () => {
  const ships = [fakeShip(0, 0), fakeShip(2, 0), fakeShip(60, 60), fakeShip(-100, -100)];
  const hash = createSpatialHash({ cellSize: 8 });
  hash.rebuild(ships);
  assert.deepEqual(findShipPairs(ships, { spatialHash: hash }), findShipPairs(ships));
});

// ---- resolveShipCollision ----------------------------------------------

test('resolveShipCollision: no contact returns null', () => {
  assert.equal(resolveShipCollision(fakeShip(0, 0), fakeShip(50, 0)), null);
});

test('resolveShipCollision: overlapping hulls end up exactly touching', () => {
  const a = fakeShip(0, 0);
  const b = fakeShip(2, 0);
  const contact = resolveShipCollision(a, b);
  assert.ok(contact);
  const dist = Math.hypot(b.position.x - a.position.x, b.position.z - a.position.z);
  assert.ok(Math.abs(dist - 6) < 1e-6, `expected distance 6, got ${dist}`);
});

test('resolveShipCollision: closing hulls exchange momentum (sum preserved)', () => {
  const a = fakeShip(-2, 0, 3);
  const b = fakeShip(2, 0, 3);
  a.velocity.x = 10;
  b.velocity.x = -10;
  const mass = 3 * 3 * 3;
  const before = mass * a.velocity.x + mass * b.velocity.x;
  const contact = resolveShipCollision(a, b);
  assert.ok(contact);
  assert.ok(Math.abs(contact.closingSpeed - 20) < 1e-6);
  const after = mass * a.velocity.x + mass * b.velocity.x;
  assert.ok(Math.abs(after - before) < 1e-6, `momentum ${before} → ${after}`);
  // Restitution 0.6 → the pair separates after the impact.
  assert.ok(a.velocity.x < b.velocity.x);
  const rel = b.velocity.x - a.velocity.x;
  assert.ok(Math.abs(rel - SHIP_SHIP_RESTITUTION * 20) < 1e-6);
});

test('resolveShipCollision: the heavier hull moves less', () => {
  const heavy = fakeShip(0, 0, 6);
  const light = fakeShip(8, 0, 3);
  light.velocity.x = -30;
  resolveShipCollision(heavy, light);
  assert.ok(Math.abs(heavy.velocity.x) < Math.abs(light.velocity.x));
  assert.ok(heavy.velocity.x < 0, 'heavy hull is nudged along -x, away from the ram');
});

test('resolveShipCollision: already-separating hulls still separate, no boost', () => {
  const a = fakeShip(0, 0);
  const b = fakeShip(2, 0);
  a.velocity.x = -10;
  b.velocity.x = 10;
  const contact = resolveShipCollision(a, b);
  assert.ok(contact);
  assert.equal(contact.closingSpeed, 0);
  assert.equal(a.velocity.x, -10);
  assert.equal(b.velocity.x, 10);
});

// ---- findShipAsteroidHits ----------------------------------------------

test('findShipAsteroidHits: reports the ship index and the rock index', () => {
  const ships = [fakeShip(0, 0), fakeShip(100, 100)];
  const rocks = [fakeRock(50, 50, 3), fakeRock(3, 0, 2)];
  const hits = findShipAsteroidHits({ ships, asteroids: rocks });
  assert.deepEqual(hits, [{ shipIndex: 0, asteroidIndex: 1 }]);
});

test('findShipAsteroidHits: one rock per ship by default, more when asked', () => {
  const ships = [fakeShip(0, 0)];
  const rocks = [fakeRock(2, 0, 3), fakeRock(-2, 0, 3)];
  assert.equal(findShipAsteroidHits({ ships, asteroids: rocks }).length, 1);
  assert.equal(
    findShipAsteroidHits({ ships, asteroids: rocks, maxPerShip: 2 }).length,
    2,
  );
});

test('findShipAsteroidHits: spatial-hash path matches the O(n²) path', () => {
  const ships = [fakeShip(0, 0), fakeShip(80, -40)];
  const rocks = [fakeRock(3, 0, 2), fakeRock(80, -40, 2), fakeRock(300, 300, 2)];
  const hash = createSpatialHash({ cellSize: 16 });
  hash.rebuild(rocks);
  assert.deepEqual(
    findShipAsteroidHits({ ships, asteroids: rocks, spatialHash: hash }),
    findShipAsteroidHits({ ships, asteroids: rocks }),
  );
});

// ---- resolveShipAsteroidImpact -----------------------------------------

test('resolveShipAsteroidImpact: no contact returns null', () => {
  assert.equal(resolveShipAsteroidImpact(fakeShip(0, 0), fakeRock(80, 0, 2)), null);
});

test('resolveShipAsteroidImpact: mass-weighted separation — both bodies move, the light hull almost all of it', () => {
  const ship = fakeShip(4, 0, 3);
  const rock = fakeRock(0, 0, 5);
  const impact = resolveShipAsteroidImpact(ship, rock);
  assert.ok(impact);
  const dist = Math.hypot(
    ship.position.x - rock.getPosition().x,
    ship.position.z - rock.getPosition().z,
  );
  assert.ok(Math.abs(dist - 8) < 1e-6, `expected distance 8, got ${dist}`);
  // Mass = r³: ship 27, rock 125. Overlap 4 → ship moves 4×125/152, rock 4×27/152.
  assert.ok(Math.abs(ship.position.x - (4 + 4 * 125 / 152)) < 1e-6);
  assert.ok(Math.abs(rock.getPosition().x - (-4 * 27 / 152)) < 1e-6);
});

test('resolveShipAsteroidImpact: two-body momentum is conserved along the normal', () => {
  const ship = fakeShip(0, 0, 3);
  ship.velocity.x = 40;
  const rock = fakeRock(6.5, 0, 5);
  const massShip = 27;
  const massRock = 125;
  const before = massShip * ship.velocity.x;
  resolveShipAsteroidImpact(ship, rock);
  const after = massShip * ship.velocity.x + massRock * rock.getVelocity().x;
  assert.ok(Math.abs(after - before) < 1e-6, `momentum ${before} → ${after}`);
});

test('resolveShipAsteroidImpact: a heavy rock bounces the hull back', () => {
  const ship = fakeShip(0, 0, 3);
  ship.velocity.x = 40; // flying toward the rock at +x
  const rock = fakeRock(6.5, 0, 5);
  const impact = resolveShipAsteroidImpact(ship, rock);
  assert.ok(impact);
  assert.ok(impact.closingSpeed > 39, `closingSpeed ${impact.closingSpeed}`);
  assert.ok(ship.velocity.x < 0, `hull should rebound, vx=${ship.velocity.x}`);
  // The rock picks up velocity away from the ship (+x) and the hull does
  // not lose the momentum silently.
  assert.ok(rock.getVelocity().x > 0, `rock vx=${rock.getVelocity().x}`);
});

test('resolveShipAsteroidImpact: a light rock is knocked away hard', () => {
  const ship = fakeShip(0, 0, 3);
  ship.velocity.x = 60;
  const light = fakeRock(3.5, 0, 1);
  resolveShipAsteroidImpact(ship, light);
  const heavy = fakeRock(5, 0, 5);
  const heavyShip = fakeShip(0, 0, 3);
  heavyShip.velocity.x = 60;
  resolveShipAsteroidImpact(heavyShip, heavy);
  assert.ok(
    light.getVelocity().x > heavy.getVelocity().x,
    'small rock must take more speed than a big one',
  );
});

test('resolveShipAsteroidImpact: a separating hull gets no speed boost', () => {
  const ship = fakeShip(0, 0, 3);
  ship.velocity.x = -25; // already flying away from the rock at +x
  const rock = fakeRock(7, 0, 5);
  const impact = resolveShipAsteroidImpact(ship, rock);
  assert.ok(impact);
  assert.equal(impact.closingSpeed, 0);
  assert.equal(ship.velocity.x, -25);
});

// ---- impactDamage -------------------------------------------------------

test('impactDamage: zero for no approach, clamped at both ends', () => {
  assert.equal(impactDamage(0), 0);
  assert.equal(impactDamage(-10), 0);
  assert.equal(impactDamage(1), IMPACT_DAMAGE_MIN);
  assert.equal(impactDamage(1000), IMPACT_DAMAGE_MAX);
  assert.ok(impactDamage(40) > IMPACT_DAMAGE_MIN && impactDamage(40) < IMPACT_DAMAGE_MAX);
});

// ---- Laser ↔ ship ------------------------------------------------------

test('beamHitsSphere: sphere on the beam axis is hit', () => {
  assert.equal(beamHitsSphere(0, 0, -50, 3, 0, 0, 0, 0, 0, -1, 500, 0.18), true);
});

test('beamHitsSphere: sphere beyond the reach is missed', () => {
  assert.equal(beamHitsSphere(0, 0, -900, 3, 0, 0, 0, 0, 0, -1, 500, 0.18), false);
});

test('findLaserShipHits: only the hulls in the beam are returned', () => {
  const onBeam = fakeShip(0, -60);
  const offBeam = fakeShip(40, -60);
  const behind = fakeShip(0, 60);
  const hits = findLaserShipHits({
    origin: { x: 0, y: 0, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    length: 500,
    radius: 0.18,
    ships: [onBeam, offBeam, behind],
  });
  assert.deepEqual(hits, [0]);
});

test('findLaserShipHits: respects the hull radius (grazing hit)', () => {
  const graze = fakeShip(3.1, -60); // 3.1 from the axis, radius 3 + beam 0.18
  const clear = fakeShip(3.3, -60);
  const beam = {
    origin: { x: 0, y: 0, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    length: 500,
    radius: 0.18,
  };
  assert.deepEqual(findLaserShipHits({ ...beam, ships: [graze] }), [0]);
  assert.deepEqual(findLaserShipHits({ ...beam, ships: [clear] }), []);
});

test('findLaserShipHits: no ships or invalid args → empty list', () => {
  assert.deepEqual(findLaserShipHits(), []);
  assert.deepEqual(
    findLaserShipHits({
      origin: { x: 0, y: 0, z: 0 },
      direction: { x: 0, y: 0, z: -1 },
      length: 0,
      ships: [fakeShip(0, -10)],
    }),
    [],
  );
});

test('findLaserShipHits: hull speed does not matter, position does', () => {
  const moving = fakeShip(0, -30);
  moving.velocity.x = 200;
  const hits = findLaserShipHits({
    origin: { x: 0, y: 0, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    length: 500,
    ships: [moving],
  });
  assert.deepEqual(hits, [0]);
});
