// Source for public/assets/intro3d.js — the cinematic 3D intro on the home page:
// a realistic head (3D scan) with a short haircut, a barber clipper that cuts a hair design
// ("BARBER ES" between two lines) into the side of the head, a camera push-in and the logo.
// Built together with the clipper and the chair so all share one three.js chunk (see tools/chair3d/chair3d.src.js):
//   NODE_PATH=<tempdir>/node_modules esbuild clipper3d=tools/clipper3d/clipper3d.src.js chair3d=tools/chair3d/chair3d.src.js \
//     intro3d=tools/intro3d/intro3d.src.js --bundle --splitting --minify --format=esm --outdir=public/assets --chunk-names=3d/[name]-[hash]
// Head data: public/assets/3d/head-v1.bin, made by tools/intro3d/build-head.mjs from the "Infinite" 3D head scan
// by Lee Perry-Smith (CC BY 3.0, www.ir-ltd.net), plus its colour and normal maps (head-col-v1.jpg, head-nrm-v1.jpg).
/*! Intro head: "Infinite" 3D head scan by Lee Perry-Smith, licensed CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/), www.ir-ltd.net — based on a work at www.triplegangers.com. Hair, haircut and design added for BARBER STUDIO ES. */
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, InstancedMesh, Object3D, BufferGeometry, BufferAttribute,
  MeshStandardMaterial, MeshPhysicalMaterial, MeshBasicMaterial, PointsMaterial, Points, DirectionalLight, SpotLight,
  PlaneGeometry, BoxGeometry, Vector3, Vector2, Quaternion, Matrix4, Color, PMREMGenerator, TextureLoader, CanvasTexture,
  SRGBColorSpace, ACESFilmicToneMapping, PCFShadowMap, AdditiveBlending, LinearFilter, ClampToEdgeWrapping, MathUtils,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { buildClipper } from "../clipper3d/clipper3d.src.js";

const ASSET = "/assets/3d/";
const PHI0 = (-62 * Math.PI) / 180, PHI1 = Math.PI / 2 - 0.0001; // scalp grid elevation range (build-head.mjs)
const C = new Vector3(0, 2.05, -0.25); // scalp grid centre (build-head.mjs)
const MAX_HAIR = 0.2; // longest hair (top), in head units (~1.2 cm)

// ---------------------------------------------------------------- the hair design
// Chart coordinates on the left side of the head: s = along the head (front → back), t = up. 1 unit ≈ 5.8 cm.
const TH_REF = (99 * Math.PI) / 180, PHI_REF = (2.6 * Math.PI) / 180;
const LETTER_H = 0.33, LINE_W = 0.05;

function arc(cx, cy, rx, ry, a0, a1, n = 18) {
  const p = [];
  for (let i = 0; i <= n; i++) { const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180; p.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); }
  return p;
}
function quad(a, b, c, n = 24) {
  const p = [];
  for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; p.push([u * u * a[0] + 2 * u * t * b[0] + t * t * c[0], u * u * a[1] + 2 * u * t * b[1] + t * t * c[1]]); }
  return p;
}
// single-line letters in a unit-height box: [width, strokes]
const GLYPHS = {
  B: [0.56, [[[0, 0], [0, 1], [0.3, 1], ...arc(0.3, 0.765, 0.235, 0.235, 90, -90), [0, 0.53], [0.33, 0.53], ...arc(0.33, 0.265, 0.265, 0.265, 90, -90), [0, 0]]]],
  A: [0.62, [[[0, 0], [0.31, 1], [0.62, 0]], [[0.12, 0.34], [0.5, 0.34]]]],
  R: [0.58, [[[0, 0], [0, 1], [0.3, 1], ...arc(0.3, 0.755, 0.245, 0.245, 90, -90), [0, 0.51]], [[0.26, 0.51], [0.58, 0]]]],
  E: [0.5, [[[0.5, 1], [0, 1], [0, 0], [0.5, 0]], [[0, 0.52], [0.4, 0.52]]]],
  S: [0.55, [[...arc(0.28, 0.755, 0.265, 0.245, 18, 270, 22), ...arc(0.28, 0.255, 0.27, 0.255, 90, -158, 24)]]],
  " ": [0.3, []],
};

function designStrokes() {
  const text = "BARBER ES", gap = 0.17;
  let w = 0;
  for (const ch of text) w += GLYPHS[ch][0] * LETTER_H;
  w += gap * LETTER_H * (text.length - 1);
  const strokes = [];
  // upper line: long swoosh over the letters that hooks down behind
  strokes.push({ pts: [...quad([-1.2, 0.7], [-0.1, 0.84], [1.0, 0.72]), ...quad([1.0, 0.72], [1.36, 0.67], [1.27, 0.24], 14).slice(1)], speed: 3.7 });
  let x = -w / 2;
  const base = 0.235;
  for (const ch of text) {
    const [gw, glyph] = GLYPHS[ch];
    for (const st of glyph) strokes.push({ pts: st.map(([u, v]) => [x + u * LETTER_H, base + v * LETTER_H]), speed: 4.3, letter: true });
    x += (gw + gap) * LETTER_H;
  }
  // lower line, with a flick that meets the hook of the upper line
  strokes.push({ pts: [...quad([-1.0, 0.1], [0.05, 0.0], [1.08, 0.1]), ...quad([1.08, 0.1], [1.2, 0.12], [1.25, 0.2], 6).slice(1)], speed: 3.9 });
  for (const s of strokes) {
    let len = 0;
    s.cum = [0];
    for (let i = 1; i < s.pts.length; i++) { len += Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1]); s.cum.push(len); }
    s.len = len;
  }
  return strokes;
}
function pointAt(s, d) {
  d = Math.max(0, Math.min(s.len, d));
  let i = 1;
  while (i < s.cum.length - 1 && s.cum[i] < d) i++;
  const a = s.pts[i - 1], b = s.pts[i], seg = s.cum[i] - s.cum[i - 1] || 1, u = (d - s.cum[i - 1]) / seg;
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
}

