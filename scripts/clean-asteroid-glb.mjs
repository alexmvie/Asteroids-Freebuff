#!/usr/bin/env node
// ---------------------------------------------------------------------------
// v0.95.1 — remove floating stray fragments from the NASA asteroid library.
//
// Geometry audit of public/models/asteroids/*.glb found two 12-triangle
// islands floating in the Bennu (`spinning_top`) variant 3 tiers — closed
// little shells that are not connected to the body and show up as detached
// debris beside the silhouette. Every other library mesh is a single closed
// shell.
//
// This script removes any connected component that is smaller than 1 % of its
// mesh (and at most 64 triangles). It works on the already quantized files:
// the cleaned index list is appended to the BIN chunk and the primitive's
// index accessor is repointed at it. No vertex data is touched.
//
// Usage: node scripts/clean-asteroid-glb.mjs [dir]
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

function findComponents(positions, indices) {
  const key = new Map();
  const weld = new Array(positions.length / 3);
  for (let i = 0; i < weld.length; i++) {
    const k = `${positions[i * 3].toFixed(6)},${positions[i * 3 + 1].toFixed(6)},${positions[i * 3 + 2].toFixed(6)}`;
    let id = key.get(k);
    if (id === undefined) { id = key.size; key.set(k, id); }
    weld[i] = id;
  }
  const parent = new Map();
  const find = (x) => {
    while ((parent.get(x) ?? (parent.set(x, x), x)) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const faceComp = new Array(indices.length / 3);
  for (let f = 0; f < faceComp.length; f++) {
    const a = weld[indices[f * 3]], b = weld[indices[f * 3 + 1]], c = weld[indices[f * 3 + 2]];
    union(a, b); union(a, c);
    faceComp[f] = a;
  }
  for (let f = 0; f < faceComp.length; f++) faceComp[f] = find(faceComp[f]);
  const sizes = new Map();
  for (const c of faceComp) sizes.set(c, (sizes.get(c) ?? 0) + 1);
  return { faceComp, sizes };
}

function clean(path) {
  const before = statSync(path).size;
  const { json, bin } = parseGlb(readFileSync(path));
  const reads = [];
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives) {
      if (prim.indices === undefined || !prim.attributes.POSITION) continue;
      const pos = readAccessor(json, bin, prim.attributes.POSITION).values;
      const idx = Array.from(readAccessor(json, bin, prim.indices).values);
      const { faceComp, sizes } = findComponents(pos, idx);
      const total = idx.length / 3;
      const maxStray = Math.min(64, Math.max(20, Math.floor(total * 0.01)));
      const stray = new Set();
      for (const [comp, size] of sizes) if (size <= maxStray) stray.add(comp);
      if (stray.size === 0) continue;
      const kept = [];
      let dropped = 0;
      for (let f = 0; f < total; f++) {
        if (stray.has(faceComp[f])) { dropped++; continue; }
        kept.push(idx[f * 3], idx[f * 3 + 1], idx[f * 3 + 2]);
      }
      reads.push({ prim, kept, dropped, mesh });
    }
  }
  if (reads.length === 0) return null;

  // append cleaned index buffers to the BIN chunk
  const chunks = [bin];
  let offset = bin.length;
  const pad0 = (4 - (offset % 4)) % 4;
  if (pad0) { chunks.push(Buffer.alloc(pad0, 0)); offset += pad0; }
  let droppedTotal = 0;
  for (const { prim, kept, dropped } of reads) {
    const indexAcc = json.accessors[prim.indices];
    const comp = COMPONENT[indexAcc.componentType];
    const bytes = Buffer.alloc(kept.length * comp.size);
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    kept.forEach((v, i) => comp.write(dv, i * comp.size, v));
    chunks.push(bytes);
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target: 34963 });
    json.accessors[prim.indices] = {
      ...indexAcc,
      bufferView: json.bufferViews.length - 1,
      byteOffset: 0,
      count: kept.length,
    };
    offset += bytes.length;
    droppedTotal += dropped;
  }
  const newBin = Buffer.concat(chunks);
  json.buffers[0].byteLength = newBin.length;
  const out = writeGlb(json, newBin);
  writeFileSync(path, out);
  return { before, after: out.length, dropped: droppedTotal, prims: reads.length };
}

const dir = process.argv[2] ?? 'public/models/asteroids';
for (const file of readdirSync(dir).filter((f) => f.endsWith('.glb')).sort()) {
  const path = join(dir, file);
  const result = clean(path);
  if (!result) { console.log(`${file}: clean`); continue; }
  console.log(`${file}: removed ${result.dropped} stray triangles in ${result.prims} meshes`);
}
