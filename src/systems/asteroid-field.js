/**
 * Asteroid field — wraps the world streaming layer with entity lifecycle
 * (spawn Three.js meshes for new chunks, dispose meshes for evicted chunks).
 *
 * Owns:
 *   - `world`           — the data-model streaming layer (createWorld)
 *   - `entities[]`      — live asteroid entities (Three.js Groups)
 *   - `entityByChunkKey` — Map<chunkKey, entity[]> for O(1) eviction
 *   - `streamTimeS`     — wall-clock accumulator for TTL
 *
 * Public API:
 *   - `field.update(shipPos, dt, camera)`  — streaming + per-asteroid LOD update
 *   - `field.clearAll()`                    — wipe the field (game restart)
 *   - `field.getEntities()`                 — read-only ref to the entity array
 *   - `field.getWorld()`                    — the world object (for powerupSystem, debug HUD)
 *
 * @param {{
 *   scene: import('three').Scene,
 *   systemSeed?: number,
 * }} opts
 */

import { createAsteroidFromSpec } from '../entities/asteroid.js';
import {
  INITIAL_SYSTEM_SEED,
  createWorld,
  chunkKey,
  updateStreamingBubble,
  evictStaleChunks,
  // v0.92.0 — giant bodies (> 300u) are streamed by distance to a point,
  // not by chunk membership (a 30 km rock reaches into the bubble while
  // its centre sits far outside it).
  collectGiantsNear,
} from '../world/index.js';

// v0.92.0 — giant stream refresh cadence: recompute the visible-giant set
// when the ship has moved GIANT_STREAM_MOVE_DIST units from the last
// refresh or after GIANT_STREAM_INTERVAL_S, whichever comes first. The
// collect radius is GIANT_STREAM_FACTOR x radius (10.5R) while opacity
// reaches 0 at 10R, so the refresh lag can never make a giant pop.
const GIANT_STREAM_MOVE_DIST = 20;
const GIANT_STREAM_INTERVAL_S = 0.2;

