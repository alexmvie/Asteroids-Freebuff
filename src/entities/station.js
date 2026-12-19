/**
 * Space station entity — loads the pre-baked 'Kestrel Deep' GLB
 * (public/models/space-station.glb) and brings it to life in the scene.
 *
 * The GLB is authored by `scripts/blender/build_space_station.py`:
 *   - model origin = hangar mouth, hull extends along local -Z;
 *   - 30 single-material meshes (PBR albedo/normal/metallic-roughness maps
 *     embedded as WebP), named `ST_<material>` (static hull) and
 *     `RING_<material>` (children of the `HabitatRing` node);
 *   - emissive materials are ordinary MeshStandardMaterials with
 *     KHR_materials_emissive_strength. Their NAMES drive the animation:
 *       rl_0 .. rl_5   chasing running lights (phase = index)
 *       beacon_red     blinking obstruction beacons
 *
 * The station is a fixed landmark (no physics, no collision). Landing and
 * docking are NOT implemented yet — this entity only renders and animates it.
 *
 * Public API:
 *   const station = createStation({ scene })
 *   station.ready                 Promise -> station (never rejects)
 *   station.isLoaded()            true once the GLB is attached
 *   station.update(dt)            ring spin + lights (call every frame)
 *   station.getStats()            { loaded, meshes, ring, phases, beacons }
 *   station.dispose()             remove + free GPU resources
 */
import { Group, PointLight } from 'three';
import { STATION_POSITION, STATION_YAW } from '../world/station-footprint.js';

export const STATION_MODEL_URL = '/models/space-station.glb';

/** Habitat ring spin rate in rad/s (about one turn per 125 s). */
export const STATION_RING_SPIN_RATE = 0.05;
/** Chasing running lights: cycles per second along the row. */
export const STATION_RUNNING_LIGHT_HZ = 1.25;
/** Seconds between two red beacon flashes. */
export const STATION_BEACON_PERIOD_S = 1.7;
export const STATION_RUNNING_LIGHT_PHASES = 6;

const TAU = Math.PI * 2;

/**
 * Lazily load the station GLB. The GLTFLoader import is dynamic so Node
 * tests that never call this do not touch the browser loader.
 *
 * @param {string} [url]
 * @returns {Promise<import('three').Group>}
 */
export async function loadStationModel(url = STATION_MODEL_URL) {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().loadAsync(url);
  if (!gltf || !gltf.scene) throw new Error('station GLB has no scene');
  prepareStationMeshes(gltf.scene);
  return gltf.scene;
}

/**
 * Tag a loaded station root for the game scene:
 *   - no shadows (the shadow camera covers 180 u around the ship; a 2.6 km
 *     station would add cost and artefacts for no visible gain);
 *   - `fog: false` on every material, so the station stays crisp at the
 *     500..1500 u viewing distances where the exponential fog would
 *     otherwise wash it out.
 *
 * @param {import('three').Object3D} root
 * @returns {import('three').Material[]} unique materials
 */
export function prepareStationMeshes(root) {
  const materials = [];
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = false;
    obj.receiveShadow = false;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      m.fog = false;
      if (!materials.includes(m)) materials.push(m);
    }
  });
  return materials;
}

/**
 * Find the animated materials by their GLB names.
 *
 * @param {import('three').Material[]} materials
 * @returns {{ phases: Array<{material: any, base: number} | null>, beacons: Array<{material: any, base: number}> }}
 */
export function collectAnimatedMaterials(materials) {
  const phases = new Array(STATION_RUNNING_LIGHT_PHASES).fill(null);
  const beacons = [];
  for (const m of materials) {
    const name = m && m.name ? m.name : '';
    if (name.startsWith('rl_')) {
      const idx = Number.parseInt(name.slice(3), 10);
      if (Number.isInteger(idx) && idx >= 0 && idx < phases.length) {
        phases[idx] = { material: m, base: m.emissiveIntensity > 0 ? m.emissiveIntensity : 1 };
      }
    } else if (name === 'beacon_red') {
      beacons.push({ material: m, base: m.emissiveIntensity > 0 ? m.emissiveIntensity : 1 });
    }
  }
  return { phases, beacons };
}

/**
 * Chasing running-light brightness for phase `index` at time `t` (seconds).
 * One bright pulse travels through the six phases per cycle.
 *
 * @param {number} index   0..5
 * @param {number} t       elapsed seconds
 * @param {number} [hz]
 * @returns {number} 0.10 .. 1.0
 */
