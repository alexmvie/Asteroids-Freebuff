/**
 * Chunk-generation + asteroid constants for the chunked asteroid field.
 * This is the single source of truth for the world data-model layer's
 * tunable values. See SPEC.md for the full design rationale.
 *
 * @fileoverview Previously consolidated in `src/world/constants.js`.
 * Extracted to its own file so the world layer has a clean SSOT for
 * chunk/asteroid values (separated from the visual-system constants
 * that live in the same file historically).
 */

/** World units per chunk side. */
export const CHUNK_SIZE = 200;

/**
 * Number of chunks (in each direction) within the active streaming bubble
 * around the ship. The active region is a square of (2 * BUBBLE_RADIUS_CHUNKS + 1)
 * chunks per side, centered on the ship's chunk.
 *
 * v0.87.0 — 3 -> 4 (9x9 = 81 chunks). A body enters and leaves the field
 * at the bubble edge, and the closest that edge can ever be is
 * `BUBBLE_RADIUS_CHUNKS * CHUNK_SIZE` (800u) behind the ship. At 3 chunks
 * that was 600u — inside the fog's visible range — so a 100..300u rock
 * was seen to pop in and out at the edge. At 4 chunks the edge sits at
 * 800u, where the exponential fog leaves ~13 % of the light, and the
 * per-entity distance fade (ASTEROID_FADE_*) brings the body to zero
 * size right there, so the swap happens invisibly.
 */
export const BUBBLE_RADIUS_CHUNKS = 4;

/**
 * Soft pre-load margin (in chunks) beyond the active bubble.
 * Reserved for future pre-fetch optimization; not used in MVP.
 */
export const STREAMING_MARGIN_CHUNKS = 1;

/**
 * Chunks with density below this floor spawn 0 asteroids (void zones).
 * Value in [0, 1].
 */
export const DENSITY_FLOOR = 0.1;

/**
 * TTL (seconds) that an evicted chunk is held in the recently-evicted cache
 * before being fully dropped. Allows fast re-entry without regeneration.
 */
export const RECENTLY_EVICTED_TTL_S = 10;

/**
 * Initial system seed for MVP. A single constant star-system.
 * In the future this will be replaced by a per-jump system seed (Elite hook).
 */
export const INITIAL_SYSTEM_SEED = 0xa570e210 >>> 0;

/**
 * Maximum ambient drift speed for asteroids, in world units per second.
 * Asteroids slowly translate through space; this caps the magnitude.
 */
export const MAX_ASTEROID_DRIFT = 0.5;

/**
 * Fixed Y coordinate for ship and asteroids in the 2DOF MVP.
 * Y is reserved in all data structures so the 6DOF upgrade is non-breaking.
 */
export const PLAY_PLANE_Y = 0;

/**
 * Background nebula density threshold for rendering. Only chunks with
 * density above this value will have nebulae drawn. Value in [0, 1].
 * (Consumed by the streaming / nebula-volume layer, not the visual
 * skydome. The skydome fades independently of this threshold.)
 */
export const NEBULA_RENDER_THRESHOLD = 0.1;

/**
 * v0.69.6 — Asteroid shape enumeration (single source of truth).
 *
 * Each named type is rendered by a distinct geometry builder in
 * `src/entities/asteroid.js` (spinning_top → icosphere with latitudinal
 * equatorial ridge like Bennu/Ryugu, cratered_potato → Capsule + real
 * carved crater geometry, rubble_pile → N-lobe contact pile like
 * Itokawa, elongated_potato → stretched icosphere like Eros,
 * craggy_rock → Icosphere + ridged displacement). The strings are the
 * canonical IDs persisted on `AsteroidSpec.shape`; the entity factory
 * translates them to integer shapeType values via `shapeToIndex`
 * in `src/world/chunks.js`.
 *
 * History: v0.69.5 dropped the legacy shapeType=3 'torus' (donut).
 * v0.71.5 (research-backed — Bennu/Ryugu/Itokawa/Eros spacecraft
 * imagery) replaced 'crystalline_shard' (looked like a crystal, not
 * an asteroid) with 'spinning_top', generalized 'contact_binary'
 * (2 lobes) to 'rubble_pile' (3–6 lobes, Itokawa-style), and added
 * 'elongated_potato' (Eros-style 1.6× stretch).
 * v0.82.0 added comet_nucleus, contact_binary and dwarf_planet, so the
 * enum has 8 entries (5 baked NASA bodies + 3 more for field variety).
 */
