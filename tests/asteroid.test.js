import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  createAsteroidFromSpec,
  placeCraterCenters,
  craterContribution,
  placeBoulderCenters,
  boulderContribution,
} from '../src/entities/asteroid.js';
import {
  ASTEROID_FADE_START_DISTANCE,
  ASTEROID_FADE_END_DISTANCE,
} from '../src/world/chunk-constants.js';

// v0.87.0 / v0.95.2 — distance fade: a body that streams in at the bubble
// edge must start at zero size, so a 100..300u rock cannot be seen to pop.
// The band is measured on SURFACE distance (camera distance - body radius).
test('v0.95.2 — a body fades out over the surface-distance band (no pop, no soap-bubble growth)', () => {
  const scene = new THREE.Scene();
  const spec = {
    id: 'fade-0-0-5-0-0',
    position: { x: 0, y: 0, z: 0 },
    radius: 150,
    size: 3,
    axis: { x: 0, y: 1, z: 0 },
    spin: 0.2,
    velocity: { x: 0, y: 0, z: 0 },
    seed: 11,
    shape: 'craggy_rock',
  };
  const body = createAsteroidFromSpec({ spec, scene });
  const base = body.mesh.scale.clone();
  const camAt = (d) => {
    const c = new THREE.PerspectiveCamera();
    c.position.set(d, 0, 0);
    return c;
  };
  const scaleNow = () => body.mesh.scale.x / base.x;

  body.update(0.016, camAt(50));
  assert.ok(Math.abs(scaleNow() - 1) < 1e-9, 'full size next to the camera');

  const R = spec.radius;
  body.update(0.016, camAt(ASTEROID_FADE_START_DISTANCE + R));
  assert.ok(Math.abs(scaleNow() - 1) < 1e-9, 'still full size at the fade start');

  const mid = (ASTEROID_FADE_START_DISTANCE + ASTEROID_FADE_END_DISTANCE) / 2;
  body.update(0.016, camAt(mid + R));
  assert.ok(Math.abs(scaleNow() - 0.5) < 1e-9, `half size at the band middle, got ${scaleNow()}`);

  body.update(0.016, camAt(ASTEROID_FADE_END_DISTANCE + R));
  assert.equal(scaleNow(), 0, 'zero size at the fade end');
  assert.equal(body.mesh.visible, false, 'a fully faded body is not drawn');

  // Coming back in restores the base scale exactly (non-uniform scales
  // from the baked models must survive the fade).
  body.update(0.016, camAt(50));
  assert.ok(Math.abs(body.mesh.scale.x - base.x) < 1e-9, 'fade restores the base scale');
  assert.ok(Math.abs(body.mesh.scale.y - base.y) < 1e-9, 'fade keeps the non-uniform base scale');
  assert.equal(body.mesh.visible, true, 'a near body is drawn again');

  body.dispose();
});

// Helper to construct a mock spec
function createMockSpec(seed, size = 0, radius = 10) {
  return {
    id: `mock-1-2-${seed}`,
    position: { x: 10, y: 0, z: 20 },
    radius,
    size,
    axis: { x: 0, y: 1, z: 0 },
    spin: 0.5,
    velocity: { x: 2, y: 0, z: 4 },
    seed,
  };
}

// ---------------------------------------------------------------------------
// 1. Textures Validation: 5 texture sets × 4 maps = 20 PNG files must exist
// (sized exactly 1024×1024, valid PNG signature).
// ---------------------------------------------------------------------------
const TEXTURE_DIR = 'public/textures';
const MAP_TYPES = ['albedo', 'normal', 'roughness', 'bump'];
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

for (let idx = 1; idx <= 5; idx++) {
  for (const map of MAP_TYPES) {
    const path = `${TEXTURE_DIR}/realistic-${idx}-${map}.png`;

    test(`Realistic texture ${idx} ${map}: file exists and is a valid PNG`, () => {
      assert.ok(existsSync(path), `expected texture file at ${path}`);
      const size = statSync(path).size;
      assert.ok(size > 50_000, `texture is suspiciously small (${size} bytes)`);

      // PNG Signature check
      const head = readFileSync(path).subarray(0, 8);
      for (let i = 0; i < PNG_SIGNATURE.length; i++) {
        assert.equal(head[i], PNG_SIGNATURE[i], `byte ${i} of ${path} mismatch`);
      }
    });

    test(`Realistic texture ${idx} ${map}: dimensions are exactly 1024x1024`, () => {
      const head = readFileSync(path).subarray(0, 24);
      const w = (head[16] << 24) | (head[17] << 16) | (head[18] << 8) | head[19];
      const h = (head[20] << 24) | (head[21] << 16) | (head[22] << 8) | head[23];
      assert.equal(w, 1024, `${path} width is ${w}, expected 1024`);
      assert.equal(h, 1024, `${path} height is ${h}, expected 1024`);
    });
  }
}

