/**
 * Celestial bodies (v0.96.0) — renders the current star system's far
 * landmarks: planets (with optional rings), a black hole with an
 * accretion disc, or a magnetar with pulsing beams.
 *
 * Data comes from `src/world/galaxy.js` (`system.bodies`). The star itself
 * is NOT a mesh here: the existing lighting rig's sun mesh follows the
 * ship and is recoloured per system via `lighting.setStarVisual()`
 * (hidden for black-hole systems, where the black-hole mesh is the
 * visible centre).
 *
 * All meshes are `fog: false` (they sit 18 000 .. 90 000u out, far past
 * the field fog) and untagged for the asset viewer (the showcase hides
 * every untagged mesh).
 *
 * API:
 *   - setSystem(system, lighting)  — rebuild meshes for a system
 *   - update(dt)                   — planet spin + pulses
 *   - getBodies()                  — current body descriptors
 *   - getGroup()                   — the THREE.Group
 *   - dispose()                    — remove + free GPU resources
 */
import * as THREE from 'three';
import { mulberry32 } from '../world/rng.js';

const TAU = Math.PI * 2;

function hexToRgb(hex) {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return { r, g, b };
}

function clamp255(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

// ---------------------------------------------------------------------------
// v0.97.0 — Procedural planet textures (equirect 1024x512).
//
// The old generator painted blocky 32px fillRect bands and a few low-alpha
// ellipses onto a 512x256 canvas: mean contrast under 15 %, which the scene
// lighting then blew out so every planet read as a flat grey / black disc.
// Now each body is shaded per pixel from seamless 3D value noise sampled on
// the sphere direction (gas giants: warped latitudinal bands + storms; rocky
// bodies: continents + craters + polar caps), with strong tonal separation.
// The material's base colour scales the texture into the scene's light range
// so the detail survives ACES tone mapping.
// ---------------------------------------------------------------------------

/** Small deterministic value-noise table (permutation + 256 random values). */
function makeNoise3(seed) {
  const rng = mulberry32((seed >>> 0) || 1);
  const perm = new Uint8Array(512);
  const vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    vals[i] = rng();
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = perm[i]; perm[i] = perm[j]; perm[j] = t;
  }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  return { perm, vals };
}