export const SHAPE_TYPES = Object.freeze({
  SPINNING_TOP: 'spinning_top',
  CRATERED_POTATO: 'cratered_potato',
  RUBBLE_PILE: 'rubble_pile',
  ELONGATED_POTATO: 'elongated_potato',
  CRAGGY_ROCK: 'craggy_rock',
  // v0.82.0 — three more real bodies, each with its own baked model:
  //   comet_nucleus → 67P/Churyumov-Gerasimenko (Rosetta)
  //   contact_binary → 4179 Toutatis (Goldstone radar)
  //   dwarf_planet  → Ceres (Dawn)
  COMET_NUCLEUS: 'comet_nucleus',
  CONTACT_BINARY: 'contact_binary',
  DWARF_PLANET: 'dwarf_planet',
});

/**
 * v0.69.6 — Per-shape-type distribution weights (percentages,
 * must sum to 100). See `pickShapeType` in `src/world/chunks.js`
 * for the cumulative-distribution sampler.
 *
 * v0.82.0 — Rebalanced for the 8-shape pool (the three new bodies take
 * a third of the field so the same silhouette does not come back within
 * a few seconds of flying):
 *   - spinning_top: 14% — Bennu
 *   - cratered_potato: 18% — Vesta
 *   - rubble_pile: 13% — Itokawa
 *   - elongated_potato: 13% — Eros
 *   - craggy_rock: 14% — Phobos
 *   - comet_nucleus: 9% — 67P
 *   - contact_binary: 10% — Toutatis
 *   - dwarf_planet: 9% — Ceres
 */
export const SHAPE_WEIGHTS = Object.freeze({
  spinning_top: 8,
  cratered_potato: 10,
  rubble_pile: 16,
  elongated_potato: 18,
  craggy_rock: 20,
  comet_nucleus: 12,
  contact_binary: 12,
  dwarf_planet: 4,
});

/**
 * v0.69.6 — Sum-validates `SHAPE_WEIGHTS` (must total 100).
 * Exported so tests can call it explicitly; the module-load
 * assertion in `src/world/chunks.js` also fails fast if a future
 * edit accidentally breaks the sum.
 *
 * @param {Record<string, number>} [w]  Defaults to SHAPE_WEIGHTS.
 * @returns {boolean}
 */
export function validateShapeWeights(w = SHAPE_WEIGHTS) {
  const sum = Object.values(w).reduce((a, b) => a + b, 0);
  return sum === 100;
}

// -----------------------------------------------------------------------
// v0.71.0 — Asteroid size tier SSOT (score + label)
// -----------------------------------------------------------------------

/**
 * v0.71.0 — Asteroid size tier integer enum.
 *
 * Used as the type for `AsteroidSpec.size` (see `src/world/types.js`).
 * The value comes from `sizeForRadius()`, never from the spawner directly,
 * so the tier always matches the real radius.
 *
 * v0.86.0 — the tiers only LABEL a radius (score table); the spawner uses
 * its own bands (`ASTEROID_SPAWN_BANDS`), because a tier can now own a
 * 100x-wide range (HUGE = 36..300u).
 *
 *   - 0 = LARGE   20 ..  36u  (7x..12x SHIP_RADIUS)
 *   - 1 = MEDIUM   9 ..  20u  (3x..7x)
 *   - 2 = SMALL    6 ..   9u  (2x..3x, the floor)
 *   - 3 = HUGE    36 .. 300u  (12x..100x, the landmark tier)
 */
export const ASTEROID_SIZE = Object.freeze({
  LARGE: 0,
  MEDIUM: 1,
  SMALL: 2,
  HUGE: 3,
});

/**
 * v0.85.0 — Floor of each size tier's radius band (the `sizeForRadius`
 * thresholds read these values, so the table and the tiers cannot drift).
 */
