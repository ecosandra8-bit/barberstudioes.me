// Source for public/assets/clipper3d.js — realistic 3D barber clipper for the intro loader.
// Rebuild: see the build command at the top of tools/chair3d/chair3d.src.js (both 3D files are bundled together
// so they share one three.js chunk in public/assets/3d/). buildClipper() is also used by the home intro (tools/intro3d).
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, InstancedMesh, Object3D,
  MeshPhysicalMaterial, MeshStandardMaterial, MeshBasicMaterial, DirectionalLight,
  Shape, ExtrudeGeometry, BoxGeometry, CylinderGeometry, SphereGeometry, TorusGeometry,
  CircleGeometry, CapsuleGeometry, PlaneGeometry, TubeGeometry, CatmullRomCurve3, Vector3,
  PMREMGenerator, TextureLoader, CanvasTexture, SRGBColorSpace, ACESFilmicToneMapping,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

const PERIOD = 6; // seconds per full turn — slow, elegant, seamless
const START = -0.55; // start at a three-quarter view

function bodyShape() {
  // Front silhouette: wide shoulders under the blade, gentle taper, rounded base
  const s = new Shape();
  s.moveTo(-0.46, 1.0);
  s.lineTo(0.46, 1.0);
  s.bezierCurveTo(0.48, 0.4, 0.44, -0.4, 0.36, -0.86);
  s.quadraticCurveTo(0.33, -1.02, 0.16, -1.04);
  s.lineTo(-0.16, -1.04);
  s.quadraticCurveTo(-0.33, -1.02, -0.36, -0.86);
  s.bezierCurveTo(-0.44, -0.4, -0.48, 0.4, -0.46, 1.0);
  return s;
}

function taperedTooth(w, h, d) {
  const g = new BoxGeometry(w, h, d);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) { p.setX(i, p.getX(i) * 0.42); p.setZ(i, p.getZ(i) * 0.55); }
  }
  g.translate(0, h / 2, 0);
  g.computeVertexNormals();
  return g;
}

