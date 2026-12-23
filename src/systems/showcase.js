import * as THREE from 'three';
import { createAsteroidFromSpec, applyRealisticTextures } from '../entities/asteroid.js';
import { createShip, loadShipModel } from '../entities/ship.js';
import { createPowerUp } from '../entities/powerup.js';
import { SHAPE_TYPES } from '../world/chunk-constants.js';
import { SUN_DIRECTION } from '../scene/lighting-constants.js';
import { loadStationModel } from '../entities/station.js';
import { loadAsteroidModels } from '../entities/asteroid-models.js';

// ---------------------------------------------------------------------------
// v0.72.0 — Object-Viewer Showcase mode.
//
// A second, game-free demo mode that reuses the game's EXACT rendering
// setup (the same THREE.Scene, camera, sun/lighting, nebula, starfield,
// shadow map + ACES tone mapping from createScene) but runs none of the
// game logic: no streaming, no collisions, no AI, no score. It presents
// every 3D object the game can produce — all 5 asteroid shapes × 5
// texture sets, the Blender-baked asteroid (v0.73.2), the player ship,
// a pirate ship, and all 6 power-up types — one at a time on a
// rotating turntable, like a character-select screen.
//
// Controls (while active):
//   → / ←      next / previous object
//   ↑ / ↓      next / previous texture variant (asteroids only)
//   drag        orbit the camera around the object (v0.72.3)
//   wheel       zoom in / out (v0.72.3)
//   F1 / Esc   leave the showcase, return to the game
//
// Activation: F1 toggles at runtime; the `#view-toggle` HUD button
// calls the same toggle; `?showcase` in the URL boots straight into
// the mode (used by the screenshot/iteration loop). The automation
// handle `window.__showcase` exposes { next, prev, texNext, texPrev,
// getLabel, getIndex, getCount, isActive, activate, deactivate } so
// headless scripts can walk every object and capture screenshots.
//
// While active, `document.body` carries the class `showcase-active`
// so CSS can hide the game HUD (score/energy/message) that would
// otherwise overlap the object-viewer label at the bottom of the
// screen.
//
// Isolation strategy: when active, every scene mesh that is NOT marked
// `userData.showcaseKeep` (sun/corona/nebula/lights/starfield) and NOT a
// showcase entry is hidden; the ORIGINAL visible flag of each hidden
// mesh is remembered and restored on deactivate, so DEMO-state
// visibility rules (AI ship visible, player ship hidden, ...) survive
// the round-trip untouched.
// ---------------------------------------------------------------------------

const ASTEROID_SHAPE_ORDER = [
  SHAPE_TYPES.SPINNING_TOP,
  SHAPE_TYPES.CRATERED_POTATO,
  SHAPE_TYPES.RUBBLE_PILE,
  SHAPE_TYPES.ELONGATED_POTATO,
  SHAPE_TYPES.CRAGGY_ROCK,
  // v0.82.0 — 67P, Toutatis, Ceres.
  SHAPE_TYPES.COMET_NUCLEUS,
  SHAPE_TYPES.CONTACT_BINARY,
  SHAPE_TYPES.DWARF_PLANET,
];

const POWERUP_TYPE_ORDER = ['shield', 'speed', 'energy', 'credits', 'hull', 'weapon'];

// v0.90.0 — ship entries. Each loads the SAME GLB the game uses (player:
// skyfighter.glb, enemies: the two recoloured pirate variants built by
// scripts/blender/build_pirate_ships.py). Before this, the viewer showed
// the procedural placeholder ship instead of the real asset.
const SHIP_ENTRIES = [
  {
    id: 'player',
    label: 'Player Ship · Skyfighter',
    url: '/models/skyfighter.glb',
    dist: 12,
    height: 3.2,
  },
  {
    id: 'pirate-raider',
    label: 'Pirate Ship · Crimson Raider',
    url: '/models/pirate-raider.glb',
    dist: 12,
    height: 3.2,
  },
  {
    id: 'pirate-vulture',
    label: 'Pirate Ship · Violet Marauder',
    url: '/models/pirate-vulture.glb',
    dist: 12,
    height: 3.2,
  },
];

// ---------------------------------------------------------------------------
// v0.73.2 — Blender-baked asteroid GLBs (branch
// `blender-asteroid-pipeline`). v0.73.4 — all 5 baked archetypes
// (spinning top / cratered potato / rubble pile / elongated potato /
// craggy rock), one showcase entry each, loaded lazily with
// GLTFLoader (same pattern as powerup.js's per-type GLB cache).
// Node/test environments get null (no browser fetch), so the entry
// builds an empty wrapper that stays invisible; the browser path swaps
// in the baked Cycles mesh + PBR maps once the GLB resolves.
// ---------------------------------------------------------------------------
// v0.73.7 — Blender-GLB material fix applied at load (quality-loop
// findings, "das alles sieht einfach nur falsch aus — licht, material,
// textur"): the baked Blender maps are unusable and are REPLACED by the
// game's proven texture sets (applyRealisticTextures from asteroid.js):
//
//   • NORMAL bake: the high-poly selected-to-active bake silently
//     produced FLAT 128/128/255 maps for every icosphere archetype
//     (byte-identical PNGs across shapes+seeds; only the capsule
//     worked) and the GLB embedding carried garbage B-channel content
//     (mean 146, dev 108 vs canonical ~255) that rendered as glitchy
//     black/white banding. The 20480-tri geometry carries the macro
//     relief itself; the game's normal maps (normalScale 1.5) add the
//     regolith micro-shadows the accepted procedural look depends on
//     (measured dark% 1.3 → 8.3, std 17.8 → 23.7 — matching the
//     procedural 21.9).
//   • ALBEDO bake: v0.73.4-era bakes landed at mean ≈162 sRGB (~0.64)
//     — ~5× brighter than the procedural regolith AND saturating the
//     game's ACES tonemapper (a runtime tint was useless: even 0.03
//     still rendered at mean 63 vs the procedural 36). The pipeline now
//     bakes at ≈55 sRGB (generate_asteroid.py v0.73.7), but the load-
//     time texture replacement makes the baked albedo moot anyway.
//
// The tangent bases match because the Blender bake uses the game's
// spherical UV convention (U = atan2(z,x)/2π+0.5, V over y-bounds), so
// three.js computes the same tangent frame on both meshes.
// texSet per entry: 1 carbonaceous (Bennu), 2 stony (Itokawa), 3 basalt,
// 4 ice-rock (Eros), 5 nickel-iron — 1:1 with the archetype names.

