# 3D Asteroids → Elite — Design Spec

A living design document for the chunked asteroid-field foundation. This is the source of truth for the data model; code artifacts live alongside it in `src/world/`.

> **Project direction:** A 3D, open-space Asteroids MVP that doubles as the jumping-off point for an Elite-style game. The MVP flies on a 2D plane (XZ); the architecture is designed so 6DOF, hyperspace, and trading can be added without refactor.

---

## 1. Locked Constants

| Constant | Value | Notes |
|---|---|---|
| `CHUNK_SIZE` | `200` | World units per chunk side |
| `BUBBLE_RADIUS_CHUNKS` | `8` | 17×17 = 289 active chunks around ship; a new chunk column is always ≥ 1600u away (v0.95.3, was 4) |
| `STREAMING_MARGIN_CHUNKS` | `1` | Soft pre-load margin beyond the active bubble |
| `ASTEROID_SPAWN_TARGET_PER_CHUNK` | `7` | Bodies the spawner aims at per chunk (v0.92.0, was 5) |
| `ASTEROID_GAP` | `6` | Minimum free space between two asteroid surfaces (v0.86.0) |
| `SPAWN_CLEAR_RADIUS` | `80` | Hard floor: no rock surface closer than 80u to the origin |
| `SPAWN_VOID_RADIUS` / `_FADE` | `400` / `300` | The player spawns inside an empty zone; density ramps back up over the fade (v0.87.0) |
| `ASTEROID_FADE_START_DISTANCE` / `_END_DISTANCE` | `1100` / `1300` | SURFACE distance (camera-to-centre minus radius) at which a body goes from full size to zero; the band sits where the fog leaves < 2 % of the light and ends before any chunk column can be added/evicted (v0.95.3; `_END = BUBBLE_RADIUS_CHUNKS * CHUNK_SIZE − ASTEROID_FIELD_MAX_RADIUS`, guarded) |
| `MAX_ASTEROID_RADIUS` | `30000` | Biggest giant = 100 x the old 300u ceiling (v0.92.0) |
| `ASTEROID_FIELD_MAX_RADIUS` | `300` | Chunk-streamed field bodies top out here; above = giant streaming layer (v0.92.0) |
| `ASTEROID_SPAWN_BANDS` | 12 bands | Geometric ladder 6u..30 000u: field 6–9 / 9–16 / 16–30 / 30–60 / 60–140 / 140–300 (`share` design budgets 62.4 / 20.4 / 10 / 4.6 / 2.1 / 0.5, sum 100), giants 300–650 / 650–1400 / 1400–3000 / 3000–6500 / 6500–14000 / 14000–30000 (`giantShare` count split 85.59 / 11.58 / 2.02 / 0.54 / 0.19 / 0.08, sum 100) (v0.92.0) |
| `ASTEROID_GIANT_FILLS` | `[0.08, 0.05, 0.04, 0.05, 0.08, 0.16]` | Per-cell acceptance of the six giant bands (explicit; the share formula would saturate; `giantShare` = normalised fill / pitch²) (v0.92.0) |
| `GIANT_STREAM_FACTOR` | `10.5` | Giant streaming range (× radius). Giants are opaque + fogged like field rocks; at ≥ 3 150u fog leaves < 1e-13 of the light, so no fade/opacity is needed (v0.97.0; the v0.92.0 `GIANT_FADE_INNER/OUTER` opacity fade is removed) |
| `ASTEROID_CLOUD_CUT` / `BUNCH_CUT` | `0.40` / `0.55` | Cluster / bunch thresholds of the spawn gate (v0.92.0: cloud cut 0.45→0.40, bunch floor 0.12→0.34, gain 1.5→2.1) |
| `DENSITY_FLOOR` | `0.1` | Below this, chunk spawns 0 asteroids (voids) |
| `RECENTLY_EVICTED_TTL_S` | `10` | Soft cache TTL for fast re-entry |
| `MAX_ASTEROID_DRIFT` | `0.5` | u/s, ambient drift cap |
| `PLAY_PLANE_Y` | `0` | Reserved Y; unused in 2DOF MVP |
| `INITIAL_SYSTEM_SEED` | `0xA570E210` | Home-system asteroid seed (= `HOME_SYSTEM_SEED`, sector `0,0`); other systems derive a seed from `hashSystem(gx, gz)` (v0.96.0) |

Constants are exported from `src/world/constants.js` and consumed by the rest of the codebase.

---

## 2. Data Types (JSDoc)

Authoritative typedefs live in `src/world/types.js`. Quick reference:

```ts
type Vec3 = { x: number, y: number, z: number };
// v0.92.0 — the tiers only LABEL a radius (score table). The spawner works
// with its own bands (ASTEROID_SPAWN_BANDS), 12 geometric steps 6u..30 000u:
//   6..9 · 9..16 · 16..30 · 30..60 · 60..140 · 140..300   (field, chunks)
//   300..650 · 650..1400 · 1400..3000 · 3000..6500 · 6500..14000 · 14000..30000 (giants)
// Tier bands: SMALL 6..9 · MEDIUM 9..20 · LARGE 20..36 · HUGE 36..30 000
type AsteroidSize = 0 | 1 | 2 | 3;        // large, medium, small, huge

type ChunkId = { cx: number, cz: number, systemSeed: number };

type AsteroidSpec = {
  id: string;          // stable within the chunk, e.g. "12-7-3"
  position: Vec3;      // world space
  radius: number;
  size: AsteroidSize;
  axis: Vec3;          // unit rotation axis
  spin: number;        // rad/s
  velocity: Vec3;      // ambient drift
  seed: number;        // for procedural mesh variation
  shape?: string;      // one of SHAPE_TYPES (v0.79.0 also selects the
                       // real NASA model archetype; see SPEC §13)
};

// v0.79.0 — SHAPE_TYPES → model archetype (src/entities/asteroid-models.js):
//   spinning_top → Bennu · rubble_pile → Itokawa · elongated_potato → Eros
//   craggy_rock → Phobos · cratered_potato → Vesta
// v0.82.0 — three more real bodies (8 shapes total):
//   comet_nucleus → 67P · contact_binary → Toutatis · dwarf_planet → Ceres
// 3 variants x up to 4 LOD tiers (280 / 1100 / 4000 / 10000 tris, near tier
// at 10u). Every variant owns its material (own rolled albedo + own baked
// normal map), so the texture does not repeat per variant. Geometry +
// material are shared per (archetype, variant, LOD); only the transform
// (radius, stretch, tilt) is per asteroid, so `seed` stays the only source
// of per-asteroid variation.
// v0.84.0 — destruction ladder (src/world/chunk-constants.js):
//   MIN_ASTEROID_RADIUS      = 6   (2 × SHIP_RADIUS — nothing is smaller)
//   SPLIT_CHILD_RADIUS_RATIO = 0.5 (one hit halves the radius)
//   SPLIT_MIN_PARENT_RADIUS  = 12  (only bodies >= 12u can halve)
//   sizeForRadius(r)               (a half takes the tier of its radius)
// Chains: 60 → 30 → 15 → 7.5 → dust · 36 → 18 → 9 → dust · 20 → 10 → dust.
// `split()` returns [] below the floor, and the caller removes the body.
// v0.85.0 — the radius bands (6..9 / 9..20 / 20..36 / 36..60) keep every
// generated body above the 12u split threshold or exactly at the 6u floor, so
// the chain always ends on a real tier.
//
// v0.83.0 — the GLBs are WebP-textured and carry KHR_mesh_quantization
// (POSITION int16, NORMAL int8, TEXCOORD_0 uint16, all `normalized`), so the
// whole library is 4.8 MB instead of 17.6 MB. three r160 decodes that
// natively; `loadAsteroidModels()` fetches the eight files in parallel.

type Chunk = {
  id: ChunkId;
  asteroids: AsteroidSpec[];
  densityNoise: number;  // cached [0,1] at chunk center
  generated: boolean;
};

type World = {
  active: Map<string, Chunk>;        // key = "cx,cz"
  recentlyGone: Map<string, Chunk>;  // soft cache, TTL'd
  systemSeed: number;
};
```

---

## 3. Seed Strategy

The chunk's seed is a **pure function of `(cx, cz, systemSeed)`** — no global state, no `Math.random`.

```js
// FNV-1a style 32-bit mix; fast, deterministic.
function hashChunk(cx, cz, systemSeed) {
  let h = (systemSeed ^ 0x811c9dc5) >>> 0;
  h = Math.imul(h ^ (cx & 0xffff), 0x01000193) >>> 0;
  h = Math.imul(h ^ (cz & 0xffff), 0x01000193) >>> 0;
  return h >>> 0;
}
```

The seed feeds a **Mulberry32** PRNG to generate the asteroid list. Same input → identical output, on every run, on every machine.

---

## 4. Density Noise

2D simplex noise sampled at the chunk center, mapped to a spawn count.

```js
// Two octaves: large pockets (~600u) + smaller detail (~120u)
function densityAt(cx, cz, systemSeed) {
  const wx = (cx + 0.5) * CHUNK_SIZE;
  const wz = (cz + 0.5) * CHUNK_SIZE;
  const n1 = simplex2(wx * 0.0015, wz * 0.0015, systemSeed);
  const n2 = simplex2(wx * 0.008,   wz * 0.008,   systemSeed);
  return clamp01(0.5 * (n1 + 1) * 0.7 + 0.3 * (n2 + 1) * 0.3);
}
```

- Density normalized to `[0, 1]`.
- v0.85.0 — the density value is no longer a body COUNT. `densityFill()`
  maps it through a smoothstep between `ASTEROID_VOID_DENSITY` (0.18,
  empty space) and `ASTEROID_DENSE_DENSITY` (0.62, packed pocket), and that
  multiplier scales each lattice site's acceptance rate. Dense pockets hold
  more bodies, lanes stay empty.
- If `density < DENSITY_FLOOR` → the chunk generates nothing at all.
- `simplex2` is hand-rolled (~80 lines, MIT-style, no npm dep).

---

## 5. Chunk Generation (pure function)

v0.85.0 made the chunk COLLECT bodies instead of inventing them. v0.86.0
adds the structure: bodies sit on a lattice, and WHICH lattice cells hold a
body is decided by a cluster gate, so the field has voids, clusters and
bunches instead of an even sprinkle.

```js
// ASTEROID_SPAWN_CLASSES (src/world/chunk-constants.js)
//   band        share   pitch (= 2 x band max + gap)
//   6..9u        62%     25u
//   9..16u       22%     40u
//   16..30u      10%     69u
//   30..60u     4.5%    132u
//   60..140u    1.3%    300u
//  140..300u    0.2%    636u   <- titan, 100x the ship

function buildSite(classIdx, i, j) {           // pure, chunk-independent
  const cls = ASTEROID_SPAWN_CLASSES[classIdx];
  const rng = mulberry32(hashSite(classIdx, i, j, systemSeed));
  const radius = radiusInBand(rng(), cls.minRadius, cls.maxRadius); // u^1.7
  const x = (i + 0.5) * cls.pitch + jitter;    // jitter over the whole cell
  const z = (j + 0.5) * cls.pitch + jitter;
  if (rng() >= cls.fill * occupancy(x, z)) return null;   // cluster gate
  return { radius, position: { x, y: 0, z }, shape, axis, spin, velocity, seed };
}

// occupancy(x, z) = cloud * (BUNCH_FLOOR + BUNCH_GAIN * bunch)
//   cloud  ~1100u noise, cut at 0.45  -> ~37 % of the plane is empty
//   bunch  ~240u noise + ~60u grain   -> tight groups with gaps between
//   result 0 in empty space, up to ~1.6 at a bunch centre

function placedSite(classIdx, i, j) {          // + 4 rejection rules
  let body = buildSite(classIdx, i, j);
  if (body && insideSpawnBubble(body)) body = null;              // 80u hard floor
  if (body && losesToSibling(classIdx, i, j, body)) body = null; // same band
  if (body && touchesBigger(classIdx, body)) body = null;        // bigger band
  return body;
}

// v0.87.0 — the acceptance in buildSite also carries the spawn-void gate:
//   accept = min(0.95, fill * occupancy(x, z) * spawnVoidFactor(x, z, radius))
//   spawnVoidFactor = smooth01((surface - 400) / 300), surface = |p| - radius
// so the start area is a real clearing in the field, not an 80u corridor.

export function generateChunk(id) {
  // every lattice site whose centre falls inside the chunk's bounds
  // -> asteroids[]; same id -> identical chunk; a site is the same body
  //    no matter which chunk enumerated it.
}
```

**Why this shape.** Uniform random points inside one chunk overlap, and two
bodies near a chunk border can overlap too — no per-chunk check can see the
neighbouring chunk. The lattice fixes both: of two same-band candidates that
would overlap, the one with the LOWER site hash wins (both sides compute the
same pair, so exactly one survives), and a body never overlaps a placed body
of a bigger band (`r_a + r_b + ASTEROID_GAP`, now 6u of vacuum). The rules are
local (only cells within `radius + bandMaxRadius` are searched) and
deterministic, so chunk borders do not exist for the spawner.

**A band can only hold so much.** A band's cell pitch is twice its biggest
radius, so a fat share on a mid band fills every cell and the bodies line up
in a grid. That is why the shares lean on the chip band (62 %) and the big
bands stay rare.

