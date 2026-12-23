/**
 * Ad-hoc measurement of the asteroid field spawner.
 * Run: node scripts/measure-field.mjs
 *
 * Prints the body count, the size spread, the size mix, the smallest
 * surface gap between any two bodies (must be >= ASTEROID_GAP), and the
 * CLUSTERING metrics: how uneven the field is (real fields have bunches
 * and voids, a smooth sprinkle does not).
 */
import {
  generateChunk,
  INITIAL_SYSTEM_SEED,
  CHUNK_SIZE,
  ASTEROID_SPAWN_CLASSES,
  // v0.92.0 — 12-band ladder + giant streaming layer.
  ASTEROID_SPAWN_BANDS,
  ASTEROID_GIANT_CLASSES,
  ASTEROID_FIELD_MAX_RADIUS,
  collectGiantsNear,
  GIANT_STREAM_FACTOR,
  ASTEROID_GAP,
  ASTEROID_SPAWN_TARGET_PER_CHUNK,
  createSpawnOccupancy,
  SPAWN_VOID_RADIUS,
  BUBBLE_RADIUS_CHUNKS,
} from '../src/world/index.js';

const SEED = INITIAL_SYSTEM_SEED;
const R = BUBBLE_RADIUS_CHUNKS;

const t0 = performance.now();
const asteroids = [];
const perChunk = [];
for (let cx = -R; cx <= R; cx++) {
  for (let cz = -R; cz <= R; cz++) {
    const chunk = generateChunk({ cx, cz, systemSeed: SEED });
    perChunk.push({ cx, cz, density: chunk.densityNoise, n: chunk.asteroids.length });
    for (const a of chunk.asteroids) asteroids.push(a);
  }
}
const genMs = performance.now() - t0;

const radii = asteroids.map((a) => a.radius).sort((a, b) => a - b);
const q = (p) => radii[Math.min(radii.length - 1, Math.floor(p * radii.length))];
const bySize = [0, 0, 0, 0];
for (const a of asteroids) bySize[a.size]++;

let minGap = Infinity;
let worst = null;
const nn = [];
for (let i = 0; i < asteroids.length; i++) {
  let best = Infinity;
  for (let j = 0; j < asteroids.length; j++) {
    if (i === j) continue;
    const a = asteroids[i];
    const b = asteroids[j];
    const d = Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z);
    const gap = d - a.radius - b.radius;
    if (gap < best) best = gap;
    if (j > i && gap < minGap) {
      minGap = gap;
      worst = [a.id, a.radius.toFixed(1), b.id, b.radius.toFixed(1)];
    }
  }
  nn.push(best);
}
const mean = (xs) => xs.reduce((s, v) => s + v, 0) / xs.length;
const cv = (xs) => {
  const m = mean(xs);
  const v = mean(xs.map((x) => (x - m) ** 2));
  return Math.sqrt(v) / m;
};

// Clustering: bodies per 100u cell across the whole bubble.
const cellSize = 100;
const cells = new Map();
for (const a of asteroids) {
  const k = `${Math.floor(a.position.x / cellSize)},${Math.floor(a.position.z / cellSize)}`;
  cells.set(k, (cells.get(k) || 0) + 1);
}
const totalCells = ((2 * R + 1) * CHUNK_SIZE / cellSize) ** 2;
const cellCounts = [];
for (let i = 0; i < totalCells; i++) cellCounts.push(0);
for (const v of cells.values()) cellCounts[cellCounts.length - 1] += 0; // keep length only
for (const v of cells.values()) cellCounts.push(v);
const occupied = cells.size;
const counts = [...cells.values()];
const emptyShare = 1 - occupied / totalCells;

// Mean of the cluster gate over the plane (tunes ASTEROID_OCCUPANCY_MEAN).
const occAt = createSpawnOccupancy(SEED);
let occSum = 0;
let occN = 0;
let occZero = 0;
for (let x = -700; x <= 700; x += 7) {
  for (let z = -700; z <= 700; z += 7) {
    const v = occAt(x, z);
    occSum += v;
    if (v <= 0) occZero++;
    occN++;
  }
}

