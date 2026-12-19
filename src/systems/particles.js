/**
 * Particle system — layered VFX for asteroid and ship explosions.
 *
 * v0.91.0 — full VFX rework. One explosion is now six layers, timed like
 * a film practical:
 *
 *   1. **Flash**   — one white-hot additive core sprite that blows out in
 *                    0.1–0.3 s (fast expand, fast fade). Sells the hit.
 *   2. **Shockwave** — two additive rings (a fast warm ring + a slower,
 *                    cooler, wider ring). Grows fast, decelerates.
 *   3. **Fireball** — additive turbulent fire sprites (white-yellow →
 *                    orange → ember red), short lived.
 *   4. **Sparks**  — hundreds of glowing embers in ONE draw call
 *                    (THREE.Points + ShaderMaterial). Hot white-yellow
 *                    at birth, cooling to deep red; drag + flicker.
 *   5. **Smoke**   — warm-lit grey puffs that fade in fast, billow out
 *                    and cool to neutral grey over 1.5–3.8 s.
 *   6. **Debris**  — tumbling rock shards, spherical burst, no gravity
 *                    (this is open space), spin + fade out.
 *   Plus a **flash light** — one pooled PointLight that lights nearby
 *   rock and hull shapes for ~0.1 s so the blast feels like it is IN the
 *   scene instead of pasted on top.
 *
 * The old version was 8 white smoke sprites with opacity 0.09 + 40
 * debris sprites; it had no flash, no fire, no shockwave, no sparks, no
 * light, and its sprite pool was only sized on a capped `radius/1.5`
 * scale so a 300u titan exploded like a 22u rock.
 *
 * Performance: sprite layers use free-list pools (O(1) acquire, active
 * list update); the spark field is a single Points draw call with
 * typed-array attributes. `update(dt)` only touches live particles.
 *
 * The pure `explosionProfile(radius)` is exported so Node tests can pin
 * the scaling rules without a DOM/WebGL.
 *
 * @module systems/particles
 */

import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Pure profile (exported for tests)
// ---------------------------------------------------------------------------

/** Smallest body radius the profile accepts (ship hit / impact puffs). */
export const MIN_EXPLOSION_RADIUS = 1.2;
/** Biggest body radius the profile accepts (v0.90.0 titan size bands). */
export const MAX_EXPLOSION_RADIUS = 300;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Compute every tunable for one explosion from the destroyed body's
 * radius. Pure, deterministic and allocation-cheap (called once per
 * explosion).
 *
 * Scaling rules:
 *   - Time scales with `sqrt(radius / 6)` (a 6u rock is the reference):
 *     a 300u titan burns ~3–4x longer, not 50x.
 *   - Counts grow linearly with that same factor and are clamped so one
 *     titan cannot drain the whole pool.
 *   - Speeds grow linearly with radius and have hard caps so debris does
 *     not cross the streaming bubble in one frame.
 *
 * @param {number} [radius=2] destroyed body radius in world units
 */
export function explosionProfile(radius = 2) {
   const r = clamp(Number.isFinite(radius) ? radius : 2, MIN_EXPLOSION_RADIUS, MAX_EXPLOSION_RADIUS);
   const s = Math.sqrt(r / 6); // 1 at a 6u rock
   const sCap = Math.min(s, 5);
   return {
      radius: r,
      // Flash — the white-hot core
      flashLife: 0.11 + 0.035 * Math.min(s, 3),
      flashStart: r * 0.9,
      flashEnd: r * 3.2,
      // Shockwave rings
      ringLife: 0.36 + 0.09 * sCap,
      ringStart: r * 0.8,
      ringEnd: r * (5.0 + 1.2 * Math.min(s, 3)),
      // Fireball
      fireLife: 0.32 + 0.10 * Math.min(s, 3.5),
      fireCount: Math.round(clamp(3 + 1.6 * sCap, 3, 12)),
      // Sparks — one Points draw call
      sparkLife: 0.5 + 0.18 * sCap,
      sparkCount: Math.round(clamp(30 + 24 * s, 28, 240)),
      sparkSpeed: Math.min(r * 14, 1500),
      // Smoke
      smokeLife: 1.5 + 0.45 * sCap,
      smokeCount: Math.round(clamp(6 + 2.6 * s, 6, 22)),
      // Debris shards
      debrisLife: 0.7 + 0.25 * sCap,
      debrisCount: Math.round(clamp(12 + 7 * s, 10, 52)),
      debrisSpeed: Math.min(r * 9, 800),
      // PointLight flash (candela; calibrated so a nearby rock gets ~3x
      // the sun's directional light at birth)
      flashIntensity: Math.min(60 * r * r, 1_500_000),
   };
}

// ---------------------------------------------------------------------------
// Pool sizes & timing constants
// ---------------------------------------------------------------------------

/** Smoke sprite pool (~15–25 concurrent explosions). */
const SMOKE_POOL_SIZE = 200;
/** Fireball sprite pool. */
const FIRE_POOL_SIZE = 96;
/** Flash sprite pool. */
const FLASH_POOL_SIZE = 20;
/** Shockwave ring sprite pool (2 per explosion). */
const RING_POOL_SIZE = 40;
/** Debris sprite pool. */
const DEBRIS_POOL_SIZE = 420;
/** Spark point pool (single Points draw call). */
const SPARK_POOL_SIZE = 3200;

/** PointLight flash decay (1/s). exp(-11 * dt) → gone in ~0.1 s. */
const FLASH_DECAY_PER_S = 11;

// ---------------------------------------------------------------------------
// Shared noise helpers (texture generation only — no gameplay determinism
// contract here, but they are deterministic for reproducible textures)
// ---------------------------------------------------------------------------

