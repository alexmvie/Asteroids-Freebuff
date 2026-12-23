import * as THREE from 'three';
import { ASTEROID_FIELD_MAX_RADIUS } from '../world/chunk-constants.js';

// ---------------------------------------------------------------------------
// v0.79.0 — Real NASA shape-model library for the asteroid field.
//
// The procedural shapes (noise-displaced icospheres / capsules) never read as
// real rock: noise gives blobs, not the boulder-strewn, crater-pocked
// silhouettes that OSIRIS-REx, Hayabusa, NEAR, Dawn and Mars Express actually
// photographed.
//
// The assets are baked offline by `scripts/blender/build_asteroid_library.py`
// from public-domain NASA shape models (see CREDITS.md), each with its REAL
// photographic albedo and, where the source ships one, a real normal map:
//
//   spinning_top      <- Bennu      (OSIRIS-REx OLA v21)
//   rubble_pile       <- Itokawa    (Hayabusa)
//   elongated_potato  <- Eros       (NEAR Shoemaker)
//   craggy_rock       <- Phobos     (Mars Express)
//   cratered_potato   <- Vesta      (Dawn FC HAMO)
//   comet_nucleus     <- 67P        (Rosetta)
//   contact_binary    <- Toutatis   (Goldstone radar)
//   dwarf_planet      <- Ceres      (Dawn)
//
// v0.81.0 — every archetype ships 3 shape variants x 3 LOD tiers (280 /
// 1100 / 4000 triangles), plus a 4th NEAR tier (10 000 triangles) where the
// source model can fill it (Bennu's 17.9 M-triangle OLA model, Phobos,
// Vesta). Every variant owns its material: its own photographic albedo
// (the real mosaic rolled by a third of a turn) and its own normal map
// baked from the high-poly mesh — so the texture no longer repeats per
// variant. Geometry + material are shared across the whole field, so a
// 300-asteroid bubble costs 12 geometries per archetype instead of 300
// displaced meshes.
// ---------------------------------------------------------------------------

/** Shapes, in the order their GLBs are loaded. */
export const MODEL_SHAPES = Object.freeze([
  'spinning_top',
  'rubble_pile',
  'elongated_potato',
  'craggy_rock',
  'cratered_potato',
  // v0.82.0 — 67P, Toutatis, Ceres: three more real bodies against repetition.
  'comet_nucleus',
  'contact_binary',
  'dwarf_planet',
]);

/**
 * LOD switch distances in GLB order: `lods[0]` is the coarsest tier
 * (l0, ~280 tris) and the last entry the finest.
 *
 * v0.81.0 — a fourth, NEAR tier (~10k tris, decimated straight from the
 * source photogrammetry, so the real Bennu boulder field is geometry now)
 * switches in at 10u. A radius-4 body at 10u fills a large part of the
 * screen, which is where boulders have to hold up.
 */
export const MODEL_LOD_DISTANCES = Object.freeze([100, 30, 10, 0]);

/**
 * Switch distances for a model that has `count` LOD tiers. The finest
 * tier is always at 0, so the table is right-aligned.
 *
 * @param {number} count 1..4
 * @returns {number[]}
 */
export function lodDistancesFor(count) {
  // 3-tier archetypes keep the original far/mid/close ladder; the NEAR tier
  // is inserted at 10u only when a 4th mesh exists.
  if (count >= 4) return [100, 30, 10, 0];
  if (count === 3) return [100, 30, 0];
  if (count === 2) return [100, 0];
  return [0];
}

/**
 * Per-instance non-uniform stretch of a unit-radius baked body.
 *
 * v0.92.0 — raised 0.14 -> 0.62: the user wants many more rocks that do NOT
 * look like a sphere. 0.62 lets the shortest axis drop to ~0.55 of the
 * longest one (max axis is normalised to 1.0 below, so the rim stays inside
 * the collision sphere), which turns the rounder NASA archetypes into
 * visibly ellipsoidal / lumpy bodies while keeping every vertex inside the
 * hit sphere the collision layer tests against.
 */