const BLENDER_ASTEROID_ENTRIES = [
  // dist per baked extent (measured maxR from the GLB bakes): a
  // radius-8 body at dist 24 fills ~50% of the frame; the elongated
  // 1.6x stretch + craggy displacement reach maxR 18.1 / 14.2 and
  // would crop at dist 24, so they frame farther out.
  // v0.73.8 — Moon Potato (texSet: null): real LOLA lunar DEM relief
  // displaced onto a 64k potato high-poly, decimated to ~34k tris and
  // normal-baked high→low; it KEEPS its own baked maps (NASA moon
  // color + tangent-space normal) instead of the game texture sets.
  // v0.95.0 — all six baked GLBs are rebuilt by
  // scripts/blender/build_baked_asteroids.py with the Moon-Potato recipe
  // (real LOLA DEM relief + analytic normal map + lunar albedo, equirect
  // UVs). They keep their own baked maps (texSet: null) and differ only
  // by a subtle per-shape material tint (material.color multiplies the
  // albedo map).
  { url: '/models/asteroid-moon-potato.glb', label: 'Blender · Moon Potato (LOLA DEM)', dist: 26, texSet: null, tint: 0xffffff },
  { url: '/models/asteroid-spinning_top-42.glb', label: 'Blender · Spinning Top (Bennu/Ryugu)', dist: 24, texSet: null, tint: 0xdedad2 },
  { url: '/models/asteroid-cratered_potato-42.glb', label: 'Blender · Cratered Potato', dist: 30, texSet: null, tint: 0xcfc8bd },
  { url: '/models/asteroid-rubble_pile-42.glb', label: 'Blender · Rubble Pile (Itokawa)', dist: 24, texSet: null, tint: 0xc4beb4 },
  { url: '/models/asteroid-elongated_potato-42.glb', label: 'Blender · Elongated Potato (Eros)', dist: 38, texSet: null, tint: 0xdcc5ac },
  { url: '/models/asteroid-42.glb', label: 'Blender · Craggy Rock', dist: 32, texSet: null, tint: 0xb9b3aa },
];
const _blenderGlbCache = new Map(); // url -> THREE.Group | null
const _blenderGlbLoading = new Map(); // url -> in-flight Promise

// v0.92.x — extra single-model GLBs in public/models that the game itself
// does not render in the field (the space-battle cover reconstruction and
// the laser pick-up model). The asset viewer lists them so every 3D file
// in public/models is browsable.
// (space-cover-scene.glb is intentionally omitted: it is a complete diorama
// with its own sky sphere, not a single object; see space-battle.html.)
const OTHER_GLB_ENTRIES = [
  { url: '/models/space-cover-fighter.glb', label: 'Space Battle · Fighter', dist: 16, height: 4, targetSize: 9, spin: 0.4 },
  { url: '/models/space-cover-cruiser.glb', label: 'Space Battle · Cruiser', dist: 22, height: 5, targetSize: 18, spin: 0.25 },
];
const POWERUP_GLB_ENTRIES = [
  { url: '/models/powerup-laser.glb', label: 'Power-up · LASER (GLB)', dist: 7, height: 2.0, targetSize: 3.2, spin: 0.8 },
];

// v0.92.x — every NASA asteroid archetype ships 3 shape variants in
// public/models/asteroids/ (manifest.json). The viewer lists each variant
// as its own entry because that is what the field actually spawns.
const NASA_VARIANT_COUNT = 3;
const _extraGlbCache = new Map(); // key -> THREE.Group | null
const _extraGlbLoading = new Map(); // key -> in-flight Promise

/**
 * Lazily load + normalize a generic GLB (center on origin, longest axis
 * scaled to `targetSize`). Shared cache per (url, targetSize); callers only
 * attach/detach the returned root, never dispose its resources.
 *
 * @param {string} url
 * @param {number} targetSize
 * @returns {Promise<import('three').Group | null>}
 */
function loadExtraGlb(url, targetSize) {
  const key = `${url}|${targetSize}`;
  if (_extraGlbCache.has(key)) return Promise.resolve(_extraGlbCache.get(key));
  if (_extraGlbLoading.has(key)) return _extraGlbLoading.get(key);
  const loading = (async () => {
    let GLTFLoader;
    try {
      ({ GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js'));
    } catch {
      _extraGlbCache.set(key, null);
      return null;
    }
    try {
      const gltf = await new GLTFLoader().loadAsync(url);
      const root = gltf.scene;
      if (!root) throw new Error('GLB has no scene');
      const bbox = new THREE.Box3().setFromObject(root);
      const size = new THREE.Vector3();
      bbox.getSize(size);
      const maxDim = Math.max(size.x, size.y, size.z);
      if (maxDim > 0 && Number.isFinite(targetSize)) root.scale.setScalar(targetSize / maxDim);
      bbox.setFromObject(root);
      const center = new THREE.Vector3();
      bbox.getCenter(center);
      root.position.sub(center);
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
      });
      _extraGlbCache.set(key, root);
      return root;
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('[showcase] GLB load failed:', url, e && e.message ? e.message : e);
      _extraGlbCache.set(key, null);
      return null;
    } finally {
      _extraGlbLoading.delete(key);
    }
  })();
  _extraGlbLoading.set(key, loading);
  return loading;
}

/**
 * Lazily load + normalize a Blender-baked asteroid GLB. Centers the
 * mesh on the origin (turntable axis) but keeps NATIVE scale (radius-8
 * bake → same camera framing as the procedural radius-8 showcase
 * asteroids). Tags every mesh castShadow + receiveShadow so the sun
 * shadow pass includes it (tagForShadows contract). Returns null on any
 * failure (entry stays on the empty placeholder). Per-URL cache so the
 * five archetype GLBs are fetched at most once each.
 *
 * @param {string} url  GLB path under /models/
 * @param {number} texSet  1-5 game texture set applied at load
 * @returns {Promise<import('three').Group | null>}
 */
