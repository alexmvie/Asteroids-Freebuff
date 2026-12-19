import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createShowcase, orbitCameraPosition, collectMaterials } from '../src/systems/showcase.js';
import { createStarfield } from '../src/systems/starfield.js';
import { createNebulaBackground } from '../src/systems/nebula-background.js';
import { createSpaceLighting } from '../src/systems/space-lighting.js';

// ---------------------------------------------------------------------------
// v0.72.0 — Object-Viewer showcase mode tests.
//
// The showcase reuses the game's EXACT rendering setup (same scene /
// camera / lights / nebula / shadow map) but runs no game logic. These
// tests pin the catalogue contract (every 3D object the game can
// produce is present, in a stable order) and the isolation contract
// (activating hides non-showcase meshes, deactivating restores the
// original visibility flags — DEMO-state rules survive the round trip).
// ---------------------------------------------------------------------------

function makeHarness() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 20000);
  const nebula = { update: () => {} };
  const updateLighting = () => {};
  // A fake "game mesh" that should be hidden while the showcase is
  // active (mimics an asteroid/field entity) + one that must survive
  // (mimics starfield / nebula / sun with userData.showcaseKeep).
  const gameMesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial(),
  );
  gameMesh.name = 'game-asteroid';
  const keepMesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial(),
  );
  keepMesh.userData.showcaseKeep = true;
  scene.add(gameMesh);
  scene.add(keepMesh);

  const showcase = createShowcase({ scene, camera, nebula, updateLighting });
  return { scene, camera, showcase, gameMesh, keepMesh };
}

test('Asset Viewer: catalogue has all 24 game objects in stable order', () => {
  const { showcase } = makeHarness();
  assert.equal(showcase.getCount(), 24);

  const labels = [];
  showcase.activate();
  for (let i = 0; i < showcase.getCount(); i++) {
    showcase.setIndex(i);
    labels.push(showcase.getLabel());
  }
  showcase.deactivate();

  // v0.90.0 — grouped for the asset list: 3 ships (player + 2 recoloured
  // pirate hulls), 8 procedural asteroid shapes (texture 1), 6 Blender-
  // baked asteroids, 6 power-ups.
  assert.equal(labels[0], 'Player Ship · Skyfighter');
  assert.equal(labels[1], 'Pirate Ship · Crimson Raider');
  assert.equal(labels[2], 'Pirate Ship · Violet Marauder');
  assert.equal(labels[3], 'Asteroid · Spinning Top (Bennu/Ryugu) · Texture 1/5');
  assert.equal(labels[4], 'Asteroid · Cratered Potato · Texture 1/5');
  assert.equal(labels[5], 'Asteroid · Rubble Pile (Itokawa) · Texture 1/5');
  assert.equal(labels[6], 'Asteroid · Elongated Potato (Eros) · Texture 1/5');
  assert.equal(labels[7], 'Asteroid · Craggy Rock · Texture 1/5');
  assert.equal(labels[8], 'Asteroid · Comet Nucleus (67P) · Texture 1/5');
  assert.equal(labels[9], 'Asteroid · Contact Binary (Toutatis) · Texture 1/5');
  assert.equal(labels[10], 'Asteroid · Dwarf Planet (Ceres) · Texture 1/5');
  assert.equal(labels[11], 'Blender · Moon Potato (LOLA DEM)');
  assert.equal(labels[12], 'Blender · Spinning Top (Bennu/Ryugu)');
  assert.equal(labels[13], 'Blender · Cratered Potato');
  assert.equal(labels[14], 'Blender · Rubble Pile (Itokawa)');
  assert.equal(labels[15], 'Blender · Elongated Potato (Eros)');
  assert.equal(labels[16], 'Blender · Craggy Rock');
  assert.equal(labels[17], 'Power-up · SHIELD');
  assert.equal(labels[18], 'Power-up · SPEED');
  assert.equal(labels[19], 'Power-up · ENERGY');
  assert.equal(labels[20], 'Power-up · CREDITS');
  assert.equal(labels[21], 'Power-up · HULL');
  assert.equal(labels[22], 'Power-up · WEAPON');
  // v0.91.0 — the station is appended after the power-ups.
  assert.equal(labels[23], 'Station · Kestrel Deep (hangar + habitat ring)');
});