export function runningLightFactor(index, t, hz = STATION_RUNNING_LIGHT_HZ) {
  const w = 0.5 + 0.5 * Math.cos(TAU * (t * hz) - (index / STATION_RUNNING_LIGHT_PHASES) * TAU);
  return 0.10 + 0.90 * w * w * w;
}

/**
 * Red beacon brightness at time `t`: a short flash every period.
 *
 * @param {number} t
 * @param {number} [period]
 * @returns {number} 0.05 or 1
 */
export function beaconFactor(t, period = STATION_BEACON_PERIOD_S) {
  const p = ((t % period) + period) % period;
  return p < 0.18 ? 1 : 0.05;
}

function countMeshes(root) {
  let n = 0;
  root.traverse((o) => { if (o.isMesh) n++; });
  return n;
}

/**
 * Create the station entity and start loading its GLB in the background.
 * The group is placed immediately at the world position from
 * `station-footprint.js`; `update(dt)` is safe to call before the load
 * finishes (it no-ops).
 *
 * @param {{
 *   scene: import('three').Scene,
 *   url?: string,
 *   position?: {x:number,y:number,z:number},
 *   yaw?: number,
 * }} opts
 */
export function createStation({
  scene,
  url = STATION_MODEL_URL,
  position = STATION_POSITION,
  yaw = STATION_YAW,
} = {}) {
  if (!scene) throw new Error('createStation: `scene` is required');

  const group = new Group();
  group.name = 'SpaceStation';
  group.position.set(position.x, position.y, position.z);
  group.rotation.y = yaw;
  scene.add(group);

  // Warm practical lights: the bay interior glow and a soft flood at the
  // mouth. Both are local to the station and fall off within ~450 u, so
  // they add the Alien-style sodium spill without touching far asteroids.
  const bayLight = new PointLight(0xffb060, 2.6, 480, 1.25);
  bayLight.position.set(0, 4, -78);
  bayLight.name = 'StationBayLight';
  const portalLight = new PointLight(0xffc27a, 1.4, 320, 1.4);
  portalLight.position.set(0, 6, 34);
  portalLight.name = 'StationPortalLight';
  group.add(bayLight, portalLight);

  let root = null;
  let ring = null;
  let phases = [];
  let beacons = [];
  let elapsed = 0;

  function update(dt) {
    if (!(dt > 0)) return;
    elapsed += dt;
    if (ring) ring.rotation.z += STATION_RING_SPIN_RATE * dt;
    for (let i = 0; i < phases.length; i++) {
      const p = phases[i];
      if (!p) continue;
      p.material.emissiveIntensity = p.base * runningLightFactor(i, elapsed);
    }
    const bf = beaconFactor(elapsed);
    for (let i = 0; i < beacons.length; i++) {
      beacons[i].material.emissiveIntensity = beacons[i].base * bf;
    }
  }

  const api = {
    group,
    isLoaded: () => root !== null,
    update,
    getRing: () => ring,
    getStats: () => ({
      loaded: root !== null,
      meshes: root ? countMeshes(root) : 0,
      ring: ring !== null,
      phases: phases.filter(Boolean).length,
      beacons: beacons.length,
    }),
    dispose() {
      scene.remove(group);
      if (root) {
        root.traverse((o) => {
          if (o.geometry && typeof o.geometry.dispose === 'function') o.geometry.dispose();
          const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
          for (const m of mats) {
            if (!m) continue;
            for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
              if (m[key] && typeof m[key].dispose === 'function') m[key].dispose();
            }
            if (typeof m.dispose === 'function') m.dispose();
          }
        });
      }
      root = null;
      ring = null;
      phases = [];
      beacons = [];
    },
  };

  const ready = loadStationModel(url)
    .then((loaded) => {
      root = loaded;
      group.add(root);
      ring = root.getObjectByName('HabitatRing') || null;
      const materials = prepareStationMeshes(root);
      const anim = collectAnimatedMaterials(materials);
      phases = anim.phases;
      beacons = anim.beacons;
      return api;
    })
    .catch((err) => {
      if (typeof console !== 'undefined') {
        console.warn('[station] load failed:', err && err.message ? err.message : err);
      }
      return api;
    });

  return { ...api, ready };
}
