/**
 * Unit tests for src/systems/adaptive-resolution.js.
 *
 * The controller is driven by an injected clock, so every window /
 * cooldown decision is deterministic — no real timers, no WebGL.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createAdaptiveResolution } from '../src/systems/adaptive-resolution.js';
import { MIN_RENDER_SCALE } from '../src/scene/resolution-constants.js';

// The real renderer boots at `min(devicePixelRatio, 2)` (src/scene.js),
// so the fake starts at the same base ratio the controller assumes.
function fakeRenderer(initialRatio = 2) {
  return {
    ratio: initialRatio,
    setPixelRatio(n) { this.ratio = n; },
    getPixelRatio() { return this.ratio; },
    domElement: { width: 2000, height: 1000 },
  };
}

function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    advance(ms) { t += ms; },
  };
}

/** Feed ~`totalMs` of frames, `frameMs` each. */
function feed(ctrl, clock, totalMs, frameMs) {
  const steps = Math.max(1, Math.round(totalMs / frameMs));
  for (let i = 0; i < steps; i++) {
    clock.advance(frameMs);
    ctrl.update();
  }
}

test('throws without a renderer', () => {
  assert.throws(() => createAdaptiveResolution({}), /renderer with setPixelRatio/);
});

test('healthy 60fps frames keep the full resolution (dead band, no oscillation)', () => {
  const renderer = fakeRenderer();
  const clock = fakeClock();
  const ctrl = createAdaptiveResolution({ renderer, dpr: 2, now: clock.now });

  feed(ctrl, clock, 6000, 16.7);

  assert.equal(ctrl.getState().scale, 1);
  assert.equal(renderer.ratio, 2, 'base device pixel ratio, capped at 2');
  assert.equal(ctrl.getState().enabled, true);
});

test('slow frames lower the scale in steps', () => {
  const renderer = fakeRenderer();
  const clock = fakeClock();
  const ctrl = createAdaptiveResolution({ renderer, dpr: 2, now: clock.now });

  feed(ctrl, clock, 3000, 40);

  assert.ok(ctrl.getState().scale < 1, 'scale must drop when frames run long');
  assert.equal(ctrl.getState().reason, 'slow');
  assert.ok(renderer.ratio < 2);
});

test('scale never drops below MIN_RENDER_SCALE', () => {
  const renderer = fakeRenderer();
  const clock = fakeClock();
  const ctrl = createAdaptiveResolution({ renderer, dpr: 2, now: clock.now });

  feed(ctrl, clock, 30000, 60);

  assert.equal(ctrl.getState().scale, MIN_RENDER_SCALE);
  assert.equal(renderer.ratio, 1, '2 * 0.5');
});

test('headroom raises the scale again (2 fast windows after the cooldown)', () => {
  const renderer = fakeRenderer();
  const clock = fakeClock();
  const ctrl = createAdaptiveResolution({ renderer, dpr: 2, now: clock.now });

  feed(ctrl, clock, 30000, 60); // down to the floor
  const floor = ctrl.getState().scale;
  feed(ctrl, clock, 30000, 4); // plenty of headroom

  assert.ok(ctrl.getState().scale > floor, 'scale must recover when frames are fast');
});

test('disabled controller never changes the scale', () => {
  const renderer = fakeRenderer();
  const clock = fakeClock();
  const ctrl = createAdaptiveResolution({ renderer, dpr: 2, enabled: false, now: clock.now });

  feed(ctrl, clock, 10000, 60);

  assert.equal(ctrl.getState().scale, 1);
  assert.equal(renderer.ratio, 2, 'renderer untouched when disabled');
});

test('a long frame gap (tab switch) is discarded, not counted as slow', () => {
  const renderer = fakeRenderer();
  const clock = fakeClock();
  const ctrl = createAdaptiveResolution({ renderer, dpr: 2, now: clock.now });

  clock.advance(5000); // > 250ms
  ctrl.update();

  assert.equal(ctrl.getState().scale, 1);
});

test('setFixedPixelRatio pins the resolution and disables adaptation', () => {
  const renderer = fakeRenderer();
  const clock = fakeClock();
  const ctrl = createAdaptiveResolution({ renderer, dpr: 1, now: clock.now });

  const state = ctrl.setFixedPixelRatio(2);

  assert.equal(renderer.ratio, 2);
  assert.equal(state.enabled, false);
  assert.equal(state.scale, 2);
  assert.equal(state.reason, 'fixed');

  feed(ctrl, clock, 10000, 60);
  assert.equal(renderer.ratio, 2, 'fixed ratio survives slow frames');
});

test('setManualScale clamps and applies on the next window', () => {
  const renderer = fakeRenderer();
  const clock = fakeClock();
  const ctrl = createAdaptiveResolution({ renderer, dpr: 2, now: clock.now });

  ctrl.setManualScale(0.25); // below the floor → clamped
  feed(ctrl, clock, 1200, 16.7);

  const state = ctrl.getState();
  assert.equal(state.scale, MIN_RENDER_SCALE);
  assert.equal(state.reason, 'manual');
});

test('getState reports the drawing-buffer pixel count', () => {
  const renderer = fakeRenderer();
  const clock = fakeClock();
  const ctrl = createAdaptiveResolution({ renderer, dpr: 2, now: clock.now });

  const state = ctrl.getState();
  assert.equal(state.width, 2000);
  assert.equal(state.height, 1000);
  assert.equal(state.pixels, 2_000_000);
  assert.equal(state.pixelRatio, 2);
});