function hash2(ix, iy) {
   let h = (ix * 374761393 + iy * 668265263) | 0;
   h = ((h ^ (h >>> 13)) * 1274126177) | 0;
   return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}

function snoise(x, y, freq) {
   const sx = x * freq;
   const sy = y * freq;
   const ix = Math.floor(sx);
   const iy = Math.floor(sy);
   const fx = sx - ix;
   const fy = sy - iy;
   const cx = 0.5 - 0.5 * Math.cos(fx * Math.PI);
   const cy = 0.5 - 0.5 * Math.cos(fy * Math.PI);
   const v00 = hash2(ix, iy);
   const v10 = hash2(ix + 1, iy);
   const v01 = hash2(ix, iy + 1);
   const v11 = hash2(ix + 1, iy + 1);
   return v00 + (v10 - v00) * cx + (v01 - v00) * cy + (v00 - v10 - v01 + v11) * cx * cy;
}

function fbm(x, y, octaves = 4, lacunarity = 2.0, gain = 0.5) {
   let val = 0;
   let amp = 1;
   let freq = 1;
   let maxVal = 0;
   for (let i = 0; i < octaves; i++) {
      val += amp * snoise(x, y, freq);
      maxVal += amp;
      amp *= gain;
      freq *= lacunarity;
   }
   return val / maxVal;
}

/** Tiny deterministic LCG so generated textures are reproducible. */
function makeRng(seed) {
   let s = seed >>> 0;
   return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 0x100000000;
   };
}

// ---------------------------------------------------------------------------
// Procedural textures (generated once at init)
// ---------------------------------------------------------------------------

/**
 * White glow disc: soft falloff + tight hot core. Tinted by the sprite
 * material colour, so one texture serves the flash and any soft glow.
 */
function makeGlowCanvas(size = 128) {
   const canvas = document.createElement('canvas');
   canvas.width = size;
   canvas.height = size;
   const ctx = canvas.getContext('2d');
   const imageData = ctx.createImageData(size, size);
   const data = imageData.data;
   const half = size / 2;
   for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
         const i = (py * size + px) * 4;
         const u = (px + 0.5 - half) / half;
         const v = (py + 0.5 - half) / half;
         const d = Math.sqrt(u * u + v * v);
         let a = 0;
         if (d < 1) {
            const fall = Math.pow(1 - d, 2.4);
            const core = Math.pow(Math.max(0, 1 - d * 2.1), 2.2) * 0.95;
            a = Math.min(1, fall * 0.75 + core);
         }
         data[i] = 255;
         data[i + 1] = 255;
         data[i + 2] = 255;
         data[i + 3] = Math.round(a * 255);
      }
   }
   ctx.putImageData(imageData, 0, 0);
   return canvas;
}

/**
 * Shockwave ring: a thin bright rim with a faint inner halo and a tiny
 * angular wobble so it does not read as a perfect vector circle.
 */
function makeRingCanvas(size = 256) {
   const canvas = document.createElement('canvas');
   canvas.width = size;
   canvas.height = size;
   const ctx = canvas.getContext('2d');
   const imageData = ctx.createImageData(size, size);
   const data = imageData.data;
   const half = size / 2;
   const r0 = 0.74;
   for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
         const i = (py * size + px) * 4;
         const u = (px + 0.5 - half) / half;
         const v = (py + 0.5 - half) / half;
         const d = Math.sqrt(u * u + v * v);
         let a = 0;
         if (d < 1) {
            const ang = Math.atan2(v, u);
            const wobble = 1 + 0.008 * Math.sin(ang * 5 + 1.3) + 0.006 * Math.sin(ang * 11);
            const dd = d / wobble;
            const main = Math.exp(-Math.pow((dd - r0) / 0.02, 2));
            const halo = Math.exp(-Math.pow((dd - r0) / 0.085, 2)) * 0.24;
            const inner = dd < r0 ? Math.exp(-Math.pow((dd - r0) / 0.24, 2)) * 0.07 : 0;
            const edge = clamp((1 - d) / 0.05, 0, 1);
            a = clamp((main * 0.85 + halo + inner) * edge, 0, 1);
         }
         data[i] = 255;
         data[i + 1] = 255;
         data[i + 2] = 255;
         data[i + 3] = Math.round(a * 255);
      }
   }
   ctx.putImageData(imageData, 0, 0);
   return canvas;
}

/**
 * Fireball: domain-warped fbm with a radial mask so the sprite has a
 * bright body, turbulent edges and dark holes. White RGB — the material
 * colour carries the white→orange→red temperature curve.
 */
function makeFireCanvas(size = 128) {
   const canvas = document.createElement('canvas');
   canvas.width = size;
   canvas.height = size;
   const ctx = canvas.getContext('2d');
   const imageData = ctx.createImageData(size, size);
   const data = imageData.data;
   const half = size / 2;
   for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
         const i = (py * size + px) * 4;
         const u = (px + 0.5 - half) / half;
         const v = (py + 0.5 - half) / half;
         const dist = Math.sqrt(u * u + v * v);
         let a = 0;
         if (dist < 1) {
            const wx = fbm(u * 1.7 + 4.2, v * 1.7 + 1.9, 3) - 0.5;
            const wy = fbm(u * 1.7 + 8.6, v * 1.7 + 5.4, 3) - 0.5;
            const n = fbm(u * 2.4 + wx * 1.2 + 2.7, v * 2.4 + wy * 1.2 + 6.1, 4);
            const radial = Math.pow(Math.max(0, 1 - dist), 0.55);
            const shape = clamp((n * 0.95 + 0.28) * radial, 0, 1);
            const edge = Math.max(0, 1 - Math.pow(dist, 8));
            a = clamp(Math.pow(shape, 1.15) * edge, 0, 1);
         }
         data[i] = 255;
         data[i + 1] = 255;
         data[i + 2] = 255;
         data[i + 3] = Math.round(a * 255);
      }
   }
   ctx.putImageData(imageData, 0, 0);
   return canvas;
}