test('Asset Viewer: getEntries exposes categories + kinds for the sidebar', () => {
  const { showcase } = makeHarness();
  const entries = showcase.getEntries();
  assert.equal(entries.length, 24);
  assert.deepEqual(entries.map((e) => e.index), entries.map((_, i) => i));
  assert.equal(entries[0].category, 'Ships');
  assert.equal(entries[0].kind, 'ship');
  assert.deepEqual(entries.filter((e) => e.category === 'Ships').map((e) => e.label), [
    'Player Ship · Skyfighter',
    'Pirate Ship · Crimson Raider',
    'Pirate Ship · Violet Marauder',
  ]);
  assert.equal(entries.filter((e) => e.category === 'Asteroids').length, 8);
  assert.equal(entries.filter((e) => e.category === 'Baked Asteroids').length, 6);
  assert.equal(entries.filter((e) => e.category === 'Power-ups').length, 6);
  assert.equal(entries.filter((e) => e.category === 'Station').length, 1);
  assert.equal(entries[23].kind, 'station');
});

test('Asset Viewer: ship GLBs (player + both pirate variants) exist and are valid glTF 2 binaries', () => {
  const ships = [
    'public/models/skyfighter.glb',
    'public/models/pirate-raider.glb',
    'public/models/pirate-vulture.glb',
  ];
  for (const path of ships) {
    assert.ok(existsSync(path), `expected ship model at ${path}`);
    const buf = readFileSync(path);
    assert.deepEqual([...buf.subarray(0, 4)], [0x67, 0x6c, 0x54, 0x46], `${path}: GLB magic`);
    assert.deepEqual([...buf.subarray(4, 8)], [2, 0, 0, 0], `${path}: GLB version 2`);
  }
  // Pirate variants are recoloured/downscaled copies — they must stay light.
  for (const path of ships.slice(1)) {
    const bytes = readFileSync(path).length;
    assert.ok(bytes < 2 * 1024 * 1024, `${path}: ${bytes} bytes (expected < 2 MB)`);
  }
});

test('Showcase: Blender-baked entry builds a showcaseEntry-tagged wrapper without throwing (v0.73.4)', () => {
  // Node env: the GLB loader resolves null (no browser fetch), so the
  // wrapper stays an empty group — but the entry must build cleanly,
  // frame at the same distance as the procedural asteroids, and expose
  // the expected label. The browser path (swap-in of the GLB) is
  // verified separately in the dev server.
  const { showcase } = makeHarness();
  assert.doesNotThrow(() => showcase.activate());
  showcase.setIndex(11);
  assert.equal(showcase.getLabel(), 'Blender · Moon Potato (LOLA DEM)');
  assert.doesNotThrow(() => showcase.update(0.016));
  showcase.setIndex(12);
  assert.equal(showcase.getLabel(), 'Blender · Spinning Top (Bennu/Ryugu)');
  assert.doesNotThrow(() => showcase.update(0.016));
  showcase.setIndex(16);
  assert.equal(showcase.getLabel(), 'Blender · Craggy Rock');
  assert.doesNotThrow(() => showcase.update(0.016));
  showcase.deactivate();
});

test('Showcase: all 6 Blender-baked GLBs exist in public/models with a valid glTF magic (v0.73.4)', () => {
  // Regression guard (same convention as the texture tests): every
  // committed Blender bake must stay a valid binary glTF 2.0 — a
  // re-bake that fails to export (or a rename) trips this immediately.
  const paths = [
    'public/models/asteroid-moon-potato.glb', // v0.73.8 — LOLA DEM potato
    'public/models/asteroid-spinning_top-42.glb',
    'public/models/asteroid-cratered_potato-42.glb',
    'public/models/asteroid-rubble_pile-42.glb',
    'public/models/asteroid-elongated_potato-42.glb',
    'public/models/asteroid-42.glb',
  ];
  for (const path of paths) {
    assert.ok(existsSync(path), `expected Blender bake at ${path}`);
    const head = readFileSync(path).subarray(0, 4);
    assert.deepEqual([...head], [0x67, 0x6c, 0x54, 0x46], `${path}: GLB magic must be "glTF"`);
    const version = readFileSync(path).subarray(4, 8);
    assert.deepEqual([...version], [2, 0, 0, 0], `${path}: GLB must be version 2`);
  }
});

