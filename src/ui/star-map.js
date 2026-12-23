/**
 * Star map + system chip UI (v0.96.0).
 *
 * Two small DOM pieces that share the galaxy state:
 *   - bottom-left system chip (`#system-bar`): current system name + type
 *     and a STAR MAP button;
 *   - the star map overlay (`#star-map`): the eight hyperjump targets of
 *     the current system (name, type, distance). Clicking one calls
 *     `onJump(gx, gz)`.
 *
 * Pure DOM, no framework. `mount(rootEl)` binds to the static elements in
 * index.html. `setSystem(system)` + `setTargets(targets)` redraw.
 *
 * API:
 *   mount(rootEl)        bind elements + listeners
 *   setSystem(system)    update the chip, the map header + current name
 *   setTargets(targets)  rebuild the target buttons
 *   open() / close() / toggle() / isOpen()
 */
import { SYSTEM_TYPE_LABELS } from '../world/galaxy-constants.js';

export function createStarMap({ onJump = null, onOpenChange = null } = {}) {
  let nameEl = null;
  let typeEl = null;
  let toggleBtn = null;
  let mapEl = null;
  let currentEl = null;
  let gridEl = null;
  let closeBtn = null;
  let hintEl = null;
  let open = false;
  let current = null;
  let targets = [];

  function setClass(el, cls, on) {
    if (!el || !el.classList) return;
    if (on) el.classList.add(cls);
    else el.classList.remove(cls);
  }

  function setOpen(next) {
    open = !!next;
    setClass(mapEl, 'star-map--open', open);
    if (mapEl && typeof mapEl.setAttribute === 'function') {
      mapEl.setAttribute('aria-hidden', open ? 'false' : 'true');
    }
    if (toggleBtn && typeof toggleBtn.setAttribute === 'function') {
      toggleBtn.setAttribute('aria-pressed', open ? 'true' : 'false');
    }
    if (typeof onOpenChange === 'function') onOpenChange(open);
  }

  function openMap() { setOpen(true); }
  function closeMap() { setOpen(false); }
  function toggle() { setOpen(!open); }

  function renderBar() {
    if (nameEl) nameEl.textContent = current ? current.name.toUpperCase() : '—';
    if (typeEl) {
      typeEl.textContent = current
        ? (SYSTEM_TYPE_LABELS[current.type] || current.type).toUpperCase()
        : '';
    }
  }

  function renderMapHeader() {
    if (currentEl) {
      currentEl.textContent = current
        ? `CURRENT: ${current.name.toUpperCase()} · ${current.typeLabel || SYSTEM_TYPE_LABELS[current.type] || ''}`
        : '';
    }
  }

  function renderGrid() {
    if (!gridEl || typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    while (gridEl.firstChild) gridEl.removeChild(gridEl.firstChild);

    for (const target of targets) {
      const system = target.system;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'star-map__target';
      btn.setAttribute('data-gx', String(system.gx));
      btn.setAttribute('data-gz', String(system.gz));
      btn.setAttribute('data-system-type', system.type);

      const name = document.createElement('span');
      name.className = 'star-map__target-name';
      name.textContent = system.name.toUpperCase();

      const type = document.createElement('span');
      type.className = 'star-map__target-type';
      type.textContent = system.typeLabel || SYSTEM_TYPE_LABELS[system.type] || system.type;

      const dist = document.createElement('span');
      dist.className = 'star-map__target-dist';
      dist.textContent = `${target.distanceLy.toFixed(1)} LY`;

      const desc = document.createElement('span');
      desc.className = 'star-map__target-desc';
      desc.textContent = system.description || '';

      btn.appendChild(name);
      btn.appendChild(type);
      btn.appendChild(dist);
      btn.appendChild(desc);
      btn.addEventListener('click', () => {
        if (typeof onJump === 'function') onJump(system.gx, system.gz);
      });
      gridEl.appendChild(btn);
    }

    if (hintEl) {
      const count = targets.length;
      hintEl.textContent = count > 0
        ? `HYPERJUMP RANGE: ${count} SYSTEMS — SELECT A DESTINATION`
        : 'NO SYSTEMS IN HYPERJUMP RANGE';
    }
  }

  function setSystem(system) {
    current = system || null;
    renderBar();
    renderMapHeader();
  }

  function setTargets(list) {
    targets = Array.isArray(list) ? list.slice() : [];
    renderGrid();
  }

  function mount(rootEl) {
    const root = rootEl || (typeof document !== 'undefined' ? document : null);
    const q = (sel) => (root && typeof root.querySelector === 'function' ? root.querySelector(sel) : null);
    nameEl = q('[data-system="name"]');
    typeEl = q('[data-system="type"]');
    toggleBtn = q('[data-system="toggle"]');
    mapEl = q('[data-star-map]');
    currentEl = q('[data-star-map="current"]');
    gridEl = q('[data-star-map="grid"]');
    closeBtn = q('[data-star-map="close"]');
    hintEl = q('[data-star-map="hint"]');

    if (toggleBtn) toggleBtn.addEventListener('click', () => toggle());
    if (closeBtn) closeBtn.addEventListener('click', () => closeMap());

    renderBar();
    renderMapHeader();
    renderGrid();
    setOpen(false);
    return api;
  }

  const api = {
    mount,
    setSystem,
    setTargets,
    open: openMap,
    close: closeMap,
    toggle,
    isOpen: () => open,
  };
  return api;
}
