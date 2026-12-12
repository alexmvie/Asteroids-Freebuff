# 3D Asteroids → Elite — Design Spec

A living design document for the chunked asteroid-field foundation. This is the source of truth for the data model; code artifacts live alongside it in `src/world/`.

> **Project direction:** A 3D, open-space Asteroids MVP that doubles as the jumping-off point for an Elite-style game. The MVP flies on a 2D plane (XZ); the architecture is designed so 6DOF, hyperspace, and trading can be added without refactor.

---

## 1. Locked Constants

| Constant | Value | Notes |
|---|---|---|
| `CHUNK_SIZE` | `200` | World units per chunk side |
| `BUBBLE_RADIUS_CHUNKS` | `3` | 7×7 = 49 active chunks around ship |
| `STREAMING_MARGIN_CHUNKS` | `1` | Soft pre-load margin beyond the active bubble |
| `MIN_ASTEROIDS_PER_CHUNK` | `1` | Lower bound when density > floor |
| `MAX_ASTEROIDS_PER_CHUNK` | `12` | Upper bound in dense pockets |
| `DENSITY_FLOOR` | `0.1` | Below this, chunk spawns 0 asteroids (voids) |
| `RECENTLY_EVICTED_TTL_S` | `10` | Soft cache TTL for fast re-entry |
| `MAX_ASTEROID_DRIFT` | `0.5` | u/s, ambient drift cap |
| `PLAY_PLANE_Y` | `0` | Reserved Y; unused in 2DOF MVP |
| `INITIAL_SYSTEM_SEED` | `0xA570E210` | MVP constant; replaced on hyperspace |

Constants are exported from `src/world/constants.js` and consumed by the rest of the codebase.

---

## 2. Data Types (JSDoc)

Authoritative typedefs live in `src/world/types.js`. Quick reference:

```ts
type Vec3 = { x: number, y: number, z: number };
type AsteroidSize = 0 | 1 | 2;            // large, medium, small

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
// Chains: 30 → 15 → 7.5 → dust · 18 → 9 → dust · 12 → 6 → dust · 6 → dust.
// `split()` returns [] below the floor, and the caller removes the body.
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
- Spawn count: `lerp(MIN, MAX, density)`, rounded to int.
- If `density < DENSITY_FLOOR` → spawn 0 (void zones).
- `simplex2` is hand-rolled (~80 lines, MIT-style, no npm dep).

---

## 5. Chunk Generation (pure function)

```js
function generateChunk(id) {
  const rng = mulberry32(hashChunk(id.cx, id.cz, id.systemSeed));
  const density = densityAt(id.cx, id.cz, id.systemSeed);
  const count = density < DENSITY_FLOOR
    ? 0
    : Math.round(lerp(MIN_ASTEROIDS_PER_CHUNK, MAX_ASTEROIDS_PER_CHUNK, density));

  const asteroids = [];
  for (let i = 0; i < count; i++) {
    const size = pickSize(rng);  // large biased toward low density, small toward high
    asteroids.push({
      id: `${id.cx}-${id.cz}-${i}`,
      position: { x: (id.cx + rng()) * CHUNK_SIZE, y: 0, z: (id.cz + rng()) * CHUNK_SIZE },
      // v0.84.0 — tier base x deterministic jitter (1.0..1.25), clamped to
      // MIN_ASTEROID_RADIUS. Tier radii are 18 / 12 / 6 / 30 (6× / 4× / 2× /
      // 10× SHIP_RADIUS), so a hit can halve a body and still land on a tier
      // that exists; below 6u a hit destroys it instead of splitting.
      radius: Math.max(MIN_ASTEROID_RADIUS, sizeRadius(size) * radiusJitter(seed, size)),
      size, axis: randomUnitVec3(rng), spin: lerp(0.1, 0.8, rng()),
      velocity: randomDriftVec3(rng, MAX_ASTEROID_DRIFT),
      seed: (rng() * 1e9) | 0,
    });
  }
  return { id, asteroids, densityNoise: density, generated: true };
}
```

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

---

## 7. Determinism Guarantees

- ❌ **No `Math.random()`** anywhere in chunk generation, asteroid splits, or AI targeting against field content.
- ❌ **No frame-counter or time-based seeding** — same world coord always produces the same chunk.
- ✅ **Split asteroids are transient**: if the player flies out and back, the original parent regenerates (children are lost). This is fine for MVP and a non-issue because splits only happen inside the active bubble.
- ⚠️ **Floating-point precision** at huge world coords is a known concern; for MVP it's fine (no player reaches 10⁶ units). For Elite, we'd add a "local space" origin-shift on system jump. **Documented as future-work.**

---

## 8. Performance Budget (rough)

- 49 active chunks × 6 avg asteroids ≈ **300 asteroids** live.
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
| bullet ↔ asteroid | `findBulletHits` (discrete + swept XZ, hash broad-phase) | bullet despawns, asteroid splits, score + power-up drop |
| bullet ↔ ship | `findBulletShipHits` (both pools vs all ships) | bullet despawns, hull damage (shield-aware), pirate −1 HP |
| asteroid ↔ asteroid | `findAsteroidPairs` (hash) | mass-weighted separation + elastic bounce, restitution 0.5 |
| ship ↔ asteroid | `findShipAsteroidHits` (hash) | full separation push, two-body impulse (rock mass = r³, restitution 0.35), damage = `impactDamage(closingSpeed)` |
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
| `SHIP_ASTEROID_RESTITUTION` | 0.35 | bounciness of a ship ↔ rock hit |
| `IMPACT_DAMAGE_PER_SPEED` | 0.22 | damage per u/s of closing speed (v0.82.1, was 0.55) |
| `IMPACT_DAMAGE_MIN` / `IMPACT_DAMAGE_MAX` | 6 / 30 | damage clamp (a graze cannot kill, a full ram cannot overkill) |
| `RAM_DAMAGE_MIN_SPEED` | 25 u/s | slower rams bounce but do not damage |
| `SHIP_IMPACT_COOLDOWN_S` (`src/main.js`) | 0.35 s | per-hull contact-damage throttle (push runs every frame) |

#### Behaviour changes

- Ships are solid: player ↔ pirate, pirate ↔ pirate and pirate ↔ rock all separate and exchange momentum. Pirate ↔ pirate is bump-only (no damage) so ramming is not a free kill; the demo NPC is bump-only (it has no HP model).
- A survivable asteroid hit **no longer teleports the hull to the spawn**. The bounce separates it and the hit costs energy by impact speed. Only a lethal hit resets.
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

---

## 9. Elite-Readiness Hooks

Designed in now, built later:

- **`World.systemSeed`** slot is already there → hyperspace just changes this and clears `active` + `recentlyGone`.
- **`hashChunk`** accepts arbitrary `systemSeed` → different "star systems" produce entirely different universes.
- **Pure functions** make this trivially unit-testable.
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
| World coordinate origin | True world space | Local space with origin shift (Elite-scale) |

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
| `src/world/chunk-constants.js` | `CHUNK_SIZE`, `BUBBLE_RADIUS_CHUNKS`, `STREAMING_MARGIN_CHUNKS`, `MIN/MAX_ASTEROIDS_PER_CHUNK`, `DENSITY_FLOOR`, `RECENTLY_EVICTED_TTL_S`, `INITIAL_SYSTEM_SEED`, `MAX_ASTEROID_DRIFT`, `PLAY_PLANE_Y`, `NEBULA_RENDER_THRESHOLD` |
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