/** Trilinear smoothstep value noise in [0, 1]. */
function vnoise3(n, x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const p = n.perm, v = n.vals;
  const X0 = ix & 255, X1 = (ix + 1) & 255;
  const Y0 = iy & 255, Y1 = (iy + 1) & 255;
  const Z0 = iz & 255, Z1 = (iz + 1) & 255;
  const h = (xx, yy, zz) => v[p[p[p[xx] + yy] + zz]];
  const x00 = h(X0, Y0, Z0) + (h(X1, Y0, Z0) - h(X0, Y0, Z0)) * ux;
  const x10 = h(X0, Y1, Z0) + (h(X1, Y1, Z0) - h(X0, Y1, Z0)) * ux;
  const x01 = h(X0, Y0, Z1) + (h(X1, Y0, Z1) - h(X0, Y0, Z1)) * ux;
  const x11 = h(X0, Y1, Z1) + (h(X1, Y1, Z1) - h(X0, Y1, Z1)) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

function fbm3(n, x, y, z, octaves) {
  let val = 0, amp = 1, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += amp * vnoise3(n, x * freq, y * freq, z * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return val / norm;
}

const smooth = (a, b, t) => {
  const x = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
const mix = (a, b, t) => a + (b - a) * t;

/**
 * Procedural equirect planet texture (1024x512). Gas giants (radius >= 3000)
 * get turbulent latitude bands + storms; smaller bodies get rocky
 * continents, fine crater mottling and polar caps.
 * Returns null outside the browser (Node tests) so materials fall back to
 * a flat colour.
 */
function makePlanetTexture(body) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  let canvas;
  try {
    canvas = document.createElement('canvas');
  } catch {
    return null;
  }
  const W = 1024, H = 512;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData ? ctx.createImageData(W, H) : null;
  if (!img) return null;

  const seed = body.seed >>> 0;
  const noise = makeNoise3(seed);
  const rng = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const { r, g, b } = hexToRgb(body.color);
  const col = [r / 255, g / 255, b / 255];
  // Light / dark / accent palettes derived from the body colour.
  const light = [
    col[0] + (1 - col[0]) * 0.42,
    col[1] + (1 - col[1]) * 0.42,
    col[2] + (1 - col[2]) * 0.42,
  ];
  const dark = [col[0] * 0.42, col[1] * 0.42, col[2] * 0.42];
  const deep = [col[0] * 0.22, col[1] * 0.25, col[2] * 0.34];
  const accent = [
    Math.min(1, col[0] * 0.7 + 0.25 + rng() * 0.2),
    Math.min(1, col[1] * 0.6 + 0.18 + rng() * 0.15),
    Math.min(1, col[2] * 0.5 + 0.12 + rng() * 0.1),
  ];
  const gasGiant = body.radius >= 3000;
  const ox = rng() * 50, oy = rng() * 50, oz = rng() * 50;
  const bandCount = 5 + Math.floor(rng() * 5);
  const bandPhase = rng() * TAU;
  const data = img.data;

  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    const lat = (v - 0.5) * Math.PI;
    const cl = Math.cos(lat), sl = Math.sin(lat);
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const lon = u * TAU;
      const dx = cl * Math.cos(lon), dy = sl, dz = cl * Math.sin(lon);
      let cr, cg, cb;
      if (gasGiant) {
        // Turbulent latitude bands: stretch the noise along longitude.
        const turb = fbm3(noise, dx * 1.6 + ox, dy * 2.2 + oy, dz * 1.6 + oz, 3) - 0.5;
        const yw = dy + turb * 0.30;
        const band = 0.5 + 0.5 * Math.sin(yw * Math.PI * bandCount + bandPhase);
        const fine = fbm3(noise, dx * 5.0 + oz, dy * 14.0 + ox, dz * 5.0 + oy, 4);
        let t = Math.max(0, Math.min(1, band * 0.55 + fine * 0.55 - 0.05));
        t = smooth(0.08, 0.92, t);
        cr = mix(dark[0], light[0], t);
        cg = mix(dark[1], light[1], t);
        cb = mix(dark[2], light[2], t);
        // Bright storm ovals + darker belts.
        const storm = fbm3(noise, dx * 3.1 + 11, dy * 5.2 + 3, dz * 3.1 + 7, 3);
        const sMask = smooth(0.60, 0.78, storm);
        cr = mix(cr, accent[0], sMask * 0.75);
        cg = mix(cg, accent[1], sMask * 0.75);
        cb = mix(cb, accent[2], sMask * 0.75);
        const belt = smooth(0.30, 0.12, storm);
        cr = mix(cr, deep[0], belt * 0.55);
        cg = mix(cg, deep[1], belt * 0.55);
        cb = mix(cb, deep[2], belt * 0.55);
      } else {
        // Rocky body: continents / basin noise + fine crater mottling.
        const land = fbm3(noise, dx * 2.4 + ox, dy * 2.4 + oy, dz * 2.4 + oz, 4);
        const mask = smooth(0.42, 0.62, land);
        cr = mix(deep[0], col[0], mask);
        cg = mix(deep[1], col[1], mask);
        cb = mix(deep[2], col[2], mask);
        const hi = smooth(0.60, 0.86, fbm3(noise, dx * 6.5 + oz, dy * 6.5 + ox, dz * 6.5 + oy, 3));
        cr = mix(cr, light[0], hi * 0.75);
        cg = mix(cg, light[1], hi * 0.75);
        cb = mix(cb, light[2], hi * 0.75);
        const crat = fbm3(noise, dx * 13.0 + oy, dy * 13.0 + oz, dz * 13.0 + ox, 3);
        const pit = smooth(0.34, 0.20, crat);
        const rim = smooth(0.66, 0.80, crat);
        cr = mix(cr, dark[0], pit * 0.65);
        cg = mix(cg, dark[1], pit * 0.65);
        cb = mix(cb, dark[2], pit * 0.65);
        cr = mix(cr, light[0], rim * 0.45);
        cg = mix(cg, light[1], rim * 0.45);
        cb = mix(cb, light[2], rim * 0.45);
        // Polar caps (noisy edge).
        const cap = smooth(0.74, 0.93, Math.abs(dy) + (land - 0.5) * 0.18);
        cr = mix(cr, 0.86, cap * 0.7);
        cg = mix(cg, 0.90, cap * 0.7);
        cb = mix(cb, 0.95, cap * 0.7);
      }
      const o = (y * W + x) * 4;
      data[o] = clamp255(cr * 255);
      data[o + 1] = clamp255(cg * 255);
      data[o + 2] = clamp255(cb * 255);
      data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/**
 * @param {{ scene: import('three').Scene }} opts
 */
export function createCelestialBodies({ scene } = {}) {
  if (!scene) throw new Error('createCelestialBodies: `scene` is required');

  const group = new THREE.Group();
  group.name = 'CelestialBodies';
  group.userData.showcaseHide = true;
  scene.add(group);

  // Shared unit geometries (scaled per body).
  const sphereGeom = new THREE.SphereGeometry(1, 48, 32);
  const ringGeom = new THREE.RingGeometry(1.38, 2.12, 96);
  const bhDiscGeom = new THREE.RingGeometry(1.26, 1.8, 96);
  const bhOuterGeom = new THREE.RingGeometry(1.86, 2.35, 96);
  const beamGeom = new THREE.CylinderGeometry(0.2, 0.025, 4.2, 16, 1, true);
  beamGeom.translate(0, 2.25, 0);

  let bodies = [];
  let animated = [];
  let elapsed = 0;

  function clear() {
    for (let i = group.children.length - 1; i >= 0; i--) {
      const child = group.children[i];
      group.remove(child);
      child.traverse((o) => {
        if (!o.isMesh || !o.material) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          if (m.map && typeof m.map.dispose === 'function') m.map.dispose();
          if (typeof m.dispose === 'function') m.dispose();
        }
      });
    }
    bodies = [];
    animated = [];
    elapsed = 0;
  }

  function addPlanet(body) {
    const pivot = new THREE.Group();
    pivot.name = body.name;
    pivot.position.set(body.position.x, 0, body.position.z);
    pivot.rotation.z = (body.seed % 1000) / 1000 * 0.5 - 0.25; // slight axial tilt

    const texture = makePlanetTexture(body);
    const material = new THREE.MeshStandardMaterial({
      // v0.97.0 — the texture is authored in full albedo range; the grey
      // base colour scales it into the (very bright: dir 5.2 + point 5 +
      // ambient 1) scene lighting so ACES keeps the surface contrast
      // instead of blowing every planet out to a flat grey disc.
      color: texture ? 0xb8b8b8 : body.color,
      map: texture,
      // A subtle self-illumination keeps the night side readable at
      // 18 000..80 000u without flattening the sun-lit side.
      emissive: texture ? 0xffffff : body.color,
      emissiveMap: texture || null,
      emissiveIntensity: texture ? 0.48 : 0,
      roughness: 0.92,
      metalness: 0,
      fog: false,
    });
    const mesh = new THREE.Mesh(sphereGeom, material);
    mesh.scale.setScalar(body.radius);
    mesh.rotation.y = (body.seed % 360) * (Math.PI / 180);
    pivot.add(mesh);

    if (body.ring) {
      const ringMat = new THREE.MeshBasicMaterial({
        color: body.color,
        transparent: true,
        opacity: 0.38,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      });
      const ring = new THREE.Mesh(ringGeom, ringMat);
      ring.scale.setScalar(body.radius * 1.15);
      ring.rotation.x = -Math.PI / 2 + 0.22;
      pivot.add(ring);
    }

    group.add(pivot);
    const spin = body.spin || 0.02;
    animated.push((dt) => { mesh.rotation.y += spin * dt; });
  }

  function addBlackHole(body) {
    const pivot = new THREE.Group();
    pivot.name = body.name;
    pivot.position.set(body.position.x, 0, body.position.z);

    const coreMat = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
    const core = new THREE.Mesh(sphereGeom, coreMat);
    core.scale.setScalar(body.radius);
    pivot.add(core);

    const discMat = new THREE.MeshBasicMaterial({
      color: 0xffa257,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const disc = new THREE.Mesh(bhDiscGeom, discMat);
    disc.scale.setScalar(body.radius);
    // Tilted accretion disc (camera looks down onto the plane).
    disc.rotation.x = -Math.PI / 2 + 0.52;
    disc.rotation.y = 0.2;
    pivot.add(disc);

    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xffd9a8,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const outer = new THREE.Mesh(bhOuterGeom, outerMat);
    outer.scale.setScalar(body.radius);
    outer.rotation.x = disc.rotation.x;
    outer.rotation.y = disc.rotation.y;
    pivot.add(outer);

    group.add(pivot);
    animated.push((dt, t) => {
      discMat.opacity = 0.46 + 0.1 * Math.sin(t * 1.1);
      outerMat.opacity = 0.1 + 0.05 * Math.sin(t * 0.7 + 1.3);
    });
  }

  function addMagnetar(body) {
    const pivot = new THREE.Group();
    pivot.name = body.name;
    pivot.position.set(body.position.x, 0, body.position.z);
    // Rotation axis tilted in the play plane so the beams read from the chase camera.
    pivot.rotation.z = 1.05;
    pivot.rotation.x = 0.35;

    const coreMat = new THREE.MeshBasicMaterial({ color: 0xe4fbff, toneMapped: false, fog: false });
    const core = new THREE.Mesh(sphereGeom, coreMat);
    core.scale.setScalar(body.radius);
    pivot.add(core);

    // Soft glow shell around the neutron star.
    const glowMat = new THREE.MeshBasicMaterial({
      color: body.accentColor || 0xbfe9ff,
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const glow = new THREE.Mesh(sphereGeom, glowMat);
    glow.scale.setScalar(body.radius * 1.45);
    pivot.add(glow);

    const beamMat = new THREE.MeshBasicMaterial({
      color: body.accentColor || 0xbfe9ff,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const beamUp = new THREE.Mesh(beamGeom, beamMat);
    beamUp.scale.setScalar(body.radius);
    const beamDown = new THREE.Mesh(beamGeom, beamMat);
    beamDown.scale.setScalar(body.radius);
    beamDown.rotation.z = Math.PI;
    pivot.add(beamUp, beamDown);

    group.add(pivot);
    animated.push((dt, t) => {
      beamMat.opacity = 0.16 + 0.16 * Math.abs(Math.sin(t * 2.4));
      glowMat.opacity = 0.14 + 0.1 * Math.abs(Math.sin(t * 2.4 + 0.6));
    });
  }

  /**
   * Rebuild all meshes for `system`. `lighting` must expose
   * `setStarVisual({ color, visible })` (the space-lighting rig).
   */
  function setSystem(system, lighting = null) {
    clear();
    if (!system) return;
    bodies = Array.isArray(system.bodies) ? system.bodies.slice() : [];

    if (lighting && typeof lighting.setStarVisual === 'function' && system.star) {
      lighting.setStarVisual({
        color: system.star.color,
        visible: system.star.visible !== false,
      });
    }

    for (const body of bodies) {
      if (body.kind === 'planet') addPlanet(body);
      else if (body.kind === 'black_hole') addBlackHole(body);
      else if (body.kind === 'magnetar') addMagnetar(body);
    }
  }

  function update(dt) {
    if (!(dt > 0)) return;
    elapsed += dt;
    for (let i = 0; i < animated.length; i++) animated[i](dt, elapsed);
  }

  function getBodies() { return bodies; }
  function getGroup() { return group; }

  function dispose() {
    clear();
    scene.remove(group);
    sphereGeom.dispose();
    ringGeom.dispose();
    bhDiscGeom.dispose();
    bhOuterGeom.dispose();
    beamGeom.dispose();
  }

  return { setSystem, update, getBodies, getGroup, dispose };
}