// ---------------------------------------------------------------- timeline
const T_CUT0 = 2.15;
function buildSchedule(strokes) {
  const items = [];
  let t = T_CUT0, prev = null;
  for (const s of strokes) {
    if (prev) {
      const a = pointAt(prev, prev.len), b = s.pts[0], dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const dur = 0.09 + dist * 0.1;
      items.push({ type: "move", t0: t, t1: t + dur, a, b, lift: Math.min(0.32, 0.1 + dist * 0.22) });
      t += dur;
    }
    const dur = s.len / s.speed + 0.05;
    items.push({ type: "cut", t0: t, t1: t + dur, s });
    t += dur;
    prev = s;
  }
  return { items, end: t };
}

const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (x * 6 - 15) + 10));
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const range = (t, a, b) => clamp01((t - a) / (b - a));

// ---------------------------------------------------------------- data
function decode(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x31455342) throw new Error("bad head data");
  const hv = dv.getUint32(4, true), hiN = dv.getUint32(8, true), W = dv.getUint32(12, true), H = dv.getUint32(16, true);
  const bb = []; for (let i = 0; i < 12; i++) bb.push(dv.getFloat32(20 + i * 4, true));
  let o = 68;
  const deq = (src, n, b) => { const out = new Float32Array(n * 3); for (let i = 0; i < n * 3; i++) { const q = i % 3; out[i] = ((src[i] + 32768) / 65535) * (b[q + 3] - b[q]) + b[q]; } return out; };
  const head = {};
  head.pos = deq(new Int16Array(buf, o, hv * 3), hv, bb.slice(0, 6)); o += hv * 6;
  head.nrm = new Int8Array(buf, o, hv * 4); o += hv * 4;
  head.uv = new Uint16Array(buf, o, hv * 2); o += hv * 4;
  head.index = new Uint16Array(buf, o, hiN); o += Math.ceil((hiN * 2) / 4) * 4;
  const gv = (W + 1) * (H + 1);
  const grid = { W, H };
  grid.pos = deq(new Int16Array(buf, o, gv * 3), gv, bb.slice(6, 12)); o += gv * 6;
  grid.nrm = new Int8Array(buf, o, gv * 4); o += gv * 4;
  grid.uv = new Uint16Array(buf, o, gv * 2); o += gv * 4;
  grid.attr = new Uint8Array(buf, o, gv * 4);
  return { head, grid };
}

function headGeometry(h) {
  const g = new BufferGeometry();
  const n = h.pos.length / 3, nrm = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { for (let q = 0; q < 3; q++) nrm[i * 3 + q] = h.nrm[i * 4 + q] / 127; uv[i * 2] = h.uv[i * 2] / 65535; uv[i * 2 + 1] = h.uv[i * 2 + 1] / 65535; }
  g.setAttribute("position", new BufferAttribute(h.pos, 3));
  g.setAttribute("normal", new BufferAttribute(nrm, 3));
  g.setAttribute("uv", new BufferAttribute(uv, 2));
  g.setIndex(new BufferAttribute(new Uint16Array(h.index), 1));
  return g;
}

// Smooth scalp surface: lookup of position/normal for any (theta, phi), and the hair geometry.
function scalp(grid) {
  const { W, H, pos } = grid, gv = (W + 1) * (H + 1);
  const nrm = new Float32Array(gv * 3), uv = new Float32Array(gv * 2), hair = new Float32Array(gv * 3), surf = new Float32Array(gv * 2), chart = new Float32Array(gv * 2);
  for (let r = 0; r <= H; r++) {
    const phi = PHI0 + ((PHI1 - PHI0) * r) / H;
    for (let c = 0; c <= W; c++) {
      const k = r * (W + 1) + c, th = (c / W) * Math.PI * 2;
      for (let q = 0; q < 3; q++) nrm[k * 3 + q] = grid.nrm[k * 4 + q] / 127;
      uv[k * 2] = grid.uv[k * 2] / 65535; uv[k * 2 + 1] = grid.uv[k * 2 + 1] / 65535;
      hair[k * 3] = Math.max(0, grid.nrm[k * 4 + 3]) / 127; hair[k * 3 + 1] = grid.attr[k * 4] / 255; hair[k * 3 + 2] = grid.attr[k * 4 + 1] / 255;
      const x = pos[k * 3] - C.x, y = pos[k * 3 + 1] - C.y, z = pos[k * 3 + 2] - C.z;
      const rxy = Math.hypot(x, z), r3 = Math.hypot(x, y, z);
      surf[k * 2] = th * rxy; surf[k * 2 + 1] = phi * 1.9;
      chart[k * 2] = (th - TH_REF) * rxy; chart[k * 2 + 1] = (phi - PHI_REF) * r3;
    }
  }
  const idx = [];
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    const a = r * (W + 1) + c, b = a + 1, d = a + W + 1, e = d + 1;
    if (Math.max(hair[a * 3], hair[b * 3], hair[d * 3], hair[e * 3]) <= 0) continue;
    idx.push(a, b, e, a, e, d);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setAttribute("normal", new BufferAttribute(nrm, 3));
  g.setAttribute("uv", new BufferAttribute(uv, 2));
  g.setAttribute("hair", new BufferAttribute(hair, 3));
  g.setAttribute("surf", new BufferAttribute(surf, 2));
  g.setAttribute("chart", new BufferAttribute(chart, 2));
  g.setIndex(idx);

  const sample = (th, phi, outP, outN) => {
    const fc = MathUtils.euclideanModulo(th / (Math.PI * 2), 1) * W, fr = clamp01((phi - PHI0) / (PHI1 - PHI0)) * H;
    const c0 = Math.min(W - 1, Math.floor(fc)), r0 = Math.min(H - 1, Math.floor(fr)), u = fc - c0, v = fr - r0;
    const k = [r0 * (W + 1) + c0, r0 * (W + 1) + c0 + 1, (r0 + 1) * (W + 1) + c0, (r0 + 1) * (W + 1) + c0 + 1];
    const w = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
    outP.set(0, 0, 0); outN.set(0, 0, 0);
    for (let i = 0; i < 4; i++) {
      outP.x += pos[k[i] * 3] * w[i]; outP.y += pos[k[i] * 3 + 1] * w[i]; outP.z += pos[k[i] * 3 + 2] * w[i];
      outN.x += nrm[k[i] * 3] * w[i]; outN.y += nrm[k[i] * 3 + 1] * w[i]; outN.z += nrm[k[i] * 3 + 2] * w[i];
    }
    outN.normalize();
  };
  // chart (s, t) -> surface point and normal (inverse of the chart attribute above)
  const tmpP = new Vector3(), tmpN = new Vector3();
  const atChart = (s, t, outP, outN) => {
    let th = TH_REF + s / 1.5, phi = PHI_REF + t / 1.65;
    for (let i = 0; i < 5; i++) {
      sample(th, phi, tmpP, tmpN);
      const x = tmpP.x - C.x, y = tmpP.y - C.y, z = tmpP.z - C.z;
      th = TH_REF + s / Math.hypot(x, z); phi = PHI_REF + t / Math.hypot(x, y, z);
    }
    sample(th, phi, outP, outN);
  };
  return { geometry: g, atChart };
}

