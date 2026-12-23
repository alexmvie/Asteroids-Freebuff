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
 * v0.95.2 — 4 -> 8 (17x17 = 289 chunks). Why the jump: a chunk column is
 * added the instant the ship crosses a chunk border, and the closest
 * that new column can ever be is `BUBBLE_RADIUS_CHUNKS * CHUNK_SIZE`.
 * With R=4 that was 800u — the FogExp2(0.0018) still passes 12.6 % of
 * the light there. A body spawned at 800u therefore sat INSIDE the
 * visible range while its scale fade (600..800u) grew it from 0 to full:
 * rocks ballooned in from nothing like soap bubbles, and big ones
 * (100..300u, whose near edge is 300u closer) visibly popped. The fade
 * band never helped for that reason. At R=8 the added column is always
 * >= 1600u away (fog transmittance 0.001 %), and the fade band
 * (ASTEROID_FADE_*, measured on the SURFACE distance) sits at
 * 1100..1300u where the fog still hides it (<= 2 % light).
 */
export const BUBBLE_RADIUS_CHUNKS = 8;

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
 * v0.82.0 — Rebalanced for the 8-shape pool.
 * v0.92.0 — Rebalanced again for the user's "viel mehr Asteroiden, die
 * NICHT wie eine Kugel aussehen": the non-spherical archetypes (rubble
 * pile, elongated potato, craggy rock, comet nucleus, contact binary)
 * now take 78 % of the field, the three roundish bodies stay under a
 * quarter:
 *   - spinning_top: 8% — Bennu (peanut, roundish)
 *   - cratered_potato: 10% — Vesta (roundish)
 *   - rubble_pile: 16% — Itokawa (multi-lobe)
 *   - elongated_potato: 18% — Eros (stretched)
 *   - craggy_rock: 20% — Phobos (irregular)
 *   - comet_nucleus: 12% — 67P (bi-lobed)
 *   - contact_binary: 12% — Toutatis (contact pair)
 *   - dwarf_planet: 4% — Ceres (roundish, rare)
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
 * 1000x-wide range (HUGE = 36..30 000u, v0.92.0).
 *
 *   - 0 = LARGE   20 ..  36u  (7x..12x SHIP_RADIUS)
 *   - 1 = MEDIUM   9 ..  20u  (3x..7x)
 *   - 2 = SMALL    6 ..   9u  (2x..3x, the floor)
 *   - 3 = HUGE    36 .. 30 000u  (12x..10 000x, landmark to skyline giant)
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
  3: 30000, // HUGE tops out at 100x the v0.86.0 ceiling (v0.92.0)
});

/**
 * v0.92.0 — Biggest radius any body can have: 30 000u = 100 x the old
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
/**
 * Occupancy at a cloud edge / outside a bunch.
 * v0.92.0 — denser field: bunch floor 0.12 -> 0.34, gain 1.5 -> 2.1,
 * cloud cut 0.45 -> 0.40 ("viel mehr Asteroiden"). The cluster structure
 * (cloud / bunch / grain) is unchanged, the clouds simply hold more rock.
 */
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
 * v0.92.0 — Bodies the spawner aims at per 200u chunk, before the cluster
 * gate thins the field. Raised 5 -> 7 ("viel mehr Asteroiden").
 */
export const ASTEROID_SPAWN_TARGET_PER_CHUNK = 7;

/**
 * v0.92.0 — Size bands the spawner works with, smallest first.
 *
 * The user asked for a new scale: the very big ones 100x bigger than the
 * old 300u ceiling (30 000u radius = 10 000 x the 3u ship), with gradations
 * down to the current 6u floor and a realistic, small-heavy percentage
 * mix ("weniger grosse mehr mittlere noch mehr kleine"). The ladder is
 * geometric (~2.15x per step), so every size class between 6u and 30 000u
 * exists:
 *
 *    --- FIELD bands (chunk-streamed, 6..300u) ---
 *    6..9u      62.4 %  acceptance budget — chips, the bulk of the field
 *    9..16u     20.4 %
 *    16..30u    10 %
 *    30..60u     4.6 %
 *    60..140u    2.1 %
 *    140..300u   0.5 %  field boulders (the old 100x-ship ceiling)
 *
 *    --- GIANT bands (own streaming layer, 300..30 000u) ---
 *    300..650u      85.59 % of all giants
 *    650..1400u     11.58 %
 *    1400..3000u     2.02 %
 *    3000..6500u     0.54 %
 *    6500..14000u    0.19 %
 *    14000..30000u   0.08 %  skyline giants (100x the old ceiling)
 *
 * The first six bands are the FIELD bands: they are collected by
 * `generateChunk()` and streamed with the 9x9 chunk bubble. The last six
 * bands are GIANT bands: a 300u+ body can reach into the bubble while its
 * centre is thousands of units outside it, so they get their own lattice
 * placer + streaming layer (`collectGiantsNear` in chunks.js, field
 * streaming in `src/systems/asteroid-field.js`).
 *
 * TWO DIFFERENT PERCENTAGES — do not confuse them:
 *   - `share` (field bands only, the six values sum to 100): the DESIGN
 *     WEIGHT of the field band. `fill` is derived from it via the formula
 *     in ASTEROID_SPAWN_CLASSES. Because dense bands lose more candidates
 *     to the same-band hash rule and several fills cap at 0.95, the
 *     MEASURED field mix (25x25 chunks, 4 432 bodies, ~7.09 per chunk) is
 *     about 55.0 / 25.9 / 13.0 / 4.4 / 1.4 / 0.3 % — still strictly
 *     small-heavy, but not identical to the acceptance budgets.
 *   - `giantShare` (giant bands only, the six values sum to 100): the
 *     ACTUAL share of all giant bodies, computed from fill / pitch^2 of
 *     ASTEROID_GIANT_FILLS. Giant density is never derived from a target
 *     percentage: their lattices (pitch 1 371u..63 006u) are so coarse
 *     that a per-chunk share formula would saturate every band at 95 %.
 *
 * @type {ReadonlyArray<{minRadius:number,maxRadius:number,share?:number,giantShare?:number,giant:boolean}>}
 */
