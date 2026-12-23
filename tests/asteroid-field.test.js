/**
 * v0.92.0 — asteroid-field giant streaming + entity ownership.
 * Runs in Node (no DOM): Three.js objects are pure JS, so the streaming layer
 * can be exercised directly with a real Scene + camera.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createAsteroidField } from '../src/systems/asteroid-field.js';
import { INITIAL_SYSTEM_SEED } from '../src/world/index.js';

const isGiant = (e) => !!(e.spec && (e.spec.giant || e.spec.radius > 300));

function makeCamera(x = 0, y = 12, z = 12) {
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(x, y, z);
  return cam;
}

test('v0.92.0 — field streams giants next to the chunk field, unique ids, no duplicates', () => {
  const scene = new THREE.Scene();
  const field = createAsteroidField({ scene, systemSeed: INITIAL_SYSTEM_SEED });
  const camera = makeCamera();

  field.update({ x: 0, y: 0, z: 0 }, 0.016, camera);
  const entities = field.getEntities();
  const giants = entities.filter(isGiant);
  const chunks = entities.filter((e) => !isGiant(e));
  assert.ok(chunks.length > 100, `expected the chunk field, got ${chunks.length}`);
  assert.ok(giants.length >= 1, 'giants are streamed around the origin');
  assert.ok(giants.some((g) => g.spec.giant === true), 'streamed giants carry the giant flag');
  assert.ok(giants.some((g) => g.spec.radius > 14000), 'the 100x giant is streamed at the origin');
  const ids = new Set(entities.map((e) => e.spec.id));
  assert.equal(ids.size, entities.length, 'entity ids are unique');
  for (const g of giants) assert.equal(g.mesh.parent, scene, 'giant mesh is in the scene');

  // A second update without movement must not duplicate giants.
  field.update({ x: 0, y: 0, z: 0 }, 0.016, camera);
  assert.equal(field.getEntities().filter(isGiant).length, giants.length);

  field.clearAll();
  assert.equal(field.getEntities().length, 0);
});

test('v0.92.0 — removeEntity: destroyed giant does not respawn, is disposed once, clearAll resets it', () => {
  const scene = new THREE.Scene();
  const field = createAsteroidField({ scene, systemSeed: INITIAL_SYSTEM_SEED });
  const camera = makeCamera();

  field.update({ x: 0, y: 0, z: 0 }, 0.016, camera);
  const entities = field.getEntities();
  const giants = entities.filter(isGiant);
  assert.ok(giants.length >= 2);
  const victim = giants[0];
  const victimId = victim.spec.id;
  const initialGiantCount = giants.length;
  const initialCount = entities.length;

  let disposeCalls = 0;
  const realDispose = victim.dispose.bind(victim);
  victim.dispose = () => {
    disposeCalls++;
    realDispose();
  };

  field.removeEntity(victim);
  assert.equal(disposeCalls, 1, 'removeEntity disposes the entity once');
  assert.equal(field.getEntities().length, initialCount - 1);
  assert.equal(field.getEntities().includes(victim), false);
  assert.equal(victim.mesh.parent, null, 'mesh is detached from the scene');

  // Fly far away (outside the victim's stream range) and back: the destroyed
  // giant must stay gone and must not be disposed a second time.
  field.update({ x: 40000, y: 0, z: 0 }, 1.0, camera);
  field.update({ x: 40000, y: 0, z: 0 }, 1.0, camera);
  field.update({ x: 0, y: 0, z: 0 }, 1.0, camera);
  assert.equal(disposeCalls, 1, 'destroyed giant is not disposed a second time');
  const afterIds = new Set(field.getEntities().filter(isGiant).map((e) => e.spec.id));
  assert.equal(afterIds.has(victimId), false, 'destroyed giant never streams back in');
  assert.ok(afterIds.size >= initialGiantCount - 1,
    `other giants return after the trip (${afterIds.size}/${initialGiantCount - 1})`);

  // A game restart (clearAll) forgets the destroyed id.
  field.clearAll();
  field.update({ x: 0, y: 0, z: 0 }, 0.016, camera);
  const resetIds = new Set(field.getEntities().filter(isGiant).map((e) => e.spec.id));
  assert.equal(resetIds.has(victimId), true, 'clearAll resets destroyed giants');
  field.clearAll();
});

test('v0.96.0 — setSystem: swaps the field seed, wipes entities, rebuilds a different deterministic field', () => {
  const scene = new THREE.Scene();
  const field = createAsteroidField({ scene, systemSeed: INITIAL_SYSTEM_SEED });
  const camera = makeCamera();

  field.update({ x: 0, y: 0, z: 0 }, 0.016, camera);
  const homeIds = new Set(field.getEntities().map((e) => e.spec.id));
  assert.ok(homeIds.size > 100);
  assert.equal(field.getSystemSeed(), INITIAL_SYSTEM_SEED);

  const otherSeed = 0x1234abcd;
  field.setSystem(otherSeed);
  assert.equal(field.getSystemSeed(), otherSeed);
  assert.equal(field.getWorld().systemSeed, otherSeed);
  assert.equal(field.getEntities().length, 0, 'entities are disposed on the swap');
  assert.equal(field.getWorld().active.size, 0);
  assert.equal(field.getWorld().recentlyGone.size, 0);

  field.update({ x: 0, y: 0, z: 0 }, 0.016, camera);
  const otherIds = field.getEntities().map((e) => e.spec.id);
  assert.ok(otherIds.length > 100);
  assert.notDeepEqual([...otherIds].sort(), [...homeIds].sort(), 'new system has its own asteroid field');

  // Swapping back reproduces the home field exactly.
  field.setSystem(INITIAL_SYSTEM_SEED);
  assert.equal(field.getEntities().length, 0);
  field.update({ x: 0, y: 0, z: 0 }, 0.016, camera);
  const backIds = new Set(field.getEntities().map((e) => e.spec.id));
  assert.deepEqual([...backIds].sort(), [...homeIds].sort());
  field.clearAll();
});