// ---------------------------------------------------------------------------
// 2. Component interface + 5-shape geometry coverage
// ---------------------------------------------------------------------------
test('Asteroid: creates a valid entity with correct interface', () => {
  const scene = new THREE.Scene();
  const spec = createMockSpec(0); // shapeType = 0
  const asteroid = createAsteroidFromSpec({ spec, scene });

  assert.equal(typeof asteroid.update, 'function');
  assert.equal(typeof asteroid.split, 'function');
  assert.equal(typeof asteroid.dispose, 'function');
  assert.equal(asteroid.getRadius(), 10);
  assert.equal(asteroid.getSize(), 0);
  assert.ok(asteroid.getPosition() instanceof THREE.Vector3);
  assert.deepEqual(asteroid.getVelocity(), { x: 2, z: 4 });

  asteroid.dispose();
});

test('Asteroid: no NaN vertices in any geometry — including split children (v0.71.6 regression)', () => {
  // v0.71.6 — found via browser console: "computed radius is NaN" on
  // _IcosahedronGeometry. Root cause: buildSpinningTopGeometry's
  // `Math.pow(1 - Math.abs(lat), 1.5)` — IcosahedronGeometry detail 3
  // produces 12 vertices with |y|/radius = 1.0000000397 (floating-
  // point overshoot), so 1 - |lat| went slightly negative and
  // `Math.pow(negative, 1.5)` = NaN. Split children (seed % 5 = 0 →
  // spinning top) triggered it constantly in-game. Tripwire: every
  // position coordinate of every geometry must be finite.
  const scene = new THREE.Scene();
  const spec = createMockSpec(316267805); // known-bad seed (detail-3 pole overshoot)
  const asteroid = createAsteroidFromSpec({ spec, scene });

  const bad = [];
  asteroid.mesh.traverse((obj) => {
    if (obj.geometry && obj.geometry.attributes.position) {
      const arr = obj.geometry.attributes.position.array;
      for (let i = 0; i < arr.length; i++) {
        if (!Number.isFinite(arr[i])) {
          bad.push(`${obj.geometry.type}[${i}]=${arr[i]}`);
        }
      }
    }
  });
  assert.equal(bad.length, 0, `non-finite vertices found: ${bad.slice(0, 5).join(', ')}`);

  // Also verify the generated split children are NaN-free (the in-game
  // failure mode: AI shoots → split → corrupted child asteroid).
  for (const child of asteroid.split()) {
    const scene2 = new THREE.Scene();
    const childA = createAsteroidFromSpec({ spec: child, scene: scene2 });
    childA.mesh.traverse((obj) => {
      if (obj.geometry && obj.geometry.attributes.position) {
        const arr = obj.geometry.attributes.position.array;
        for (let i = 0; i < arr.length; i++) {
          if (!Number.isFinite(arr[i])) {
            bad.push(`${obj.geometry.type}[${i}]=${arr[i]}`);
          }
        }
      }
    });
    childA.dispose();
  }
  assert.equal(bad.length, 0, `non-finite vertices found (incl. split children): ${bad.slice(0, 5).join(', ')}`);

  asteroid.dispose();
});

// ---------------------------------------------------------------------------
// v0.72.4 — Lazy LOD build contract. The density ladder was raised
// (v0.72.5: close detail 12 / mid 8 / far 5) and the close/mid tiers
// are now built ON FIRST PROXIMITY instead of eagerly at spawn —
// otherwise the 300-asteroid streaming bubble would pay ~15ms×3
// levels per asteroid at spawn (a first-frame explosion). Only the
// FAR tier is built eagerly; the others appear as the camera
// approaches.
// ---------------------------------------------------------------------------

