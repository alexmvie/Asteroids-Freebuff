import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  STATION_POSITION,
  STATION_YAW,
  STATION_LENGTH,
  STATION_EXCLUSION_RADIUS,
  STATION_EXCLUSION_MARGIN,
  STATION_RING_RADIUS,
  STATION_RING_TUBE,
  STATION_MOUTH_WIDTH,
  STATION_MOUTH_HEIGHT,
  stationAxis,
  distanceToStationAxis,
  stationBlocksSpawn,
  generateChunk,
  collectGiantsNear,
  INITIAL_SYSTEM_SEED,
  ASTEROID_FIELD_MAX_RADIUS,
  MAX_ASTEROID_RADIUS,
} from '../src/world/index.js';
import {
  runningLightFactor,
  beaconFactor,
  collectAnimatedMaterials,
  STATION_MODEL_URL,
  STATION_RUNNING_LIGHT_PHASES,
} from '../src/entities/station.js';

test('v0.91.0 — station scale: huge, realistic, and it fits the game units', () => {
  // Ship is 6 u long (~12 m) -> 1 u ~ 2 m.
  const SHIP_LENGTH = 6;
  assert.ok(STATION_LENGTH > 150 * SHIP_LENGTH,
    `station ${STATION_LENGTH}u must dwarf the ship (150x+ = Elite scale or bigger)`);
  assert.ok(STATION_LENGTH * 2 > 2500, 'station must be over 2.5 km at ~2 m per unit');
  // Habitat ring: 600 u across = 100x the ship length.
  assert.equal(STATION_RING_RADIUS, 300);
  assert.equal(STATION_RING_TUBE, 32);
  assert.ok(2 * (STATION_RING_RADIUS + STATION_RING_TUBE) > 100 * SHIP_LENGTH);
  // The exclusion capsule must cover the widest part of the hull (ring + fins).
  assert.ok(STATION_RING_RADIUS + STATION_RING_TUBE < STATION_EXCLUSION_RADIUS,
    'exclusion capsule must contain the habitat ring');
  assert.ok(STATION_EXCLUSION_RADIUS >= 360);
  assert.ok(STATION_EXCLUSION_MARGIN > 0);
  // Hangar mouth: capital-ship bay, at least 15x the ship width and 10x its height.
  assert.ok(STATION_MOUTH_WIDTH >= 15 * SHIP_LENGTH);
  assert.ok(STATION_MOUTH_HEIGHT >= 10 * SHIP_LENGTH);
  // A field rock can never reach the hull: the capsule radius exceeds the biggest field rock.
  assert.ok(ASTEROID_FIELD_MAX_RADIUS < STATION_EXCLUSION_RADIUS);
  assert.ok(MAX_ASTEROID_RADIUS >= ASTEROID_FIELD_MAX_RADIUS);
  assert.ok(Math.abs(STATION_YAW - (70 * Math.PI) / 180) < 1e-12);
  assert.ok(Number.isFinite(STATION_POSITION.x + STATION_POSITION.z));
});

test('v0.91.0 — station axis geometry: mouth at t=0, tail at t=length, perpendicular distance', () => {
  const a = stationAxis();
  assert.ok(Math.abs(Math.hypot(a.x, a.z) - 1) < 1e-9, 'axis must be a unit vector');
  // Mouth and tail sit on the axis.
  assert.ok(distanceToStationAxis(STATION_POSITION.x, STATION_POSITION.z) < 1e-9);
  const tailX = STATION_POSITION.x + a.x * STATION_LENGTH;
  const tailZ = STATION_POSITION.z + a.z * STATION_LENGTH;
  assert.ok(distanceToStationAxis(tailX, tailZ) < 1e-9);
  // Mid axis, 100 u perpendicular.
  const midX = STATION_POSITION.x + a.x * STATION_LENGTH * 0.5;
  const midZ = STATION_POSITION.z + a.z * STATION_LENGTH * 0.5;
  const perp = { x: -a.z, z: a.x };
  assert.ok(Math.abs(distanceToStationAxis(midX + perp.x * 100, midZ + perp.z * 100) - 100) < 1e-6);
  // 300 u straight beyond the tail: the segment clamps at the tail.
  assert.ok(Math.abs(distanceToStationAxis(tailX + a.x * 300, tailZ + a.z * 300) - 300) < 1e-6);
  // 500 u straight ahead of the mouth: distance is measured to the mouth.
  assert.ok(Math.abs(distanceToStationAxis(STATION_POSITION.x - a.x * 500,
    STATION_POSITION.z - a.z * 500) - 500) < 1e-6);
});

