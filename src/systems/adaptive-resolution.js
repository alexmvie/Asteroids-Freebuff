/**
 * Adaptive render resolution — dynamic resolution scaling for the game
 * canvas.
 *
 * Measures real frame time and lowers / raises
 * `renderer.setPixelRatio()` toward a target framerate. On a weak GPU
 * the game renders fewer pixels (faster); on a strong GPU it stays at
 * the full device resolution (sharp). The CSS size of the canvas does
 * not change, so the game always fills the window. The HUD is DOM, so
 * it never loses sharpness.
 *
 * ## Why the game's `dt` cannot be used
 *
 * The render loop clamps `dt` to 1/30s (`Math.min(clock.getDelta(), 1/30)`),
 * so it is NOT a frame-time measurement. This module keeps its own clock
 * and measures the raw interval between `update()` calls.
 *
 * ## Anti-oscillation
 *
 * - A dead band: only down-scale above `target * 1.25`, only up-scale
 *   below `target * 0.92`. A vsync-locked 60Hz frame (~16.7ms) sits
 *   between the two and never triggers a change.
 * - A cooldown between changes, longer for up-scaling.
 * - Up-scaling needs two consecutive fast windows; down-scaling one slow
 *   window.
 * - A tab switch (frame gap > 250ms) discards the window instead of
 *   counting it as "slow".
 *
 * ## Capture mode
 *
 * `setFixedPixelRatio()` disables the controller and pins the pixel
 * ratio, so screenshots and recordings are reproducible.
 *
 * Pure-ish: no Three.js import, no DOM beyond reading
 * `window.devicePixelRatio` and `renderer.domElement`. Testable in Node
 * with a fake renderer.
 *
 * @module adaptive-resolution
 */

import {
  MAX_PIXEL_RATIO,
  MIN_RENDER_SCALE,
  MAX_RENDER_SCALE,
  ADAPTIVE_TARGET_FRAME_MS,
  ADAPTIVE_SAMPLE_MS,
  ADAPTIVE_MIN_FRAMES,
  ADAPTIVE_MAX_FRAME_MS,
  ADAPTIVE_TAB_GAP_MS,
  ADAPTIVE_SCALE_STEP,
  ADAPTIVE_DOWN_FACTOR,
  ADAPTIVE_UP_FACTOR,
  ADAPTIVE_COOLDOWN_MS,
  ADAPTIVE_UP_WINDOWS,
} from '../scene/resolution-constants.js';