const countsPerChunk = perChunk.map((c) => c.n);
const surfaces = asteroids.map((a) => Math.hypot(a.position.x, a.position.z) - a.radius);
const originClear = Math.min(...surfaces);
const inVoid = surfaces.filter((s) => s < SPAWN_VOID_RADIUS).length;
const nearStart = surfaces.filter((s) => s >= SPAWN_VOID_RADIUS && s < SPAWN_VOID_RADIUS + 300).length;

console.log('chunks            ', perChunk.length);
console.log('asteroids         ', asteroids.length, `(target ${ASTEROID_SPAWN_TARGET_PER_CHUNK}/chunk)`);
console.log('per chunk         ', `min ${Math.min(...countsPerChunk)} max ${Math.max(...countsPerChunk)} avg ${(asteroids.length / perChunk.length).toFixed(2)}`);
console.log('chunks empty      ', perChunk.filter((c) => c.n === 0).length);
console.log('radius            ', `min ${radii[0].toFixed(2)} p50 ${q(0.5).toFixed(2)} p90 ${q(0.9).toFixed(2)} max ${radii[radii.length - 1].toFixed(2)}`);
console.log('size mix          ', `small ${bySize[2]} / medium ${bySize[1]} / large ${bySize[0]} / huge ${bySize[3]}`);
console.log('full-field span   ', (radii[radii.length - 1] / radii[0]).toFixed(1) + 'x');
console.log('min surface gap   ', minGap.toFixed(2), `(need >= ${ASTEROID_GAP})`, worst ? `(${worst.join(' ')})` : '');
console.log('nearest to origin ', originClear.toFixed(2), 'u (surface)');
console.log('inside spawn void ', `${inVoid} bodies (must be 0, void = ${SPAWN_VOID_RADIUS}u surface)`);
console.log('void rim 0-300u   ', `${nearStart} bodies (field ramps back up here)`);
console.log('--- clustering ---');
console.log('100u cells used   ', `${occupied} of ${totalCells} (${(emptyShare * 100).toFixed(0)}% empty)`);
console.log('bodies per cell   ', `max ${Math.max(...counts)}  cv ${cv(counts).toFixed(2)}  (>1 = clumpy)`);
console.log('nearest surface   ', `mean ${mean(nn).toFixed(1)}u  cv ${cv(nn).toFixed(2)}`);
console.log('gate mean         ', (occSum / occN).toFixed(3), ` zero share ${(occZero / occN * 100).toFixed(0)}%`);
// v0.92.0 — per-band mix of the chunk-streamed field.
const bandCounts = new Array(ASTEROID_SPAWN_BANDS.length).fill(0);
for (const a of asteroids) {
  const bi = ASTEROID_SPAWN_BANDS.findIndex((b) => a.radius >= b.minRadius - 1e-9 && a.radius <= b.maxRadius + 1e-9);
  if (bi >= 0) bandCounts[bi]++;
}
// v0.92.0 — measured field mix. Note: this 9x9 bubble is a small sample
// (the spawn void removes bodies around the origin); for a stable mix run
// a larger region, e.g. 25x25 chunks away from the origin: about
// 55 / 26 / 13 / 4.4 / 1.4 / 0.3 % and ~7 bodies per chunk.
console.log('--- field size bands (measured vs acceptance budget) ---');
for (let i = 0; i < ASTEROID_SPAWN_CLASSES.length; i++) {
  const b = ASTEROID_SPAWN_BANDS[i];
  const pct = asteroids.length ? (bandCounts[i] / asteroids.length) * 100 : 0;
  console.log(
    `${String(b.minRadius).padStart(4)}-${String(b.maxRadius).padEnd(5)}u  ${String(bandCounts[i]).padStart(4)}  ` +
    `${pct.toFixed(1).padStart(5)}%  (budget ${b.share}%)`,
  );
}

