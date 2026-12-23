# Blender Asteroid Pipeline (`scripts/blender/`)

Branch: `blender-asteroid-pipeline`. Goal: model asteroids in Blender, bake
real PBR maps (albedo / normal / roughness / AO) with Cycles, export GLB, and
use the results in the game — replacing or augmenting the current fully
procedural `src/entities/asteroid.js` path.

## Status

| Step | State |
|---|---|
| Blender 5.2.0 LTS install (Homebrew cask) | ✅ `brew install --cask blender` (headless verified: `blender --background --python-expr "import bpy"`) |
| POC: model → displace → UV → bake → GLB | ✅ `generate_asteroid.py` (run it, see below) |
| Game wiring (GLB as showcase entry / field variant) | ✅ v0.73.2: `public/models/asteroid-42.glb` committed; showcase entry index 5 ("Asteroid · Blender Baked (Cycles)"), lazy GLTFLoader + shadow tags + turntable. Browser-verified. |
| Quality loop (render → compare vs NASA/AAA → refine) | ⏳ next (reuse `scripts/showcase-capture.mjs` + the A/B measurement pattern from SSAO) |

## Blender-MCP — honest feasibility assessment (2026-08-08)

**Can I drive Blender via `blender-mcp` (ahujasid/blender-mcp)?**

- blender-mcp needs **three pieces**: (1) Blender running **with GUI** + the
  addon's socket server (port 9876) started via the "Connect to Claude" button,
  (2) the `uvx blender-mcp` server process, (3) an **MCP client** that registers
  the server (Claude Desktop / Cursor / VS Code / OpenCode).
- This environment has **no MCP client tool** — I cannot register a server, so
  the "LLM interactively clicks in Blender through MCP" flow is not available
  from here.
- **What IS available and strictly better for assets:** Blender headless
  (`blender --background --python script.py`). Deterministic, CI-style,
  reproducible, testable — the standard production path for procedural asset
  generation + Cycles baking. The modeling/baking result is identical to what
  MCP would produce, minus the GUI.
- **Hybrid option:** if you run Blender + the MCP addon on your machine with
  Claude Desktop (or another MCP client), you can drive it interactively
  yourself. The scripts in this folder are the artifact-oriented path; they
  don't depend on any MCP setup.
- **`bpy` via pip is NOT an option on macOS** (official wheels are Windows/Linux
  only). Install = Homebrew cask (done) or official dmg.

## Pipeline (what `generate_asteroid.py` proves)

1. **Model** — icosphere at the game's radius; radial displacement by a
   deterministic hash-noise (same math family as `src/entities/asteroid.js`,
   so per-`seed` asteroids stay reproducible). `--detail 6` = 20480 faces
   (~10K verts) = the three.js `IcosahedronGeometry` detail-5 equivalent
   (Blender counts `20·4^(n-1)` faces for `subdivisions=n`; three.js counts
   `20·4^d`).
2. **Features** — deterministic crater bowls (negative carve + rim) + boulder
   mounds (positive), placed from the seed — the Bennu/Ryugu surface
   hierarchy the game already uses. Both are CLAMPED to the game's limits
   (±0.5r crater / +0.45r boulder) so stacked features can't explode the
   silhouette.
