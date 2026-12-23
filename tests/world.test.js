/**
 * Unit tests for the chunked-world data model.
 * Run with: `node --test tests/`
 *
 * These tests verify the invariants promised in SPEC.md:
 *   - Determinism: same inputs always produce the same outputs.
 *   - Ranges: density ∈ [0, 1], RNG ∈ [0, 1), hash ∈ [0, 2^32).
 *   - Generation rules: density floor, asteroid count, chunk bounds.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CHUNK_SIZE,
  DENSITY_FLOOR,
  INITIAL_SYSTEM_SEED,
  mulberry32,
  makeSimplex2,
  hashChunk,
  densityAt,
  generateChunk,
  sizeForRadius,
  radiusInBand,
  MIN_ASTEROID_RADIUS,
  SPLIT_MIN_PARENT_RADIUS,
  SPLIT_CHILD_RADIUS_RATIO,
  // v0.85.0 — size bands + lattice spawner.
  ASTEROID_RADIUS_BY_SIZE,
  ASTEROID_MAX_RADIUS_BY_SIZE,
  ASTEROID_GAP,
  SPAWN_CLEAR_RADIUS,
  // v0.87.0 — the empty zone the player spawns in + the fade that
  // hides the streaming bubble edge.
  SPAWN_VOID_RADIUS,
  ASTEROID_FADE_START_DISTANCE,
  ASTEROID_FADE_END_DISTANCE,
  // v0.86.0 — cluster bands + big-rock ceiling.
  ASTEROID_SPAWN_CLASSES,
  MAX_ASTEROID_RADIUS,
  validateSpawnShares,
  // v0.92.0 — 12-band ladder up to 30 000u + giant streaming layer.
  ASTEROID_SPAWN_BANDS,
  ASTEROID_GIANT_CLASSES,
  ASTEROID_FIELD_MAX_RADIUS,
  collectGiantsNear,
  GIANT_STREAM_FACTOR,
} from '../src/world/index.js';

// ---------------------------------------------------------------------------
// mulberry32
// ---------------------------------------------------------------------------

test('mulberry32: same seed produces identical sequence', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  for (let i = 0; i < 1000; i++) {
    assert.equal(a(), b(), `mismatch at i=${i}`);
  }
});

test('mulberry32: different seeds produce different sequences', () => {
  const a = mulberry32(1);
  const b = mulberry32(2);
  let diffs = 0;
  for (let i = 0; i < 50; i++) if (a() !== b()) diffs++;
  assert.ok(diffs > 40, `expected sequences to diverge, got ${diffs}/50`);
});

test('mulberry32: output is in [0, 1)', () => {
  const rng = mulberry32(0xdeadbeef);
  for (let i = 0; i < 10_000; i++) {
    const v = rng();
    assert.ok(v >= 0 && v < 1, `out of range at i=${i}: ${v}`);
  }
});

// ---------------------------------------------------------------------------
// makeSimplex2
// ---------------------------------------------------------------------------

test('simplex2: same seed produces identical values', () => {
  const a = makeSimplex2(123);
  const b = makeSimplex2(123);
  for (let i = 0; i < 100; i++) {
    assert.equal(a(i * 0.13, i * 0.17), b(i * 0.13, i * 0.17));
  }
});

test('simplex2: output is bounded in approximately [-1, 1]', () => {
  const n = makeSimplex2(42);
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < 5000; i++) {
    const v = n(Math.sin(i) * 50, Math.cos(i) * 50);
    if (v < min) min = v;
    if (v > max) max = v;
  }
  assert.ok(min >= -1.1, `min out of range: ${min}`);
  assert.ok(max <= 1.1, `max out of range: ${max}`);
});

test('simplex2: different seeds produce different fields', () => {
  const a = makeSimplex2(1);
  const b = makeSimplex2(2);
  let diffs = 0;
  for (let i = 0; i < 50; i++) {
    if (a(i * 0.3, i * 0.2) !== b(i * 0.3, i * 0.2)) diffs++;
  }
  assert.ok(diffs > 40, `expected fields to differ, got ${diffs}/50`);
});

// ---------------------------------------------------------------------------
// hashChunk
// ---------------------------------------------------------------------------

test('hashChunk: same inputs produce identical output', () => {
  assert.equal(hashChunk(0, 0, INITIAL_SYSTEM_SEED), hashChunk(0, 0, INITIAL_SYSTEM_SEED));
  assert.equal(hashChunk(7, -3, 0xcafebabe), hashChunk(7, -3, 0xcafebabe));
});

test('hashChunk: output is a 32-bit unsigned int', () => {
  for (let cx = -5; cx <= 5; cx++) {
    for (let cz = -5; cz <= 5; cz++) {
      const h = hashChunk(cx, cz, INITIAL_SYSTEM_SEED);
      assert.ok(Number.isInteger(h), `not int: ${h}`);
      assert.ok(h >= 0 && h <= 0xffffffff, `out of u32: ${h}`);
    }
  }
});

test('hashChunk: changing any input changes the output', () => {
  const base = hashChunk(0, 0, INITIAL_SYSTEM_SEED);
  assert.notEqual(base, hashChunk(1, 0, INITIAL_SYSTEM_SEED));
  assert.notEqual(base, hashChunk(0, 1, INITIAL_SYSTEM_SEED));
  assert.notEqual(base, hashChunk(-1, 0, INITIAL_SYSTEM_SEED));
  assert.notEqual(base, hashChunk(0, -1, INITIAL_SYSTEM_SEED));
  assert.notEqual(base, hashChunk(0, 0, INITIAL_SYSTEM_SEED + 1));
});

// ---------------------------------------------------------------------------
// densityAt
// ---------------------------------------------------------------------------

test('densityAt: output is in [0, 1] across a grid', () => {
  for (let cx = -25; cx <= 25; cx++) {
    for (let cz = -25; cz <= 25; cz++) {
      const d = densityAt(cx, cz, INITIAL_SYSTEM_SEED);
      assert.ok(d >= 0 && d <= 1, `out of range at (${cx},${cz}): ${d}`);
    }
  }
});

test('densityAt: deterministic across calls', () => {
  for (let i = 0; i < 50; i++) {
    const cx = (i * 17) | 0;
    const cz = (i * 31) | 0;
    assert.equal(
      densityAt(cx, cz, INITIAL_SYSTEM_SEED),
      densityAt(cx, cz, INITIAL_SYSTEM_SEED),
    );
  }
});

test('densityAt: not constant (varies meaningfully across the field)', () => {
  const samples = [];
  for (let cx = -20; cx <= 20; cx += 5) {
    for (let cz = -20; cz <= 20; cz += 5) {
      samples.push(densityAt(cx, cz, INITIAL_SYSTEM_SEED));
    }
  }
  const min = Math.min(...samples);
  const max = Math.max(...samples);
  assert.ok(max - min > 0.3, `field too flat: min=${min}, max=${max}`);
});

// ---------------------------------------------------------------------------
// generateChunk
// ---------------------------------------------------------------------------

test('generateChunk: deterministic — same id → identical chunk', () => {
  const id = { cx: 5, cz: -3, systemSeed: INITIAL_SYSTEM_SEED };
  const a = generateChunk(id);
  const b = generateChunk(id);
  assert.deepEqual(a, b);
});

test('generateChunk: density matches densityAt for the same coord', () => {
  for (let i = 0; i < 20; i++) {
    const cx = i * 3;
    const cz = -i * 2;
    const chunk = generateChunk({ cx, cz, systemSeed: INITIAL_SYSTEM_SEED });
    const expected = densityAt(cx, cz, INITIAL_SYSTEM_SEED);
    assert.equal(chunk.densityNoise, expected);
  }
});

test('generateChunk: respects DENSITY_FLOOR (low-density chunks have 0 asteroids)', () => {
  // Find a chunk with density < DENSITY_FLOOR
  let found = null;
  for (let cx = -50; cx <= 50 && !found; cx++) {
    for (let cz = -50; cz <= 50 && !found; cz++) {
      const d = densityAt(cx, cz, INITIAL_SYSTEM_SEED);
      if (d < DENSITY_FLOOR) found = { cx, cz, d };
    }
  }
  assert.ok(found, 'expected to find at least one low-density chunk in the search range');
  const chunk = generateChunk({ cx: found.cx, cz: found.cz, systemSeed: INITIAL_SYSTEM_SEED });
  assert.equal(chunk.asteroids.length, 0);
  assert.ok(chunk.densityNoise < DENSITY_FLOOR);
});

test('generateChunk: the count follows the field, not a fixed per-chunk number', () => {
  // v0.85.0 — the count is no longer lerp(MIN, MAX, density). It falls out
  // of the lattice acceptance rate and the density gate. What must hold:
  // no chunk explodes, the counts differ between chunks, and dense pockets
  // hold more bodies than thin ones.
  const counts = [];
  for (let i = 0; i < 30; i++) {
    const cx = (i * 11) | 0;
    const cz = (i * 7) | 0;
    const chunk = generateChunk({ cx, cz, systemSeed: INITIAL_SYSTEM_SEED });
    assert.ok(
      chunk.asteroids.length <= 24,
      `chunk (${cx},${cz}) holds ${chunk.asteroids.length} bodies`,
    );
    counts.push({ d: chunk.densityNoise, n: chunk.asteroids.length });
  }
  assert.ok(
    new Set(counts.map((c) => c.n)).size >= 3,
    'every chunk holds the same count — no variation in the field',
  );
  const avg = (xs) => xs.reduce((s, c) => s + c.n, 0) / Math.max(1, xs.length);
  const dense = counts.filter((c) => c.d >= 0.5);
  const thin = counts.filter((c) => c.d < 0.35);
  assert.ok(dense.length > 0 && thin.length > 0, 'need both a dense and a thin chunk to compare');
  assert.ok(
    avg(dense) > avg(thin),
    `dense pockets hold ${avg(dense).toFixed(1)} bodies, thin ones ${avg(thin).toFixed(1)}`,
  );
});

test('v0.85.0 — no two asteroids overlap, also across chunk borders', () => {
  // The user: the rocks must not clump and must not stick inside each
  // other. Every pair in a 7x7 chunk block (24 chunk borders) is tested,
  // because that is where the old per-chunk placement broke down. The
  // block is 7x7 (not 5x5) because v0.87.0 keeps the spawn void empty in
  // the middle, and a 5x5 block around the origin holds too few bodies.
  const all = [];
  for (let cx = -3; cx <= 3; cx++) {
    for (let cz = -3; cz <= 3; cz++) {
      for (const a of generateChunk({ cx, cz, systemSeed: INITIAL_SYSTEM_SEED }).asteroids) {
        all.push(a);
      }
    }
  }
  assert.ok(all.length > 60, `expected a real field, got ${all.length} bodies`);
  let closest = Infinity;
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i];
      const b = all[j];
      const gap =
        Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z) -
        a.radius -
        b.radius;
      if (gap < closest) closest = gap;
      assert.ok(
        gap >= ASTEROID_GAP - 1e-9,
        `${a.id} (r=${a.radius.toFixed(1)}) and ${b.id} (r=${b.radius.toFixed(1)}) ` +
        `have only ${gap.toFixed(2)}u of free space between them`,
      );
    }
  }
  assert.ok(closest < 8, `the field is too loose: the closest pair keeps ${closest.toFixed(1)}u apart`);
});

test('v0.85.0 — the player spawn stays clear of asteroids', () => {
  // The ship starts at the origin; a 60u landmark rock must not sit there.
  for (const cx of [-1, 0]) {
    for (const cz of [-1, 0]) {
      for (const a of generateChunk({ cx, cz, systemSeed: INITIAL_SYSTEM_SEED }).asteroids) {
        const surface = Math.hypot(a.position.x, a.position.z) - a.radius;
        assert.ok(
          surface >= SPAWN_CLEAR_RADIUS - 1e-9,
          `${a.id} pokes ${surface.toFixed(1)}u into the spawn bubble`,
        );
      }
    }
  }
});

test('v0.87.0 — the player spawns inside an empty zone of the field', () => {
  // The user: the ship must start in a void, not 80u in front of the
  // nearest cluster. `spawnVoidFactor` zeroes the spawn gate inside
  // SPAWN_VOID_RADIUS (measured on the SURFACE), so no body may reach in,
  // however big it is. 5x5 chunks around the origin cover the radius.
  let inside = 0;
  let outside = 0;
  for (let cx = -2; cx <= 2; cx++) {
    for (let cz = -2; cz <= 2; cz++) {
      for (const a of generateChunk({ cx, cz, systemSeed: INITIAL_SYSTEM_SEED }).asteroids) {
        const surface = Math.hypot(a.position.x, a.position.z) - a.radius;
        assert.ok(
          surface >= SPAWN_VOID_RADIUS - 1e-9,
          `${a.id} (r=${a.radius.toFixed(1)}) reaches ${surface.toFixed(1)}u into the spawn void`,
        );
        if (surface < SPAWN_VOID_RADIUS + 200) inside++;
        else outside++;
      }
    }
  }
  // The void is a clearing, not a hole in an otherwise empty field.
  assert.ok(outside > 10, `the field must still exist outside the void, got ${outside}`);
});

test('v0.95.2 — the distance fade ends before a body can enter or leave the streaming bubble', () => {
  // A chunk column is added the instant the ship crosses a chunk border;
  // the closest that new column can ever be is BUBBLE_RADIUS_CHUNKS *
  // CHUNK_SIZE from the ship. A 300u body in it has its SURFACE that much
  // closer, so the fade (measured on surface distance) must be at zero by
  // `bubble edge - ASTEROID_FIELD_MAX_RADIUS`. Otherwise a body spawns
  // inside the fog-visible range and pops / grows in.
  assert.equal(
    ASTEROID_FADE_END_DISTANCE + ASTEROID_FIELD_MAX_RADIUS,
    BUBBLE_RADIUS_CHUNKS * CHUNK_SIZE,
  );
  assert.ok(ASTEROID_FADE_START_DISTANCE < ASTEROID_FADE_END_DISTANCE);
  assert.ok(
    ASTEROID_FADE_END_DISTANCE - ASTEROID_FADE_START_DISTANCE >= 100,
    'the fade band must be wide enough to stay smooth at MAX_SPEED (200u/s)',
  );
  // The band must sit where the FogExp2(0.0018) hides it: at most ~2 % of
  // the light may pass at the full-size edge, and the spawn edge (1600u)
  // must be effectively opaque.
  const transmittance = (d) => Math.exp(-((0.0018 * d) ** 2));
  assert.ok(transmittance(ASTEROID_FADE_END_DISTANCE) < 0.01, 'fade end is fog-obscured');
  assert.ok(transmittance(ASTEROID_FADE_START_DISTANCE) < 0.03, 'fade start is fog-obscured');
  assert.ok(transmittance(BUBBLE_RADIUS_CHUNKS * CHUNK_SIZE) < 0.001, 'spawn edge is fog-opaque');
});

test('generateChunk: asteroid positions are inside the chunk', () => {
  for (let i = 0; i < 10; i++) {
    const cx = i;
    const cz = -i;
    const chunk = generateChunk({ cx, cz, systemSeed: INITIAL_SYSTEM_SEED });
    for (const a of chunk.asteroids) {
      assert.ok(
        a.position.x >= cx * CHUNK_SIZE && a.position.x < (cx + 1) * CHUNK_SIZE,
        `x out of chunk: ${a.position.x} for chunk (${cx},${cz})`,
      );
      assert.ok(
        a.position.z >= cz * CHUNK_SIZE && a.position.z < (cz + 1) * CHUNK_SIZE,
        `z out of chunk: ${a.position.z} for chunk (${cx},${cz})`,
      );
      assert.equal(a.position.y, 0);
    }
  }
});

test('radiusInBand: monotonic, inside the band, biased toward the small end', () => {
  // v0.86.0 — the spawner bands, not the tiers, are what a radius comes
  // from. The draw is curved with u^1.7, so the small end of a band is
  // common and the big end is rare.
  for (const cls of ASTEROID_SPAWN_CLASSES) {
    const lo = cls.minRadius;
    const hi = cls.maxRadius;
    let prev = -Infinity;
    for (let k = 0; k <= 20; k++) {
      const r = radiusInBand(k / 20, lo, hi);
      assert.ok(r >= lo && r <= hi, `band ${lo}..${hi}: ${r}u outside`);
      assert.ok(r > prev, `band ${lo}..${hi}: radius not monotonic at u=${k / 20}`);
      prev = r;
    }
    assert.ok(
      radiusInBand(0.5, lo, hi) - lo < (hi - lo) * 0.35,
      `band ${lo}..${hi}: the median draw must sit in the small half of the band`,
    );
  }
  // Out-of-range and missing-band inputs stay sane instead of producing NaN.
  assert.equal(radiusInBand(-1, 6, 9), 6);
  assert.equal(radiusInBand(2, 6, 9), 9);
  assert.equal(radiusInBand(0.5, undefined, undefined), MIN_ASTEROID_RADIUS);
});

test('v0.92.0 — size ladder: 12 bands chain 6u..30 000u, top = 100x the old 300u ceiling', () => {
  assert.equal(validateSpawnShares(), true, 'band shares must total 100 %');
  assert.equal(validateSpawnShares([{ share: 60 }, { share: 39 }]), false);
  assert.equal(MAX_ASTEROID_RADIUS, 30000, 'the top giant is 100 x the old 300u ceiling (100 x 300 = 30 000)');
  assert.equal(ASTEROID_FIELD_MAX_RADIUS, 300, 'chunk-streamed field tops out at the old 300u ceiling');
  assert.equal(ASTEROID_SPAWN_BANDS.length, 12, '6 field + 6 giant bands');
  assert.equal(ASTEROID_SPAWN_CLASSES.length, 6);
  assert.equal(ASTEROID_GIANT_CLASSES.length, 6);
  assert.equal(ASTEROID_SPAWN_CLASSES[ASTEROID_SPAWN_CLASSES.length - 1].maxRadius, 300);
  assert.equal(ASTEROID_GIANT_CLASSES[ASTEROID_GIANT_CLASSES.length - 1].maxRadius, MAX_ASTEROID_RADIUS);
  for (const c of ASTEROID_SPAWN_CLASSES) assert.equal(c.giant, false);
  for (const c of ASTEROID_GIANT_CLASSES) assert.equal(c.giant, true);
  // Smallest band starts at the 2x-ship floor; all 12 bands chain without
  // gaps or overlaps all the way to 30 000u.
  const ladder = [...ASTEROID_SPAWN_BANDS];
  assert.equal(ladder[0].minRadius, MIN_ASTEROID_RADIUS);
  assert.equal(ladder[ladder.length - 1].maxRadius, MAX_ASTEROID_RADIUS);
  for (let i = 1; i < ladder.length; i++) {
    assert.ok(ladder[i].minRadius >= ladder[i - 1].maxRadius - 1e-9, 'bands must not overlap');
    assert.ok(ladder[i].minRadius <= ladder[i - 1].maxRadius + 1e-9, 'bands must chain without gaps');
  }
  // Small-heavy: field acceptance budgets and giant density shares both
  // fall with size.
  const fieldBands = ladder.filter((b) => !b.giant);
  const giantBands = ladder.filter((b) => b.giant);
  for (let i = 1; i < fieldBands.length; i++) {
    assert.ok(fieldBands[i].share < fieldBands[i - 1].share,
      `field band ${i} must be rarer than field band ${i - 1}`);
  }
  for (let i = 1; i < giantBands.length; i++) {
    assert.ok(giantBands[i].giantShare < giantBands[i - 1].giantShare,
      `giant band ${i} must be rarer than giant band ${i - 1}`);
  }
  const giantShareSum = giantBands.reduce((a, b) => a + b.giantShare, 0);
  assert.ok(Math.abs(giantShareSum - 100) < 1e-6, `giant density shares sum to ${giantShareSum}`);
  // The giantShare column is the REAL density split: fill / pitch^2.
  const dens = ASTEROID_GIANT_CLASSES.map((c) => c.fill / (c.pitch * c.pitch));
  const densSum = dens.reduce((a, b) => a + b, 0);
  ASTEROID_GIANT_CLASSES.forEach((c, i) => {
    assert.ok(Math.abs((dens[i] / densSum) * 100 - c.giantShare) < 0.01,
      `giant band ${i}: giantShare ${c.giantShare} does not match fill/pitch^2`);
  });
  // Gradations, not one jump: every band spans 1.4x..2.4x.
  for (const b of ladder) {
    const ratio = b.maxRadius / b.minRadius;
    assert.ok(ratio >= 1.4 && ratio <= 2.4, `band ${b.minRadius}..${b.maxRadius}: ratio ${ratio.toFixed(2)}`);
  }
});

test('v0.92.0 — every field radius sits in a field band and the field spans 6u..300u', () => {
  const all = [];
  for (let cx = -3; cx <= 3; cx++) {
    for (let cz = -3; cz <= 3; cz++) {
      for (const a of generateChunk({ cx, cz, systemSeed: INITIAL_SYSTEM_SEED }).asteroids) {
        all.push(a);
      }
    }
  }
  assert.ok(all.length > 80, `expected a real field, got ${all.length} bodies`);
  let min = Infinity;
  let max = 0;
  for (const a of all) {
    const band = ASTEROID_SPAWN_CLASSES.find(
      (c) => a.radius >= c.minRadius - 1e-9 && a.radius <= c.maxRadius + 1e-9,
    );
    assert.ok(band, `${a.id}: ${a.radius}u is outside every spawn band`);
    assert.equal(a.size, sizeForRadius(a.radius), `${a.id}: size does not match radius`);
    assert.ok(a.radius >= MIN_ASTEROID_RADIUS && a.radius <= ASTEROID_FIELD_MAX_RADIUS,
      `${a.id}: ${a.radius}u outside the field 6..300u range`);
    if (a.radius < min) min = a.radius;
    if (a.radius > max) max = a.radius;
  }
  assert.ok(min >= MIN_ASTEROID_RADIUS && min < 7, `the smallest rock is ${min.toFixed(2)}u, not the 2x-ship floor`);
  assert.ok(max / min >= 8, `the field only spans ${(max / min).toFixed(1)}x — the rocks look alike`);
  assert.ok(max >= 40, `the biggest rock is only ${max.toFixed(1)}u; the field needs landmarks`);
});

test('v0.84.0 — split ladder: halves stay >= 2x ship size, size tier follows the radius', () => {
  assert.equal(MIN_ASTEROID_RADIUS, 6, 'the floor is 2 x SHIP_RADIUS (3.0)');
  assert.equal(SPLIT_CHILD_RADIUS_RATIO, 0.5, 'a hit halves the radius');
  assert.equal(SPLIT_MIN_PARENT_RADIUS, 12, 'only bodies >= 12u can halve');
  // Every body the generator can produce is >= the floor, and every body
  // that is allowed to split produces halves that are still >= the floor.
  for (let i = 0; i < 8; i++) {
    const chunk = generateChunk({ cx: i, cz: -i, systemSeed: INITIAL_SYSTEM_SEED });
    for (const a of chunk.asteroids) {
      assert.ok(a.radius >= MIN_ASTEROID_RADIUS, `generated ${a.radius}u below the floor`);
      assert.equal(a.size, sizeForRadius(a.radius),
        `size ${a.size} does not match radius ${a.radius}`);
      if (a.radius >= SPLIT_MIN_PARENT_RADIUS) {
        assert.ok(a.radius * SPLIT_CHILD_RADIUS_RATIO >= MIN_ASTEROID_RADIUS);
      }
    }
  }
  // Tier lookup is monotonic from BIG to SMALL (v0.85.0 band edges).
  assert.equal(sizeForRadius(40), 3);
  assert.equal(sizeForRadius(24), 0);
  assert.equal(sizeForRadius(12), 1);
  assert.equal(sizeForRadius(6), 2);
  assert.equal(sizeForRadius(4.5), 2, 'below the floor still maps to SMALL, never undefined');
});

test('generateChunk: asteroid sizes are valid tiers (v0.71.0 — added HUGE tier 3)', () => {
  for (let i = 0; i < 5; i++) {
    const chunk = generateChunk({ cx: i, cz: i, systemSeed: INITIAL_SYSTEM_SEED });
    for (const a of chunk.asteroids) {
      assert.ok(a.size >= 0 && a.size <= 3, `bad size: ${a.size}`);
      const r = a.radius;
      // v0.85.0 — each tier is a radius BAND (6..9 / 9..20 / 20..36 /
      // 36..60), not a base radius with a jitter on top.
      const min = ASTEROID_RADIUS_BY_SIZE[a.size];
      const max = ASTEROID_MAX_RADIUS_BY_SIZE[a.size];
      assert.ok(r >= min && r < max,
        `radius ${r} outside tier ${a.size} band [${min}, ${max})`);
      assert.ok(r >= MIN_ASTEROID_RADIUS,
        `generated radius ${r} is below the 2x-ship floor`);
    }
  }
});

test('generateChunk: asteroid ids are unique within a chunk', () => {
  const chunk = generateChunk({ cx: 1, cz: 1, systemSeed: INITIAL_SYSTEM_SEED });
  const ids = new Set(chunk.asteroids.map((a) => a.id));
  assert.equal(ids.size, chunk.asteroids.length);
});

test('generateChunk: rotation axes are unit vectors (in floating point)', () => {
  const chunk = generateChunk({ cx: 2, cz: 2, systemSeed: INITIAL_SYSTEM_SEED });
  for (const a of chunk.asteroids) {
    const len = Math.hypot(a.axis.x, a.axis.y, a.axis.z);
    assert.ok(Math.abs(len - 1) < 1e-6, `axis not unit: ${len} for ${a.id}`);
  }
});

test('generateChunk: drift velocities are bounded by MAX_ASTEROID_DRIFT (component-wise cap; magnitude ≤ MAX × √2)', () => {
  // v0.69.6 — FIX. The v0.68.0–v0.69.5 version of this test asserted
  // `mag <= 0.5`, which `randomDriftVec3` does NOT enforce — the
  // magnitude's worst-case cap is actually `MAX × √2 ≈ 0.7071` (when
  // both x and z components are sampled at the same sign extreme).
  // The v0.69.5 test passed because the rng stream for asteroid
  // 0-0-1 happened to produce a small magnitude. The v0.69.6 shape-
  // distribution prepended `pickShapeType(rng)` to the generateChunk
  // loop (consuming 1 extra rng() per asteroid), shifting the stream
  // and exposing asteroid 0-0-1 with a magnitude of ~0.52 — legal
  // under the actual per-component contract but over the strict
  // 0.5 luck-bound the old test asserted.
  //
  // The honest contract: randomDriftVec3 samples each component
  // independently in [-MAX, +MAX], which mathematically bounds the
  // magnitude to MAX × √2. The test now asserts:
  //   1. per-component cap (the enforced contract),
  //   2. magnitude cap derived from the components (the math envelope).
  const chunk = generateChunk({ cx: 0, cz: 0, systemSeed: INITIAL_SYSTEM_SEED });
  const magCap = 0.5 * Math.sqrt(2);
  for (const a of chunk.asteroids) {
    // Per-component cap (the actual enforcement target).
    assert.ok(Math.abs(a.velocity.x) <= 0.5 + 1e-6, `vx too fast: ${a.velocity.x} for ${a.id}`);
    assert.equal(a.velocity.y, 0);
    assert.ok(Math.abs(a.velocity.z) <= 0.5 + 1e-6, `vz too fast: ${a.velocity.z} for ${a.id}`);
    // Derived magnitude cap (worst-case at both components at MAX).
    const mag = Math.hypot(a.velocity.x, a.velocity.z); // y=0
    assert.ok(mag <= magCap + 1e-6, `drift too fast: ${mag} > ${magCap} for ${a.id}`);
  }
});

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// World streaming layer (createWorld, worldToChunk, chunkKey,
// updateStreamingBubble, evictStaleChunks, getActiveChunks)
// ---------------------------------------------------------------------------

import {
  createWorld,
  worldToChunk,
  chunkKey,
  updateStreamingBubble,
  evictStaleChunks,
  getActiveChunks,
  BUBBLE_RADIUS_CHUNKS,
  RECENTLY_EVICTED_TTL_S,
  // v0.69.6 — shape-distribution SSOT.
  SHAPE_TYPES,
  SHAPE_WEIGHTS,
  validateShapeWeights,
  pickShapeType,
  shapeToIndex,
} from '../src/world/index.js';

test('createWorld: returns empty active + empty recentlyGone + systemSeed + bubbleRadius', () => {
  const w = createWorld({ systemSeed: 0xdeadbeef });
  assert.equal(w.systemSeed, 0xdeadbeef >>> 0);
  assert.equal(w.bubbleRadiusChunks, BUBBLE_RADIUS_CHUNKS);
  assert.equal(w.marginChunks, 1);
  assert.ok(w.active instanceof Map);
  assert.ok(w.recentlyGone instanceof Map);
  assert.equal(w.active.size, 0);
  assert.equal(w.recentlyGone.size, 0);
  assert.equal(w.lastUpdateS, null);
});

test('createWorld: respects bubbleRadiusChunks override', () => {
  const w = createWorld({ systemSeed: 0, bubbleRadiusChunks: 1 });
  assert.equal(w.bubbleRadiusChunks, 1);
});

test('createWorld: rejects negative or non-integer bubble radius', () => {
  assert.throws(() => createWorld({ systemSeed: 0, bubbleRadiusChunks: -1 }), /non-negative integer/);
  assert.throws(() => createWorld({ systemSeed: 0, bubbleRadiusChunks: 1.5 }), /non-negative integer/);
});

test('worldToChunk: positive coords + edge cases', () => {
  assert.deepEqual(worldToChunk({ x: 0, y: 0, z: 0 }), { cx: 0, cz: 0 });
  assert.deepEqual(worldToChunk({ x: 50, y: 0, z: 50 }), { cx: 0, cz: 0 });
  assert.deepEqual(worldToChunk({ x: 199.99, y: 0, z: 0 }), { cx: 0, cz: 0 });
  assert.deepEqual(worldToChunk({ x: 200, y: 0, z: 0 }), { cx: 1, cz: 0 });
  assert.deepEqual(worldToChunk({ x: 300, y: 0, z: 50 }), { cx: 1, cz: 0 });
});

test('worldToChunk: negative coords use Math.floor (not truncate toward 0)', () => {
  // This is the critical one: -0.1 must go to chunk -1, not chunk 0.
  // Otherwise the ship would teleport between two chunks at the origin.
  assert.deepEqual(worldToChunk({ x: -0.1, y: 0, z: 0 }), { cx: -1, cz: 0 });
  assert.deepEqual(worldToChunk({ x: -200, y: 0, z: -200 }), { cx: -1, cz: -1 });
  assert.deepEqual(worldToChunk({ x: -200.01, y: 0, z: 0 }), { cx: -2, cz: 0 });
});

test('worldToChunk: rejects missing or non-numeric x/z', () => {
  assert.throws(() => worldToChunk({ y: 0, z: 0 }), /numeric x and z/);
  assert.throws(() => worldToChunk({ x: 'a', y: 0, z: 0 }), /numeric x and z/);
  assert.throws(() => worldToChunk(null), /numeric x and z/);
});

test('chunkKey: format is "cx,cz" with no padding', () => {
  assert.equal(chunkKey(0, 0), '0,0');
  assert.equal(chunkKey(3, -2), '3,-2');
  assert.equal(chunkKey(-7, 11), '-7,11');
  assert.equal(chunkKey(3, -2), chunkKey(3, -2), 'stable across calls');
});

test('chunkKey: rejects non-integer coords', () => {
  assert.throws(() => chunkKey(1.5, 0), /must be integers/);
  assert.throws(() => chunkKey(0, -0.1), /must be integers/);
  assert.throws(() => chunkKey('x', 0), /must be integers/);
});

test('updateStreamingBubble: first call at origin populates (2R+1)² chunks', () => {
  const w = createWorld({ systemSeed: INITIAL_SYSTEM_SEED });
  const expected = (2 * BUBBLE_RADIUS_CHUNKS + 1) ** 2;
  const delta = updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0);
  assert.equal(delta.totalActive, expected, `expected ${expected} chunks, got ${delta.totalActive}`);
  assert.equal(delta.added.length, expected);
  assert.equal(delta.reactivated.length, 0);
  assert.equal(delta.evicted.length, 0);
  assert.equal(w.active.size, expected);
  assert.equal(w.recentlyGone.size, 0);
});

test('updateStreamingBubble: respects bubbleRadiusChunks override (R=1 → 9 chunks)', () => {
  const w = createWorld({ systemSeed: INITIAL_SYSTEM_SEED, bubbleRadiusChunks: 1 });
  const delta = updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0);
  assert.equal(delta.totalActive, 9);
  assert.equal(w.active.size, 9);
});

test('updateStreamingBubble: moving the ship evicts old chunks to recentlyGone', () => {
  const w = createWorld({ systemSeed: INITIAL_SYSTEM_SEED, bubbleRadiusChunks: 1 });
  updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0);
  assert.equal(w.active.size, 9);
  // Move one chunk away (+X). At MAX_SPEED 200 u/s, the 1-chunk move
  // is small enough to keep the bubble overlapping by 6 chunks.
  const delta = updateStreamingBubble(w, { x: CHUNK_SIZE, y: 0, z: 0 }, 0.1);
  // Ship moved from (0,0) to (1,0). Old bubble: (0,0)..(1,1) in cx
  // and (-1,0)..(0,1) in cz (R=1). New bubble: (1,0)..(2,1) × (-1,0)..(0,1).
  // Overlap: cz stays the same; cx stays the same in one column. So 6
  // chunks should remain active and 3 chunks should evict.
  assert.equal(delta.evicted.length, 3, `expected 3 evicted, got ${delta.evicted.length}`);
  assert.equal(delta.added.length, 3, `expected 3 added, got ${delta.added.length}`);
  assert.equal(w.active.size, 9);
  assert.equal(w.recentlyGone.size, 3);
});

test('updateStreamingBubble: re-entering a recently-evicted chunk reuses the cache (no re-gen)', () => {
  const w = createWorld({ systemSeed: INITIAL_SYSTEM_SEED, bubbleRadiusChunks: 1 });
  updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0);
  // Pick a chunk on the edge of the bubble that we'll leave then return to.
  const edgeKey = chunkKey(-1, -1);
  const originalChunk = w.active.get(edgeKey);
  assert.ok(originalChunk, 'precondition: edge chunk should be live');
  // Move ship away (to chunk (5, 0)) so the edge chunk evicts.
  updateStreamingBubble(w, { x: 5 * CHUNK_SIZE, y: 0, z: 0 }, 0.1);
  assert.ok(w.recentlyGone.has(edgeKey), 'precondition: edge chunk should be evicted');
  // Now come back (chunk (0, 0) again) before the TTL expires.
  const delta = updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0.2);
  // The edge chunk should be in reactivated, NOT added (cache hit).
  const reactivatedKeys = delta.reactivated.map((c) => chunkKey(c.id.cx, c.id.cz));
  assert.ok(reactivatedKeys.includes(edgeKey), `expected reactivation of ${edgeKey}`);
  // The same chunk object reference should be re-attached — proves
  // we didn't call generateChunk again.
  assert.strictEqual(w.active.get(edgeKey), originalChunk, 'cache hit should preserve the same chunk object');
  assert.equal(w.recentlyGone.has(edgeKey), false, 'cache should be empty for reactivated key');
});

test('evictStaleChunks: drops entries after RECENTLY_EVICTED_TTL_S', () => {
  const w = createWorld({ systemSeed: INITIAL_SYSTEM_SEED, bubbleRadiusChunks: 0 });
  // Populate with a single chunk at origin, then move ship away to evict.
  updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0);
  updateStreamingBubble(w, { x: CHUNK_SIZE, y: 0, z: 0 }, 0);
  assert.equal(w.recentlyGone.size, 1, 'precondition: 1 chunk evicted');
  // Call evictStaleChunks well before TTL — nothing should drop.
  let dropped = evictStaleChunks(w, RECENTLY_EVICTED_TTL_S - 0.5);
  assert.equal(dropped.length, 0);
  assert.equal(w.recentlyGone.size, 1);
  // Now jump past TTL — the chunk should drop.
  dropped = evictStaleChunks(w, RECENTLY_EVICTED_TTL_S + 1);
  assert.equal(dropped.length, 1);
  assert.equal(w.recentlyGone.size, 0);
});

test('getActiveChunks: returns all live chunks in insertion order with keys', () => {
  const w = createWorld({ systemSeed: INITIAL_SYSTEM_SEED, bubbleRadiusChunks: 0 });
  updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0);
  const list = getActiveChunks(w);
  assert.equal(list.length, 1);
  assert.equal(list[0].key, '0,0');
  assert.ok(list[0].chunk.asteroids !== undefined, 'chunk should have asteroids field');
});

test('updateStreamingBubble: deterministic — same (systemSeed, shipPos, nowS) → identical active keys', () => {
  const run = () => {
    const w = createWorld({ systemSeed: INITIAL_SYSTEM_SEED, bubbleRadiusChunks: 2 });
    updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0);
    return [...w.active.keys()].sort();
  };
  const keys1 = run();
  const keys2 = run();
  assert.deepEqual(keys1, keys2, 'two independent runs should produce the same bubble');
});

test('updateStreamingBubble: rejects bad inputs', () => {
  const w = createWorld({ systemSeed: 0 });
  assert.throws(() => updateStreamingBubble(null, { x: 0, y: 0, z: 0 }, 0), /not a valid World/);
  assert.throws(() => updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, NaN), /finite number/);
  assert.throws(() => updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 'oops'), /finite number/);
});

test('worldToChunk: floating-point boundary edge (a tick across origin is stable)', () => {
  // The ship at x = 0 is in chunk (0, 0). The ship at x = -0.001 is
  // in chunk (-1, 0). The ship at x = +0.001 is in chunk (0, 0).
  // This is the "no flicker at the origin" test.
  assert.deepEqual(worldToChunk({ x: 0, y: 0, z: 0 }), { cx: 0, cz: 0 });
  assert.deepEqual(worldToChunk({ x: -0.001, y: 0, z: 0 }), { cx: -1, cz: 0 });
  assert.deepEqual(worldToChunk({ x: 0.001, y: 0, z: 0 }), { cx: 0, cz: 0 });
});

test('updateStreamingBubble: chunksPerFrame cap is per-frame (not per-bubble-fill)', () => {
  // With chunksPerFrame=2 and a 9-chunk bubble, the cap applies
  // every frame: each call adds at most 2 chunks. The bubble
  // fills over 5 frames (2+2+2+2+1), with each frame respecting
  // the cap. This is the intended behavior for smoothing a
  // first-frame spike — the cap is NOT "fill the bubble in one
  // shot", it's "generate at most N per frame".
  const w = createWorld({ systemSeed: INITIAL_SYSTEM_SEED, bubbleRadiusChunks: 1, chunksPerFrame: 2 });
  // Frame 1: 2 added, 7 still missing.
  const first = updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0);
  assert.equal(first.added.length, 2, `frame 1: expected 2 added, got ${first.added.length}`);
  assert.equal(w.active.size, 2, `frame 1: expected 2 active, got ${w.active.size}`);
  // Frame 2: 2 more added (cap re-applies), 5 still missing.
  const second = updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0.1);
  assert.equal(second.added.length, 2, `frame 2: expected 2 added, got ${second.added.length}`);
  assert.equal(w.active.size, 4, `frame 2: expected 4 active, got ${w.active.size}`);
  // Frame 3: 2 more.
  const third = updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0.2);
  assert.equal(third.added.length, 2, `frame 3: expected 2 added, got ${third.added.length}`);
  assert.equal(w.active.size, 6, `frame 3: expected 6 active, got ${w.active.size}`);
  // Frame 4: 2 more.
  const fourth = updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0.3);
  assert.equal(fourth.added.length, 2, `frame 4: expected 2 added, got ${fourth.added.length}`);
  assert.equal(w.active.size, 8, `frame 4: expected 8 active, got ${w.active.size}`);
  // Frame 5: the last one (cap is a max, not a strict limit).
  const fifth = updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0.4);
  assert.equal(fifth.added.length, 1, `frame 5: expected 1 added, got ${fifth.added.length}`);
  assert.equal(w.active.size, 9, `frame 5: expected 9 active, got ${w.active.size}`);
});

test('createWorld: chunksPerFrame default is Infinity (no cap) and accepts 0 (reactivations only)', () => {
  // Default: no cap, generates all 49 chunks in one frame.
  const w1 = createWorld({ systemSeed: INITIAL_SYSTEM_SEED });
  assert.equal(w1.chunksPerFrame, Infinity);
  // 0 is valid: it means "no fresh generation, only reactivations"
  // (useful for tests + future cache-only pre-fetch modes).
  const w2 = createWorld({ systemSeed: INITIAL_SYSTEM_SEED, chunksPerFrame: 0 });
  assert.equal(w2.chunksPerFrame, 0);
  // Negative / non-numeric are rejected.
  assert.throws(() => createWorld({ systemSeed: 0, chunksPerFrame: -1 }), /non-negative/);
  assert.throws(() => createWorld({ systemSeed: 0, chunksPerFrame: 'fast' }), /non-negative/);
});

test('updateStreamingBubble: chunksPerFrame cap does NOT count reactivations', () => {
  // Pre-populate the recently-evicted cache with a chunk on the
  // edge of the bubble. The cap is set AFTER setup so the
  // setup's own generation isn't blocked.
  const w = createWorld({ systemSeed: INITIAL_SYSTEM_SEED, bubbleRadiusChunks: 0 });
  // Step 1: populate + evict a chunk to put it in recentlyGone.
  updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0);
  updateStreamingBubble(w, { x: CHUNK_SIZE, y: 0, z: 0 }, 0.1);
  assert.equal(w.recentlyGone.size, 1, 'precondition: 1 chunk in cache');
  // Step 2: now tighten the cap to 0 (cache-only mode). The
  // reactivation must still go through (no generateChunk call,
  // so no cap hit).
  w.chunksPerFrame = 0;
  const delta = updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0.2);
  assert.equal(delta.reactivated.length, 1, 'reactivation should not count against the cap');
  assert.equal(delta.added.length, 0, 'no new chunks should generate with cap=0');
  assert.equal(w.active.size, 1);
});

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Shape distribution (v0.69.6 — SHAPE_TYPES, SHAPE_WEIGHTS, pickShapeType,
// shapeToIndex, generateChunk spec.shape field)
// ---------------------------------------------------------------------------

test('SHAPE_TYPES: enum has the 8 real-body shapes with frozen string IDs', () => {
  // v0.71.5 — 5-shape realistic pool; v0.82.0 appended comet_nucleus
  // (67P), contact_binary (Toutatis) and dwarf_planet (Ceres) for field
  // variety. Each id maps to a baked NASA/JAXA shape model.
  assert.equal(SHAPE_TYPES.SPINNING_TOP, 'spinning_top');
  assert.equal(SHAPE_TYPES.CRATERED_POTATO, 'cratered_potato');
  assert.equal(SHAPE_TYPES.RUBBLE_PILE, 'rubble_pile');
  assert.equal(SHAPE_TYPES.ELONGATED_POTATO, 'elongated_potato');
  assert.equal(SHAPE_TYPES.CRAGGY_ROCK, 'craggy_rock');
  assert.equal(SHAPE_TYPES.COMET_NUCLEUS, 'comet_nucleus');
  assert.equal(SHAPE_TYPES.CONTACT_BINARY, 'contact_binary');
  assert.equal(SHAPE_TYPES.DWARF_PLANET, 'dwarf_planet');
  assert.equal(Object.keys(SHAPE_TYPES).length, 8, 'enum has exactly 8 shapes');
});

test('SHAPE_WEIGHTS: v0.92.0 non-spherical distribution (8/10/16/18/20/12/12/4) sums to 100', () => {
  assert.equal(SHAPE_WEIGHTS.spinning_top, 8, 'spinning_top: 8%');
  assert.equal(SHAPE_WEIGHTS.cratered_potato, 10, 'cratered: 10%');
  assert.equal(SHAPE_WEIGHTS.rubble_pile, 16, 'rubble_pile: 16%');
  assert.equal(SHAPE_WEIGHTS.elongated_potato, 18, 'elongated: 18%');
  assert.equal(SHAPE_WEIGHTS.craggy_rock, 20, 'craggy: 20%');
  assert.equal(SHAPE_WEIGHTS.comet_nucleus, 12, 'comet_nucleus: 12%');
  assert.equal(SHAPE_WEIGHTS.contact_binary, 12, 'contact_binary: 12%');
  assert.equal(SHAPE_WEIGHTS.dwarf_planet, 4, 'dwarf_planet: 4%');
  // The bulk of the field must be non-spherical shapes (rubble piles,
  // elongated / craggy / comet / contact bodies) — only the three roundish
  // archetypes stay in the pool, together under a quarter of the field.
  const roundish = SHAPE_WEIGHTS.spinning_top + SHAPE_WEIGHTS.cratered_potato + SHAPE_WEIGHTS.dwarf_planet;
  assert.ok(roundish <= 25, `roundish shapes are ${roundish}% of the field (max 25%)`);
  // validateShapeWeights is a guard helper; default arg = SHAPE_WEIGHTS.
  assert.equal(validateShapeWeights(), true, 'SHAPE_WEIGHTS sums to 100');
  // Custom-argument test: a malformed table is rejected.
  assert.equal(validateShapeWeights({ a: 50, b: 50 }), true, 'sum 100 still passes');
  assert.equal(validateShapeWeights({ a: 50, b: 51 }), false, 'sum 101 fails');
  assert.equal(validateShapeWeights({ a: 0, b: 0 }), false, 'sum 0 fails');
});

test('pickShapeType: zero-rng returns the first bucket (spinning_top)', () => {
  // rng=()=>0 → r = 0*100 = 0; cumulative after first bucket (20) ⇒ 0 < 20 → returns 'spinning_top'.
  assert.equal(pickShapeType(() => 0), 'spinning_top', 'r=0 picks first bucket');
});

test('pickShapeType: boundary r-values pick the expected bucket', () => {
  // Buckets in declaration order: [spinning: 20, cratered: 25, rubble: 15, elongated: 15, craggy: 25].
  // r=19.99/100 ≈ 0.1999 → still in spinning_top (cum 20).
  // r=20/100 = 0.20 → at boundary; 0.20*100=20, cum=20, 20<20 false → cratered_potato.
  // r=44.99/100 ≈ 0.4499 → cratered cumulative = 45, 44.99<45 → cratered.
  // r=45/100 = 0.45 → cum after [spinning, cratered] = 45, 45<45 false → rubble_pile.
  // r=59.99/100 ≈ 0.5999 → rubble cumulative = 60, 59.99<60 → rubble.
  // r=60/100 = 0.60 → cum after [spinning, cratered, rubble] = 60, 60<60 false → elongated_potato.
  // r=74.99/100 ≈ 0.7499 → elongated cumulative = 75, 74.99<75 → elongated.
  // r=75/100 = 0.75 → cum after [spinning, cratered, rubble, elongated] = 75, 75<75 false → craggy.
  // r=99.99/100 ≈ 0.9999 → craggy cumulative = 100, 99.99<100 → craggy.
  // v0.92.0 buckets: [8, 10, 16, 18, 20, 12, 12, 4] → cumulative
  // 8 / 18 / 34 / 52 / 72 / 84 / 96 / 100.
  const cases = [
    { r: 0.0, expected: 'spinning_top' },
    { r: 0.0799, expected: 'spinning_top' },
    { r: 0.08, expected: 'cratered_potato' },
    { r: 0.1799, expected: 'cratered_potato' },
    { r: 0.18, expected: 'rubble_pile' },
    { r: 0.3399, expected: 'rubble_pile' },
    { r: 0.34, expected: 'elongated_potato' },
    { r: 0.5199, expected: 'elongated_potato' },
    { r: 0.52, expected: 'craggy_rock' },
    { r: 0.7199, expected: 'craggy_rock' },
    { r: 0.72, expected: 'comet_nucleus' },
    { r: 0.8399, expected: 'comet_nucleus' },
    { r: 0.84, expected: 'contact_binary' },
    { r: 0.9599, expected: 'contact_binary' },
    { r: 0.96, expected: 'dwarf_planet' },
    { r: 0.999, expected: 'dwarf_planet' },
  ];
  for (const { r, expected } of cases) {
    assert.equal(pickShapeType(() => r), expected, `r=${r} → ${expected}`);
  }
});

test('pickShapeType: degenerate rng=()=>1 falls back to last bucket (defensive)', () => {
  // mulberry32 returns values in [0, 1) so this should never trigger
  // in production; the defensive fallback returns the last bucket.
  assert.equal(pickShapeType(() => 1), 'dwarf_planet', 'r=1 → defensive last bucket');
});

test('pickShapeType: 10000 samples yield statistical distribution within ±3% of target', () => {
  // The statistical guard: 10000 independent rng draws should produce
  // counts within ±3% of each bucket's target. ±3% (instead of ±5%)
  // gives generous slack for rng correlations and finite-sample noise
  // but still fails fast if the sampler is mis-biased.
  const N = 10000;
  const counts = {
    spinning_top: 0, cratered_potato: 0, rubble_pile: 0, elongated_potato: 0,
    craggy_rock: 0, comet_nucleus: 0, contact_binary: 0, dwarf_planet: 0,
  };
  let seq = 0;
  const rng = () => {
    // Linear-congruential helper so we exercise an independent stream
    // (no mulberry32 correlation worry).
    seq = (seq * 1664525 + 1013904223) >>> 0;
    return (seq >>> 8) / 16777216; // [0, 1) with ~24 bits of mantissa.
  };
  for (let i = 0; i < N; i++) {
    const shape = pickShapeType(rng);
    counts[shape] = (counts[shape] || 0) + 1;
  }
  for (const [shape, target] of Object.entries(SHAPE_WEIGHTS)) {
    const observed = (counts[shape] / N) * 100;
    assert.ok(
      Math.abs(observed - target) <= 3,
      `shape ${shape}: observed ${observed.toFixed(2)}%, target ${target}% (tolerance ±3%)`,
    );
  }
});

test('shapeToIndex: maps SHAPE_TYPES values to integer shapeType (v0.82.0 8-shape dispatch)', () => {
  // Entity-layer dispatch: 0=spinning_top, 1=cratered, 2=rubble_pile,
  // 3=elongated, 4=craggy, 5=comet_nucleus, 6=contact_binary,
  // 7=dwarf_planet. The original five indices never move.
  assert.equal(shapeToIndex('spinning_top'), 0);
  assert.equal(shapeToIndex('cratered_potato'), 1);
  assert.equal(shapeToIndex('rubble_pile'), 2);
  assert.equal(shapeToIndex('elongated_potato'), 3);
  assert.equal(shapeToIndex('craggy_rock'), 4);
  assert.equal(shapeToIndex('comet_nucleus'), 5);
  assert.equal(shapeToIndex('contact_binary'), 6);
  assert.equal(shapeToIndex('dwarf_planet'), 7);
});

test('shapeToIndex: unknown shape string falls back to craggy (defensive)', () => {
  // A future SHAPE_TYPES addition without a matching SHAPE_TO_INDEX
  // entry would crash the entity factory (no builder for shapeType=
  // undefined). Defensive fallback to craggy keeps the streaming
  // field rendering even after a partial migration.
  assert.equal(shapeToIndex('unknown_shape'), 4, 'unknown → craggy');
  assert.equal(shapeToIndex(''), 4, 'empty string → craggy');
  assert.equal(shapeToIndex(undefined), 4, 'undefined → craggy');
});

test('generateChunk: every asteroid now carries spec.shape ∈ SHAPE_TYPES', () => {
  // v0.69.6 — new SSOT field on AsteroidSpec. Generation MUST set it.
  const validShapes = new Set(Object.values(SHAPE_TYPES));
  for (let i = 0; i < 8; i++) {
    const cx = i * 7;
    const cz = i * 11;
    const chunk = generateChunk({ cx, cz, systemSeed: INITIAL_SYSTEM_SEED });
    for (const a of chunk.asteroids) {
      assert.ok(
        validShapes.has(a.shape),
        `chunk(${cx},${cz}) asteroid ${a.id}: shape=${a.shape} not in SHAPE_TYPES`,
      );
    }
  }
});

test('generateChunk: shape distribution across the bubble matches SHAPE_WEIGHTS within ±5%', () => {
  // End-to-end check: streaming 49 chunks + counting shapes should
  // produce a distribution close to SHAPE_WEIGHTS (30/30/10/30).
  // ±5% is the wide-but-meaningful tolerance for N=~250-500 asteroids
  // (49 chunks × ~7 asteroids average, varies with density noise).
  const w = createWorld({ systemSeed: INITIAL_SYSTEM_SEED });
  updateStreamingBubble(w, { x: 0, y: 0, z: 0 }, 0);
  const counts = {};
  let total = 0;
  for (const { chunk } of getActiveChunks(w)) {
    for (const a of chunk.asteroids) {
      counts[a.shape] = (counts[a.shape] || 0) + 1;
      total++;
    }
  }
  assert.ok(total > 100, `expected >100 asteroids across the bubble, got ${total}`);
  for (const [shape, target] of Object.entries(SHAPE_WEIGHTS)) {
    const observed = (counts[shape] || 0) / total * 100;
    assert.ok(
      Math.abs(observed - target) <= 5,
      `bubble shape ${shape}: observed ${observed.toFixed(2)}% of ${total} asteroids, ` +
      `target ${target}% (tolerance ±5%)`,
    );
  }
});

test('generateChunk: deterministic — same id → identical chunk (shape field preserved)', () => {
  // Regression: adding spec.shape to the pushed object must NOT
  // disturb the v0.68.0 deterministic-invariant test. Same input
  // → same chunk (incl. shape field).
  const id = { cx: 5, cz: -3, systemSeed: INITIAL_SYSTEM_SEED };
  const a = generateChunk(id);
  const b = generateChunk(id);
  assert.deepEqual(a, b);
});

test('v0.92.0 — collectGiantsNear: deterministic, giant-only, inside the stream radius', () => {
  const a = collectGiantsNear({ systemSeed: INITIAL_SYSTEM_SEED, x: 0, z: 0 });
  const b = collectGiantsNear({ systemSeed: INITIAL_SYSTEM_SEED, x: 0, z: 0 });
  assert.deepEqual(a, b, 'giant lookup is deterministic');
  assert.ok(a.length >= 1, 'at least one giant is visible from the origin');
  assert.ok(a.some((g) => g.radius > 14000), 'a 100x giant (14 000..30 000u) is visible from the spawn point');
  for (const g of a) {
    assert.equal(g.giant, true);
    assert.ok(g.radius > ASTEROID_FIELD_MAX_RADIUS && g.radius <= MAX_ASTEROID_RADIUS,
      `${g.id}: ${g.radius}u is not a giant band radius`);
    assert.ok(Object.prototype.hasOwnProperty.call(SHAPE_WEIGHTS, g.shape), `${g.id}: bad shape ${g.shape}`);
    const d = Math.hypot(g.position.x, g.position.z);
    assert.ok(d <= GIANT_STREAM_FACTOR * g.radius + 1e-6,
      `${g.id}: streamed at ${(d / g.radius).toFixed(2)}R (max ${GIANT_STREAM_FACTOR}R)`);
    assert.ok(g.spin > 0 && g.spin <= 0.8 * 0.15 + 1e-9,
      `${g.id}: giants spin slowly (${g.spin})`);
  }
  // A wider factor only adds bodies and reaches the multi-km bands.
  const wide = collectGiantsNear({ systemSeed: INITIAL_SYSTEM_SEED, x: 0, z: 0, factor: 30 });
  assert.ok(wide.length > a.length, 'a wider factor sees more giants');
  assert.ok(wide.some((g) => g.radius > 3000), 'the giant ladder includes multi-km bodies');
  assert.throws(() => collectGiantsNear({}), /systemSeed/);
});

test('v0.92.0 — giants never overlap each other or field bodies (surface gap >= ASTEROID_GAP)', () => {
  const giants = collectGiantsNear({ systemSeed: INITIAL_SYSTEM_SEED, x: 0, z: 0, factor: 30 });
  assert.ok(giants.length > 0);
  for (let i = 0; i < giants.length; i++) {
    for (let j = i + 1; j < giants.length; j++) {
      const g1 = giants[i];
      const g2 = giants[j];
      const gap = Math.hypot(g1.position.x - g2.position.x, g1.position.z - g2.position.z) - g1.radius - g2.radius;
      assert.ok(gap >= ASTEROID_GAP - 1e-6, `${g1.id} / ${g2.id}: giant gap ${gap.toFixed(2)}u`);
    }
  }
  const field = [];
  for (let cx = -4; cx <= 4; cx++) {
    for (let cz = -4; cz <= 4; cz++) {
      for (const f of generateChunk({ cx, cz, systemSeed: INITIAL_SYSTEM_SEED }).asteroids) field.push(f);
    }
  }
  assert.ok(field.length > 200, `expected a dense bubble field, got ${field.length}`);
  let minGap = Infinity;
  for (const f of field) {
    const surface = Math.hypot(f.position.x, f.position.z) - f.radius;
    assert.ok(surface >= SPAWN_VOID_RADIUS - 1e-6, `${f.id} surface ${surface.toFixed(1)}u inside the spawn void`);
    for (const g of giants) {
      const gap = Math.hypot(f.position.x - g.position.x, f.position.z - g.position.z) - f.radius - g.radius;
      if (gap < minGap) minGap = gap;
      assert.ok(gap >= ASTEROID_GAP - 1e-6, `${f.id} sits inside giant ${g.id}: gap ${gap.toFixed(2)}u`);
    }
  }
  let minFieldGap = Infinity;
  for (let i = 0; i < field.length; i++) {
    const f = field[i];
    for (let j = i + 1; j < field.length; j++) {
      const o = field[j];
      const gap = Math.hypot(f.position.x - o.position.x, f.position.z - o.position.z) - f.radius - o.radius;
      if (gap < minFieldGap) minFieldGap = gap;
      assert.ok(gap >= ASTEROID_GAP - 1e-6, `${f.id} / ${o.id}: field gap ${gap.toFixed(2)}u`);
    }
  }
  assert.ok(minGap >= ASTEROID_GAP - 1e-6, `closest field-to-giant gap is ${minGap.toFixed(2)}u`);
  assert.ok(minFieldGap >= ASTEROID_GAP - 1e-6, `closest field-to-field gap is ${minFieldGap.toFixed(2)}u`);
});
