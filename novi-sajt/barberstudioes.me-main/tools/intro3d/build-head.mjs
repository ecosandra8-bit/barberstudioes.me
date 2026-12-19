// Builds public/assets/3d/head-v1.bin for the home-page intro (tools/intro3d/intro3d.src.js).
// Input: the "Infinite" 3D head scan by Lee Perry-Smith (CC BY 3.0, www.ir-ltd.net / triplegangers.com),
// as distributed in the three.js repository: examples/models/gltf/LeePerrySmith/LeePerrySmith.glb
// Usage (three.js 0.187 in a temp dir, see tools/chair3d/chair3d.src.js):
//   NODE_PATH=<tempdir>/node_modules node tools/intro3d/build-head.mjs <path>/LeePerrySmith.glb public/assets/3d/head-v1.bin
//
// Output layout (little endian):
//   u32 magic 'BSE1', u32 headVerts, u32 headIndices, u32 gridW, u32 gridH, f32[6] head bbox, f32[6] grid bbox
//   head:  i16x3 position, i8x4 normal, u16x2 uv, u16 indices (padded to 4 bytes)
//   scalp grid ((gridW+1) x (gridH+1), row-major by elevation):
//          i16x3 position, i8x4 normal (w = hair amount 0..127), u16x2 head-uv, u8x4 (hair length, side-ness, 0, 0)
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const THREE = require("three");

const [, , inFile, outFile] = process.argv;
const d = fs.readFileSync(inFile);
const jl = d.readUInt32LE(12);
const j = JSON.parse(d.subarray(20, 20 + jl).toString());
const bin = d.subarray(20 + jl + 8);
function view(i, T) {
  const bv = j.bufferViews[j.accessors[i].bufferView];
  const b = bin.buffer.slice(bin.byteOffset + bv.byteOffset, bin.byteOffset + bv.byteOffset + bv.byteLength);
  return new T(b);
}
const prim = j.meshes[0].primitives[0];
const index = view(prim.indices, Uint16Array);
const pos = view(prim.attributes.POSITION, Float32Array);
const nrm = view(prim.attributes.NORMAL, Float32Array);
const uv = view(prim.attributes.TEXCOORD_0, Float32Array);

const geo = new THREE.BufferGeometry();
geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
geo.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
geo.setIndex(new THREE.BufferAttribute(index, 1));
const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));

// ---- scalp grid: rays from the middle of the skull, azimuth (0 = face, +90° = left side) x elevation
const W = 168, H = 88;
const PHI0 = (-62 * Math.PI) / 180, PHI1 = Math.PI / 2 - 0.0001;
const C = new THREE.Vector3(0, 2.05, -0.25);
const ray = new THREE.Raycaster();
const R = new Float32Array((W + 1) * (H + 1));
const HUV = new Float32Array((W + 1) * (H + 1) * 2);
const dir = new THREE.Vector3();
for (let r = 0; r <= H; r++) {
  const phi = PHI0 + ((PHI1 - PHI0) * r) / H;
  for (let c = 0; c <= W; c++) {
    const th = (c / W) * Math.PI * 2;
    dir.set(Math.sin(th) * Math.cos(phi), Math.sin(phi), Math.cos(th) * Math.cos(phi));
    ray.set(C, dir);
    const hit = ray.intersectObject(mesh, false)[0];
    const k = r * (W + 1) + c;
    R[k] = hit ? hit.distance : 0;
    if (hit) { HUV[k * 2] = hit.uv.x; HUV[k * 2 + 1] = hit.uv.y; }
  }
}
// close the seam exactly, smooth the low-poly cranium, keep it outside the skin
for (let r = 0; r <= H; r++) R[r * (W + 1) + W] = R[r * (W + 1)];
const raw = R.slice();
for (let it = 0; it < 6; it++) {
  const s = R.slice();
  for (let r = 1; r < H; r++) for (let c = 0; c <= W; c++) {
    const cl = (c + W - 1) % W, cr = (c + 1) % W;
    const k = r * (W + 1) + c;
    R[k] = (s[k] * 4 + s[r * (W + 1) + cl] + s[r * (W + 1) + cr] + s[(r - 1) * (W + 1) + c] + s[(r + 1) * (W + 1) + c]) / 8;
  }
}
const P = new Float32Array((W + 1) * (H + 1) * 3);
for (let r = 0; r <= H; r++) {
  const phi = PHI0 + ((PHI1 - PHI0) * r) / H;
  for (let c = 0; c <= W; c++) {
    const th = (c / W) * Math.PI * 2, k = r * (W + 1) + c;
    const rr = Math.max(R[k], raw[k]) + 0.012;
    P[k * 3] = C.x + Math.sin(th) * Math.cos(phi) * rr;
    P[k * 3 + 1] = C.y + Math.sin(phi) * rr;
    P[k * 3 + 2] = C.z + Math.cos(th) * Math.cos(phi) * rr;
  }
}
// normals from neighbours (wrapping around the seam)
const N = new Float32Array(P.length);
const a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3(), p = (k) => new THREE.Vector3(P[k * 3], P[k * 3 + 1], P[k * 3 + 2]);
for (let r = 0; r <= H; r++) for (let c = 0; c <= W; c++) {
  const k = r * (W + 1) + c;
  const cl = r * (W + 1) + ((c + W - 1) % W), cr = r * (W + 1) + ((c + 1) % W);
  const rd = Math.max(0, r - 1) * (W + 1) + c, ru = Math.min(H, r + 1) * (W + 1) + c;
  a.subVectors(p(cr), p(cl)); b.subVectors(p(ru), p(rd));
  n.crossVectors(a, b);
  if (r === H || n.lengthSq() < 1e-10) n.set(0, 1, 0);
  n.normalize();
  if (n.dot(p(k).sub(C)) < 0) n.negate();
  N[k * 3] = n.x; N[k * 3 + 1] = n.y; N[k * 3 + 2] = n.z;
}