test('Asteroid: lazy LOD — far tier built at spawn, mid/close built on proximity (v0.72.4)', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 0, 0);
  camera.updateMatrixWorld();

  const mk = (x) => createAsteroidFromSpec({ spec: {
    id: `lazy-${x}`,
    position: { x, y: 0, z: 0 },
    radius: 8, size: 0,
    axis: { x: 0, y: 1, z: 0 }, spin: 0.5, velocity: { x: 0, y: 0, z: 0 },
    seed: 42, shape: 'craggy_rock',
  }, scene });
  const lvls = (e) => e.mesh.userData.lod.levels.map((l) => l.distance).join(',');
  const verts = (e) => {
    let n = 0;
    e.mesh.traverse((o) => { if (o.isMesh) n += o.geometry.attributes.position.count; });
    return n;
  };

  // Spawn: ONLY the far tier exists (no mid/close geometry paid for).
  const near = mk(10);
  const far = mk(200);
  assert.equal(lvls(near), '100', 'spawn: far tier only');
  assert.equal(verts(near), 2160, 'spawn: far tier is 720 tris (detail 5)');
  assert.equal(lvls(far), '100');

  // First proximity update builds close+mid for the near asteroid...
  near.update(0.016, camera);
  assert.equal(lvls(near), '0,30,100', 'near: all 3 tiers after update');
  // detail 12 close = 20×13²×3 = 10140 verts; mid 8 = 4860; far 5 = 2160.
  assert.equal(verts(near), 10140 + 4860 + 2160, 'near: close tier is 3380 tris (detail 12)');

  // ...but the far asteroid stays far-only (no wasted build).
  far.update(0.016, camera);
  assert.equal(lvls(far), '100', 'far: still far tier only');
  assert.equal(verts(far), 2160);

  // Mid distance (60u): mid tier builds, close tier does NOT.
  const mid = mk(60);
  mid.update(0.016, camera);
  assert.equal(lvls(mid), '30,100', 'mid: far+mid, no close');
  assert.equal(verts(mid), 4860 + 2160);

  // Idempotent: further updates don't rebuild.
  const before = verts(near);
  near.update(0.016, camera);
  assert.equal(verts(near), before, 'lazy build is idempotent');

  near.dispose(); far.dispose(); mid.dispose();
});

test('Asteroid: ensureAllLodLevels() builds every tier immediately (v0.72.4)', () => {
  const scene = new THREE.Scene();
  const entity = createAsteroidFromSpec({ spec: {
    id: 'eall', position: { x: 0, y: 0, z: 0 }, radius: 8, size: 0,
    axis: { x: 0, y: 1, z: 0 }, spin: 0.5, velocity: { x: 0, y: 0, z: 0 },
    seed: 7, shape: 'rubble_pile',
  }, scene });
  assert.equal(entity.mesh.userData.lod.levels.length, 1, 'lazy: 1 tier before ensureAll');
  entity.ensureAllLodLevels();
  assert.equal(entity.mesh.userData.lod.levels.length, 3, 'ensureAll: all 3 tiers');
  entity.ensureAllLodLevels(); // idempotent, no throw
  entity.dispose();
});

test('Asteroid: supports LOD and builds all 5 shape types', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();

  for (let shapeType = 0; shapeType < 5; shapeType++) {
    // We pass seeds that map exactly to shapeType = seed % 5
    const spec = createMockSpec(shapeType);
    const asteroid = createAsteroidFromSpec({ spec, scene });

    const mesh = asteroid.mesh;
    assert.ok(mesh instanceof THREE.Group);

    // v0.72.4 — LOD tiers are lazy (only far exists at spawn). Build
    // them all so the 3-level contract below is really exercised.
    asteroid.ensureAllLodLevels();

    // Check LOD is attached
    const lod = mesh.userData.lod;
    assert.ok(lod instanceof THREE.LOD);
    assert.equal(lod.levels.length, 3, `shape ${shapeType} should have 3 LOD levels`);

    // Verify LOD update runs without throwing
    assert.doesNotThrow(() => {
      asteroid.update(0.016, camera);
    });

    asteroid.dispose();
  }
});

