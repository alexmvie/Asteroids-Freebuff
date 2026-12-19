import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import {
  MODEL_SHAPES,
  MODEL_LOD_DISTANCES,
  lodDistancesFor,
  hashAsteroidSeed,
  parseAsteroidModelScene,
  pickAsteroidVariant,
  buildAsteroidFromLibrary,
  getAsteroidModelLibrary,
} from '../src/entities/asteroid-models.js';
import { createAsteroidFromSpec } from '../src/entities/asteroid.js';

// ---------------------------------------------------------------------------
// 1. The baked library ships valid GLBs with 3 variants x 3 LODs each.
// ---------------------------------------------------------------------------
const MODEL_DIR = 'public/models/asteroids';
const GLB_MAGIC = [0x67, 0x6c, 0x54, 0x46]; // "glTF"
const MANIFEST = JSON.parse(readFileSync(`${MODEL_DIR}/manifest.json`, 'utf8'));

function readGlbJson(path) {
  const buf = readFileSync(path);
  const jsonLen = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
}

for (const shape of MODEL_SHAPES) {
  const path = `${MODEL_DIR}/asteroid-${shape}.glb`;

  test(`Asteroid model ${shape}: GLB exists and is non-trivial`, () => {
    assert.ok(existsSync(path), `missing ${path}`);
    // v0.83.0 — WebP textures + quantized geometry: the smallest archetype is
    // ~180 KB, so the floor is 120 KB (a truncated file lands far below it).
    assert.ok(statSync(path).size > 120_000, `${path} is suspiciously small`);
    const buf = readFileSync(path);
    for (let i = 0; i < GLB_MAGIC.length; i++) {
      assert.equal(buf[i], GLB_MAGIC[i], `GLB magic byte ${i} mismatch`);
    }
  });

  test(`Asteroid model ${shape}: 3 variants x LODs + per-variant texture`, () => {
    const json = readGlbJson(path);
    const names = (json.nodes ?? []).map((n) => n.name);
    // Every archetype ships the three base tiers; the NEAR tier (l3) is only
    // added where the source model is detailed enough to fill it (Bennu's OLA
    // model, Phobos, Vesta) — see manifest.lods.
    const levels = (MANIFEST.archetypes.find((a) => a.shape === shape)?.lods ?? [280, 1100, 4000]).length;
    assert.ok(levels >= 3, `${shape}: want >= 3 LOD tiers, manifest says ${levels}`);
    for (let v = 0; v < 3; v++) {
      for (let l = 0; l < levels; l++) {
        assert.ok(
          names.includes(`a_${shape}_v${v}_l${l}`),
          `${path} is missing node a_${shape}_v${v}_l${l}`,
        );
      }
      assert.ok(
        !names.includes(`a_${shape}_v${v}_l${levels}`),
        `${path} has node a_${shape}_v${v}_l${levels} beyond the manifest LOD count`,
      );
    }
    const images = json.images ?? [];
    const materials = json.materials ?? [];
    // v0.81.0 — every variant owns its albedo + normal map, so the texture
    // no longer repeats per variant and 3 material/image pairs must exist.
    assert.ok(materials.length >= 3, `${path} has ${materials.length} materials, want 3 (one per variant)`);
    assert.ok(images.length >= 6, `${path} has ${images.length} images, want >= 6 (3 albedo + 3 normal)`);
    const colourPerVariant = new Set(
      materials.map((m) => m.pbrMetallicRoughness?.baseColorTexture?.index),
    );
    assert.equal(colourPerVariant.size, 3, `${path}: variants share a base-colour texture`);
    const normalPerVariant = new Set(materials.map((m) => m.normalTexture?.index));
    assert.equal(normalPerVariant.size, 3, `${path}: variants share a normal map`);
  });
}

// ---------------------------------------------------------------------------
// 2. Deterministic selection helpers.
// ---------------------------------------------------------------------------
test('hashAsteroidSeed: deterministic, unsigned, and seed-sensitive', () => {
  assert.equal(hashAsteroidSeed(42), hashAsteroidSeed(42));
  assert.notEqual(hashAsteroidSeed(42), hashAsteroidSeed(43));
  for (const seed of [0, 1, -7, 123456789, 0x7fffffff]) {
    const h = hashAsteroidSeed(seed);
    assert.ok(Number.isInteger(h) && h >= 0 && h <= 0xffffffff, `bad hash ${h} for ${seed}`);
  }
});

test('parseAsteroidModelScene: groups meshes by variant + LOD, keeps per-variant material', () => {
  const root = new THREE.Group();
  const materials = [];
  for (let v = 0; v < 2; v++) {
    const mat = new THREE.MeshStandardMaterial();
    materials.push(mat);
    for (let l = 0; l < 4; l++) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      mesh.name = `a_test_v${v}_l${l}`;
      root.add(mesh);
    }
  }
  const parsed = parseAsteroidModelScene('test', root);
  assert.ok(parsed);
  assert.equal(parsed.shape, 'test');
  assert.equal(parsed.variants.length, 2);
  assert.equal(parsed.variants[0].lods.length, 4);
  assert.equal(parsed.variants[0].material, materials[0]);
  assert.equal(parsed.variants[1].material, materials[1]);
});

test('parseAsteroidModelScene: accepts the three-tier bake (no near tier)', () => {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial();
  for (let l = 0; l < 3; l++) {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    mesh.name = `a_test_v0_l${l}`;
    root.add(mesh);
  }
  const parsed = parseAsteroidModelScene('test', root);
  assert.equal(parsed.variants.length, 1);
  assert.equal(parsed.variants[0].lods.length, 3);
  assert.deepEqual(lodDistancesFor(3), [100, 30, 0]);
});

