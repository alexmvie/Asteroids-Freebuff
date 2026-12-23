/**
 * Public surface of the world module.
 * Consumers should import from `src/world/index.js` rather than reaching
 * into individual files, so we can refactor internals freely.
 *
 * Constants are re-exported from the domain-specific files (chunk / starfield
 * / nebula) so consumers get one stable import surface. The old
 * `src/world/constants.js` shim is kept for any code that hasn't migrated
 * yet.
 */
export {
  // Chunk + asteroid (world data-model)
  CHUNK_SIZE,
  BUBBLE_RADIUS_CHUNKS,
  STREAMING_MARGIN_CHUNKS,
  DENSITY_FLOOR,
  RECENTLY_EVICTED_TTL_S,
  INITIAL_SYSTEM_SEED,
  MAX_ASTEROID_DRIFT,
  PLAY_PLANE_Y,
  NEBULA_RENDER_THRESHOLD,
  // v0.69.6 — shape-distribution SSOT.
  SHAPE_TYPES,
  SHAPE_WEIGHTS,
  validateShapeWeights,
  // v0.84.0 — split ladder: one hit halves the body down to 2× ship size.
  MIN_ASTEROID_RADIUS,
  SPLIT_CHILD_RADIUS_RATIO,
  SPLIT_MIN_PARENT_RADIUS,
  // v0.85.0 — size bands + lattice spawner (guaranteed spacing).
  ASTEROID_RADIUS_BY_SIZE,
  ASTEROID_MAX_RADIUS_BY_SIZE,
  MAX_ASTEROID_RADIUS,
  ASTEROID_SPAWN_CLASSES,
  ASTEROID_SPAWN_TARGET_PER_CHUNK,
  ASTEROID_GAP,
  SPAWN_CLEAR_RADIUS,
  // v0.92.0 — 12-band size ladder up to 30 000u + giant streaming layer.
  ASTEROID_SPAWN_BANDS,
  ASTEROID_FIELD_MAX_RADIUS,
  ASTEROID_GIANT_CLASSES,
  ASTEROID_GIANT_FILLS,
  GIANT_STREAM_FACTOR,
  SPAWN_VOID_RADIUS,
  SPAWN_VOID_FADE,
  // v0.87.0 — distance fade that hides the streaming bubble edge.
  ASTEROID_FADE_START_DISTANCE,
  ASTEROID_FADE_END_DISTANCE,
  validateSpawnShares,
  // v0.86.0 — cluster / bunch gate that shapes the field.
  ASTEROID_CLUSTER_SCALE,
  ASTEROID_BUNCH_SCALE,
  ASTEROID_GRAIN_SCALE,
  ASTEROID_CLOUD_CUT,
  ASTEROID_CLOUD_SOFT,
  ASTEROID_BUNCH_CUT,
  ASTEROID_BUNCH_SOFT,
  ASTEROID_BUNCH_FLOOR,
  ASTEROID_BUNCH_GAIN,
  // Starfield (visual)
  STARFIELD_COUNT,
  STARFIELD_RADIUS,
  STARFIELD_SIZE,
  STARFIELD_SEED,
  // Nebula (visual)
  NEBULA_FADE_S,
  NEBULA_MAX_OPACITY,
  NEBULA_DEBUG_DEFAULT,
} from './constants.js';

export { mulberry32 } from './rng.js';
export { makeSimplex2 } from './noise.js';
export {
  hashChunk,
  densityAt,
  chunkHasNebula,
  sizeRadius,
  // v0.84.0 — radius → size tier (split halves take the tier of their
  // real radius instead of stepping size + 1).
  sizeForRadius,
  // v0.85.0 — radius inside a size band + the density gate the spawner
  // uses to leave empty lanes and crowded pockets.
  radiusInBand,
  createSpawnOccupancy,
  // v0.87.0 — empty zone around the player's spawn point.
  spawnVoidFactor,
  generateChunk,
  // v0.92.0 — giant bodies seen from a point (streaming layer for >300u).
  collectGiantsNear,
  // v0.69.6 — shape-distribution SSOT (helpers; the enum + weight
  // table + validator are re-exported via the constants.js entry
  // at the top of this file, which avoids a duplicate-export
  // SyntaxError caused by listing the same names twice).
  pickShapeType,
  shapeToIndex,
} from './chunks.js';

// Streaming layer (added 2026): the runtime that decides which
// chunks should be live based on the ship's position. Sits one
// layer above chunks.js — chunks.js generates the data, world.js
// decides what to keep in memory.
export {
  createWorld,
  worldToChunk,
  chunkKey,
  updateStreamingBubble,
  evictStaleChunks,
  getActiveChunks,
} from './world.js';

// v0.91.0 — fixed space station landmark: placement, scale and the asteroid
// spawn exclusion capsule around its axis.
export {
  STATION_POSITION,
  STATION_YAW,
  STATION_LENGTH,
  STATION_EXCLUSION_RADIUS,
  STATION_EXCLUSION_MARGIN,
  STATION_RING_RADIUS,
  STATION_RING_TUBE,
  STATION_MOUTH_WIDTH,
  STATION_MOUTH_HEIGHT,
  stationAxis,
  distanceToStationAxis,
  stationBlocksSpawn,
} from './station-footprint.js';

// v0.96.0 — galaxy / star systems: deterministic systems on a sector grid,
// celestial bodies per system, hyperjump targets (see galaxy.js).
export {
  HOME_SYSTEM,
  HOME_SYSTEM_NAME,
  HOME_SYSTEM_SEED,
  HYPERJUMP_RANGE_SECTORS,
  LIGHT_YEARS_PER_SECTOR,
  SYSTEM_TYPES,
  SYSTEM_TYPE_ORDER,
  SYSTEM_TYPE_WEIGHTS,
  SYSTEM_TYPE_LABELS,
  SYSTEM_TYPE_DESCRIPTIONS,
} from './galaxy-constants.js';
export {
  hashSystem,
  systemKey,
  generateSystemName,
  getSystem,
  getJumpTargets,
  minBodySurfaceDistance,
} from './galaxy.js';