**Result (measured, 9x9 bubble, `scripts/measure-field.mjs`).** 287 bodies,
0..15 per chunk (38 of 81 chunks empty), radii 6.00u..104.26u (median 8.55u),
mix 163 SMALL / 92 MEDIUM / 22 LARGE / 10 HUGE, smallest surface gap 6.19u,
63 % of the 100u cells empty, mean nearest surface 18.7u, **0 bodies inside the
spawn void** (nearest surface 433u), 22ms for 81 chunks.

---

## 6. Streaming Bubble & Lifecycle

```
ship position (x, z)
        │
        ▼
  shipChunk = (floor(x / CHUNK_SIZE), floor(z / CHUNK_SIZE))
  activeSet = all chunks with |Δcx| ≤ BUBBLE_RADIUS_CHUNKS, |Δcz| ≤ BUBBLE_RADIUS_CHUNKS
        │
        ├── for chunk in activeSet and not in world.active:
        │       create entity meshes from AsteroidSpec
        │       insert into spatial hash
        │
        └── for chunk in world.active and not in activeSet:
                remove entities, despawn meshes
                move to world.recentlyGone (TTL = RECENTLY_EVICTED_TTL_S, then drop)
```

- `updateStreamingBubble(world, shipChunk)` is the **only** side-effecting function in the world layer.
- Bubble updates each frame (or every N frames for perf), centered on `shipChunk`.
- Recently-evicted chunks stay around briefly so quick re-entry doesn't regen.

**v0.95.3 — no pop and no soap-bubble growth at the bubble edge.** A chunk
column is added the instant the ship crosses a chunk border (and evicted the
same way behind). With `BUBBLE_RADIUS_CHUNKS = 8` the new column is always
≥ 1600u away; splitting that into centre and surface distance:

1. the bubble is 17×17 (289 chunks) so add/evict happen at ≥ 1600u
   (FogExp2(0.0018) passes 0.001 % of the light there);
2. every field entity fades on its SURFACE distance `cameraDist − radius`
   from `ASTEROID_FADE_START_DISTANCE` (1100u, full size) to
   `ASTEROID_FADE_END_DISTANCE` (1300u, zero size, = 1600 − 300). The band
   sits where the fog leaves 1.9 % → 0.5 % of the light, so the scale change
   is invisible; the fade ends before a 300u titan's surface can reach a
   spawn/evict distance. A fully faded body sets `mesh.visible = false`
   (no zero-scale draw calls).

Why the old v0.87.0 setup failed: with R=4 a new column arrived only 800u
away (fog still passes 12.6 %), while the fade band was 600..800u — so the
body existed inside the visible range and inflated from 0 to full size as
the ship approached ("rocks pop in, some zoom in like a soap bubble"), and a
300u body's near edge was 300u closer still. Measured in the live game
(Playwright, ship at 200u/s, 15 s): adds now at 1599..2461u, removes at
1604..2483u, every scale change at surface ≥ 1085u (fog ≤ 2.2 %), 0
rendered frames of a fading body inside the fog-visible range, 0 console
errors. Collision and physics still use `spec.radius`, not the mesh scale.

---

## 7. Determinism Guarantees

- ❌ **No `Math.random()`** anywhere in chunk generation, asteroid splits, or AI targeting against field content.
- ❌ **No frame-counter or time-based seeding** — same world coord always produces the same chunk.
- ✅ **Split asteroids are transient**: if the player flies out and back, the original parent regenerates (children are lost). This is fine for MVP and a non-issue because splits only happen inside the active bubble.
- ⚠️ **Floating-point precision** at huge world coords is a known concern; for MVP it's fine (no player reaches 10⁶ units). For Elite, we'd add a "local space" origin-shift on system jump. **Documented as future-work.**

---

## 8. Performance Budget (rough)

- 81 active chunks × ~3.5 avg asteroids ≈ **290 asteroids** live (v0.87.0).
- Spatial hash lookups are O(1) per query → collision broad-phase is O(asteroids in nearby cells), trivially real-time.
- Chunk regen on first entry: ~50µs. Subsequent entries from `recentlyGone`: ~0µs.
- Allocations during gameplay: zero in steady state (use object pools for entities).

### 8.1 v0.76.0 — hot paths + measurement hook

Four code-level fixes plus one measurement hook. **No profiler run yet**, so these are correctness/robustness fixes, not a claimed speedup.

1. **`preserveDrawingBuffer` is opt-in.** `src/scene.js` enables it only when the URL has `?capture=1` or `?showcase` (`wantsCanvasCapture()`). It forces a drawing-buffer copy per frame and only the canvas-capture scripts need it — both now append the flag. Playwright's `page.screenshot()` captures the compositor output and does not need it.
2. **`spheresOverlap` no longer allocates per test.** The exported object-shaped function delegates to a private `overlapXYZ(ax, ay, az, ar, bx, by, bz, br)` that takes scalars. Every per-frame call site passes numbers. The O(n²) asteroid pair sweep used to build two `{x,y,z,r}` literals per tested pair (~90K objects/frame at ~300 asteroids).
3. **One spatial hash per frame, used by every query.** The asteroid↔asteroid pair pass joins the powerup/bullet/ship queries on the same hash (it was the last O(n²) sweep). Resolve-push staleness is bounded by cell size (16u) and only positions move, so the index mapping stays valid for the rest of the frame.
4. **Draw-call counter.** `renderer.info.autoReset = false` + one manual `renderer.info.reset()` per frame → `info.render.calls` totals the shadow pass, the SSAO chain and the main pass. Surfaced as the `DRAW CALLS` row in the debug HUD. Interpretation: draw-call bound → batch/instance the field; fill-rate bound → lower the pixel ratio.
5. `countSceneGeometry` (full scene traversal for the Verts/Tris rows) runs every 30 frames and caches its result.

### 8.2 v0.77.0 — adaptive render resolution + bounded shadow pass

#### Adaptive resolution

`src/systems/adaptive-resolution.js` owns the render scale;
`src/scene/resolution-constants.js` owns the numbers.

- The drawing buffer is `devicePixelRatio × scale`, capped at 2. The canvas keeps its CSS size, so the game always fills the window. The HTML HUD is not canvas content and never loses sharpness.
- The controller times its own `update()` calls. The render loop's `dt` is clamped to 1/30s and cannot measure frame time.
- Decision loop: a time-based window (`ADAPTIVE_SAMPLE_MS = 500ms`, at least 2 frames) → average frame time. Above `60fps × 1.25` step the scale down by 0.1; below `60fps × 0.92` need two consecutive windows to step up. Dead band + 800ms cooldown = no vsync oscillation. One outlier frame is clamped to 250ms; only gaps over 2000ms are discarded as a tab switch.
- Range `[0.5, 1.0]`. Floor = 25% of the base pixels.
- **Capture is exempt:** `?capture=1` and `?showcase` call `setFixedPixelRatio(2)` and disable the controller, so screenshots and recordings are sharp and reproducible. `wantsCanvasCapture()` also drives `preserveDrawingBuffer`.
- A scale change must re-sync the postprocessing chain: `ssao.syncResolution()` sets the composer pixel ratio and resizes the GTAO targets. Without it the SSAO chain would keep rendering at the boot resolution.
- Manual override for tuning: `window.RENDER_SCALE = 0.8` pins a scale, `= null` returns to automatic. Live state: `window.__perf.resolution`.

#### Bounded shadow pass

- `SHADOW_FRUSTUM_HALF_SIZE` 300 → 90: 600u × 600u → 180u × 180u. Same 2048² map now covers 180u, so texel density rises from ~3.4 to ~11.4 px/world-unit.
- `SHADOW_CAST_DISTANCE = 150`: asteroids further than that from the camera stop being shadow casters (`castShadow` flipped once per crossing in `asteroid.js`).
- `lighting.setShadowRange(halfSize)` changes the coverage at runtime (used by the A/B path).

#### Measurement tooling

- **`scripts/perf-compare.mjs`** — loads the same build three times (`?legacy=1`, no flag, `?capture=1`) at a fixed viewport and device pixel ratio, presses a key so every run sits at the same PLAYING spawn (the DEMO AI would move the camera and change the visible field), then reports median/min draw calls, drawn triangles, scene verts/tris, the chosen scale, the drawing-buffer size and fps. A second phase flips one lever at a time inside ONE page and measures that page's own `requestAnimationFrame` rate, which is the cleanest A/B a headless browser can give. `--no-ab` skips the second phase. Requires a running server (`npm run preview` or `npm run dev`).
- **`window.__perf`** — live snapshot, one object mutated in place (no per-frame allocation): `mode` (`adaptive` | `capture` | `legacy`), `state`, `drawCalls`, `drawnTris`, `sceneVerts`, `sceneTris`, `asteroids`, `resolution` (`scale`, `pixelRatio`, `basePixelRatio`, `width`, `height`, `pixels`, `avgFrameMs`, `reason`), `collisionMs`, `collisionMsAvg`, `collisionMsMax` (time inside `processCollisions()`, see 8.3).
- **Debug HUD rows** — `Draw calls` (added in v0.76.0), `Draw tris`, `Res scale`, `Pixels`. `Res scale` and `Pixels` sit high in the column so they stay visible without scrolling.
- **`?legacy=1`** — the A/B switch INSIDE the same build: fixed resolution (controller off, base pixel ratio), the old 600u shadow box (`SHADOW_LEGACY_FRUSTUM_HALF_SIZE`) and every asteroid casting again (`setAsteroidShadowCastDistance(Infinity)`). Nothing else changes, so before/after numbers come from one artifact.

#### Measurement (v0.77.0, headless Chromium, 1280×800 @ deviceScaleFactor 2, PLAYING at spawn, same build)

| run | draw calls (median/min) | drawn tris | scene verts | scale | drawing buffer | fps |
|---|---|---|---|---|---|---|
| `?legacy=1` (pre-v0.77 behaviour) | 82 / 79 | 61,479 | 902,971 | 1.00 | 2560×1600 (4.10M px) | 2.1 |
| adaptive (new) | 136 / 74 | 61,387 | 902,921 | 0.50 | 1280×800 (1.02M px) | 2.1 |
| `?capture=1` | 83 / 80 | 61,707 | 902,971 | 1.00 (fixed) | 2560×1600 | 2.0 |

Same-page lever A/B (one page, one variable at a time, in-page `requestAnimationFrame` rate):

| lever | pixels | fps |
|---|---|---|
| scale 1.00 | 4,096,000 | 7.4 |
| scale 0.50 | 1,024,000 | 11.1 (+50%) |

**Result — honest:** the resolution lever works (4× fewer pixels, +50% frame rate on the software rasterizer). The shadow-frustum lever does **not** measurably reduce draw calls: 82 calls at range 300 with 469 casters vs 81 calls at range 90 with 15 casters, and disabling `shadowMap` entirely saves only 1–2 draw calls. three.js already bounds the caster pass by the main camera's visible list plus its own frustum, so the caster pass is ~1–3 draws in this sparse field; the visible shadow cost is per-fragment shadow-map sampling, which a smaller frustum cannot reduce (disabling shadows entirely did lift fps by 25–48%). The frustum change is kept for texel density and to bound the shadow volume in denser scenes, not as a speed win. Headless fps is SwiftShader (software), so absolute fps is not representative of a real GPU.

### 8.3 v0.80.0 — collision matrix and physical response

Every moving body now collides with every other body that can physically touch it, and every hit has a consequence. "Consequence" means a momentum exchange first, a damage event second — not "delete one of them".

#### Matrix

| pair | detection | response |
|---|---|---|
| bullet ↔ asteroid | `findBulletHits` (v0.93.0: camera-wedge vs bounding sphere, then camera-wedge vs mesh triangles; legacy sphere/swept fallback) | bullet despawns, asteroid splits, score + power-up drop |
| bullet ↔ ship | `findBulletShipHits` (both pools vs all ships; v0.94.1: a bullet never hits its `owner`, and the hidden player hull is not a target in DEMO) | bullet despawns, hull damage (shield-aware), pirate −1 HP |
| asteroid ↔ asteroid | `findAsteroidPairs` (hash) | mass-weighted separation + elastic bounce, restitution 0.5 |
| ship ↔ asteroid | `findShipAsteroidHits` (hash) | mass-weighted separation + two-body impulse (mass = r³, restitution 0.35); unshielded hull destroyed on contact, shielded hull bounces only (v0.89.0) |
| ship ↔ ship | `findShipPairs` (hash) | mass-weighted separation + momentum exchange (restitution 0.6), ram damage to both hulls |
| laser ↔ asteroid | `laser.getPendingHits()` (accumulated over the pulse) | asteroid destroyed, score |
| laser ↔ ship | `findLaserShipHits` (beam capsule vs hull sphere) | once per pulse per hull: player damage or pirate −1 HP |
| asteroid ↔ power-up | `findAsteroidPowerupIndex` (hash) | pickup pushed out + velocity kick (decays at `POWERUP_PUSH_DRAG`) |
| ship ↔ power-up | power-up system pickup check | buff applied |

Not modelled on purpose: bullet ↔ bullet, bullet ↔ power-up, beam ↔ power-up.

#### Broad-phase fix (important)

`createSpatialHash().insert()` used to accept only `entity.position`. Asteroid entities expose `getPosition()` (the position lives on the mesh), so the asteroid hash indexed **nothing** and every hash-backed query returned an empty candidate set. `insert()` now accepts both shapes. Consequence measured in DEMO: 0 → 28 AI kills in 18 s.

