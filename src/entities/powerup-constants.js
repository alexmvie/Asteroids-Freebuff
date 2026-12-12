/**
 * Power-up tunables — the single source of truth for the power-up
 * entity's physics constants.
 *
 * Kept separate from `powerup.js` so the PURE brain (`ai.js`) can read
 * the push-decay coefficient without importing the Three.js entity
 * module (the project's `<topic>-constants.js` convention — see
 * `ship-constants.js`, `camera-constants.js`).
 */

/**
 * Exponential drag applied to a pushed power-up each frame.
 * `v(t+dt) = v(t) * exp(-POWERUP_PUSH_DRAG * dt)`.
 *
 * Under this decay the total displacement after t seconds is
 * `v0·(1 − e^(−k·t))/k`, i.e. the pickup comes to rest `v0/k` away
 * from where the push started. The AI's COLLECT intercept uses the
 * same closed form, so this value MUST match the entity's update.
 */
export const POWERUP_PUSH_DRAG = 3.0;
