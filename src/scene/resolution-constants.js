/**
 * Adaptive render-resolution tunables — the single source of truth for
 * the v0.77.0 runtime resolution controller
 * (`src/systems/adaptive-resolution.js`).
 *
 * ## What "render scale" means here
 *
 * `renderer.setPixelRatio(dpr * scale)` changes the size of the WebGL
 * drawing buffer, not the size of the canvas element on screen. The
 * canvas keeps its CSS size (full window), so the game always fills the
 * screen; a lower scale just renders fewer pixels and lets the browser
 * upscale them. The HTML HUD is untouched by this — it is DOM, not
 * canvas, so it stays pixel-sharp at every scale.
 *
 * `scale = 1.0` is the full device resolution (capped at
 * `MAX_PIXEL_RATIO`), `scale = 0.5` is a quarter of the pixels.
 *
 * @module resolution-constants
 */

/**
 * Hard cap on the device pixel ratio. Retina / 4K displays report
 * 2.0–3.0; rendering above 2.0 quadruples the pixel count for no
 * visible gain at this art style. This was the old fixed value and is
 * still the CEILING for the adaptive controller.
 */
export const MAX_PIXEL_RATIO = 2;

/** Lowest adaptive scale (0.5 = 25% of the base pixel count). */
export const MIN_RENDER_SCALE = 0.5;

/** Highest adaptive scale (= the base resolution). */
export const MAX_RENDER_SCALE = 1.0;

/**
 * Target frame time in ms (60fps). The controller compares the measured
 * average frame time against this. A vsync-locked 60Hz display sits at
 * ~16.7ms, which is inside the dead band, so a healthy game never
 * downscales and never oscillates.
 */
export const ADAPTIVE_TARGET_FRAME_MS = 1000 / 60;

/**
 * Measurement window length in ms. Time-based, not frame-based: a
 * machine running at 5fps must react within a second, not after 45
 * frames (9 seconds). On a healthy 60fps frame this is ~30 frames —
 * enough to smooth out single-frame jitter.
 */
export const ADAPTIVE_SAMPLE_MS = 500;

/** Minimum frames in a window before it can close (guards 1-frame noise). */
export const ADAPTIVE_MIN_FRAMES = 2;

/**
 * Per-frame delta cap for the average (ms). A single 600ms stall on an
 * otherwise healthy machine must not drag the average down 12× — the
 * window measures a trend, not the worst frame.
 */
export const ADAPTIVE_MAX_FRAME_MS = 250;

/**
 * Gaps above this are treated as a tab switch / debugger pause and
 * discarded. Deliberately high: a machine rendering at 1–2fps produces
 * 600ms frames and must still be measured (that is exactly the hardware
 * this feature exists for).
 */
export const ADAPTIVE_TAB_GAP_MS = 2000;

/** Scale change per step. 0.1 = 10% of the base resolution. */
export const ADAPTIVE_SCALE_STEP = 0.1;

/**
 * Down-scale threshold: average frame time above `target * 1.25`
 * (~20.8ms, i.e. below ~48fps) counts as "too slow".
 */
export const ADAPTIVE_DOWN_FACTOR = 1.25;

/**
 * Up-scale threshold: average frame time below `target * 0.92`
 * (~15.3ms) counts as "headroom". Kept inside the vsync dead band so a
 * 60Hz-locked frame does not trigger an up/down oscillation.
 */
export const ADAPTIVE_UP_FACTOR = 0.92;

/** Minimum time between two scale changes (anti-oscillation). */
export const ADAPTIVE_COOLDOWN_MS = 800;

/** Consecutive "fast" windows required before scaling up (slower than down). */
export const ADAPTIVE_UP_WINDOWS = 2;

/**
 * Fixed pixel ratio used by the capture path (`?capture=1` /
 * `?showcase`). Screenshots and recordings must not depend on how fast
 * the machine happened to be, so the controller is switched OFF and the
 * renderer runs at this fixed, high resolution.
 */
export const CAPTURE_PIXEL_RATIO = 2;