#### Constants (`src/systems/collision.js`)

| constant | value | meaning |
|---|---|---|
| `SHIP_RADIUS` | 3.0 | hull collision sphere |
| `BULLET_RADIUS` | 0.15 | bullet collision sphere |
| `SHIP_SHIP_RESTITUTION` | 0.6 | bounciness of a ship ↔ ship hit |
| `SHIP_ASTEROID_RESTITUTION` | 0.35 | bounciness of the shielded ship ↔ rock bounce |
| `IMPACT_DAMAGE_PER_SPEED` | 0.22 | ship ↔ ship ram damage per u/s of closing speed (v0.82.1, was 0.55) |
| `IMPACT_DAMAGE_MIN` / `IMPACT_DAMAGE_MAX` | 6 / 30 | damage clamp (a graze cannot kill, a full ram cannot overkill) |
| `RAM_DAMAGE_MIN_SPEED` | 25 u/s | slower rams bounce but do not damage |
| `SHIP_IMPACT_COOLDOWN_S` (`src/main.js`) | 0.35 s | per-hull contact-damage throttle (push runs every frame) |

#### Behaviour changes

- Ships are solid: player ↔ pirate, pirate ↔ pirate and pirate ↔ rock all separate and exchange momentum. Pirate ↔ pirate is bump-only (no damage) so ramming is not a free kill; the demo NPC is bump-only (it has no HP model).
- v0.89.0 — **rock contact is lethal to an unshielded hull.** The player ship is destroyed on contact (GAME_OVER, respawn with the spawn shield) and a pirate is killed on contact. Only a shielded hull survives, and then the mass-weighted bounce is the whole response (no damage, no reset). The earlier `impactDamage` curve now applies to ship ↔ ship rams only.
- The laser cuts ships. One hit per `fire()` pulse per hull, firer excluded.
- Damage from bullets, rams and beams goes through one `applyPlayerDamage()` in `src/main.js`, so the hull/shield multipliers and the GAME_OVER transition exist once.

#### Live check + tuning (v0.82.1)

Measured in the running game (headless Chromium against the dev server, PLAYING, hull 100, regen 5/s), by parking a rock / a pirate ahead of the hull and driving into it at a set speed:

| test | result |
|---|---|
| ram a rock (r = 5.03) at 150 u/s | energy 100 → 70 (the 30 cap), hull velocity −150 → **+16 u/s** (bounce), rock shoved to 33.6 u/s, gap opens to 55 u in 2 s, **one** damage event only |
| ram the same rock at 80 u/s | energy 100 → 84 (16 damage) |
| ram a pirate at 150 u/s | pirate HP 3 → 2, player −30, pirate shoved to 114 u/s |
| laser pulse on a pirate | HP 3 → 2 per pulse across 2 pulses — one hit per pulse, not per frame |
| collision cost, 296 asteroids | mean **0.39 ms**, p50 0.40 ms, p95 0.50 ms, worst 1.6 ms per frame (headless frame 18.6 ms) |

The first pass shipped 0.55 per u/s with a 60 cap: a full-speed rock ram took 60% of the hull and an 80 u/s arrival took 44, so two rocks ended a run. 0.22 with a 30 cap makes a full-speed ram cost 30% (three rams kill) and a cruise-speed hit cost ~16. The bounce and the mass asymmetry were correct before the tuning and are unchanged.

The collision cost is published per frame as `window.__perf.collisionMs` (last frame), `collisionMsAvg` (EMA, α = 0.05) and `collisionMsMax` (worst since boot).

#### v0.98.0 — the player respawns where the hull was lost

`triggerPlayerDeath()` stores the ship position in `respawnPosition` and
resets the hull in place (`ship.reset(respawnPosition)` → full energy,
zero velocity/yaw, spawn shield) instead of at `{0,0,0}`. The restart
from GAME_OVER (`resetRunState()`) uses the same `respawnPosition` and no
longer calls `navigation.resetTo(HOME_SYSTEM)` / `applySystem`, so a
death in another star system keeps the player in that system. Score,
bullets, power-ups and particles are still cleared on restart. First
spawn is still the origin (`respawnPosition` starts as `{0,0,0}`).

#### v0.89.0 — rim-accurate shots and lethal rock contact

**Edge shots missed because the model could stick out of its own hit sphere.** `pickAsteroidVariant` stretched the unit-radius model by up to `SCALE_JITTER` = ±7 % per axis (`sx, sy, sz` in 0.93..1.07), so the silhouette reached 1.07 × `spec.radius` while every collision test (bullet, laser, ship, rock↔rock) used the sphere of `spec.radius`. The outer stretch band was a no-hit zone. The three stretch axes are now normalised by their maximum: the longest axis equals exactly 1, so the farthest vertex sits at `spec.radius` and every rendered point is inside the hit sphere. The body keeps its non-uniform stretch (the shortest axis is ~0.87 × `radius`), only the overall size no longer overshoots.

**Second part of the same change** — `resolveShipAsteroidImpact` now separates BOTH bodies by mass (`radius³`): the ship takes `massRock / totalMass` of the overlap, the rock takes `massShip / totalMass` at its live `getPosition()` position. Momentum along the contact normal is conserved (two-body impulse, restitution 0.35). The game rule in `src/main.js` changed from an impact-damage roll to:

| hull | rock contact |
|---|---|
| player, no shield | ship destroyed → `destroyPlayerShip()` → GAME_OVER, hull reset at spawn (spawn shield 5 s) |
| player, shield active | bounce only — no damage, no reset; mass + velocity vectors decide the new velocity |
| pirate (never shielded) | destroyed (`killPirate`) |
| demo NPC (no HP model) | bump + bounce only |

**Verified:** the jitter pin walks 400 seeds (longest axis 1, each group scale ≤ `spec.radius`); the physics pins check mass-weighted separation, the exact split (ship r 3 vs rock r 5 → 125/152 and 27/152 of the overlap) and momentum conservation. Live headless run (305 library asteroids, 0 console errors): the largest visual/collision radius ratio in the field is **1.000** (0 of 305 over 1.0); a bullet passing 0.99 × r from the centre of an r = 12.645 rock counts as a hit (rock destroyed, score +50); an unshielded 90 u/s ram → GAME_OVER, hull reset at origin with the spawn shield, rock shoved 0.29 u and +1.26 u/s (theory mS/(mS+mR)·(1+e)·v = 1.35 u/s before drag); a shielded 80 u/s ram → still PLAYING, energy 100, hull rebounds to −16.9 u/s and the rock is pushed to +1.33 u/s (theory 1.42 before drag), gap opens to 21 u; a frozen pirate placed into a rock → dead (HP 0).

#### v0.93.0 — two-stage screen-accurate bullet collision (bounding sphere → mesh vectors)

**The remaining rim misses were perspective, not stretch.** v0.89.0 put every rendered vertex inside the `spec.radius` sphere, but the camera sits above the play plane (`FOLLOW_HEIGHT = 7`) and looks down. A rock's rendered silhouette is the projection of its 3D mesh along the camera rays onto the play plane, and that projection is larger than the plane's cross-section: a tall rock bulges toward the camera. A bullet at the visible rim could therefore be outside the sphere (or outside the mesh's `y = 0` cross-section) and pass through the picture with no hit.

`findBulletHits` now takes `camera` and runs the textbook two-stage query for every asteroid entity that exposes `hitTestBulletPath`:

1. **Broad-phase — bounding sphere.** `cameraWedgeHitsSphere`: the infinite wedge of camera rays through the bullet's swept segment against the asteroid's mesh bounding sphere (`getHitRadius()`, which is `spec.radius * 1.02` for the unit-normalised library models and the measured geometry bound for procedural shapes).
2. **Narrow-phase — mesh vectors.** `hitTestBulletPath` transforms the camera and the bullet segment into the active LOD mesh's local space (an affine map preserves the wedge) and calls `cameraWedgeIntersectsMesh`: every triangle that crosses the camera plane (camera, previous bullet position, current bullet position) inside the cone spanned by the two ray directions counts as a hit. A stationary bullet (or motion along the view ray) uses an infinite ray/triangle test instead.

The wedge is extended infinitely along the rays, so a rock in front of or behind the bullet along the same screen ray counts — exactly what the player sees. The spatial hash is skipped on this path because the visible silhouette can reach far behind the rock's centre. Entities without `hitTestBulletPath` (test mocks, non-asteroid bodies) keep the previous sphere/swept test. Geometry caches are lazy per `BufferGeometry` (flat 9-float triangle soup) and shared across the field for library geometries. The camera passed from `src/main.js` is the previous frame's position (the camera updates later in `tick`).

**Verified live** (headless Chromium against the dev server, PLAYING, 490 asteroids, 0 console errors): a rock of radius 24.81 was placed 45 u ahead of the ship; a mesh triangle projected from the camera onto the play plane at **1.411 × radius** from the centre (a point the sphere test rejects) was fired at with a player bullet → the rock broke into two halves (490 → 491 entities). Unit pins cover the wedge/sphere rim case, crossing vs non-crossing triangles, the ray test, the camera path through `findBulletHits`, and a procedural asteroid's own `hitTestBulletPath` on a triangle projected outside its sphere.

#### v0.94.1 — the shooter is never a hit target for its own bullet

**Symptom:** the player could not shoot — every Space press produced no flying bullet and cost 25 hull.

**Cause:** every weapon spawns the bullet at the shooter's centre (`origin: ship.position`), and `bullets.update(dt)` moves it before `processCollisions()` runs in the same frame. `findBulletShipHits` then swept the bullet from `current − velocity · dt` (= the muzzle, inside the shooter's 2 u ship radius) to the current position, so the player's own bullet hit the player ship on its first frame: it despawned, emitted a hit explosion and applied `BULLET_SHIP_DAMAGE`. The AI pools had the same problem: every AI bullet self-hit its firer and vanished at the muzzle (the shooter was not the player and not a pirate, so it was silently dropped). This became visible now because the v0.80.0 spatial-hash change made ships real hash entries.

