#!/usr/bin/env node
// ---------------------------------------------------------------------------
// v0.83.0 — shrink the baked asteroid GLBs without a decoder.
//
// The library is 17.6 MB, and the game fetches all of it before the first
// frame. Textures are handled in the bake (WebP); this script handles the
// geometry: positions, normals and UVs are stored as float32, which is 32
// bytes per vertex for a body that is exactly one unit in radius.
//
// KHR_mesh_quantization lets the same data live in 16 bytes per vertex:
//   POSITION   float32 x3 (12 B) -> int16 x3 normalized (6 B, stride 8)
//   NORMAL     float32 x3 (12 B) -> int8  x3 normalized (3 B, stride 4)
//   TEXCOORD_0 float32 x2 ( 8 B) -> uint16 x2 normalized (4 B)
// three.js r160 reads that extension natively — no Draco/Meshopt decoder, no
// extra download. Unit-radius positions quantize to 1/32767 of the radius
// (1 mm on a 36-unit asteroid), normals to 0.45 degrees.
//
// Usage: node scripts/optimize-asteroid-glb.mjs [dir]
// ---------------------------------------------------------------------------
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const COMPONENT = {
  5120: { size: 1, read: (dv, p) => dv.getInt8(p), write: (dv, p, v) => dv.setInt8(p, v), max: 127 },
  5121: { size: 1, read: (dv, p) => dv.getUint8(p), write: (dv, p, v) => dv.setUint8(p, v), max: 255 },
  5122: { size: 2, read: (dv, p) => dv.getInt16(p, true), write: (dv, p, v) => dv.setInt16(p, v, true), max: 32767 },
  5123: { size: 2, read: (dv, p) => dv.getUint16(p, true), write: (dv, p, v) => dv.setUint16(p, v, true), max: 65535 },
  5125: { size: 4, read: (dv, p) => dv.getUint32(p, true), write: (dv, p, v) => dv.setUint32(p, v, true), max: 4294967295 },
  5126: { size: 4, read: (dv, p) => dv.getFloat32(p, true), write: (dv, p, v) => dv.setFloat32(p, v, true), max: 1 },
};
const NUM_COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** Quantization target per attribute: component type + bytes per vertex. */
const TARGETS = {
  POSITION: { componentType: 5122, stride: 8, scale: 32767, min: -32767, max: 32767 },
  NORMAL: { componentType: 5120, stride: 4, scale: 127, min: -127, max: 127 },
  TEXCOORD_0: { componentType: 5123, stride: 4, scale: 65535, min: 0, max: 65535 },
};

function parseGlb(buf) {
  if (buf.toString('utf8', 0, 4) !== 'glTF') throw new Error('not a GLB');
  const jsonLength = buf.readUInt32LE(12);
  const json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLength));
  const binStart = 20 + jsonLength;
  const binLength = buf.readUInt32LE(binStart);
  const bin = buf.subarray(binStart + 8, binStart + 8 + binLength);
  return { json, bin };
}

function writeGlb(json, bin) {
  const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  const binPad = (4 - (bin.length % 4)) % 4;
  const binChunk = Buffer.concat([bin, Buffer.alloc(binPad, 0)]);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'utf8');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
}

function readAccessor(json, bin, index) {
  const acc = json.accessors[index];
  if (acc.sparse) throw new Error(`accessor ${index} is sparse`);
  const view = json.bufferViews[acc.bufferView];
  const comp = COMPONENT[acc.componentType];
  const n = NUM_COMPONENTS[acc.type];
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const base = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = view.byteStride ?? comp.size * n;
  const values = new Float64Array(acc.count * n);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < n; c++) {
      values[i * n + c] = comp.read(dv, base + i * stride + c * comp.size);
    }
  }
  return { values, count: acc.count, components: n };
}

function quantize({ values, count, components }, target) {
  const stride = target.stride;
  const bytes = Buffer.alloc(count * stride);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const comp = COMPONENT[target.componentType];
  const min = new Array(components).fill(Infinity);
  const max = new Array(components).fill(-Infinity);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < components; c++) {
      const v = values[i * components + c];
      const q = Math.max(target.min, Math.min(target.max, Math.round(v * target.scale)));
      comp.write(dv, i * stride + c * comp.size, q);
      const back = q / target.scale;
      if (back < min[c]) min[c] = back;
      if (back > max[c]) max[c] = back;
    }
  }
  return { bytes, min, max };
}

/**
 * Drop lone triangles: faces that share no edge with any other face.
 *
 * The Bennu tiers ship three of them per mesh (measured: 9 open edges, each
 * vertex used by exactly one face). They are not holes — the shell around
 * them is closed — but every boundary-edge audit counts them as open edges,
 * so the library never reads as watertight. They are 0.3 % of the body radius
 * and invisible; removing them is the honest fix.
 *
 * @param {Float64Array} positions flat xyz
 * @param {number[]} indices triangle indices
 * @returns {number[]} indices without lone triangles
 */
function dropLoneTriangles(positions, indices) {
  const key = new Map();
  const canonical = new Array(positions.length / 3);
  for (let i = 0; i < canonical.length; i++) {
    const k = `${positions[i * 3].toFixed(6)},${positions[i * 3 + 1].toFixed(6)},${positions[i * 3 + 2].toFixed(6)}`;
    let id = key.get(k);
    if (id === undefined) {
      id = key.size;
      key.set(k, id);
    }
    canonical[i] = id;
  }
  const edgeFaces = new Map();
  const faceCount = indices.length / 3;
  const tris = [];
  for (let f = 0; f < faceCount; f++) {
    const t = [canonical[indices[f * 3]], canonical[indices[f * 3 + 1]], canonical[indices[f * 3 + 2]]];
    tris.push(t);
    for (const [a, b] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) {
      if (a === b) continue;
      const k = a < b ? `${a}:${b}` : `${b}:${a}`;
      edgeFaces.set(k, (edgeFaces.get(k) ?? 0) + 1);
    }
  }
  const kept = [];
  let dropped = 0;
  for (let f = 0; f < faceCount; f++) {
    const t = tris[f];
    const lone = t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2] && [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]
      .every(([a, b]) => edgeFaces.get(a < b ? `${a}:${b}` : `${b}:${a}`) === 1);
    if (lone) {
      dropped++;
      continue;
    }
    kept.push(indices[f * 3], indices[f * 3 + 1], indices[f * 3 + 2]);
  }
  return { indices: kept, dropped };
}

