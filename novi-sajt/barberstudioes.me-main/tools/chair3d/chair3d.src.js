// Source for public/assets/chair3d.js — the 3D barber chair used for page transitions on every page.
// Built together with the intro clipper so both share one three.js chunk:
//   (in a temp dir) npm pack three@0.187.0 && tar xzf three-*.tgz && mkdir node_modules && mv package node_modules/three
//   NODE_PATH=<tempdir>/node_modules esbuild clipper3d=tools/clipper3d/clipper3d.src.js chair3d=tools/chair3d/chair3d.src.js \
//     intro3d=tools/intro3d/intro3d.src.js --bundle --splitting --minify --format=esm --outdir=public/assets --chunk-names=3d/[name]-[hash] \
//     "--banner:js=/* BARBER STUDIO ES 3D (home intro / loading clipper / page-transition chair). Sources in tools/. Includes three.js (MIT License, https://threejs.org). */"
//   After a rebuild, delete the old public/assets/3d/chunk-*.js files and update the chunk names in the
//   <link rel="modulepreload"> tags of zakazi/ and otkazi/ and in the intro preload list in the inline head script of index.html.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, Shape, Vector3,
  MeshPhysicalMaterial, MeshStandardMaterial, MeshBasicMaterial, DirectionalLight, SpotLight,
  CylinderGeometry, SphereGeometry, TorusGeometry, CircleGeometry, PlaneGeometry, LatheGeometry,
  TubeGeometry, CatmullRomCurve3, ExtrudeGeometry, Vector2,
  PMREMGenerator, TextureLoader, CanvasTexture, SRGBColorSpace, ACESFilmicToneMapping,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export const START = -0.62; // resting pose: three-quarter view (the 360° turn ends here again)

/* ---------- helpers ---------- */
function rbox(w, h, d, r, mat, seg = 4) {
  return new Mesh(new RoundedBoxGeometry(w, h, d, seg, r), mat);
}
function tube(points, radius, mat, closed = false, seg = 64) {
  const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p)), closed, "catmullrom", 0.5);
  return new Mesh(new TubeGeometry(curve, seg, radius, 12, closed), mat);
}
// closed piping loop along a rounded rectangle in the XY plane
function piping(w, h, r, radius, mat) {
  const pts = [];
  const hw = w / 2 - r, hh = h / 2 - r;
  const corners = [[hw, hh, 0], [-hw, hh, Math.PI / 2], [-hw, -hh, Math.PI], [hw, -hh, Math.PI * 1.5]];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= 6; i++) {
      const a = a0 + (i / 6) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0]);
    }
  }
  return tube(pts, radius, mat, true, 160);
}