test('Asteroid: Rubble Pile (shapeType=2) LOD levels contain sub-groups with 3-6 lobes, same pile at every level', () => {
  const scene = new THREE.Scene();
  const spec = createMockSpec(2); // shapeType = 2 (Rubble Pile)
  const asteroid = createAsteroidFromSpec({ spec, scene });

  const lod = asteroid.mesh.userData.lod;
  // v0.72.4 — lazy LOD: build all tiers so the lobe-count comparison
  // across levels is meaningful (otherwise only the far level exists).
  asteroid.ensureAllLodLevels();
  const lobeCounts = [];
  for (let levelIdx = 0; levelIdx < 3; levelIdx++) {
    const levelObj = lod.levels[levelIdx].object;
    assert.ok(levelObj instanceof THREE.Group, 'LOD level for Rubble Pile should be a Group');

    // The group should contain 3..6 lobe meshes (Itokawa-style pile).
    const lobeMeshes = levelObj.children.filter(c => c instanceof THREE.Mesh);
    assert.ok(
      lobeMeshes.length >= 3 && lobeMeshes.length <= 6,
      `Rubble pile LOD level ${levelIdx} should have 3-6 lobes, got ${lobeMeshes.length}`,
    );
    lobeCounts.push(lobeMeshes.length);
  }
  // Deterministic pile layout: all LOD levels must show the SAME lobe
  // count (only mesh density changes with distance).
  assert.equal(
    new Set(lobeCounts).size, 1,
    `rubble pile lobe count should be identical across LOD levels, got ${lobeCounts.join(',')}`,
  );

  asteroid.dispose();
});

// ---------------------------------------------------------------------------
// v0.71.5 — Worley-crater helpers (research-backed: real impact
// craters are bowl-shaped depressions with raised rims — Bennu, Ryugu,
// Eros, Lutetia imagery). Deterministic placement + signed bowl/rim
// contribution, exported from src/entities/asteroid.js for testing.
// ---------------------------------------------------------------------------

test('placeCraterCenters: deterministic — same (ox,oy,oz) → same centers', () => {
  const a = placeCraterCenters(10, 20, 30, 4);
  const b = placeCraterCenters(10, 20, 30, 4);
  assert.deepEqual(a, b, 'same offsets must produce identical crater fields');
});

test('placeCraterCenters: different offsets → different fields', () => {
  const a = placeCraterCenters(10, 20, 30, 4);
  const b = placeCraterCenters(11, 20, 30, 4);
  assert.notDeepEqual(a, b, 'different offsets must produce different crater fields');
});

test('placeCraterCenters: centers are unit vectors with sane ranges', () => {
  for (const seed of [1, 99, 12345]) {
    const centers = placeCraterCenters(seed, seed * 2, seed * 3, 6);
    assert.equal(centers.length, 6, 'should place exactly the requested count');
    for (const c of centers) {
      const len = Math.hypot(c.x, c.y, c.z);
      assert.ok(Math.abs(len - 1) < 1e-9, `crater center not unit: ${len}`);
      assert.ok(c.angularRadius > 0 && c.angularRadius < Math.PI, 'angular radius in (0, PI)');
      assert.ok(c.depth > 0, 'depth positive');
      assert.ok(c.rim > 0, 'rim positive');
    }
  }
});

test('craterContribution: bowl dips negative at center, rim raises just outside the edge, zero far away', () => {
  const c = { x: 0, y: 0, z: 1, angularRadius: 0.5, depth: 1.0, rim: 0.4 };
  // Center (t=0): pure bowl depression, roughly -depth.
  const center = craterContribution({ x: 0, y: 0, z: 1 }, c);
  assert.ok(center < -0.9, `center should be a deep depression, got ${center}`);
  // Just outside the rim edge (t≈1.1): raised rim (positive).
  const rimAngle = 0.5 * 1.1;
  const rimDir = {
    x: Math.sin(rimAngle),
    y: 0,
    z: Math.cos(rimAngle),
  };
  const rim = craterContribution(rimDir, c);
  assert.ok(rim > 0, `rim should be raised, got ${rim}`);
  // Far away (t=2): no influence.
  const farAngle = 0.5 * 2.0;
  const farDir = { x: Math.sin(farAngle), y: 0, z: Math.cos(farAngle) };
  assert.equal(craterContribution(farDir, c), 0, 'far from crater → 0');
});

test('craterContribution: symmetric around the crater axis', () => {
  const c = { x: 0, y: 0, z: 1, angularRadius: 0.5, depth: 1.0, rim: 0.4 };
  const t = 0.7; // inside the bowl, off-center
  const angle = 0.5 * t;
  const a = craterContribution({ x: Math.sin(angle), y: 0, z: Math.cos(angle) }, c);
  const b = craterContribution({ x: -Math.sin(angle), y: 0, z: Math.cos(angle) }, c);
  assert.ok(Math.abs(a - b) < 1e-12, 'contribution should be symmetric about the crater axis');
});