**Fix:**
- `createBulletPool().fire({ ..., owner })` stores the firing ship on the bullet (`b.owner`); `despawn`, lifetime expiry and `dispose` clear it. `playerWeapon` passes `owner: ship`, the AI fire path (`src/entities/ai.js` → `aiWeapon`) passes `owner: ship`.
- `findBulletShipHits` skips the owner in both paths (spatial hash and O(N²)): a bullet never hits the ship that fired it. Other ships are still valid targets (player bullets hit pirates, pirate bullets hit the player and other pirates, the demo NPC's bullets hit pirates/rocks).
- In `src/main.js` the bullet↔ship target list excludes the hidden player hull in DEMO (it is only a target in PLAYING), so an attract-screen pirate shot cannot drain or kill the idle hull at the origin.

**Verified:** `npm test` **845/845** green (new pins: owner skipped in both `findBulletShipHits` paths while another ship is still hit; pool stores the owner and clears it on despawn/expiry), `npm run build` clean. Live (headless Chromium with GPU, 0 console errors): PLAYING, Space in clear space → the bullet flies out to z = −277 u with `owner === ship` and the hull stays at 100; rock r = 7.09 placed 45 u ahead → one Space shot destroyed it (score 100, rock removed); DEMO → AI bullets now fly and destroy rocks (score 200 → 8 020 in 9 s), state stays DEMO, hidden player hull stays at 100.

---

## 9. Space System, Galaxy and Hyperjump (v0.96.0)

**Model.** The galaxy is an unbounded integer grid of sectors `(gx, gz)`.
Every sector holds exactly one star system, fully determined by its
coordinates, so the player is always inside some system. Flying inside a
system is unlimited: the chunk field streams forever around the ship (no
system boundary). Hyperjump is the only way to change systems.

**Layers.**

| Layer | File | Responsibility |
|---|---|---|
| Galaxy constants | `src/world/galaxy-constants.js` | Home system, type weights, colour palettes, body placement bands, labels |
| Galaxy data (pure) | `src/world/galaxy.js` | `getSystem(gx, gz)` → `{ id, gx, gz, seed, name, type, star, bodies, hasStation }`; `getJumpTargets(from, range)` → 8 neighbours; `hashSystem(gx, gz)`; `minBodySurfaceDistance` |
| Navigation | `src/systems/galaxy-navigation.js` | Current system + `jumpTo` (only neighbours, throws outside range) + `resetTo` (unconditional, game restart) |
| Celestial renderer | `src/systems/celestial-bodies.js` | Builds meshes for the current system's bodies; recolours the star rig; spins planets; pulses black hole / magnetar |
| Star map UI | `src/ui/star-map.js` | Bottom-left system chip + modal star map with the 8 jump targets |
| Wiring | `src/main.js` | `applySystem()`, `requestHyperjump()`, `J` key, reset to home on GAME_OVER restart |

**Determinism.** Sector `(0, 0)` is the home system **Kestrel**: pinned to
`INITIAL_SYSTEM_SEED` and `hasStation = true` (the Kestrel Deep station
lives only here). Every other sector derives `seed = hashSystem(gx, gz)`
(never equal to the home seed) and generates its name, archetype, star
colour and bodies from a `mulberry32(seed)` stream.

**System types** (weights 52 / 22 / 13 / 13 %, guarded to sum 100):

| Type | Bodies | Star rig |
|---|---|---|
| `planetary` | 2–4 planets (radius 1 500–5 200 u, 18 000–80 000 u out, ~28 % with rings) | star palette white → orange → blue-white |
| `asteroid_belt` | 1–2 rocky bodies (900–2 600 u) | orange/yellow |
| `black_hole` | 1 black hole (5 200–7 800 u, tilted orange accretion disc) + optional planet | sun mesh hidden (`setStarVisual({ visible: false })`) |
| `magnetar` | 1 magnetar (1 600–3 000 u, pulsing beams + glow, optional rocky planet) | cyan-white |

Bodies are static far landmarks on the play plane (`fog: false`).
Planet textures are procedural 1024×512 equirect maps shaded per pixel from
seamless 3D value-noise FBM on the sphere direction (v0.97.0): gas giants
(radius ≥ 3 000u) get turbulent latitude bands + storm ovals + dark belts,
rocky bodies get continents, fine crater mottling and polar caps (canvas
tone range ~38–216, mean ~130–152). Material: `map` + `emissiveMap`,
`color 0xb8b8b8`, `emissiveIntensity 0.48`, `roughness 0.92` — the texture
carries the albedo range and the base colour keeps ACES from blowing the
lit side out; the emissive lift keeps the night side readable. Every body keeps a surface
at least `BODY_MIN_SURFACE_DISTANCE` (12 000 u) from the local origin and
from the spawn area. The star itself is the existing lighting rig's sun
mesh; `space-lighting.setStarVisual({ color, visible })` recolours sun +
directional + point light per system.

**Hyperjump.** `J` (PLAYING only) toggles the star map; clicking a target
card jumps to that neighbour. The jump fades to black (260 ms), then at
the midpoint: `navigation.jumpTo(gx, gz)` → `applySystem(target)`, which
calls `field.setSystem(seed)` (wipes all entities/chunks, swaps
`world.systemSeed`), shows the station only in the home system, rebuilds
celestial bodies/star tint and updates the chip + map. Bullets, laser,
particles and power-ups are cleared, the ship respawns at the origin
with its spawn shield, pirates reset to their stations, and
`scene.snapCamera()` places the chase camera in one step. A new run
(`resetRunState`) respawns the ship at the spot where it died, in the
system where it died (v0.98.0 — no trip back to Kestrel). Nebula/density
queries use `currentSystem.seed`.

**Limits / next steps (v1).**

- Bodies are visual landmarks only: no collision, no landing, no orbital
  motion yet. Giant asteroids (`collectGiantsNear`) can overlap a distant
  body; a body-aware spawn exclusion would need the seed→bodies map in
  `chunks.js`.
- No floating-origin rebase yet. Local positions are doubles in JS, but
  Three.js uploads float32 matrices, so precision visibly degrades around
  ~10⁷ u (≈ 14 h of flight at 200 u/s). Flying arbitrarily far works;
  rebasing the origin (and shifting chunk keys/entity positions) is the
  next step for true "infinite" precision.
- Station spawn exclusion (`stationBlocksSpawn`) is still applied in every
  system's chunk generator; harmless, only removes rocks in a capsule
  near the home spawn coordinates.

**Other Elite-readiness hooks still open:**

- **Same data model will work for 3D chunks later** (add `cy`); just upgrade `ChunkId` and `hashChunk`.
- **Event bus + serialize/deserialize stubs** are in the high-level plan, not in this data-model spec.
- **Ship controller exposes `setFlightMode('2dof' | '6dof')`** for the 6DOF migration (separate concern, in the ship spec).

---

## 10. File Map (data-model layer)

```
SPEC.md                       ← this file
src/world/
  ├── constants.js            ← locked constants (CHUNK_SIZE, etc.)
  ├── types.js                ← JSDoc typedefs (Vec3, ChunkId, Chunk, ...)
  ├── chunks.js               ← generateChunk, hashChunk, densityAt, pickSize (TODO: next step)
  ├── noise.js                ← simplex2 (TODO: next step)
  ├── rng.js                  ← mulberry32 (TODO: next step)
  ├── world.js                ← updateStreamingBubble, World factory (TODO: next step)
  └── index.js                ← re-exports
```

---

## 11. Open Decisions (kept for visibility)

| Decision | Current | Alternative |
|---|---|---|
| Chunk shape | Square (2D) | Hex (nicer blending, more code) |
| Noise library | Hand-rolled simplex (zero deps) | `simplex-noise` npm package |
| `size` sampling | Density-biased pickSize | Uniform random |
| Split asteroid persistence | Transient | Persist in chunk data (future) |
| World coordinate origin | True world space (still v0.96.0) | Local space with origin shift (next step for Elite-scale infinite precision) |

---

## 12. UV Unwrapping (editor)

The UV editor lives under `src/geometry/uv/` — a single-responsibility split of the historical monolithic `src/geometry/uv-unwrapping.js` (which is now a re-export shim for backward compatibility). One file per concern:

```
src/geometry/uv/
  ├── edge-keys.js         ← buildEdgeKey, parseEdgeKey (canonical edge IDs)
  ├── island-detection.js  ← detectIslands, findAllBoundaryLoops
  ├── tutte.js             ← computeTutteEmbedding + Cholesky + square placement
  ├── lscm.js              ← solveLSCM + cotangent weights + geodesic picking
  ├── abfpp.js             ← solveABFPlusPlus + angle helpers
  ├── stretch.js           ← computeStretch, stretchToColor
  ├── walk-edge-loop.js    ← walkEdgeLoop (Alt+Click loop selection)
  ├── packing.js           ← packIslandsIntoGrid
  ├── seam-detection.js    ← autoDetectSeams, autoUnwrap
  ├── reunwrap.js          ← reunwrap orchestrator
  └── index.js             ← public barrel
```

The historical `src/geometry/uv-unwrapping.js` re-exports the same 12 public symbols so existing `import { X } from '../geometry/uv-unwrapping.js'` statements continue to work. New code should prefer importing from `src/geometry/uv/index.js` (or the parent `src/geometry/index.js` barrel) directly.

**Public API** (the 12 symbols re-exported from both `uv-unwrapping.js` and `uv/index.js`): `buildEdgeKey`, `parseEdgeKey`, `detectIslands`, `computeTutteEmbedding`, `solveLSCM`, `solveABFPlusPlus`, `walkEdgeLoop`, `computeStretch`, `stretchToColor`, `autoDetectSeams`, `autoUnwrap`, `reunwrap`. Internal helpers (`findAllBoundaryLoops`, `choleskyDecompose`, `choleskySolve`, `tryPlaceBoundaryOnSquare`, `computeCotangentWeights`, `dijkstra`, `findDiameterPair`, `compute3DAngles`, `computeAngleEnergy`, `packIslandsIntoGrid`) are exported from their source files for cross-module imports but are NOT re-exported from the public barrel.

The default solver is a **Tutte embedding** (a.k.a. "uniform weights" Laplacian) to flatten each island into 2D UV space. The boundary is placed on a target shape, and the interior vertices are solved as the Laplacian average of their neighbors (one Cholesky solve per island).

### Boundary placement (square-domain, replaces legacy circle-domain)

Three cases are handled by `tryPlaceBoundaryOnSquare` → `placeOneLoopOnSquare` / `placeTwoLoopsOnSquare`:

1. **ONE boundary loop** → placed on the FULL unit-square perimeter (going clockwise from (0,0)). The Tutte solve fills the interior.
2. **TWO boundary loops** (the "theta" case — cylinder body with both ends open and one longitudinal seam) → top loop on the top edge (y=1), bottom loop on the bottom edge (y=0), shared vertex at (0, 1) and (0, 0). The longitudinal seam forms the left edge; the Tutte solve fills the right side. This produces a clean rectangle unwrap (the natural shape for a cylinder).
3. **3+ boundary loops** → fall back to the legacy per-loop circle arcs (each cycle on a contiguous arc of the unit circle, proportional to its edge count). Rare in the asteroid field (torus boundaries, multi-holed surfaces).

The square placement replaces the legacy circle-domain placement because the latter degenerated on the theta case (max stretch ~1100× — the cylinder body's "back" collapsed to a line in UV space). The square placement drops the theta-case stretch by an order of magnitude (~460) and visually produces a clean rectangle instead of a folded mess.

### Fundamental limits of Tutte-on-square

The stretch metric `s = max(area3D/areaUV, areaUV/area3D) - 1` is bounded by two effects:

1. **Area compression** (packing): when N islands are packed into `[0, 1]²`, each island gets ~1/N of the UV area. The minimum per-face stretch is the area ratio `area3D_total / (1/N)`. For the capsule test (body 3D area ~9.42, 3 islands packed → body gets ~0.33 UV area), the minimum stretch is ~28.
2. **Tutte corner-pinch**: vertices at the unit square's corners pull interior vertices toward them, creating an additional ~14× stretch on faces adjacent to the corners. This is fundamental to the Tutte-on-a-square parameterization.

**Total for the capsule "perfect seams" test: ~400-500 max stretch.** The user's target of `< 1.0` is mathematically unreachable with the current parameterization. To achieve < 1.0 would require one of:

- **LSCM** (Least-Squares Conformal Mapping) — conformal, no corner-pinch, but more complex solve.
- **ABF++** (Angle-Based Flattening) — angle-preserving, even less distortion, but iterative and slower.
- **Per-island area preservation** in the packer — scale each island's UVs so its UV area matches its 3D area. Allows overlapping islands.
- **Drop the packing** — each island in its own separate region of UV space.

The square placement is a pragmatic middle ground: it gives a visually correct rectangle unwrap for the common cases (1- and 2-loop boundaries) at the cost of some stretch on the corners. The user can scale the island after the fact if they need a different aspect.

### Multi-loop boundary walker

`findAllBoundaryLoops(geometry, island, seamKeys)` returns all independent cycles in the boundary graph via greedy walk. For a simple ring (every boundary vertex has degree 2), it returns one cycle. For a theta graph (cylinder with two open ends and one cut), it returns two cycles — the top ring and the bottom ring, each treated independently. This is the foundation for the square placement: each cycle gets its own arc of the unit square's perimeter, so the Tutte solve can flatten the island without leaving any "strip" collapsed to a point.

### Stretch metric (per-face)

`computeStretch(geometry, uvs)` returns `Float32Array` of per-face stretch. The heatmap in the editor uses `stretchToColor(s)` to color faces from green (s=0, uniform) to yellow (s=0.5) to red (s≥1, stretched).

### Smart Unwrap (one-click solver cascade)

`src/geometry/uv-solvers.js` exposes a solver wrapper that powers the `★ SMART` button in the editor toolbar. The user can pick between two modes:

- **Automatic mode** (default): the cascade runs `square-tutte` first, then `circle-tutte`, then `lscm` if the stretch is above the budget (default 50). Returns the best result + which solver was picked + which were tried.
- **Expert mode**: the user picks the solver from a dropdown (square-tutte, circle-tutte, lscm, smart-uv-project). The dropdown is visually disabled in Auto mode because the cascade ignores it.

Solver IDs:
- `square-tutte` — the square-domain Tutte placement (default — best for cylinder bodies)
- `circle-tutte` — the legacy per-loop circle arcs (for 3+ boundary loops)
- `lscm` — Least-Squares Conformal Mapping (cotangent-weighted, conformal — best for organic shapes)
- `smart-uv-project` — auto-detect seams + dispatch to the best underlying solver (meta-solver, dispatches to `lscm`)

`smart-uv-project` is a **meta-solver**, not a cascade entry: it auto-detects seams (dihedral angle) and dispatches to `lscm` under the hood. It's available as an Expert option but not in the cascade fallback chain (because if `lscm` already failed the budget, re-running it with auto-seams won't help).

Cascade order rationale: `square-tutte` first (fast, good for cylinder bodies), then `circle-tutte` (for 3+ loops), then `lscm` (slowest but best quality, especially on organic shapes). The cascade tries the fast path first and falls back to the slow path only if the budget isn't met — the common case (asteroid body) gets the fast solver, the rare case (complex organic shape) gets the slow solver.

The `★ SMART` button (hotkey `Z`) shows a quality report in the stats line: `★ SMART: 3 islands · 34 seams (5 auto-added) · solver: lscm · max stretch: 460.2× · 12ms`. The user can see exactly what was done and how good the result is.

### LSCM (Least-Squares Conformal Mapping) solver

`src/geometry/uv-unwrapping.js` exports `solveLSCM(island, geometry)` — a real conformal parameterization that eliminates the Tutte corner-pinch distortion. The math:

- **Cotangent weights**: for each edge (i, j), the weight is `(cot(α) + cot(β)) / 2` where α, β are the angles opposite the edge in the two adjacent triangles. For boundary edges (only one adjacent triangle), the weight is just `cot(α)`. Cotangents are clamped to `[-100, 100]` to prevent ill-conditioning on thin triangles.
- **Laplacian**: `L_ii = sum_j w_ij`, `L_ij = -w_ij` for `j ≠ i`. This is the cotangent-weighted Laplacian (not the uniform-weight Laplacian that Tutte uses).
- **Linear system**: for each interior vertex v, `L_vv * u_v + sum_j L_vj * u_j = 0`. For boundary neighbors, move to RHS: `rhs += w * u_boundary`. Solve `A * x = b` with Cholesky (same solver as Tutte).

The boundary placement is the same as Tutte (square for 1- and 2-loop boundaries, circle for 3+). The LSCM difference is in the interior solve, not the boundary.

**Closed-mesh handling**: LSCM pins 2 vertices to unique UV positions (0, 0) and (1, 0) when the island has no boundary (`island.boundary.length === 0` — a fully-closed surface like a sphere, torus, or any genus-g mesh with no user-marked seams). This anchors the otherwise-singular Laplacian system and gives a unique solution. The pinned pair is chosen by the **geodesic-diameter heuristic** (`findDiameterPair`): a Dijkstra double-sweep finds the two vertices with the longest surface (geodesic) distance apart. Using well-separated vertices produces a less-distorted parameterization than picking the first two vertices (which can land on a long-thin triangle's endpoints and force ~area-ratio compression on that face). For degenerate islands with < 2 vertices, `findDiameterPair` returns null, pinning is skipped, and the function falls through to the no-interior early-return path.

Reference: Lévy et al., "Least Squares Conformal Maps for Automatic Texture Atlas Generation" (SIGGRAPH 2002).

## 13. Code Organization (SSOT / SOC)

The project follows two structural rules: **Single Source of Truth (SSOT)** — each tunable value lives in exactly one file, owned by the domain that defines it; and **Separation of Concerns (SOC)** — each file has one responsibility and a small public API.

### Barrel exports

Every top-level `src/` subdirectory exposes a barrel `index.js` for its public API:

| Barrel | Re-exports |
|---|---|
| `src/geometry/index.js` | `Capsule`, `NoisyIcosphere`, UV unwrapping, UV solvers |
| `src/systems/index.js` | collision, events, state, input, starfield, nebula, viewers |
| `src/entities/index.js` | ship, asteroid, bullet, ai |
| `src/ui/index.js` | HUD, debug HUD |
| `src/world/index.js` | constants (chunk/starfield/nebula), mulberry32, makeSimplex2, generateChunk |
| `src/geometry/uv/index.js` | UV unwrapping subdirectory public surface |

Consumers import from the directory, not deep paths, so internals can be refactored freely.

### Constants split

World tunables were previously consolidated in `src/world/constants.js`. They are now split by domain into three files (SSOT, one file per concern):

| File | Owns |
|---|---|
| `src/world/chunk-constants.js` | `CHUNK_SIZE`, `BUBBLE_RADIUS_CHUNKS`, `STREAMING_MARGIN_CHUNKS`, `ASTEROID_SPAWN_TARGET_PER_CHUNK`, `ASTEROID_GAP`, `SPAWN_CLEAR_RADIUS`, `ASTEROID_SPAWN_CLASSES`, `ASTEROID_RADIUS_BY_SIZE`, `ASTEROID_MAX_RADIUS_BY_SIZE`, `DENSITY_FLOOR`, `RECENTLY_EVICTED_TTL_S`, `INITIAL_SYSTEM_SEED`, `MAX_ASTEROID_DRIFT`, `PLAY_PLANE_Y`, `NEBULA_RENDER_THRESHOLD` |
| `src/world/starfield-constants.js` | `STARFIELD_COUNT/RADIUS/SIZE/SEED` |
| `src/world/nebula-constants.js` | `NEBULA_FADE_S/MAX_OPACITY/DEBUG_DEFAULT` |

`src/world/constants.js` is now a re-export shim that re-exports every constant with the same name, preserving the historical `import { X } from './world/constants.js'` API. The `src/world/index.js` barrel imports from the shim.

### Scene / entity tunables (extracted to dedicated files)

| File | Owns |
|---|---|
| `src/entities/ship-constants.js` | `THRUST_ACCEL`, `MAX_SPEED`, `LINEAR_DRAG`, `YAW_SPEED`, `ROLL_MAX`, `ROLL_DAMP` (ship physics) |
| `src/scene/camera-constants.js` | `FOLLOW_DISTANCE`, `FOLLOW_HEIGHT`, `FOLLOW_LOOK_AHEAD`, `CHASE_DAMP`, `YAW_DAMP`, `CAMERA_ROLL_DAMP` (follow-camera behavior) |

`PLAY_PLANE_Y` is owned by the world data-model layer (`src/world/chunk-constants.js`) — the play plane is a world concept, not a ship concept. The ship imports it from the world layer (cross-layer import, one-way: entities → world, no cycle).

`src/scene/index.js` is a barrel re-export for the scene subdirectory (currently just the camera tunables). Other directory barrels follow the same pattern: `src/geometry/index.js`, `src/systems/index.js`, `src/entities/index.js`, `src/ui/index.js`, `src/world/index.js`.

## 14. AI Training (neuroevolution, v0.8.0)

The AI ship is trained via neuroevolution: a population of small feed-forward neural networks (genomes = flat weight arrays) is evaluated per generation on the same `createTrainingEnvironment` headless physics used by the game, scored by a fitness function, and bred via tournament selection + Gaussian mutation + uniform crossover. See `src/training/` for the 12 modules. The single source of truth for trainer tunables is `src/training/defaults.js` (`TRAINER_DEFAULTS`, frozen).

### Architecture (fixed, baked into every saved genome)

- **Inputs**: 13 (speed, yaw sin/cos, nearest asteroid dx/dz/dist/radius, nearest power-up dx/dz/dist, laser active, velocity vx/vz). The velocity inputs (added v0.7.0) are the key invariant: without them the brain can't distinguish "flying right" from "spinning right" and converges to the "spin in place and shoot" local minimum.
- **Hidden**: 12 (small but capable; `hiddenSize` is one of the 4–64 the trainer can sweep).
- **Outputs**: 3 (yaw, thrust, fire), each in `[-1, +1]`, discretized to `{-1, 0, +1}` for yaw and `{true, false}` for thrust/fire. Thresholds: yaw `±0.33` matches the hand-coded AI's discretization.

### Fitness formula (v0.8.0)

```
fitness = score
        + survival * survivalReward         (was hardcoded 10 in v0.7.x)
        + powerups * 100
        + distance * movementReward
        - rotation * rotationPenalty        (NEW v0.8.0)
        + stableFrames * headingStabilityBonus  (NEW v0.8.0)
```

| Term | Default | Sign | Purpose |
|---|---|---|---|
| `score` | (sum) | + | +20/+50/+100 per large/medium/small asteroid destroyed |
| `survival * survivalReward` | `survivalReward: 3.0` | + | +3.0 per second alive. Was 10 in v0.7.x — lowered so sitting still isn't almost as good as playing |
| `powerups * 100` | (sum) | + | +100 per laser power-up collected |
| `distance * movementReward` | `movementReward: 1.0` | + | +1.0 per world unit traveled. Punishes "just spin in place" |
| `rotation * rotationPenalty` | `rotationPenalty: 2.0` | − | −2.0 per radian of total angular distance. **Breaks the "wiggle and shoot" local minimum** |
| `stableFrames * headingStabilityBonus` | `headingStabilityBonus: 0.1` | + | +0.1 per frame the brain asks for `yaw=0`. Rewards commit-to-heading |

The rotation penalty math: 60s episode × 2 rad/s sustained wiggle ≈ 120 rad × 2.0 = 240 fitness cost. The stability bonus math: 60s × 60fps × 0.1 = 360 max fitness for perfect straight flight. The two terms are paired — one penalizes rotation, the other rewards not-rotating — so the brain learns ship-like maneuvers (commit to a heading, then thrust; turn deliberately; commit again).

### Ship physics (v0.8.0: yaw inertia)

The legacy trainer (`yawInertiaTau: 0`) set the heading directly: `state.rotation.yaw += yawInput * YAW_SPEED * dt`. The brain could exploit this by oscillating its yaw output near the discretization threshold (output 0.32 → 0 → 0.34 → 1 → 0.32 → ...) for "free" rotation. v0.8.0 adds angular momentum: `state.angularVelocity` is a state variable that ramps toward `yawInput * YAW_SPEED` with a first-order time constant, and the heading is the integral of `angularVelocity`. With `yawInertiaTau: 0.2` the ship takes ~0.2s to start/stop rotating — matching the feel of a real spaceship and making the wiggle strategy useless (the rotation now costs time).

| Param | Default | Effect |
|---|---|---|
| `YAW_SPEED` | 4.0 rad/s (from `src/entities/ship-constants.js`) | Target angular velocity when `yawInput` is ±1 |
| `yawInertiaTau` | 0.2 s | Time constant for the angular-velocity ramp. 0 = legacy snap-to-target, 0.2 = real-ship |
| `ROLL_DAMP` | 8.0 (from `src/entities/ship-constants.js`) | Visual bank tracks the *command* (not the smoothed velocity) so the ship leans into the turn the moment the brain requests it, even though the heading change lags slightly |

Roll tracks the command (not the smoothed velocity) on purpose — the brain sees its visual bank match its intent, not the lagging physics. The brain still gets penalized for the actual rotation via the `angularAccumulator`.

### Per-episode state (new in v0.8.0)

- `state.angularVelocity` (rad/s) — closure var on the ship, reset every episode. The integral of this is the heading.
- `angularAccumulator` (radians) — sum of `|dYaw|` per step. Read by the trainer's `rotationPenalty`.
- `stableFrames` (count) — frames where the brain asked for `yaw=0` (counts the command, not the smoothed velocity). Read by the trainer's `headingStabilityBonus`.

Exposed via `env.getAngularAccumulator()` and `env.getStableFrames()`. All three reset on every `env.reset()` call.

### Migration from a v0.7.x brain

Any genome trained under the v0.7.x formula (survival × 10, no rotation penalty, no stability bonus, no yaw inertia) is **incompatible** with v0.8.0 — the input architecture hasn't changed (so the genome size is still `13*hidden + hidden + hidden*3 + 3`), but the trained weights are optimized for the old fitness landscape and will score poorly under the new one. **Restart from zero is required** when upgrading. The current champion (gen 6872, fitness 32783) was confirmed to be in this state — it collected the power-up but rotated constantly, the classic "wiggle and shoot" local minimum the new params are designed to break.

### Why the changes ship together

The four changes are co-dependent:

- **`survivalReward` lowered** (3.0) makes the "free" passive-reward component of the old formula less dominant.
- **`rotationPenalty`** directly penalizes the wiggle pattern that was the local minimum under the old formula.
- **`headingStabilityBonus`** rewards the alternative (commit-to-heading) so the brain has a clear gradient to escape the wiggle.
- **`yawInertiaTau`** makes the wiggle physically cost time, not just abstract fitness — by the time the brain's yaw command reaches the ship, half a second of "doing nothing useful" has elapsed.

Drop any one of the four and the brain will re-discover a degenerate local minimum that exploits the remaining loophole.


## 15. v0.18.0 -- Predictive DODGE (hand-coded demo AI)

The v0.12.x DODGE fired only when an asteroid was already within the 14u `dodgeDist` shell -- often too late for fast-drifting rocks (the AI had < 500ms to start escaping). v0.18.0 projects each asteroid's relative motion against the ship using 2-body kinematics, triggers DODGE 1-2s earlier when the projected CLOSEST approach (within `dodgeLookaheadS` seconds) is < `dodgeMarginU`.

### Math (lives in `computeClosestApproach` in `src/entities/ai.js`)

Relative motion `R(t) = pRel + vRel * t` traces a line in the XZ plane. The squared distance is a convex parabola in `t`. The unconstrained minimum is at `tStar = -pRel.vRel / |vRel|^2`; the closed-form minimum squared distance is `|pRel|^2 - (pRel.vRel)^2 / |vRel|^2`. Two fallacies the closed form hides:

- **Receding asteroid** (`tStarFree < 0`): the unconstrained minimum is at `t < 0` (the asteroid was closest 0.2s ago). The formula returns the parabolic distance at that PAST minimum, often 0. The windowed minimum over `[0, lookaheadS]` is the boundary value `|pRel|`. Closed-form firing on a receding asteroid = false alarm.
- **Slow approach** (`tStarFree > lookaheadS`): the unconstrained minimum is at `t > lookaheadS` (the asteroid WILL hit in 5s but our window is 1s). The formula returns 0 even though the asteroid is still 100u+ away. Closed-form firing on a slow approach = far-future panic.

The fix: walk `|pRel + vRel * tStar|` AFTER clamping `tStar = [0, lookaheadS]` (clamp the parabolic minimum to the window endpoints). The walked value is the WINDOWED minimum uniformly across all three cases (in-window, receding, slow-approach). Mathematically equivalent to closed-form when tStar is in-window; correctly returns boundary distances when tStar is out-of-window. No division-by-zero (vRelMagSq=0 is the early-return path); no floating-point negatives (we sum squares, not subtract). Validation: `thinker-with-files-gemini` confirmed the math.

### DODGE branch in `aiBrainTick`

Loop ALL asteroids. For each: compute relative position and velocity (with `lookupAsteroidVel()` + defensive null guards), call `computeClosestApproach({pRel, vRel, lookaheadS: dodgeLookaheadS})`. If `closestDist < dodgeMarginU AND closestDist < worstDist_so_far`, this asteroid is the current worst threat. When the loop finds at least one threat, commit to escape: thrust 90° CCW from the threat's CURRENT position (escape direction unchanged from v0.12.x). When no threat is found OR `dodgeLookaheadS=0`, fall through to the legacy `dodgeDist` shell (instant trigger when the asteroid is already inside the 14u raw shell, regardless of velocity).

### Defaults

- `dodgeLookaheadS: 1.0` (seconds) -- the AI's forward-prediction horizon. A pilot won't commit to dodging based on an event > 1s away; aligns with the existing `interceptLookaheadS=0.5` cognitive cap (DODGE gets a wider horizon because survival is immediate). Set to 0 to disable predictive entirely; legacy shell still fires.
- `dodgeMarginU: 2.5` (world units) -- the projected miss-distance threshold. 2.5u ~= max small-chunk radius; triggering DODGE on rocks that would graze > 2.5u away is wasteful. Higher = more aggressive DODGE (sooner, tighter pass); lower = more aggressive flight (let grazing passes if they really graze).

### Visual impact

Small in MVP because asteroid ambient drift is < 0.5 u/s (no closing speed means closeDist = |pRel|, so predictive only fires when the asteroid is already within `dodgeMarginU` -- same as legacy). The API is forward-compatible with Elite-class velocities (5+ u/s enemy drift); the predictive layer fires 1s BEFORE the legacy shell, the difference between "reactive panic" and "threading the needle".

### Wiring parity

`argsFromObs` (production brain call from `update()`) and `brainArgsFromShip` (getMode() call from the dashboard) BOTH forward `dodgeLookaheadS` + `dodgeMarginU`. The chip/dashboard reading therefore agrees with the actual ship behavior. Without the getMode() parity, the HUD would show `'target'` while the ship silently dodges -- a passive-aggressive UI bug. 14 regression tests pin the contract.


## 16. Build identity via Vite `define` globals (v0.18.0)

The bottom-right HUD chip + dev-console banner read three values: **BRANCH** (from `git rev-parse --abbrev-ref HEAD`), **VERSION** (manual SSOT, semantic), and **COMMIT** (from `git rev-parse --short HEAD`). The two auto values are resolved at Vite config-load time and substituted globally into the source; the manual one is human-curated.

### Architecture (why a `define`?)

A naive approach is to bake all three into a committed `src/version-constants.js` and have the chip import them. But baking the SHA into a committed file is a chicken-and-egg: the amend that bakes the SHA changes the commit's content, which changes the SHA, which means the file is always one SHA behind HEAD. Marker-based anti-recursion guards prevent infinite amend chains but don't fix the off-by-one.

The shipped solution sidesteps this entirely: Vite's `define` plugin in `vite.config.js` resolves the two auto values at config-load time (once per `npm run dev` / `npm run build`) via `execSync('git ...')` and substitutes them as global identifiers (`__BRANCH__`, `__COMMIT__`) into the source. The SHA never appears in any committed file's content, so no amend cycle is needed and the chip renders the actual committed SHA at boot.

### Mechanics

- `vite.config.js` reads `git rev-parse --abbrev-ref HEAD` + `git rev-parse --short HEAD` once via `execSync('utf-8')`, `JSON.stringify`s each (required for Vite's literal source substitution), and passes them to Vite via `define: { __BRANCH__: "...", __COMMIT__: "..." }`.
- `src/main.js` reads `__BRANCH__` + `__COMMIT__` as plain identifiers + imports `VERSION` from `src/version-constants.js`. No special marker syntax for the chip.
- `src/version-constants.js` exports just `VERSION` (the only manual SSOT). The file is precisely what the human controls.
- `safeExec(cmd)` defensive wrapper falls back to `'unknown'` if `git` is unavailable or the working copy is not a git repo (e.g. building from a tarball in CI without the `.git` folder, or running on a tag-less detached HEAD where `git rev-parse --abbrev-ref HEAD` returns `'HEAD'` literally — still useful, will not hard-crash the dev server).

### Tested invariants

- All 475 unit tests pass (pure-Node `node --test` runs do not import `src/main.js`, so `__COMMIT__` / `__BRANCH__` are not defined in test context — no false-failure risk).
- `npm run build` succeeds; `grep -E '"<short_sha>"|"<branch_name>"' dist/assets/*.js` confirms both values were substituted into the production bundle at build time.

### Caveats / accepted limitations

- **HMR staleness**: `__BRANCH__` and `__COMMIT__` are baked at Vite config-load. They do not refresh across HMR updates. Branch / SHA changes are infrequent enough that a server restart is acceptable (`npm run dev` cold-starts in < 2 s).
- **`'unknown'` fallback is visible**: a clone without `.git/` would render `? @ unknown` in the chip. Better than crashing the dev server; the user knows the working copy is in an unusual state.

### Update policy (split between manual + auto)

- `VERSION` (manual SSOT in `src/version-constants.js`): semantic version label, bumped by the human per project policy. Distinct from commit count — a feature branch's commits do not auto-inflate it.
- `BRANCH` (auto-resolved via Vite `define`): the lowercase branch name; reflects current `git rev-parse --abbrev-ref HEAD`.
- `COMMIT` (auto-resolved via Vite `define`): build identity (short SHA); reflects current `git rev-parse --short HEAD`.

The three-update split mirrors the three concerns a build has: semantic intent (manual VERSION), source location (auto BRANCH), and build identity (auto COMMIT).

### History (superseded approaches in the same wave)

The v0.18.0 wave shipped three intermediate attempts before settling on Vite `define`:

1. **Committed SSOT file**: bake BRANCH + COMMIT into `src/version-constants.js` + import in `src/main.js`. Worked for VERSION but introduced the chicken-and-egg for COMMIT — file's COMMIT line always lagged HEAD by one amend.
2. **Post-commit hook + amend cycle**: `.githooks/post-commit` rewrites the COMMIT line on each commit + `git commit --amend --no-verify`. Required a marker-file anti-recursion guard + try/except marker cleanup (the amend's post-commit fires recursively because `--no-verify` only skips pre-commit / commit-msg, not post-commit). Terminated correctly but the file's `COMMIT` line was always the PRE-amend value, so the chip rendered yesterday's SHA.
3. **`scripts/install-hooks.sh` convenience one-liner**: bandaid for approach #2 — made installing the broken hook faster, did not fix the design flaw.

The Vite `define` approach obsoletes all three: zero file amends, zero hooks, zero markers, zero scripts. Chip reads actual HEAD at config-load, forever. The `.githooks/` directory and `scripts/install-hooks.sh` are deleted; `git config core.hooksPath` reverts to default `.git/hooks`.

## 17. Auto-publish on commit (v0.18.0)

Standing rule updated 2026-07-04 (after §16's Vite `define` shipped) at the user's explicit request to remove the "ask before push" friction on the `refine-coded-ai` branch. **Every commit on this branch auto-pushes to `origin/refine-coded-ai`.** The user never has to type `git push` again.

### Mechanics

- **`.githooks/post-commit`** (Python3, ~15 lines incl. docstring + comments): single responsibility -- `git push`. Additive operation (pushes any upstream-missing commits + the current HEAD; idempotent on the receiving side). Zero recursion risk because `git push` to a remote never re-fires the source-side post-commit hook -- only the receiving-side hooks fire, and there are none on origin. **No marker file required.** Rebase guard via `os.environ.get('GIT_REBASE_REFLOG_ACTION')` (bails cleanly during `git rebase` so replayed commits don't bombard origin with non-fast-forward push attempts; user runs one `git push --force-with-lease` after rebase instead).
- **Not involved in build identity**: VERSION/BRANCH/COMMIT resolution is Vite `define`'s job at config-load (§16). The hook's only concern is the `git push` step.
- **Install** (one-time per fresh clone): `git config core.hooksPath .githooks` (project-local). Convenience wrapper: `./scripts/install-hooks.sh`.

### Failure handling

If `git push` returns non-zero (network down, auth expired, remote removed, etc.):
- The COMMIT STAYS committed locally (this hook fires AFTER the commit lands; the local state is intact).
- A stderr line + `exit 1` surfaces the failure to the terminal right after the user typed `git commit`.
- The NEXT commit's hook re-attempts `git push`, which is additive -- picks up the stray commit from last time PLUS the new HEAD.

### Why no anti-recursion marker?

Unlike §16's predecessor (which amended the just-created commit and could re-fire its own post-commit hook, requiring a `/tmp/asteroids-post-commit-running` sentinel + `try/except` cleanup), this hook does NOT modify the commit's content. `git push` to a remote NEVER re-fires the source-side post-commit hook -- only the receiving-side hooks fire, and there are none on origin. Zero recursion risk, zero marker file required. The hook is shorter, the failure mode is simpler, the install is one line.

### Standing rule update (AGENTS.md Rule 6)

Previously: "Do not run effectful shell commands (push, commit, install global packages) without explicit approval." Now (on `refine-coded-ai` branch only): commit + push + install local tools are sanctioned without approval. Specifically: `git commit`, `git push`, `npm install`, `pip install --user`, `./scripts/install-hooks.sh` are all fine. Push is the most-impactful (effectful on a remote) but it is automated by the post-commit hook, so there is no friction to remove.

The full end-to-end chain after the user types `git commit -m "..."`:
1. Git records the commit locally.
2. `.githooks/post-commit` fires; calls `git push`.
3. `git push` sends the commit to `origin/refine-coded-ai`.
4. The next dev-server boot reads the new HEAD via Vite `define` (§16), so the chip renders the new SHA + branch.

One keystroke (the `git commit`) touches the entire pipeline: local → origin → chip.

## 18. Asset viewer, top menu bar, and enemy ship variants (v0.90.0)

### Top menu bar (`src/ui/menu-bar.js`)
- `createMenuBar({ debugToggle, assetToggle, initialDebug = false, initialAssetActive = false, onDebugChange, onAssetToggle })` returns `{ getDebugOverlay, setDebugOverlay, toggleDebugOverlay, isAssetViewerActive, setAssetViewerActive }`.
- **Debug overlay is OFF by default.** Visibility is a `body` class, `debug-overlay-on`:
  - `.debug-column` (AI debug overlay + diagnostic HUD) and `.ai-tuners-column` (AI Live Tuners) are `display: none` by default.
  - `body.debug-overlay-on` shows both. `body.showcase-active` always shows `.ai-tuners-column` (the right column hosts the shading panel in the asset viewer) and hides `.debug-column` so it never covers the asset list.
- The `ASSET VIEWER` / `EXIT ASSET VIEWER` button calls the same toggle as F1 and stays in sync via the `showcase:active` / `showcase:inactive` window events. The old bottom-left `#view-toggle` button was removed.
- Layout tokens: `--menubar-height: 34px`, `--z-menubar: 14`, `--asset-viewer-width: 240px`. `#hud`, `.hud__buffs`, `.debug-column` and `.ai-tuners-column` are offset below the bar.

### Asset viewer (`src/systems/showcase.js`)
- Catalogue: **51 entries, 7 categories** (v0.92.0 — fixed after a Playwright audit found missing models and cropped framing) — indices 0..50 in this order:
  - `Ships` ×3: `Player Ship · Skyfighter`, `Pirate Ship · Crimson Raider`, `Pirate Ship · Violet Marauder` (real GLBs via `loadShipModel(ship, url, { modelRotationY: -Math.PI / 2 })`; Node tests keep the procedural ship).
  - `Other Models` ×2: `Space Battle · Fighter`, `Space Battle · Cruiser` (cover GLBs, normalised via `loadExtraGlb`). `space-cover-scene.glb` is a complete diorama with its own sky sphere and stays in `space-battle.html`.
  - `Asteroids` ×24: the in-game asteroid library — 8 archetypes × 3 shape variants (`public/models/asteroids/asteroid-<shape>.glb`, loaded through `loadAsteroidModels()`), each shown at its finest LOD, radius 8, dist 26, height 5. v0.97.0: rebuilt with the Blender-baked recipe (`scripts/blender/build_baked_asteroid_library.py`) — LOLA-DEM UV-sphere relief, 4 LODs (256/1088/3968/10176 tris), per-variant 1024×512 lunar albedo + 1024×1024 analytic normal map, WebP q84; the earlier NASA-photo library (512×256 blurry albedos, dark clay 67P/Toutatis) is replaced.
  - `Asteroid Fallbacks` ×8: the procedural shapes (forced with `spec.procedural = true` so they do not silently become the NASA model); ↑/↓ cycles texture sets 1..5.
  - `Baked Asteroids` ×6: Blender-baked GLBs rebuilt v0.95.1 by `scripts/blender/build_baked_asteroids.py` from the asteroidized LOLA DEM (`artifacts/moon-data/`): 256×128 UV sphere (65 024 tris) per shape (moon potato, Bennu top, capsule potato, two-lobe contact pile, Eros, craggy rock), equirect UVs with split u-seam, radial DEM relief, analytic 2048×1024 tangent-space normal map (true-surface normal vs. base-body tangent frame, same encoding as `gen_normal_asteroid.py`), 1024×512 lunar albedo. All six keep their own baked maps (`texSet: null`); `tint` on the entry multiplies `material.color`. Each body is single-shell, watertight (0 boundary / non-manifold edges), aspect ≤ 1.93, moon elongation 1.14.
  - Library provenance (v0.97.0): `scripts/blender/build_baked_asteroid_library.py` generates every archetype from the asteroidized LOLA-DEM + lunar-albedo maps in `artifacts/moon-data/`; the six Baked base bodies are reused directly (`moon` stands in for `comet_nucleus`), `contact_binary` (two-lobe peanut) and `dwarf_planet` (near-sphere) get their own baked bases. Every variant has its own material (albedo + normal); geometry is normalized to max vertex radius 1.0. Intermediate maps: `artifacts/baked-asteroids/library/`. The v0.79–v0.96 NASA-photo library (`build_asteroid_library.py`, `clean-asteroid-glb.mjs`) is no longer shipped.
  - `Power-ups` ×7: 6 procedural types (`shield`, `speed`, `energy`, `credits`, `hull`, `weapon`) + `Power-up · LASER (GLB)` (`powerup-laser.glb`).
  - `Station` ×1: `Station · Kestrel Deep (hangar + habitat ring)`, wrapper scaled ×0.03, re-centred on the hull middle, dist 36, height 12.
- **Framing**: every entry carries its own `dist`/`height`. Switching to another asset always re-frames it (`entryChanged` in `select()`); `resetOrbitOnSwitch` defaults ON and governs in-place rebuilds (texture change) only.
- **Isolation**: `enforceIsolation()` runs each frame while active and hides non-`showcaseEntry` / non-`showcaseKeep` meshes, points, lines, sprites and LODs that attach after `activate()` (e.g. the station GLB loading in the background); the original `visible` flags are restored on `deactivate()`. Every entry's subtree is tagged `showcaseEntry` — procedural asteroids tag *after* `ensureAllLodLevels()` so the lazily built tiers are included.
- Left-side clickable list `.asset-viewer` (rendered from `catalogue` by `buildSidebarHtml()`), grouped by category with active highlight; clicking a row selects that asset; `renderSidebar()` scrolls the active row into view. Bottom overlay keeps the label + index, keyboard ←/→ asset, ↑/↓ texture, drag orbit, wheel zoom, F1/Esc exit. **Copyable name (v0.95.0, reworked v0.95.1)**: every asset row in the left list is `.asset-viewer__row` = `.asset-viewer__item` button + a `.asset-viewer__copy` icon button (`data-copy-index`, Unreal-style copy glyph, flips to a green check for 1.2 s after copying). The icon copies that row's raw `catalogue[i].label()` (mixed case, no counter) *without* selecting the row, via `copyToClipboard()` (`navigator.clipboard.writeText`, hidden-textarea `execCommand('copy')` fallback). The bottom overlay label (`span.showcase-overlay__name` selectable + `span.showcase-overlay__count` `(n/51)`) has no button of its own; `showcase.copyLabel()` still copies the current name. The overlay stays `pointer-events: none`; only the label row is `pointer-events: auto` so canvas drag/wheel keep working.
- `getEntries()` returns `[{ index, label, kind, category }]`. `window.__showcase` and `window.__assetViewer` expose the API. `?showcase` or `?assets` boots straight into the viewer (screenshot scripts still use `?showcase`).

### Pirate ship variants (`scripts/blender/build_pirate_ships.py`)
- Source: `public/models/skyfighter.glb` (the player ship, orange/charcoal baked PBR). Per variant the script recolours the baked BaseColor map in HSV space (saturated paint → faction hue/sat/val, neutral steel → tinted + darkened, dark background unchanged), scales vertices for a different stance, downsizes both maps to 1024 px and exports WebP-embedded GLBs (same settings as the asteroid library).
- Outputs (`public/models/`): `pirate-raider.glb` (Crimson Raider — red/black, wider + squatter, ~750 KB) and `pirate-vulture.glb` (Violet Marauder — violet/steel, longer + taller, ~742 KB); 10 403 tris each.
- Runtime: `src/main.js` keeps the procedural red/violet tint + hazard texture only as boot/asset-failure fallback, then calls `loadShipModel` with the variant GLB (`modelRotationY: -Math.PI / 2`, same convention as the player ship).
- Re-run: `blender -b --python scripts/blender/build_pirate_ships.py -- --src public/models/skyfighter.glb --out public/models [--preview /tmp/dir] [--only pirate-raider]`.

### Tests
- `tests/showcase.test.js` — 51-entry order, `getEntries()` categories, ship/pirate GLB magic + size guard, orbit/texture/material contracts, late-game-mesh isolation.
- `tests/menu-bar.test.js` — default-OFF debug overlay, toggle + body class + callback, asset-viewer label sync, Node-safe without DOM.

## 19. Space station 'Kestrel Deep' (v0.91.0)

A fixed, huge orbital station — the first Elite hook that is actually visible in
the game. Landing/docking is **not** implemented yet; the hangar bay is a visual
model only.

### Scale (1 world unit ≈ 2 m)
| Value | Units | Meaning |
|---|---|---|
| Ship length | 6 u | `skyfighter.glb`, targetMax 2.0 × body scale 3 |
| `STATION_MOUTH_WIDTH` / `STATION_MOUTH_HEIGHT` | 112 × 72 u | hangar opening, 15× / 10× the ship |
| Bay depth | 170 u | mouth floor to blast door |
| `STATION_LENGTH` | 1270 u | mouth to tail mast (~2.5 km) |
| `STATION_RING_RADIUS` / `STATION_RING_TUBE` | 300 / 32 u | habitat ring (664 u outer diameter) |
| `STATION_EXCLUSION_RADIUS` + `STATION_EXCLUSION_MARGIN` | 360 + 24 u | clear capsule around the station axis |

### Placement + spawn exclusion (`src/world/station-footprint.js`, pure)
- `STATION_POSITION = { x: -80, y: 0, z: -520 }` is the hangar mouth plane;
  `STATION_YAW = 70°` turns the mouth toward the spawn/sun side. The hull
  extends along the local -Z axis (`stationAxis()`), so the tail sits at
  mouth + axis × 1270.
- `distanceToStationAxis(x, z)` = XZ distance to the mouth→tail segment;
  `stationBlocksSpawn(x, z, radius)` = `distance - radius < 384`.
- `chunks.js` calls `stationBlocksSpawn` inside `placedSite` for every site
  (field bands and the giant bands share `createSitePlacer`), so no asteroid —
  not even a 30 km giant — can overlap the station hull capsule. The capsule
  also keeps the approach lane in front of the mouth clear of large rocks.
- Re-exported from `src/world/index.js`.

### Model pipeline (`scripts/blender/build_space_station.py` + `scripts/blender/station/`, headless Blender 5.2)
- Output: `public/models/space-station.glb` (6.53 MB, 36 single-material
  meshes, 103 524 tris, 16 embedded WebP textures, `EXT_texture_webp` +
  `KHR_materials_emissive_strength`). Preview renders in
  `artifacts/space-station/` (gitignored).
- Builder modules: `station/kit.py` (textures, materials, placement helpers,
  lamp/vent/rack/greeble helpers, hull signs), `station/dims.py`,
  `station/hangar_ext.py` (portal, armour, roof, flanks, cargo pods),
  `station/hangar_bay.py` (bay interior), `station/spine.py`,
  `station/ring.py`. `build_space_station.py` orchestrates, joins per
  material, renders previews and exports the GLB.
- Blender coordinates: Z up, station axis +Y, mouth at y = 0 facing -Y; the
  glTF exporter maps this to three.js (Y up, hull along -Z, mouth at local 0).
- Parts (v0.94.0 visual pass): chamfered front armour slabs with 10 layered
  plates and hull signs, two-step portal collar with hazard strips and 45°
  docking guide fins, vent grilles, junction racks, pipe banks, housed
  running-light rails, approach bar; flanks with structural ribs, bay plates,
  vents, pipe runs, side signs and buttress wings; rear cargo pods with
  frames and window bands; roof with domed tanks, stepped 3-tier command
  tower with window bands, masts, dishes, radiators and greeble clusters;
  bay with 5 shaped dark rib frames, 6 wall bays, catwalks on brackets,
  layered octagonal landing pad (centre local z = −100) with hazard ring and
  4 clamp arms, deck guide lights, '01' deck sign, truss crane bridge,
  4-leaf blast door with locking bar and beacons; spine with ribbed neck,
  open 6-chord truss bay, cargo band (6 pods + 6 tanks), static hub sleeve
  with 6 service arms, tank farm, reactor with slits and 4 radiator arrays,
  stepped tail cone, 3 detailed engine bells and mast; `HabitatRing` empty at
  y = 660 with 16 arc-prism segments (window rows behind mullions, rim
  running-light strips, radiator fins / service modules), 6 truss spokes and
  the hub drum.
- Materials (v0.95.2): `hull_grimy` / `hull_plates` (2048²) and
  `hull_light` / `hull_dark` (1024²) are PBR sets from `lib/pbr_textures.py`
  (welded plates, embossed weld seams with bead ripple, 2-px rivets, hatches
  with grab bars, vents, conduit runs, bolted access covers, stencilled
  service codes, oil drips, seam-fed rust, bare-metal edge wear, grit/pitting;
  albedo + tangent normal + ORM with AO/Roughness/Metallic derived from the
  height field; box UV at 80 / 96 / 72 / 56 u per tile; pixel constants scale
  with the map resolution); `hazard` (1024², 16 u tile); `signs` is a 1024²
  atlas of painted hull signs (bitmap font); `trim`, `pipe`, `glass` are
  plain metals; emissives `em_warm`, `em_cool`, `win_warm`, `win_cool`,
  `beacon_red`, `pos_green`, `rl_0..rl_5`.
- Z-fighting hygiene: every material has `use_backface_culling = True`, so
  the GLB exports `doubleSided: false` and Three.js uses `FrontSide` for all
  36 meshes (coincident interior faces of nested solids are culled). Outward
  coplanar overlaps were removed in the builders (butt joints instead of
  overlapping slabs, mirrored flanks via `_mirror_x`, ring end ribs meeting
  at the mid-plane, non-overlapping engine bells, no duplicate tori).
  v0.96.1 — second pass with a true-coplanar detector (same facing, normals
  < 0.1° apart, plane gap < 0.2 u, overlap area > 0.02 u²): 453 pairs /
  1 928 u² before → 23 pairs / 60 u² after, all hidden (greeble bottom faces
  under the roof deck, one hazard strip end face inside the tunnel wall,
  1.4 u² bevel slivers at the blast-door pillar top). Fixed in the builders:
  ring hub housing moved 95 → 94 (outer face r 103 vs spoke frame post
  r 104.1; was 0.1 u apart on every spoke), ring radiator fin 338..354 →
  338..353 (butt at 353), flank pipe clamps staggered per pipe row (two
  clamp sizes shared flush front/rear planes at every yy), rib strip
  `(3.0, 1.0, 40)` at `ry - 6.1` (clear of the work-light housing rear face),
  corner brace `(12.0, 11.0, 12.0)` at `ry + 0.05`, wall top rail z centre
  28.7, deck guide strips skipped for `yy > 148`, pad cross second strip at
  `DECK + 1.3`, blast-door header narrowed to 96 (between the pillars),
  buttress wing rear at y 78.8, pod mullions 15.4 tall, pod pipes start at
  y 155, pipe-clamp start tucked in, roof greeble group moved to y 178
  (stays on the deck plates), reactor hazard bands at radius 105.7 on the
  four non-fairing angles (k even).
- Export options: `use_selection=True`, `export_yup=True`, `export_apply=True`,
  `export_image_format='WEBP'`, `export_image_quality=78`, no cameras/lights/
  animations. Re-run: `blender --background --python scripts/blender/build_space_station.py`
  (`-- --quick` fewer samples, `-- --no-render` skips previews).

### Runtime entity (`src/entities/station.js`)
- `createStation({ scene, url?, position?, yaw? })` returns
  `{ group, ready, isLoaded(), update(dt), getRing(), getStats(), dispose() }`.
  Loading is async (`GLTFLoader` dynamic import) and never rejects; the group
  is placed immediately from `station-footprint.js`.
- `prepareStationMeshes`: `castShadow = receiveShadow = false`, every material
  `fog = false` (no shadow-pass cost; crisp at 500–1500 u in the 0.0018 fog).
- Animation by material name: `rl_0..rl_5` chase (`runningLightFactor`,
  1.25 Hz), `beacon_red` blinks 0.18 s every 1.7 s (`beaconFactor`), the
  `HabitatRing` node spins around local Z at `STATION_RING_SPIN_RATE = 0.05`
  rad/s. Two local `PointLight`s: warm bay light at local (0, 4, -78) and a
  softer portal flood at (0, 6, 34).
- `src/main.js`: `const station = createStation({ scene })` before the
  showcase, exposed as `window.__app.station`, `station.update(dt)` called
  every non-showcase tick after `field.update`.
- Asset viewer (`src/systems/showcase.js`): entry index 50 (last in the
  catalogue), category `Station`, wrapper scaled ×0.03, re-centred on the
  hull middle, dist 36, height 12.

### Tests (`tests/station.test.js`)
Scale assertions, axis geometry, capsule blocking/approach lane, generated
field and giants keep out of the station, running-light/beacon math, GLB
contents (WebP textures, PBR maps per set, emissive materials, `HabitatRing`).

## 20. Explosion VFX (v0.91.0)

`src/systems/particles.js` owns every explosion. One blast is six layers
plus a short light:

| Layer | Object | Blend | Lifetime | Notes |
|---|---|---|---|---|
| Flash | Sprite (`glow` map) | Additive | 0.11–0.22 s | white-hot core, fastest growth |
| Shockwave | 2 Sprites (`ring` map) | Additive | 0.36–0.81 s | primary warm, secondary cool + slower |
| Fireball | 3–12 Sprites (`fire` map) | Additive | 0.32–0.67 s | white-yellow → orange → ember red |
| Sparks | 1 `THREE.Points` (ShaderMaterial) | Additive | 0.5–1.4 s | one draw call, pool 3200, hot → red |
| Smoke | 6–22 Sprites (`smoke` map) | Normal | 1.5–3.75 s | warm-lit → grey, fade-in + long fade |
| Debris | 10–52 Sprites (4 shard maps) | Normal | 0.7–1.75 s | spherical 3D burst, no gravity, spin |
| Flash light | 1 pooled `PointLight` | — | ~0.1 s | `exp(-11·dt)` decay, lights nearby bodies |

### API
- `createParticleSystem({ scene, renderer })` → `{ emitExplosion, update, clear, dispose, getStats }`.
- `emitExplosion(pos, radius = 2, { velocity }?)` — `radius` is the destroyed
  body's radius; `velocity` (optional `{x,y,z}`) is inherited by fire, smoke,
  debris and sparks (weight 0.5–0.6) so the burst drifts with the parent.
- `explosionProfile(radius)` (pure, exported) clamps to
  `MIN_EXPLOSION_RADIUS = 1.2` .. `MAX_EXPLOSION_RADIUS = 300`; time scales
  with `sqrt(radius / 6)`, counts are clamped, `sparkSpeed` ≤ 1500 u/s,
  `debrisSpeed` ≤ 800 u/s, `flashIntensity` ≤ 1.5 M candela.
- `getStats()` returns `{ sprites, sparks, flash }` for verification;
  `window.__app.debug.particles` exposes the system to headless checks.

### Pool budgets
smoke 200 · debris 420 · fire 96 · ring 40 · flash 20 sprites (free-list
acquire, active-list update) + 3200 spark points. Every sprite owns a cloned
material (independent colour/opacity/rotation). Sprites are excluded from
the GTAO GBuffer; the Points object carries `userData.ssaoExclude`.

### Tests
`tests/particles.test.js` pins the profile: radius clamp, layer lifetime
order, monotonic 6 → 30 → 300 u growth, bounded integer counts, speed caps,
no NaN. Live visual check: emit via `window.__app.debug.particles` in
`?capture=1` and screenshot at fixed times.

---

## 21. Asteroid size ladder 6u..30 000u, non-spherical field, giant streaming (v0.92.0)

User: *"wir brauchen im space viel mehr asteroiden die NICHT wie eine kugel
aussehen. die grösse der asteroiden ist noch immer zu klein. mach eine neue
skala. die ganz grossen sollen nochmal um faktor 100 grösser sein. dann mach
abstufungen bis zur aktuellen keinen grösse. verteile die abstufung realistisch
und auch die anzahl der generierten asteroiden prozentuell. also weniger grosse
mehr mttlere noch mehr kleine."*

### Size ladder (`ASTEROID_SPAWN_BANDS`)
12 geometric bands (~2.15× per step) chain from the 6u floor to 30 000u
(100 × the old 300u ceiling, 10 000 × the 3u ship radius):

| # | Radius | Layer | `share` (field budget) | `giantShare` (real count split) | Class |
|---|---|---|---|---|---|
| 0 | 6..9u | field | 62.4 % | — | `ASTEROID_SPAWN_CLASSES[0]` |
| 1 | 9..16u | field | 20.4 % | — | `[1]` |
| 2 | 16..30u | field | 10 % | — | `[2]` |
| 3 | 30..60u | field | 4.6 % | — | `[3]` |
| 4 | 60..140u | field | 2.1 % | — | `[4]` |
| 5 | 140..300u | field | 0.5 % | — | `[5]` |
| 6 | 300..650u | giant | — | 85.59 % | `ASTEROID_GIANT_CLASSES[0]` |
| 7 | 650..1400u | giant | — | 11.58 % | `[1]` |
| 8 | 1400..3000u | giant | — | 2.02 % | `[2]` |
| 9 | 3000..6500u | giant | — | 0.54 % | `[3]` |
| 10 | 6500..14000u | giant | — | 0.19 % | `[4]` |
| 11 | 14000..30000u | giant | — | 0.08 % | `[5]` |

The two percentage columns mean different things and each sums to 100:
- `share` (field bands): the design/acceptance budget. `fill` is derived from
  `share × ASTEROID_SPAWN_TARGET_PER_CHUNK × ASTEROID_CANDIDATE_GAIN /
  (cellsPerChunk × ASTEROID_OCCUPANCY_MEAN)` (capped at 0.95).
- `giantShare` (giant bands): the REAL count split of all giant bodies, equal
  to the normalised `fill / pitch²` of `ASTEROID_GIANT_FILLS` (module-load
  guard checks both sums; a test pins `giantShare` to `fill / pitch²`). Giant
  bands skip the small-rock cluster gate: their lattices are 1 371u..63 006u
  wide, so a per-chunk share formula would saturate every band at 95 %.

**Measured field mix** (25×25 chunks away from the spawn void, 4 432 bodies):
**7.09 bodies/chunk**, empty chunks 27 %, band mix **55.0 / 25.9 / 13.0 /
4.4 / 1.4 / 0.3 %** vs budgets 62.4 / 20.4 / 10 / 4.6 / 2.1 / 0.5 %. The dense
chip band loses more candidates to the same-band hash priority rule than the
sparse bands, and the 16–300u fills are capped at 0.95, so the measured mix
lands below the chip budget and above the 9–60u budgets; it is still strictly
small-heavy. `node scripts/measure-field.mjs` (9×9 start bubble): 462 field
bodies (5.70/chunk, 36/81 chunks empty), min surface gap 6.09u, 0 bodies in
the 400u spawn void.

Density knobs raised for "viel mehr Asteroiden": target 5→7, bunch floor
0.12→0.34, bunch gain 1.5→2.1, cloud cut 0.45→0.40, cloud soft 0.25→0.2,
`ASTEROID_OCCUPANCY_MEAN` 0.184→0.368, `ASTEROID_CANDIDATE_GAIN` 2.6→5.2.

### Non-spherical shapes
- `SHAPE_WEIGHTS`: spinning_top 8, cratered_potato 10, rubble_pile 16,
  elongated_potato 18, craggy_rock 20, comet_nucleus 12, contact_binary 12,
  dwarf_planet 4 → 78 % of the pool is non-spherical archetypes; only the
  three roundish bodies stay, under a quarter of the field.
- `SCALE_JITTER` 0.14→0.62 in `src/entities/asteroid-models.js`: per-instance
  non-uniform stretch (shortest axis down to ~0.53 of the longest). The
  longest axis stays normalised to 1.0, so every rendered vertex lies inside
  the `spec.radius` hit sphere (v0.89.0 rim-accurate shots stay valid). The
  trade-off: on a squashed body the hit sphere is up to ~1.9× wider than the
  visible short axis, so a shot there counts as a hit even though it looks
  like it passes beside the rock.
- Live bubble: 462 field bodies → elongated 78, craggy 87, rubble 74, comet
  63, contact 61 (363/462 = 78.6 % non-spherical); cratered 38, spinning 43,
  dwarf 18.

### Giant streaming layer (radius > 300u)
- `chunks.js` builds a second lattice placer (`getGiantPlacer`, cached per
  system seed) over `ASTEROID_GIANT_CLASSES`. `collectGiantsNear({ systemSeed,
  x, z, factor = GIANT_STREAM_FACTOR })` returns every giant spec whose centre
  is within `factor × radius` (10.5R): deterministic, pure result, id
  `g-<band>-<i>-<j>`, `giant: true`, spin scaled ×0.15.
- Giants skip the cluster gate but keep the spawn-void ramp, the station hull
  capsule (v0.91.0) and all spacing rules (same-band hash priority, bigger
  giant exclusion, `ASTEROID_GAP`). Field chunks call `collectGiantsInRect`
  once and reject every candidate overlapping a giant (`extraOverlap`), so no
  field body can sit inside a giant.
- `src/systems/asteroid-field.js` keeps giant entities in the shared
  `entities` array + `giantById` map; the set refreshes when the ship has moved
  20u or 0.2s passed. `field.removeEntity(entity)` (used by `main.js` on every
  kill) detaches the body from `entities` and its owner (chunk batch or giant
  map), disposes it exactly once, and records a destroyed giant's id in
  `destroyedGiants` so it cannot stream back in when the ship returns.
  `clearAll()` disposes giants, clears `destroyedGiants` and resets the cache.
- Rendering (`asteroid-models.js` / `asteroid.js`, v0.97.0): library giants
  use ONE mesh at the finest baked LOD with the SAME shared, opaque, fogged
  material as the field (no clone, no `ownedMaterial`), castShadow off,
  receiveShadow off; the procedural fallback builds one detailed mesh at a
  fixed LOD. `isGiantSpec()` is the single giant predicate for both files.
  Giants never use the small-rock scale fade or the shadow caster and have
  NO opacity fade: the normal scene fog hides them at their 10.5R stream
  boundary (nearest edge ≥ 3 150u → FogExp2(0.0018) passes < 1e-13), so they
  emerge from the fog like any rock. The v0.92.0 fog-free translucent clone
  (opacity fade 3R..10R) read as a dark ghost that bloomed in over 7R of
  travel — removed. `dispose()` still releases a (legacy) `ownedMaterial`
  before the shared-asset early return.
- `split()` returns `[]` for a giant: one hit destroys it (lvl 3, 200 pts);
  explosion particles use the existing `explosionProfile`, which clamps at
  300u — a giant blast is therefore far smaller than the body.
- Camera: `src/scene.js` near/far 0.1/6 000 → 0.5/360 000 so the far plane
  covers `10.5 × 30 000 + 30 000 = 345 000u`. Field fog stays at FogExp2
  0.0018; only giants ignore it.
- Measured at the origin: **12 streamed giants**, 390u..23 067u radius
  (streamed so they can be flown to; opaque + fogged, hence invisible on the
  spawn skyline — v0.97.0). Earlier v0.92.0 numbers (opacity 0.24–0.97 on the
  skyline, e.g. `g-11-0--3` 18 225u at 8.0R) described the removed fade.
  `collectGiantsNear`
  at factor 30 returns 146 giants (98 above 3 000u) — those counts are NOT a
  density comparison because each band's 30R disc has a different area; the
  real density split is `giantShare`. Min field-giant gap 1 507.8u, min
  giant-giant gap 355.2u.

### Known limits / follow-ups
- Giants are destroyed by one hit (no split chain) and collide as spheres.
- The hit sphere circumscribes the stretched body (up to ~1.9× beyond the
  visible short axis), and giant explosions clamp at 300u.
- The asteroid spatial hash uses `cellSize = 2 × MAX_ASTEROID_RADIUS + GAP`
  = 60 006u so a 30 000u giant is found by the fixed 3×3 query; all bubble
  bodies then fall into 1–2 cells and the pair pass is effectively O(n²)
  (~110k checks/frame at 471 bodies). **Fixed v0.96.1**: one hash per frame
  in `processCollisions` — `asteroidHash` 126u (`2 × 60 + 6`) holds the 96 %
  bodies ≤ 60u and serves every query (pairs, ship, powerup, bullets); the
  ~21 larger bodies (60..30 000u, incl. the giants) stay out of the hash in
  one direct-scan list (`largeAsteroids` + `largeSet`, new `directSet` /
  `large` options on `findAsteroidPairs`, `findShipAsteroidHits`,
  `findAsteroidPowerupIndex`; indices still refer to the full `asteroids`
  array). Bullets with the mesh narrow-phase (all game asteroids) full-scan
  regardless of the hash. Measured: `collisionMsAvg` 26.6 ms → 2.5–3.1 ms,
  DEMO/PLAYING 60 fps at pixelRatio 1.0 (was 25–30 fps, adaptive scale
  0.5–0.6).
- The AI's `findNearest` (`src/entities/ai.js`) scores targets by centre
  distance without radius, so a giant can outrank a close chip, and there is
  no giant avoidance steering.
- The field chip band is lattice-capped: the measured 7.09/chunk is close to
  the target, but the chip share sits below its 62.4 % budget because dense
  chips thin each other via the same-band hash rule.

### Tests
- `tests/world.test.js`: 12-band ladder/chain checks, field budgets sum 100,
  giant `giantShare` sums 100 and matches fill/pitch², `collectGiantsNear`
  determinism + stream radius + giant-only + 100× giant visible from origin,
  giant/giant and field/giant no-overlap (99 chunks), updated shape weights +
  bucket boundaries.
- `tests/asteroid-models.test.js`: non-spherical jitter bounds + stretch share,
  giant library build (finest LOD only, shared fogged opaque material, no
  clone, no shadows, radius > 300 implies giant).
- `tests/asteroid.test.js`: giant entity (split [], opaque fogged material,
  visible at 2R..20R with opacity 1, never scaled by the small-rock fade,
  owned material disposed).
- `tests/asteroid-field.test.js` (new): giant streaming next to the chunk
  field, unique ids, no duplicates, `removeEntity()` disposes once and a
  destroyed giant never respawns after travel, `clearAll()` resets it.
- `tests/station.test.js` (v0.91.0) confirms giants stay out of the station
  capsule.
- Full run: 835/835 green, `npm run build` clean.