export const ASTEROID_SPAWN_BANDS = Object.freeze([
  Object.freeze({ minRadius: 6, maxRadius: 9, share: 62.4, giant: false }),
  Object.freeze({ minRadius: 9, maxRadius: 16, share: 20.4, giant: false }),
  Object.freeze({ minRadius: 16, maxRadius: 30, share: 10, giant: false }),
  Object.freeze({ minRadius: 30, maxRadius: 60, share: 4.6, giant: false }),
  Object.freeze({ minRadius: 60, maxRadius: 140, share: 2.1, giant: false }),
  Object.freeze({ minRadius: 140, maxRadius: 300, share: 0.5, giant: false }),
  Object.freeze({ minRadius: 300, maxRadius: 650, giantShare: 85.59, giant: true }),
  Object.freeze({ minRadius: 650, maxRadius: 1400, giantShare: 11.58, giant: true }),
  Object.freeze({ minRadius: 1400, maxRadius: 3000, giantShare: 2.02, giant: true }),
  Object.freeze({ minRadius: 3000, maxRadius: 6500, giantShare: 0.54, giant: true }),
  Object.freeze({ minRadius: 6500, maxRadius: 14000, giantShare: 0.19, giant: true }),
  Object.freeze({ minRadius: 14000, maxRadius: 30000, giantShare: 0.08, giant: true }),
]);

/**
 * v0.92.0 — Largest radius a chunk-streamed FIELD body can have: the old
 * 300u ceiling (100 x the 3u ship). Bodies above this are giants and are
 * streamed by `collectGiantsNear`, not by chunk membership.
 */
export const ASTEROID_FIELD_MAX_RADIUS = 300;

/**
 * v0.95.2 — Distance fade for chunk-streamed asteroid entities (visual
 * layer), measured on the SURFACE distance (camera-to-centre minus the
 * body radius — a 300u titan reaches 300u closer than its centre).
 *
 * The goal is a swap that happens where nothing can be seen:
 *   - a body enters the field when its chunk column is added, which is
 *     never closer than `BUBBLE_RADIUS_CHUNKS * CHUNK_SIZE` (1600u);
 *   - a body leaves when its chunk column is evicted, never closer than
 *     the same 1600u;
 *   - the fade brings the body to ZERO SIZE at ASTEROID_FADE_END_DISTANCE =
 *     1600u - ASTEROID_FIELD_MAX_RADIUS = 1300u of surface distance, so
 *     even the largest field body (300u) is at size 0 at the moment its
 *     column is added/removed;
 *   - the fade runs from 1100u to 1300u of SURFACE distance, where the
 *     FogExp2(0.0018) leaves only 1.9 % .. 0.5 % of the light. The body is
 *     invisible while its scale changes, so it can neither pop nor be
 *     seen to grow in like a soap bubble.
 *
 * v0.87.0 put the band at 600..800u with the bubble at R=4: bodies were
 * added at 800u — inside the fog-visible range — and inflated from 0 to
 * full size as the ship flew toward them (the user's "asteroids pop in,
 * some zoom in like a soap bubble" report).
 */
export const ASTEROID_FADE_END_DISTANCE = BUBBLE_RADIUS_CHUNKS * CHUNK_SIZE - ASTEROID_FIELD_MAX_RADIUS;
/** Surface distance below which a body is at full size. */
export const ASTEROID_FADE_START_DISTANCE = ASTEROID_FADE_END_DISTANCE - 200;