const SCALE_JITTER = 0.62;

let library = null;
let loadPromise = null;

/**
 * Deterministic 32-bit hash of an asteroid seed. Used to pick archetype,
 * variant and per-instance tilt — all three must be stable across reloads
 * and across LOD builds, so this never uses Math.random().
 *
 * @param {number} seed
 * @returns {number} unsigned 32-bit
 */
export function hashAsteroidSeed(seed) {
  let h = (Math.imul(seed | 0, 0x9e3779b1) >>> 0);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  return h >>> 0;
}

/**
 * Parse one loaded GLB scene into `{ shape, variants }`.
 * Mesh names follow `a_<shape>_v<variant>_l<lod>`; l0 = far, last = near
 * (the order the Blender bake exports them in).
 *
 * v0.81.0 — every variant carries its OWN material. The bake now gives
 * each variant a distinct photographic albedo (a rolled, re-toned copy of
 * the real mosaic) plus its own baked normal map, so a field of 300 rocks
 * no longer shows one repeated texture per archetype.
 *
 * @param {string} shape
 * @param {import('three').Object3D} root
 * @returns {{ shape: string, variants: Array<{ lods: import('three').BufferGeometry[], material: any }> } | null}
 */
export function parseAsteroidModelScene(shape, root) {
  const byName = new Map();
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const m = /^a_.+_v(\d+)_l(\d+)$/.exec(obj.name);
    if (!m) return;
    byName.set(`${m[1]}:${m[2]}`, { geometry: obj.geometry, material: obj.material });
  });
  if (byName.size === 0) return null;

  const variants = [];
  for (let v = 0; byName.has(`${v}:0`); v++) {
    const lods = [];
    for (let l = 0; l < 4; l++) {
      const entry = byName.get(`${v}:${l}`);
      if (!entry) break;
      lods.push(entry.geometry);
    }
    if (lods.length === 0) break;
    // The finest tier present carries the (only) per-variant material.
    const materialEntry = byName.get(`${v}:${lods.length - 1}`) || byName.get(`${v}:0`);
    variants.push({ lods, material: materialEntry.material });
  }
  if (variants.length === 0) return null;
  return { shape, variants };
}

/**
 * Load every archetype GLB once. Never rejects: on any failure (Node tests,
 * missing files, no WebGL context) it resolves to `null` and the asteroid
 * entity falls back to the procedural builders.
 *
 * @param {{ baseUrl?: string, shapes?: string[] }} [opts]
 * @returns {Promise<{ archetypes: Array<object> } | null>}
 */
export function loadAsteroidModels({ baseUrl = '/models/asteroids', shapes = MODEL_SHAPES } = {}) {
  if (library) return Promise.resolve(library);
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const loader = new GLTFLoader();
      const archetypes = [];
      // v0.83.0 — fetch in parallel. Eight sequential round trips made the
      // first frame wait for the whole library; one failing file now only
      // drops its own archetype instead of the whole library.
      const parsedScenes = await Promise.all(
        shapes.map(async (shape) => {
          try {
            const gltf = await loader.loadAsync(`${baseUrl}/asteroid-${shape}.glb`);
            return parseAsteroidModelScene(shape, gltf.scene);
          } catch (err) {
            console.warn(`[asteroid-models] ${shape}.glb failed:`, err?.message);
            return null;
          }
        }),
      );
      for (const parsed of parsedScenes) {
        if (!parsed) {
          console.warn('[asteroid-models] an archetype GLB was unusable — skipping');
          continue;
        }
        // Matte regolith. v0.97.0 — the library is rebuilt with the LOLA
        // DEM + lunar albedo recipe (`build_baked_asteroid_library.py`),
        // so the baked albedo already carries the reflectance; the tint
        // stays white.
        for (const variant of parsed.variants) {
          const mat = variant.material;
          if (!mat || !mat.isMeshStandardMaterial) continue;
          mat.color.setHex(0xffffff);
          mat.metalness = 0;
          mat.roughness = Math.min(1, Math.max(0.82, mat.roughness));
          // v0.81.0 — normal maps are BACK. v0.79.1 dropped the source
          // maps because they were baked for the ORIGINAL undecimated
          // mesh and no longer matched after decimation (bodies went
          // black). The bake now produces its own tangent-space map from
          // the source photogrammetry onto the FINAL mesh UVs, so the
          // tangent basis is correct by construction.
          if (mat.normalMap) {
            mat.normalMap.colorSpace = THREE.NoColorSpace;
            mat.normalScale.set(1, 1);
          }
          mat.flatShading = false;
          mat.needsUpdate = true;
        }
        archetypes.push(parsed);
      }
      if (archetypes.length === 0) return null;
      library = { archetypes };
      console.info(`[asteroid-models] loaded ${archetypes.length} NASA archetypes`);
      return library;
    } catch (err) {
      console.warn('[asteroid-models] library unavailable, using procedural shapes:', err?.message);
      return null;
    }
  })();
  return loadPromise;
}

