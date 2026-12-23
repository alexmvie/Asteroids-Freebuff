/**
 * Pure functions for the chunked asteroid-field world.
 * See SPEC.md for the full design rationale.
 *
 * @fileoverview No side effects, no Three.js, no DOM. Every public function
 *   in this module is a pure function of its inputs (modulo the cost of
 *   constructing an internal simplex permutation per call, which is
 *   deterministic given the same `systemSeed`). The only module-level state
 *   is the deterministic giant-placer cache keyed by `systemSeed` (a
 *   speed-up only — the returned bodies never depend on cache state).
 */
import { mulberry32 } from './rng.js';
import { makeSimplex2 } from './noise.js';
import {
  CHUNK_SIZE,
  DENSITY_FLOOR,
  NEBULA_RENDER_THRESHOLD,
  MAX_ASTEROID_DRIFT,
  PLAY_PLANE_Y,
  SHAPE_TYPES,
  SHAPE_WEIGHTS,
  validateShapeWeights,
  ASTEROID_RADIUS_BY_SIZE,
  ASTEROID_MAX_RADIUS_BY_SIZE,
  validateSpawnShares,
  // v0.84.0 — absolute size floor (2× ship radius).
  MIN_ASTEROID_RADIUS,
  // v0.85.0 — lattice spawner (size classes, gap, spawn clearance).
  ASTEROID_SPAWN_CLASSES,
  // v0.92.0 — giant bands (300u..30 000u): own lattice placer + streaming.
  ASTEROID_GIANT_CLASSES,
  ASTEROID_FIELD_MAX_RADIUS,
  GIANT_STREAM_FACTOR,
  ASTEROID_GAP,
  SPAWN_CLEAR_RADIUS,
  // v0.86.0 — cluster / bunch / grain noise that shapes the field.
  ASTEROID_CLUSTER_SCALE,
  ASTEROID_BUNCH_SCALE,
  ASTEROID_GRAIN_SCALE,
  ASTEROID_CLOUD_CUT,
  ASTEROID_CLOUD_SOFT,
  ASTEROID_BUNCH_CUT,
  ASTEROID_BUNCH_SOFT,
  ASTEROID_BUNCH_FLOOR,
  ASTEROID_BUNCH_GAIN,
  // v0.87.0 — the empty zone the player spawns in.
  SPAWN_VOID_RADIUS,
  SPAWN_VOID_FADE,
} from './constants.js';
// v0.91.0 — fixed station landmark: field bodies and giants stay out of its hull.
import { stationBlocksSpawn } from './station-footprint.js';

// v0.69.6 — fail fast if SHAPE_WEIGHTS is malformed (sum != 100).
// Catches drift during development: if a future edit bumps one
// weight without compensating the others, the sampler would assign
// some asteroids to a non-existent bucket or skip the last bucket
// entirely. Better to throw at module-load than to silently corrupt
// the streaming field's distribution on every page load.
if (!validateShapeWeights()) {
  const sum = Object.values(SHAPE_WEIGHTS).reduce((a, b) => a + b, 0);
  throw new Error(`SHAPE_WEIGHTS must sum to 100, got ${sum}`);
}

// v0.86.0 — same fail-fast guard for the spawn band shares.
if (!validateSpawnShares()) {
  const sum = ASTEROID_SPAWN_CLASSES.reduce((a, b) => a + b.share, 0);
  throw new Error(`ASTEROID_SPAWN_BANDS shares must sum to 100, got ${sum}`);
}