// ---------------------------------------------------------------- materials
const HAIR_GLSL = /* glsl */ `
  float bseHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float bseNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(bseHash(i), bseHash(i + vec2(1, 0)), f.x), mix(bseHash(i + vec2(0, 1)), bseHash(i + vec2(1, 1)), f.x), f.y); }
`;

function hairMaterial(skinTex, maskTex, shells) {
  const m = new MeshStandardMaterial({ map: skinTex, roughness: 0.62, metalness: 0, transparent: true });
  const uniforms = {
    uShells: { value: shells }, uMaxLen: { value: MAX_HAIR }, uMask: { value: maskTex },
    uMaskBox: { value: new Vector2() }, uMaskSize: { value: new Vector2() },
    uRoot: { value: new Color(0x060403) }, uTip: { value: new Color(0x2a1f17) },
    uDensity: { value: 72 }, uClip: { value: new Vector3(0, -99, 0) }, uShine: { value: -9 }, uGlow: { value: 0 },
  };
  m.userData.uniforms = uniforms;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>
        attribute vec3 hair; attribute vec2 surf; attribute vec2 chart;
        uniform float uShells; uniform float uMaxLen;
        varying float vLayer; varying vec3 vHair; varying vec2 vSurf; varying vec2 vChart; varying vec3 vObj;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        float layer = float(gl_InstanceID) / max(1.0, uShells - 1.0);
        vLayer = layer; vHair = hair; vSurf = surf; vChart = chart; vObj = position;
        float L = hair.y * uMaxLen * smoothstep(0.0, 0.6, hair.x);
        float top = smoothstep(0.35, 0.85, hair.y);
        vec3 comb = mix(vec3(0.0, -1.0, -0.25), vec3(0.15 * sign(position.x), -0.35, 1.0), top);
        comb -= objectNormal * dot(comb, objectNormal);
        transformed += objectNormal * (0.004 + layer * L) + comb * layer * layer * L * mix(0.35, 0.9, top);`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
        uniform sampler2D uMask; uniform vec2 uMaskBox; uniform vec2 uMaskSize; uniform vec3 uRoot; uniform vec3 uTip;
        uniform float uDensity; uniform vec3 uClip; uniform float uShine; uniform float uGlow;
        varying float vLayer; varying vec3 vHair; varying vec2 vSurf; varying vec2 vChart; varying vec3 vObj;
        ${HAIR_GLSL}`)
      .replace("#include <map_fragment>", `#include <map_fragment>
        vec2 muv = (vChart - uMaskBox) / uMaskSize;
        float mk = (muv.x > 0.0 && muv.x < 1.0 && muv.y > 0.0 && muv.y < 1.0 && vObj.x > 0.0) ? texture2D(uMask, muv).r : 0.0;
        float cut = smoothstep(0.28, 0.72, mk);
        vec2 cell = vSurf * uDensity;
        vec2 cid = floor(cell); vec2 cf = fract(cell) - 0.5;
        float r1 = bseHash(cid), r2 = bseHash(cid + 17.31);
        float top = smoothstep(0.35, 0.85, vHair.y);
        float amt = clamp(vHair.x + (bseNoise(vSurf * 15.0) - 0.5) * 0.45 + (r2 - 0.5) * 0.2, 0.0, 1.0); // irregular, natural hairline
        float clump = mix(1.0, 0.55 + 0.6 * bseNoise(vSurf * 7.0) , top);
        float hgt = mix(0.55, 1.0, r1) * clump * (1.0 - cut) * smoothstep(0.1, 0.4, amt);
        float density = smoothstep(0.05, 0.6, amt) * mix(0.25, 1.0, smoothstep(0.02, 0.2, vHair.y));
        float ao = 1.0;
        if (vLayer > 0.001) {
          vec2 off = (vec2(r1, r2) - 0.5) * 0.4;
          float fw = clamp(length(fwidth(cell)), 0.0, 1.0);
          float fadeK = smoothstep(0.02, 0.2, vHair.y);
          float rad = (0.5 * clamp(1.15 - vLayer / max(hgt, 0.001), 0.0, 1.0) + fw * 0.3) * mix(0.42, 1.0, fadeK);
          if (vLayer > hgt || length(cf - off) > rad) discard;
          diffuseColor.rgb = mix(uRoot, uTip, pow(vLayer, 1.3)) * (0.75 + 0.5 * r2);
          ao = mix(0.35, 1.0, vLayer);
        } else {
          // scalp: real skin under the hair, darkened by the hair roots; freshly cut lines show clean skin
          vec3 skin = diffuseColor.rgb * vec3(0.6, 0.47, 0.39);
          float stub = step(0.55, bseHash(floor(vSurf * 260.0))) * 0.35;
          float roots = clamp(density * (1.0 - cut) * 0.92 + cut * stub * 0.5, 0.0, 1.0);
          diffuseColor.rgb = mix(skin * (1.0 + cut * 0.08), uRoot * 0.8, roots);
          diffuseColor.a = smoothstep(0.0, 0.5, amt);
        }
        // soft contact shadow under the clipper
        float cd = distance(vObj, uClip);
        ao *= mix(0.45, 1.0, smoothstep(0.08, 0.75, cd));
        diffuseColor.rgb *= ao;`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        if (vLayer > 0.001) normal = normalize(normal + 0.45 * (vec3(r1, r2, bseHash(cid + 3.7)) - 0.5));`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        float band = exp(-pow((vChart.x - uShine) * 2.6, 2.0));
        totalEmissiveRadiance += vec3(1.0, 0.6, 0.16) * cut * (band * 1.1 + uGlow * 0.38) * (vLayer > 0.001 ? 0.0 : 1.0);`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = vLayer > 0.001 ? mix(0.75, 0.5, vLayer) : mix(0.5, 0.7, density);`);
  };
  m.customProgramCacheKey = () => "bse-hair";
  return m;
}

function headMaterial(col, nrm) {
  const m = new MeshPhysicalMaterial({
    map: col, normalMap: nrm, normalScale: new Vector2(0.85, 0.85), roughness: 0.5, metalness: 0,
    sheen: 0.25, sheenRoughness: 0.5, sheenColor: new Color(0x8a5a3a), clearcoat: 0.12, clearcoatRoughness: 0.45,
  });
  // fade the bust into the black background below the neck
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying float vBseY;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBseY = position.y;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vBseY;")
      .replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb *= vec3(0.66, 0.52, 0.43);")
      .replace("#include <opaque_fragment>", "outgoingLight *= smoothstep(-1.8, 0.45, vBseY);\n#include <opaque_fragment>");
  };
  m.customProgramCacheKey = () => "bse-head";
  return m;
}

function dotTexture(inner, outer) {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d"), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, inner); grd.addColorStop(0.35, outer); grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace;
  return t;
}

function loadTex(loader, url, srgb) {
  return new Promise((res, rej) => loader.load(url, (t) => { if (srgb) t.colorSpace = SRGBColorSpace; t.flipY = false; res(t); }, undefined, rej));
}

// ---------------------------------------------------------------- mount
export function mount(container, opts = {}) {
  const mobile = Math.min(screen.width, screen.height) < 820 || matchMedia("(pointer: coarse)").matches;
  let renderer;
  try {
    const canvas = document.createElement("canvas");
    canvas.className = "intro__canvas";
    canvas.setAttribute("aria-hidden", "true");
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    container.appendChild(canvas);
  } catch (e) {
    return { ready: Promise.resolve(false), play() { return Promise.resolve(); }, dispose() {} };
  }
  let dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1.6 : 1.75);
  renderer.setPixelRatio(dpr);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.13;

  const camera = new PerspectiveCamera(30, 1, 0.1, 80);

  // Lighting: warm key spot (casts the clipper's shadow), gold rim from behind-left, silver rim from behind-right
  const key = new SpotLight(0xffe6c4, 0, 40, 0.62, 1, 0);
  key.position.set(6, 8.5, -0.5);
  key.target.position.set(0.4, 2.1, -0.3);
  key.castShadow = true;
  key.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  key.shadow.camera.near = 4; key.shadow.camera.far = 20;
  key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; key.shadow.radius = 4;
  scene.add(key, key.target);
  const rimGold = new DirectionalLight(0xffb84d, 0); rimGold.position.set(-5, 3.5, -5.5); scene.add(rimGold);
  const rimSilver = new DirectionalLight(0xd8e2ff, 0); rimSilver.position.set(6, 2.2, -5); scene.add(rimSilver);
  const fill = new DirectionalLight(0x9fb0d8, 0); fill.position.set(-4, 0.5, 5); scene.add(fill);
  const LIGHTS = [[key, 3.6], [rimGold, 6.5], [rimSilver, 3.6], [fill, 0.22]];

  const loader = new TextureLoader();
  const logoTex = loader.load("/images/logo.webp"); logoTex.colorSpace = SRGBColorSpace;

  const strokes = designStrokes();
  const sched = buildSchedule(strokes);
  const T_CUT_END = sched.end;
  const T_DOLLY = T_CUT_END + 0.15, T_SHINE = T_CUT_END + 1.15, T_LOGO = T_CUT_END + 2.2, T_END = T_CUT_END + 4.1;

  // mask canvas (chart space): white = hair cut down to the skin
  const MB = new Vector2(-1.5, -0.15), MS = new Vector2(3.1, 1.2);
  const mc = document.createElement("canvas");
  mc.width = mobile ? 768 : 1024; mc.height = Math.round((mc.width * MS.y) / MS.x);
  const mctx = mc.getContext("2d");
  const maskTex = new CanvasTexture(mc);
  maskTex.minFilter = LinearFilter; maskTex.generateMipmaps = false; maskTex.wrapS = maskTex.wrapT = ClampToEdgeWrapping;
  const pxU = mc.width / MS.x;
  const toPx = (p) => [(p[0] - MB.x) * pxU, (MB.y + MS.y - p[1]) * pxU]; // canvas rows run downwards
  function clearMask() { mctx.fillStyle = "#000"; mctx.fillRect(0, 0, mc.width, mc.height); maskTex.needsUpdate = true; }
  clearMask();
  mctx.lineCap = "round"; mctx.lineJoin = "round";
  const painted = strokes.map(() => 0);
  function paintTo(t) {
    let dirty = false;
    for (const it of sched.items) {
      if (it.type !== "cut" || t < it.t0) continue;
      const i = strokes.indexOf(it.s), d = Math.min(it.s.len, ((t - it.t0) / (it.t1 - it.t0 - 0.05)) * it.s.len);
      if (d <= painted[i] + 1e-4) continue;
      mctx.strokeStyle = "#fff"; mctx.lineWidth = LINE_W * pxU;
      mctx.shadowColor = "#fff"; mctx.shadowBlur = 0.012 * pxU;
      mctx.beginPath();
      const a = toPx(pointAt(it.s, painted[i])); mctx.moveTo(a[0], a[1]);
      for (let k = 0; k < it.s.cum.length; k++) if (it.s.cum[k] > painted[i] && it.s.cum[k] < d) { const p = toPx(it.s.pts[k]); mctx.lineTo(p[0], p[1]); }
      const b = toPx(pointAt(it.s, d)); mctx.lineTo(b[0], b[1]);
      mctx.stroke();
      painted[i] = d; dirty = true;
    }
    if (dirty) maskTex.needsUpdate = true;
  }

  // particles: gold dust in the air
  const dustN = mobile ? 160 : 320, dustPos = new Float32Array(dustN * 3), dustSeed = new Float32Array(dustN);
  for (let i = 0; i < dustN; i++) {
    dustPos[i * 3] = (Math.random() - 0.5) * 14; dustPos[i * 3 + 1] = Math.random() * 9 - 2.5; dustPos[i * 3 + 2] = (Math.random() - 0.5) * 12;
    dustSeed[i] = Math.random();
  }
  const dustGeo = new BufferGeometry(); dustGeo.setAttribute("position", new BufferAttribute(dustPos, 3));
  const dustMat = new PointsMaterial({ map: dotTexture("rgba(255,236,190,1)", "rgba(214,170,90,.5)"), size: 0.07, transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0, toneMapped: false });
  const dust = new Points(dustGeo, dustMat); dust.frustumCulled = false; scene.add(dust);

  // logo finale
  const logoMat = new MeshBasicMaterial({ map: logoTex, transparent: true, blending: AdditiveBlending, depthTest: false, depthWrite: false, opacity: 0, toneMapped: false });
  const logo = new Mesh(new PlaneGeometry(1, 1), logoMat); logo.renderOrder = 20; logo.visible = false; scene.add(logo);
  const glowMat = new MeshBasicMaterial({ map: dotTexture("rgba(255,226,160,.9)", "rgba(190,140,60,.28)"), transparent: true, blending: AdditiveBlending, depthTest: false, depthWrite: false, opacity: 0, toneMapped: false });
  const glow = new Mesh(new PlaneGeometry(1, 1), glowMat); glow.renderOrder = 19; glow.visible = false; scene.add(glow);
  const veilMat = new MeshBasicMaterial({ color: 0x000000, transparent: true, depthTest: false, depthWrite: false, opacity: 0 });
  const veil = new Mesh(new PlaneGeometry(1, 1), veilMat); veil.renderOrder = 18; veil.visible = false; scene.add(veil);

  // clipper
  const { clipper, cutter } = buildClipper(logoTex);
  const clipWrap = new Group(); clipWrap.add(clipper);
  clipper.traverse((o) => { if (o.isMesh) { o.castShadow = true; if (!o.material.userData.bse) { o.material.envMapIntensity = (o.material.envMapIntensity || 1) * 7; o.material.userData.bse = 1; } } });
  const CLIP_SCALE = 0.92;
  clipWrap.scale.setScalar(CLIP_SCALE);
  const tipLocal = new Vector3(0.47, 1.345, 0.19); // corner tooth of the blade, in clipWrap space
  const BETA = 0.38; // roll so that only the blade corner touches the scalp
  const qBeta = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), BETA);
  scene.add(clipWrap);

  // hair clippings
  const clipN = mobile ? 180 : 360;
  const bits = new InstancedMesh(new BoxGeometry(0.006, 0.045, 0.006), new MeshStandardMaterial({ color: 0x14100c, roughness: 0.7 }), clipN);
  bits.frustumCulled = false;
  const bitP = new Float32Array(clipN * 3), bitV = new Float32Array(clipN * 3), bitL = new Float32Array(clipN), bitR = new Float32Array(clipN * 3);
  let bitNext = 0, bitAcc = 0;
  const dummy = new Object3D();
  for (let i = 0; i < clipN; i++) { dummy.scale.setScalar(0); dummy.updateMatrix(); bits.setMatrixAt(i, dummy.matrix); }
  scene.add(bits);

  let head = null, hair = null, atChart = null, shells = mobile ? 14 : 22, disposed = false, raf = 0;
  const P = new Vector3(), N = new Vector3(), tmp = new Vector3(), up = new Vector3(0, 1, 0), back = new Vector3(0, 0, -1), faceDir = new Vector3(0.75, 0.25, 0.62).normalize();
  const smN = new Vector3(1, 0, 0), velSm = new Vector3(), lastContact = new Vector3();
  const basis = new Matrix4(), q = new Quaternion(), qLean = new Quaternion();
  const X = new Vector3(), Y = new Vector3(), Z = new Vector3();
  const designCenter = new Vector3(), designNormal = new Vector3(), q2 = new Vector3();
  const startP = new Vector3(), startQ = new Quaternion(), poseP = new Vector3(), poseQ = new Quaternion();

  // pose of the clipper with its blade corner at chart point (s,t), lifted h off the scalp
  function clipperPose(s, t, h, outP, outQ, lean, k) {
    atChart(s, t, P, N);
    smN.lerp(N, k).normalize();
    tmp.copy(up).addScaledVector(smN, -up.dot(smN)).normalize(); // up, along the scalp
    tmp.multiplyScalar(Math.cos(0.5)).addScaledVector(back, Math.sin(0.5)).addScaledVector(smN, -back.dot(smN) * Math.sin(0.5)).normalize(); // lean toward the back
    Y.copy(smN).multiplyScalar(-Math.cos(1.0)).addScaledVector(tmp, -Math.sin(1.0)).normalize(); // blade into the head, body up & out
    Z.copy(faceDir).addScaledVector(Y, -faceDir.dot(Y)).normalize();
    X.crossVectors(Y, Z).normalize();
    basis.makeBasis(X, Y, Z);
    outQ.setFromRotationMatrix(basis).multiply(qBeta);
    if (lean) outQ.premultiply(lean);
    outP.copy(tipLocal).multiplyScalar(CLIP_SCALE).applyQuaternion(outQ).negate().add(P).addScaledVector(smN, h + 0.006);
    return P;
  }

  // state of the clipper at time t: chart point, lift and cut flag
  const st = { s: 0, t: 0, h: 0, cutting: false };
  function clipState(t) {
    const its = sched.items;
    if (t <= its[0].t0) { const p = its[0].s.pts[0]; st.s = p[0]; st.t = p[1]; st.h = 0.4 * (1 - ease(range(t, T_CUT0 - 0.3, T_CUT0))); st.cutting = false; return st; }
    for (const it of its) {
      if (t > it.t1) continue;
      const u = range(t, it.t0, it.t1);
      if (it.type === "cut") {
        const d = Math.min(1, u * (it.t1 - it.t0) / (it.t1 - it.t0 - 0.05));
        const p = pointAt(it.s, d * it.s.len); st.s = p[0]; st.t = p[1]; st.h = 0; st.cutting = true;
      } else {
        const e = ease(u);
        st.s = it.a[0] + (it.b[0] - it.a[0]) * e; st.t = it.a[1] + (it.b[1] - it.a[1]) * e; st.h = Math.sin(Math.PI * u) * it.lift; st.cutting = false;
      }
      return st;
    }
    const last = its[its.length - 1].s, p = pointAt(last, last.len);
    st.s = p[0]; st.t = p[1]; st.h = 0.5 * ease(range(t, T_CUT_END, T_CUT_END + 0.5)); st.cutting = false;
    return st;
  }

  // camera: keyframed orbit around the head, smoothly interpolated
  const KEYS = [
    [0.0, 40, 16, 15.5, 0, 1.75, 0],
    [2.3, 72, 13, 10.6, 0.25, 2.2, -0.25],
    [5.4, 86, 15, 9.4, 0.45, 2.4, -0.4],
    [T_CUT_END, 94, 12, 8.8, 0.55, 2.45, -0.45],
    [T_CUT_END + 2.1, 99, 6, 5.0, 0, 0, 0], // target filled in with the design centre
    [T_END, 103, 4, 3.9, 0, 0, 0],
  ];
  function camAt(t, aspect) {
    let i = 0;
    while (i < KEYS.length - 2 && t > KEYS[i + 1][0]) i++;
    const k0 = KEYS[Math.max(0, i - 1)], k1 = KEYS[i], k2 = KEYS[i + 1], k3 = KEYS[Math.min(KEYS.length - 1, i + 2)];
    const u = clamp01((t - k1[0]) / (k2[0] - k1[0]));
    const v = [];
    for (let j = 1; j < 7; j++) { // Catmull-Rom
      const p0 = k0[j], p1 = k1[j], p2 = k2[j], p3 = k3[j];
      v.push(0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u));
    }
    const port = aspect < 1 ? clamp01((1 - aspect) / 0.55) : 0;
    camera.fov = 30 + port * 14;
    const dist = v[2] * (1 + port * 0.34);
    v[4] += port * 0.5 * (1 - ease(range(t, T_CUT_END, T_CUT_END + 2))); v[5] += port * 0.4 * (1 - ease(range(t, T_CUT_END, T_CUT_END + 2))); // keep the head centred on tall screens
    const az = (v[0] * Math.PI) / 180, el = (v[1] * Math.PI) / 180;
    camera.position.set(v[3] + Math.sin(az) * Math.cos(el) * dist, v[4] + Math.sin(el) * dist, v[5] + Math.cos(az) * Math.cos(el) * dist);
    camera.lookAt(v[3], v[4], v[5]);
    camera.updateProjectionMatrix();
  }

  function resize() {
    const c = renderer.domElement, w = c.clientWidth || window.innerWidth, h = c.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
  }
  resize();
  window.addEventListener("resize", resize);

  let lastT = -1, playStart = 0, onEnd = null, onTick = null;
  function renderAt(t, dt) {
    const aspect = camera.aspect;
    // lights fade up from black, dim for the logo
    const lightUp = ease(range(t, 0.1, 1.8)) * (1 - 0.6 * ease(range(t, T_LOGO - 0.1, T_LOGO + 0.9)));
    for (const [l, i] of LIGHTS) l.intensity = i * lightUp;
    key.position.set(6 - 1.5 * ease(range(t, T_DOLLY, T_END)), 8.5, -0.5 + 4 * ease(range(t, T_DOLLY, T_END)));
    dustMat.opacity = 0.55 * ease(range(t, 0.2, 2.0)) * (1 - 0.5 * ease(range(t, T_LOGO, T_END)));
    for (let i = 0; i < dustN; i++) {
      dustPos[i * 3 + 1] += dt * (0.06 + dustSeed[i] * 0.1);
      dustPos[i * 3] += dt * Math.sin(t * 0.6 + dustSeed[i] * 20) * 0.04;
      if (dustPos[i * 3 + 1] > 6.5) dustPos[i * 3 + 1] = -2.5;
    }
    dustGeo.attributes.position.needsUpdate = true;

    // camera
    const k4 = KEYS[4], k5 = KEYS[5];
    k4[4] = k5[4] = designCenter.x; k4[5] = k5[5] = designCenter.y; k4[6] = k5[6] = designCenter.z;
    camAt(t, aspect);

    // clipper
    paintTo(t);
    const s = clipState(t);
    const contact = clipperPose(s.s, s.t, s.h, poseP, poseQ, null, dt > 0 ? 1 - Math.exp(-dt * 22) : 1);
    // lean a little against the direction of travel
    tmp.subVectors(contact, lastContact);
    if (dt > 0) velSm.lerp(tmp.multiplyScalar(1 / Math.max(dt, 1e-3)), 0.12);
    lastContact.copy(contact);
    tmp.crossVectors(smN, velSm);
    const lean = Math.min(0.18, tmp.length() * 0.05);
    if (lean > 1e-4) { qLean.setFromAxisAngle(tmp.normalize(), -lean); clipperPose(s.s, s.t, s.h, poseP, poseQ, qLean, 0); }
    // fly in from the upper right and out again
    const inU = easeOut(range(t, 0.55, T_CUT0 - 0.25)), outU = ease(range(t, T_CUT_END + 0.15, T_CUT_END + 1.25));
    if (inU < 1 || outU > 0) {
      const a = inU < 1 ? 1 - inU : outU;
      startP.copy(poseP).add(tmp.set(3.4, 4.2, 2.2).applyAxisAngle(up, inU < 1 ? 0 : 0.6));
      startQ.copy(poseQ).multiply(q.setFromAxisAngle(tmp.set(0.3, 1, 0.2).normalize(), inU < 1 ? -1.6 : 1.2));
      clipWrap.position.lerpVectors(poseP, startP, a);
      clipWrap.position.y += Math.sin(a * Math.PI) * 0.6;
      clipWrap.quaternion.slerpQuaternions(poseQ, startQ, a);
    } else {
      clipWrap.position.copy(poseP); clipWrap.quaternion.copy(poseQ);
    }
    const running = t > 1.2 && t < T_CUT_END + 1.2;
    if (running) {
      const amp = s.cutting ? 0.0045 : 0.0025;
      clipWrap.position.x += Math.sin(t * 431) * amp; clipWrap.position.y += Math.sin(t * 517 + 1) * amp; clipWrap.position.z += Math.sin(t * 389 + 2) * amp;
      cutter.position.x = Math.sin(t * 997) * 0.012;
    }
    clipWrap.visible = t > 0.6 && outU < 1;
    const hu = hair.material.userData.uniforms;
    hu.uShine.value = -2.2 + 4.6 * ease(range(t, T_SHINE, T_SHINE + 1.3));
    hu.uGlow.value = ease(range(t, T_SHINE + 0.5, T_SHINE + 1.2)) * (1 - ease(range(t, T_LOGO + 0.4, T_LOGO + 1.3)));
    hu.uClip.value.copy(contact).addScaledVector(smN, s.h * 1.5 + (inU < 1 || outU > 0 ? 3 : 0));

    // clippings fly off the blade while it cuts
    if (s.cutting && dt > 0) {
      bitAcc += dt * (mobile ? 110 : 190);
      while (bitAcc >= 1) {
        bitAcc -= 1;
        const i = bitNext; bitNext = (bitNext + 1) % clipN;
        bitP[i * 3] = contact.x; bitP[i * 3 + 1] = contact.y; bitP[i * 3 + 2] = contact.z;
        const sp = 0.4 + Math.random() * 0.9;
        bitV[i * 3] = smN.x * sp + (Math.random() - 0.5) * 0.9; bitV[i * 3 + 1] = smN.y * sp + Math.random() * 0.6; bitV[i * 3 + 2] = smN.z * sp + (Math.random() - 0.5) * 0.9;
        bitR[i * 3] = Math.random() * 6; bitR[i * 3 + 1] = Math.random() * 6; bitR[i * 3 + 2] = Math.random() * 6;
        bitL[i] = 1.1 + Math.random() * 0.6;
      }
    }
    let anyBit = false;
    for (let i = 0; i < clipN; i++) {
      if (bitL[i] <= 0) continue;
      anyBit = true;
      bitL[i] -= dt;
      bitV[i * 3 + 1] -= 4.2 * dt;
      bitV[i * 3] *= 1 - 1.6 * dt; bitV[i * 3 + 2] *= 1 - 1.6 * dt;
      bitP[i * 3] += bitV[i * 3] * dt; bitP[i * 3 + 1] += bitV[i * 3 + 1] * dt; bitP[i * 3 + 2] += bitV[i * 3 + 2] * dt;
      dummy.position.set(bitP[i * 3], bitP[i * 3 + 1], bitP[i * 3 + 2]);
      dummy.rotation.set(bitR[i * 3] + t * 7, bitR[i * 3 + 1], bitR[i * 3 + 2] + t * 5);
      dummy.scale.setScalar(bitL[i] > 0 ? Math.min(1, bitL[i] * 3) : 0);
      dummy.updateMatrix(); bits.setMatrixAt(i, dummy.matrix);
    }
    if (anyBit) bits.instanceMatrix.needsUpdate = true;

    // logo comes to the front
    const lu = range(t, T_LOGO, T_LOGO + 1.4);
    logo.visible = glow.visible = lu > 0;
    if (lu > 0) {
      // rises out of the hair design and comes to the front, turning to face the camera
      const e = ease(lu);
      const fwd = tmp.set(0, 0, -1).applyQuaternion(camera.quaternion);
      const vh = 2 * 2.6 * Math.tan(MathUtils.degToRad(camera.fov / 2));
      const size = Math.min(vh * 0.74, vh * aspect * 0.9);
      const front = q2.copy(camera.position).addScaledVector(fwd, 2.6);
      logo.position.lerpVectors(designCenter, front, e);
      logo.quaternion.copy(camera.quaternion);
      logo.rotateY((1 - e) * -0.9);
      logo.scale.setScalar(size * (0.3 + 0.7 * e) * (0.6 + 0.4 * (logo.position.distanceTo(camera.position) / 2.6)));
      logoMat.opacity = ease(range(t, T_LOGO, T_LOGO + 0.5));
      glow.position.copy(logo.position).addScaledVector(fwd, 0.4);
      glow.quaternion.copy(camera.quaternion);
      glow.scale.setScalar(logo.scale.x * 1.9);
      glowMat.opacity = 0.5 * ease(range(t, T_LOGO + 0.3, T_LOGO + 1.3)) * (0.85 + 0.15 * Math.sin(t * 3));
    }
    // darken the scene behind the logo
    veilMat.opacity = 0.84 * ease(range(t, T_LOGO - 0.1, T_LOGO + 1.0));
    veil.visible = veilMat.opacity > 0;
    if (veil.visible) {
      veil.position.copy(camera.position).addScaledVector(tmp.set(0, 0, -1).applyQuaternion(camera.quaternion), 1);
      veil.quaternion.copy(camera.quaternion);
      veil.scale.set(4 * Math.max(1, aspect), 4 * Math.max(1, 1 / aspect), 1).multiplyScalar(2);
    }
    renderer.render(scene, camera);
  }

  // adaptive quality: if frames are slow, render fewer hair shells and fewer pixels
  let slow = 0, frames = 0;
  function adapt(dt) {
    frames++;
    if (frames < 8 || frames > 140) return;
    if (dt > 0.034) slow++;
    if (slow > 12) {
      slow = 0;
      if (dpr > 1) { dpr = Math.max(1, dpr - 0.35); renderer.setPixelRatio(dpr); resize(); }
      else if (shells > 9) { shells -= 4; hair.count = shells; hair.material.userData.uniforms.uShells.value = shells; }
    }
  }

  // The clock advances by at most 1/10 s per frame, so a hiccup (shader compile, busy phone) slows the film
  // down for a moment instead of skipping part of it. A wall-clock cap keeps it from ever running long.
  let clock = 0;
  function frame(now) {
    if (disposed) return;
    if (lastT < 0) { lastT = now; playStart = now; }
    const dt = Math.min(0.1, Math.max(0, (now - lastT) / 1000));
    lastT = now;
    clock += dt;
    adapt(dt);
    const t = (now - playStart) / 1000 > T_END * 1.6 + 2 ? T_END : clock;
    renderAt(Math.min(t, T_END), Math.min(dt, 0.05));
    if (onTick) onTick(Math.min(t, T_END), T_END);
    if (t >= T_END) { const f = onEnd; onEnd = null; if (f) f(); return; }
    raf = requestAnimationFrame(frame);
  }

  const ready = (async () => {
    try {
      const [buf, col, nrm] = await Promise.all([
        fetch(ASSET + "head-v1.bin").then((r) => { if (!r.ok) throw new Error("head"); return r.arrayBuffer(); }),
        loadTex(loader, ASSET + "head-col-v1.jpg", true),
        loadTex(loader, ASSET + "head-nrm-v1.jpg", false),
      ]);
      if (disposed) return false;
      col.anisotropy = 4;
      const data = decode(buf);
      head = new Mesh(headGeometry(data.head), headMaterial(col, nrm));
      head.receiveShadow = true;
      scene.add(head);
      const sc = scalp(data.grid);
      atChart = sc.atChart;
      const hm = hairMaterial(col, maskTex, shells);
      hm.userData.uniforms.uMaskBox.value.copy(MB); hm.userData.uniforms.uMaskSize.value.copy(MS);
      hair = new InstancedMesh(sc.geometry, hm, shells);
      for (let i = 0; i < shells; i++) hair.setMatrixAt(i, new Matrix4());
      hair.frustumCulled = false; hair.receiveShadow = true; hair.renderOrder = 2;
      scene.add(hair);
      atChart(0, 0.42, designCenter, designNormal);
      designCenter.addScaledVector(designNormal, 0.05);
      // warm up shaders with everything visible
      clipWrap.visible = logo.visible = glow.visible = veil.visible = true;
      renderer.compile(scene, camera);
      if (typeof opts.time === "number") { paintTo(opts.time); renderAt(opts.time, 0); }
      else renderAt(0, 0);
      return true;
    } catch (e) {
      return false;
    }
  })();

  return {
    ready,
    duration: T_END,
    play(tick) {
      return new Promise((res) => {
        onEnd = res; onTick = tick || null;
        lastT = -1; clock = 0;
        for (let i = 0; i < painted.length; i++) painted[i] = 0;
        clearMask();
        raf = requestAnimationFrame(frame);
      });
    },
    // test hook: render one frame at time t
    renderAt(t) { for (let i = 0; i < painted.length; i++) painted[i] = 0; clearMask(); smN.set(1, 0, 0); paintTo(t); clipState(t); renderAt(t, 0); return renderer.domElement.toDataURL("image/jpeg", 0.85); },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      scene.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) for (const k in o.material) { const v = o.material[k]; if (v && v.isTexture) v.dispose(); }
      });
      envTex.dispose(); pmrem.dispose(); maskTex.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