test('parseAsteroidModelScene: returns null when no baked meshes exist', () => {
  const root = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
  mesh.name = 'untitled';
  root.add(mesh);
  assert.equal(parseAsteroidModelScene('test', root), null);
});

// ---------------------------------------------------------------------------
// 3. Library-backed entity build.
// ---------------------------------------------------------------------------
function makeFakeLibrary(variants = 3, levels = 4) {
  const variantList = [];
  for (let v = 0; v < variants; v++) {
    const lods = [];
    for (let l = 0; l < levels; l++) lods.push(new THREE.BufferGeometry());
    variantList.push({ lods, material: new THREE.MeshStandardMaterial() });
  }
  return {
    archetypes: [{ shape: 'spinning_top', variants: variantList, material: new THREE.MeshStandardMaterial() }],
  };
}

test('pickAsteroidVariant: stable per seed, jitter bounded', () => {
  const lib = makeFakeLibrary();
  const a = pickAsteroidVariant(lib, { seed: 999 });
  const b = pickAsteroidVariant(lib, { seed: 999 });
  assert.equal(a.lods, b.lods);
  assert.equal(a.material, b.material); // per-variant material follows the variant
  assert.ok(a.jitter.sx > 0.8 && a.jitter.sx < 1.2);
  assert.ok(a.jitter.sy > 0.8 && a.jitter.sy < 1.2);
  assert.ok(a.jitter.tilt instanceof THREE.Quaternion);
});

test('v0.89.0: model scale never exceeds spec.radius (edge shots reach the rim)', () => {
  const lib = makeFakeLibrary();
  for (let seed = 0; seed < 400; seed++) {
    const spec = { seed, radius: 10 };
    const picked = pickAsteroidVariant(lib, spec);
    const axes = [picked.jitter.sx, picked.jitter.sy, picked.jitter.sz];
    assert.ok(
      Math.abs(Math.max(...axes) - 1) < 1e-9,
      `seed ${seed}: longest axis must be 1, got ${Math.max(...axes)}`,
    );
    for (const s of axes) assert.ok(s > 0 && s <= 1 + 1e-9, `seed ${seed}: axis ${s} > 1`);
    const group = buildAsteroidFromLibrary({ lib, spec });
    assert.ok(group.scale.x <= spec.radius + 1e-9);
    assert.ok(group.scale.y <= spec.radius + 1e-9);
    assert.ok(group.scale.z <= spec.radius + 1e-9);
  }
});

test('pickAsteroidVariant: honours spec.shape when the library has it', () => {
  const fakeVariant = () => ({
    lods: [new THREE.BufferGeometry(), new THREE.BufferGeometry(), new THREE.BufferGeometry()],
    material: new THREE.MeshStandardMaterial(),
  });
  const lib = {
    archetypes: [
      { shape: 'spinning_top', variants: [fakeVariant()], material: new THREE.MeshStandardMaterial() },
      { shape: 'craggy_rock', variants: [fakeVariant()], material: new THREE.MeshStandardMaterial() },
    ],
  };
  for (let seed = 0; seed < 20; seed++) {
    const picked = pickAsteroidVariant(lib, { seed, shape: 'craggy_rock' });
    assert.equal(picked.archetype.shape, 'craggy_rock');
  }
});

test('pickAsteroidVariant: null-safe for an empty library', () => {
  assert.equal(pickAsteroidVariant(null, { seed: 1 }), null);
  assert.equal(pickAsteroidVariant({ archetypes: [] }, { seed: 1 }), null);
});

test('buildAsteroidFromLibrary: 4 LOD levels, unit geometry scaled by radius', () => {
  const lib = makeFakeLibrary();
  const spec = { seed: 7, radius: 4, position: { x: 1, y: 0, z: 2 } };
  const group = buildAsteroidFromLibrary({ lib, spec });
  assert.ok(group);
  const lod = group.userData.lod;
  assert.ok(lod && lod.isLOD);
  assert.equal(lod.levels.length, 4);
  // three.js sorts levels by distance; the GLB order is far -> near.
  assert.deepEqual(lod.levels.map((l) => l.distance), [...MODEL_LOD_DISTANCES].sort((a, b) => a - b));
  // Every level uses the selected variant's own material.
  const wanted = pickAsteroidVariant(lib, spec).material;
  for (const level of lod.levels) assert.equal(level.object.material, wanted);
  // Unit-radius geometry: the parent scale carries the world size.
  assert.ok(Math.abs(group.scale.x - spec.radius) < spec.radius * 0.2);
  assert.ok(group.scale.x > 3 && group.scale.x < 5);
  assert.equal(group.userData.sharedAssets, true);
});

// ---------------------------------------------------------------------------
// 4. Fallback contract: without the library the procedural path still runs.
// ---------------------------------------------------------------------------
test('createAsteroidFromSpec: procedural fallback when no library is loaded', () => {
  assert.equal(getAsteroidModelLibrary(), null);
  const scene = new THREE.Scene();
  const spec = {
    id: 'm-0-0-1',
    position: { x: 0, y: 0, z: 0 },
    radius: 5,
    size: 0,
    axis: { x: 0, y: 1, z: 0 },
    spin: 0.5,
    velocity: { x: 0, y: 0, z: 0 },
    seed: 12345,
  };
  const asteroid = createAsteroidFromSpec({ spec, scene });
  assert.equal(asteroid.mesh.userData.sharedAssets, undefined);
  assert.ok(asteroid.mesh.userData.lod);
  asteroid.dispose();
});
