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
console.log('--- config ---');
console.log(ASTEROID_SPAWN_CLASSES.map((c) => `${c.minRadius}-${c.maxRadius}u  share ${c.share}%  pitch ${c.pitch}  fill ${(c.fill * 100).toFixed(1)}%`).join('\n'));
console.log('generation time   ', genMs.toFixed(1), 'ms for', perChunk.length, 'chunks');