/**
 * Wispy smoke texture with DOMAIN-WARPED fbm noise (non-circular,
 * organic tendrils). White RGB — the sprite material colour tints it
 * warm at birth and grey as it cools.
 */
function makeSmokeCanvas(size = 128) {
   const canvas = document.createElement('canvas');
   canvas.width = size;
   canvas.height = size;
   const ctx = canvas.getContext('2d');
   const imageData = ctx.createImageData(size, size);
   const data = imageData.data;
   const half = size / 2;

   for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
         const i = (py * size + px) * 4;
         const u = (px - half) / half;
         const v = (py - half) / half;
         const dist = Math.sqrt(u * u + v * v);

         const warp1x = fbm(u * 1.5 + 3.1, v * 1.5 + 1.7, 3) - 0.5;
         const warp1y = fbm(u * 1.5 + 5.3, v * 1.5 + 7.9, 3) - 0.5;
         const warp2x = fbm(u * 0.8 + warp1x * 0.5 + 1.1, v * 0.8 + warp1y * 0.5 + 2.3, 2) - 0.5;
         const warp2y = fbm(u * 0.8 + warp1y * 0.3 + 4.7, v * 0.8 + warp1x * 0.3 + 8.1, 2) - 0.5;

         const wu = (px + 0.5) / size + warp1x * 1.2 + warp2x * 0.6;
         const wv = (py + 0.5) / size + warp1y * 1.2 + warp2y * 0.6;

         const n1 = fbm(wu * 2.5, wv * 2.5, 4);
         const n2 = fbm(wu * 5.0, wv * 5.0, 3);
         const n3 = snoise(wu, wv, 10.0);
         const shape = n1 * 0.4 + n2 * 0.35 + n3 * 0.25;
         const edgeFade = Math.max(0, 1 - Math.pow(dist, 6));
         const alpha = Math.pow(Math.max(0, shape), 0.9) * edgeFade * 0.45;

         data[i] = 255;
         data[i + 1] = 250;
         data[i + 2] = 242;
         data[i + 3] = Math.min(254, Math.max(0, Math.round(alpha * 255)));
      }
   }
   ctx.putImageData(imageData, 0, 0);
   return canvas;
}

/**
 * Debris textures — 4 distinct shard shapes so the burst has variety.
 * Deterministic (seeded LCG) per variant.
 */