export const ASTEROID_RADIUS_BY_SIZE = Object.freeze({
  0: 20,  // LARGE  (band floor)
  1: 9,   // MEDIUM (band floor)
  2: 6,   // SMALL  (band floor = 2x ship = MIN_ASTEROID_RADIUS)
  3: 36,  // HUGE   (band floor)
});

/**
 * v0.85.0 — Ceiling (exclusive) of each size tier's radius band.
 *
 * v0.86.0 — HUGE goes to 300u: the user asked for "Maximum auf das 100
 * fache" (100x the 3u ship). A 300u body is 600u across — three chunks
 * wide — and reads as a small moon you fly around, not as a rock.
 */
export const ASTEROID_MAX_RADIUS_BY_SIZE = Object.freeze({
  0: 36,    // LARGE  -> HUGE handover
  1: 20,    // MEDIUM -> LARGE handover
  2: 9,     // SMALL  -> MEDIUM handover
  3: 30000, // HUGE tops out at 100x the v0.86.0 ceiling (v0.90.0)
});

/**
 * v0.90.0 — Biggest radius any body can have: 30 000u = 100 x the old
 * 300u ceiling (10 000 x the 3u ship). The spatial hash cell size in
 * `src/main.js` derives from this.
 */
export const MAX_ASTEROID_RADIUS = 30000;

/**
 * v0.84.0 — Smallest radius an asteroid can have (2x SHIP_RADIUS = 6u).
 *
 * The user's rule: fragments stop halving at about twice the player ship
 * and are destroyed for good on the next hit. Nothing in the game — not
 * the generator, not a split — may create a body below this radius; the
 * collision and render layers read the same number.
 */
export const MIN_ASTEROID_RADIUS = 6;

/**
 * v0.84.0 — One hit halves the radius (classic Asteroids), it does not
 * shrink it by a ratio tuned for looks.
 */
export const SPLIT_CHILD_RADIUS_RATIO = 0.5;

/**
 * v0.84.0 — A body only splits while its halves would still be at least
 * MIN_ASTEROID_RADIUS. Below this radius the hit destroys it instead.
 */
export const SPLIT_MIN_PARENT_RADIUS = MIN_ASTEROID_RADIUS / SPLIT_CHILD_RADIUS_RATIO;

// -----------------------------------------------------------------------
// v0.86.0 — Field structure: clusters, bunches and empty space
// -----------------------------------------------------------------------
//
// The user: "Momentan sieht das Feld viel zu gleichmäßig aus. In Real gibt's
// Cluster. Leere. Asteroiden bunches." A smooth density field spreads the
// bodies evenly; a real field is clumpy. The spawn gate is therefore built
// from THREE noise scales multiplied together:
//
//   cloud  (period ~1100u) — does this region hold rocks at all? ~40 % of
//                            the plane is below the cut and stays empty.
//   bunch  (period ~240u)  — inside a cloud, tight groups with gaps between
//                            them, so a cloud is not a smooth blob.
//   grain  (period ~60u)   — breaks the bunch edges into a ragged shape.
//
// A body's acceptance rate is `classFill x occupancy(x, z)`; occupancy is
// the product, so dense bunch centres hold many bodies and cloud edges hold
// a sparse dusting.

/** Cloud scale (1/units). Lower = bigger clouds. */
export const ASTEROID_CLUSTER_SCALE = 0.0009;
/** Bunch scale (1/units) inside a cloud. */
export const ASTEROID_BUNCH_SCALE = 0.0042;
/** Grain scale (1/units) that roughens the bunch edges. */
export const ASTEROID_GRAIN_SCALE = 0.016;
/** Cloud noise below this value is empty space (0..1 scale). */
export const ASTEROID_CLOUD_CUT = 0.40;
/** Softness of the cloud edge (0..1 scale). */
export const ASTEROID_CLOUD_SOFT = 0.2;
/** Bunch noise below this value holds only a thin dusting. */
export const ASTEROID_BUNCH_CUT = 0.55;
/** Softness of the bunch edge. */
export const ASTEROID_BUNCH_SOFT = 0.22;
/** Occupancy at a cloud edge / outside a bunch. */
export const ASTEROID_BUNCH_FLOOR = 0.34;
/** Extra occupancy at a bunch centre. */
export const ASTEROID_BUNCH_GAIN = 2.1;