test('Asteroid: split() halves the body (v0.84.0)', () => {
  const scene = new THREE.Scene();

  // A 20u body breaks into two 10u halves; the halves are real asteroids
  // of their own size tier, not a fixed "next" tier.
  const parent = createMockSpec(0, 0, 20);
  parent.shape = 'spinning_top';
  const asteroid0 = createAsteroidFromSpec({ spec: parent, scene });
  const children0 = asteroid0.split();
  assert.equal(children0.length, 2);
  for (const child of children0) {
    assert.equal(child.radius, 10, 'a half is exactly half the radius');
    assert.equal(child.size, 1, 'a 10u half is a MEDIUM body');
    assert.equal(child.shape, 'spinning_top', 'halves keep the parent archetype');
    assert.ok(child.id.startsWith(`${parent.id}-r`));
  }
  assert.notEqual(children0[0].id, children0[1].id);
  asteroid0.dispose();

  // Below the 2×-ship floor there is nothing to halve: the hit destroys it.
  for (const radius of [6, 9, 11.9]) {
    const a = createAsteroidFromSpec({ spec: createMockSpec(1, 2, radius), scene });
    assert.deepEqual(a.split(), [], `a ${radius}u body must not split`);
    a.dispose();
  }
  asteroid2Check(scene);
});

/**
 * Full chain: every hit halves, the chain stops at MIN_ASTEROID_RADIUS, and
 * no stage ever produces a child below the floor.
 */
function asteroid2Check(scene) {
  const chains = {
    30: [15, 7.5],
    18: [9],
    12: [6],
  };
  for (const [start, expected] of Object.entries(chains)) {
    let spec = createMockSpec(7, 0, Number(start));
    let radius = Number(start);
    const seen = [];
    for (;;) {
      const a = createAsteroidFromSpec({ spec, scene });
      const kids = a.split();
      a.dispose();
      if (kids.length === 0) break;
      assert.equal(kids.length, 2);
      radius /= 2;
      assert.ok(radius >= 6, `child radius ${radius} is below the 2x-ship floor`);
      assert.ok(Math.abs(kids[0].radius - radius) < 1e-9);
      seen.push(radius);
      spec = kids[0];
    }
    assert.deepEqual(seen, expected, `chain from ${start}u ends wrong`);
  }
}

// v0.68.0 -- the v0.67.x "split() children carry type='realistic'" test
// was removed: there is no `type` discriminator anymore. The pure
// factory contract is now: every asteroid goes through createAsteroidFromSpec;
// split children are just smaller specs that re-enter the same factory,
// which builds the textured-PBR mesh deterministically.

test('Asteroid: dispose() removes mesh from scene and disposes all geometries/materials', () => {
  const scene = new THREE.Scene();
  const spec = createMockSpec(2); // contact binary has the most sub-objects
  const asteroid = createAsteroidFromSpec({ spec, scene });

  assert.equal(scene.children.length, 1);
  asteroid.dispose();
  assert.equal(scene.children.length, 0);
});

// ---------------------------------------------------------------------------
// 3. Shadow flags (v0.68.0) — body meshes must cast + receive so the
// sun's DirectionalLight projects asteroid-on-asteroid shadows.
// The ground footprint receives but does not cast (a flat plane
// casting a shadow would be visually wrong — no shadow source above
// it). Tripwire test for the sun-light wiring.
// ---------------------------------------------------------------------------
test('Asteroid: body meshes have castShadow + receiveShadow enabled (sun lighting)', () => {
  const scene = new THREE.Scene();
  const spec = createMockSpec(0); // shapeType 0 (single-mesh LOD)
  const asteroid = createAsteroidFromSpec({ spec, scene });

  // Walk the LOD levels, every Mesh should cast+receive shadows.
  // v0.72.4 — lazy LOD: build all tiers first so the shadow flags are
  // verified on close + mid + far, not just the eager far mesh.
  asteroid.ensureAllLodLevels();
  const lod = asteroid.mesh.userData.lod;
  for (const level of lod.levels) {
    const obj = level.object;
    if (obj instanceof THREE.Mesh) {
      assert.equal(obj.castShadow, true, `body mesh should cast shadow at lod distance ${level.distance}`);
      assert.equal(obj.receiveShadow, true, `body mesh should receive shadow at lod distance ${level.distance}`);
    }
  }

  asteroid.dispose();
});