/** Synchronous accessor for the loaded library (null until loaded). */
export function getAsteroidModelLibrary() {
  return library;
}

/** Test/SSR hook: drop the cached library and in-flight promise. */
export function resetAsteroidModelLibrary() {
  library = null;
  loadPromise = null;
}

/**
 * Pick a deterministic variant (with its unit-radius LOD geometries) plus
 * per-instance jitter for one asteroid spec.
 *
 * @param {{ archetypes: Array<object> }} lib
 * @param {{ seed: number }} spec
 * @returns {{ archetype: object, lods: import('three').BufferGeometry[], jitter: { sx: number, sy: number, sz: number, tilt: import('three').Quaternion } } | null}
 */
export function pickAsteroidVariant(lib, spec) {
  if (!lib || !lib.archetypes || lib.archetypes.length === 0) return null;
  const h = hashAsteroidSeed(spec.seed);
  // `spec.shape` is the data-model's shape taxonomy (SHAPE_TYPES) and maps
  // 1:1 onto an archetype, so the showcase labels and the chunk generator's
  // shape weights stay truthful. The hash is the fallback for specs without
  // a shape field (legacy fixtures, split children).
  const archetype = (spec.shape && lib.archetypes.find((a) => a.shape === spec.shape))
    || lib.archetypes[h % lib.archetypes.length];
  if (!archetype || archetype.variants.length === 0) return null;
  const variant = archetype.variants[(h >>> 8) % archetype.variants.length];
  // v0.81.0 — one material per variant (own albedo + own normal map).
  const lods = Array.isArray(variant) ? variant : variant.lods;
  const material = variant && variant.material ? variant.material : archetype.material;

  // Non-uniform stretch + a random tilt so 300 asteroids do not all show the
  // same face of the same body. Deterministic per seed.
  const j1 = ((h >>> 12) & 0xff) / 255;
  const j2 = ((h >>> 20) & 0xff) / 255;
  const axis = new THREE.Vector3(
    (((h >>> 4) & 0xff) / 255) - 0.5,
    (((h >>> 16) & 0xff) / 255) - 0.5,
    (((h >>> 24) & 0xff) / 255) - 0.5,
  );
  if (axis.lengthSq() < 1e-6) axis.set(0, 1, 0);
  axis.normalize();
  const tilt = new THREE.Quaternion().setFromAxisAngle(axis, j1 * Math.PI * 2);

  // v0.89.0 — normalise the stretch so the LONGEST axis is exactly 1.0.
  // The collision sphere is `spec.radius`, and the unit geometry's farthest
  // vertex sits at 1.0 (normalize_unit in the Blender bake), so any axis
  // stretched past 1.0 shows a visible rim the hit test cannot reach — that
  // was the "shot at the edge of an asteroid does not count" bug. With
  // max(sx, sy, sz) == 1 every rendered vertex lies inside the hit sphere.
  const stretch = {
    sx: 1 + (j1 - 0.5) * SCALE_JITTER,
    sy: 1 + (j2 - 0.5) * SCALE_JITTER,
    sz: 1 + (j1 * 0.5 + j2 * 0.5 - 0.5) * SCALE_JITTER,
  };
  const maxAxis = Math.max(stretch.sx, stretch.sy, stretch.sz);
  stretch.sx /= maxAxis;
  stretch.sy /= maxAxis;
  stretch.sz /= maxAxis;

  return {
    archetype,
    material,
    lods,
    jitter: {
      sx: stretch.sx,
      sy: stretch.sy,
      sz: stretch.sz,
      tilt,
    },
  };
}

