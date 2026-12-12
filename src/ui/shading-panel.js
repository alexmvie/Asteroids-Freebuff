/**
 * Shading Tuner Panel — live lighting + material controls for the
 * object-viewer (showcase) mode.
 *
 * v0.73.5 — the user's request: in the object view, instead of the AI
 * live tuner window, a window where every shading parameter can be
 * adjusted live — sun (azimuth / elevation / distance / intensities /
 * color), environment fill (hemisphere + ambient), material
 * properties of the currently displayed object (albedo tint /
 * roughness / metalness / normal intensity / emissive intensity) —
 * plus an EXTRACT button that serializes the current settings so the
 * user can hand them to the agent to hardcode.
 *
 * Scope: the panel's overrides only apply WHILE the showcase is
 * active (main.js wires `showcase.setFrameHook(() => panel.applyFrame())`,
 * and showcase.update() only runs while active). Exiting the object
 * viewer returns the game to the canonical lighting constants — the
 * tuned values are meant to be EXTRACTED and hardcoded, not to leak
 * into gameplay.
 *
 * Why a per-frame hook: the space-lighting system re-derives sun
 * position + light intensities/colors from the frozen constants on
 * every tick (`lighting.update()`), so a one-shot mutation would be
 * overwritten next frame. `applyFrame()` re-applies the override bag
 * AFTER `updateLighting` each frame — the override always wins.
 *
 * Material overrides: identity values by default (tint #ffffff,
 * roughness 1, metalness 0, normal ×1, emissive 0), so the panel is a
 * no-op until the user drags. First contact with a material snapshots
 * its original values into a WeakMap; RESET restores from that
 * snapshot (for currently-visible AND previously-touched materials —
 * the Blender GLB materials are cached and shared across entries).
 *
 * Architecture mirrors src/ui/ai-tuners-panel.js (pure helpers +
 * specs + composing factory), and the DOM reuses the `.ai-tuner__*`
 * BEM classes so the panel inherits the established slider/label/
 * value/button visual language without duplicating CSS. Only the
 * wrapper + color rows + checkbox + info line + extract box need new
 * classes (`.shading-panel__*`, see styles.css).
 *
 * Removal: delete this file + the import/mount/frame-hook wiring +
 * the `[data-shading-root]` container in index.html. No other file
 * is affected.
 *
 * Pure helpers exported for unit tests (DOM-free):
 *   - `sunDirectionFromSpherical(azimuth, elevation)` — unit vector
 *   - `clampNum(value, min, max)`
 *   - `toHex(color)` — 0xrrggbb → '#rrggbb'
 */

import * as THREE from 'three';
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
} from '../scene/lighting-constants.js';

// ===========================================================================
// Pure helpers
// ===========================================================================

/**
 * Unit direction vector from spherical sun angles. Convention matches
 * the showcase orbit camera: azimuth sweeps around +Y, elevation is
 * the angle above the XZ plane. `azimuth = atan2(x, z)` of the target
 * direction, so azimuth 0 → +Z, π/2 → +X.
 *
 * @param {number} azimuth   radians around +Y
 * @param {number} elevation radians above the XZ plane
 * @returns {{x:number, y:number, z:number}} unit vector
 */
export function sunDirectionFromSpherical(azimuth, elevation) {
  const ce = Math.cos(elevation);
  return {
    x: ce * Math.sin(azimuth),
    y: Math.sin(elevation),
    z: ce * Math.cos(azimuth),
  };
}