function buildChair(logoTex) {
  const leather = new MeshPhysicalMaterial({
    color: 0x070605, metalness: 0, roughness: 0.5, clearcoat: 0.45, clearcoatRoughness: 0.28,
    sheen: 0.35, sheenColor: 0x2a241b, sheenRoughness: 0.55, envMapIntensity: 0.55,
  });
  const leatherDeep = new MeshStandardMaterial({ color: 0x050505, roughness: 0.7, metalness: 0 });
  const gold = new MeshStandardMaterial({ color: 0xd8b56c, metalness: 1, roughness: 0.2 });
  const goldSatin = new MeshStandardMaterial({ color: 0xb8924a, metalness: 1, roughness: 0.38 });
  const chrome = new MeshStandardMaterial({ color: 0xe2e2e6, metalness: 1, roughness: 0.14 });
  const blackMetal = new MeshPhysicalMaterial({ color: 0x080707, metalness: 0.3, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.5 });
  const rubber = new MeshStandardMaterial({ color: 0x080808, roughness: 0.85 });

  const chair = new Group();

  /* Base: wide round pedestal, polished black with a gold ring */
  const baseProfile = [
    [0, 0], [0.8, 0], [0.82, 0.02], [0.82, 0.05], [0.79, 0.075], [0.6, 0.11], [0.36, 0.15], [0.22, 0.18], [0.2, 0.2], [0, 0.2],
  ].map(([x, y]) => new Vector2(x, y));
  const base = new Mesh(new LatheGeometry(baseProfile, 96), new MeshStandardMaterial({ color: 0x0a0909, metalness: 0.55, roughness: 0.42, envMapIntensity: 0.22 }));
  chair.add(base);
  const baseRing = new Mesh(new TorusGeometry(0.815, 0.014, 12, 128), gold);
  baseRing.rotation.x = Math.PI / 2; baseRing.position.y = 0.04; chair.add(baseRing);
  const baseRing2 = new Mesh(new TorusGeometry(0.36, 0.01, 10, 96), gold);
  baseRing2.rotation.x = Math.PI / 2; baseRing2.position.y = 0.152; chair.add(baseRing2);

  /* Hydraulic column: ribbed black boot, chrome piston, gold collar */
  const boot = new Mesh(new CylinderGeometry(0.17, 0.2, 0.2, 48), blackMetal);
  boot.position.y = 0.29; chair.add(boot);
  for (let i = 0; i < 3; i++) {
    const rib = new Mesh(new TorusGeometry(0.18 - i * 0.008, 0.008, 8, 64), goldSatin);
    rib.rotation.x = Math.PI / 2; rib.position.y = 0.22 + i * 0.06; chair.add(rib);
  }
  const piston = new Mesh(new CylinderGeometry(0.11, 0.11, 0.32, 48), chrome);
  piston.position.y = 0.53; chair.add(piston);
  const collar = new Mesh(new CylinderGeometry(0.15, 0.13, 0.05, 48), gold);
  collar.position.y = 0.415; chair.add(collar);

  /* Pump pedal */
  const pedalArm = tube([[0.14, 0.27, 0.08], [0.36, 0.2, 0.22], [0.5, 0.16, 0.32]], 0.022, chrome);
  chair.add(pedalArm);
  const pedal = rbox(0.18, 0.035, 0.12, 0.015, rubber);
  pedal.position.set(0.53, 0.16, 0.34); pedal.rotation.y = -0.55; chair.add(pedal);

  /* Seat housing + cushion */
  const housing = rbox(0.98, 0.12, 0.88, 0.04, blackMetal);
  housing.position.set(0, 0.73, 0); chair.add(housing);
  const housingTrim = rbox(1.0, 0.025, 0.9, 0.012, gold, 2);
  housingTrim.position.set(0, 0.79, 0); chair.add(housingTrim);
  const seat = rbox(1.02, 0.2, 0.94, 0.09, leather, 5);
  seat.position.set(0, 0.9, 0.02); chair.add(seat);
  const seatPipe = piping(1.0, 0.92, 0.085, 0.012, gold);
  seatPipe.rotation.x = -Math.PI / 2; seatPipe.position.set(0, 0.985, 0.02); chair.add(seatPipe);
  for (let i = -1; i <= 1; i++) { // seat channel stitching
    const g = new Mesh(new PlaneGeometry(0.012, 0.74), leatherDeep);
    g.rotation.x = -Math.PI / 2; g.position.set(i * 0.25, 1.0015, 0.04); chair.add(g);
  }

  /* Backrest: slight recline is part of the chair's design — the chair itself stays upright */
  const back = new Group();
  back.position.set(0, 1.0, -0.4);
  back.rotation.x = -0.16;
  const backPad = rbox(0.96, 1.08, 0.22, 0.1, leather, 5);
  backPad.position.y = 0.56; back.add(backPad);
  const backShell = rbox(0.9, 1.0, 0.06, 0.03, blackMetal);
  backShell.position.set(0, 0.56, -0.125); back.add(backShell);
  const backPipe = piping(0.94, 1.06, 0.095, 0.012, gold);
  backPipe.position.set(0, 0.56, 0.111); back.add(backPipe);
  for (let i = -2; i <= 2; i++) { // vertical channel tufting
    const g = new Mesh(new PlaneGeometry(0.014, 0.86), leatherDeep);
    g.position.set(i * 0.17, 0.56, 0.1115); back.add(g);
  }
  // logo badge on the back
  const badge = new Group();
  badge.position.set(0, 0.62, -0.158);
  badge.rotation.y = Math.PI;
  const disc = new Mesh(new CylinderGeometry(0.2, 0.2, 0.02, 64), blackMetal);
  disc.rotation.x = Math.PI / 2; badge.add(disc);
  const ring = new Mesh(new TorusGeometry(0.2, 0.014, 12, 96), gold); badge.add(ring);
  const logo = new Mesh(new CircleGeometry(0.175, 64), new MeshStandardMaterial({ map: logoTex, metalness: 0.25, roughness: 0.38 }));
  logo.position.z = 0.0115; badge.add(logo);
  back.add(badge);
  // headrest on a chrome stem
  const stem = new Mesh(new CylinderGeometry(0.03, 0.03, 0.22, 24), chrome);
  stem.position.set(0, 1.16, -0.05); back.add(stem);
  const head = rbox(0.56, 0.2, 0.17, 0.08, leather, 5);
  head.position.set(0, 1.3, 0.0); back.add(head);
  const headPipe = piping(0.54, 0.18, 0.07, 0.009, gold);
  headPipe.position.set(0, 1.3, 0.086); back.add(headPipe);
  chair.add(back);

  /* Armrests: polished chrome frames, leather pads, gold end caps */
  for (const s of [-1, 1]) {
    const x = s * 0.6;
    chair.add(tube([[s * 0.47, 0.74, 0.3], [x, 0.86, 0.36], [x, 1.08, 0.36], [x, 1.16, 0.3]], 0.03, chrome));
    chair.add(tube([[s * 0.47, 0.76, -0.3], [x, 0.92, -0.34], [x, 1.14, -0.32]], 0.026, chrome));
    const pad = rbox(0.15, 0.09, 0.84, 0.04, leather, 4);
    pad.position.set(x, 1.2, 0.0); chair.add(pad);
    const padTrim = rbox(0.155, 0.018, 0.845, 0.008, gold, 2);
    padTrim.position.set(x, 1.15, 0.0); chair.add(padTrim);
    const cap = new Mesh(new SphereGeometry(0.06, 32, 16), gold);
    cap.scale.set(1, 0.8, 0.7); cap.position.set(x, 1.2, 0.43); chair.add(cap);
  }

  /* Footrest: chrome struts + gold plate with black grip strips */
  for (const s of [-1, 1]) {
    chair.add(tube([[s * 0.26, 0.7, 0.34], [s * 0.27, 0.55, 0.6], [s * 0.27, 0.36, 0.8]], 0.024, chrome));
  }
  const plateShape = new Shape();
  plateShape.moveTo(-0.38, 0); plateShape.lineTo(0.38, 0); plateShape.lineTo(0.34, 0.28); plateShape.lineTo(-0.34, 0.28); plateShape.closePath();
  const plate = new Mesh(new ExtrudeGeometry(plateShape, { depth: 0.035, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.01, bevelSegments: 3 }), goldSatin);
  plate.rotation.x = Math.PI / 2; plate.position.set(0, 0.37, 0.72); chair.add(plate);
  for (let i = 0; i < 4; i++) {
    const strip = rbox(0.6 - i * 0.02, 0.012, 0.03, 0.005, rubber, 2);
    strip.position.set(0, 0.382, 0.76 + i * 0.06); chair.add(strip);
  }
  return chair;
}