// The fade is only invisible if it ends at or before the point where even
// the largest field body's surface is that far from the ship at spawn.
if (ASTEROID_FADE_END_DISTANCE > BUBBLE_RADIUS_CHUNKS * CHUNK_SIZE - ASTEROID_FIELD_MAX_RADIUS) {
  throw new Error('ASTEROID_FADE_END_DISTANCE must not exceed the nearest bubble edge minus the largest field radius');
}
if (!(ASTEROID_FADE_START_DISTANCE < ASTEROID_FADE_END_DISTANCE)) {
  throw new Error('ASTEROID_FADE_START_DISTANCE must be smaller than ASTEROID_FADE_END_DISTANCE');
}

/**
 * v0.92.0 — Giant streaming range as a multiple of the body's own radius.
 *
 * v0.97.0 — giants are opaque and use the normal scene fog (like every
 * field rock). At 10.5R the nearest stream boundary is >= 3 150u away
 * (300u minimum giant radius), where FogExp2(0.0018) leaves < 1e-13 of the
 * light: a giant enters and leaves the stream completely fogged out, so it
 * never pops, and it emerges from the fog instead of fading as a dark
 * translucent ghost. The old opacity fade over 3R..10R and the fog-free
 * material are gone.
 */
export const GIANT_STREAM_FACTOR = 10.5;

/**
 * v0.92.0 — Per-cell acceptance for the giant bands (ordered like the six
 * giant bands: 300..650u ... 14000..30000u). Explicit instead of derived
 * from a target share: the giant lattices are so coarse (one cell per
 * 1 371u .. 63 006u) that a per-chunk share formula would saturate every
 * band at 95 % and fill the sky with huge bodies. With these rates the
 * giant count mix is 85.6 / 11.6 / 2.0 / 0.54 / 0.19 / 0.08 % (fill /
 * pitch^2, the `giantShare` column above) and a weighted giant of every
 * band is visible from the spawn point: the nearest 100x giant (18 225u
 * radius) sits 145 913u = 8.0R away, the next 23 067u giant at 9.5R.
 */
export const ASTEROID_GIANT_FILLS = Object.freeze([0.08, 0.05, 0.04, 0.05, 0.08, 0.16]);

/**
 * v0.86.0 — Sum-validates the FIELD band shares (must total 100).
 * Only the six field bands carry a `share` (the giant bands use
 * `giantShare`, validated separately below). Same fail-fast contract as
 * `validateShapeWeights`.
 *
 * @param {ReadonlyArray<{share?:number,giant?:boolean}>} [bands]
 * @returns {boolean}
 */
export function validateSpawnShares(bands = ASTEROID_SPAWN_BANDS) {
  const sum = bands
    .filter((b) => !b.giant)
    .reduce((a, b) => a + (b.share || 0), 0);
  return Math.abs(sum - 100) < 1e-9;
}

/** Mean of the cluster gate over the whole field (see the v0.86.0 block
 *  above). Turns "N bodies per chunk on average" into a per-site
 *  probability, so the average chunk really holds ~N bodies.
 *  v0.92.0 — re-measured after the denser bunch gate (bunch floor 0.34,
 *  gain 2.1, cloud cut 0.40): 0.184 -> 0.368. */
const ASTEROID_OCCUPANCY_MEAN = 0.368;

/** How many candidates the spawner must draw per placed body.
 *  Two candidates of the same band that would overlap kill each other
 *  (the lower site hash wins), and the spawn bubble around the origin
 *  drops a few more, so roughly half of the accepted candidates never
 *  become a body. Measured with `node scripts/measure-field.mjs`; retune
 *  it if the bands or the cluster cut change a lot.
 *  v0.92.0 — re-measured after the denser gate: 2.6 -> 5.2. */
const ASTEROID_CANDIDATE_GAIN = 5.2;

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
 * v0.92.0 — `ASTEROID_SPAWN_CLASSES` holds the six FIELD bands (6..300u,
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
      giantShare: null,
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
    share: null,
    giantShare: band.giantShare,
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

// v0.92.0 — fail fast if the percentage tables drift: the six FIELD shares
// must sum to 100 %, and the six GIANT density shares (fill / pitch^2,
// normalised) must sum to 100 % as well.
const fieldShareSum = ASTEROID_SPAWN_BANDS.filter((b) => !b.giant).reduce((a, b) => a + b.share, 0);
if (Math.abs(fieldShareSum - 100) > 1e-9) {
  throw new Error(`field band shares must sum to 100, got ${fieldShareSum}`);
}
const giantShareSum = ASTEROID_SPAWN_BANDS.filter((b) => b.giant).reduce((a, b) => a + b.giantShare, 0);
if (Math.abs(giantShareSum - 100) > 1e-6) {
  throw new Error(`giant density shares must sum to 100, got ${giantShareSum}`);
}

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

// v0.92.0 — the ladder must chain: giant bands continue where the field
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