export function clampNum(value, min, max) {
  if (typeof value !== 'number' || Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** 0xrrggbb → '#rrggbb' (lowercase, 6 digits). */
export function toHex(color) {
  if (typeof color !== 'number' || !Number.isFinite(color)) return '#ffffff';
  const clamped = clampNum(color, 0, 0xffffff) | 0;
  return `#${clamped.toString(16).padStart(6, '0')}`;
}

const formatDegrees = (v) => `${Math.round((v * 180) / Math.PI)}°`;
const formatUnits = (v) => `${Math.round(v)}u`;
const format1 = (v) => v.toFixed(1);
const format2 = (v) => v.toFixed(2);

// ===========================================================================
// Specs — slider ranges + value formatters per key
// ===========================================================================

export const SHADING_SPECS = {
  // Sun ------------------------------------------------------------------
  azimuth: { label: 'SUN AZIMUTH', min: 0, max: Math.PI * 2, step: 0.01, format: formatDegrees },
  elevation: { label: 'SUN ELEVATION', min: -1.4, max: 1.4, step: 0.01, format: formatDegrees },
  distance: { label: 'SUN DISTANCE', min: 50, max: 3000, step: 10, format: formatUnits },
  directionalIntensity: { label: 'DIR INTENSITY', min: 0, max: 20, step: 0.1, format: format1 },
  pointIntensity: { label: 'POINT INTENSITY', min: 0, max: 10, step: 0.05, format: format2 },
  sunColor: { label: 'SUN COLOR', color: true },
  // Fill / ambient --------------------------------------------------------
  hemisphereIntensity: { label: 'HEMI INTENSITY', min: 0, max: 2, step: 0.01, format: format2 },
  hemisphereSky: { label: 'HEMI SKY', color: true },
  hemisphereGround: { label: 'HEMI GROUND', color: true },
  ambientIntensity: { label: 'AMBIENT INTENSITY', min: 0, max: 2, step: 0.01, format: format2 },
  ambientColor: { label: 'AMBIENT COLOR', color: true },
  // Material (current object) ---------------------------------------------
  tint: { label: 'ALBEDO TINT', color: true },
  roughness: { label: 'ROUGHNESS', min: 0, max: 1, step: 0.01, format: format2 },
  metalness: { label: 'METALNESS', min: 0, max: 1, step: 0.01, format: format2 },
  normalIntensity: { label: 'NORMAL INTENSITY', min: 0, max: 3, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
  emissiveIntensity: { label: 'EMISSIVE INTENSITY', min: 0, max: 4, step: 0.05, format: format2 },
};

export const SHADING_GROUPS = [
  { name: 'Sun', keys: ['azimuth', 'elevation', 'distance', 'directionalIntensity', 'pointIntensity', 'sunColor'] },
  { name: 'Fill / Ambient', keys: ['hemisphereIntensity', 'hemisphereSky', 'hemisphereGround', 'ambientIntensity', 'ambientColor'] },
  { name: 'Material (current object)', keys: ['tint', 'roughness', 'metalness', 'normalIntensity', 'emissiveIntensity'] },
];

// Flat key → export section mapping (for EXTRACT JSON).
const SECTION_MAP = {
  azimuth: 'sun', elevation: 'sun', distance: 'sun',
  directionalIntensity: 'sun', pointIntensity: 'sun', sunColor: 'sun',
  hemisphereIntensity: 'fill', hemisphereSky: 'fill', hemisphereGround: 'fill',
  ambientIntensity: 'fill', ambientColor: 'fill',
  tint: 'material', roughness: 'material', metalness: 'material',
  normalIntensity: 'material', emissiveIntensity: 'material',
};

/**
 * Canonical defaults — mirrors src/scene/lighting-constants.js so the
 * panel starts at the game's exact lighting (identity overrides).
 * Sun angles are derived from SUN_DIRECTION's spherical coordinates;
 * material values are identity (no visual change at default).
 */
export const SHADING_DEFAULTS = Object.freeze({
  azimuth: Math.atan2(SUN_DIRECTION.x, SUN_DIRECTION.z),
  elevation: Math.asin(
    SUN_DIRECTION.y / Math.hypot(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z),
  ),
  distance: SUN_DISTANCE,
  directionalIntensity: DIRECTIONAL_INTENSITY,
  pointIntensity: POINT_INTENSITY,
  sunColor: toHex(SUN_COLOR),
  hemisphereIntensity: HEMISPHERE_INTENSITY,
  hemisphereSky: toHex(HEMISPHERE_SKY_COLOR),
  hemisphereGround: toHex(HEMISPHERE_GROUND_COLOR),
  ambientIntensity: AMBIENT_INTENSITY,
  ambientColor: toHex(AMBIENT_COLOR),
  tint: '#ffffff',
  roughness: 1,
  metalness: 0,
  normalIntensity: 1,
  emissiveIntensity: 0,
});

// ===========================================================================
// Factory
// ===========================================================================

/**
 * Build the Shading Tuner Panel. Exposes
 * { mount, dispose, applyFrame, resetAll, getSnapshot, exportSnapshot,
 *   setValue }.
 *
 * @param {{
 *   lighting?: object,   // createSpaceLighting() handle (sunGroup,
 *                        // directionalLight, pointLight, hemisphereLight,
 *                        // ambientLight, sunMesh)
 *   getMaterials?: () => import('three').Material[],   // current object's unique materials
 *   getObjectInfo?: () => { index?: number, label?: string|null },
 *   getCameraReset?: () => boolean,     // camera reset-on-switch (showcase owns persistence)
 *   setCameraReset?: (v: boolean) => void,
 * }} deps
 */
export function createShadingPanel(deps = {}) {
  const {
    lighting = null,
    getMaterials = () => [],
    getObjectInfo = () => ({ label: null }),
    getCameraReset = () => false,
    setCameraReset = () => {},
  } = deps;

  let rootEl = null;
  let els = null; // { sliders, values, colors, checkbox, actions, info, extract, extractText }
  let values = { ...SHADING_DEFAULTS };
  // Keys the user has actually changed. Material overrides are applied
  // ONLY for dirty keys — the identity defaults (tint #ffffff, roughness
  // 1, metalness 0, normal ×1, emissive 0) must never clobber a
  // material's own values (e.g. the ship's engine glow would die if
  // emissiveIntensity 0 were applied unconditionally). resetAll()
  // clears the set after restoring originals.
  const dirtyKeys = new Set();

  // Scratch colors (avoid per-frame allocations).
  const _sunColor = new THREE.Color();
  const _tintColor = new THREE.Color();

  // Material originals — WeakMap (per-material snapshot) + Set (every
  // material we ever touched, so RESET can restore cached GLB materials
  // that are no longer attached to the current object).
  const materialOriginals = new WeakMap();
  const touchedMaterials = new Set();

  // ---- DOM --------------------------------------------------------------
  function buildRow(key) {
    const spec = SHADING_SPECS[key];
    const label = spec.label || key;
    if (spec.color) {
      return `
        <div class="shading-panel__color-row" data-shading-row="${key}">
          <label class="ai-tuner__label" for="shading-${key}">${label}</label>
          <input type="color" class="shading-panel__color" id="shading-${key}"
                 data-shading-color="${key}" value="${values[key]}"
                 aria-label="${label}">
          <span class="ai-tuner__value" data-shading-value="${key}">${values[key]}</span>
        </div>
      `;
    }
    const min = spec.min;
    const max = spec.max;
    const step = spec.step;
    return `
      <div class="ai-tuner__row" data-shading-row="${key}">
        <label class="ai-tuner__label" for="shading-${key}">${label}</label>
        <input class="ai-tuner__slider" type="range" id="shading-${key}"
               data-shading-slider="${key}" min="${min}" max="${max}" step="${step}"
               value="${values[key]}" aria-label="${label}">
        <span class="ai-tuner__value" data-shading-value="${key}">${formatValue(key, values[key])}</span>
        <span class="shading-panel__spacer"></span>
      </div>
    `;
  }

  function formatValue(key, v) {
    const spec = SHADING_SPECS[key];
    if (spec && spec.color) return v;
    if (spec && typeof spec.format === 'function') return spec.format(v);
    return String(v);
  }

  function buildDom(rootElArg) {
    const sections = SHADING_GROUPS.map((group) => {
      const rows = group.keys.map(buildRow).join('');
      return `
        <fieldset class="ai-tuner__group" data-shading-group="${group.name}">
          <legend class="ai-tuner__group-legend">${group.name}</legend>
          ${rows}
        </fieldset>
      `;
    }).join('');

    rootElArg.innerHTML = `
      <div class="ai-tuner__title">OBJECT VIEW SHADING</div>
      <div class="shading-panel__info" data-shading-info></div>
      <div class="ai-tuner__actions">
        <button type="button" class="ai-tuner__btn" data-shading-action="reset">RESET</button>
        <button type="button" class="ai-tuner__btn" data-shading-action="extract">EXTRACT JSON</button>
      </div>
      <div class="ai-tuner__groups">${sections}</div>
      <fieldset class="ai-tuner__group" data-shading-group="Camera">
        <legend class="ai-tuner__group-legend">Camera</legend>
        <div class="shading-panel__check-row">
          <label class="ai-tuner__label" for="shading-camera-reset">RESET ON SWITCH</label>
          <input type="checkbox" class="shading-panel__check" id="shading-camera-reset"
                 data-shading-camera-reset aria-label="Reset camera on object switch">
          <span class="ai-tuner__value" data-shading-value="cameraReset">OFF</span>
        </div>
      </fieldset>
      <details class="shading-panel__extract" data-shading-extract>
        <summary class="shading-panel__extract-summary">EXTRACTED SETTINGS</summary>
        <textarea class="shading-panel__extract-text" readonly spellcheck="false"
                  data-shading-extract-text></textarea>
      </details>
      <div class="ai-tuner__status" data-shading-status></div>
    `;
    rootElArg.classList.add('shading-panel--mounted');
  }

  function readElements() {
    if (!rootEl || typeof rootEl.querySelector !== 'function') return null;
    const sliders = {};
    const valuesEls = {};
    const colors = {};
    rootEl.querySelectorAll('[data-shading-slider]').forEach((el) => {
      sliders[el.dataset.shadingSlider] = el;
    });
    rootEl.querySelectorAll('[data-shading-color]').forEach((el) => {
      colors[el.dataset.shadingColor] = el;
    });
    rootEl.querySelectorAll('[data-shading-value]').forEach((el) => {
      valuesEls[el.dataset.shadingValue] = el;
    });
    const actions = {};
    rootEl.querySelectorAll('[data-shading-action]').forEach((el) => {
      actions[el.dataset.shadingAction] = el;
    });
    return {
      sliders,
      colors,
      values: valuesEls,
      actions,
      checkbox: rootEl.querySelector('[data-shading-camera-reset]'),
      info: rootEl.querySelector('[data-shading-info]'),
      extract: rootEl.querySelector('[data-shading-extract]'),
      extractText: rootEl.querySelector('[data-shading-extract-text]'),
      status: rootEl.querySelector('[data-shading-status]'),
    };
  }

  function refreshValueCell(key) {
    if (!els || !els.values[key]) return;
    els.values[key].textContent = formatValue(key, values[key]);
  }

  function refreshAllRows() {
    if (!els) return;
    for (const key of Object.keys(SHADING_SPECS)) {
      if (els.sliders[key]) els.sliders[key].value = String(values[key]);
      if (els.colors[key]) els.colors[key].value = values[key];
      refreshValueCell(key);
    }
    if (els.checkbox) {
      const on = !!getCameraReset();
      els.checkbox.checked = on;
      if (els.values.cameraReset) els.values.cameraReset.textContent = on ? 'ON' : 'OFF';
    }
  }

  function bindEvents() {
    if (!els) return;
    for (const key of Object.keys(els.sliders)) {
      els.sliders[key].addEventListener('input', (ev) => {
        setValue(key, parseFloat(ev.target && ev.target.value));
      });
    }
    for (const key of Object.keys(els.colors)) {
      els.colors[key].addEventListener('input', (ev) => {
        setValue(key, ev.target && ev.target.value);
      });
    }
    if (els.checkbox) {
      els.checkbox.addEventListener('change', () => {
        setCameraReset(els.checkbox.checked);
        refreshAllRows();
      });
    }
    if (els.actions.reset) {
      els.actions.reset.addEventListener('click', () => {
        resetAll();
        setStatus('Shading reset to defaults', false);
      });
    }
    if (els.actions.extract) {
      els.actions.extract.addEventListener('click', () => {
        const snapshot = exportSnapshot();
        const json = JSON.stringify(snapshot, null, 2);
        if (typeof console !== 'undefined') {
          // eslint-disable-next-line no-console
          console.log(`[shading-panel] current settings snapshot:\n${json}`);
        }
        if (els.extractText) els.extractText.value = json;
        if (els.extract) els.extract.open = true;
        if (
          typeof navigator !== 'undefined' &&
          navigator.clipboard &&
          typeof navigator.clipboard.writeText === 'function'
        ) {
          navigator.clipboard.writeText(json).then(
            () => setStatus('JSON copied to clipboard (and console)', false),
            (err) => setStatus(`Clipboard denied — JSON in panel + console. (${err && err.message ? err.message : 'error'})`, true),
          );
        } else {
          setStatus('Clipboard unavailable — JSON in panel + console.', true);
        }
      });
    }
  }

  let statusTimer = null;
  function setStatus(msg, isError) {
    if (!els || !els.status) return;
    if (statusTimer != null) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
    els.status.textContent = msg;
    els.status.classList.toggle('ai-tuner__status--error', !!isError);
    statusTimer = setTimeout(() => {
      if (!els || !els.status) return;
      els.status.textContent = '';
      els.status.classList.remove('ai-tuner__status--error');
      statusTimer = null;
    }, 3500);
  }

  // ---- Value API ----------------------------------------------------------
  function setValue(key, value) {
    const spec = SHADING_SPECS[key];
    if (!spec) return;
    if (spec.color) {
      if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) return;
      values[key] = value.toLowerCase();
    } else {
      const safe = clampNum(value, spec.min, spec.max);
      values[key] = safe;
    }
    dirtyKeys.add(key);
    refreshValueCell(key);
  }

  // ---- Apply (per-frame) ---------------------------------------------------
  function applySun() {
    if (!lighting) return;
    const d = sunDirectionFromSpherical(values.azimuth, values.elevation);
    _sunColor.set(values.sunColor);
    const px = d.x * values.distance;
    const py = d.y * values.distance;
    const pz = d.z * values.distance;
    lighting.sunGroup.position.set(px, py, pz);
    lighting.directionalLight.position.set(px, py, pz);
    if (lighting.directionalLight.target) {
      lighting.directionalLight.target.position.set(0, 0, 0);
    }
    lighting.directionalLight.intensity = values.directionalIntensity;
    lighting.directionalLight.color.copy(_sunColor);
    lighting.pointLight.intensity = values.pointIntensity;
    lighting.pointLight.color.copy(_sunColor);
    if (lighting.sunMesh && lighting.sunMesh.material) {
      lighting.sunMesh.material.color.copy(_sunColor);
    }
  }

  function applyFill() {
    if (!lighting) return;
    lighting.hemisphereLight.intensity = values.hemisphereIntensity;
    lighting.hemisphereLight.color.set(values.hemisphereSky);
    lighting.hemisphereLight.groundColor.set(values.hemisphereGround);
    lighting.ambientLight.intensity = values.ambientIntensity;
    lighting.ambientLight.color.set(values.ambientColor);
  }

  function applyMaterials() {
    const mats = getMaterials();
    if (!mats || mats.length === 0) return;
    _tintColor.set(values.tint);
    for (const mat of mats) {
      if (!mat) continue;
      if (!materialOriginals.has(mat)) {
        materialOriginals.set(mat, {
          color: mat.color ? mat.color.clone() : null,
          roughness: mat.roughness,
          metalness: mat.metalness,
          normalScale: mat.normalScale ? mat.normalScale.clone() : null,
          emissiveIntensity: mat.emissiveIntensity,
        });
        touchedMaterials.add(mat);
      }
      const orig = materialOriginals.get(mat);
      // Only dirty keys are applied — identity values must not clobber
      // the material's own properties (see dirtyKeys).
      if (dirtyKeys.has('tint') && orig.color) {
        mat.color.copy(orig.color).multiply(_tintColor);
      }
      if (dirtyKeys.has('roughness') && typeof mat.roughness === 'number') {
        mat.roughness = clampNum(values.roughness, 0, 1);
      }
      if (dirtyKeys.has('metalness') && typeof mat.metalness === 'number') {
        mat.metalness = clampNum(values.metalness, 0, 1);
      }
      if (dirtyKeys.has('normalIntensity') && mat.normalScale && orig.normalScale) {
        const signY = orig.normalScale.y < 0 ? -1 : 1;
        const mag = clampNum(values.normalIntensity, 0, 3);
        mat.normalScale.set(mag, mag * signY);
      }
      if (dirtyKeys.has('emissiveIntensity') && typeof mat.emissiveIntensity === 'number') {
        mat.emissiveIntensity = clampNum(values.emissiveIntensity, 0, 4);
      }
    }
  }

  let lastInfo = '';
  function updateInfo() {
    if (!els || !els.info) return;
    const info = getObjectInfo ? getObjectInfo() : null;
    const label = (info && info.label) || '—';
    const count = getMaterials().length;
    const text = `${label} · ${count} material${count === 1 ? '' : 's'}`;
    if (text !== lastInfo) {
      lastInfo = text;
      els.info.textContent = text;
    }
  }

  /** Per-frame apply — wired via showcase.setFrameHook(). Works
   *  without a mounted DOM (Node/test environments): the sun/fill/
   *  material overrides are pure light/material mutations; only the
   *  info line needs DOM. */
  function applyFrame() {
    applySun();
    applyFill();
    applyMaterials();
    updateInfo();
  }

  // ---- Reset ---------------------------------------------------------------
  function restoreMaterials() {
    for (const mat of touchedMaterials) {
      const orig = materialOriginals.get(mat);
      if (!orig) continue;
      if (orig.color) mat.color.copy(orig.color);
      if (typeof mat.roughness === 'number' && orig.roughness != null) {
        mat.roughness = orig.roughness;
      }
      if (typeof mat.metalness === 'number' && orig.metalness != null) {
        mat.metalness = orig.metalness;
      }
      if (mat.normalScale && orig.normalScale) mat.normalScale.copy(orig.normalScale);
      if (typeof mat.emissiveIntensity === 'number' && orig.emissiveIntensity != null) {
        mat.emissiveIntensity = orig.emissiveIntensity;
      }
    }
    touchedMaterials.clear();
    // Note: the WeakMap is intentionally NOT cleared here — re-snapshotting
    // after a restore would capture the (still-tinted) colors as "original".
    // Keeping the stale originals is harmless: next applyFrame() sees the
    // map populated and re-applies the identity values (a no-op).
  }

  function resetAll() {
    restoreMaterials();
    values = { ...SHADING_DEFAULTS };
    dirtyKeys.clear();
    refreshAllRows();
    applyFrame();
  }

  // ---- Export ---------------------------------------------------------------
  function exportSnapshot() {
    const sections = { sun: {}, fill: {}, material: {} };
    for (const [key, section] of Object.entries(SECTION_MAP)) {
      sections[section][key] = values[key];
    }
    return {
      source: 'shading-panel',
      note: 'Paste this JSON into the agent to hardcode these settings.',
      object: getObjectInfo ? getObjectInfo() : null,
      sun: sections.sun,
      fill: sections.fill,
      material: sections.material,
      camera: { resetOrbitOnSwitch: !!getCameraReset() },
    };
  }

  function getSnapshot() {
    return { ...values };
  }

  // ---- Lifecycle -------------------------------------------------------------
  function mount(rootElArg) {
    if (!rootElArg) throw new Error('createShadingPanel.mount: rootEl is required');
    rootEl = rootElArg;
    buildDom(rootElArg);
    els = readElements();
    bindEvents();
    refreshAllRows();
    updateInfo();
    applyFrame();
  }

  function dispose() {
    if (statusTimer != null) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
    rootEl = null;
    els = null;
  }

  return {
    mount,
    dispose,
    applyFrame,
    resetAll,
    getSnapshot,
    exportSnapshot,
    setValue,
  };
}