3. **UV** — deterministic SPHERICAL projection (game's icosphere convention
   `U = atan2(z,x)/2π + 0.5`, V normalized over the ACTUAL displaced vertex
   y-bounds). Replaces smart-project (packed islands into ~17% of the
   texture → baked maps read near-black). The icosphere operator's default
   UVMap is removed first so ours is the ONLY layer (else bake+export use
   the operator's half-empty TEXCOORD_0).
4. **Bake** (Cycles, CPU, low samples for iteration speed) —
   `DIFFUSE` (albedo), `NORMAL` (tangent), `ROUGHNESS`, `AO` at 1024².
5. **Export** — GLB via `bpy.ops.export_scene.gltf` with embedded PNG maps.
   The game's `GLTFLoader` (already used by `ship.js` / `powerup.js`) can load it.

## v0.73.3 — correctness fixes (user: "geometrie ist falsch und texturen fehlen total")

- **Geometry explosion** (maxR=72.56 on a radius-8 body): `hash3` used
  `s - int(s)` (truncation toward zero) instead of the game's
  `Math.sin(...) * 43758.5453` + `s - Math.floor(s)`; at negative lattice
  coords `int()` truncates toward 0 → negative hashes → fbm escapes [0,1]
  (measured n=-16.97) → the unclamped base silhouette exploded. `noise3`'s
  lattice had the same `int()`-vs-`floor` bug. Both now mirror
  `src/geometry/noisy-icosphere.js` exactly (sin + floor): maxR 12.63,
  minR 4.87.
- **Geometry self-check** (fail-fast): after displacement, min/max vertex
  radius must be in `[0.1·radius, 2.5·radius]`; otherwise the bake aborts
  with a clear message instead of shipping a broken GLB. Bounds are looser
  than the theoretical clamp envelope (0.2r–2.15r) so valid crater-floor
  vertices don't false-fail, but far tighter than the ±53u regression.
- **Unlit albedo bake** (code-review fix, verified on Blender 5.2.0): a bare
  `bpy.ops.object.bake(type='DIFFUSE')` bakes direct+indirect diffuse (sun +
  shadow baked INTO the albedo — wrong under the game's dynamic sun). The
  script passes `pass_filter={'COLOR'}` — the standard operator enum-set
  kwarg on 3.x/4.x/5.x. (`use_pass_*` props are neither operator kwargs nor
  `scene.render.bake` props on 5.x — introspected via
  `bpy.ops.object.bake.get_rna_type().properties`; they raise `TypeError`.)
- **Textures missing**: the baked maps were saved to disk but the procedural
  Noise/Mix nodes are not glTF-exportable → the GLB shipped `hasTextures:
  false`. The 4 baked images are now wired into Base Color / Roughness /
  Normal (via a Normal Map node) / Occlusion, and the procedural nodes are
  removed before export. **The glTF exporter drops the Occlusion link, so the
  GLB embeds 3 maps (albedo/normal/roughness); the AO stays disk-only** —
  fine for the game (SSAO pass + `aoMap` would need a separate `uv2`
  anyway), the PNG remains for future texture work.
- **Brighter albedo**: the old material fed `noise.Fac` (avg ~0.5) into Base
  Color on a dark 0.45 base → baked albedo near-black (0.10). A Mix node now
  blends light tan with dark brown (target range [0.38..0.62]);  measured baked albedo mean 162 (unlit), roughness 232 (~0.91), AO 215,
  normal exact canon (R=G=128, B=255).

## Run

```bash
# from repo root (Blender is on PATH via brew)
blender --background --python scripts/blender/generate_asteroid.py -- \
  --seed 42 --radius 8 --detail 6 --out artifacts/blender

ls artifacts/blender
# -> asteroid-42.glb, asteroid-42-albedo.png, asteroid-42-normal.png,
#    asteroid-42-roughness.png, asteroid-42-ao.png
```

## Space-cover reconstruction (`build_space_cover.py`)

A second, independent pipeline in this folder: a 3D reconstruction of the
classic painted space-battle cover (twin-engine interceptor, blue capital
ship, red giant, ring gate, planet, station, rocks, laser beams).

- **Approach**: headless Blender + `bpy`/`bmesh` only. `blender-mcp` was
  evaluated and rejected for this environment (it needs a GUI Blender, the
  add-on socket and an MCP client). The agent-skill loop (spec → blockout →
  detail → materials → measured views) is what the script follows.
- **Reusable kit**: `lib/hardsurface.py` (bmesh boxes, lofts, slabs, cylinders,
  tori, spheres, bevels, box UVs, joins, parent groups, beams) and
  `lib/textures.py` (procedural hull panels, rock, planet, equirect nebula,
  radial glow).
- **Run**:
  ```bash
  blender --background --python scripts/blender/build_space_cover.py
  # fast iteration: add `-- --quick`; skip renders: `-- --no-render`
  ```
- **Outputs**: `artifacts/space-cover/*.png` (cover + fighter + cruiser + wide
  views) and `public/models/space-cover-{fighter,cruiser,scene}.glb`.
- **Viewer**: `space-battle.html` + `src/space-battle-viewer.js` (three.js,
  OrbitControls, UnrealBloom). Start Vite and open `/space-battle.html`.
- **Gotcha**: set `image.colorspace_settings.name` BEFORE writing
  `image.pixels`; doing it after silently zeroes the whole generated texture.

## Baked asteroid showcase set (`build_baked_asteroids.py`) — v0.95.1

The six `Baked Asteroids` viewer GLBs (moon potato, spinning top, cratered
potato, rubble pile, elongated potato, craggy rock) are rebuilt headless from
the asteroidized LOLA DEM + lunar albedo in `artifacts/moon-data/`:

```bash
blender --background --python scripts/blender/build_baked_asteroids.py
blender --background --python scripts/blender/build_baked_asteroids.py -- --only craggy_rock
```

Per shape: 256×128 UV-sphere grid with split u-seam (equirect UVs), a
shape-specific base body (all star-shaped so radial displacement stays
single-shell), radial DEM relief (0.55–0.70 u on radius 8), an analytic
2048×1024 tangent-space normal map (true surface normal dotted into the base
body's tangent frame; same green-inverted encoding as
`artifacts/moon-data/gen_normal_asteroid.py`), 1024×512 lunar albedo rolled per
shape, WebP-embedded GLB at `public/models/asteroid-*.glb` (~2.4 MB each).
The maps are also written to `artifacts/baked-asteroids/` for inspection.
Per-shape tint is applied at load time in `src/systems/showcase.js`.

NASA library cleanup: `node scripts/clean-asteroid-glb.mjs` removes floating
disconnected triangle islands (<1 % of a mesh, ≤64 tris) from
`public/models/asteroids/*.glb` (v0.95.1: 48 stray triangles in Bennu
`spinning_top` variant 3).

## Next steps

1. **Done (v0.73.2)** — `asteroid-42.glb` is wired into the showcase (lazy
   GLTFLoader in `src/systems/showcase.js`, shadow-tagged, turntable, index 5).
   To swap in a re-bake: overwrite `public/models/asteroid-42.glb` (keep the
   name — the regression test checks the magic bytes) and reload.
2. **Quality loop** — bake a batch (all 5 shape archetypes × several seeds),
   capture via `showcase-capture.mjs`, compare against NASA imagery + the
   current procedural field (use `measure-ssao-ab.py` style pixel metrics),
   iterate on displacement, crater scale, and bake samples/margin.
3. **Y-flip check** — Blender bakes tangent normals in its own convention; the
   glTF exporter usually flips on export, but verify against the current
   `normalScale` handling in `createAsteroidMaterial` when wired in. v0.73.3
   measured the embedded normal map at the exact tangent-space canon
   (R=G=128, B=255) and flipping `normalScale.y` changed nothing visually in
   the browser — no flip needed so far.
4. **Batch bake** — the next quality-loop step: bake all 5 archetypes ×
   several seeds with this (now correct) pipeline, then run the NASA/AAA
   comparison.

## Space station 'Kestrel Deep' (`build_space_station.py`)

Huge orbital station with an Alien 4 (USM Auriga) style hangar bay: old
riveted steel, submarine rib frames, catwalks, hazard stripes, sodium work
lights, chasing running lights and red/green position lights.

- **Scale model**: 1 world unit ~ 2 m. Ship = 6 u, station ~1270 u (~2.5 km),
  habitat ring R = 300 u (664 u outer), hangar mouth 112 x 72 u.
- **Modules** (`scripts/blender/station/`): `kit.py` (textures, materials,
  placement helpers, hull signs), `dims.py` (shared dimensions),
  `hangar_ext.py` (portal, armour, roof, flanks, cargo pods), `hangar_bay.py`
  (bay interior), `spine.py`, `ring.py`; `build_space_station.py` is the
  orchestrator (build, join per material, previews, GLB export).
- **Textures** (v0.95.2): `lib/pbr_textures.py` generates tileable PBR sets
  (albedo, tangent normal, ORM) with numpy for `hull_grimy`, `hull_plates`
  (2048²), `hull_light`, `hull_dark` (1024²) and `hazard` (1024²); world-scale
  box UV tiles them at 80 / 96 / 72 / 56 / 16 u. Detail: welded plates,
  embossed weld seams with bead ripple, 2-px rivets with halo, hatches with
  grab bars, recessed vents, conduits, bolted access covers, stencilled
  service codes, oil drips, seam-fed rust, bare-metal edge wear, grit/pitting;
  normal + AO come from the height field (pixel constants scale with the map
  size). `pbr_sign_atlas` paints a 1024² atlas of hull signs (5×7 bitmap
  font: KD-07, KESTREL DEEP, BAY 01, DANGER, …); flat sign quads use
  `kit.put_sign(index, w, h, loc, yaw)`. The GLB embeds the maps as WebP
  (`export_image_format='WEBP'`). All materials are single-sided
  (`use_backface_culling=True` → `doubleSided:false`) to keep nested solids
  from z-fighting on interior faces.
- **Geometry** (v0.95.2, 103 524 tris): chamfered armour slabs with
  layered front plates and signs, two-step portal collar with hazard strips
  and 45° docking guide fins, ribbed flanks with plates/vents/pipe runs,
  buttress wings, roof tank farm, stepped 3-tier command tower, masts, dishes,
  radiators, greebles, cargo pods; bay with 5 shaped dark rib frames, wall
  bays, catwalks on brackets, octagonal layered landing pad with 4 clamp arms,
  deck guide lights and '01' sign, truss crane bridge, 4-leaf blast door;
  spine with ribbed neck, open 6-chord truss bay, cargo band (6 pods +
  6 tanks), static hub sleeve with 6 service arms, tank farm, reactor with 4
  radiator arrays, tail cone with 3 detailed bells and mast; `HabitatRing`
  empty (rotating ring node) with 16 arc-prism segments (window rows behind
  mullions, rim running-light strips, fins / service modules), 6 truss spokes
  and hub drum. Objects are joined per material into 36 single-material
  meshes (low draw-call count).
- **Run**:
  ```bash
  blender --background --python scripts/blender/build_space_station.py
  # faster iteration: add `-- --quick`; skip renders: `-- --no-render`
  ```
- **Outputs**: `public/models/space-station.glb` (6.53 MB), preview renders
  in `artifacts/space-station/` (`station-hero`, `station-mouth`,
  `station-mouth-front`, `station-bay-inside`, `station-overview`,
  `station-ring`, `station-tail`).
- **Gotchas**: the preview camera needs `clip_end = 12000` — the default 1000
  silently clips the spine and ring. Bevel segments multiply vertex count
  fast (`put_box` defaults to `seg=1`; EEVEE is fine, but the GLB grows by
  ~2× per segment). Landscape hero shots use 4 preview-only point lights in
  the bay (removed before export). No coplanar faces: `_mirror_x` (not
  `_mirror_y`) mirrors the (x,y) polygons of `put_prism(..., axis='z')`; slabs
  butt against walls instead of overlapping them; decals/signs sit 0.5–0.8 u
  proud of their surface so 24-bit depth at 500–1500 u cannot resolve them as
  equal. **v0.96.1 coplanar audit** (Blender: same-facing triangles, normals
  < 0.1° apart, plane gap < 0.2 u, overlap > 0.02 u²): 453 pairs / 1 928 u²
  → 23 pairs / 60 u², all hidden. Recurring traps: two boxes of different
  size attached to the same face share the same front/rear plane (pipe clamps
  at the same `yy`, pod pipes ending on the block face, rib strip vs work-light
  housing); a box placed 0.1 u proud of a larger one still z-fights (ring hub
  housing r 95 vs spoke post r 104.1 → housing r 94); sectors that overlap
  radially share their angular end faces (ring radiator fin 338..354 vs
  353..357 → butt at 353); a narrowed crossbar must match the gap it spans
  (blast-door header 121 → 97.3 u = pillar inner faces at ±48.65, a 96 u
  header left a 0.65 u slit). Fix by butt joints, staggered positions or a
  clear ≥ 0.5 u step, never by a 0.1 u shift.
- **Game wiring**: `src/entities/station.js` + `src/world/station-footprint.js`;
  see SPEC.md §19.
