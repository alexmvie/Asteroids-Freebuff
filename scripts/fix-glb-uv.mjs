#!/usr/bin/env node
/**
 * Fix the Moon Potato GLB: correct UV convention + vertex split at u-wrap.
 *
 * Problems this solves:
 *   1. Blender's glTF exporter ignores Python-API-written UVs and emits the
 *      original create_uvsphere layout (texture poles at ±Y → map rotated 90°
 *      against the mesh → dark equator band through the object's middle).
 *   2. Triangles spanning the u-wrap (u≈0.996 ↔ u≈0) interpolate the texture
 *      through u=0.5 instead of wrapping → visible stripe at the seam
 *      meridian. Fix: split the wrap vertices (low-u copies get u+1).
 *
 * The script REBUILDS the whole GLB from scratch (new JSON + BIN chunk).
 */
import fs from 'fs';

const PATH = 'public/models/asteroid-moon-potato.glb';
const src = fs.readFileSync(PATH);

// --- locate chunks (BIN follows JSON directly; NO padding like Blender) ---
let chunkOff = 12, binStart = -1;
while (chunkOff + 8 <= src.length) {
  const len = src.readUInt32LE(chunkOff);
  if (src.toString('ascii', chunkOff + 4, chunkOff + 8) === 'BIN\u0000') { binStart = chunkOff + 8; break; }
  chunkOff += 8 + len;
}
const jsonLen = src.readUInt32LE(12);
const json = JSON.parse(src.slice(20, 20 + jsonLen).toString());

const mesh0 = json.meshes[0].primitives[0];
const posA = json.accessors[mesh0.attributes.POSITION];
const normA = json.accessors[mesh0.attributes.NORMAL];
const uvA = json.accessors[mesh0.attributes.TEXCOORD_0];
const idxA = json.accessors[mesh0.indices];
const bvs = json.bufferViews;
const N0 = posA.count;
const IC = idxA.count;
const IX = idxA.componentType === 5123 ? 'U16' : 'U32';

function accOff(a) {
  const bv = bvs[a.bufferView];
  return binStart + bv.byteOffset + (a.byteOffset || 0);
}
const po = accOff(posA);
const no = accOff(normA);
const uo = accOff(uvA);
const idxOff = accOff(idxA);

const readPos = (i) => {
  const o = po + i * 12;
  return [src.readFloatLE(o), src.readFloatLE(o + 4), src.readFloatLE(o + 8)];
};
const readNorm = (i) => {
  const o = no + i * 12;
  return [src.readFloatLE(o), src.readFloatLE(o + 4), src.readFloatLE(o + 8)];
};
const readU = (i) => src.readFloatLE(uo + i * 8);
const readV = (i) => src.readFloatLE(uo + i * 8 + 4);
const readIdx = (t) => (IX === 'U16' ? src.readUInt16LE(idxOff + t * 2) : src.readUInt32LE(idxOff + t * 4));

// --- 1. corrected UVs from positions ---
const uv = new Float32Array(N0 * 2);
for (let i = 0; i < N0; i++) {
  const [x, y, z] = readPos(i);
  const r = Math.hypot(x, y, z) || 1;
  uv[i * 2] = Math.atan2(y / r, x / r) / (2 * Math.PI) + 0.5;
  uv[i * 2 + 1] = Math.asin(Math.max(-1, Math.min(1, z / r))) / Math.PI + 0.5;
}

// --- 2. find wrap-crossing triangles + low-u vertices ---
// A triangle crossing the wrap has one vertex below LOW and one above
// HIGH. To fix the interpolation all vertices BELOW the wrap midpoint
// (0.5) get a duplicated u+1 copy; crossing triangles reference the copy,
// non-crossing triangles keep the original (u+0..0.5 samples the same
// texel region as u+1..1.5 under RepeatWrapping, but 0.5 is the safe
// midpoint so no triangle ever spans >0.5 in u again).
const LOW = 0.5, HIGH = 0.9;
const lowVertices = new Set();
const crossingTri = new Set();   // triangle index (t/3) -> is crossing
for (let t = 0; t < IC; t += 3) {
  const i0 = readIdx(t), i1 = readIdx(t + 1), i2 = readIdx(t + 2);
  const u = [uv[i0 * 2], uv[i1 * 2], uv[i2 * 2]];
  if (Math.min(...u) < LOW && Math.max(...u) > HIGH) {
    crossingTri.add(t);
    if (u[0] < LOW) lowVertices.add(i0);
    if (u[1] < LOW) lowVertices.add(i1);
    if (u[2] < LOW) lowVertices.add(i2);
  }
}
const D = lowVertices.size;
console.log('crossing triangles →', D, 'unique low-u vertices to split');

// --- 3. rebuild vertex data ---
const N1 = N0 + D;
const dupOf = new Map();   // orig vertex index -> appended index
let di = 0;
for (const vi of lowVertices) dupOf.set(vi, N0 + di++);