test('Asteroid: no debug ground plane in the entity (v0.71.6 photoreal cleanup)', () => {
  const scene = new THREE.Scene();
  const spec = createMockSpec(0);
  const asteroid = createAsteroidFromSpec({ spec, scene });

  // The group should contain ONLY the LOD — the v0.71.6 pass removed
  // the debug ground footprint (a floating semi-transparent plane +
  // fake sun shadow that broke the "asteroids float in empty space"
  // look). Tripwire: a PlaneGeometry reappearing means the debug
  // plane was re-added.
  const planes = [];
  asteroid.mesh.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.PlaneGeometry) {
      planes.push(obj);
    }
  });
  assert.equal(planes.length, 0, 'no PlaneGeometry should exist in the asteroid entity');

  asteroid.dispose();
});

// ---------------------------------------------------------------------------
// v0.71.6 — Boulder-layer helpers (research-backed: Bennu/Ryugu/
// Itokawa surfaces are covered in discrete rocks — the most
// distinguishing surface feature of a real asteroid). Positive mounds
// with steep-edge falloff, deterministic placement per (ox, oy, oz).
// ---------------------------------------------------------------------------

test('placeBoulderCenters: deterministic — same (ox,oy,oz) → same centers', () => {
  const a = placeBoulderCenters(10, 20, 30, 6);
  const b = placeBoulderCenters(10, 20, 30, 6);
  assert.deepEqual(a, b, 'same offsets must produce identical boulder fields');
});

test('placeBoulderCenters: different offsets → different fields', () => {
  const a = placeBoulderCenters(10, 20, 30, 6);
  const b = placeBoulderCenters(11, 20, 30, 6);
  assert.notDeepEqual(a, b, 'different offsets must produce different boulder fields');
});

test('placeBoulderCenters: centers are unit vectors with sane ranges', () => {
  for (const seed of [1, 99, 12345]) {
    const centers = placeBoulderCenters(seed, seed * 2, seed * 3, 6);
    assert.equal(centers.length, 6, 'should place exactly the requested count');
    for (const b of centers) {
      const len = Math.hypot(b.x, b.y, b.z);
      assert.ok(Math.abs(len - 1) < 1e-9, `boulder center not unit: ${len}`);
      assert.ok(b.angularRadius > 0 && b.angularRadius < Math.PI, 'angular radius in (0, PI)');
      assert.ok(b.height > 0, 'height positive');
      assert.ok(b.sharpness >= 1, 'sharpness >= 1 (rock profile, not smooth hill)');
    }
  }
});

test('boulderContribution: positive-only mound, zero outside the rock edge', () => {
  const b = { x: 0, y: 0, z: 1, angularRadius: 0.2, height: 1.0, sharpness: 2.0 };
  // Dead center: full height.
  const center = boulderContribution({ x: 0, y: 0, z: 1 }, b);
  assert.equal(center, 1.0, 'center of the rock = full height');
  // Halfway to the edge: positive but less than height.
  const midAngle = 0.2 * 0.5;
  const mid = boulderContribution(
    { x: Math.sin(midAngle), y: 0, z: Math.cos(midAngle) },
    b,
  );
  assert.ok(mid > 0 && mid < 1, `mid should be in (0, 1), got ${mid}`);
  // At the edge (t=1): exactly 0 (steep base — no smooth skirt).
  const edge = boulderContribution({ x: Math.sin(0.2), y: 0, z: Math.cos(0.2) }, b);
  assert.equal(edge, 0, 'rock edge should return exactly 0');
  // Outside the edge: 0.
  const far = boulderContribution({ x: 0, y: 1, z: 0 }, b);
  assert.equal(far, 0, 'far from the rock → 0');
  // Never negative anywhere.
  assert.ok(center >= 0 && mid >= 0 && edge >= 0 && far >= 0, 'boulder contribution must never be negative');
});

