import test from 'node:test';
import assert from 'node:assert/strict';
import {
   explosionProfile,
   MIN_EXPLOSION_RADIUS,
   MAX_EXPLOSION_RADIUS,
} from '../src/systems/particles.js';

// ---------------------------------------------------------------------------
// v0.91.0 — explosion VFX profile
// Pure scaling rules for the layered explosion. No DOM/WebGL needed.
// ---------------------------------------------------------------------------

test('explosionProfile clamps small and huge radii to the supported range', () => {
   assert.equal(explosionProfile(0.1).radius, MIN_EXPLOSION_RADIUS);
   assert.equal(explosionProfile(-50).radius, MIN_EXPLOSION_RADIUS);
   assert.equal(explosionProfile(99999).radius, MAX_EXPLOSION_RADIUS);
   // non-finite input falls back to a sane small explosion
   assert.equal(explosionProfile(NaN).radius, 2);
   assert.equal(explosionProfile(undefined).radius, 2);
});

test('explosionProfile layers are ordered like a film practical', () => {
   const p = explosionProfile(6);
   assert.ok(p.flashLife < p.fireLife, 'flash goes out before the fireball');
   assert.ok(p.fireLife < p.sparkLife, 'fireball burns out before most sparks');
   assert.ok(p.sparkLife < p.smokeLife, 'sparks die before the smoke clears');
   assert.ok(p.debrisLife > p.flashLife, 'debris outlives the flash');
});

test('explosionProfile grows monotonically from a chip to a titan', () => {
   const small = explosionProfile(6);
   const mid = explosionProfile(30);
   const titan = explosionProfile(300);
   for (const key of [
      'flashLife', 'flashEnd', 'ringLife', 'ringEnd', 'fireLife', 'fireCount',
      'sparkLife', 'sparkCount', 'smokeLife', 'smokeCount', 'debrisLife',
      'debrisCount', 'flashIntensity',
   ]) {
      assert.ok(small[key] <= mid[key], `${key}: 6u <= 30u`);
      assert.ok(mid[key] <= titan[key], `${key}: 30u <= 300u`);
   }
   assert.ok(titan.ringEnd > small.ringEnd * 10, 'titan shockwave dwarfs a 6u ring');
   assert.ok(titan.smokeLife <= 4, 'a titan fireball still clears within seconds');
});

test('explosionProfile counts are bounded integers', () => {
   const limits = {
      fireCount: [3, 12],
      sparkCount: [28, 240],
      smokeCount: [6, 22],
      debrisCount: [10, 52],
   };
   for (const r of [0.5, 1.4, 2.4, 6, 9, 30, 140, 300]) {
      const p = explosionProfile(r);
      for (const [key, [lo, hi]] of Object.entries(limits)) {
         assert.ok(Number.isInteger(p[key]), `${key} is an integer at r=${r}`);
         assert.ok(p[key] >= lo && p[key] <= hi, `${key}=${p[key]} inside [${lo}, ${hi}] at r=${r}`);
      }
   }
});

test('explosionProfile speeds are hard-capped so debris stays inside the bubble', () => {
   const titan = explosionProfile(300);
   assert.equal(titan.sparkSpeed, 1500);
   assert.equal(titan.debrisSpeed, 800);
   assert.ok(Number.isFinite(titan.flashIntensity) && titan.flashIntensity <= 1_500_000);
   assert.ok(explosionProfile(6).sparkSpeed > 0);
   assert.ok(explosionProfile(6).debrisSpeed > 0);
});

test('explosionProfile never returns NaN for any finite radius', () => {
   for (const r of [-1, 0, 0.001, 1, 1.2, 3, 6, 12, 60, 300, 1e6]) {
      const p = explosionProfile(r);
      for (const [key, value] of Object.entries(p)) {
         assert.ok(Number.isFinite(value), `${key} finite at r=${r}`);
      }
   }
});