const posNew = Buffer.alloc(N1 * 12);
const normNew = Buffer.alloc(N1 * 12);
const uvNew = Buffer.alloc(N1 * 8);
for (let i = 0; i < N0; i++) {
  src.copy(posNew, i * 12, po + i * 12, po + i * 12 + 12);
  src.copy(normNew, i * 12, no + i * 12, no + i * 12 + 12);
  uvNew.writeFloatLE(uv[i * 2], i * 8);
  uvNew.writeFloatLE(uv[i * 2 + 1], i * 8 + 4);
}
for (const [origVi, newVi] of dupOf) {
  src.copy(posNew, newVi * 12, po + origVi * 12, po + origVi * 12 + 12);
  src.copy(normNew, newVi * 12, no + origVi * 12, no + origVi * 12 + 12);
  uvNew.writeFloatLE(uv[origVi * 2] + 1, newVi * 8);       // u+1: wraps correctly
  uvNew.writeFloatLE(uv[origVi * 2 + 1], newVi * 8 + 4);
}

// --- 4. rebuild indices ---
// ONLY crossing triangles reference the duplicated u+1 copies; every
// other triangle keeps the original indices so a low-u vertex shared by
// a crossing and a non-crossing triangle is not corrupted.
const idxNew = Buffer.alloc(IX === 'U16' ? IC * 2 : IC * 4);
for (let t = 0; t < IC; t++) {
  const vi = readIdx(t);
  const tri = t - (t % 3);
  let out = vi;
  if (crossingTri.has(tri) && dupOf.has(vi)) out = dupOf.get(vi);
  if (IX === 'U16') idxNew.writeUInt16LE(out, t * 2);
  else idxNew.writeUInt32LE(out, t * 4);
}

// --- 5. image data (everything after the index bufferView) ---
const oldBinLen = json.buffers[0].byteLength;
const idxEnd = binStart + oldBinLen - (oldBinLen - (idxOff + (IX === 'U16' ? IC * 2 : IC * 4)));
// Simpler: images = bytes from (end of old index data) to (end of old BIN chunk)
const imgStart = idxOff + (IX === 'U16' ? IC * 2 : IC * 4);
const imgBuf = src.slice(imgStart, binStart + oldBinLen);
// Validate: the image bytes should start with PNG/WebP magic
console.log('image bytes:', imgBuf.length, 'magic:', imgBuf.slice(0, 4).toString('hex'));

// --- 6. assemble new BIN chunk ---
const newBin = Buffer.concat([posNew, normNew, uvNew, idxNew, imgBuf]);
const posOff = 0;
const normOff = posNew.length;
const uvOff = normOff + normNew.length;
const idxOffNew = uvOff + uvNew.length;
const imgOffNew = idxOffNew + idxNew.length;

// --- 7. update JSON ---
const bvPos = bvs[posA.bufferView];
const bvNorm = bvs[normA.bufferView];
const bvUv = bvs[uvA.bufferView];
const bvIdx = bvs[idxA.bufferView];
bvPos.byteOffset = posOff; bvPos.byteLength = posNew.length;
bvNorm.byteOffset = normOff; bvNorm.byteLength = normNew.length;
bvUv.byteOffset = uvOff; bvUv.byteLength = uvNew.length;
bvIdx.byteOffset = idxOffNew; bvIdx.byteLength = idxNew.length;
// Set image bufferView offsets — preserve RELATIVE positioning from the
// original (Blender may add alignment padding between images).
const imgBvs = [];
for (let i = 0; i < bvs.length; i++) {
  const im = (json.images || []).find(im_ => im_.bufferView === i);
  if (im) imgBvs.push(i);
}
const origImgStart = imgBvs.length ? bvs[imgBvs[0]].byteOffset : 0;
console.log('image bufferViews:', imgBvs, 'origImgStart:', origImgStart, 'imgOffNew:', imgOffNew);
for (const bvi of imgBvs) {
  const rel = bvs[bvi].byteOffset - origImgStart;  // preserve Blender's per-image alignment
  console.log('  bv' + bvi + ': origOffset=' + bvs[bvi].byteOffset + ' rel=' + rel + ' newOffset=' + (imgOffNew + rel));
  bvs[bvi].byteOffset = imgOffNew + rel;
}
posA.count = N1; normA.count = N1; uvA.count = N1;
json.buffers[0].byteLength = newBin.length;

// --- 8. assemble GLB file ---
// NO 0x20 padding between chunks: Blender writes the BIN chunk directly
// after the JSON data (unaligned) and three.js's GLTFBinaryExtension
// parser walks chunks with `chunkIndex += chunkLength` (no padding skip).
const newJson = JSON.stringify(json);
const jsonBuf = Buffer.from(newJson);
const jsonType = Buffer.alloc(4); jsonType.write('JSON', 0, 4, 'ascii');
const binType = Buffer.alloc(4); binType.write('BIN\u0000', 0, 4, 'ascii');
const jsonLenBuf = Buffer.alloc(4); jsonLenBuf.writeUInt32LE(jsonBuf.length, 0);
const binLenBuf = Buffer.alloc(4); binLenBuf.writeUInt32LE(newBin.length, 0);

const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546C67, 0);
header.writeUInt32LE(2, 4);
const total = 12 + 4 + 4 + jsonBuf.length + 4 + 4 + newBin.length;
header.writeUInt32LE(total, 8);

const out = Buffer.concat([header, jsonLenBuf, jsonType, jsonBuf, binLenBuf, binType, newBin]);
fs.writeFileSync(PATH, out);
console.log('wrote', out.length, 'bytes;', N1, 'vertices,', IC / 3, 'triangles');
console.log('=== DONE ===');