test('Showcase: asteroid texture navigation cycles 1..5', () => {
  const { showcase } = makeHarness();
  showcase.activate();
  showcase.setIndex(3);
  assert.ok(showcase.getLabel().includes('Texture 1/5'));

  showcase.texNext();
  assert.ok(showcase.getLabel().includes('Texture 2/5'));
  showcase.texNext();
  showcase.texNext();
  showcase.texNext();
  assert.ok(showcase.getLabel().includes('Texture 5/5'));
  showcase.texNext();
  assert.ok(showcase.getLabel().includes('Texture 1/5'), 'texNext wraps 5->1');
  showcase.texPrev();
  assert.ok(showcase.getLabel().includes('Texture 5/5'), 'texPrev wraps 1->5');

  // Texture navigation is a no-op for non-asteroid entries.
  showcase.setIndex(0); // player ship
  showcase.texNext();
  assert.equal(showcase.getLabel(), 'Player Ship · Skyfighter');
  showcase.deactivate();
});

test('Showcase: activate hides game meshes, deactivate restores visibility', () => {
  const { showcase, gameMesh, keepMesh } = makeHarness();
  gameMesh.visible = true;
  keepMesh.visible = true;

  showcase.activate();
  assert.equal(gameMesh.visible, false, 'game mesh hidden while showcase active');
  assert.equal(keepMesh.visible, true, 'showcaseKeep mesh (starfield/sun) stays visible');

  showcase.deactivate();
  assert.equal(gameMesh.visible, true, 'game mesh restored after deactivate');
  assert.equal(keepMesh.visible, true);
});

test('Showcase: pre-existing hidden game meshes stay hidden after round trip', () => {
  const { showcase, gameMesh } = makeHarness();
  // Simulate DEMO-state rule: player ship is hidden at boot. The
  // showcase must preserve that exact flag, not blindly set true.
  gameMesh.visible = false;

  showcase.activate();
  assert.equal(gameMesh.visible, false);
  showcase.deactivate();
  assert.equal(gameMesh.visible, false, 'original hidden flag preserved');
});

test('Showcase: activate/deactivate without camera/nebula does not throw', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const showcase = createShowcase({ scene, camera });
  assert.doesNotThrow(() => showcase.activate());
  assert.equal(showcase.isActive(), true);
  assert.doesNotThrow(() => showcase.update(0.016));
  assert.doesNotThrow(() => showcase.deactivate());
  assert.equal(showcase.isActive(), false);
});

// ---------------------------------------------------------------------------
// v0.72.3 — Orbit camera + body-class + view-toggle contracts.
// ---------------------------------------------------------------------------

test('Showcase orbit: orbitCameraPosition math (pure helper)', () => {
  // theta = 0 → camera on +Z axis at distance dist.
  const p0 = orbitCameraPosition(0, 0, 10);
  assert.deepEqual(p0, { x: 0, y: 0, z: 10 });
  // theta = PI/2 → camera on +X axis.
  const p90 = orbitCameraPosition(Math.PI / 2, 0, 10);
  assert.ok(Math.abs(p90.x - 10) < 1e-9 && Math.abs(p90.z) < 1e-9, 'azimuth rotates around Y');
  // phi = PI/2 → camera straight above (top-down).
  const top = orbitCameraPosition(0, Math.PI / 2, 10);
  assert.ok(Math.abs(top.y - 10) < 1e-9 && Math.abs(top.z) < 1e-9, 'elevation lifts the camera');
  // Radius is preserved in all directions.
  const r = (p) => Math.hypot(p.x, p.y, p.z);
  assert.ok(Math.abs(r(p0) - 10) < 1e-9);
  assert.ok(Math.abs(r(orbitCameraPosition(1.3, 0.7, 24)) - 24) < 1e-9);
  // Target offset shifts the orbit center.
  const off = orbitCameraPosition(0, 0, 10, { x: 5, y: 0, z: 0 });
  assert.deepEqual(off, { x: 5, y: 0, z: 10 });
});

