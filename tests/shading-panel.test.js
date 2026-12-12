/**
 * v0.73.5 — Shading Tuner Panel regression guard (object view).
 *
 * The panel replaces the AI Live Tuners while the object viewer is
 * active and exposes live sun / fill / material / camera controls
 * plus EXTRACT JSON. These tests pin:
 *
 *   1. Pure helpers (sunDirectionFromSpherical, clampNum, toHex).
 *   2. Spec/group invariants — every SHADING_GROUPS key has a
 *      SHADING_SPECS entry and no key appears twice (the "undefined
 *      slider" trap that motivated tests/ai-tuners-panel.test.js).
 *   3. Defaults = the game's canonical lighting: applying the default
 *      bag to a real createSpaceLighting() must reproduce the exact
 *      sun position / intensities / colors from lighting-constants.
 *   4. Material overrides: tint multiplies the original color (never
 *      clobbers it), normal intensity preserves the Y sign, and
 *      RESET restores the originals.
 *   5. Export shape — the EXTRACT JSON the user pastes to the agent.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  SHADING_SPECS,
  SHADING_GROUPS,
  SHADING_DEFAULTS,
  sunDirectionFromSpherical,
  clampNum,
  toHex,
  createShadingPanel,
} from '../src/ui/shading-panel.js';
import {
  SUN_DIRECTION,
  SUN_DISTANCE,
  DIRECTIONAL_INTENSITY,
  POINT_INTENSITY,
  SUN_COLOR,
  HEMISPHERE_INTENSITY,
  HEMISPHERE_SKY_COLOR,
  HEMISPHERE_GROUND_COLOR,
  AMBIENT_INTENSITY,
  AMBIENT_COLOR,
} from '../src/scene/lighting-constants.js';
import { createSpaceLighting } from '../src/systems/space-lighting.js';

// ------------------------------------------------------------------
// Spec/group invariants
// ------------------------------------------------------------------

test('regression: every SHADING_GROUPS key has a SHADING_SPECS entry', () => {
  for (const group of SHADING_GROUPS) {
    for (const key of group.keys) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(SHADING_SPECS, key),
        `SHADING_GROUPS key "${key}" (group "${group.name}") must have a SHADING_SPECS entry`,
      );
    }
  }
});

test('regression: no key appears in two groups (no duplicate sliders)', () => {
  const seen = new Set();
  for (const group of SHADING_GROUPS) {
    for (const key of group.keys) {
      assert.ok(!seen.has(key), `key "${key}" appears in more than one group`);
      seen.add(key);
    }
  }
});

test('regression: every SHADING_SPECS key is listed in some group (no orphan sliders)', () => {
  const grouped = new Set();
  for (const group of SHADING_GROUPS) {
    for (const key of group.keys) grouped.add(key);
  }
  for (const key of Object.keys(SHADING_SPECS)) {
    assert.ok(grouped.has(key), `spec key "${key}" has no group row`);
  }
});

// ------------------------------------------------------------------
// Pure helpers
// ------------------------------------------------------------------

test('sunDirectionFromSpherical: matches the showcase orbit convention', () => {
  // azimuth 0 → +Z, elevation 0 → in the XZ plane.
  const fwd = sunDirectionFromSpherical(0, 0);
  assert.ok(Math.abs(fwd.x) < 1e-9 && Math.abs(fwd.z - 1) < 1e-9 && Math.abs(fwd.y) < 1e-9);
  // azimuth PI/2 → +X.
  const right = sunDirectionFromSpherical(Math.PI / 2, 0);
  assert.ok(Math.abs(right.x - 1) < 1e-9 && Math.abs(right.z) < 1e-9);
  // elevation PI/2 → straight up.
  const top = sunDirectionFromSpherical(0, Math.PI / 2);
  assert.ok(Math.abs(top.y - 1) < 1e-9);
  // Always a unit vector.
  for (const [az, el] of [[0.3, 0.2], [1.9, -0.6], [5.2, 1.2], [3.1, -1.3]]) {
    const d = sunDirectionFromSpherical(az, el);
    assert.ok(Math.abs(Math.hypot(d.x, d.y, d.z) - 1) < 1e-9, `unit length at (${az}, ${el})`);
  }
});

test('sunDirectionFromSpherical: SHADING_DEFAULTS reproduce SUN_DIRECTION', () => {
  const d = sunDirectionFromSpherical(SHADING_DEFAULTS.azimuth, SHADING_DEFAULTS.elevation);
  const len = Math.hypot(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z);
  assert.ok(Math.abs(d.x - SUN_DIRECTION.x / len) < 1e-6, `x ${d.x} vs ${SUN_DIRECTION.x / len}`);
  assert.ok(Math.abs(d.y - SUN_DIRECTION.y / len) < 1e-6, `y ${d.y} vs ${SUN_DIRECTION.y / len}`);
  assert.ok(Math.abs(d.z - SUN_DIRECTION.z / len) < 1e-6, `z ${d.z} vs ${SUN_DIRECTION.z / len}`);
});

test('clampNum: clamps, passes through, rejects non-finite', () => {
  assert.equal(clampNum(5, 0, 1), 1);
  assert.equal(clampNum(-1, 0, 1), 0);
  assert.equal(clampNum(0.5, 0, 1), 0.5);
  assert.equal(clampNum(NaN, 0, 1), 0);
  assert.equal(clampNum(Infinity, 0, 1), 1);
  assert.equal(clampNum('x', 0, 1), 0);
});

test('toHex: 0xrrggbb → #rrggbb, defensive on bad input', () => {
  assert.equal(toHex(0xfff8e7), '#fff8e7');
  assert.equal(toHex(0x000000), '#000000');
  assert.equal(toHex(0xffffff), '#ffffff');
  assert.equal(toHex(NaN), '#ffffff');
  assert.equal(toHex(undefined), '#ffffff');
});

// ------------------------------------------------------------------
// Defaults = canonical game lighting
// ------------------------------------------------------------------

test('applyFrame with defaults reproduces the canonical lighting', () => {
  const lighting = createSpaceLighting();
  // Sanity: defaults match the constants.
  assert.equal(SHADING_DEFAULTS.distance, SUN_DISTANCE);
  assert.equal(SHADING_DEFAULTS.directionalIntensity, DIRECTIONAL_INTENSITY);
  assert.equal(SHADING_DEFAULTS.pointIntensity, POINT_INTENSITY);
  assert.equal(SHADING_DEFAULTS.sunColor, toHex(SUN_COLOR));
  assert.equal(SHADING_DEFAULTS.hemisphereIntensity, HEMISPHERE_INTENSITY);
  assert.equal(SHADING_DEFAULTS.hemisphereSky, toHex(HEMISPHERE_SKY_COLOR));
  assert.equal(SHADING_DEFAULTS.hemisphereGround, toHex(HEMISPHERE_GROUND_COLOR));
  assert.equal(SHADING_DEFAULTS.ambientIntensity, AMBIENT_INTENSITY);
  assert.equal(SHADING_DEFAULTS.ambientColor, toHex(AMBIENT_COLOR));

  const panel = createShadingPanel({ lighting, getMaterials: () => [] });
  panel.applyFrame();

  // Sun position = SUN_DIRECTION * SUN_DISTANCE (unit vector from the
  // spherical defaults).
  const dir = sunDirectionFromSpherical(SHADING_DEFAULTS.azimuth, SHADING_DEFAULTS.elevation);
  const want = {
    x: dir.x * SUN_DISTANCE,
    y: dir.y * SUN_DISTANCE,
    z: dir.z * SUN_DISTANCE,
  };
  assert.ok(Math.abs(lighting.sunGroup.position.x - want.x) < 1e-6);
  assert.ok(Math.abs(lighting.sunGroup.position.y - want.y) < 1e-6);
  assert.ok(Math.abs(lighting.sunGroup.position.z - want.z) < 1e-6);
  assert.ok(Math.abs(lighting.directionalLight.position.x - want.x) < 1e-6);
  assert.equal(lighting.directionalLight.intensity, DIRECTIONAL_INTENSITY);
  assert.equal(lighting.pointLight.intensity, POINT_INTENSITY);
  assert.equal(lighting.hemisphereLight.intensity, HEMISPHERE_INTENSITY);
  assert.equal(lighting.ambientLight.intensity, AMBIENT_INTENSITY);
  assert.equal(lighting.directionalLight.color.getHex(), SUN_COLOR);
  assert.equal(lighting.sunMesh.material.color.getHex(), SUN_COLOR);
  assert.equal(lighting.hemisphereLight.groundColor.getHex(), HEMISPHERE_GROUND_COLOR);
});

// ------------------------------------------------------------------
// Material overrides + reset
// ------------------------------------------------------------------

test('applyFrame: tint multiplies the ORIGINAL color, never clobbers it', () => {
  const lighting = createSpaceLighting();
  const mat = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.5, metalness: 0.2 });
  const panel = createShadingPanel({ lighting, getMaterials: () => [mat] });
  panel.applyFrame(); // identity: color unchanged
  assert.equal(mat.color.getHex(), 0x888888, 'default tint is identity');

  panel.setValue('tint', '#ff0000');
  panel.applyFrame();
  assert.equal(mat.color.getHex(), 0x880000, 'red tint multiplies: 0x88 stays, G/B zeroed');

  // Toggling tint back to white restores the multiplied original
  // (0x888888 × 0xffffff = 0x888888).
  panel.setValue('tint', '#ffffff');
  panel.applyFrame();
  assert.equal(mat.color.getHex(), 0x888888);
});

test('applyFrame: roughness/metalness clamp to [0,1]', () => {
  const lighting = createSpaceLighting();
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.2 });
  const panel = createShadingPanel({ lighting, getMaterials: () => [mat] });
  panel.setValue('roughness', 0.1);
  panel.setValue('metalness', 0.9);
  panel.applyFrame();
  assert.equal(mat.roughness, 0.1);
  assert.equal(mat.metalness, 0.9);
  panel.setValue('roughness', 99);
  panel.setValue('metalness', -5);
  panel.applyFrame();
  assert.equal(mat.roughness, 1, 'clamped to max');
  assert.equal(mat.metalness, 0, 'clamped to min');
});

test('applyFrame: normal intensity scales magnitude but preserves the Y sign', () => {
  const lighting = createSpaceLighting();
  const mat = new THREE.MeshStandardMaterial();
  mat.normalScale.set(1, -1); // the game's glTF Y-flip convention
  const panel = createShadingPanel({ lighting, getMaterials: () => [mat] });
  panel.setValue('normalIntensity', 2.5);
  panel.applyFrame();
  assert.equal(mat.normalScale.x, 2.5);
  assert.equal(mat.normalScale.y, -2.5, 'Y sign preserved');
  // Positive-sign material stays positive.
  const mat2 = new THREE.MeshStandardMaterial();
  mat2.normalScale.set(1, 1);
  const panel2 = createShadingPanel({ lighting, getMaterials: () => [mat2] });
  panel2.setValue('normalIntensity', 1.5);
  panel2.applyFrame();
  assert.equal(mat2.normalScale.y, 1.5);
});

test('resetAll restores original material values (identity again)', () => {
  const lighting = createSpaceLighting();
  const mat = new THREE.MeshStandardMaterial({ color: 0x4488cc, roughness: 0.3, metalness: 0.7 });
  mat.normalScale.set(1, -1);
  const panel = createShadingPanel({ lighting, getMaterials: () => [mat] });
  panel.setValue('tint', '#ff0000');
  panel.setValue('roughness', 0.9);
  panel.setValue('metalness', 0.1);
  panel.setValue('normalIntensity', 2);
  panel.applyFrame();
  assert.notEqual(mat.roughness, 0.3);

  panel.resetAll();
  assert.equal(mat.color.getHex(), 0x4488cc, 'color restored');
  assert.equal(mat.roughness, 0.3, 'roughness restored');
  assert.equal(mat.metalness, 0.7, 'metalness restored');
  assert.equal(mat.normalScale.x, 1, 'normal magnitude restored');
  assert.equal(mat.normalScale.y, -1, 'normal sign restored');
  assert.equal(panel.getSnapshot().tint, '#ffffff', 'bag reset to defaults');
});

// ------------------------------------------------------------------
// Export shape
// ------------------------------------------------------------------

test('exportSnapshot: sections sun/fill/material/camera + object info', () => {
  const lighting = createSpaceLighting();
  const panel = createShadingPanel({
    lighting,
    getMaterials: () => [],
    getObjectInfo: () => ({ index: 3, label: 'Asteroid · Craggy Rock · Texture 1/5' }),
    getCameraReset: () => true,
  });
  panel.setValue('directionalIntensity', 7.5);
  const snap = panel.exportSnapshot();
  assert.equal(snap.source, 'shading-panel');
  assert.equal(snap.object.index, 3);
  assert.equal(snap.object.label, 'Asteroid · Craggy Rock · Texture 1/5');
  assert.equal(snap.sun.directionalIntensity, 7.5);
  assert.equal(typeof snap.sun.azimuth, 'number');
  assert.equal(typeof snap.fill.hemisphereIntensity, 'number');
  assert.equal(typeof snap.material.roughness, 'number');
  assert.equal(snap.camera.resetOrbitOnSwitch, true, 'camera flag read from getCameraReset');
  // Everything serializes cleanly (the user pastes this JSON to the agent).
  assert.doesNotThrow(() => JSON.stringify(snap));
});

test('createShadingPanel requires a mount root', () => {
  const panel = createShadingPanel({});
  assert.throws(() => panel.mount(null), /rootEl is required/);
  assert.throws(() => panel.mount(undefined), /rootEl is required/);
});