// v0.92.0 — giants streamed around the origin (own lattice placer).
const giants = collectGiantsNear({ systemSeed: SEED, x: 0, z: 0 });
const giantWide = collectGiantsNear({ systemSeed: SEED, x: 0, z: 0, factor: 30 });
const giantGap = (() => {
  let min = Infinity;
  for (let i = 0; i < giants.length; i++) {
    for (let j = i + 1; j < giants.length; j++) {
      const a = giants[i];
      const b = giants[j];
      min = Math.min(min, Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z) - a.radius - b.radius);
    }
  }
  return min;
})();
let minFieldGiantGap = Infinity;
for (const f of asteroids) {
  for (const g of giantWide) {
    minFieldGiantGap = Math.min(
      minFieldGiantGap,
      Math.hypot(f.position.x - g.position.x, f.position.z - g.position.z) - f.radius - g.radius,
    );
  }
}
console.log('--- giants ---');
console.log('streamed at origin', giants.length, `(factor ${GIANT_STREAM_FACTOR} x radius)`);
for (const g of giants) {
  const d = Math.hypot(g.position.x, g.position.z);
  const appDeg = (2 * Math.atan(g.radius / Math.max(1, d)) * 180) / Math.PI;
  console.log(
    `  ${g.id.padEnd(12)} r=${g.radius.toFixed(0).padStart(5)}u  d=${d.toFixed(0).padStart(6)}u  ` +
    `${(d / g.radius).toFixed(1).padStart(4)}R  apparent ${appDeg.toFixed(1).padStart(4)}deg  ${g.shape}`,
  );
}
console.log('giants within 30R  ', giantWide.length, 'of which > 3 000u radius:', giantWide.filter((g) => g.radius > 3000).length);
// The counts above are NOT a density comparison: each band is sampled out to
// 30 x its own max radius, so bigger bands cover a larger disc. The real
// giant count mix is fill / pitch^2, i.e. the giantShare column:
const giantDens = ASTEROID_GIANT_CLASSES.map((c) => c.fill / (c.pitch * c.pitch));
const giantDensSum = giantDens.reduce((s, v) => s + v, 0);
for (let i = 0; i < ASTEROID_GIANT_CLASSES.length; i++) {
  const b = ASTEROID_SPAWN_BANDS[ASTEROID_SPAWN_CLASSES.length + i];
  const c = ASTEROID_GIANT_CLASSES[i];
  const pct = (giantDens[i] / giantDensSum) * 100;
  console.log(
    `  giant ${String(b.minRadius).padStart(5)}-${String(b.maxRadius).padEnd(5)}u  fill ${(c.fill * 100).toFixed(0).padStart(2)}%  ` +
    `pitch ${String(c.pitch).padStart(5)}u  -> ${pct.toFixed(2).padStart(5)}% of all giants  (giantShare ${b.giantShare}%)`,
  );
}
console.log('min field-giant gap', Number.isFinite(minFieldGiantGap) ? minFieldGiantGap.toFixed(2) : 'n/a', `(need >= ${ASTEROID_GAP})`);
console.log('min giant-giant gap', Number.isFinite(giantGap) ? giantGap.toFixed(2) : 'n/a', `(need >= ${ASTEROID_GAP})`);
console.log('--- config ---');
console.log(ASTEROID_SPAWN_BANDS.map((b) => `${b.minRadius}-${b.maxRadius}u  ` +
  (b.giant ? `giantShare ${b.giantShare}%  [giant]` : `share ${b.share}%`)).join('\n'));
console.log(ASTEROID_SPAWN_CLASSES.map((c) => `pitch ${c.pitch}  fill ${(c.fill * 100).toFixed(1)}%`).join(' | '));
console.log(ASTEROID_GIANT_CLASSES.map((c) => `pitch ${c.pitch}  fill ${(c.fill * 100).toFixed(1)}%`).join(' | '));
console.log('generation time   ', genMs.toFixed(1), 'ms for', perChunk.length, 'chunks');