// ---- haircut: hairline height by depth (both sides), skin fade on the sides, textured crop on top
const HL = [[-3, 0.72], [-1.6, 0.75], [-1.3, 0.86], [-1.05, 1.12], [-0.82, 1.5], [-0.62, 1.82], [-0.4, 1.98], [-0.1, 2.05], [0.15, 2.04], [0.3, 1.9], [0.4, 1.62], [0.52, 1.52], [0.62, 1.7], [0.74, 2.1], [0.9, 2.45], [1.15, 2.74], [1.5, 2.93], [3, 2.98]];
function hairline(z) {
  for (let i = 1; i < HL.length; i++) if (z <= HL[i][0]) { const t = (z - HL[i - 1][0]) / (HL[i][0] - HL[i - 1][0]); return HL[i - 1][1] + (HL[i][1] - HL[i - 1][1]) * t; }
  return HL[HL.length - 1][1];
}
const ss = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const AMT = new Uint8Array((W + 1) * (H + 1)), LEN = new Uint8Array((W + 1) * (H + 1)), SIDE = new Uint8Array((W + 1) * (H + 1));
for (let k = 0; k < AMT.length; k++) {
  const x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2];
  const hl = hairline(z);
  const amount = ss(hl - 0.04, hl + 0.2, y);
  const top = ss(2.84, 3.22, y) + ss(2.55, 2.9, y) * ss(1.0, 1.4, z); // top/crown + fringe
  const fade = 0.12 + 0.88 * ss(hl, hl + 0.6, y);
  const len = Math.min(1, 0.21 * fade + (1 - 0.21 * fade) * Math.min(1, top) * 0.999);
  AMT[k] = Math.round(amount * 127);
  LEN[k] = Math.round(len * 255);
  SIDE[k] = Math.round(Math.min(1, Math.abs(x) / 1.4) * 255);
}

// ---- write
function bbox(arr) { const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]; for (let i = 0; i < arr.length; i += 3) for (let q = 0; q < 3; q++) { mn[q] = Math.min(mn[q], arr[i + q]); mx[q] = Math.max(mx[q], arr[i + q]); } return [...mn, ...mx]; }
const hb = bbox(pos), gb = bbox(P);
const q16 = (v, mn, mx) => Math.round(((v - mn) / (mx - mn)) * 65535 - 32768);
const parts = [];
const header = Buffer.alloc(20 + 48);
header.write("BSE1", 0, "ascii");
header.writeUInt32LE(pos.length / 3, 4); header.writeUInt32LE(index.length, 8); header.writeUInt32LE(W, 12); header.writeUInt32LE(H, 16);
[...hb, ...gb].forEach((v, i) => header.writeFloatLE(v, 20 + i * 4));
parts.push(header);
const hv = pos.length / 3;
const hp = Buffer.alloc(hv * 6), hn = Buffer.alloc(hv * 4), hu = Buffer.alloc(hv * 4);
for (let i = 0; i < hv; i++) {
  for (let q = 0; q < 3; q++) { hp.writeInt16LE(q16(pos[i * 3 + q], hb[q], hb[q + 3]), i * 6 + q * 2); hn.writeInt8(Math.round(nrm[i * 3 + q] * 127), i * 4 + q); }
  hu.writeUInt16LE(Math.round(uv[i * 2] * 65535), i * 4); hu.writeUInt16LE(Math.round(uv[i * 2 + 1] * 65535), i * 4 + 2);
}
const hi = Buffer.alloc(Math.ceil((index.length * 2) / 4) * 4);
for (let i = 0; i < index.length; i++) hi.writeUInt16LE(index[i], i * 2);
parts.push(hp, hn, hu, hi);
const gv = (W + 1) * (H + 1);
const gp = Buffer.alloc(gv * 6), gn = Buffer.alloc(gv * 4), gu = Buffer.alloc(gv * 4), ga = Buffer.alloc(gv * 4);
for (let i = 0; i < gv; i++) {
  for (let q = 0; q < 3; q++) { gp.writeInt16LE(q16(P[i * 3 + q], gb[q], gb[q + 3]), i * 6 + q * 2); gn.writeInt8(Math.round(N[i * 3 + q] * 127), i * 4 + q); }
  gn.writeInt8(AMT[i], i * 4 + 3);
  gu.writeUInt16LE(Math.round(Math.min(1, Math.max(0, HUV[i * 2])) * 65535), i * 4); gu.writeUInt16LE(Math.round(Math.min(1, Math.max(0, HUV[i * 2 + 1])) * 65535), i * 4 + 2);
  ga[i * 4] = LEN[i]; ga[i * 4 + 1] = SIDE[i];
}
parts.push(gp, gn, gu, ga);
fs.writeFileSync(outFile, Buffer.concat(parts));
console.log("wrote", outFile, Buffer.concat(parts).length, "bytes");