/**
 * v0.86.0 — Minimum free space between two asteroid SURFACES, in units.
 *
 * v0.85.0 used 2u (they nearly touched). The user wants more space between
 * the rocks, so a pair now keeps 6u of vacuum even at the densest bunch.
 */
export const ASTEROID_GAP = 6;

/**
 * v0.86.0 — Empty sphere around the world origin (the player's spawn
 * point): the ship never starts inside a landmark rock.
 *
 * This is the HARD floor and it stays as it is (v0.87.0 keeps the
 * guarantee and widens it, never narrows it).
 */
export const SPAWN_CLEAR_RADIUS = 80;

/**
 * v0.87.0 — Surface distance around the origin that stays completely
 * empty: the player spawns INSIDE a void of the field, not 80u in front
 * of a wall of rock.
 *
 * v0.86.0 measured 42 bodies within 400u of the origin and the nearest
 * surface at 85u: the clusters reached into the start bubble. The spawn
 * gate now multiplies the site acceptance by a smooth void factor
 * (`spawnVoidFactor` in chunks.js), so nothing is placed within this
 * surface radius and the field ramps back up over SPAWN_VOID_FADE.
 */
export const SPAWN_VOID_RADIUS = 400;

/**
 * v0.87.0 — Width of the soft rim of the spawn void, in units. Occupancy
 * goes from 0 at SPAWN_VOID_RADIUS to full at SPAWN_VOID_RADIUS + this.
 * A soft rim (instead of a hard circle) keeps the void from reading as a
 * cut-out disc in the field.
 */
export const SPAWN_VOID_FADE = 300;

/**
 * v0.87.0 — Distance fade for asteroid entities (visual layer).
 *
 * A body at or beyond ASTEROID_FADE_START_DISTANCE from the camera starts
 * to shrink linearly (smoothstep) and reaches zero size at
 * ASTEROID_FADE_END_DISTANCE. Bodies enter and leave the streaming bubble
 * at exactly that distance, so a 100..300u rock can no longer blink into
 * or out of view: it grows in from nothing, far out in the fog.
 *
 * Invariant (guarded at module load below): the fade must be complete by
 * the nearest possible bubble edge, `BUBBLE_RADIUS_CHUNKS * CHUNK_SIZE`.
 */
export const ASTEROID_FADE_START_DISTANCE = 600;
/** Distance at which a body is fully faded out (= nearest bubble edge). */
export const ASTEROID_FADE_END_DISTANCE = BUBBLE_RADIUS_CHUNKS * CHUNK_SIZE;

// v0.87.0 — the fade is only invisible if it ends at or before the bubble
// edge. Raise the bubble or lower the fade if this ever breaks.
if (ASTEROID_FADE_END_DISTANCE > BUBBLE_RADIUS_CHUNKS * CHUNK_SIZE) {
  throw new Error('ASTEROID_FADE_END_DISTANCE must not exceed the nearest bubble edge');
}
if (!(ASTEROID_FADE_START_DISTANCE < ASTEROID_FADE_END_DISTANCE)) {
  throw new Error('ASTEROID_FADE_START_DISTANCE must be smaller than ASTEROID_FADE_END_DISTANCE');
}

/**
 * v0.90.0 — Bodies the spawner aims at per 200u chunk, before the cluster
 * gate thins the field. Raised 5 -> 7 ("viel mehr Asteroiden").
 */
export const ASTEROID_SPAWN_TARGET_PER_CHUNK = 7;

