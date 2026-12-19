/**
 * Space station footprint — pure data-model constants and helpers.
 *
 * The station ('Kestrel Deep') is a fixed landmark, not a streamed entity.
 * Its placement lives here (SSOT) so the render layer
 * (`src/entities/station.js`) and the asteroid spawner (`src/world/chunks.js`)
 * agree on where the hull is:
 *
 *   - the station model's origin is the hangar mouth;
 *   - the hull extends STATION_LENGTH units along the station axis;
 *   - `stationBlocksSpawn(x, z, radius)` rejects any asteroid whose sphere
 *     would touch the hull capsule around that axis (field bodies AND the
 *     giant bands — a 30 km rock must not swallow the station).
 *
 * Scale: 1 world unit ~ 2 m. Ship = 6 u (~12 m), station ~2.6 km long,
 * habitat ring 600 u across, hangar mouth 112 x 72 u.
 *
 * @fileoverview Pure functions, no Three.js, no DOM.
 */

/** World position of the station's hangar mouth (three.js coordinates). */
export const STATION_POSITION = Object.freeze({ x: -80, y: 0, z: -520 });

/** Rotation of the station around the Y axis, in radians. The mouth faces
 *  (sin(yaw), 0, cos(yaw)) — 70 deg turns it toward +X and the player spawn,
 *  with the sunlit side toward the origin. */
export const STATION_YAW = (70 * Math.PI) / 180;

/** Hull length from the mouth to the tail mast, in world units (~2.5 km). */
export const STATION_LENGTH = 1270;

/** Radius of the capsule around the station axis that must stay clear of
 *  asteroids (covers the habitat ring, 300 + 32 u, and the radiator fins). */
export const STATION_EXCLUSION_RADIUS = 360;

/** Extra vacuum kept between the station hull and any rock surface. */
export const STATION_EXCLUSION_MARGIN = 24;

/** Habitat ring dimensions (model data, used for scale tests + docs). */
export const STATION_RING_RADIUS = 300;
export const STATION_RING_TUBE = 32;

/** Hangar mouth opening (width x height in world units). */
export const STATION_MOUTH_WIDTH = 112;
export const STATION_MOUTH_HEIGHT = 72;

/**
 * Unit direction of the station's long axis in the XZ plane (away from the
 * mouth, toward the tail).
 * @returns {{x:number, z:number}}
 */
export function stationAxis() {
  return { x: -Math.sin(STATION_YAW), z: -Math.cos(STATION_YAW) };
}

/**
 * Shortest distance in the XZ plane from (x, z) to the station's axis
 * segment (mouth -> tail).
 *
 * @param {number} x
 * @param {number} z
 * @returns {number}
 */
export function distanceToStationAxis(x, z) {
  const ax = STATION_POSITION.x;
  const az = STATION_POSITION.z;
  const axis = stationAxis();
  const abx = axis.x * STATION_LENGTH;
  const abz = axis.z * STATION_LENGTH;
  const lenSq = abx * abx + abz * abz;
  let t = ((x - ax) * abx + (z - az) * abz) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const px = ax + abx * t;
  const pz = az + abz * t;
  return Math.hypot(x - px, z - pz);
}

/**
 * True when an asteroid of `radius` centred at (x, z) would touch the
 * station's exclusion capsule (hull + vacuum margin).
 *
 * @param {number} x
 * @param {number} z
 * @param {number} [radius]
 * @returns {boolean}
 */
export function stationBlocksSpawn(x, z, radius = 0) {
  const surface = distanceToStationAxis(x, z) - Math.max(0, radius);
  return surface < STATION_EXCLUSION_RADIUS + STATION_EXCLUSION_MARGIN;
}
