/**
 * Deterministic procedural galaxy (v0.96.0).
 *
 * Pure data layer (no Three.js, no DOM, no `Math.random`): the galaxy is
 * an unbounded integer grid of sectors `(gx, gz)`. Every sector holds
 * exactly one star system, fully determined by its coordinates:
 *
 *   - `seed`    — 32-bit asteroid-field seed for `createWorld`/`generateChunk`
 *   - `name`    — procedural star name
 *   - `type`    — planetary / asteroid_belt / black_hole / magnetar
 *   - `star`    — colour + visibility of the system's star rig
 *   - `bodies`  — planets / black hole / magnetar as far landmarks (XZ plane)
 *   - `hasStation` — true only in the home system (0, 0)
 *
 * The home system is pinned to `INITIAL_SYSTEM_SEED` so the starting
 * field stays identical to the pre-galaxy versions.
 *
 * Public API:
 *   - `hashSystem(gx, gz) → number`
 *   - `systemKey(gx, gz) → string`
 *   - `generateSystemName(random) → string` (deterministic given rng)
 *   - `getSystem(gx, gz) → System`
 *   - `getJumpTargets(from, range?) → Array<{ system, dx, dz, distanceSectors, distanceLy }>`
 */
import { mulberry32 } from './rng.js';
import {
  HOME_SYSTEM,
  HOME_SYSTEM_NAME,
  HOME_SYSTEM_SEED,
  HOME_SYSTEM_BODIES,
  HOME_STAR_COLOR,
  HYPERJUMP_RANGE_SECTORS,
  LIGHT_YEARS_PER_SECTOR,
  SYSTEM_TYPES,
  SYSTEM_TYPE_ORDER,
  SYSTEM_TYPE_WEIGHTS,
  SYSTEM_TYPE_LABELS,
  SYSTEM_TYPE_DESCRIPTIONS,
  STAR_PALETTE,
  PLANET_COLORS,
  ROCKY_PLANET_COLORS,
  BLACK_HOLE_DISC_COLOR,
  MAGNETAR_BEAM_COLOR,
  BODY_PLANET_DISTANCE_MIN,
  BODY_PLANET_DISTANCE_MAX,
  BODY_PLANET_RADIUS_MIN,
  BODY_PLANET_RADIUS_MAX,
  BODY_ROCKY_RADIUS_MIN,
  BODY_ROCKY_RADIUS_MAX,
  BODY_BLACK_HOLE_DISTANCE_MIN,
  BODY_BLACK_HOLE_DISTANCE_MAX,
  BODY_BLACK_HOLE_RADIUS_MIN,
  BODY_BLACK_HOLE_RADIUS_MAX,
  BODY_MAGNETAR_DISTANCE_MIN,
  BODY_MAGNETAR_DISTANCE_MAX,
  BODY_MAGNETAR_RADIUS_MIN,
  BODY_MAGNETAR_RADIUS_MAX,
  BODY_MIN_SURFACE_DISTANCE,
} from './galaxy-constants.js';

// Fail fast if the type weights drift.
{
  const sum = SYSTEM_TYPE_ORDER.reduce((a, t) => a + (SYSTEM_TYPE_WEIGHTS[t] || 0), 0);
  if (Math.abs(sum - 100) > 1e-9) {
    throw new Error(`SYSTEM_TYPE_WEIGHTS must sum to 100, got ${sum}`);
  }
}

const NAME_ONSETS = Object.freeze([
  'k', 'z', 'v', 'n', 'th', 'r', 'l', 'm', 's', 'd', 't', 'ph', 'c', 'x', 'b', 'g', 'h', 'j', 'y', 'w',
]);
const NAME_VOWELS = Object.freeze(['a', 'e', 'i', 'o', 'u', 'ae', 'ia', 'io', 'ou']);
const NAME_CODAS = Object.freeze(['', 'n', 'r', 's', 'th', 'l', 'x', 'm', 'k', 'dor', 'nis', 'ra', 'va', 'on', 'ex']);
const ROMAN = Object.freeze(['I', 'II', 'III', 'IV', 'V', 'VI']);

const systemCache = new Map();
const CACHE_LIMIT = 1024;
let cachedHome = null;