test('v0.91.0 — stationBlocksSpawn: hull capsule + vacuum margin, approach lane stays open', () => {
  const a = stationAxis();
  const limit = STATION_EXCLUSION_RADIUS + STATION_EXCLUSION_MARGIN;
  // Mouth centre, ring centre (mid axis), tail: all blocked.
  assert.equal(stationBlocksSpawn(STATION_POSITION.x, STATION_POSITION.z, 6), true);
  const midX = STATION_POSITION.x + a.x * 660;
  const midZ = STATION_POSITION.z + a.z * 660;
  assert.equal(stationBlocksSpawn(midX, midZ, 6), true);
  assert.equal(stationBlocksSpawn(STATION_POSITION.x + a.x * STATION_LENGTH,
    STATION_POSITION.z + a.z * STATION_LENGTH, 6), true);
  // Perpendicular surface distance right at the limit.
  const perp = { x: -a.z, z: a.x };
  const inside = limit - 1 + 6; // surface 1 u inside the limit
  assert.equal(stationBlocksSpawn(midX + perp.x * inside, midZ + perp.z * inside, 6), true);
  const outside = limit + 2 + 6; // surface 2 u outside the limit
  assert.equal(stationBlocksSpawn(midX + perp.x * outside, midZ + perp.z * outside, 6), false);
  // A small rock far ahead of the mouth (500 u) is allowed; a titan whose
  // surface would reach the mouth is not.
  const aheadX = STATION_POSITION.x - a.x * (limit + 60);
  const aheadZ = STATION_POSITION.z - a.z * (limit + 60);
  assert.equal(stationBlocksSpawn(aheadX, aheadZ, 6), false);
  assert.equal(stationBlocksSpawn(aheadX, aheadZ, MAX_ASTEROID_RADIUS), true);
});

test('v0.91.0 — generated field around the station keeps the hull capsule clear', () => {
  let count = 0;
  let wouldHaveBeenBlocked = 0;
  // Cover the whole capsule area (x -80 +- 360ish, z -520 .. -1270 along the yaw).
  for (let cx = -5; cx <= 4; cx++) {
    for (let cz = -9; cz <= 2; cz++) {
      const chunk = generateChunk({ cx, cz, systemSeed: INITIAL_SYSTEM_SEED });
      for (const body of chunk.asteroids) {
        count++;
        assert.equal(
          stationBlocksSpawn(body.position.x, body.position.z, body.radius), false,
          `${body.id} (${body.position.x.toFixed(0)}, ${body.position.z.toFixed(0)}, r=${body.radius.toFixed(0)}) overlaps the station hull`,
        );
        if (body.radius > 100) wouldHaveBeenBlocked++;
      }
    }
  }
  assert.ok(count > 40, `expected a populated field around the station, got ${count} bodies`);
  assert.ok(wouldHaveBeenBlocked > 0, 'sanity: some large bodies should exist in the scanned area');
});

test('v0.91.0 — giant bodies never swallow the station', () => {
  const a = stationAxis();
  const probes = [
    [STATION_POSITION.x, STATION_POSITION.z],
    [STATION_POSITION.x + a.x * 660, STATION_POSITION.z + a.z * 660],
    [STATION_POSITION.x + a.x * STATION_LENGTH, STATION_POSITION.z + a.z * STATION_LENGTH],
  ];
  let total = 0;
  for (const [x, z] of probes) {
    const giants = collectGiantsNear({ systemSeed: INITIAL_SYSTEM_SEED, x, z });
    for (const g of giants) {
      total++;
      assert.equal(
        stationBlocksSpawn(g.position.x, g.position.z, g.radius), false,
        `giant ${g.id} (r=${g.radius.toFixed(0)}) overlaps the station hull`,
      );
    }
  }
  assert.ok(total >= 0);
});