function optimize(path) {
  const before = statSync(path).size;
  const { json, bin } = parseGlb(readFileSync(path));
  if ((json.extensionsRequired ?? []).includes('KHR_draco_mesh_compression')) return null;
  // Already optimized: quantizing int16 data again would destroy it.
  if ((json.extensionsRequired ?? []).includes('KHR_mesh_quantization')) return null;

  const newViews = [];
  const newChunks = [];
  let offset = 0;
  const addView = (bytes, target, stride) => {
    const pad = (4 - (offset % 4)) % 4;
    if (pad) {
      newChunks.push(Buffer.alloc(pad, 0));
      offset += pad;
    }
    const view = { buffer: 0, byteOffset: offset, byteLength: bytes.length };
    if (target) view.target = target;
    // Quantized attributes are padded to 4 bytes per vertex, so the view MUST
    // declare its stride — without it every reader assumes tight packing and
    // decodes garbage.
    if (stride) view.byteStride = stride;
    newViews.push(view);
    newChunks.push(bytes);
    offset += bytes.length;
    return newViews.length - 1;
  };

  // Images keep their bytes, they only need a fresh bufferView.
  for (const image of json.images ?? []) {
    if (image.bufferView === undefined) continue;
    const view = json.bufferViews[image.bufferView];
    const start = view.byteOffset ?? 0;
    // Remap the image to its NEW view index — leaving the old index in place
    // pointed the texture at accessor bytes and every map failed to decode.
    image.bufferView = addView(bin.subarray(start, start + view.byteLength));
  }

  // Pass 1 — read every accessor from the ORIGINAL buffer. Blender's exporter
  // shares accessors between meshes, so no accessor may be rewritten before
  // the last read: doing that decoded a shared accessor against the old bytes
  // and dropped 70 real triangles from the Eros near tier.
  const prims = [];
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives) prims.push(prim);
  }
  const reads = prims.map((prim) => {
    const raw = {};
    for (const [name, accessorIndex] of Object.entries(prim.attributes)) {
      raw[name] = readAccessor(json, bin, accessorIndex);
    }
    const indexAcc = prim.indices !== undefined ? json.accessors[prim.indices] : null;
    const indexList = indexAcc ? Array.from(readAccessor(json, bin, prim.indices).values) : null;
    return { prim, raw, indexAcc, indexList };
  });

  // Pass 2 — write. Shared accessors are written once.
  const quantized = new Set();
  const writtenIndices = new Set();
  let dropped = 0;
  for (const { prim, raw, indexAcc, indexList: rawIndices } of reads) {
    let indexList = rawIndices;
    if (indexList && raw.POSITION) {
      const cleaned = dropLoneTriangles(raw.POSITION.values, indexList);
      dropped += cleaned.dropped;
      indexList = cleaned.indices;
    }

    for (const [name, accessorIndex] of Object.entries(prim.attributes)) {
      const target = TARGETS[name];
      if (!target || quantized.has(accessorIndex)) continue;
      const acc = json.accessors[accessorIndex];
      const { bytes, min, max } = quantize(raw[name], target);
      json.accessors[accessorIndex] = {
        bufferView: addView(bytes, 34962, target.stride),
        byteOffset: 0,
        componentType: target.componentType,
        normalized: true,
        count: acc.count,
        type: acc.type,
        min,
        max,
      };
      quantized.add(accessorIndex);
    }

    if (indexList && !writtenIndices.has(prim.indices)) {
      const comp = COMPONENT[indexAcc.componentType];
      const bytes = Buffer.alloc(indexList.length * comp.size);
      const out = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      indexList.forEach((v, i) => comp.write(out, i * comp.size, v));
      json.accessors[prim.indices] = {
        ...indexAcc,
        bufferView: addView(bytes, 34963),
        byteOffset: 0,
        count: indexList.length,
      };
      writtenIndices.add(prim.indices);
    }
  }
  if (quantized.size === 0) return null;

  json.bufferViews = newViews;
  json.buffers = [{ byteLength: offset }];
  json.extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), 'KHR_mesh_quantization'])];
  json.extensionsRequired = [...new Set([...(json.extensionsRequired ?? []), 'KHR_mesh_quantization'])];
  const out = writeGlb(json, Buffer.concat(newChunks));
  writeFileSync(path, out);
  return { before, after: out.length, dropped };
}

const dir = process.argv[2] ?? 'public/models/asteroids';
let totalBefore = 0;
let totalAfter = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith('.glb')).sort()) {
  const path = join(dir, file);
  const result = optimize(path);
  if (!result) {
    console.log(`${file}: skipped`);
    continue;
  }
  totalBefore += result.before;
  totalAfter += result.after;
  console.log(
    `${file}: ${(result.before / 1e6).toFixed(2)} MB -> ${(result.after / 1e6).toFixed(2)} MB`
      + (result.dropped ? `, ${result.dropped} lone triangles removed` : ''),
  );
}
console.log(
  `total: ${(totalBefore / 1e6).toFixed(2)} MB -> ${(totalAfter / 1e6).toFixed(2)} MB`,
);
