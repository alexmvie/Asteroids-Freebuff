/**
 * Top menu bar controller (v0.90.0).
 *
 * Two menu entries for now:
 *   - DEBUG OVERLAY: toggles all developer panels (left debug column with
 *     the AI debug overlay + diagnostic HUD, and the right AI tuners
 *     column). Default OFF: the game boots clean.
 *   - ASSET VIEWER: switches between the game and the asset viewer
 *     (same action as F1; the showcase:active/inactive events keep the
 *     label in sync).
 *
 * Pure DOM wiring, no Three.js. The visibility itself is a body class
 * (`debug-overlay-on`) so CSS owns the layout:
 *   .debug-column / .ai-tuners-column are hidden by default,
 *   body.debug-overlay-on reveals them,
 *   body.showcase-active always reveals the shading panel column.
 *
 * All DOM access is guarded so the module imports cleanly in Node tests.
 */

export function createMenuBar({
  debugToggle = null,
  assetToggle = null,
  initialDebug = false,
  initialAssetActive = false,
  onDebugChange = null,
  onAssetToggle = null,
} = {}) {
  let debugOn = !!initialDebug;
  let assetActive = !!initialAssetActive;

  function applyBodyClasses() {
    if (typeof document === 'undefined') return;
    const body = document.body;
    if (!body || !body.classList) return;
    if (debugOn) body.classList.add('debug-overlay-on');
    else body.classList.remove('debug-overlay-on');
  }

  function render() {
    if (debugToggle) {
      debugToggle.textContent = `DEBUG OVERLAY: ${debugOn ? 'ON' : 'OFF'}`;
      if (debugToggle.classList) {
        debugToggle.classList.toggle('menu-bar__button--active', debugOn);
      }
      if (typeof debugToggle.setAttribute === 'function') {
        debugToggle.setAttribute('aria-pressed', String(debugOn));
      }
    }
    if (assetToggle) {
      assetToggle.textContent = assetActive ? 'EXIT ASSET VIEWER' : 'ASSET VIEWER';
      if (assetToggle.classList) {
        assetToggle.classList.toggle('menu-bar__button--active', assetActive);
      }
      if (typeof assetToggle.setAttribute === 'function') {
        assetToggle.setAttribute('aria-pressed', String(assetActive));
      }
    }
  }

  function setDebugOverlay(v) {
    debugOn = !!v;
    applyBodyClasses();
    render();
    if (typeof onDebugChange === 'function') onDebugChange(debugOn);
    return debugOn;
  }

  function setAssetViewerActive(v) {
    assetActive = !!v;
    render();
    return assetActive;
  }

  function toggleDebugOverlay() {
    return setDebugOverlay(!debugOn);
  }

  if (debugToggle && typeof debugToggle.addEventListener === 'function') {
    debugToggle.addEventListener('click', () => toggleDebugOverlay());
  }
  if (assetToggle && typeof assetToggle.addEventListener === 'function') {
    assetToggle.addEventListener('click', () => {
      if (typeof onAssetToggle === 'function') onAssetToggle();
    });
  }

  // Default state: debug overlay OFF (class removed), asset viewer inactive.
  applyBodyClasses();
  render();

  return {
    getDebugOverlay: () => debugOn,
    setDebugOverlay,
    toggleDebugOverlay,
    isAssetViewerActive: () => assetActive,
    setAssetViewerActive,
  };
}