function loadBlenderAsteroidGlb(url, texSet, tint = null) {
  if (_blenderGlbCache.has(url)) {
    return Promise.resolve(_blenderGlbCache.get(url));
  }
  if (_blenderGlbLoading.has(url)) {
    return _blenderGlbLoading.get(url);
  }
  const loading = (async () => {
    let GLTFLoader;
    try {
      ({ GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js'));
    } catch {
      _blenderGlbCache.set(url, null);
      return null;
    }
    try {
      const gltf = await new GLTFLoader().loadAsync(url);
      const root = gltf.scene;
      if (!root) throw new Error('GLB has no scene');
      // Center on origin (turntable axis) — keep native scale.
      const bbox = new THREE.Box3().setFromObject(root);
      const center = new THREE.Vector3();
      bbox.getCenter(center);
      root.position.sub(center);
      // Sun shadow pass: baked mesh casts + receives like the
      // procedural asteroids. v0.73.7 — replace the broken baked maps
      // with the game's proven texture set (see the applyRealistic-
      // Textures note above). v0.73.8 — texSet === null keeps the
      // GLB's own baked maps (moon potato keeps NASA color + baked
      // tangent-space normal).
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          if (texSet == null) {
            // v0.95.0 — keep the GLB's own baked maps (DEM relief normal
            // map + lunar albedo); the per-shape tint only multiplies
            // material.color.
            if (tint != null && m.color) m.color.setHex(tint);
            m.needsUpdate = true;
            continue;
          }
          applyRealisticTextures(m, texSet);
        }
      });
      _blenderGlbCache.set(url, root);
      return root;
    } catch (e) {
      // Surface load errors (null keeps the placeholder visible).
      // eslint-disable-next-line no-console
      console.error('[showcase] Blender GLB load failed:', url, e && e.stack ? e.stack : e);
      _blenderGlbCache.set(url, null);
      return null;
    } finally {
      _blenderGlbLoading.delete(url);
    }
  })();
  _blenderGlbLoading.set(url, loading);
  return loading;
}

// ---------------------------------------------------------------------------
// v0.72.3 — Orbit camera. The object sits at the origin on the turntable;
// the camera orbits it in spherical coordinates (theta = azimuth, phi =
// elevation, dist = radius). Pure math is in `orbitCameraPosition`
// (exported for unit tests); the drag/wheel listeners just mutate the
// state and re-apply.
// ---------------------------------------------------------------------------
const ORBIT_PHI_MIN = 0.05;           // don't dive below the play plane
const ORBIT_PHI_MAX = Math.PI / 2 - 0.05; // don't look straight down
const ORBIT_DIST_MIN = 3;
const ORBIT_DIST_MAX = 400;
const ORBIT_DRAG_SPEED = 0.008;       // radians per pixel
const ORBIT_WHEEL_SPEED = 0.001;

// v0.73.5 — camera-reset-on-switch toggle. Default OFF: the orbit camera
// KEEPS its position/zoom across object switches (user: "wenn ich
// zwischen asteroiden umschalte, hüpft die kamera immer auf ausgang.
// sie soll aber so bleiben"). When ON, every select() re-frames to the
// entry's default framing (the pre-v0.73.5 behavior). Persisted in
// localStorage so the preference survives reloads. The automation
// loop (scripts/showcase-capture.mjs) explicitly enables reset so
// per-object captures stay identically framed regardless of the
// user's local preference.
const RESET_ORBIT_STORAGE_KEY = 'showcaseResetOrbitOnSwitch';
function readResetOrbitDefault() {
  try {
    if (typeof localStorage !== 'undefined') {
      const v = localStorage.getItem(RESET_ORBIT_STORAGE_KEY);
      if (v != null) return v === '1' || v === 'true';
    }
  } catch { /* SSR / privacy mode */ }
  // v0.92.x — default ON: each catalogue entry has its own framing distance
  // (ship 12, asteroid 26, power-up 7, station 36). Keeping the previous
  // entry's orbit cropped most assets off-screen.
  return true;
}
function writeResetOrbitPref(v) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RESET_ORBIT_STORAGE_KEY, v ? '1' : '0');
    }
  } catch { /* SSR / privacy mode */ }
}

/**
 * Pure spherical-orbit math: camera position around a target point.
 * theta = azimuth (rad), phi = elevation (rad), dist = radius.
 * phi = 0 → camera at the object's height (horizon view); positive
 * phi → camera rises (top-down-ish at PI/2).
 *
 * @param {number} theta
 * @param {number} phi
 * @param {number} dist
 * @param {{x?:number,y?:number,z?:number}} [target]
 * @returns {{x:number,y:number,z:number}}
 */
export function orbitCameraPosition(theta, phi, dist, target = { x: 0, y: 0, z: 0 }) {
  const cosPhi = Math.cos(phi);
  return {
    x: target.x + dist * cosPhi * Math.sin(theta),
    y: target.y + dist * Math.sin(phi),
    z: target.z + dist * cosPhi * Math.cos(theta),
  };
}

