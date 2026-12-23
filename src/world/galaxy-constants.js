/**
 * Galaxy / star-system constants — single source of truth for the
 * v0.96.0 space-system redesign.
 *
 * The galaxy is a grid of star systems: every integer sector (gx, gz)
 * owns exactly one system. Wherever the player is, they are inside some
 * system; flying inside a system is unbounded (the chunk field streams
 * forever), and a hyperjump moves the ship to a neighbouring sector.
 *
 * This file holds only numbers/labels. The deterministic generation
 * lives in `galaxy.js`.
 */
import { INITIAL_SYSTEM_SEED } from './chunk-constants.js';

/**
 * The home system ("Kestrel", "Kestrel Deep" station) at sector (0, 0).
 * Its asteroid seed is the historical `INITIAL_SYSTEM_SEED`, so the
 * starting field (and every existing test/screenshot) is unchanged.
 */
export const HOME_SYSTEM = Object.freeze({ gx: 0, gz: 0 });
export const HOME_SYSTEM_NAME = 'Kestrel';
export const HOME_SYSTEM_SEED = INITIAL_SYSTEM_SEED >>> 0;

/**
 * Hyperjump range in sectors (Chebyshev distance). Range 1 = the eight
 * surrounding systems. A jump never stays in the current system.
 */
export const HYPERJUMP_RANGE_SECTORS = 1;

/** Display-only distance conversion for the star map (light years per sector). */
export const LIGHT_YEARS_PER_SECTOR = 3.4;

/** Star system archetypes. */
export const SYSTEM_TYPES = Object.freeze({
  PLANETARY: 'planetary',
  ASTEROID_BELT: 'asteroid_belt',
  BLACK_HOLE: 'black_hole',
  MAGNETAR: 'magnetar',
});

/** Stable order for weight sampling + docs. */
export const SYSTEM_TYPE_ORDER = Object.freeze([
  SYSTEM_TYPES.PLANETARY,
  SYSTEM_TYPES.ASTEROID_BELT,
  SYSTEM_TYPES.BLACK_HOLE,
  SYSTEM_TYPES.MAGNETAR,
]);

/** Percentage weights (must sum to 100, guarded in galaxy.js). */
export const SYSTEM_TYPE_WEIGHTS = Object.freeze({
  [SYSTEM_TYPES.PLANETARY]: 52,
  [SYSTEM_TYPES.ASTEROID_BELT]: 22,
  [SYSTEM_TYPES.BLACK_HOLE]: 13,
  [SYSTEM_TYPES.MAGNETAR]: 13,
});

export const SYSTEM_TYPE_LABELS = Object.freeze({
  [SYSTEM_TYPES.PLANETARY]: 'PLANETARY SYSTEM',
  [SYSTEM_TYPES.ASTEROID_BELT]: 'ASTEROID BELT',
  [SYSTEM_TYPES.BLACK_HOLE]: 'BLACK HOLE',
  [SYSTEM_TYPES.MAGNETAR]: 'MAGNETAR',
});

export const SYSTEM_TYPE_DESCRIPTIONS = Object.freeze({
  [SYSTEM_TYPES.PLANETARY]: 'A star with orbiting planets.',
  [SYSTEM_TYPES.ASTEROID_BELT]: 'A dim star inside a broad belt of rock.',
  [SYSTEM_TYPES.BLACK_HOLE]: 'A black hole with a glowing accretion disc.',
  [SYSTEM_TYPES.MAGNETAR]: 'A magnetar: a neutron star with pulsing beams.',
});

/**
 * Star colour palettes (hex) per type. Planetary systems vary from
 * white/yellow to orange and blue-white; the exotic types have fixed
 * colours. `star.color` drives the sun mesh + light tint (the lighting
 * rig is recoloured per system).
 */
export const STAR_PALETTE = Object.freeze({
  [SYSTEM_TYPES.PLANETARY]: Object.freeze([0xfff8e7, 0xffe6b8, 0xffc98a, 0xd6e4ff, 0xfff0d0]),
  [SYSTEM_TYPES.ASTEROID_BELT]: Object.freeze([0xffc878, 0xffa050, 0xffd9a8]),
  [SYSTEM_TYPES.BLACK_HOLE]: Object.freeze([0xff9a4a]),
  [SYSTEM_TYPES.MAGNETAR]: Object.freeze([0xbfe9ff]),
});

/** Planet surface colour palette (hex). */
export const PLANET_COLORS = Object.freeze([
  0x9fb6c9, 0xc98f66, 0xd9b38c, 0x7fa88a, 0xb4a1c9, 0xc96f5a, 0x8fa3b8, 0xd6c49a,
]);

/** Rocky belt-planet palette (hex). */
export const ROCKY_PLANET_COLORS = Object.freeze([
  0x8c8175, 0x9a8b7a, 0x7d7468, 0xa39482, 0x6f6a62,
]);

/** Accretion disc / magnetar beam tint. */
export const BLACK_HOLE_DISC_COLOR = 0xff8a3c;
export const BLACK_HOLE_OUTER_DISC_COLOR = 0xffc27a;
export const MAGNETAR_BEAM_COLOR = 0xbfe9ff;

/**
 * Celestial body placement bands (world units, XZ plane).
 *
 * All bodies sit far outside the play area (spawn clear zone + field
 * bubble) as sky landmarks; the closest body surface is always at
 * least `BODY_MIN_SURFACE_DISTANCE` from the local origin.
 */
export const BODY_PLANET_DISTANCE_MIN = 18000;
export const BODY_PLANET_DISTANCE_MAX = 80000;
export const BODY_PLANET_RADIUS_MIN = 1500;
export const BODY_PLANET_RADIUS_MAX = 5200;
export const BODY_ROCKY_RADIUS_MIN = 900;
export const BODY_ROCKY_RADIUS_MAX = 2600;
export const BODY_BLACK_HOLE_DISTANCE_MIN = 26000;
export const BODY_BLACK_HOLE_DISTANCE_MAX = 44000;
export const BODY_BLACK_HOLE_RADIUS_MIN = 5200;
export const BODY_BLACK_HOLE_RADIUS_MAX = 7800;
export const BODY_MAGNETAR_DISTANCE_MIN = 24000;
export const BODY_MAGNETAR_DISTANCE_MAX = 40000;
export const BODY_MAGNETAR_RADIUS_MIN = 1600;
export const BODY_MAGNETAR_RADIUS_MAX = 3000;
export const BODY_MIN_SURFACE_DISTANCE = 12000;

/** Fixed home-system planets (name, distance, angle rad, radius, colour, ring). */
export const HOME_SYSTEM_BODIES = Object.freeze([
  Object.freeze({ name: 'Kestrel I', distance: 22000, angle: -1.05, radius: 2200, color: 0xc98f66, ring: false, seed: 0x1001 }),
  Object.freeze({ name: 'Kestrel II', distance: 41000, angle: -2.25, radius: 3600, color: 0x7fb6d9, ring: true, seed: 0x1002 }),
  Object.freeze({ name: 'Kestrel III', distance: 68000, angle: -0.25, radius: 5000, color: 0xd9b38c, ring: false, seed: 0x1003 }),
]);

/** Home star colour (matches the tuned `SUN_COLOR`). */
export const HOME_STAR_COLOR = 0xfff8e7;