/** Device pixel ratio, SSR-safe and always a positive finite number. */
function readDevicePixelRatio() {
  if (typeof window === 'undefined') return 1;
  const dpr = window.devicePixelRatio;
  return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * @param {{
 *   renderer: { setPixelRatio: (n: number) => void, getPixelRatio?: () => number, domElement?: { width?: number, height?: number } },
 *   enabled?: boolean,
 *   onChange?: (state: ReturnType<typeof getState>) => void,
 *   now?: () => number,
 *   dpr?: number,
 * }} opts
 */
export function createAdaptiveResolution({
  renderer,
  enabled = true,
  onChange,
  now,
  dpr,
} = {}) {
  if (!renderer || typeof renderer.setPixelRatio !== 'function') {
    throw new Error('createAdaptiveResolution: renderer with setPixelRatio() is required');
  }

  const clock = typeof now === 'function' ? now : nowMs;
  const basePixelRatio = Math.min(
    Number.isFinite(dpr) && dpr > 0 ? dpr : readDevicePixelRatio(),
    MAX_PIXEL_RATIO,
  );

  let on = !!enabled;
  let scale = MAX_RENDER_SCALE;
  let manualScale = null;
  let lastTs = null;
  let acc = 0;
  let frames = 0;
  let avgFrameMs = 0;
  let upWindows = 0;
  let lastChangeAt = -Infinity;
  let reason = 'initial';

  function getState() {
    const dom = renderer.domElement;
    const width = dom && typeof dom.width === 'number' ? dom.width : 0;
    const height = dom && typeof dom.height === 'number' ? dom.height : 0;
    return {
      enabled: on,
      scale: Math.round(scale * 1000) / 1000,
      pixelRatio: Math.round(basePixelRatio * scale * 1000) / 1000,
      basePixelRatio,
      width,
      height,
      pixels: width * height,
      avgFrameMs: Math.round(avgFrameMs * 100) / 100,
      reason,
    };
  }

  function notify() {
    if (typeof onChange === 'function') onChange(getState());
  }

  /**
   * Apply a new scale. Clamped to the adaptive range; a no-op when the
   * clamped value equals the current scale (so hitting the floor does not
   * reset the cooldown every window).
   */
  function applyScale(next, ts, why) {
    const clamped = Math.min(MAX_RENDER_SCALE, Math.max(MIN_RENDER_SCALE, next));
    if (Math.abs(clamped - scale) < 1e-4) return false;
    // Quantize to 0.001: repeated +/- 0.1 steps otherwise drift into
    // 0.5000000000000001 and the pixel ratio stops being an exact number.
    scale = Math.round(clamped * 1000) / 1000;
    reason = why;
    lastChangeAt = ts;
    upWindows = 0;
    renderer.setPixelRatio(basePixelRatio * scale);
    notify();
    return true;
  }

  /** Measure one frame. Call once per rendered frame. */
  function update() {
    if (!on) return getState();
    const ts = clock();
    if (lastTs == null) {
      lastTs = ts;
      return getState();
    }
    const delta = ts - lastTs;
    lastTs = ts;
    // Tab switch / debugger pause only. A genuinely slow machine
    // (1–2fps = 500–1000ms frames) must still be measured — that is the
    // hardware this controller exists for.
    if (!(delta > 0) || delta > ADAPTIVE_TAB_GAP_MS) {
      acc = 0;
      frames = 0;
      return getState();
    }
    // Clamp one outlier frame so a single hitch cannot dominate a window.
    acc += Math.min(delta, ADAPTIVE_MAX_FRAME_MS);
    frames += 1;
    // Time-based window: closes after ADAPTIVE_SAMPLE_MS of sampled
    // frames (or later on very slow machines, where one frame already
    // exceeds it).
    if (frames < ADAPTIVE_MIN_FRAMES || acc < ADAPTIVE_SAMPLE_MS) return getState();

    avgFrameMs = acc / frames;
    acc = 0;
    frames = 0;

    if (manualScale != null) {
      applyScale(manualScale, ts, 'manual');
      return getState();
    }

    const target = ADAPTIVE_TARGET_FRAME_MS;
    const cooling = ts - lastChangeAt < ADAPTIVE_COOLDOWN_MS;

    if (avgFrameMs > target * ADAPTIVE_DOWN_FACTOR) {
      upWindows = 0;
      if (!cooling) applyScale(scale - ADAPTIVE_SCALE_STEP, ts, 'slow');
    } else if (avgFrameMs < target * ADAPTIVE_UP_FACTOR) {
      if (!cooling) {
        upWindows += 1;
        if (upWindows >= ADAPTIVE_UP_WINDOWS) applyScale(scale + ADAPTIVE_SCALE_STEP, ts, 'fast');
      }
    } else {
      // Inside the dead band: stable, reset the up-streak.
      upWindows = 0;
    }

    return getState();
  }

  /** Turn the controller on/off. Disabling leaves the current scale in place. */
  function setEnabled(v) {
    on = !!v;
    reason = on ? 'enabled' : 'disabled';
    return getState();
  }

  function isEnabled() {
    return on;
  }

  /**
   * Pin the pixel ratio (capture mode) and switch the controller off, so
   * screenshots are reproducible regardless of machine speed.
   */
  function setFixedPixelRatio(pixelRatio) {
    if (!Number.isFinite(pixelRatio) || pixelRatio <= 0) {
      throw new Error(`setFixedPixelRatio: invalid pixel ratio ${pixelRatio}`);
    }
    on = false;
    manualScale = null;
    renderer.setPixelRatio(pixelRatio);
    scale = pixelRatio / basePixelRatio;
    reason = 'fixed';
    notify();
    return getState();
  }

  /** Force a scale (0.5–1.0) or pass `null` to return to automatic. */
  function setManualScale(next) {
    if (next == null) {
      manualScale = null;
      reason = 'auto';
      return getState();
    }
    manualScale = Math.min(MAX_RENDER_SCALE, Math.max(MIN_RENDER_SCALE, Number(next)));
    on = true;
    return getState();
  }

  return {
    update,
    getState,
    setEnabled,
    isEnabled,
    setFixedPixelRatio,
    setManualScale,
  };
}