/** FNV-1a mix of the sector coordinates + a fixed salt → 32-bit seed. */
export function hashSystem(gx, gz) {
  if (!Number.isInteger(gx) || !Number.isInteger(gz)) {
    throw new Error(`hashSystem: gx and gz must be integers, got (${gx}, ${gz})`);
  }
  let h = 0x811c9dc5;
  const feed = (n) => {
    h ^= n & 0xff; h = Math.imul(h, 0x01000193) >>> 0;
    h ^= (n >>> 8) & 0xff; h = Math.imul(h, 0x01000193) >>> 0;
    h ^= (n >>> 16) & 0xff; h = Math.imul(h, 0x01000193) >>> 0;
    h ^= (n >>> 24) & 0xff; h = Math.imul(h, 0x01000193) >>> 0;
  };
  feed(gx ^ 0x5bd1e995);
  feed(gz ^ 0x1b873593);
  feed(0x9e3779b9);
  return h >>> 0;
}

/** Canonical sector key, e.g. "0,0" / "-2,5". */
export function systemKey(gx, gz) {
  if (!Number.isInteger(gx) || !Number.isInteger(gz)) {
    throw new Error(`systemKey: gx and gz must be integers, got (${gx}, ${gz})`);
  }
  return `${gx},${gz}`;
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length) % list.length];
}