function radialTexture(stops) {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [o, col] of stops) grd.addColorStop(o, col);
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 256);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

/**
 * Mounts the chair into `container`. Renders only on demand (no idle render loop).
 * Returns { ready: Promise<boolean>, spin(ms): Promise, poster(): string|null, dispose() }.
 */
export function mount(container, opts = {}) {
  let renderer;
  try {
    const canvas = document.createElement("canvas");
    canvas.className = "pt__canvas";
    canvas.setAttribute("aria-hidden", "true");
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
    container.appendChild(canvas);
  } catch (e) {
    return { ready: Promise.resolve(false), spin: () => Promise.resolve(), poster: () => null, dispose() {} };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.maxDpr || 1.75));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.7;

  // Luxury studio lighting: warm overhead spot, golden rims from behind, soft cool fill
  const spot = new SpotLight(0xfff1dc, 16, 14, 0.34, 0.7, 1.6);
  spot.position.set(0.6, 5.2, 2.6); spot.target.position.set(0, 1.3, 0);
  scene.add(spot, spot.target);
  const key = new DirectionalLight(0xffeedd, 1.3); key.position.set(2.8, 2.6, 3.6); scene.add(key);
  const rim = new DirectionalLight(0xe6c98a, 2.8); rim.position.set(-3.2, 2.2, -2.8); scene.add(rim);
  const rim2 = new DirectionalLight(0xffd99a, 1.7); rim2.position.set(3.4, 1.2, -2.6); scene.add(rim2);
  const fill = new DirectionalLight(0xc8d4ff, 0.35); fill.position.set(-2.6, 0.2, 2.4); scene.add(fill);

  const camera = new PerspectiveCamera(26, 1, 0.1, 50);
  camera.position.set(0, 2.1, 7.1);
  camera.lookAt(0, 1.0, 0);

  let logoReady = false;
  const logoTex = new TextureLoader().load("/images/logo.webp", () => { logoReady = true; render(); });
  logoTex.colorSpace = SRGBColorSpace;
  logoTex.anisotropy = 4;

  const lift = new Group(); // hydraulic lift during the turn — vertical only, never tilts
  const spin = new Group();
  spin.add(buildChair(logoTex));
  lift.add(spin);
  scene.add(lift);

  // Display floor: dark lacquered disc with a fine gold rim and a soft contact shadow (the spotlight adds the warm pool)
  const floor = new Mesh(new CircleGeometry(1.32, 96), new MeshPhysicalMaterial({ color: 0x040404, metalness: 0, roughness: 0.8, clearcoat: 0.35, clearcoatRoughness: 0.35, envMapIntensity: 0.1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.002; scene.add(floor);
  const floorRing = new Mesh(new TorusGeometry(1.32, 0.012, 10, 160), new MeshStandardMaterial({ color: 0xd8b56c, metalness: 1, roughness: 0.25 }));
  floorRing.rotation.x = Math.PI / 2; scene.add(floorRing);
  const shadow = new Mesh(new PlaneGeometry(2.1, 2.1), new MeshBasicMaterial({
    map: radialTexture([[0, "rgba(0,0,0,0.9)"], [0.42, "rgba(0,0,0,0.55)"], [1, "rgba(0,0,0,0)"]]),
    transparent: true, depthWrite: false,
  }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.003; scene.add(shadow);

  let disposed = false, angle = START, raf = 0;
  function render() {
    if (disposed) return;
    spin.rotation.y = angle;
    renderer.render(scene, camera);
  }
  function resize() {
    const c = renderer.domElement, w = c.clientWidth || 400, h = c.clientHeight || 400;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    render();
  }
  resize();
  window.addEventListener("resize", resize);

  function spinOnce(ms = 1100) {
    cancelAnimationFrame(raf);
    return new Promise((resolve) => {
      if (disposed) return resolve();
      const t0 = performance.now();
      (function frame(now) {
        const p = Math.min(1, (now - t0) / ms);
        const e = easeInOut(p);
        angle = START + e * Math.PI * 2;
        const up = Math.sin(p * Math.PI);
        lift.position.y = up * 0.07;
        shadow.scale.setScalar(1 - up * 0.08);
        shadow.material.opacity = 1 - up * 0.25;
        render();
        if (p < 1 && !disposed) raf = requestAnimationFrame(frame);
        else { angle = START; lift.position.y = 0; resolve(); }
      })(t0);
    });
  }

  const ready = new Promise((resolve) => {
    const startAt = performance.now();
    (function wait() {
      if (disposed) return resolve(false);
      if (logoReady || performance.now() - startAt > 2000) {
        renderer.compile(scene, camera);
        render();
        container.classList.add("has-3d");
        resolve(true);
      } else setTimeout(wait, 50);
    })();
  });

  return {
    ready,
    spin: spinOnce,
    setAngle(a) { angle = START + a; render(); }, // for previews
    // still image of the resting pose, shown instantly on the next page while it loads
    poster() {
      try {
        render();
        const src = renderer.domElement, k = Math.min(1, 640 / src.width);
        const c = document.createElement("canvas");
        c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
        c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
        return c.toDataURL("image/webp", 0.85);
      } catch (e) { return null; }
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      envTex.dispose(); pmrem.dispose(); logoTex.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
