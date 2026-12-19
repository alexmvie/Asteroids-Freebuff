/**
 * Tests for src/ui/menu-bar.js (v0.90.0).
 *
 * Covers the two menu entries:
 *   - debug overlay toggle: default OFF, button click flips state + body class
 *   - asset viewer switch: click calls onAssetToggle, label follows the
 *     showcase active state.
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMenuBar } from '../src/ui/menu-bar.js';

function makeClassList() {
  const set = new Set();
  return {
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    contains: (c) => set.has(c),
    toggle: (c, on) => {
      if (on === undefined) {
        if (set.has(c)) { set.delete(c); return false; }
        set.add(c); return true;
      }
      if (on) set.add(c); else set.delete(c);
      return !!on;
    },
  };
}

function makeEl() {
  const listeners = new Map();
  const attrs = new Map();
  return {
    textContent: '',
    classList: makeClassList(),
    attrs,
    listeners,
    setAttribute: (k, v) => attrs.set(k, v),
    getAttribute: (k) => attrs.get(k),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      for (const fn of listeners.get('click') || []) fn({ type: 'click' });
    },
  };
}

const realDocument = globalThis.document;
afterEach(() => {
  if (realDocument === undefined) delete globalThis.document;
  else globalThis.document = realDocument;
});

function installBody() {
  const body = { classList: makeClassList() };
  globalThis.document = { body };
  return body;
}

test('MenuBar: debug overlay defaults OFF, labels + aria reflect state', () => {
  const body = installBody();
  const debugToggle = makeEl();
  const assetToggle = makeEl();
  createMenuBar({ debugToggle, assetToggle });
  assert.equal(debugToggle.textContent, 'DEBUG OVERLAY: OFF');
  assert.equal(debugToggle.getAttribute('aria-pressed'), 'false');
  assert.equal(body.classList.contains('debug-overlay-on'), false, 'body class absent by default');
  assert.equal(assetToggle.textContent, 'ASSET VIEWER');
  assert.equal(assetToggle.getAttribute('aria-pressed'), 'false');
});

test('MenuBar: clicking DEBUG OVERLAY toggles ON/OFF + body class + callback', () => {
  const body = installBody();
  const debugToggle = makeEl();
  const seen = [];
  const bar = createMenuBar({ debugToggle, onDebugChange: (on) => seen.push(on) });
  debugToggle.click();
  assert.equal(bar.getDebugOverlay(), true);
  assert.equal(debugToggle.textContent, 'DEBUG OVERLAY: ON');
  assert.equal(debugToggle.getAttribute('aria-pressed'), 'true');
  assert.equal(debugToggle.classList.contains('menu-bar__button--active'), true);
  assert.equal(body.classList.contains('debug-overlay-on'), true);
  debugToggle.click();
  assert.equal(bar.getDebugOverlay(), false);
  assert.equal(debugToggle.textContent, 'DEBUG OVERLAY: OFF');
  assert.equal(body.classList.contains('debug-overlay-on'), false);
  assert.deepEqual(seen, [true, false]);
});

test('MenuBar: ASSET VIEWER click toggles the viewer; state label follows events', () => {
  const body = installBody();
  const assetToggle = makeEl();
  let toggles = 0;
  const bar = createMenuBar({ debugToggle: makeEl(), assetToggle, onAssetToggle: () => { toggles += 1; } });
  assetToggle.click();
  assert.equal(toggles, 1, 'click calls the viewer toggle callback');
  bar.setAssetViewerActive(true);
  assert.equal(assetToggle.textContent, 'EXIT ASSET VIEWER');
  assert.equal(assetToggle.getAttribute('aria-pressed'), 'true');
  assert.equal(assetToggle.classList.contains('menu-bar__button--active'), true);
  bar.setAssetViewerActive(false);
  assert.equal(assetToggle.textContent, 'ASSET VIEWER');
  assert.equal(assetToggle.getAttribute('aria-pressed'), 'false');
  assert.equal(body.classList.contains('debug-overlay-on'), false);
});

test('MenuBar: works without DOM (Node-safe) and without elements', () => {
  delete globalThis.document;
  let bar;
  assert.doesNotThrow(() => { bar = createMenuBar({ initialDebug: false, initialAssetActive: false }); });
  assert.equal(bar.getDebugOverlay(), false);
  assert.doesNotThrow(() => bar.setDebugOverlay(true));
  assert.equal(bar.getDebugOverlay(), true);
  assert.doesNotThrow(() => bar.setAssetViewerActive(true));
  assert.equal(bar.isAssetViewerActive(), true);
});