// v0.69.6 — inverse of SHAPE_TYPES. Maps a named shape to the
// integer shapeType used by `src/entities/asteroid.js`'s
// `buildAsteroidMesh` switch.
//
// v0.71.5 — 5-shape taxonomy (research-backed realistic pool):
//   0 = spinning_top (Bennu/Ryugu equatorial-ridge top)
//   1 = cratered_potato (Capsule + carved crater bowls)
//   2 = rubble_pile (Itokawa-style 3–6 lobe contact pile)
//   3 = elongated_potato (Eros-style 1.6× stretched rock)
//   4 = craggy_rock (ridged irregular monolith)
// Lives in the data-model layer so the entity factory stays
// decoupled from SHAPE_TYPES' string IDs — only `pickShapeType`
// (which produces the string names) is called by chunk generation;
// only `shapeToIndex` (which consumes the strings) is called by
// the entity factory.
// v0.82.0 — three more bodies (comet nucleus, contact binary, dwarf
// planet) appended so the existing five indices never move.
const SHAPE_TO_INDEX = Object.freeze({
  spinning_top: 0,
  cratered_potato: 1,
  rubble_pile: 2,
  elongated_potato: 3,
  craggy_rock: 4,
  comet_nucleus: 5,
  contact_binary: 6,
  dwarf_planet: 7,
});

/**
 * v0.69.6 — Inverse of SHAPE_TYPES. Returns the integer shapeType
 * that the entity factory uses to dispatch geometry builders.
 * Defensive: unknown shapes fall back to craggy_rock (4) so a
 * future SHAPE_TYPES addition without a matching SHAPE_TO_INDEX
 * entry never produces a non-asteroid entity.
 *
 * @param {string} shape  One of SHAPE_TYPES values.
 * @returns {0|1|2|3|4|5|6|7}
 */
export function shapeToIndex(shape) {
  const idx = SHAPE_TO_INDEX[shape];
  return typeof idx === 'number' ? idx : 4;
}

/**
 * v0.69.6 — Cumulative-distribution sampler over SHAPE_WEIGHTS.
 * Pure function of `rng()`. Returns one of the SHAPE_TYPES values,
 * preserving the chunk's deterministic sequence (same (cx, cz,
 * systemSeed) → same shape stream).
 *
 * Algorithm: draw r ~ [0, 100), walk SHAPE_WEIGHTS in declaration
 * order accumulating the cumulative sum, return the first bucket
 * whose cumulative exceeds r. Object.entries on a frozen plain
 * object preserves insertion order. The fallback at the bottom
 * handles a degenerate `rng = () => 1` (returns the last bucket)
 * — should never trigger in practice because `mulberry32` returns
 * values in [0, 1).
 *
 * @param {() => number} rng   Returns [0, 1).
 * @returns {string}           A SHAPE_TYPES key (e.g. 'crystalline_shard').
 */
export function pickShapeType(rng) {
  const r = rng() * 100; // [0, 100)
  let cum = 0;
  for (const [k, w] of Object.entries(SHAPE_WEIGHTS)) {
    cum += w;
    if (r < cum) return k;
  }
  const entries = Object.keys(SHAPE_WEIGHTS);
  return entries[entries.length - 1]; // defensive: r === 100.0
}

// ---------------------------------------------------------------------------
// Chunk hash
// ---------------------------------------------------------------------------

/**
 * 32-bit FNV-1a-style hash mixing integer chunk coords with a system seed.
 * Pure, allocation-free, deterministic.
 *
 * @param {number} cx          Integer chunk X coordinate.
 * @param {number} cz          Integer chunk Z coordinate.
 * @param {number} systemSeed  Per-system seed (Elite hook).
 * @returns {number}           32-bit unsigned integer in [0, 2^32).
 */