/**
 * Build the `THREE.Group` + `THREE.LOD` for one spec from the library.
 * Returns null when the library is missing/empty (caller falls back).
 *
 * @param {{ lib?: object, spec: object }} opts
 * @returns {import('three').Group | null}
 */
/**
 * v0.92.0 — Is this spec a giant body (own streaming layer)?
 * A giant is flagged (`spec.giant`) or simply larger than the 300u field
 * ceiling. One helper so every render layer uses the same predicate.
 *
 * @param {object} spec
 * @returns {boolean}
 */
export function isGiantSpec(spec) {
  return !!(spec && (spec.giant || spec.radius > ASTEROID_FIELD_MAX_RADIUS));
}

export function buildAsteroidFromLibrary({ lib = library, spec } = {}) {
  const picked = pickAsteroidVariant(lib, spec);
  if (!picked) return null;

  // v0.92.0 — giant bodies (radius > 300u, streamed by collectGiantsNear):
  // ONE mesh at the finest baked LOD, no LOD switching (every LOD distance
  // is meaningless for a body that is kilometres wide).
  // v0.97.0 — giants use the SAME fogged, opaque shared material as every
  // field rock: the scene fog hides them completely at their 10.5R stream
  // boundary (0.0018 density leaves ~1e-14 of the light there) and lets them
  // emerge like any other rock. The old fog-free translucent clone read as
  // a dark ghost that bloomed in over 7R of travel; there is no per-entity
  // material anymore.
  const isGiant = isGiantSpec(spec);
  if (isGiant) {
    const giant = new THREE.Group();
    const geometry = picked.lods[picked.lods.length - 1];
    const material = picked.material || picked.archetype.material;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    const lod = new THREE.LOD();
    lod.addLevel(mesh, 0);
    giant.add(lod);
    const r = spec.radius;
    giant.scale.set(r * picked.jitter.sx, r * picked.jitter.sy, r * picked.jitter.sz);
    lod.quaternion.copy(picked.jitter.tilt);
    giant.userData.lod = lod;
    giant.userData.meshes = [mesh];
    giant.userData.giant = true;
    // Geometry + material are shared with the rest of the field.
    giant.userData.sharedAssets = true;
    giant.userData.ensureLodForDistance = () => {};
    giant.userData.ensureAllLodLevels = () => {};
    return giant;
  }

  const group = new THREE.Group();
  const lod = new THREE.LOD();
  const distances = lodDistancesFor(picked.lods.length);
  const meshes = picked.lods.map((geometry, i) => {
    const mesh = new THREE.Mesh(geometry, picked.material || picked.archetype.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    lod.addLevel(mesh, distances[i] ?? 0);
    return mesh;
  });

  // Geometry is unit radius, so the parent's scale carries the real size.
  const r = spec.radius;
  group.scale.set(r * picked.jitter.sx, r * picked.jitter.sy, r * picked.jitter.sz);
  // Tilt the body itself: `update()` drives the outer group's spin/orientation.
  lod.quaternion.copy(picked.jitter.tilt);

  group.add(lod);
  group.userData.lod = lod;
  group.userData.meshes = meshes;
  // The whole field shares these geometries + the archetype material, so
  // dispose() must not release them.
  group.userData.sharedAssets = true;
  group.userData.ensureLodForDistance = () => {};
  group.userData.ensureAllLodLevels = () => {};

  return group;
}