function clampOrbit(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

// Deterministic per (shape, texture) seed so the SAME combo always shows
// the SAME geometry across reloads (screenshot-comparable). The texture
// set is derived in asteroid.js from `(seed >> 3) % 5 + 1`, so we pick
// seeds that map textureIndex 1..5 → exactly that set. The shape index
// contributes the high bits so different shapes never share geometry.
function asteroidSeedFor(shapeIndex, textureIndex) {
  // (seed >> 3) % 5 == textureIndex-1  →  seed = (textureIndex-1)*8 + k
  // k in [0,8) keeps the low bits free; the shape offset avoids
  // collisions between shapes.
  return (shapeIndex + 1) * 1000 + (textureIndex - 1) * 8 + 42;
}

const SHAPE_LABELS = {
  spinning_top: 'Spinning Top (Bennu/Ryugu)',
  cratered_potato: 'Cratered Potato',
  rubble_pile: 'Rubble Pile (Itokawa)',
  elongated_potato: 'Elongated Potato (Eros)',
  craggy_rock: 'Craggy Rock',
  comet_nucleus: 'Comet Nucleus (67P)',
  contact_binary: 'Contact Binary (Toutatis)',
  dwarf_planet: 'Dwarf Planet (Ceres)',
};

/**
 * Create the object-viewer showcase.
 *
 * @param {{
 *   scene: import('three').Scene,
 *   camera: import('three').PerspectiveCamera,
 *   nebula: { update: (camera: unknown, dt: number) => void },
 *   updateLighting: (dt: number, pos: {x:number,y:number,z:number}) => void,
 *   canvasRoot?: HTMLElement | null,
 *   canvas?: HTMLCanvasElement | null,  // v0.72.3 — orbit-drag target;
 *                                       // defaults to the first <canvas>.
 * }} opts
 */
export function createShowcase({ scene, camera, nebula, updateLighting, canvasRoot = null, canvas = null } = {}) {
  if (!scene || !camera) throw new Error('createShowcase: `scene` and `camera` are required');

  let active = false;
  let index = 0;
  let lastSelectedIndex = -1; // v0.92.x — an asset switch always re-frames
  let textureIndex = 1; // 1..5 (asteroid texture sets)
  let current = null; // { dispose, update(dt), root, label }
  const visibilityBackup = new Map(); // Object3D -> original visible

  // v0.73.5 — camera reset-on-switch toggle (see RESET_ORBIT_STORAGE_KEY
  // above). `justActivated` forces ONE default framing on entry into
  // the mode (so the first object is always framed cleanly) even when
  // the toggle is OFF; afterwards the camera stays where the user put
  // it unless the toggle is ON.
  let resetOrbitOnSwitch = readResetOrbitDefault();
  let justActivated = true;

  // v0.73.5 — per-frame hook (the shading tuner panel re-applies its
  // sun/fill/material overrides every tick so the lighting system's
  // own update() cannot fight it). Only invoked while active.
  let frameHook = null;

  // v0.73.0 — freeze the turntable. When paused, `update(dt)` skips the
  // object's own per-frame rotation (the asteroids' `spec.spin` spin)
  // so the A/B screenshot loop can capture the SAME object frame with
  // SSAO off vs on — pixel-identical except the AO term. The nebula +
  // lighting keep updating (static backdrop, no camera motion).

  // v0.72.3 — orbit state (camera around the origin turntable).
  const orbit = { theta: 0, phi: 0.21, dist: 24 };
  let orbitDragging = false;
  let lastPointer = { x: 0, y: 0 };

  function applyOrbit() {
    const p = orbitCameraPosition(orbit.theta, orbit.phi, orbit.dist);
    camera.position.set(p.x, p.y, p.z);
    camera.lookAt(0, 0, 0);
  }

  // ---- Orbit pointer/wheel handlers (attached while active) -----------
  function onCanvasPointerDown(e) {
    if (!active) return;
    if (e.button !== undefined && e.button !== 0) return; // left button only
    orbitDragging = true;
    lastPointer = { x: e.clientX, y: e.clientY };
    if (e.target && typeof e.target.setPointerCapture === 'function') {
      try { e.target.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
  }
  function onPointerMove(e) {
    if (!active || !orbitDragging) return;
    const dx = e.clientX - lastPointer.x;
    const dy = e.clientY - lastPointer.y;
    lastPointer = { x: e.clientX, y: e.clientY };
    orbit.theta -= dx * ORBIT_DRAG_SPEED;
    orbit.phi = clampOrbit(orbit.phi + dy * ORBIT_DRAG_SPEED, ORBIT_PHI_MIN, ORBIT_PHI_MAX);
    applyOrbit();
  }
  function onPointerUp() {
    orbitDragging = false;
  }
  function onCanvasWheel(e) {
    if (!active) return;
    e.preventDefault();
    orbit.dist = clampOrbit(orbit.dist * (1 + e.deltaY * ORBIT_WHEEL_SPEED), ORBIT_DIST_MIN, ORBIT_DIST_MAX);
    applyOrbit();
  }
  // The orbit-drag target: an explicit renderer canvas beats a DOM query
  // (a future UI could add canvases before the renderer's).
  function orbitCanvas() {
    if (canvas) return canvas;
    if (typeof document !== 'undefined') return document.querySelector('canvas');
    return null;
  }
  function attachOrbitControls() {
    if (typeof window === 'undefined') return;
    const c = orbitCanvas();
    if (!c) return;
    c.addEventListener('pointerdown', onCanvasPointerDown);
    c.addEventListener('wheel', onCanvasWheel, { passive: false });
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  }
  function detachOrbitControls() {
    if (typeof window === 'undefined') return;
    const c = orbitCanvas();
    if (c) {
      c.removeEventListener('pointerdown', onCanvasPointerDown);
      c.removeEventListener('wheel', onCanvasWheel);
    }
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
  }

  // ---- Entry catalogue ---------------------------------------------------
  // Each entry knows how to BUILD its object. Build is lazy (happens on
  // selection) so switching objects is cheap and disposal is clean.
  const buildAsteroidEntry = (shapeIndex) => ({
    kind: 'asteroid',
    category: 'Asteroid Fallbacks',
    label: () => {
      const shape = ASTEROID_SHAPE_ORDER[shapeIndex];
      return `Procedural · ${SHAPE_LABELS[shape]} · Texture ${textureIndex}/5`;
    },
    build: () => {
      const shape = ASTEROID_SHAPE_ORDER[shapeIndex];
      const spec = {
        id: `showcase-a-${shapeIndex}-${textureIndex}`,
        position: { x: 0, y: 0, z: 0 },
        radius: 8,
        size: 0,
        axis: { x: 0, y: 1, z: 0 },
        spin: 0.35,
        velocity: { x: 0, y: 0, z: 0 },
        seed: asteroidSeedFor(shapeIndex, textureIndex),
        shape,
        // Force the procedural builder: the library-backed models have their
        // own catalogue entries and ignore the 5 texture sets.
        procedural: true,
      };
      const entity = createAsteroidFromSpec({ spec, scene });
      // v0.72.4 — LOD tiers are lazy in the game (only far builds at
      // spawn, close/mid on proximity). The showcase frames objects at
      // ~24u — always in the close tier — so build every tier now for
      // frame-1 full detail (no one-frame pop while the close mesh
      // streams in).
      entity.ensureAllLodLevels();
      // Tag AFTER ensureAllLodLevels: the lazily built tiers are children
      // added after the entity exists, and enforceIsolation() would hide
      // any untagged mesh as if it were a game object.
      entity.mesh.userData.showcaseEntry = true;
      entity.mesh.traverse((o) => { o.userData.showcaseEntry = true; });
      return {
        root: entity.mesh,
        dist: 24,
        height: 5,
        update: (dt) => entity.update(dt, camera),
        dispose: () => entity.dispose(),
      };
    },
  });

  const buildShipEntry = (shipEntry) => ({
    kind: 'ship',
    category: 'Ships',
    label: () => shipEntry.label,
    build: () => {
      const ship = createShip({ scene, position: { x: 0, y: 0, z: 0 } });
      ship.mesh.userData.showcaseEntry = true;
      ship.mesh.traverse((o) => { o.userData.showcaseEntry = true; });
      // Browser only: swap the procedural placeholder for the real GLB
      // (same loader + orientation the game uses). Node tests skip the
      // fetch and stay on the procedural ship.
      if (shipEntry.url && typeof document !== 'undefined') {
        loadShipModel(ship, shipEntry.url, { modelRotationY: -Math.PI / 2 }).then((result) => {
          if (!result.success) return;
          ship.mesh.traverse((obj) => { obj.userData.showcaseEntry = true; });
        }).catch(() => {});
      }
      return {
        root: ship.mesh,
        dist: shipEntry.dist,
        height: shipEntry.height,
        update: (dt) => {
          ship.mesh.rotation.y += dt * 0.6; // slow turntable
        },
        dispose: () => {
          scene.remove(ship.mesh);
          ship.dispose();
        },
      };
    },
  });

  const buildPowerupEntry = (type) => {
    const label = `Power-up · ${type.toUpperCase()}`;
    return {
      kind: 'powerup',
      category: 'Power-ups',
      label: () => label,
      build: () => {
        const spec = { type, position: { x: 0, y: 0, z: 0 }, lifetime: Infinity };
        const powerup = createPowerUp({ scene, spec });
        const root = powerup.mesh || powerup.group || null;
        if (root) {
          root.userData.showcaseEntry = true;
          root.traverse((o) => { o.userData.showcaseEntry = true; });
        }
        return {
          root,
          dist: 7,
          height: 2.2,
          update: (dt) => {
            if (root) root.rotation.y += dt * 0.8;
          },
          dispose: () => {
            if (typeof powerup.dispose === 'function') {
              powerup.dispose();
            } else if (root) {
              scene.remove(root);
              root.traverse((o) => {
                if (o.geometry) o.geometry.dispose();
                if (o.material) {
                  const mats = Array.isArray(o.material) ? o.material : [o.material];
                  for (const m of mats) if (m) m.dispose();
                }
              });
            }
          },
        };
      },
    };
  };

  // v0.92.x — NASA shape-model library entries: one per (archetype,
  // variant). These are the real asteroid models the field spawns
  // (public/models/asteroids/asteroid-<shape>.glb, 3 variants each). The
  // library is already loaded at boot; the finest LOD is shown at radius 8
  // so it frames like the other rocks.
  const buildNasaAsteroidEntry = (shapeIndex, variantIndex) => {
    const shape = ASTEROID_SHAPE_ORDER[shapeIndex];
    const label = `Asteroid · ${SHAPE_LABELS[shape]} · Variant ${variantIndex + 1}/${NASA_VARIANT_COUNT}`;
    return {
      kind: 'asteroid-model',
      category: 'Asteroids',
      label: () => label,
      build: () => {
        const wrapper = new THREE.Group();
        wrapper.userData.showcaseEntry = true;
        scene.add(wrapper);
        let disposed = false;
        loadAsteroidModels().then((lib) => {
          if (!lib || disposed) return;
          const archetype = (lib.archetypes || []).find((a) => a.shape === shape);
          const variant = archetype && archetype.variants && archetype.variants[variantIndex % archetype.variants.length];
          if (!variant) return;
          const lods = Array.isArray(variant) ? variant : variant.lods;
          const material = variant.material || archetype.material;
          const geometry = lods && lods[lods.length - 1];
          if (!geometry) return;
          const mesh = new THREE.Mesh(geometry, material);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.scale.setScalar(8); // unit-radius model -> radius-8 showcase rock
          wrapper.add(mesh);
          wrapper.traverse((o) => { o.userData.showcaseEntry = true; });
        }).catch(() => {});
        return {
          root: wrapper,
          dist: 26,
          height: 5,
          update: (dt) => { wrapper.rotation.y += dt * 0.3; },
          dispose: () => {
            disposed = true;
            scene.remove(wrapper);
            wrapper.clear();
          },
        };
      },
    };
  };

  // v0.92.x — generic single-model GLB entry (cover ships/scene + the laser
  // power-up model). Uses the shared normalised root from loadExtraGlb; the
  // wrapper only attaches/detaches it.
  const buildGenericGlbEntry = ({ url, label, category, dist, height, targetSize, spin = 0.4 }) => ({
    kind: 'glb',
    category,
    label: () => label,
    build: () => {
      const wrapper = new THREE.Group();
      wrapper.userData.showcaseEntry = true;
      scene.add(wrapper);
      let disposed = false;
      loadExtraGlb(url, targetSize).then((root) => {
        if (!root || disposed) return;
        wrapper.add(root);
        wrapper.traverse((o) => { o.userData.showcaseEntry = true; });
      });
      return {
        root: wrapper,
        dist,
        height,
        update: (dt) => { wrapper.rotation.y += dt * spin; },
        dispose: () => {
          disposed = true;
          scene.remove(wrapper);
          wrapper.clear();
        },
      };
    },
  });

  // v0.73.2 — Blender-baked asteroid (Cycles). v0.73.4 — one entry per
  // baked archetype GLB. Loads the committed GLB lazily; until it
  // resolves the wrapper stays an empty (invisible) group. The GLB
  // keeps native scale (radius-8 bake → same camera framing as the
  // procedural asteroids) and its cached resources are shared across
  // selections, so dispose only detaches it from the scene (no
  // geometry/material disposal of the shared cache).
  const buildBlenderAsteroidEntry = ({ url, label, dist, texSet, tint = null }) => ({
    kind: 'blender',
    category: 'Baked Asteroids',
    label: () => label,
    build: () => {
      const wrapper = new THREE.Group();
      wrapper.userData.showcaseEntry = true;
      scene.add(wrapper);
      // Race guard (review fix): if the user navigates away before the
      // GLB resolves, dispose() runs first — the resolved root must not
      // land on a dead wrapper. Benign either way (three re-parents on
      // next selection; GC collects the orphan), but the flag makes the
      // ordering explicit.
      let disposed = false;
      loadBlenderAsteroidGlb(url, texSet, tint).then((root) => {
        if (!root || disposed) return; // load failed / non-browser / gone
        // Tag the subtree so the isolation pass never hides the GLB
        // meshes on a later activate round-trip.
        root.traverse((o) => { o.userData.showcaseEntry = true; });
        wrapper.add(root);
      });
      return {
        root: wrapper,
        dist,
        height: 5,
        update: (dt) => { wrapper.rotation.y += dt * 0.35; }, // turntable
        dispose: () => {
          disposed = true;
          scene.remove(wrapper);
          wrapper.clear(); // detach children; shared GLB resources stay cached
        },
      };
    },
  });

  // v0.91.0 — space station 'Kestrel Deep' (hangar bay + habitat ring).
  // The GLB is ~1270 u long, so the wrapper scales it to 3 % (38 u) and the
  // model is shifted so its hull centre sits on the turntable origin. That
  // keeps it readable both at its own default framing and at the orbit
  // distance carried over from the previous object.
  const buildStationEntry = () => ({
    kind: 'station',
    category: 'Station',
    label: () => 'Station · Kestrel Deep (hangar + habitat ring)',
    build: () => {
      const wrapper = new THREE.Group();
      wrapper.userData.showcaseEntry = true;
      wrapper.scale.setScalar(0.03);
      scene.add(wrapper);
      let disposed = false;
      loadStationModel().then((root) => {
        if (!root || disposed) return;
        root.traverse((o) => { o.userData.showcaseEntry = true; });
        root.position.set(0, 36, 607); // centre the hull on the wrapper origin
        wrapper.add(root);
      }).catch((err) => {
        // eslint-disable-next-line no-console
        console.warn('[showcase] station GLB load failed:', err && err.message ? err.message : err);
      });
      return {
        root: wrapper,
        dist: 36,
        height: 12,
        update: (dt) => { wrapper.rotation.y += dt * 0.16; },
        dispose: () => {
          disposed = true;
          scene.remove(wrapper);
          wrapper.clear();
        },
      };
    },
  });

  // Catalogue order (grouped for the asset-viewer list, v0.92.x):
  //   3 ships · 2 other GLBs (cover fighter/cruiser) ·
  //   24 NASA asteroid variants (8 archetypes × 3) ·
  //   8 procedural asteroid fallbacks (× current texture set) ·
  //   6 legacy Blender-baked asteroids · 6 procedural power-ups +
  //   1 laser GLB · 1 station.  Total: 51 entries.
  const catalogue = [
    ...SHIP_ENTRIES.map(buildShipEntry),
    ...OTHER_GLB_ENTRIES.map((e) => buildGenericGlbEntry({ ...e, category: 'Other Models' })),
    ...ASTEROID_SHAPE_ORDER.flatMap((_, shapeIndex) =>
      Array.from({ length: NASA_VARIANT_COUNT }, (_, v) => buildNasaAsteroidEntry(shapeIndex, v))),
    ...ASTEROID_SHAPE_ORDER.map((_, i) => buildAsteroidEntry(i)),
    ...BLENDER_ASTEROID_ENTRIES.map(buildBlenderAsteroidEntry),
    ...POWERUP_TYPE_ORDER.map((t) => buildPowerupEntry(t)),
    ...POWERUP_GLB_ENTRIES.map((e) => buildGenericGlbEntry({ ...e, category: 'Power-ups' })),
    buildStationEntry(),
  ];
  const getCount = () => catalogue.length;

  // ---- DOM overlay + asset list -----------------------------------------
  // v0.95.1 — per-row copy icon in the asset list (Unreal-style), replacing
  // the COPY button that sat in the bottom overlay label.
  const COPY_ICON_SVG =
    `<svg class="asset-viewer__copy-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">` +
    `<rect x="5" y="5" width="8" height="8" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/>` +
    `<path d="M3.5 11V4.2c0-.4.3-.7.7-.7H10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>` +
    `</svg>`;
  const CHECK_ICON_SVG =
    `<svg class="asset-viewer__copy-check" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">` +
    `<path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`;

  // Copy helper: clipboard API with a hidden-textarea execCommand fallback.
  function copyToClipboard(text, onDone) {
    const fallback = () => {
      if (typeof document === 'undefined' || !document.body) return false;
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      if (typeof ta.select === 'function') ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      if (typeof ta.remove === 'function') ta.remove();
      return ok;
    };
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
      nav.clipboard.writeText(text).then(() => onDone && onDone(true), () => onDone && onDone(fallback()));
    } else {
      if (onDone) onDone(fallback());
    }
  }

  function flashCopied(button) {
    if (!button || !button.classList) return;
    button.classList.add('asset-viewer__copy--done');
    if (button._copyTimer) clearTimeout(button._copyTimer);
    button._copyTimer = setTimeout(() => {
      button.classList.remove('asset-viewer__copy--done');
      button._copyTimer = null;
    }, 1200);
  }

  function buildSidebarHtml() {
    const categories = [];
    const byCategory = new Map();
    catalogue.forEach((entry, i) => {
      const cat = entry.category || 'Assets';
      if (!byCategory.has(cat)) {
        byCategory.set(cat, []);
        categories.push(cat);
      }
      byCategory.get(cat).push({ entry, i });
    });
    let html = `<div class="asset-viewer__title">ASSET VIEWER</div>`;
    for (const cat of categories) {
      html += `<div class="asset-viewer__category">${cat}</div>`;
      for (const { entry, i } of byCategory.get(cat)) {
        const active = i === index;
        const cls = active ? 'asset-viewer__item asset-viewer__item--active' : 'asset-viewer__item';
        const currentAttr = active ? ' aria-current="true"' : '';
        html += `<div class="asset-viewer__row">` +
          `<button type="button" class="${cls}" data-asset-index="${i}"${currentAttr}>${entry.label()}</button>` +
          `<button type="button" class="asset-viewer__copy" data-copy-index="${i}" title="Copy asset name" aria-label="Copy asset name">` +
          COPY_ICON_SVG + CHECK_ICON_SVG +
          `</button></div>`;
      }
    }
    return html;
  }

  function renderSidebar() {
    if (!sidebar) return;
    const prevScroll = typeof sidebar.scrollTop === 'number' ? sidebar.scrollTop : 0;
    sidebar.innerHTML = buildSidebarHtml();
    sidebar.scrollTop = prevScroll;
    // v0.92.x — keep the selected entry visible when navigating with the
    // arrow keys (the list is now longer than the viewport).
    const activeEl = typeof sidebar.querySelector === 'function'
      ? sidebar.querySelector('.asset-viewer__item--active')
      : null;
    if (activeEl && typeof sidebar.scrollTop === 'number' && typeof activeEl.offsetTop === 'number') {
      const viewBottom = sidebar.scrollTop + (sidebar.clientHeight || 0);
      if (activeEl.offsetTop < sidebar.scrollTop) {
        sidebar.scrollTop = Math.max(0, activeEl.offsetTop - 8);
      } else if (activeEl.offsetTop + (activeEl.offsetHeight || 0) > viewBottom) {
        sidebar.scrollTop = activeEl.offsetTop + (activeEl.offsetHeight || 0) - (sidebar.clientHeight || 0) + 8;
      }
    }
  }

  function ensureOverlay() {
    if (overlay) return;
    if (typeof document === 'undefined') return; // Node/test env: no DOM
    const host = canvasRoot || document.body;
    if (!host) return;
    overlay = document.createElement('div');
    overlay.className = 'showcase-overlay';
    overlay.innerHTML =
      `<div class="showcase-overlay__label">` +
      `<span class="showcase-overlay__name" title="Selectable text"></span>` +
      `<span class="showcase-overlay__count"></span>` +
      `</div>` +
      `<div class="showcase-overlay__nav">` +
      `<span>←/→ asset</span><span>↑/↓ texture</span>` +
      `<span>drag orbit</span><span>wheel zoom</span><span>click list</span><span>F1 exit</span>` +
      `</div>`;
    host.appendChild(overlay);

    sidebar = document.createElement('aside');
    sidebar.className = 'asset-viewer';
    sidebar.innerHTML = buildSidebarHtml();
    if (typeof sidebar.addEventListener === 'function') {
      sidebar.addEventListener('click', (e) => {
        let el = e && e.target;
        while (el && el !== sidebar) {
          if (typeof el.getAttribute === 'function') {
            // Copy icon: copies that row's name without selecting it.
            const copyAttr = el.getAttribute('data-copy-index');
            if (copyAttr != null) {
              const next = Number(copyAttr);
              if (Number.isInteger(next) && next >= 0 && next < getCount()) {
                const btn = el;
                copyToClipboard(catalogue[next].label(), () => flashCopied(btn));
              }
              return;
            }
            const idxAttr = el.getAttribute('data-asset-index');
            if (idxAttr != null) {
              const next = Number(idxAttr);
              if (Number.isInteger(next) && next >= 0 && next < getCount()) {
                index = next;
                select();
              }
              return;
            }
          }
          el = el.parentNode;
        }
      });
    }
    host.appendChild(sidebar);
  }
  let overlay = null;
  let sidebar = null;

  // v0.95.0 — the asset name is copyable from the bottom overlay too: the
  // name text is selectable, and copyLabel() copies the raw label (mixed
  // case, without the "(n/51)" counter) so it can be pasted into a prompt.
  function copyCurrentLabel() {
    if (!current) return;
    copyToClipboard(current.label);
  }

  function updateOverlay() {
    if (overlay) {
      const nameEl = overlay.querySelector('.showcase-overlay__name');
      const countEl = overlay.querySelector('.showcase-overlay__count');
      if (nameEl && current) {
        nameEl.textContent = current.label;
      }
      if (countEl && current) {
        countEl.textContent = `(${index + 1}/${getCount()})`;
      }
    }
    renderSidebar();
  }

  // ---- Isolation ---------------------------------------------------------
  function hideGameObjects() {
    visibilityBackup.clear();
    scene.traverse((obj) => {
      if (obj.userData?.showcaseEntry) return;
      if (obj.userData?.showcaseKeep) return;
      // v0.72.3 — hide LOD objects too, so the game loop's LOD.update()
      // cannot re-visibilise children after we hide them. A hidden LOD
      // parent overrides children's visibility regardless of per-child
      // update().
      if (obj.type === 'LOD') {
        visibilityBackup.set(obj, obj.visible);
        obj.visible = false;
        return;
      }
      if (!obj.isMesh && !obj.isPoints && !obj.isLine && !obj.isSprite) return;
      // Keep the fixed space backdrop visible (starfield points, nebula
      // sphere, sun/corona meshes marked showcaseKeep).
      visibilityBackup.set(obj, obj.visible);
      obj.visible = false;
    });
  }

  function restoreGameObjects() {
    for (const [obj, visible] of visibilityBackup) {
      obj.visible = visible;
    }
    visibilityBackup.clear();
  }

  // v0.92.x — game meshes that attach AFTER activate() (the station GLB
  // loads in the background, for example) rendered through the viewer.
  // Re-scan every frame while active and hide anything that is not part of
  // the current showcase entry and not a showcaseKeep backdrop object.
  function enforceIsolation() {
    scene.traverse((obj) => {
      if (obj.userData?.showcaseEntry || obj.userData?.showcaseKeep) return;
      if (obj.type === 'LOD') {
        if (obj.visible) {
          if (!visibilityBackup.has(obj)) visibilityBackup.set(obj, true);
          obj.visible = false;
        }
        return;
      }
      if (!obj.isMesh && !obj.isPoints && !obj.isLine && !obj.isSprite) return;
      if (!obj.visible) return;
      if (!visibilityBackup.has(obj)) visibilityBackup.set(obj, true);
      obj.visible = false;
    });
  }

  // ---- Object switching --------------------------------------------------
  function disposeCurrent() {
    if (current && current.dispose) {
      try { current.dispose(); } catch { /* ignore */ }
    }
    current = null;
  }

  function select() {
    const entryChanged = index !== lastSelectedIndex;
    lastSelectedIndex = index;
    disposeCurrent();
    const entry = catalogue[index];
    current = entry.build();
    // `label` is evaluated at build time (so texture-index changes are
    // reflected); store the STRING on `current` (entry.label() is a
    // function in the catalogue, current.label is the snapshot string).
    current.label = entry.label();
    if (!current.root) return;
    enforceIsolation();
    // v0.72.3 — reset the orbit framing to the entry's default (so each
    // object is framed cleanly on selection), then apply. The user's
    // drag/zoom orbit is preserved for the CURRENT object until they
    // switch (switching re-frames).
    //
    // v0.73.4 — the default azimuth now faces the SUN instead of the
    // +Z axis. The game camera looks toward -Z with the sun in front
    // (SUN_DIRECTION (0.45, 0.15, -0.7) * SUN_DISTANCE), so in-game
    // asteroids show their LIT side. The showcase camera at theta=0 sat
    // at +Z — BEHIND the sun from the object's point of view — and the
    // object viewer therefore framed the UNLIT hemisphere (measured
    // NdotL -0.83, mean luminance 12 vs 190 with the camera on the sun
    // side). Same scene, same lights, same shadows — only the viewing
    // azimuth changes, so the object viewer behaves like a photo shoot
    // lighting the subject instead of silhouetting it.
    //
    // v0.73.5 — the reframe is now conditional: only on the first
    // selection after activate (`justActivated`) or when the user's
    // reset-on-switch toggle is ON. Default (toggle OFF) keeps the
    // camera exactly where the user left it across switches.
    // v0.92.x — switching to a different asset ALWAYS re-frames it: every
    // entry carries its own dist/height, and keeping the previous orbit
    // cropped most objects off-screen. The reset toggle still controls
    // re-framing on in-place rebuilds (texture change).
    if (justActivated || resetOrbitOnSwitch || entryChanged) {
      const dist = current.dist;
      const height = current.height;
      orbit.theta = Math.atan2(SUN_DIRECTION.x, SUN_DIRECTION.z);
      orbit.phi = Math.atan2(height, dist);
      orbit.dist = dist;
      applyOrbit();
      justActivated = false;
    }
    updateOverlay();
  }

  // ---- Keyboard ----------------------------------------------------------
  function onKeyDown(e) {
    if (!active) return;
    switch (e.key) {
      case 'ArrowRight':
        e.preventDefault();
        index = (index + 1) % getCount();
        select();
        break;
      case 'ArrowLeft':
        e.preventDefault();
        index = (index - 1 + getCount()) % getCount();
        select();
        break;
      case 'ArrowUp': {
        const entry = catalogue[index];
        if (entry.kind === 'asteroid') {
          e.preventDefault();
          textureIndex = (textureIndex % 5) + 1; // 1..5, wraps 5->1
          select();
        }
        break;
      }
      case 'ArrowDown': {
        const entry = catalogue[index];
        if (entry.kind === 'asteroid') {
          e.preventDefault();
          textureIndex = ((textureIndex - 2 + 5) % 5) + 1; // 1..5, wraps 1->5
          select();
        }
        break;
      }
      case 'F1':
      case 'Escape':
        e.preventDefault();
        deactivate();
        break;
      default:
        break;
    }
  }

  // ---- Public API --------------------------------------------------------
  function activate() {
    if (active) return;
    active = true;
    // v0.73.5 — force the first object's default framing on entry,
    // regardless of the reset-on-switch toggle.
    justActivated = true;
    hideGameObjects();
    ensureOverlay();
    if (overlay) overlay.style.display = 'block';
    if (sidebar) sidebar.style.display = 'flex';
    if (typeof document !== 'undefined' && document.body) document.body.classList.add('showcase-active');
    if (typeof window !== 'undefined') window.addEventListener('keydown', onKeyDown);
    attachOrbitControls();
    select();
    // Announce for automation + the view-toggle button label.
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('showcase:active', { detail: { index } }));
  }

  function deactivate() {
    if (!active) return;
    active = false;
    disposeCurrent();
    restoreGameObjects();
    if (overlay) overlay.style.display = 'none';
    if (sidebar) sidebar.style.display = 'none';
    if (typeof document !== 'undefined' && document.body) document.body.classList.remove('showcase-active');
    if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeyDown);
    detachOrbitControls();
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('showcase:inactive'));
  }

  /**
   * Per-frame tick while active. Runs ONLY showcase logic: rotate the
   * object, keep the nebula camera-synced, keep the sun shadow centered
   * on the object. No game code runs.
   * @param {number} dt
   */
  let paused = false;

  function update(dt) {
    if (!active) return;
    enforceIsolation();
    if (!paused && current && current.update) current.update(dt);
    if (nebula && typeof nebula.update === 'function') nebula.update(camera, dt);
    if (updateLighting) updateLighting(dt, { x: 0, y: 0, z: 0 });
    // v0.73.5 — the shading tuner panel's per-frame apply (sun/fill
    // overrides must re-apply AFTER updateLighting, which re-derives
    // positions/intensities from the constants every tick).
    if (frameHook) {
      try { frameHook(); } catch { /* panel errors must not kill the loop */ }
    }
  }

  const api = {
    isActive: () => active,
    activate,
    deactivate,
    toggle: () => (active ? deactivate() : activate()),
    update,
    next: () => { if (active) { index = (index + 1) % getCount(); select(); } },
    prev: () => { if (active) { index = (index - 1 + getCount()) % getCount(); select(); } },
    texNext: () => { if (active && catalogue[index].kind === 'asteroid') { textureIndex = (textureIndex % 5) + 1; select(); } },
    texPrev: () => { if (active && catalogue[index].kind === 'asteroid') { textureIndex = ((textureIndex - 2 + 5) % 5) + 1; select(); } },
    getIndex: () => index,
    getCount,
    // v0.90.0 — asset-viewer list metadata (used by the sidebar + tests).
    getEntries: () => catalogue.map((e, i) => ({
      index: i,
      label: e.label(),
      kind: e.kind,
      category: e.category || 'Assets',
    })),
    getLabel: () => (current ? current.label : null),
    // v0.95.0 — copy the current asset name (same path as the list copy icons).
    copyLabel: () => {
      if (!current) return null;
      copyCurrentLabel();
      return current.label;
    },
    setIndex: (i) => { if (active) { index = ((i % getCount()) + getCount()) % getCount(); select(); } },
    // v0.72.3 — orbit introspection for automation (screenshot loop
    // can verify the camera moved) + the drag/zoom dev loop.
    getCameraPosition: () => ({ x: camera.position.x, y: camera.position.y, z: camera.position.z }),
    getOrbit: () => ({ ...orbit }),
    // v0.73.0 — freeze/unfreeze the object turntable for identical-frame
    // A/B captures (SSAO off vs on on the same asteroid orientation).
    setPaused: (v) => { paused = !!v; },
    isPaused: () => paused,
    // v0.73.5 — camera reset-on-switch toggle (default OFF = keep the
    // user's orbit across object switches). Persisted in localStorage.
    // Setting it ON re-frames the current object immediately.
    getResetOrbitOnSwitch: () => resetOrbitOnSwitch,
    setResetOrbitOnSwitch: (v) => {
      resetOrbitOnSwitch = !!v;
      writeResetOrbitPref(resetOrbitOnSwitch);
      if (resetOrbitOnSwitch && current) {
        orbit.theta = Math.atan2(SUN_DIRECTION.x, SUN_DIRECTION.z);
        orbit.phi = Math.atan2(current.height, current.dist);
        orbit.dist = current.dist;
        applyOrbit();
      }
    },
    // v0.73.5 — unique materials of the currently displayed object
    // (for the shading tuner panel). Returns a fresh array each call.
    getCurrentMaterials: () => {
      if (!current || !current.root) return [];
      return collectMaterials(current.root, []);
    },
    // v0.73.5 — per-frame hook (shading panel overrides).
    setFrameHook: (fn) => { frameHook = typeof fn === 'function' ? fn : null; },
  };

  // Global keyboard: F1 toggles even when the game is running (but never
  // steals arrows while inactive).
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'F1') {
        e.preventDefault();
        api.toggle();
      }
    });
  }

  return api;
}

/**
 * Collect the unique materials of a THREE.Object3D subtree (meshes
 * with array materials contribute each entry; duplicates are
 * de-duplicated by reference). Exported for unit tests.
 *
 * @param {import('three').Object3D} obj
 * @param {import('three').Material[]} [out]
 * @returns {import('three').Material[]}
 */
export function collectMaterials(obj, out = []) {
  if (!obj) return out;
  if (obj.isMesh && obj.material) {
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (m && !out.includes(m)) out.push(m);
    }
  }
  if (obj.children) {
    for (const child of obj.children) collectMaterials(child, out);
  }
  return out;
}