test('v0.91.0 — station running lights chase in 6 phases, beacons blink once per period', () => {
  assert.equal(STATION_RUNNING_LIGHT_PHASES, 6);
  const hz = 2.0;
  for (let i = 0; i < 6; i++) {
    const peakT = (i / 6) / hz; // phase i peaks at t = i/6 of a cycle
    const f = runningLightFactor(i, peakT, hz);
    assert.ok(f > 0.999, `phase ${i} should be at full brightness at its peak, got ${f}`);
    const troughT = ((i / 6) + 0.5) / hz;
    const tf = runningLightFactor(i, troughT, hz);
    assert.ok(tf >= 0.099 && tf < 0.12, `phase ${i} trough should be dim, got ${tf}`);
  }
  // Neighbouring phases are out of step (a chase, not a global blink).
  assert.ok(Math.abs(runningLightFactor(0, 0, hz) - runningLightFactor(3, 0, hz)) > 0.5);
  // Beacon: on for the first 0.18 s, dim for the rest of the 1.7 s period.
  assert.equal(beaconFactor(0.05), 1);
  assert.equal(beaconFactor(0.5), 0.05);
  assert.equal(beaconFactor(1.7 + 0.05), 1);
  assert.equal(beaconFactor(-0.01, 1.7), 0.05, 'negative time must stay in range');
});

test('v0.91.0 — animated materials are matched by GLB name', () => {
  const mats = [
    { name: 'rl_0', emissiveIntensity: 6 },
    { name: 'rl_5', emissiveIntensity: 1.6 },
    { name: 'beacon_red', emissiveIntensity: 9 },
    { name: 'hull_grimy', emissiveIntensity: 0 },
    { name: 'rl_9', emissiveIntensity: 3 },
  ];
  const { phases, beacons } = collectAnimatedMaterials(mats);
  assert.equal(phases.length, 6);
  assert.equal(phases[0].base, 6);
  assert.equal(phases[5].base, 1.6);
  assert.equal(phases[1], null);
  assert.equal(beacons.length, 1);
  assert.equal(beacons[0].base, 9);
});

test('v0.91.0 — station GLB is present with embedded PBR maps and animated materials', () => {
  assert.equal(STATION_MODEL_URL, '/models/space-station.glb');
  const file = new URL('../public/models/space-station.glb', import.meta.url);
  const buf = readFileSync(file);
  assert.ok(buf.length > 500 * 1024, `station GLB is too small (${buf.length} bytes)`);
  assert.equal(buf.toString('ascii', 0, 4), 'glTF');
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  assert.ok(gltf.extensionsUsed.includes('EXT_texture_webp'), 'textures must be WebP to keep the download small');
  assert.ok(gltf.extensionsUsed.includes('KHR_materials_emissive_strength'));
  const names = new Set(gltf.materials.map((m) => m.name));
  for (const key of ['hull_grimy', 'hull_plates', 'hazard', 'beacon_red', 'em_warm', 'em_cool']) {
    assert.ok(names.has(key), `missing material ${key}`);
  }
  for (let i = 0; i < 6; i++) assert.ok(names.has(`rl_${i}`), `missing running-light phase rl_${i}`);
  for (const key of ['hull_grimy', 'hull_plates', 'hazard']) {
    const m = gltf.materials.find((x) => x.name === key);
    assert.ok(m.pbrMetallicRoughness.baseColorTexture, `${key}: no albedo map`);
    assert.ok(m.pbrMetallicRoughness.metallicRoughnessTexture, `${key}: no metallic/roughness map`);
    assert.ok(m.normalTexture, `${key}: no normal map`);
  }
  assert.ok(gltf.nodes.some((n) => n.name === 'HabitatRing'), 'rotating ring node missing');
  const meshCount = gltf.nodes.filter((n) => n.mesh !== undefined).length;
  assert.ok(meshCount >= 20 && meshCount <= 60, `expected a joined low-draw-call model, got ${meshCount} meshes`);
});