export function buildClipper(logoTex) {
  const black = new MeshPhysicalMaterial({ color: 0x0b0a09, metalness: 0.55, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.2 });
  const gold = new MeshStandardMaterial({ color: 0xd2ad62, metalness: 1, roughness: 0.22 });
  const goldSatin = new MeshStandardMaterial({ color: 0xb8924a, metalness: 1, roughness: 0.42 });
  const chrome = new MeshStandardMaterial({ color: 0xd4d4d8, metalness: 1, roughness: 0.27, envMapIntensity: 0.55 });
  const steel = new MeshStandardMaterial({ color: 0xc9c9cc, metalness: 1, roughness: 0.28 });
  const recess = new MeshStandardMaterial({ color: 0x050505, metalness: 0.3, roughness: 0.55 });

  const clipper = new Group();
  const FRONT = 0.25; // z of the flat front face

  // Body
  const bodyGeo = new ExtrudeGeometry(bodyShape(), {
    depth: 0.36, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.06, bevelSegments: 8, curveSegments: 48,
  });
  bodyGeo.translate(0, 0, -0.18);
  // Bend the normals of the flat front/back faces so light rolls across them like a curved, polished shell
  const bn = bodyGeo.attributes.normal, bp = bodyGeo.attributes.position, v = new Vector3();
  for (let i = 0; i < bn.count; i++) {
    const nz = bn.getZ(i);
    if (Math.abs(nz) > 0.999) {
      v.set(bp.getX(i) * 1.1, bp.getY(i) * 0.12, nz).normalize();
      bn.setXYZ(i, v.x, v.y, v.z);
    }
  }
  clipper.add(new Mesh(bodyGeo, black));

  // Gold piping around the front and back faces
  const outline = bodyShape().getSpacedPoints(160);
  outline.pop();
  for (const side of [1, -1]) {
    const pts = outline.map((p) => new Vector3(p.x, p.y, side * (FRONT - 0.002)));
    const tube = new TubeGeometry(new CatmullRomCurve3(pts, true), 320, 0.011, 8, true);
    clipper.add(new Mesh(tube, gold));
  }

  // Gold collar between body and blade
  const collar = new Mesh(new RoundedBoxGeometry(1.13, 0.12, 0.58, 4, 0.035), gold);
  collar.position.y = 1.09;
  clipper.add(collar);

  // Chrome blade housing (a wedge that narrows toward the teeth)
  const prof = new Shape();
  prof.moveTo(-0.26, 0); prof.lineTo(0.26, 0); prof.lineTo(0.03, 0.3); prof.lineTo(-0.2, 0.3); prof.closePath();
  const housingGeo = new ExtrudeGeometry(prof, { depth: 0.98, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 3 });
  housingGeo.translate(0, 0, -0.49);
  const housing = new Mesh(housingGeo, chrome);
  housing.rotation.y = Math.PI / 2; // local x -> world -z, so the flat front faces +z
  housing.position.y = 1.15;
  clipper.add(housing);

  // Screws on the blade
  const screwGeo = new CylinderGeometry(0.034, 0.034, 0.02, 24);
  const slotGeo = new BoxGeometry(0.05, 0.008, 0.01);
  for (const x of [-0.27, 0.27]) {
    const screw = new Group();
    const head = new Mesh(screwGeo, steel); head.rotation.x = Math.PI / 2; screw.add(head);
    const slot = new Mesh(slotGeo, recess); slot.position.z = 0.011; slot.rotation.z = 0.5; screw.add(slot);
    screw.position.set(x, 1.27, 0.258);
    screw.rotation.x = -0.2;
    clipper.add(screw);
  }

  // Teeth: stationary blade in front, moving cutter behind
  const N = 24, SP = 0.0405, dummy = new Object3D();
  const fixed = new InstancedMesh(taperedTooth(0.026, 0.13, 0.05), chrome, N);
  const moving = new InstancedMesh(taperedTooth(0.024, 0.085, 0.04), steel, N - 1);
  for (let i = 0; i < N; i++) {
    dummy.position.set((i - (N - 1) / 2) * SP, 1.43, 0.17);
    dummy.rotation.x = 0.18; dummy.updateMatrix(); fixed.setMatrixAt(i, dummy.matrix);
    if (i < N - 1) {
      dummy.position.set((i - (N - 2) / 2) * SP, 1.43, 0.09);
      dummy.rotation.x = 0.1; dummy.updateMatrix(); moving.setMatrixAt(i, dummy.matrix);
    }
  }
  clipper.add(fixed);
  const cutter = new Group(); cutter.add(moving); clipper.add(cutter);

  // Taper lever on the right side
  const lever = new Group();
  const pivot = new Mesh(new CylinderGeometry(0.075, 0.075, 0.05, 32), gold); pivot.rotation.z = Math.PI / 2; lever.add(pivot);
  const cap = new Mesh(new CylinderGeometry(0.035, 0.035, 0.06, 24), chrome); cap.rotation.z = Math.PI / 2; cap.position.x = 0.01; lever.add(cap);
  const arm = new Mesh(new RoundedBoxGeometry(0.035, 0.44, 0.06, 2, 0.012), gold); arm.position.set(0.02, -0.2, 0); lever.add(arm);
  const knob = new Mesh(new SphereGeometry(0.05, 24, 16), gold); knob.position.set(0.03, -0.42, 0); lever.add(knob);
  lever.position.set(0.535, 0.74, 0.02);
  lever.rotation.x = -0.45;
  clipper.add(lever);

  // Logo medallions (front and back)
  const logoMat = new MeshStandardMaterial({ map: logoTex, metalness: 0.25, roughness: 0.38 });
  for (const side of [0, Math.PI]) {
    const m = new Group();
    const disc = new Mesh(new CircleGeometry(0.37, 64), recess); disc.position.z = FRONT + 0.002; m.add(disc);
    const logo = new Mesh(new CircleGeometry(0.345, 64), logoMat); logo.position.z = FRONT + 0.004; m.add(logo);
    const ring = new Mesh(new TorusGeometry(0.372, 0.02, 16, 96), gold); ring.position.z = FRONT + 0.004; m.add(ring);
    m.position.y = 0.32;
    m.rotation.y = side;
    clipper.add(m);
  }

  // Power switch (front)
  const sw = new Mesh(new RoundedBoxGeometry(0.17, 0.34, 0.03, 3, 0.012), recess);
  sw.position.set(0, -0.33, FRONT + 0.005); clipper.add(sw);
  const slider = new Mesh(new RoundedBoxGeometry(0.11, 0.13, 0.04, 3, 0.015), gold);
  slider.position.set(0, -0.25, FRONT + 0.015); clipper.add(slider);

  // Grip ridges (front and back)
  for (const side of [1, -1]) {
    for (let i = 0; i < 5; i++) {
      const y = -0.63 - i * 0.065;
      const len = 0.52 - i * 0.04;
      const ridge = new Mesh(new CapsuleGeometry(0.011, len, 4, 8), goldSatin);
      ridge.rotation.z = Math.PI / 2;
      ridge.position.set(0, y, side * (FRONT + 0.004));
      clipper.add(ridge);
    }
  }

  clipper.position.y = -0.22; // centre the model vertically
  return { clipper, cutter };
}

function shadowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, "rgba(0,0,0,0.85)");
  grd.addColorStop(0.5, "rgba(0,0,0,0.35)");
  grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new CanvasTexture(c);
}

export function mount(container, opts = {}) {
  const fixedAngle = typeof opts.angle === "number" ? opts.angle : null; // for previews/tests
  const still = !!opts.reducedMotion || fixedAngle !== null;
  let renderer;
  try {
    const canvas = document.createElement("canvas");
    canvas.className = "intro__canvas";
    canvas.setAttribute("aria-hidden", "true");
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
    container.appendChild(canvas);
  } catch (e) {
    return { ready: Promise.resolve(false), dispose() {} };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.85;

  // Studio lighting: warm key, golden rim from behind, soft cool fill
  const key = new DirectionalLight(0xfff0db, 2.4); key.position.set(2.6, 3.2, 3.4); scene.add(key);
  const rim = new DirectionalLight(0xe6c98a, 3.2); rim.position.set(-3, 1.8, -2.8); scene.add(rim);
  const rim2 = new DirectionalLight(0xffe2b0, 1.6); rim2.position.set(3.2, 0.6, -2.4); scene.add(rim2);
  const fill = new DirectionalLight(0xc8d4ff, 0.45); fill.position.set(-2.4, -0.4, 2.2); scene.add(fill);

  const camera = new PerspectiveCamera(27, 1, 0.1, 50);
  camera.position.set(0, 0.6, 7.1);
  camera.lookAt(0, -0.05, 0);

  const logoTex = new TextureLoader().load("/images/logo.webp", () => { logoReady = true; });
  logoTex.colorSpace = SRGBColorSpace;
  logoTex.anisotropy = 4;
  let logoReady = false;

  const { clipper, cutter } = buildClipper(logoTex);
  const tilt = new Group(); // fixed lean; the clipper spins around its own upright axis inside it
  tilt.rotation.set(0.1, 0, -0.12);
  const spin = new Group();
  spin.add(clipper);
  tilt.add(spin);
  scene.add(tilt);

  const shadow = new Mesh(new PlaneGeometry(1.7, 0.85), new MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 0.9 }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -1.42;
  const shadowPivot = new Group(); shadowPivot.add(shadow); scene.add(shadowPivot);

  function resize() {
    const c = renderer.domElement, w = c.clientWidth || 300, h = c.clientHeight || 300;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener("resize", resize);

  let raf = 0, t0 = performance.now(), disposed = false;
  function frame(now) {
    const t = still ? 0 : (now - t0) / 1000;
    const a = fixedAngle !== null ? fixedAngle : START + (t / PERIOD) * Math.PI * 2;
    spin.rotation.y = a;
    shadowPivot.rotation.y = a;
    tilt.position.y = Math.sin(a * 2) * 0.025; // gentle float, in step with the turn so it loops seamlessly
    shadow.material.opacity = 0.9 - Math.sin(a * 2) * 0.1;
    cutter.position.x = still ? 0 : Math.sin(now * 0.35) * 0.004; // blade running
    renderer.render(scene, camera);
    if (!still && !disposed) raf = requestAnimationFrame(frame);
  }

  const ready = new Promise((resolve) => {
    const startAt = performance.now();
    (function wait() {
      if (disposed) return resolve(false);
      if (logoReady || performance.now() - startAt > 1500) {
        renderer.compile(scene, camera);
        t0 = performance.now();
        frame(t0);
        container.classList.add("has-3d");
        resolve(true);
      } else setTimeout(wait, 40);
    })();
  });

  return {
    ready,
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