test('Showcase orbit: selecting an object frames the camera at the entry distance', () => {
  const { showcase, camera } = makeHarness();
  showcase.activate();
  showcase.setResetOrbitOnSwitch(true);
  showcase.setIndex(3); // spinning top: dist 24, height 5
  const d = Math.hypot(camera.position.x, camera.position.y, camera.position.z);
  assert.ok(Math.abs(d - 24) < 0.01, `camera at entry dist (got ${d})`);
  assert.ok(camera.position.y > 3 && camera.position.y < 7, `camera lifted (y=${camera.position.y})`);
  showcase.deactivate();
});

test('Showcase: camera reset-on-switch toggle (v0.73.5) — default OFF keeps the camera across switches', () => {
  const { showcase, camera } = makeHarness();
  showcase.activate();
  // justActivated forces the first object's default framing regardless
  // of the toggle.
  assert.equal(showcase.getResetOrbitOnSwitch(), false, 'default OFF');
  showcase.setIndex(3); // asteroid: dist 24 — first framing uses entry 0 (ship, dist 12)
  const d0 = Math.hypot(camera.position.x, camera.position.y, camera.position.z);
  assert.ok(Math.abs(d0 - 12) < 0.01, `first object framed at dist 12 (got ${d0})`);
  // Switch to a power-up (dist 7): with reset OFF the camera stays put.
  showcase.setIndex(17);
  const d1 = Math.hypot(camera.position.x, camera.position.y, camera.position.z);
  assert.ok(Math.abs(d1 - d0) < 0.01, `camera kept across switch (${d0.toFixed(2)} -> ${d1.toFixed(2)})`);
  showcase.deactivate();
});

test('Showcase: camera reset-on-switch toggle (v0.73.5) — ON re-frames immediately + on every switch', () => {
  const { showcase, camera } = makeHarness();
  showcase.activate();
  showcase.setIndex(17); // power-up: dist 7 (reset ON re-frames current object)
  showcase.setResetOrbitOnSwitch(true);
  assert.equal(showcase.getResetOrbitOnSwitch(), true);
  const d = Math.hypot(camera.position.x, camera.position.y, camera.position.z);
  assert.ok(Math.abs(d - 7) < 0.01, `toggle ON re-frames current object at dist 7 (got ${d})`);
  // Switch back to an asteroid (dist 24): reset ON re-frames again.
  showcase.setIndex(3);
  const d2 = Math.hypot(camera.position.x, camera.position.y, camera.position.z);
  assert.ok(Math.abs(d2 - 24) < 0.01, `reset ON re-frames on switch at dist 24 (got ${d2})`);
  showcase.deactivate();
});

test('Showcase: getCurrentMaterials returns the current object\'s unique materials (v0.73.5)', () => {
  const { showcase } = makeHarness();
  showcase.activate();
  showcase.setIndex(3); // asteroid
  const mats = showcase.getCurrentMaterials();
  assert.ok(Array.isArray(mats));
  assert.ok(mats.length >= 1, 'asteroid has at least one material');
  assert.ok(mats.every((m) => m && typeof m === 'object'), 'entries are material objects');
  // No duplicates by reference.
  assert.equal(new Set(mats).size, mats.length, 'materials de-duplicated');
  showcase.setIndex(0); // player ship (multi-material)
  const shipMats = showcase.getCurrentMaterials();
  assert.ok(shipMats.length >= 1, 'ship has materials');
  showcase.deactivate();
});