export function hashChunk(cx, cz, systemSeed) {
  let h = (systemSeed ^ 0x811c9dc5) >>> 0;
  h = Math.imul(h ^ (cx & 0xffff), 0x01000193) >>> 0;
  h = Math.imul(h ^ (cz & 0xffff), 0x01000193) >>> 0;
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Density noise
// ---------------------------------------------------------------------------

/**
 * Two-octave 2D simplex sample at the chunk center, mapped to [0, 1].
 *
 * The first octave has a large period (~600 units) for big pockets of
 * dense or empty space. The second octave is finer (~120 units) for
 * local variation. Output is clamped to [0, 1].
 *
 * @param {number} cx
 * @param {number} cz
 * @param {number} systemSeed
 * @returns {number} Density in [0, 1].
 */
export function densityAt(cx, cz, systemSeed) {
  const simplex2 = makeSimplex2(systemSeed);
  const wx = (cx + 0.5) * CHUNK_SIZE;
  const wz = (cz + 0.5) * CHUNK_SIZE;
  const n1 = simplex2(wx * 0.0015, wz * 0.0015); // large pockets
  const n2 = simplex2(wx * 0.008,   wz * 0.008);   // local detail
  const raw = 0.5 * (n1 + 1) * 0.7 + 0.3 * (n2 + 1) * 0.3;
  if (raw < 0) return 0;
  if (raw > 1) return 1;
  return raw;
}

// ---------------------------------------------------------------------------
// Nebula gating
// ---------------------------------------------------------------------------

/**
 * Whether a chunk's density noise is dense enough to render a per-chunk
 * nebula volume. Pure, deterministic function of (cx, cz, systemSeed).
 *
 * The threshold is global (one constant for the whole system) — the
 * underlying density noise does the per-chunk gating. Future per-system
 * variation can be added by switching this to a system-seeded lookup.
 *
 * @param {{cx:number,cz:number,systemSeed:number}} id
 * @returns {boolean} true if the chunk's density at the chunk center
 *   exceeds `NEBULA_RENDER_THRESHOLD`.
 */
export function chunkHasNebula(id) {
  return densityAt(id.cx, id.cz, id.systemSeed) > NEBULA_RENDER_THRESHOLD;
}

// ---------------------------------------------------------------------------
// Generation helpers
// ---------------------------------------------------------------------------

/** @param {number} a @param {number} b @param {number} t */
function lerp(a, b, t) { return a + (b - a) * t; }

/**
 * v0.71.0 — Map an asteroid size tier to its world-space radius.
 * Delegates to the SSOT in `chunk-constants.js`
 * (`ASTEROID_RADIUS_BY_SIZE`) so the visual + physics + chunk-
 * generation layers agree on a single number per tier.
 *
 * Unknown sizes fall back to MEDIUM (radius 4) defensively — a
 * future size added to `ASTEROID_SIZE` without a matching radius
 * row would otherwise produce NaN-radius asteroids that the
 * collision layer would happily create infinite-overlap pairs for.
 *
 * @param {0|1|2|3} size  An AsteroidSize enum value.
 * @returns {number}      World-space radius in scene units.
 */
export function sizeRadius(size) {
  const r = ASTEROID_RADIUS_BY_SIZE[size];
  return typeof r === 'number' ? r : 4; // defensive fallback to MEDIUM
}

/**
 * v0.85.0 — Radius for one body inside a band.
 *
 * The radius comes from the band (see ASTEROID_SPAWN_CLASSES) and `u` is
 * curved with the exponent 1.7, so the small end of a band is the common
 * case and the big end is rare. That is the shape of a real rubble field:
 * many chips, few boulders.
 *
 * @param {number} u          Uniform draw in [0, 1).
 * @param {number} minRadius  Band floor.
 * @param {number} maxRadius  Band ceiling (exclusive).
 * @returns {number} Radius in world units, always >= MIN_ASTEROID_RADIUS.
 */
export function radiusInBand(u, minRadius, maxRadius) {
  if (typeof minRadius !== 'number' || typeof maxRadius !== 'number') return MIN_ASTEROID_RADIUS;
  const t = u < 0 ? 0 : (u > 1 ? 1 : u);
  return minRadius + (maxRadius - minRadius) * Math.pow(t, 1.7);
}

/** @param {number} t @returns {number} smoothstep 0..1 */
function smooth01(t) {
  if (!(t > 0)) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

/**
 * v0.86.0 — Spawn occupancy sampler: clusters, bunches and empty space.
 *
 * A single smooth density makes a field that looks machine-spread (the
 * user's complaint). This gate multiplies three noise scales instead:
 *
 *   cloud — does this region hold rocks at all? About 40 % of the plane
 *           sits below the cut and holds nothing, so there are real voids.
 *   bunch — inside a cloud, tight groups with gaps between them.
 *   grain — roughens the bunch edges so no group is a smooth blob.
 *
 * Result: 0 in empty space, up to ~1.6 at a bunch centre, with the bulk of
 * the bodies sitting in the bunch centres and a thin dusting on the cloud
 * edges.
 *
 * The permutation is built ONCE — the spawner samples hundreds of sites
 * per chunk, so rebuilding it per sample would be wasteful.
 *
 * @param {number} systemSeed
 * @returns {(x: number, z: number) => number} occupancy (0 .. ~1.6)
 */
/**
 * v0.87.0 — Spawn-void gate for the player's start area.
 *
 * Returns 0 while the body's SURFACE is inside `SPAWN_VOID_RADIUS` of the
 * origin and ramps smoothly to 1 over `SPAWN_VOID_FADE`. It is applied to
 * the site acceptance in `buildSite`, so the spawn point sits inside a real
 * void of the field instead of 80u in front of the nearest cluster.
 *
 * The surface (not the centre) is used on purpose: a 300u titan whose
 * centre is just outside the radius would still reach into the start area
 * with its body.
 *
 * @param {number} x World X of the body centre.
 * @param {number} z World Z of the body centre.
 * @param {number} [radius] Body radius (0 for a point).
 * @returns {number} 0 (fully empty) .. 1 (full density).
 */
export function spawnVoidFactor(x, z, radius = 0) {
  const surface = Math.hypot(x, z) - Math.max(0, radius);
  return smooth01((surface - SPAWN_VOID_RADIUS) / SPAWN_VOID_FADE);
}

export function createSpawnOccupancy(systemSeed) {
  const simplex2 = makeSimplex2(systemSeed);
  return function occupancyAt(x, z) {
    const cloudN = 0.5 * (simplex2(x * ASTEROID_CLUSTER_SCALE, z * ASTEROID_CLUSTER_SCALE) + 1);
    const cloud = smooth01((cloudN - ASTEROID_CLOUD_CUT) / ASTEROID_CLOUD_SOFT);
    if (cloud <= 0) return 0;
    const bunchN = 0.5 * (simplex2(x * ASTEROID_BUNCH_SCALE, z * ASTEROID_BUNCH_SCALE) + 1);
    const grainN = 0.5 * (simplex2(x * ASTEROID_GRAIN_SCALE, z * ASTEROID_GRAIN_SCALE) + 1);
    const bunch = smooth01(
      (bunchN * 0.65 + grainN * 0.35 - ASTEROID_BUNCH_CUT) / ASTEROID_BUNCH_SOFT,
    );
    return cloud * (ASTEROID_BUNCH_FLOOR + ASTEROID_BUNCH_GAIN * bunch);
  };
}

/**
 * v0.84.0 — Size tier for an arbitrary radius (halves need one).
 *
 * A split child no longer steps to `size + 1`; it takes the tier its real
 * radius belongs to, so the score table and the size field stay honest at
 * every generation of the split chain.
 *
 * @param {number} radius World-space radius.
 * @returns {0|1|2|3} AsteroidSize tier.
 */
export function sizeForRadius(radius) {
  if (radius >= ASTEROID_RADIUS_BY_SIZE[3]) return 3; // HUGE   (>= 36u)
  if (radius >= ASTEROID_RADIUS_BY_SIZE[0]) return 0; // LARGE  (>= 20u)
  if (radius >= ASTEROID_RADIUS_BY_SIZE[1]) return 1; // MEDIUM (>= 9u)
  return 2;                                          // SMALL  (6..9u)
}

/**
 * Sample a unit vector uniformly on the sphere.
 * @param {() => number} rng
 * @returns {{x:number,y:number,z:number}}
 */
function randomUnitVec3(rng) {
  const z = 1 - 2 * rng();
  const phi = rng() * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return { x: r * Math.cos(phi), y: r * Math.sin(phi), z };
}

/**
 * Sample a small drift vector in the XZ plane (Y=0) with magnitude <= maxSpeed.
 * @param {() => number} rng
 * @param {number} maxSpeed
 * @returns {{x:number,y:number,z:number}}
 */
function randomDriftVec3(rng, maxSpeed) {
  return {
    x: (rng() * 2 - 1) * maxSpeed,
    y: 0,
    z: (rng() * 2 - 1) * maxSpeed,
  };
}

// ---------------------------------------------------------------------------
// generateChunk (the headline pure function)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// v0.85.0 — Lattice spawner
// ---------------------------------------------------------------------------
//
// Why the old "draw N random points in the chunk" approach had to go:
//   - N uniform random points OVERLAP. Rocks stuck inside each other and
//     rocks touching are exactly what the user reported.
//   - a chunk is generated on its own, so two bodies near a chunk border
//     can overlap as well — no per-chunk check can see the neighbour chunk.
//   - one fixed radius per tier made the whole field look alike.
//
// The fix: a body is not placed by a chunk, it is placed by SIZE CLASS on
// a lattice in absolute world coordinates. A site's data depends only on
// its lattice cell and the system seed, never on which chunk asks for it,
// so chunk borders do not exist for the spawner. See ASTEROID_SPAWN_CLASSES
// in chunk-constants.js for the no-overlap guarantee this buys.

/**
 * Seed for one lattice site. Pure function of the cell, the class and
 * the system seed — no chunk identity involved, by design.
 *
 * @param {number} classIdx
 * @param {number} i  Lattice X index.
 * @param {number} j  Lattice Z index.
 * @param {number} systemSeed
 * @returns {number} 32-bit unsigned seed.
 */
function hashSite(classIdx, i, j, systemSeed) {
  let h = (systemSeed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (classIdx + 1), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (i & 0xffff), 0x01000193) >>> 0;
  h = Math.imul(h ^ (j & 0xffff), 0x01000193) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2545f491) >>> 0;
  h ^= h >>> 13;
  return h >>> 0;
}

/**
 * Build the body of one lattice site, or null when the site stays empty.
 *
 * The radius is drawn first, then the position is jittered over the WHOLE
 * cell, so a body may lean over its cell edge — that is what keeps the
 * field from reading as a grid. Overlaps between two bodies of the same
 * class are not prevented by a margin but by a priority rule (see
 * `createSitePlacer`).
 *
 * Empty sites come from the density noise (empty lanes and crowded
 * pockets) — the field must look distributed, not sprinkled.
 *
 * @returns {object|null} An AsteroidSpec without `id`, or null.
 */
function buildSite(cls, i, j, systemSeed, sampleOccupancy) {
  const rng = mulberry32(hashSite(cls.bandIndex, i, j, systemSeed));

  // Fixed draw order: every caller must get the same body for a site.
  const uRadius = rng();
  const ux = rng();
  const uz = rng();
  const uAccept = rng();

  const radius = radiusInBand(uRadius, cls.minRadius, cls.maxRadius);
  const slack = cls.pitch * 0.5;
  const x = (i + 0.5) * cls.pitch + (ux * 2 - 1) * slack;
  const z = (j + 0.5) * cls.pitch + (uz * 2 - 1) * slack;

  // v0.87.0 — the cluster gate is thinned to zero around the player's
  // spawn point, so the start is a void and not the rim of a cluster.
  // v0.92.0 — giant bands skip the small-rock cluster gate: their density
  // comes from ASTEROID_GIANT_FILLS alone (see chunk-constants.js), so a
  // giant can also sit in an otherwise empty region and act as a landmark.
  const gate = cls.giant ? 1 : sampleOccupancy(x, z);
  const accept = Math.min(0.95, cls.fill * gate * spawnVoidFactor(x, z, radius));
  if (!(uAccept < accept)) return null;

  const shape = pickShapeType(rng);
  const axis = randomUnitVec3(rng);
  // Giant bodies turn slowly: a 30 km rock spinning at 0.8 rad/s would
  // tumble visibly faster than a small chip.
  const spin = lerp(0.1, 0.8, rng()) * (cls.giant ? 0.15 : 1);
  const velocity = randomDriftVec3(rng, MAX_ASTEROID_DRIFT);
  const seed = (rng() * 1e9) | 0;

  return {
    shape,
    position: { x, y: PLAY_PLANE_Y, z },
    radius,
    size: sizeForRadius(radius),
    axis,
    spin,
    velocity,
    seed,
  };
}

/**
 * v0.85.0 — Site placer for one system seed.
 *
 * Returns `placedSite(classIdx, i, j)`, which yields the final body of a
 * site (or null). A site is dropped when
 *   - its cell stays empty (density noise), or
 *   - it would reach into the player spawn bubble, or
 *   - a same-class neighbour with a LOWER site hash would overlap it, or
 *   - it would overlap a placed body of a BIGGER class.
 *
 * The same-class rule is a priority rule: each site has a fixed hash, and
 * of two overlapping candidates the one with the lower hash wins. Both
 * sides see the same pair, so exactly one of them stays and no two bodies
 * can ever overlap — while the body positions are still free to fall
 * anywhere in their cell, which a "keep the body inside its cell" margin
 * could not do (that read as a grid).
 *
 * Only the classes AFTER this one (the bigger ones) have to be searched
 * for an overlap: the classes before it are smaller and were already
 * tested against this one when they were placed.
 *
 * Every search is local (lattice cells within `radius + neighbourMaxRadius`)
 * and deterministic — the answer never depends on the caller or on which
 * chunk asked first, so two neighbouring chunks always agree.
 *
 * Results are memoised per call; the memo is a speed-up only, never a
 * correctness input.
 *
 * @param {number} systemSeed
 * @param {(x: number, z: number) => number} sampleOccupancy
 * @returns {(classIdx: number, i: number, j: number) => object|null}
 */
function createSitePlacer(systemSeed, sampleOccupancy, classes, opts = {}) {
  const { extraOverlap = null } = opts;
  /** @type {Map<string, object|null>} */
  const cache = new Map();

  /** Cell range of one class that can hold a body overlapping `body`. */
  function cellRange(cls, body) {
    const reach = body.radius + cls.maxRadius + ASTEROID_GAP;
    return {
      i0: Math.floor((body.position.x - reach) / cls.pitch),
      i1: Math.floor((body.position.x + reach) / cls.pitch),
      j0: Math.floor((body.position.z - reach) / cls.pitch),
      j1: Math.floor((body.position.z + reach) / cls.pitch),
    };
  }

  function overlaps(a, b) {
    const limit = a.radius + b.radius + ASTEROID_GAP;
    const dx = a.position.x - b.position.x;
    const dz = a.position.z - b.position.z;
    return dx * dx + dz * dz < limit * limit;
  }

  function losesToSibling(classIdx, i, j, body) {
    const cls = classes[classIdx];
    const { i0, i1, j0, j1 } = cellRange(cls, body);
    const myHash = hashSite(cls.bandIndex, i, j, systemSeed);
    for (let ii = i0; ii <= i1; ii++) {
      for (let jj = j0; jj <= j1; jj++) {
        if (ii === i && jj === j) continue;
        const other = buildSite(cls, ii, jj, systemSeed, sampleOccupancy);
        if (!other || !overlaps(body, other)) continue;
        const otherHash = hashSite(cls.bandIndex, ii, jj, systemSeed);
        if (otherHash < myHash) return true;
        // Hash collision (practically impossible): the cell with the
        // smaller indices wins, so the two callers still agree.
        if (otherHash === myHash && (ii < i || (ii === i && jj < j))) return true;
      }
    }
    return false;
  }

  function touchesBigger(classIdx, body) {
    for (let k = classIdx + 1; k < classes.length; k++) {
      const other = classes[k];
      const { i0, i1, j0, j1 } = cellRange(other, body);
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const neighbour = placedSite(k, i, j);
          if (neighbour && overlaps(body, neighbour)) return true;
        }
      }
    }
    return false;
  }

  function placedSite(classIdx, i, j) {
    const key = `${classIdx}:${i}:${j}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;

    let body = buildSite(classes[classIdx], i, j, systemSeed, sampleOccupancy);
    // Keep the player's spawn bubble clear: the ship starts at the origin
    // and must never open its eyes inside a landmark rock.
    if (body && Math.hypot(body.position.x, body.position.z) < SPAWN_CLEAR_RADIUS + body.radius) {
      body = null;
    }
    // v0.91.0 — keep the station hull capsule clear (applies to field bodies
    // and to the giant placers, so no 30 km rock can swallow the station).
    if (body && stationBlocksSpawn(body.position.x, body.position.z, body.radius)) {
      body = null;
    }
    if (body && losesToSibling(classIdx, i, j, body)) body = null;
    if (body && touchesBigger(classIdx, body)) body = null;
    // v0.92.0 — field bodies also stay out of every giant (a big rock is a
    // solid wall, not a background picture with small rocks inside it).
    if (body && extraOverlap && extraOverlap(body)) body = null;

    cache.set(key, body);
    return body;
  }

  return placedSite;
}

// ---------------------------------------------------------------------------
// v0.92.0 — Giant streaming layer (bands > 300u)
// ---------------------------------------------------------------------------
//
// Chunk streaming keeps a 9x9 chunk bubble around the ship. A 300u..30 000u
// body can reach into that bubble while its centre sits thousands of units
// outside it, so giants cannot be owned by chunks. They get their own
// lattice placer (same rules, own cache per system seed) and a pure
// "which giants can be seen from here" function: `collectGiantsNear`.

/** Per-system giant placers (cache only — results are deterministic). */
const giantPlacers = new Map();

function getGiantPlacer(systemSeed) {
  let placer = giantPlacers.get(systemSeed);
  if (placer) return placer;
  placer = createSitePlacer(systemSeed, null, ASTEROID_GIANT_CLASSES);
  giantPlacers.set(systemSeed, placer);
  if (giantPlacers.size > 4) {
    const oldest = giantPlacers.keys().next().value;
    giantPlacers.delete(oldest);
  }
  return placer;
}

/**
 * v0.92.0 — Every giant body that is visible from (x, z), as AsteroidSpecs.
 *
 * A giant is returned while its CENTRE is within `factor * radius` of the
 * point (`factor` = GIANT_STREAM_FACTOR = 10.5). Its opacity fade ends at
 * 10 x radius (see GIANT_FADE_OUTER_FACTOR), so the streaming range is a
 * little wider than the visible range and nothing pops in or out. The
 * scan covers every lattice cell of every giant band that can contain a
 * body within `factor * band.maxRadius`; the placer cache makes repeated
 * calls cheap.
 *
 * Pure result: same (systemSeed, x, z) → same specs. The lookup itself
 * keeps a deterministic memo per seed (a speed-up only).
 *
 * @param {{ systemSeed: number, x: number, z: number, factor?: number }} opts
 * @returns {Array<object>} specs with `giant: true` and id `g-<band>-<i>-<j>`.
 */
export function collectGiantsNear({ systemSeed, x, z, factor = GIANT_STREAM_FACTOR } = {}) {
  if (typeof systemSeed !== 'number' || typeof x !== 'number' || typeof z !== 'number') {
    throw new Error('collectGiantsNear: systemSeed, x and z must be numbers');
  }
  const placer = getGiantPlacer(systemSeed);
  const out = [];
  for (let g = 0; g < ASTEROID_GIANT_CLASSES.length; g++) {
    const cls = ASTEROID_GIANT_CLASSES[g];
    const search = factor * cls.maxRadius;
    const i0 = Math.floor((x - search) / cls.pitch);
    const i1 = Math.floor((x + search) / cls.pitch);
    const j0 = Math.floor((z - search) / cls.pitch);
    const j1 = Math.floor((z + search) / cls.pitch);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const body = placer(g, i, j);
        if (!body) continue;
        const d = Math.hypot(body.position.x - x, body.position.z - z);
        if (d > factor * body.radius + 1e-9) continue;
        out.push({
          ...body,
          giant: true,
          id: `g-${cls.bandIndex}-${i}-${j}`,
        });
      }
    }
  }
  return out;
}

/**
 * v0.92.0 — Giant bodies whose surface can reach into a world rectangle.
 * Used by generateChunk so a small field body is never placed inside a giant.
 *
 * @param {ReturnType<typeof getGiantPlacer>} placer
 * @param {number} rx0
 * @param {number} rz0
 * @param {number} rx1
 * @param {number} rz1
 * @returns {Array<object>} giant bodies (may include some that miss the rect)
 */
function collectGiantsInRect(placer, rx0, rz0, rx1, rz1) {
  const out = [];
  for (let g = 0; g < ASTEROID_GIANT_CLASSES.length; g++) {
    const cls = ASTEROID_GIANT_CLASSES[g];
    const pad = cls.maxRadius + ASTEROID_GAP;
    const i0 = Math.floor((rx0 - pad) / cls.pitch);
    const i1 = Math.floor((rx1 + pad) / cls.pitch);
    const j0 = Math.floor((rz0 - pad) / cls.pitch);
    const j1 = Math.floor((rz1 + pad) / cls.pitch);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const body = placer(g, i, j);
        if (body) out.push(body);
      }
    }
  }
  return out;
}

/**
 * Generate a chunk's full data deterministically from its ChunkId.
 *
 * v0.85.0 — the chunk only COLLECTS the lattice sites that fall inside
 * its bounds; it does not invent positions, sizes or counts. Two calls
 * with the same id give the same chunk, and a site is always the same
 * body no matter which chunk enumerated it (that is why neighbours can
 * never overlap).
 *
 * @param {{cx:number,cz:number,systemSeed:number}} id
 * @returns {{
 *   id: {cx:number,cz:number,systemSeed:number},
 *   asteroids: Array<object>,
 *   densityNoise: number,
 *   generated: boolean
 * }}
 */
export function generateChunk(id) {
  const density = densityAt(id.cx, id.cz, id.systemSeed);
  const x0 = id.cx * CHUNK_SIZE;
  const z0 = id.cz * CHUNK_SIZE;
  const x1 = x0 + CHUNK_SIZE;
  const z1 = z0 + CHUNK_SIZE;

  const asteroids = [];
  if (density >= DENSITY_FLOOR) {
    const sampleOccupancy = createSpawnOccupancy(id.systemSeed);

    // v0.92.0 — field bodies must stay out of giants. Collect the giant
    // bodies that can touch this chunk once, then test each candidate
    // against that short list (usually empty).
    const giantPlacer = getGiantPlacer(id.systemSeed);
    const fieldPad = ASTEROID_FIELD_MAX_RADIUS + ASTEROID_GAP;
    const giantsNearChunk = collectGiantsInRect(
      giantPlacer,
      x0 - fieldPad,
      z0 - fieldPad,
      x1 + fieldPad,
      z1 + fieldPad,
    );
    const overlapsGiant = (body) => {
      for (let n = 0; n < giantsNearChunk.length; n++) {
        const g = giantsNearChunk[n];
        const limit = body.radius + g.radius + ASTEROID_GAP;
        const dx = body.position.x - g.position.x;
        const dz = body.position.z - g.position.z;
        if (dx * dx + dz * dz < limit * limit) return true;
      }
      return false;
    };
    const placedSite = createSitePlacer(
      id.systemSeed,
      sampleOccupancy,
      ASTEROID_SPAWN_CLASSES,
      { extraOverlap: overlapsGiant },
    );

    for (let classIdx = 0; classIdx < ASTEROID_SPAWN_CLASSES.length; classIdx++) {
      const cls = ASTEROID_SPAWN_CLASSES[classIdx];
      const i0 = Math.floor(x0 / cls.pitch);
      const i1 = Math.floor(x1 / cls.pitch);
      const j0 = Math.floor(z0 / cls.pitch);
      const j1 = Math.floor(z1 / cls.pitch);
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const body = placedSite(classIdx, i, j);
          if (!body) continue;
          // Containment: a site belongs to exactly one chunk, so streaming
          // spawn and evict stay balanced.
          const { x, z } = body.position;
          if (x < x0 || x >= x1 || z < z0 || z >= z1) continue;
          asteroids.push({
            ...body,
            id: `${id.cx}-${id.cz}-${classIdx}-${i}-${j}`,
          });
        }
      }
    }
  }

  return {
    id: { cx: id.cx, cz: id.cz, systemSeed: id.systemSeed },
    asteroids,
    densityNoise: density,
    hasNebula: chunkHasNebula(id),
    generated: true,
  };
}