function makeDebrisCanvas(variant = 0, size = 32) {
   const canvas = document.createElement('canvas');
   canvas.width = size;
   canvas.height = size;
   const ctx = canvas.getContext('2d');
   const half = size / 2;
   const rnd = makeRng(0x51f15e + variant * 977);

   if (variant === 0) {
      // Angular shard
      const verts = 4 + Math.floor(rnd() * 2);
      ctx.beginPath();
      for (let i = 0; i < verts; i++) {
         const angle = (i / verts) * Math.PI * 2 + (rnd() - 0.5) * 0.8;
         const r = half * (0.3 + rnd() * 0.6);
         const x = half + Math.cos(angle) * r;
         const y = half + Math.sin(angle) * r;
         if (i === 0) ctx.moveTo(x, y);
         else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const g = ctx.createRadialGradient(half, half, 0, half, half, half);
      g.addColorStop(0.0, '#8a7865');
      g.addColorStop(0.6, '#61503e');
      g.addColorStop(1.0, '#3a2a1a');
      ctx.fillStyle = g;
      ctx.fill();
   } else if (variant === 1) {
      // Chunky fragment
      const verts = 7 + Math.floor(rnd() * 3);
      ctx.beginPath();
      for (let i = 0; i < verts; i++) {
         const angle = (i / verts) * Math.PI * 2;
         const r = half * (0.5 + rnd() * 0.4);
         const x = half + Math.cos(angle) * r;
         const y = half + Math.sin(angle) * r;
         if (i === 0) ctx.moveTo(x + rnd() * 2, y + rnd() * 2);
         else ctx.quadraticCurveTo(half + Math.cos(angle + 0.3) * r * 0.6, half + Math.sin(angle + 0.3) * r * 0.6, x, y);
      }
      ctx.closePath();
      const g = ctx.createRadialGradient(half * 0.6, half * 0.6, 0, half, half, half);
      g.addColorStop(0.0, '#a89888');
      g.addColorStop(0.5, '#7f6f5d');
      g.addColorStop(1.0, '#5a4a3a');
      ctx.fillStyle = g;
      ctx.fill();
   } else if (variant === 2) {
      // Elongated splinter
      ctx.save();
      ctx.scale(0.6, 1.4);
      ctx.beginPath();
      const verts = 5 + Math.floor(rnd() * 2);
      for (let i = 0; i < verts; i++) {
         const angle = (i / verts) * Math.PI * 2 + (rnd() - 0.5) * 0.5;
         const r = half * (0.35 + rnd() * 0.55);
         const x = half / 0.6 + Math.cos(angle) * r;
         const y = half / 1.4 + Math.sin(angle) * r;
         if (i === 0) ctx.moveTo(x, y);
         else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.restore();
      const grad = ctx.createLinearGradient(0, 0, size, size);
      grad.addColorStop(0.0, '#6a5a4a');
      grad.addColorStop(0.5, '#948270');
      grad.addColorStop(1.0, '#4a3a2a');
      ctx.fillStyle = grad;
      ctx.fill();
   } else {
      // Porous crumb — smooth fbm lobes with dark pits, so the shape
      // still reads as rock when scaled up on a titan explosion (the old
      // sine-interference pattern turned into a checkerboard at size).
      const imageData = ctx.createImageData(size, size);
      const d = imageData.data;
      for (let py = 0; py < size; py++) {
         for (let px = 0; px < size; px++) {
            const i = (py * size + px) * 4;
            const dx = (px - half) / half;
            const dy = (py - half) / half;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const u = px / size;
            const v = py / size;
            const n1 = fbm(u * 3.2 + 4.1, v * 3.2 + 7.3, 3);
            const n2 = fbm(u * 7.5 + 1.7, v * 7.5 + 2.9, 2);
            const shape = n1 * 0.72 + n2 * 0.28;
            const radial = Math.max(0, 1 - dist * dist);
            const alpha = Math.max(0, Math.min(1, (shape * 1.6 - 0.38) * radial * 2.4));
            const b = 80 + shape * 120;
            d[i] = b;
            d[i + 1] = b * 0.88;
            d[i + 2] = b * 0.76;
            d[i + 3] = Math.round(alpha * 255);
         }
      }
      ctx.putImageData(imageData, 0, 0);
   }

   // Edge fade for polygon variants (0, 1, 2).
   if (variant < 3) {
      ctx.globalCompositeOperation = 'destination-out';
      const fadeGrad = ctx.createRadialGradient(half, half, half * 0.3, half, half, half);
      fadeGrad.addColorStop(0.0, 'rgba(0,0,0,0)');
      fadeGrad.addColorStop(0.8, 'rgba(0,0,0,0.3)');
      fadeGrad.addColorStop(1.0, 'rgba(0,0,0,1)');
      ctx.fillStyle = fadeGrad;
      ctx.fillRect(0, 0, size, size);
   }

   return canvas;
}

// ---------------------------------------------------------------------------
// Spark shader (single Points draw call)
// ---------------------------------------------------------------------------

const SPARK_VERTEX_SHADER = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
uniform float uViewportHeight;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vAlpha = aAlpha;
  vColor = aColor;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float px = aSize * projectionMatrix[1][1] * uViewportHeight * 0.5 / max(0.001, -mvPosition.z);
  gl_PointSize = clamp(px, 1.0, 256.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const SPARK_FRAGMENT_SHADER = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec2 q = gl_PointCoord - vec2(0.5);
  float d = length(q);
  if (d > 0.5) discard;
  float halo = smoothstep(0.5, 0.05, d);
  float core = smoothstep(0.18, 0.0, d);
  float a = halo * halo * 0.75 + core;
  gl_FragColor = vec4(vColor * (0.65 + core * 1.35), a * vAlpha);
}
`;

// ---------------------------------------------------------------------------
// Per-particle record (one shape for every sprite layer)
// ---------------------------------------------------------------------------

function makeRecord(sprite, layer) {
   return {
      sprite,
      layer,
      debrisVariant: 0,
      active: false,
      poolIndex: 0,
      velocity: new THREE.Vector3(),
      life: 0,
      maxLife: 1,
      sizeStart: 1,
      sizeEnd: 1,
      sizePow: 1,
      alphaMax: 1,
      fadeIn: 0,
      fadeHold: 0,
      fadePower: 1,
      drag: 0,
      gravity: 0,
      // colour start / mid / end (multiplied into the white textures)
      c0r: 1, c0g: 1, c0b: 1,
      cmr: 1, cmg: 1, cmb: 1,
      c1r: 1, c1g: 1, c1b: 1,
      midAt: 1,
      colorPow: 1,
      spin: 0,
      stretch: 1,
   };
}

const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Create the particle system.
 *
 * @param {{ scene: THREE.Scene, renderer?: THREE.WebGLRenderer }} opts
 * @returns {{
 *   emitExplosion: (pos: {x:number,y:number,z:number}, radius?: number, opts?: { velocity?: {x?:number,y?:number,z?:number} }) => void,
 *   update: (dt: number) => void,
 *   dispose: () => void,
 *   clear: () => void,
 *   getStats: () => { sprites: number, sparks: number, flash: number },
 * }}
 */
export function createParticleSystem({ scene, renderer = null } = {}) {
   if (!scene) throw new Error('createParticleSystem: `scene` is required');

   // ---- Procedural textures --------------------------------------------
   const glowTexture = new THREE.CanvasTexture(makeGlowCanvas(128));
   const ringTexture = new THREE.CanvasTexture(makeRingCanvas(256));
   const fireTexture = new THREE.CanvasTexture(makeFireCanvas(128));
   const smokeTexture = new THREE.CanvasTexture(makeSmokeCanvas(128));
   const debrisTextures = [0, 1, 2, 3].map((v) => new THREE.CanvasTexture(makeDebrisCanvas(v, 32)));

   const mkTemplate = (map, blending) =>
      new THREE.SpriteMaterial({
         map,
         transparent: true,
         opacity: 1.0,
         depthWrite: false,
         blending,
         toneMapped: false,
         fog: false,
      });

   const templates = {
      smoke: mkTemplate(smokeTexture, THREE.NormalBlending),
      fire: mkTemplate(fireTexture, THREE.AdditiveBlending),
      flash: mkTemplate(glowTexture, THREE.AdditiveBlending),
      ring: mkTemplate(ringTexture, THREE.AdditiveBlending),
   };
   const debrisTemplates = debrisTextures.map((t) => mkTemplate(t, THREE.NormalBlending));

   // ---- Sprite pools ----------------------------------------------------
   const pools = {};
   const active = [];

   function buildPool(name, templateFor, count, renderOrder) {
      const records = [];
      const free = [];
      for (let i = 0; i < count; i++) {
         const mat = templateFor(i).clone();
         mat.opacity = 0;
         const sprite = new THREE.Sprite(mat);
         sprite.visible = false;
         sprite.renderOrder = renderOrder;
         scene.add(sprite);
         const rec = makeRecord(sprite, name);
         rec.poolIndex = i;
         rec.debrisVariant = i % 4;
         records.push(rec);
         free.push(i);
      }
      pools[name] = { records, free };
   }

   buildPool('smoke', () => templates.smoke, SMOKE_POOL_SIZE, 9);
   buildPool('debris', (i) => debrisTemplates[i % 4], DEBRIS_POOL_SIZE, 10);
   buildPool('fire', () => templates.fire, FIRE_POOL_SIZE, 11);
   buildPool('ring', () => templates.ring, RING_POOL_SIZE, 12);
   buildPool('flash', () => templates.flash, FLASH_POOL_SIZE, 13);

   function acquire(layer) {
      const pool = pools[layer];
      if (pool.free.length === 0) return null;
      const rec = pool.records[pool.free.pop()];
      rec.active = true;
      rec.life = 0;
      rec.maxLife = 1;
      rec.gravity = 0;
      rec.spin = 0;
      rec.stretch = 1;
      rec.midAt = 1;
      rec.colorPow = 1;
      rec.fadeIn = 0;
      rec.fadeHold = 0;
      rec.sprite.material.rotation = 0;
      rec.sprite.material.opacity = 0;
      rec.sprite.visible = true;
      active.push(rec);
      return rec;
   }

   // ---- Spark points ----------------------------------------------------
   const sparkPositions = new Float32Array(SPARK_POOL_SIZE * 3);
   const sparkColors = new Float32Array(SPARK_POOL_SIZE * 3);
   const sparkSizes = new Float32Array(SPARK_POOL_SIZE);
   const sparkAlphas = new Float32Array(SPARK_POOL_SIZE);

   const sparkGeometry = new THREE.BufferGeometry();
   sparkGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(sparkPositions, 3).setUsage(THREE.DynamicDrawUsage),
   );
   sparkGeometry.setAttribute(
      'aColor',
      new THREE.BufferAttribute(sparkColors, 3).setUsage(THREE.DynamicDrawUsage),
   );
   sparkGeometry.setAttribute(
      'aSize',
      new THREE.BufferAttribute(sparkSizes, 1).setUsage(THREE.DynamicDrawUsage),
   );
   sparkGeometry.setAttribute(
      'aAlpha',
      new THREE.BufferAttribute(sparkAlphas, 1).setUsage(THREE.DynamicDrawUsage),
   );
   const sparkMaterial = new THREE.ShaderMaterial({
      uniforms: { uViewportHeight: { value: 1080 } },
      vertexShader: SPARK_VERTEX_SHADER,
      fragmentShader: SPARK_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
   });
   const sparkPoints = new THREE.Points(sparkGeometry, sparkMaterial);
   sparkPoints.frustumCulled = false;
   sparkPoints.renderOrder = 14;
   sparkPoints.userData.ssaoExclude = true;
   scene.add(sparkPoints);

   const sparkRecords = [];
   const freeSparks = [];
   const activeSparks = [];
   for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      sparkRecords.push({
         index: i,
         active: false,
         px: 0, py: 0, pz: 0,
         vx: 0, vy: 0, vz: 0,
         life: 0, maxLife: 1,
         size: 1, drag: 1, heat: 1, flicker: 0,
      });
      freeSparks.push(i);
   }

   // ---- Flash light -----------------------------------------------------
   const flashLight = new THREE.PointLight(0xffb36b, 0, 100, 2);
   flashLight.castShadow = false;
   scene.add(flashLight);
   let flashIntensity = 0;

   // ---- Spawn helpers ---------------------------------------------------

   /** Random point inside the unit sphere, written to `out`. */
   function randomInsideUnit(out) {
      for (;;) {
         const x = Math.random() * 2 - 1;
         const y = Math.random() * 2 - 1;
         const z = Math.random() * 2 - 1;
         if (x * x + y * y + z * z <= 1) {
            out.x = x;
            out.y = y;
            out.z = z;
            return out;
         }
      }
   }
   const _dir = { x: 0, y: 0, z: 1 };
   const _off = { x: 0, y: 0, z: 0 };

   /** Uniform random direction on the unit sphere → `_dir`. */
   function randomDirection(out) {
      const theta = Math.random() * Math.PI * 2;
      const cosPhi = Math.random() * 2 - 1;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      out.x = sinPhi * Math.cos(theta);
      out.y = cosPhi;
      out.z = sinPhi * Math.sin(theta);
      return out;
   }

   function spawnFlash(pos, prof) {
      const rec = acquire('flash');
      if (!rec) return;
      rec.sprite.position.set(pos.x, pos.y, pos.z);
      rec.velocity.set(0, 0, 0);
      rec.maxLife = rec.life = prof.flashLife * (0.9 + Math.random() * 0.2);
      rec.sizeStart = prof.flashStart * 0.7;
      rec.sizeEnd = prof.flashEnd * 1.35;
      rec.sizePow = 0.32;
      rec.alphaMax = 1.0;
      rec.fadePower = 2.4;
      rec.drag = 0;
      // white-hot → warm yellow
      rec.c0r = 1; rec.c0g = 0.98; rec.c0b = 0.9;
      rec.c1r = 1; rec.c1g = 0.62; rec.c1b = 0.25;
      rec.colorPow = 1.4;
   }

   function spawnRings(pos, prof) {
      const primary = acquire('ring');
      if (primary) {
         primary.sprite.position.set(pos.x, pos.y, pos.z);
         primary.velocity.set(0, 0, 0);
         primary.maxLife = primary.life = prof.ringLife;
         primary.sizeStart = prof.ringStart * 0.7;
         primary.sizeEnd = prof.ringEnd;
         primary.sizePow = 0.42;
         primary.alphaMax = 0.72;
         primary.fadePower = 2.0;
         primary.c0r = 1.0; primary.c0g = 0.86; primary.c0b = 0.66;
         primary.c1r = 0.55; primary.c1g = 0.35; primary.c1b = 0.22;
         primary.colorPow = 1.0;
      }
      if (prof.radius >= 2) {
         const secondary = acquire('ring');
         if (secondary) {
            secondary.sprite.position.set(pos.x, pos.y, pos.z);
            secondary.velocity.set(0, 0, 0);
            secondary.maxLife = secondary.life = prof.ringLife * 1.45;
            secondary.sizeStart = prof.ringStart;
            secondary.sizeEnd = prof.ringEnd * 0.72;
            secondary.sizePow = 0.55;
            secondary.alphaMax = 0.32;
            secondary.fadePower = 2.3;
            secondary.c0r = 0.55; secondary.c0g = 0.78; secondary.c0b = 1.0;
            secondary.c1r = 0.25; secondary.c1g = 0.35; secondary.c1b = 0.6;
            secondary.colorPow = 1.0;
         }
      }
   }

   function spawnFire(pos, prof, drift) {
      for (let n = 0; n < prof.fireCount; n++) {
         const rec = acquire('fire');
         if (!rec) return;
         randomDirection(_dir);
         randomInsideUnit(_off);
         rec.sprite.position.set(
            pos.x + _off.x * prof.radius * 0.35,
            pos.y + _off.y * prof.radius * 0.35,
            pos.z + _off.z * prof.radius * 0.35,
         );
         const speed = prof.radius * (0.7 + Math.random() * 1.2);
         rec.velocity.set(
            _dir.x * speed + drift.x * 0.5,
            _dir.y * speed + drift.y * 0.5,
            _dir.z * speed + drift.z * 0.5,
         );
         rec.maxLife = rec.life = prof.fireLife * (0.72 + Math.random() * 0.55);
         rec.sizeStart = prof.radius * (0.42 + Math.random() * 0.35);
         rec.sizeEnd = rec.sizeStart * (1.9 + Math.random() * 1.3);
         rec.sizePow = 0.5;
         rec.alphaMax = 0.72 + Math.random() * 0.2;
         rec.fadePower = 1.55;
         rec.drag = 2.0;
         rec.spin = (Math.random() - 0.5) * 1.4;
         rec.midAt = 0.3;
         // white-yellow → orange → ember red
         rec.c0r = 1.0; rec.c0g = 0.96; rec.c0b = 0.82;
         rec.cmr = 1.0; rec.cmg = 0.46; rec.cmb = 0.10;
         rec.c1r = 0.35; rec.c1g = 0.05; rec.c1b = 0.02;
         rec.colorPow = 1.0;
      }
   }

   function spawnSmoke(pos, prof, drift) {
      for (let n = 0; n < prof.smokeCount; n++) {
         const rec = acquire('smoke');
         if (!rec) return;
         randomDirection(_dir);
         randomInsideUnit(_off);
         rec.sprite.position.set(
            pos.x + _off.x * prof.radius * 0.35,
            pos.y + _off.y * prof.radius * 0.35,
            pos.z + _off.z * prof.radius * 0.35,
         );
         const speed = prof.radius * (0.45 + Math.random() * 1.0);
         rec.velocity.set(
            _dir.x * speed + drift.x * 0.6,
            _dir.y * speed + drift.y * 0.6,
            _dir.z * speed + drift.z * 0.6,
         );
         rec.maxLife = rec.life = prof.smokeLife * (0.7 + Math.random() * 0.6);
         rec.sizeStart = prof.radius * (0.42 + Math.random() * 0.35);
         rec.sizeEnd = rec.sizeStart * (2.2 + Math.random() * 1.4);
         rec.sizePow = 0.55;
         rec.alphaMax = 0.5;
         rec.fadeIn = 0.05;
         rec.fadeHold = 0.1;
         rec.fadePower = 1.35;
         rec.drag = 1.25;
         rec.spin = (Math.random() - 0.5) * 0.8;
         // warm-lit at birth → neutral grey as it cools
         rec.c0r = 1.0; rec.c0g = 0.78; rec.c0b = 0.6;
         rec.c1r = 0.38; rec.c1g = 0.4; rec.c1b = 0.46;
         rec.colorPow = 0.45;
      }
   }

   function spawnDebris(pos, prof, drift) {
      for (let n = 0; n < prof.debrisCount; n++) {
         const rec = acquire('debris');
         if (!rec) return;
         randomDirection(_dir);
         randomInsideUnit(_off);
         rec.sprite.position.set(
            pos.x + _off.x * prof.radius * 0.3,
            pos.y + _off.y * prof.radius * 0.3,
            pos.z + _off.z * prof.radius * 0.3,
         );
         const speed = prof.debrisSpeed * (0.2 + 0.8 * Math.sqrt(Math.random()));
         rec.velocity.set(
            _dir.x * speed + drift.x * 0.6,
            _dir.y * speed + drift.y * 0.6,
            _dir.z * speed + drift.z * 0.6,
         );
         rec.maxLife = rec.life = prof.debrisLife * (0.6 + Math.random() * 0.75);
         const size = Math.max(0.32, prof.radius * (0.045 + 0.15 * Math.pow(Math.random(), 2)));
         rec.sizeStart = size;
         rec.sizeEnd = size;
         rec.sizePow = 1;
         rec.alphaMax = 0.95;
         rec.fadeHold = 0.68;
         rec.fadePower = 0.7;
         rec.drag = 1.25;
         rec.spin = (Math.random() - 0.5) * 7;
         rec.stretch = 0.6 + Math.random() * 0.8;

         // Linear-space tints stay dark so the shards read as rock, not paper.
         const baseBright = ([0.45, 0.55, 0.5, 0.6][rec.debrisVariant % 4] || 0.5) * 0.32;
         const r = baseBright + Math.random() * 0.09;
         const g = baseBright * 0.8 + Math.random() * 0.07;
         const b = baseBright * 0.6 + Math.random() * 0.05;
         rec.c0r = rec.c1r = r;
         rec.c0g = rec.c1g = g;
         rec.c0b = rec.c1b = b;
      }
   }

   function spawnSparks(pos, prof, drift) {
      for (let n = 0; n < prof.sparkCount; n++) {
         if (freeSparks.length === 0) return;
         const rec = sparkRecords[freeSparks.pop()];
         rec.active = true;
         randomDirection(_dir);
         randomInsideUnit(_off);
         const speed = prof.sparkSpeed * (0.12 + 0.88 * Math.pow(Math.random(), 0.7));
         rec.px = pos.x + _off.x * prof.radius * 0.25;
         rec.py = pos.y + _off.y * prof.radius * 0.25;
         rec.pz = pos.z + _off.z * prof.radius * 0.25;
         rec.vx = _dir.x * speed + drift.x * 0.6;
         rec.vy = _dir.y * speed + drift.y * 0.6;
         rec.vz = _dir.z * speed + drift.z * 0.6;
         rec.maxLife = rec.life = prof.sparkLife * (0.5 + Math.random() * 0.8);
         rec.size = Math.max(0.22, prof.radius * 0.055) * (0.5 + Math.random() * 1.15);
         rec.drag = 0.7 + Math.random() * 1.2;
         rec.heat = 0.8 + Math.random() * 0.2;
         rec.flicker = Math.random() * Math.PI * 2;
         activeSparks.push(rec);
      }
   }

   // ---- Public API ------------------------------------------------------

   /**
    * Emit a full layered explosion at `pos`.
    * @param {{x:number, y:number, z:number}} pos
    * @param {number} [radius=2] destroyed body radius (scales the whole effect)
    * @param {{ velocity?: {x?:number,y?:number,z?:number} }} [opts] parent
    *        body velocity so sparks, smoke and debris inherit its drift
    */
   function emitExplosion(pos, radius = 2, opts = {}) {
      const prof = explosionProfile(radius);
      const v = opts && opts.velocity;
      const drift = {
         x: (v && Number.isFinite(v.x) ? v.x : 0) || 0,
         y: (v && Number.isFinite(v.y) ? v.y : 0) || 0,
         z: (v && Number.isFinite(v.z) ? v.z : 0) || 0,
      };
      spawnFlash(pos, prof);
      spawnRings(pos, prof);
      spawnFire(pos, prof, drift);
      spawnSmoke(pos, prof, drift);
      spawnDebris(pos, prof, drift);
      spawnSparks(pos, prof, drift);

      // Brief light flash: first explosion wins ties so a volley does not
      // stomp the brightest blast.
      flashLight.position.set(pos.x, pos.y, pos.z);
      flashLight.distance = Math.max(prof.radius * 26, 70);
      if (prof.flashIntensity > flashIntensity) {
         flashIntensity = prof.flashIntensity;
         flashLight.intensity = flashIntensity;
      }
   }

   function updateSprite(rec, dt) {
      rec.life -= dt;
      if (rec.life <= 0) {
         rec.active = false;
         rec.sprite.visible = false;
         rec.sprite.material.opacity = 0;
         return false;
      }
      const t = 1 - rec.life / rec.maxLife;
      const v = rec.velocity;
      if (rec.drag > 0) {
         const f = Math.exp(-rec.drag * dt);
         v.x *= f;
         v.y *= f;
         v.z *= f;
      }
      if (rec.gravity !== 0) v.y -= rec.gravity * dt;
      const sp = rec.sprite;
      const pos = sp.position;
      pos.x += v.x * dt;
      pos.y += v.y * dt;
      pos.z += v.z * dt;

      // Size: ease out with `sizePow < 1` (fast initial expansion).
      const k = Math.pow(t, rec.sizePow);
      const size = rec.sizeStart + (rec.sizeEnd - rec.sizeStart) * k;
      sp.scale.set(size * rec.stretch, size / rec.stretch, 1);

      // Colour: 2-stage or 3-stage temperature ramp.
      let cr;
      let cg;
      let cb;
      if (rec.midAt > 0 && rec.midAt < 1) {
         if (t < rec.midAt) {
            const q = Math.pow(t / rec.midAt, rec.colorPow);
            cr = lerp(rec.c0r, rec.cmr, q);
            cg = lerp(rec.c0g, rec.cmg, q);
            cb = lerp(rec.c0b, rec.cmb, q);
         } else {
            const q = Math.pow((t - rec.midAt) / (1 - rec.midAt), rec.colorPow);
            cr = lerp(rec.cmr, rec.c1r, q);
            cg = lerp(rec.cmg, rec.c1g, q);
            cb = lerp(rec.cmb, rec.c1b, q);
         }
      } else {
         const q = Math.pow(t, rec.colorPow);
         cr = lerp(rec.c0r, rec.c1r, q);
         cg = lerp(rec.c0g, rec.c1g, q);
         cb = lerp(rec.c0b, rec.c1b, q);
      }
      const mat = sp.material;
      mat.color.setRGB(cr, cg, cb);

      // Opacity envelope: optional fade-in, hold, then fade-out.
      let env;
      if (rec.fadeIn > 0 && t < rec.fadeIn) env = t / rec.fadeIn;
      else if (t > rec.fadeHold) env = Math.pow(Math.max(0, (1 - t) / (1 - rec.fadeHold)), rec.fadePower);
      else env = 1;
      mat.opacity = rec.alphaMax * env;

      if (rec.spin !== 0) mat.rotation += rec.spin * dt;
      return true;
   }

   function updateSparks(dt) {
      const count = activeSparks.length;
      if (count === 0) return false;
      for (let i = count - 1; i >= 0; i--) {
         const s = activeSparks[i];
         s.life -= dt;
         const k = s.index;
         if (s.life <= 0) {
            s.active = false;
            sparkSizes[k] = 0;
            sparkAlphas[k] = 0;
            sparkColors[k * 3] = 0;
            sparkColors[k * 3 + 1] = 0;
            sparkColors[k * 3 + 2] = 0;
            freeSparks.push(k);
            activeSparks[i] = activeSparks[activeSparks.length - 1];
            activeSparks.pop();
            continue;
         }
         const f = Math.exp(-s.drag * dt);
         s.vx *= f;
         s.vy *= f;
         s.vz *= f;
         s.px += s.vx * dt;
         s.py += s.vy * dt;
         s.pz += s.vz * dt;

         const t = 1 - s.life / s.maxLife;
         sparkPositions[k * 3] = s.px;
         sparkPositions[k * 3 + 1] = s.py;
         sparkPositions[k * 3 + 2] = s.pz;
         // hot white-yellow → orange → deep red
         sparkColors[k * 3] = 1.0;
         sparkColors[k * 3 + 1] = lerp(0.92, 0.2, Math.pow(t, 0.7));
         sparkColors[k * 3 + 2] = lerp(0.72, 0.05, Math.pow(t, 0.55));
         const flick = 0.78 + 0.22 * Math.sin(t * s.maxLife * 38 + s.flicker);
         sparkAlphas[k] = Math.max(0, Math.pow(1 - t, 1.2) * s.heat * flick);
         sparkSizes[k] = s.size * (1 - 0.45 * t);
      }
      return true;
   }

   /**
    * Per-frame update. Only iterates live particles.
    * @param {number} dt seconds since last frame
    */
   function update(dt) {
      if (dt <= 0) return;

      for (let ai = active.length - 1; ai >= 0; ai--) {
         const rec = active[ai];
         if (!updateSprite(rec, dt)) {
            pools[rec.layer].free.push(rec.poolIndex);
            active[ai] = active[active.length - 1];
            active.pop();
         }
      }

      const sparksDirty = updateSparks(dt);
      if (sparksDirty) {
         sparkGeometry.attributes.position.needsUpdate = true;
         sparkGeometry.attributes.aColor.needsUpdate = true;
         sparkGeometry.attributes.aSize.needsUpdate = true;
         sparkGeometry.attributes.aAlpha.needsUpdate = true;
      }

      // Viewport height for world-size point sprites.
      if (renderer && renderer.domElement) {
         const h = renderer.domElement.height;
         if (h > 0) sparkMaterial.uniforms.uViewportHeight.value = h;
      }

      if (flashIntensity > 0) {
         flashIntensity *= Math.exp(-FLASH_DECAY_PER_S * dt);
         if (flashIntensity < 1) flashIntensity = 0;
         flashLight.intensity = flashIntensity;
      }
   }

   /**
    * Release all GPU resources and remove objects from the scene.
    */
   function dispose() {
      for (const name of Object.keys(pools)) {
         const pool = pools[name];
         for (const rec of pool.records) {
            scene.remove(rec.sprite);
            rec.sprite.material.dispose();
         }
         pool.records.length = 0;
         pool.free.length = 0;
      }
      active.length = 0;
      scene.remove(sparkPoints);
      sparkGeometry.dispose();
      sparkMaterial.dispose();
      scene.remove(flashLight);
      if (typeof flashLight.dispose === 'function') flashLight.dispose();
      glowTexture.dispose();
      ringTexture.dispose();
      fireTexture.dispose();
      smokeTexture.dispose();
      debrisTextures.forEach((t) => t.dispose());
      templates.smoke.dispose();
      templates.fire.dispose();
      templates.flash.dispose();
      templates.ring.dispose();
      debrisTemplates.forEach((t) => t.dispose());
   }

   /**
    * Deactivate all live particles (e.g. on game reset).
    */
   function clear() {
      for (const name of Object.keys(pools)) {
         const pool = pools[name];
         pool.free.length = 0;
         for (let i = 0; i < pool.records.length; i++) {
            const rec = pool.records[i];
            rec.active = false;
            rec.sprite.visible = false;
            rec.sprite.material.opacity = 0;
            pool.free.push(i);
         }
      }
      active.length = 0;
      for (const s of activeSparks) s.active = false;
      activeSparks.length = 0;
      freeSparks.length = 0;
      for (let i = SPARK_POOL_SIZE - 1; i >= 0; i--) freeSparks.push(i);
      sparkPositions.fill(0);
      sparkColors.fill(0);
      sparkSizes.fill(0);
      sparkAlphas.fill(0);
      sparkGeometry.attributes.position.needsUpdate = true;
      sparkGeometry.attributes.aColor.needsUpdate = true;
      sparkGeometry.attributes.aSize.needsUpdate = true;
      sparkGeometry.attributes.aAlpha.needsUpdate = true;
      flashIntensity = 0;
      flashLight.intensity = 0;
   }

   /** Live counts for debugging / headless verification. */
   function getStats() {
      return {
         sprites: active.length,
         sparks: activeSparks.length,
         flash: flashIntensity,
      };
   }

   return { emitExplosion, update, clear, dispose, getStats };
}