export function createAsteroidField({
  scene,
  systemSeed = INITIAL_SYSTEM_SEED,
} = {}) {
  if (!scene) throw new Error('createAsteroidField: `scene` is required');

  // ---- World layer ----------------------------------------------------
  // v0.96.0 — the seed is mutable: `setSystem()` swaps it on a hyperjump.
  let activeSystemSeed = systemSeed >>> 0;
  const world = createWorld({ systemSeed: activeSystemSeed });

  // ---- Entity state ---------------------------------------------------
  const entities = [];
  const entityByChunkKey = new Map();
  // Giant entities by spec id (`g-<band>-<i>-<j>`), kept in `entities` too.
  const giantById = new Map();
  // v0.92.0 — ids of giants destroyed by a hit/contact; they must not stream
  // back in when the ship leaves and returns (reset by clearAll).
  const destroyedGiants = new Set();
  let lastGiantX = NaN;
  let lastGiantZ = NaN;
  let giantTimerS = 0;
  let streamTimeS = 0;

  // ---- Spawn / despawn helpers ----------------------------------------

  /**
   * Spawn meshes for every asteroid spec in `chunks` and register
   * them under the chunk's Map key. Idempotent: if the chunk's key
   * is already in `entityByChunkKey`, the new spawn is skipped.
   */
  function spawnChunkEntities(chunks) {
    for (const chunk of chunks) {
      const key = chunkKey(chunk.id.cx, chunk.id.cz);
      if (entityByChunkKey.has(key)) continue;
      const batch = [];
      for (const spec of chunk.asteroids) {
        const entity = createAsteroidFromSpec({ spec, scene });
        entities.push(entity);
        batch.push(entity);
      }
      entityByChunkKey.set(key, batch);
    }
  }

  /**
   * Despawn the meshes for every asteroid in `chunks` and unregister
   * the chunks from `entityByChunkKey`. Uses reverse-order splice
   * so removing items from the middle of `entities` doesn't shift
   * the indices of the remaining removals.
   */
  function despawnChunkEntities(chunks) {
    for (const chunk of chunks) {
      const key = chunkKey(chunk.id.cx, chunk.id.cz);
      const batch = entityByChunkKey.get(key);
      if (!batch) continue;
      const indices = [];
      for (const entity of batch) {
        const idx = entities.indexOf(entity);
        if (idx >= 0) indices.push(idx);
      }
      indices.sort((a, b) => b - a);
      for (const idx of indices) {
        entities[idx].dispose();
        entities.splice(idx, 1);
      }
      entityByChunkKey.delete(key);
    }
  }

  /**
   * v0.92.0 — Refresh the giant set around `shipPos`: spawn giants that
   * entered the streaming range, dispose the ones that left it. Entities
   * live in the same `entities` array as the chunk bodies, so collision,
   * rendering and HUD all see them without extra wiring.
   */
  function updateGiants(shipPos, dt, force = false) {
    giantTimerS += dt;
    const moved = Math.hypot(shipPos.x - lastGiantX, shipPos.z - lastGiantZ);
    if (!force && moved < GIANT_STREAM_MOVE_DIST && giantTimerS < GIANT_STREAM_INTERVAL_S) return;
    giantTimerS = 0;
    lastGiantX = shipPos.x;
    lastGiantZ = shipPos.z;

    const specs = collectGiantsNear({ systemSeed: activeSystemSeed, x: shipPos.x, z: shipPos.z });
    const wanted = new Set();
    for (const spec of specs) {
      wanted.add(spec.id);
      if (giantById.has(spec.id) || destroyedGiants.has(spec.id)) continue;
      const entity = createAsteroidFromSpec({ spec, scene });
      giantById.set(spec.id, entity);
      entities.push(entity);
    }
    for (const [id, entity] of giantById) {
      if (wanted.has(id)) continue;
      const idx = entities.indexOf(entity);
      if (idx >= 0) entities.splice(idx, 1);
      entity.dispose();
      giantById.delete(id);
    }
  }

  /**
   * v0.92.0 — Remove one entity that was destroyed (hit or contact).
   * Detaches it from the shared `entities` array and from its owner (chunk
   * batch or giant map), disposes it, and remembers a destroyed giant id so
   * it cannot stream back in later. The caller must NOT call dispose() again.
   *
   * @param {object} entity
   */
  function removeEntity(entity) {
    if (!entity) return;
    const idx = entities.indexOf(entity);
    if (idx >= 0) entities.splice(idx, 1);
    for (const batch of entityByChunkKey.values()) {
      const bi = batch.indexOf(entity);
      if (bi >= 0) {
        batch.splice(bi, 1);
        break;
      }
    }
    for (const [id, giant] of giantById) {
      if (giant === entity) {
        giantById.delete(id);
        destroyedGiants.add(id);
        break;
      }
    }
    entity.dispose();
  }

  // ---- Public API -----------------------------------------------------

  /**
   * Per-frame update. Advances streaming, spawns/despawns entities,
   * and calls each asteroid's LOD update.
   *
   * @param {{x:number,y:number,z:number}} shipPos
   * @param {number} dt
   * @param {import('three').Camera} camera
   */
  function update(shipPos, dt, camera) {
    streamTimeS += dt;
    const delta = updateStreamingBubble(world, shipPos, streamTimeS);
    spawnChunkEntities(delta.added);
    spawnChunkEntities(delta.reactivated);
    despawnChunkEntities(delta.evicted);
    evictStaleChunks(world, streamTimeS);

    updateGiants(shipPos, dt);

    for (const a of entities) a.update(dt, camera);
  }

  /** Wipe the entire field. Next update() repopulates from scratch. */
  function clearAll() {
    for (const batch of entityByChunkKey.values()) {
      for (const entity of batch) {
        entity.dispose();
      }
    }
    for (const entity of giantById.values()) {
      entity.dispose();
    }
    giantById.clear();
    destroyedGiants.clear();
    lastGiantX = NaN;
    lastGiantZ = NaN;
    giantTimerS = 0;
    entities.length = 0;
    entityByChunkKey.clear();
    world.active.clear();
    world.recentlyGone.clear();
    streamTimeS = 0;
  }

  /**
   * v0.96.0 — switch the field to another star system's seed. Wipes every
   * entity, the chunk cache and the destroyed-giant set (so the new system's
   * field is exactly the deterministic field of its seed), then points the
   * world at the new seed. The next update() repopulates around shipPos.
   *
   * @param {number} seed
   */
  function setSystem(seed) {
    if (typeof seed !== 'number' || !Number.isFinite(seed)) {
      throw new Error(`setSystem: seed must be a finite number, got ${seed}`);
    }
    clearAll();
    activeSystemSeed = seed >>> 0;
    world.systemSeed = activeSystemSeed;
  }

  function getEntities() { return entities; }
  function getWorld() { return world; }
  function getSystemSeed() { return activeSystemSeed; }

  return { update, clearAll, removeEntity, getEntities, getWorld, setSystem, getSystemSeed };
}