test('Asteroid: boulder layer actually displaces geometry outward (v0.71.6 integration)', () => {
  // Tripwire against a silently no-op boulder layer: an asteroid with
  // boulders must push vertices OUT past the base icosphere radius.
  // Compare max vertex radius of the high-LOD mesh (detail 4) against
  // the nominal spec radius — the craggy shape (shapeType 4) gets the
  // densest boulder field (8) so it's the strongest signal.
  const scene = new THREE.Scene();
  const spec = { ...createMockSpec(4), shape: 'craggy_rock', radius: 8 };
  const asteroid = createAsteroidFromSpec({ spec, scene });
  // v0.72.4 — lazy LOD: build all tiers; levels[0] is then the CLOSE
  // tier (detail 12, the densest boulder sampling).
  asteroid.ensureAllLodLevels();
  const high = asteroid.mesh.userData.lod.levels[0].object;

  let maxR = 0;
  high.traverse((m) => {
    if (!(m instanceof THREE.Mesh)) return;
    const pos = m.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      maxR = Math.max(maxR, Math.hypot(pos.getX(i), pos.getY(i), pos.getZ(i)));
    }
  });

  // Base radius 8 + up to 0.55×8 displacement + up to 0.45×8 boulder
  // cap → maxR must clearly exceed the bare icosphere (8) by a
  // boulder-sized margin.
  assert.ok(maxR > 8 * 1.3, `boulders should push the silhouette out, maxR=${maxR.toFixed(2)} (expected > 10.4)`);
  asteroid.dispose();
});

test('Asteroid: craters pull the surface below the base radius (v0.71.6 integration)', () => {
  // Companion check: the cratered potato (shapeType 1, 'crater' noise)
  // must have vertices BELOW the base radius — real impact bowls are
  // depressions, not just flat stains. The close-tier capsule (v0.72.5
  // segments 16/32/24 ≈ 1058 unique verts) samples the crater field
  // densely, so the deepest bowl point is almost always captured;
  // minR ≈ 0.77× radius in practice. Threshold 0.85× is robust
  // against that sampling while still proving the carve pulls the
  // surface in.
  const scene = new THREE.Scene();
  const spec = { ...createMockSpec(1), shape: 'cratered_potato', radius: 8 };
  const asteroid = createAsteroidFromSpec({ spec, scene });
  // v0.72.4 — lazy LOD: build all tiers; levels[0] is then the CLOSE
  // tier (the densest capsule sampling of the crater field).
  asteroid.ensureAllLodLevels();
  const high = asteroid.mesh.userData.lod.levels[0].object;

  let minR = Infinity;
  high.traverse((m) => {
    if (!(m instanceof THREE.Mesh)) return;
    const pos = m.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      minR = Math.min(minR, Math.hypot(pos.getX(i), pos.getY(i), pos.getZ(i)));
    }
  });

  assert.ok(minR < 8 * 0.85, `craters should carve below the base radius, minR=${minR.toFixed(2)} (expected < 6.8)`);
  asteroid.dispose();
});

test('boulderContribution: sharpness steepens the falloff (rock vs hill)', () => {
  const b = { x: 0, y: 0, z: 1, angularRadius: 0.2, height: 1.0 };
  const t = 0.7; // 70% of the way to the edge
  const angle = 0.2 * t;
  const dir = { x: Math.sin(angle), y: 0, z: Math.cos(angle) };
  const soft = boulderContribution(dir, { ...b, sharpness: 1.5 });
  const hard = boulderContribution(dir, { ...b, sharpness: 4.0 });
  // At t=0.7, (1-t²)=0.51; 0.51^1.5 ≈ 0.36 vs 0.51^4 ≈ 0.068.
  assert.ok(hard < soft, `sharpness 4 should fall off faster than 1.5 (${hard} vs ${soft})`);
});

test('v0.97.0 — giant body: one-hit destroy, opaque fogged material, no opacity/scale fade', () => {
  const scene = new THREE.Scene();
  const radius = 500;
  const spec = {
    id: 'g-6-0-0',
    shape: 'craggy_rock',
    position: { x: 0, y: 0, z: 0 },
    radius,
    size: 3,
    axis: { x: 0, y: 1, z: 0 },
    spin: 0.05,
    velocity: { x: 0, y: 0, z: 0 },
    seed: 77,
    giant: true,
  };
  const body = createAsteroidFromSpec({ spec, scene });
  assert.deepEqual(body.split(), [], 'a giant is destroyed by one hit');
  let mat = null;
  body.mesh.traverse((o) => { if (o.isMesh && !mat) mat = o.material; });
  assert.ok(mat, 'giant has a mesh material');
  assert.notEqual(mat.fog, false, 'giant uses the normal scene fog');
  assert.notEqual(mat.transparent, true, 'giant is opaque');
  assert.equal(body.mesh.userData.giantMaterial, undefined, 'no per-entity giant material');
  const base = body.mesh.scale.clone();
  const camAt = (d) => {
    const c = new THREE.PerspectiveCamera();
    c.position.set(d, 0, 0);
    return c;
  };

  for (const d of [2 * radius, 5 * radius, 10 * radius, 20 * radius]) {
    body.update(0.016, camAt(d));
    assert.equal(body.mesh.visible, true, `giant stays visible at ${d / radius}R (fog handles the stream edge)`);
    assert.equal(mat.opacity, 1, 'opacity is never faded');
    for (let i = 0; i < 3; i++) {
      assert.equal(body.mesh.scale.getComponent(i), base.getComponent(i), 'giant is never shrunk by the small-rock fade');
    }
  }
  // A per-entity (owned) material is still released on dispose().
  let disposedOwned = false;
  body.mesh.userData.ownedMaterial = { dispose() { disposedOwned = true; } };
  body.dispose();
  assert.equal(disposedOwned, true, 'dispose() releases the owned material');
});