/**
 * v0.90.0 — Size bands the spawner works with, smallest first.
 *
 * The user asked for a new scale: the very big ones 100x bigger than the
 * old 300u ceiling (30 000u radius = 10 000 x the 3u ship), with gradations
 * down to the current 6u floor and a realistic, small-heavy percentage
 * mix ("weniger grosse mehr mittlere noch mehr kleine"). The ladder is
 * geometric (~2.15x per step), so every size class between 6u and 30 000u
 * exists:
 *
 *    6..9u      58 %    chips — the bulk of the field
 *    9..16u     23.5 %
 *    16..30u    10 %
 *    30..60u     4.6 %
 *    60..140u    2.1 %
 *    140..300u   0.9 %  field boulders (the old 100x-ship ceiling)
 *    --- giant bands from here on (radius > 300u) ---
 *    300..650u   0.5 %
 *    650..1400u  0.25 %
 *    1400..3000u 0.1 %
 *    3000..6500u 0.035 %
 *    6500..14000u 0.012 %
 *    14000..30000u 0.003 %  skyline giants (100x the old ceiling)
 *
 * The first six bands are the FIELD bands: they are collected by
 * `generateChunk()` and streamed with the 9x9 chunk bubble. The last six
 * bands are GIANT bands: a 300u+ body can reach into the bubble while its
 * centre is thousands of units outside it, so they get their own lattice
 * placer + streaming layer (`collectGiantsNear` in chunks.js, field
 * streaming in `src/systems/asteroid-field.js`).
 *
 * `share` is the percentage of all generated bodies the band contributes
 * and must sum to 100. For the giant bands the share is informative: one
 * body per cell (pitch = 2.1 x max radius) caps how many of them can exist,
 * so their actual frequency is set by ASTEROID_GIANT_FILLS and printed by
 * `scripts/measure-field.mjs`.
 *
 * @type {ReadonlyArray<{minRadius:number,maxRadius:number,share:number,giant:boolean}>}
 */
export const ASTEROID_SPAWN_BANDS = Object.freeze([
  Object.freeze({ minRadius: 6, maxRadius: 9, share: 58, giant: false }),
  Object.freeze({ minRadius: 9, maxRadius: 16, share: 23.5, giant: false }),
  Object.freeze({ minRadius: 16, maxRadius: 30, share: 10, giant: false }),
  Object.freeze({ minRadius: 30, maxRadius: 60, share: 4.6, giant: false }),
  Object.freeze({ minRadius: 60, maxRadius: 140, share: 2.1, giant: false }),
  Object.freeze({ minRadius: 140, maxRadius: 300, share: 0.9, giant: false }),
  Object.freeze({ minRadius: 300, maxRadius: 650, share: 0.5, giant: true }),
  Object.freeze({ minRadius: 650, maxRadius: 1400, share: 0.25, giant: true }),
  Object.freeze({ minRadius: 1400, maxRadius: 3000, share: 0.1, giant: true }),
  Object.freeze({ minRadius: 3000, maxRadius: 6500, share: 0.035, giant: true }),
  Object.freeze({ minRadius: 6500, maxRadius: 14000, share: 0.012, giant: true }),
  Object.freeze({ minRadius: 14000, maxRadius: 30000, share: 0.003, giant: true }),
]);

/**
 * v0.90.0 — Largest radius a chunk-streamed FIELD body can have: the old
 * 300u ceiling (100 x the 3u ship). Bodies above this are giants and are
 * streamed by `collectGiantsNear`, not by chunk membership.
 */
export const ASTEROID_FIELD_MAX_RADIUS = 300;

/** Border between the chunk field and the giant streaming layer. */
export const GIANT_MIN_RADIUS = ASTEROID_FIELD_MAX_RADIUS;

/**
 * v0.90.0 — Giant visibility fade (a fraction of the body's own radius).
 *
 * Giants ignore the scene fog (their material is cloned with `fog: false`)
 * so a 30 km rock can be seen as a skyline body from far away. The same
 * distance band drives BOTH the opacity fade and the streaming range, so
 * a giant never pops in or out:
 *
 *   d <= 3 x radius   full opacity
 *   d  = 6 x radius   opacity 0
 *   d <= 6.5 x radius streamed (0.5R of margin behind the opacity-0 edge)
 *
 * The streaming factor stays below the point where the angular size would
 * make the swap visible: at 6R a body still covers atan(1/6) ~ 9.5 deg
 * of sky, but its opacity is already 0 there.
 */
