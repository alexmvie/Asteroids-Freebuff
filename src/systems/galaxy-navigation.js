/**
 * Galaxy navigation (v0.96.0) — pure-ish state holder for "which system
 * am I in" and "which neighbour can I hyperjump to".
 *
 * No Three.js, no DOM, no timers: `main.js` owns the jump animation and
 * calls `jumpTo(gx, gz)` at the midpoint of the fade. Easy to unit test.
 *
 * API:
 *   - getCurrent()            → current System descriptor
 *   - getTargets()            → jump targets of the current system
 *   - canJumpTo(gx, gz)       → boolean (target is in range)
 *   - jumpTo(gx, gz)          → { from, to } (throws outside range)
 *   - resetTo(gx, gz)         → { from, to } (unconditional; game restart)
 */
import { HOME_SYSTEM } from '../world/galaxy-constants.js';
import { getSystem, getJumpTargets } from '../world/galaxy.js';

export function createGalaxyNavigation({ start = HOME_SYSTEM, onChange = null } = {}) {
  if (!start || !Number.isInteger(start.gx) || !Number.isInteger(start.gz)) {
    throw new Error('createGalaxyNavigation: start must have integer gx and gz');
  }
  let current = getSystem(start.gx, start.gz);

  function getCurrent() {
    return current;
  }

  function getTargets() {
    return getJumpTargets(current);
  }

  function canJumpTo(gx, gz) {
    if (!Number.isInteger(gx) || !Number.isInteger(gz)) return false;
    return getTargets().some((t) => t.system.gx === gx && t.system.gz === gz);
  }

  function commit(next, reason) {
    const from = current;
    current = next;
    if (typeof onChange === 'function') {
      onChange({ from, to: next, reason });
    }
    return { from, to: next };
  }

  function jumpTo(gx, gz) {
    if (!Number.isInteger(gx) || !Number.isInteger(gz)) {
      throw new Error(`jumpTo: gx and gz must be integers, got (${gx}, ${gz})`);
    }
    const target = getTargets().find((t) => t.system.gx === gx && t.system.gz === gz);
    if (!target) {
      throw new Error(`jumpTo: sector (${gx}, ${gz}) is outside hyperjump range of (${current.gx}, ${current.gz})`);
    }
    return commit(target.system, 'hyperjump');
  }

  function resetTo(gx, gz) {
    if (!Number.isInteger(gx) || !Number.isInteger(gz)) {
      throw new Error(`resetTo: gx and gz must be integers, got (${gx}, ${gz})`);
    }
    return commit(getSystem(gx, gz), 'reset');
  }

  return { getCurrent, getTargets, canJumpTo, jumpTo, resetTo };
}