function randRange(rng, min, max) {
  return min + rng() * (max - min);
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Procedural star name from the seeded rng (2–3 syllables + optional
 * coda). Pure with respect to the rng it is given.
 * @param {() => number} rng
 * @returns {string}
 */
export function generateSystemName(rng) {
  const syllables = 2 + (rng() < 0.45 ? 1 : 0);
  let name = '';
  for (let i = 0; i < syllables; i++) {
    name += (i === 0 ? capitalize(pick(rng, NAME_ONSETS)) : pick(rng, NAME_ONSETS))
      + pick(rng, NAME_VOWELS);
  }
  const coda = pick(rng, NAME_CODAS);
  if (coda) name += coda;
  // Optional numeral for catalogue flavour ("Kavoris 7").
  if (rng() < 0.35) name += ` ${2 + Math.floor(rng() * 9)}`;
  return name;
}

function pickSystemType(rng) {
  const roll = rng() * 100;
  let acc = 0;
  for (const type of SYSTEM_TYPE_ORDER) {
    acc += SYSTEM_TYPE_WEIGHTS[type];
    if (roll < acc) return type;
  }
  return SYSTEM_TYPE_ORDER[SYSTEM_TYPE_ORDER.length - 1];
}

function makeBody({ id, kind, name, angle, distance, radius, color, ring = false, seed, spin = 0 }) {
  return Object.freeze({
    id,
    kind,
    name,
    // Position on the play plane, far outside the streamed field.
    position: Object.freeze({ x: Math.cos(angle) * distance, y: 0, z: Math.sin(angle) * distance }),
    distance,
    radius,
    color,
    ring: !!ring,
    seed: seed >>> 0,
    spin,
    accentColor: kind === SYSTEM_TYPES.BLACK_HOLE ? BLACK_HOLE_DISC_COLOR : (kind === SYSTEM_TYPES.MAGNETAR ? MAGNETAR_BEAM_COLOR : null),
  });
}

function buildRandomPlanet(rng, systemName, index, { rocky = false } = {}) {
  const minD = BODY_PLANET_DISTANCE_MIN;
  const maxD = BODY_PLANET_DISTANCE_MAX;
  // Spread planets across the distance band by index so they do not pile up.
  const distance = randRange(rng, minD + index * 6000, Math.min(maxD, minD + (index + 1) * 22000));
  const radius = rocky
    ? randRange(rng, BODY_ROCKY_RADIUS_MIN, BODY_ROCKY_RADIUS_MAX)
    : randRange(rng, BODY_PLANET_RADIUS_MIN, BODY_PLANET_RADIUS_MAX);
  const angle = rng() * Math.PI * 2;
  const color = rocky ? pick(rng, ROCKY_PLANET_COLORS) : pick(rng, PLANET_COLORS);
  const ring = !rocky && rng() < 0.28;
  return makeBody({
    id: `planet-${index}`,
    kind: 'planet',
    name: `${systemName} ${ROMAN[index] || String(index + 1)}`,
    angle,
    distance,
    radius,
    color,
    ring,
    seed: (rng() * 0xffffffff) >>> 0,
    spin: (0.015 + rng() * 0.05) * (rng() < 0.5 ? -1 : 1),
  });
}

function buildBodies(type, rng, systemName) {
  const bodies = [];
  const suffix = systemName;
  if (type === SYSTEM_TYPES.PLANETARY) {
    const count = 2 + Math.floor(rng() * 3); // 2..4
    for (let i = 0; i < count; i++) bodies.push(buildRandomPlanet(rng, suffix, i));
  } else if (type === SYSTEM_TYPES.ASTEROID_BELT) {
    const count = 1 + Math.floor(rng() * 2); // 1..2 rocky bodies
    for (let i = 0; i < count; i++) bodies.push(buildRandomPlanet(rng, suffix, i, { rocky: true }));
  } else if (type === SYSTEM_TYPES.BLACK_HOLE) {
    const distance = randRange(rng, BODY_BLACK_HOLE_DISTANCE_MIN, BODY_BLACK_HOLE_DISTANCE_MAX);
    const radius = randRange(rng, BODY_BLACK_HOLE_RADIUS_MIN, BODY_BLACK_HOLE_RADIUS_MAX);
    bodies.push(makeBody({
      id: 'black-hole',
      kind: SYSTEM_TYPES.BLACK_HOLE,
      name: `${systemName} Singularity`,
      angle: rng() * Math.PI * 2,
      distance,
      radius,
      color: 0x000000,
      ring: true,
      seed: (rng() * 0xffffffff) >>> 0,
      spin: 0,
    }));
    if (rng() < 0.5) {
      const d = randRange(rng, 60000, 90000);
      bodies.push(makeBody({
        id: 'planet-0',
        kind: 'planet',
        name: `${systemName} I`,
        angle: rng() * Math.PI * 2,
        distance: d,
        radius: randRange(rng, 1100, 2400),
        color: pick(rng, ROCKY_PLANET_COLORS),
        ring: false,
        seed: (rng() * 0xffffffff) >>> 0,
        spin: 0.02,
      }));
    }
  } else if (type === SYSTEM_TYPES.MAGNETAR) {
    const distance = randRange(rng, BODY_MAGNETAR_DISTANCE_MIN, BODY_MAGNETAR_DISTANCE_MAX);
    const radius = randRange(rng, BODY_MAGNETAR_RADIUS_MIN, BODY_MAGNETAR_RADIUS_MAX);
    bodies.push(makeBody({
      id: 'magnetar',
      kind: SYSTEM_TYPES.MAGNETAR,
      name: `${systemName} Pulsar`,
      angle: rng() * Math.PI * 2,
      distance,
      radius,
      color: 0xd8f6ff,
      ring: false,
      seed: (rng() * 0xffffffff) >>> 0,
      spin: 0,
    }));
    if (rng() < 0.4) {
      bodies.push(buildRandomPlanet(rng, systemName, 0, { rocky: true }));
    }
  }
  return Object.freeze(bodies);
}

function buildHomeSystem() {
  const bodies = HOME_SYSTEM_BODIES.map((b, i) => makeBody({
    id: `planet-${i}`,
    kind: 'planet',
    name: b.name,
    angle: b.angle,
    distance: b.distance,
    radius: b.radius,
    color: b.color,
    ring: b.ring,
    seed: b.seed,
    spin: 0.03 * (i % 2 === 0 ? 1 : -1),
  }));
  return Object.freeze({
    id: systemKey(HOME_SYSTEM.gx, HOME_SYSTEM.gz),
    gx: HOME_SYSTEM.gx,
    gz: HOME_SYSTEM.gz,
    seed: HOME_SYSTEM_SEED,
    name: HOME_SYSTEM_NAME,
    type: SYSTEM_TYPES.PLANETARY,
    typeLabel: SYSTEM_TYPE_LABELS[SYSTEM_TYPES.PLANETARY],
    description: SYSTEM_TYPE_DESCRIPTIONS[SYSTEM_TYPES.PLANETARY],
    star: Object.freeze({ color: HOME_STAR_COLOR, visible: true }),
    bodies: Object.freeze(bodies),
    hasStation: true,
    isHome: true,
  });
}

/**
 * Return the star system at sector (gx, gz). Deterministic and cached.
 * @param {number} gx
 * @param {number} gz
 */
export function getSystem(gx, gz) {
  if (!Number.isInteger(gx) || !Number.isInteger(gz)) {
    throw new Error(`getSystem: gx and gz must be integers, got (${gx}, ${gz})`);
  }
  if (gx === HOME_SYSTEM.gx && gz === HOME_SYSTEM.gz) {
    if (!cachedHome) cachedHome = buildHomeSystem();
    return cachedHome;
  }

  const cacheKey = systemKey(gx, gz);
  const cached = systemCache.get(cacheKey);
  if (cached) return cached;

  if (systemCache.size >= CACHE_LIMIT) systemCache.clear();

  let seed = hashSystem(gx, gz);
  // Never collide with the home seed: the asteroid field must differ per system.
  if (seed === HOME_SYSTEM_SEED) seed = (seed ^ 0x9e3779b9) >>> 0;
  if (seed === 0) seed = 1;

  const rng = mulberry32(seed);
  const type = pickSystemType(rng);
  const name = generateSystemName(rng);
  const starColors = STAR_PALETTE[type];
  const starColor = pick(rng, starColors);
  const bodies = buildBodies(type, rng, name);

  const system = Object.freeze({
    id: cacheKey,
    gx,
    gz,
    seed,
    name,
    type,
    typeLabel: SYSTEM_TYPE_LABELS[type],
    description: SYSTEM_TYPE_DESCRIPTIONS[type],
    star: Object.freeze({ color: starColor, visible: type !== SYSTEM_TYPES.BLACK_HOLE }),
    bodies,
    hasStation: false,
    isHome: false,
  });
  systemCache.set(cacheKey, system);
  return system;
}

/**
 * All systems within hyperjump range of `from` (Chebyshev distance ≤ range,
 * excluding `from` itself), sorted by distance, then gz, then gx.
 *
 * @param {{gx:number, gz:number}} [from]
 * @param {number} [range]
 * @returns {Array<{system:object, dx:number, dz:number, distanceSectors:number, distanceLy:number}>}
 */
export function getJumpTargets(from = HOME_SYSTEM, range = HYPERJUMP_RANGE_SECTORS) {
  if (!from || !Number.isInteger(from.gx) || !Number.isInteger(from.gz)) {
    throw new Error('getJumpTargets: from must have integer gx and gz');
  }
  if (!Number.isInteger(range) || range < 1) {
    throw new Error(`getJumpTargets: range must be a positive integer, got ${range}`);
  }
  const targets = [];
  for (let dz = -range; dz <= range; dz++) {
    for (let dx = -range; dx <= range; dx++) {
      if (dx === 0 && dz === 0) continue;
      const distanceSectors = Math.hypot(dx, dz);
      targets.push({
        system: getSystem(from.gx + dx, from.gz + dz),
        dx,
        dz,
        distanceSectors,
        distanceLy: round1(distanceSectors * LIGHT_YEARS_PER_SECTOR),
      });
    }
  }
  targets.sort((a, b) => (
    a.distanceSectors - b.distanceSectors
    || a.system.gz - b.system.gz
    || a.system.gx - b.system.gx
  ));
  return targets;
}

/**
 * Minimum surface distance from the local origin to any celestial body of a
 * system (used by guards/tests: bodies must stay far outside the play area).
 * @param {object} system
 * @returns {number}
 */
export function minBodySurfaceDistance(system) {
  if (!system || !Array.isArray(system.bodies)) {
    throw new Error('minBodySurfaceDistance: system with bodies is required');
  }
  let min = Infinity;
  for (const b of system.bodies) {
    const d = Math.hypot(b.position.x, b.position.z) - b.radius;
    if (d < min) min = d;
  }
  return min;
}

/** Exposed for guards/tests: the placement floor used by generators. */
export { BODY_MIN_SURFACE_DISTANCE };