export const GIANT_FADE_INNER_FACTOR = 3;
export const GIANT_FADE_OUTER_FACTOR = 6;
export const GIANT_STREAM_FACTOR = 6.5;

/**
 * v0.90.0 — Per-cell acceptance for the giant bands (ordered like the six
 * giant bands: 300..650u ... 14000..30000u). Explicit instead of derived
 * from the per-chunk share: the giant lattices are so coarse (one cell per
 * 1 371u .. 63 006u) that the share formula would saturate every band at
 * 95 % and fill the sky with huge bodies. With these small rates only a
 * few giants are in view at once, and the huge ones stay rare landmarks.
 */
export const ASTEROID_GIANT_FILLS = Object.freeze([0.08, 0.05, 0.04, 0.03, 0.025, 0.02]);

/**
 * v0.86.0 — Sum-validates the spawn band shares (must total 100).
 * Same fail-fast contract as `validateShapeWeights`.
 *
 * @param {ReadonlyArray<{share:number}>} [bands]
 * @returns {boolean}
 */
export function validateSpawnShares(bands = ASTEROID_SPAWN_BANDS) {
  const sum = bands.reduce((a, b) => a + b.share, 0);
  return Math.abs(sum - 100) < 1e-9;
}

/** Mean of the cluster gate over the whole field (see the v0.86.0 block
 *  above). Turns "N bodies per chunk on average" into a per-site
 *  probability, so the average chunk really holds ~N bodies. */
const ASTEROID_OCCUPANCY_MEAN = 0.184;

/** How many candidates the spawner must draw per placed body.
 *  Two candidates of the same band that would overlap kill each other
 *  (the lower site hash wins), and the spawn bubble around the origin
 *  drops a few more, so roughly half of the accepted candidates never
 *  become a body. Measured with `node scripts/measure-field.mjs`; retune
 *  it if the bands or the cluster cut change a lot. */
const ASTEROID_CANDIDATE_GAIN = 2.6;

/** Extra lattice pitch beyond `2 x maxRadius` (no-overlap needs exactly
 *  2 x maxRadius plus the gap). */
const SPAWN_LATTICE_SLACK = 1.05;

/**
 * v0.85.0 — One spawn class per size band, ordered SMALL -> HUGE.
 *
 * The field is not one grid: each size band has its OWN square lattice in
 * absolute world space. A cell of pitch `P` may hold one body of that
 * band, and the body's data depends only on its cell + the system seed, so
 * chunk borders do not exist for the spawner and two chunks always agree
 * about a body.
 *
 * Spacing is enforced twice:
 *   - same band: of two overlapping candidates the one with the LOWER site
 *     hash wins (both sides compute the same pair), so at most one stays;
 *   - bigger band: a body that would touch an already placed bigger body is
 *     dropped (`r_a + r_b + ASTEROID_GAP`).
 *
 * v0.90.0 — `ASTEROID_SPAWN_CLASSES` holds the six FIELD bands (6..300u,
 * collected by `generateChunk`). The six GIANT bands (300..30 000u) live in
 * `ASTEROID_GIANT_CLASSES`: same lattice placer, but their body is streamed
 * by `collectGiantsNear` instead of by chunk membership, and their `fill`
 * comes from `ASTEROID_GIANT_FILLS` (see above). `bandIndex` is the index
 * in the full `ASTEROID_SPAWN_BANDS` table (0..11); it keys `hashSite`, so
 * every band has its own deterministic site stream.
 *
 * Pitch = 2.1 x band max radius, rounded up: the big bands are naturally
 * sparse, because a body cannot be packed next to another one.
 *
 * `fill` is the per-cell acceptance rate before the cluster gate; for the
 * field bands it is derived from the band share and
 * ASTEROID_SPAWN_TARGET_PER_CHUNK, so the size mix is retuned by editing
 * the shares above.
 *
 * @type {ReadonlyArray<Object>}
 */