// v0.93.0 — the bullet narrow-phase tests the visible mesh along the camera
// ray, so a rim shot outside the play-plane sphere still hits.
test('v0.93.0 — hitTestBulletPath hits a mesh triangle projected outside the sphere, misses far away', () => {
  const scene = new THREE.Scene();
  const spec = {
    id: 'rim-0',
    position: { x: 0, y: 0, z: 0 },
    radius: 20,
    size: 2,
    axis: { x: 0, y: 1, z: 0 },
    spin: 0.2,
    velocity: { x: 0, y: 0, z: 0 },
    seed: 12345,
    shape: 'craggy_rock',
  };
  const body = createAsteroidFromSpec({ spec, scene });
  const camPos = new THREE.Vector3(0, 7, 30);
  const camera = new THREE.PerspectiveCamera();
  camera.position.copy(camPos);
  body.update(0.016, camera);
  body.mesh.updateMatrixWorld(true);
  assert.ok(body.getHitRadius() >= spec.radius, 'hit radius covers the mesh');

  // Find a visible triangle whose centroid projects from the camera onto
  // the play plane OUTSIDE the sphere's cross-section (r = 20).
  const lod = body.mesh.userData.lod;
  let levelObj = lod.levels[lod.getCurrentLevel()].object;
  let testMesh = null;
  if (levelObj.isMesh) testMesh = levelObj;
  else levelObj.traverse((o) => { if (!testMesh && o.isMesh) testMesh = o; });
  assert.ok(testMesh, 'active LOD has a mesh');
  const pos = testMesh.geometry.attributes.position;
  const index = testMesh.geometry.index;
  const triCount = Math.floor((index ? index.count : pos.count) / 3);
  const centroid = new THREE.Vector3();
  const v = new THREE.Vector3();
  let rimPoint = null;
  for (let t = 0; t < triCount && !rimPoint; t++) {
    centroid.set(0, 0, 0);
    for (let k = 0; k < 3; k++) {
      const vi = index ? index.getX(t * 3 + k) : t * 3 + k;
      v.set(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
      testMesh.localToWorld(v);
      centroid.add(v);
    }
    centroid.multiplyScalar(1 / 3);
    if (centroid.y <= 0.2 || centroid.y >= camPos.y - 0.3) continue;
    const k = camPos.y / (camPos.y - centroid.y);
    const qx = camPos.x + k * (centroid.x - camPos.x);
    const qz = camPos.z + k * (centroid.z - camPos.z);
    if (Math.hypot(qx, qz) > spec.radius * 1.02) {
      rimPoint = { x: qx, z: qz };
    }
  }
  assert.ok(rimPoint, 'found a triangle that projects outside the sphere');
  // The old sphere test would reject this point (outside the plane circle),
  // but the ray from the camera goes through the mesh → hit.
  assert.ok(Math.hypot(rimPoint.x, rimPoint.z) > spec.radius);
  assert.equal(
    body.hitTestBulletPath(camPos.x, camPos.y, camPos.z, rimPoint.x, 0, rimPoint.z, rimPoint.x, 0, rimPoint.z),
    true,
    'rim shot through the mesh counts as a hit',
  );
  // A short swept segment around that point also hits.
  assert.equal(
    body.hitTestBulletPath(camPos.x, camPos.y, camPos.z, rimPoint.x, 0, rimPoint.z + 0.5, rimPoint.x, 0, rimPoint.z - 0.5),
    true,
    'swept rim shot counts as a hit',
  );
  // A bullet nowhere near the asteroid misses.
  assert.equal(body.hitTestBulletPath(camPos.x, camPos.y, camPos.z, 500, 0, 500, 500, 0, 500), false);
  body.dispose();
});