test('Showcase: collectMaterials de-duplicates shared + collects array materials', () => {
  const shared = new THREE.MeshStandardMaterial();
  const a = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), shared);
  const b = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), shared);
  const group = new THREE.Group();
  group.add(a);
  group.add(b);
  assert.equal(collectMaterials(group, []).length, 1, 'shared material collected once');

  const c = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [
    new THREE.MeshBasicMaterial(),
    new THREE.MeshStandardMaterial(),
  ]);
  const group2 = new THREE.Group();
  group2.add(c);
  assert.equal(collectMaterials(group2, []).length, 2, 'array materials each collected');
  assert.equal(collectMaterials(null, []).length, 0, 'null root yields empty');
});

test('Showcase: activate adds / deactivate removes the body showcase-active class', () => {
  const adds = [];
  const removes = [];
  const fakeBody = {
    classList: { add: (c) => adds.push(c), remove: (c) => removes.push(c) },
    appendChild: () => {},
  };
  const realDoc = globalThis.document;
  globalThis.document = {
    body: fakeBody,
    // No canvas → orbit controls skip their listeners; no overlay DOM.
    querySelector: () => null,
    createElement: () => ({
      className: '', style: {}, innerHTML: '', textContent: '',
      querySelector: () => null, appendChild: () => {},
    }),
  };
  try {
    const { showcase } = makeHarness();
    showcase.activate();
    assert.ok(adds.includes('showcase-active'), 'body tagged on activate');
    showcase.deactivate();
    assert.ok(removes.includes('showcase-active'), 'body untagged on deactivate');
  } finally {
    globalThis.document = realDoc;
  }
});

test('Showcase: requires scene and camera', () => {
  // Note: the throw message uses backticks around `scene`/`camera`, so
  // the regex must not anchor on plain words without the ticks.
  assert.throws(() => createShowcase({}), /`scene` and `camera` are required/);
  assert.throws(() => createShowcase({ scene: new THREE.Scene() }), /`scene` and `camera` are required/);
});

test('Showcase: deactivate after activate builds no lingering meshes in scene', () => {
  const { scene, showcase } = makeHarness();
  const before = scene.children.length;
  showcase.activate();
  showcase.setIndex(3); // build an asteroid
  showcase.deactivate();
  assert.equal(scene.children.length, before, 'showcase objects fully removed on deactivate');
});

// ---------------------------------------------------------------------------
// v0.72.1 — REAL backdrop objects carry the showcaseKeep contract.
//
// The isolation pass hides every non-tagged mesh/points/line while the
// showcase is active. The user asked for "exakt das selbe rendering
// setup" — so the deep-space backdrop (starfield, nebula, sun disc)
// must survive. The unit-level mechanism was already covered above
// with fake meshes; these tests pin the REAL production objects to the
// contract so a future refactor of starfield.js / nebula-background.js
// / space-lighting.js cannot silently drop the tag.
// ---------------------------------------------------------------------------

test('Showcase: starfield group + every Points layer is showcaseKeep-tagged', () => {
  const starfield = createStarfield();
  assert.equal(starfield.userData.showcaseKeep, true, 'starfield group tagged');
  let pointsCount = 0;
  starfield.traverse((o) => {
    if (o.isPoints) {
      pointsCount += 1;
      assert.equal(o.userData.showcaseKeep, true, 'starfield Points layer tagged');
    }
  });
  assert.ok(pointsCount >= 3, 'starfield has its 3 layer Points objects');
});

test('Showcase: nebula sphere is showcaseKeep-tagged', () => {
  const nebula = createNebulaBackground({ imageUrl: '/bgnebula/bgnebula-2.png' });
  assert.equal(nebula.mesh.userData.showcaseKeep, true, 'nebula mesh tagged');
});

test('Showcase: sun mesh + corona are showcaseKeep-tagged', () => {
  const lighting = createSpaceLighting();
  assert.equal(lighting.sunMesh.userData.showcaseKeep, true, 'sun mesh tagged');
  assert.equal(lighting.coronaMesh.userData.showcaseKeep, true, 'corona mesh tagged');
});