const ALL_BANDS_WITH_CLASSES = ASTEROID_SPAWN_BANDS.map((band, bandIndex) => {
  const pitch = Math.ceil(2 * band.maxRadius * SPAWN_LATTICE_SLACK + ASTEROID_GAP);
  const cellsPerChunk = (CHUNK_SIZE / pitch) ** 2;
  if (!band.giant) {
    const share = band.share / 100;
    const fill = Math.min(
      0.95,
      (share * ASTEROID_SPAWN_TARGET_PER_CHUNK * ASTEROID_CANDIDATE_GAIN) /
        (cellsPerChunk * ASTEROID_OCCUPANCY_MEAN),
    );
    return Object.freeze({
      bandIndex,
      giant: false,
      minRadius: band.minRadius,
      maxRadius: band.maxRadius,
      share: band.share,
      pitch,
      cellsPerChunk,
      fill,
    });
  }
  const giantIdx = bandIndex - ASTEROID_SPAWN_BANDS.filter((b) => !b.giant).length;
  return Object.freeze({
    bandIndex,
    giant: true,
    minRadius: band.minRadius,
    maxRadius: band.maxRadius,
    share: band.share,
    pitch,
    cellsPerChunk,
    fill: ASTEROID_GIANT_FILLS[giantIdx],
  });
});

export const ASTEROID_SPAWN_CLASSES = Object.freeze(
  ALL_BANDS_WITH_CLASSES.filter((c) => !c.giant),
);

export const ASTEROID_GIANT_CLASSES = Object.freeze(
  ALL_BANDS_WITH_CLASSES.filter((c) => c.giant),
);

// v0.85.0 — geometric precondition: a cell must be wide enough to hold the
// biggest body of its class. If a future band edit breaks this, the
// no-overlap promise breaks with it — fail at module load instead of
// producing overlapping rocks in the result.
for (const cls of [...ASTEROID_SPAWN_CLASSES, ...ASTEROID_GIANT_CLASSES]) {
  if (cls.pitch < 2 * cls.maxRadius + ASTEROID_GAP) {
    throw new Error(
      `ASTEROID_SPAWN_CLASSES: pitch ${cls.pitch} is too small for a ${cls.maxRadius}u body`,
    );
  }
  if (!(cls.fill > 0 && cls.fill <= 0.95 + 1e-12)) {
    throw new Error(
      `ASTEROID_SPAWN_CLASSES: band ${cls.minRadius}..${cls.maxRadius}u has invalid fill ${cls.fill}`,
    );
  }
}

// v0.90.0 — the ladder must chain: giant bands continue where the field
// bands stop, and the top band is the promised 100x the old 300u ceiling.
if (ASTEROID_SPAWN_CLASSES[ASTEROID_SPAWN_CLASSES.length - 1].maxRadius !== ASTEROID_FIELD_MAX_RADIUS) {
  throw new Error('ASTEROID_SPAWN_CLASSES must end at ASTEROID_FIELD_MAX_RADIUS');
}
if (ASTEROID_GIANT_CLASSES[0].minRadius !== ASTEROID_FIELD_MAX_RADIUS) {
  throw new Error('ASTEROID_GIANT_CLASSES must start at ASTEROID_FIELD_MAX_RADIUS');
}
if (ASTEROID_GIANT_CLASSES[ASTEROID_GIANT_CLASSES.length - 1].maxRadius !== MAX_ASTEROID_RADIUS) {
  throw new Error('ASTEROID_GIANT_CLASSES must end at MAX_ASTEROID_RADIUS');
}

/**
 * v0.71.0 — Score table (mirrors `SCORE_BY_SIZE` in
 * `src/systems/collision.js` but lives in the data-model layer as
 * the SSOT for size-tier scoring values).
 *
 *   - 0 = LARGE:  20 pts (classic Asteroids convention)
 *   - 1 = MEDIUM: 50 pts
 *   - 2 = SMALL:  100 pts (small = high value, classic Asteroids)
 *   - 3 = HUGE:   200 pts (2x small reward for the apex kill)
 *
 * `SCORE_BY_SIZE` in collision.js re-exports this so existing UI
 * consumers stay backward-compatible.
 */
export const ASTEROID_SCORE_BY_SIZE = Object.freeze({
  0: 20,   // LARGE
  1: 50,   // MEDIUM
  2: 100,  // SMALL
  3: 200,  // HUGE (v0.71.0)
});
