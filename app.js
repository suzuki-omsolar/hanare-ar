import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Sky } from "three/addons/objects/Sky.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

// ---------------------------------------------------------------- 定数
const CX = 10.4, CY = 3.2;          // 平面図座標 → 3D の原点
const OM_X = 12.06;                 // 断面の位置（OMダクトの中心）
const NORTH_OFFSET = 23;            // 平面図の上は真北から時計回りに約23°
const LAT = 36.04, LON = 138.11;    // 諏訪
const P = (x, y, z) => new THREE.Vector3(x - CX, z, y - CY); // 平面図(x,y,z) → three
const zUpper = (y) => 7.76 - 0.3 * (y - 0.455);
const FL1 = 0.556, FL_DK = 1.006, FL_LOW = 0.406, FL2 = 3.836;

const isMobile = matchMedia("(max-width: 720px)").matches || /iPhone|iPad|Android/i.test(navigator.userAgent);
const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isAndroid = /Android/i.test(navigator.userAgent);

const state = { view: "all", season: "summer", people: "on", om: "off" };

// ---------------------------------------------------------------- 描画の準備
const canvas = document.getElementById("c");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, isMobile ? 1.6 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(isMobile ? 52 : 36, innerWidth / innerHeight, 0.1, 2000);
// 画面の縦横比に合わせて、家（幅およそ23m）が収まる距離を決める
function homeView() {
  const aspect = innerWidth / innerHeight;
  const vf = THREE.MathUtils.degToRad(camera.fov);
  const hf = 2 * Math.atan(Math.tan(vf / 2) * aspect);
  const need = Math.max(12.5 / Math.tan(hf / 2), 9.5 / Math.tan(vf / 2));
  const dir = new THREE.Vector3(20, 15, 27).normalize();
  return [dir.multiplyScalar(Math.max(37, need)), new THREE.Vector3(0.5, aspect < 0.8 ? 1.0 : 2.2, 0.5)];
}
camera.position.copy(homeView()[0]);
const controls = new OrbitControls(camera, canvas);
controls.target.copy(homeView()[1]);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 6;
controls.maxDistance = 110;
controls.maxPolarAngle = Math.PI * 0.49;
controls.update();

// 空（背景はやわらかいグラデーション、Sky は環境光づくり用）
const sky = new Sky();
sky.scale.setScalar(1000);
const BG = {
  summer: ["#7fa9d2", "#c9dbe9", "#eef1ee"],
  winter: ["#9cb8d6", "#d6e2ec", "#f3f4f3"],
  night: ["#060c18", "#0f1a2e", "#22304a"],
};
const bgTex = {};
function gradientTex(key) {
  if (bgTex[key]) return bgTex[key];
  const cv = document.createElement("canvas");
  cv.width = 4; cv.height = 512;
  const g = cv.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 0, 512);
  const [a, b, c] = BG[key];
  gr.addColorStop(0, a); gr.addColorStop(0.55, b); gr.addColorStop(1, c);
  g.fillStyle = gr; g.fillRect(0, 0, 4, 512);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return (bgTex[key] = t);
}
const pmrem = new THREE.PMREMGenerator(renderer);
let envRT = null;

// 光
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(isMobile ? 2048 : 4096, isMobile ? 2048 : 4096);
const sc = sun.shadow.camera;
sc.left = -19; sc.right = 19; sc.top = 19; sc.bottom = -19; sc.near = 1; sc.far = 120;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
sun.shadow.radius = 4;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xdfe9f5, 0x8a7b62, 0.35);
scene.add(hemi);

// 夜の室内灯
const lampSpots = [
  [15.2, 6.0, 2.9], [13.8, 2.5, 2.6], [15.5, 2.6, 6.2], [8.2, 7.4, 2.6], [10.6, 3.9, 2.6], [6.9, 3.5, 2.5],
  [15.0, 8.5, 2.9], [8.5, 1.0, 2.5], [2.7, 6.2, 3.0],
];
const lamps = lampSpots.map(([x, y, z]) => {
  const l = new THREE.PointLight(0xffc98a, 0, 9, 1.6);
  l.position.copy(P(x, y, z));
  scene.add(l);
  return l;
});
const fireLight = new THREE.PointLight(0xff8a3a, 0, 6, 1.5);
fireLight.position.copy(P(13.78, 5.55, 1.0));
scene.add(fireLight);

// 星と月
const stars = (() => {
  const g = new THREE.BufferGeometry();
  const n = 1400, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * 0.95);
    a.set([Math.sin(ph) * Math.cos(th) * 600, Math.cos(ph) * 600, Math.sin(ph) * Math.sin(th) * 600], i * 3);
  }
  g.setAttribute("position", new THREE.BufferAttribute(a, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ color: 0xe8ecff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.85, depthWrite: false }));
})();
stars.visible = false;
scene.add(stars);
const moon = new THREE.Mesh(new THREE.CircleGeometry(14, 48), new THREE.MeshBasicMaterial({ color: 0xfdf6e0, fog: false }));
moon.visible = false;
scene.add(moon);

// ---------------------------------------------------------------- 太陽の位置
function sunPosition(utcMs) {
  const rad = Math.PI / 180;
  const d = utcMs / 86400000 + 2440587.5 - 2451545.0;
  const g = (357.529 + 0.98560028 * d) * rad;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad;
  const e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = 18.697374558 + 24.06570982441908 * d;
  const ha = ((gmst * 15 + LON) * rad - ra);
  const lat = LAT * rad;
  const alt = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.cos(dec) * Math.sin(ha), Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.cos(ha) * Math.sin(lat));
  return { alt: alt / rad, az: ((az / rad) + 360) % 360 };
}
function dirFromAzAlt(az, alt) {
  const phi = (az - NORTH_OFFSET) * Math.PI / 180, h = alt * Math.PI / 180;
  return new THREE.Vector3(Math.sin(phi) * Math.cos(h), Math.sin(h), -Math.cos(phi) * Math.cos(h));
}
const SUN = {
  summer: sunPosition(Date.UTC(2026, 6, 25, 1, 0)),   // 7/25 10:00 JST
  winter: sunPosition(Date.UTC(2026, 0, 20, 1, 0)),   // 1/20 10:00 JST
};

// ---------------------------------------------------------------- モデル
const loader = new GLTFLoader();
const models = {};
const MODEL_FILE = { all: "models/hanare.glb", cutE: "models/hanare_cutE.glb", cutW: "models/hanare_cutW.glb" };
const bar = document.getElementById("bar"), pct = document.getElementById("pct");
let current = null;
const anim = { kids: [] };

function prepare(gltf) {
  const root = gltf.scene;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const name = o.name || o.parent?.name || "";
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    o.castShadow = true;
    o.receiveShadow = true;
    for (const m of mats) {
      if (m.name === "glass" || m.name === "water" || m.name === "glass_dark" || m.name === "wine") {
        m.depthWrite = false;
        if (m.name === "glass") { m.envMapIntensity = 1.4; }
      }
      if (m.name === "glass" || m.name === "water") o.castShadow = false;
      if (m.name === "roof" || m.name === "solar" || m.name === "stainless") m.envMapIntensity = 1.2;
    }
    if (name.startsWith("base__")) o.castShadow = false;
  });
  // グループ（ノード名の "__" の前）
  const groups = [];
  root.traverse((o) => {
    const n = o.name || "";
    if (n.includes("__") && o.parent && !(o.parent.name || "").includes("__")) {
      o.userData.group = n.split("__")[0];
      groups.push(o);
      if (n.includes("kid_run")) o.userData.kid = true;
    }
  });
  root.userData.groups = groups;
  return root;
}

function loadModel(key, onProgress) {
  if (models[key]) return Promise.resolve(models[key]);
  return new Promise((res, rej) => {
    loader.load(MODEL_FILE[key], (g) => { models[key] = prepare(g); res(models[key]); }, onProgress, rej);
  });
}

function visibleFor(g, view, season, ppl) {
  if (g.startsWith("ppl_")) {
    if (!ppl) return false;
    const [, s, lvl] = g.split("_");
    if (s !== season) return false;
    if (view === "f1" && lvl === "f2") return false;
    return true;
  }
  if ((g === "roof" || g === "roof_snow" || g === "ceil") && (view === "noroof" || view === "f1")) return false;
  if (g === "f2" && view === "f1") return false;
  if ((g === "snow_ground" || g === "roof_snow") && season === "summer") return false;
  if (g === "leaf" && season !== "summer") return false;
  if (g === "fire" && season === "summer") return false;
  return true;
}

function applyVisibility() {
  if (!current) return;
  anim.kids = [];
  for (const o of current.userData.groups) {
    o.visible = visibleFor(o.userData.group, state.view, state.season, state.people === "on");
    if (o.userData.kid && o.visible) {
      if (!o.userData.base) o.userData.base = o.position.clone();
      anim.kids.push(o);
    }
  }
}

async function showView() {
  const key = state.view === "cutE" || state.view === "cutW" ? state.view : "all";
  const m = await loadModel(key);
  if (current !== m) {
    if (current) scene.remove(current);
    current = m;
    scene.add(m);
  }
  applyVisibility();
  airflow.setClip(state.view);
}

// ---------------------------------------------------------------- 季節・時刻
function applySeason() {
  const s = state.season;
  document.body.classList.toggle("night", s === "night");
  const u = sky.material.uniforms;
  let dir;
  if (s === "night") {
    scene.background = gradientTex("night");
    stars.visible = true;
    moon.visible = true;
    dir = dirFromAzAlt(135, 38);
    sun.color.set(0xb7c6ff);
    sun.intensity = 1.1;
    hemi.color.set(0x3a4c78); hemi.groundColor.set(0x1a1c22); hemi.intensity = 0.4;
    renderer.toneMappingExposure = 1.05;
    lamps.forEach((l) => (l.intensity = 9));
    fireLight.intensity = 6;
    // 月の円盤は、最初の視点から見える空（北西寄りの上空）に置く
    moon.position.set(-300, 330, -380);
    moon.lookAt(0, 0, 0);
    setEnv(nightEnv());
    setNightMaterials(true);
  } else {
    const sp = SUN[s];
    dir = dirFromAzAlt(sp.az, sp.alt);
    scene.background = gradientTex(s);
    stars.visible = false;
    moon.visible = false;
    u.sunPosition.value.copy(dir);
    if (s === "summer") {
      u.turbidity.value = 7; u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.8;
      sun.color.set(0xfff1dc); sun.intensity = 3.0;
      hemi.color.set(0xdfeaf6); hemi.groundColor.set(0x8a7b62); hemi.intensity = 0.45;
      renderer.toneMappingExposure = 0.62;
    } else {
      u.turbidity.value = 2.5; u.rayleigh.value = 2.2; u.mieCoefficient.value = 0.003; u.mieDirectionalG.value = 0.85;
      sun.color.set(0xffe6c8); sun.intensity = 2.6;
      hemi.color.set(0xe4ecf7); hemi.groundColor.set(0xd9dde2); hemi.intensity = 0.5;
      renderer.toneMappingExposure = 0.6;
    }
    lamps.forEach((l) => (l.intensity = 0));
    fireLight.intensity = s === "winter" ? 2.5 : 0;
    setEnv(dayEnv());
    setNightMaterials(false);
  }
  sun.position.copy(dir.clone().multiplyScalar(60));
  sun.target.position.set(0, 0, 0);
  applyVisibility();
  airflow.setSeason(s);
  updateCaption();
}

function setEnv(rt) {
  scene.environment = rt.texture;
}
let _dayEnv = null, _nightEnv = null;
function dayEnv() {
  // 現在の空から環境光をつくる（季節ごとに作り直し）
  if (_dayEnv) _dayEnv.dispose();
  const s = new THREE.Scene();
  const sk = new Sky();
  sk.scale.setScalar(1000);
  sk.material.uniforms = THREE.UniformsUtils.clone(sky.material.uniforms);
  s.add(sk);
  _dayEnv = pmrem.fromScene(s, 0.02);
  return _dayEnv;
}
function nightEnv() {
  if (_nightEnv) return _nightEnv;
  const s = new THREE.Scene();
  s.background = new THREE.Color(0x101a2e);
  const h = new THREE.Mesh(new THREE.SphereGeometry(50, 16, 8), new THREE.MeshBasicMaterial({ color: 0x0c1220, side: THREE.BackSide }));
  s.add(h);
  _nightEnv = pmrem.fromScene(s, 0.04);
  return _nightEnv;
}
function eachMat(fn) {
  for (const m of Object.values(models)) m.traverse((o) => {
    if (!o.isMesh) return;
    (Array.isArray(o.material) ? o.material : [o.material]).forEach(fn);
  });
}
function setNightMaterials(on) {
  eachMat((m) => {
    if (m.name === "glass") {
      m.emissive = new THREE.Color(on ? 0xffbf70 : 0x000000);
      m.emissiveIntensity = on ? 0.55 : 0;
      m.opacity = on ? 0.55 : 0.22;
    }
    if (m.name === "lamp") m.emissiveIntensity = on ? 1 : 0.35;
    if (m.userData.envBase === undefined) m.userData.envBase = m.envMapIntensity ?? 1;
    m.envMapIntensity = m.userData.envBase * (on ? 0.35 : 1);
  });
}

// ---------------------------------------------------------------- OMソーラーの空気の流れ
const airflow = (() => {
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);

  const COOL = new THREE.Color(0x2f8fe0), WARM = new THREE.Color(0xff9d55), HOT = new THREE.Color(0xff8048);
  const N = isMobile ? 420 : 700, TRAIL = 4;

  // 柔らかい光の粒（矢印は使わない）
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(N * TRAIL * 3), col = new Float32Array(N * TRAIL * 3), alp = new Float32Array(N * TRAIL), siz = new Float32Array(N * TRAIL);
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  geo.setAttribute("aAlpha", new THREE.BufferAttribute(alp, 1));
  geo.setAttribute("aSize", new THREE.BufferAttribute(siz, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uPR: { value: renderer.getPixelRatio() } },
    vertexShader: `attribute float aAlpha; attribute float aSize; varying vec3 vC; varying float vA;
      void main(){ vC=color; vA=aAlpha; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*mv;
      gl_PointSize = aSize * uPR * (440.0 / -mv.z); }`.replace("void main", "uniform float uPR;\nvoid main"),
    fragmentShader: `varying vec3 vC; varying float vA;
      void main(){ float d=length(gl_PointCoord-0.5); float a=smoothstep(0.5,0.0,d); a=pow(a,1.8); gl_FragColor=vec4(vC, a*vA); }`,
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.NormalBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  group.add(points);

  // 暖まり（涼しさ）が広がるもや：床から上へ水位のように満ちていく
  const hazeMat = new THREE.ShaderMaterial({
    uniforms: { uLevel: { value: 0 }, uColor: { value: new THREE.Color(0xffa860) }, uStrength: { value: 0.2 }, uCY: { value: CY } },
    vertexShader: `varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform float uLevel; uniform vec3 uColor; uniform float uStrength; uniform float uCY; varying vec3 vW;
      void main(){ float py = vW.z + uCY; float roofZ = 7.76 - 0.3*(py-0.455) - 0.3; if (py>8.2) roofZ = 3.6;
        if (vW.y > roofZ) discard;
        float f = smoothstep(uLevel+0.6, uLevel-0.6, vW.y);
        float edge = 0.6 + 0.4*smoothstep(0.0, 2.5, uLevel - vW.y);
        gl_FragColor = vec4(uColor, f*uStrength*edge); }`,
    transparent: true, depthWrite: false, side: THREE.BackSide,
  });
  const hazeBoxes = [
    [12.15, 18.10, 0.55, 4.48, FL_DK + 0.02, 3.50],     // DK
    [12.15, 18.10, 4.62, 9.02, FL_LOW + 0.02, 7.40],    // リビング・土間・吹抜
    [12.15, 18.10, 0.55, 4.48, FL2 + 0.02, 7.65],       // ロフト
  ].map(([x0, x1, y0, y1, z0, z1]) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, z1 - z0, y1 - y0), hazeMat);
    m.position.copy(P((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2));
    m.renderOrder = 2;
    group.add(m);
    return m;
  });

  // 経路（平面図座標）。temp: 0=涼しい 1=暖かい
  const V = (x, y, z) => P(x, y, z);
  function pathWinter(xi, branch) {
    const pts = [
      V(xi, 9.6, 4.9), V(xi, 9.0, zUpper(9.0) - 0.08), V(xi, 6.5, zUpper(6.5) - 0.08), V(xi, 3.5, zUpper(3.5) - 0.08),
      V((xi + 12.85) / 2, 0.75, zUpper(0.75) - 0.12), V(12.85, 1.4, zUpper(1.4) - 0.45), V(12.85, 1.4, FL2 + 0.9),
      V(12.4, 1.1, FL2 + 0.4), V(12.06, 0.75, FL2 + 0.2), V(12.06, 0.75, 2.0), V(12.06, 0.75, 0.32),
    ];
    const B = {
      dk: [V(13.2, 1.4, 0.25), V(14.6, 2.4, 0.25), V(15.2, 1.2, 0.5), V(15.1, 1.25, FL_DK + 0.1), V(15.4, 2.0, 2.3), V(15.8, 3.6, 3.2), V(15.5, 4.8, 4.4), V(15.6, 3.0, 5.8)],
      liv: [V(13.0, 3.0, 0.25), V(15.2, 5.8, 0.25), V(17.4, 6.6, 0.3), V(17.75, 6.6, FL1 + 0.08), V(16.8, 6.3, 1.6), V(15.6, 6.0, 3.4), V(15.2, 5.0, 5.0), V(16.2, 2.6, 6.2)],
      doma: [V(13.0, 3.5, 0.25), V(14.2, 7.6, 0.22), V(14.8, 8.75, 0.25), V(14.9, 8.85, FL_LOW + 0.08), V(14.6, 8.0, 1.8), V(14.2, 6.8, 3.6), V(14.4, 5.4, 5.4), V(14.8, 3.2, 6.5)],
    }[branch];
    const all = pts.concat(B);
    const n = all.length;
    return { pts: all, temp: (u) => Math.min(1, Math.max(0.08, (u * n - 1) / 3.5)), speed: 1.6 };
  }
  function pathSummerAC(kind, k) {
    let pts;
    if (kind === "ac1") {
      pts = [V(12.15, 6.15 + k * 0.15, 3.1), V(13.4, 6.2 + k * 0.3, 2.7), V(15.2, 6.4 + k * 0.4, 1.5), V(16.9, 7.4, 0.95),
        V(16.4, 8.6, 0.9), V(14.0, 8.4, 1.1), V(13.3, 7.0, 2.2), V(13.6, 5.6, 4.2), V(14.8, 4.0, 5.6), V(14.4, 2.4, 6.6),
        V(13.4, 1.6, 6.6), V(12.85, 1.4, FL2 + 1.6), V(12.85, 1.4, zUpper(1.4) - 0.3), V(12.85, 0.5, zUpper(0.5) + 0.3), V(12.85, -1.0, zUpper(0.0) + 0.9)];
    } else if (kind === "ac1dk") {
      pts = [V(12.15, 6.0, 3.1), V(13.3, 5.4, 2.6), V(14.3, 4.3, 2.1), V(15.5, 2.9, 1.9), V(17.0, 1.7, 2.1), V(17.3, 3.6, 2.9),
        V(16.4, 4.7, 3.6), V(16.0, 5.4, 4.6), V(15.6, 3.4, 6.2), V(13.6, 1.6, 6.6), V(12.85, 1.4, FL2 + 1.6),
        V(12.85, 1.4, zUpper(1.4) - 0.3), V(12.85, 0.5, zUpper(0.5) + 0.3), V(12.85, -1.0, zUpper(0.0) + 0.9)];
    } else {
      pts = [V(17.45, 0.80, 6.15), V(17.2, 1.9, 5.3), V(16.3, 3.0, 4.3), V(15.6, 4.2, 4.15), V(15.2, 5.3, 3.8), V(14.8, 6.6, 2.4),
        V(15.6, 7.4, 1.4), V(16.6, 6.2, 2.6), V(16.2, 4.9, 4.8), V(15.0, 2.6, 6.5), V(13.6, 1.5, 6.6), V(12.85, 1.4, FL2 + 1.6),
        V(12.85, 1.4, zUpper(1.4) - 0.3), V(12.85, 0.5, zUpper(0.5) + 0.3), V(12.85, -1.0, zUpper(0.0) + 0.9)];
    }
    const n = pts.length;
    return { pts, temp: (u) => Math.max(0, Math.min(0.85, (u - 0.35) * 1.6)), speed: 1.3 };
  }
  function pathSummerRoof(xi) {
    const pts = [V(xi, 9.6, 4.9), V(xi, 9.0, zUpper(9.0) - 0.08), V(xi, 5.0, zUpper(5.0) - 0.08), V(xi, 1.4, zUpper(1.4) - 0.08),
      V(xi, 0.4, zUpper(0.4) + 0.05), V(xi, -0.6, zUpper(0.0) + 0.7)];
    return { pts, temp: (u) => 0.55 + 0.45 * u, speed: 1.8, hot: true };
  }

  // 経路を弧長で等間隔に取り直す
  function sample(path) {
    const curve = new THREE.CatmullRomCurve3(path.pts, false, "centripetal", 0.5);
    const len = curve.getLength();
    const M = Math.max(60, Math.ceil(len * 12));
    const s = curve.getSpacedPoints(M);
    return { s, len, temp: path.temp, speed: path.speed, hot: path.hot, x: s.map((v) => v.x) };
  }

  let paths = [], parts = [], season = "summer", clipView = "all", t0 = performance.now();
  function build(se) {
    season = se;
    paths = [];
    if (se === "summer") {
      for (let k = 0; k < 3; k++) paths.push(sample(pathSummerAC("ac1", k)));
      paths.push(sample(pathSummerAC("ac1dk", 0)));
      paths.push(sample(pathSummerAC("ac2", 0)));
      for (const xi of [12.8, 14.6, 16.4]) paths.push(sample(pathSummerRoof(xi)));
      hazeMat.uniforms.uColor.value.set(0x6fb6ec);
      hazeMat.uniforms.uStrength.value = 0.16;
    } else {
      for (const xi of [12.6, 14.2, 15.8, 17.4]) for (const b of ["dk", "liv", "doma"]) paths.push(sample(pathWinter(xi, b)));
      hazeMat.uniforms.uColor.value.set(0xffa25a);
      hazeMat.uniforms.uStrength.value = se === "night" ? 0.24 : 0.2;
    }
    parts = [];
    for (let i = 0; i < N; i++) {
      const p = paths[i % paths.length];
      parts.push({ p, u: Math.random(), j: new THREE.Vector3((Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.35),
        v: 0.75 + Math.random() * 0.5, sz: (season === "summer" ? 0.8 : 0.6) + Math.random() * 0.6 });
    }
    t0 = performance.now();
  }
  build("summer");

  const tmp = new THREE.Vector3(), c = new THREE.Color();
  function at(p, u, out) {
    const f = Math.min(p.s.length - 1.001, Math.max(0, u * (p.s.length - 1)));
    const i = Math.floor(f), r = f - i;
    return out.copy(p.s[i]).lerp(p.s[i + 1], r);
  }
  function update(dt, now) {
    if (!group.visible) return;
    const cutX = clipView === "cutE" ? OM_X - CX : null;
    let k = 0;
    for (const q of parts) {
      q.u += (dt * q.p.speed * q.v) / q.p.len;
      if (q.u > 1) { q.u -= 1; }
      for (let tr = 0; tr < TRAIL; tr++) {
        const u = q.u - tr * (0.18 / q.p.len);
        const idx = k * TRAIL + tr;
        if (u < 0) { alp[idx] = 0; continue; }
        at(q.p, u, tmp).add(q.j);
        // 断面（東）では西側に出た粒を消す
        let a = Math.min(1, u * 14) * Math.min(1, (1 - u) * 6) * (1 - tr / TRAIL) * (tr === 0 ? 0.95 : 0.55);
        if (cutX !== null && tmp.x < cutX - 0.05) a = 0;
        pos[idx * 3] = tmp.x; pos[idx * 3 + 1] = tmp.y; pos[idx * 3 + 2] = tmp.z;
        const tt = q.p.temp(u);
        c.copy(COOL).lerp(q.p.hot ? HOT : WARM, tt);
        col[idx * 3] = c.r; col[idx * 3 + 1] = c.g; col[idx * 3 + 2] = c.b;
        alp[idx] = a * 0.78;
        siz[idx] = q.sz * (tr === 0 ? 1 : 0.8 - tr * 0.12);
      }
      k++;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.attributes.aAlpha.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
    // もやの水位：14秒かけて床から天井へ満ち、少し保ってから戻る
    const T = ((now - t0) / 1000) % 18;
    const lvl = T < 14 ? 0.4 + (T / 14) * 7.2 : 7.6;
    hazeMat.uniforms.uLevel.value = lvl;
    hazeMat.uniforms.uStrength.value = (season === "summer" ? 0.07 : 0.15) * (T > 16.5 ? (18 - T) / 1.5 : 1);
  }
  return {
    group, update,
    setSeason(s) { if ((s === "summer") !== (season === "summer")) build(s); else season = s; },
    setClip(v) { clipView = v; hazeBoxes.forEach((b) => (b.visible = v === "cutE" || v === "noroof" || v === "f1")); },
    show(on) { group.visible = on; if (on) t0 = performance.now(); },
  };
})();

// ---------------------------------------------------------------- 部屋の隅の陰影（パソコンのみ）
let composer = null;
if (!isMobile) {
  try {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
    gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.0, scale: 1.0, samples: 12 });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    gtao.blendIntensity = 0.85;
    const orig = gtao.render.bind(gtao);
    gtao.render = (...a) => {   // 空気の粒・もやは陰影の計算から外す
      const v = airflow.group.visible, sv = stars.visible;
      airflow.group.visible = false; stars.visible = false;
      orig(...a);
      airflow.group.visible = v; stars.visible = sv;
    };
    composer.addPass(gtao);
    composer.addPass(new OutputPass());
  } catch (e) { console.warn("AO off", e); composer = null; }
}

// ---------------------------------------------------------------- 説明文
const CAP = {
  om_summer: "1階・2階のエアコンの<em>涼しい風</em>が家じゅうをめぐり、上にたまった熱気はOMソーラーが屋根裏から吸い込んで外へ逃がします。",
  om_winter: "屋根の軒先から入った外気が、屋根の上で<em>お日さまの熱</em>を受けて暖まり、ダクトで床下へ。床からじんわり、家全体が暖まっていきます。",
  om_night: "昼に屋根で集めた熱を床下にたくわえ、夜まで<em>床から</em>ゆっくり家を暖めます。",
  cutE: "OMダクトを半分に割る位置で、家を東西に切っています。こちらは東側（DK・リビング・ロフト）。",
  cutW: "OMダクトを半分に割る位置で、家を東西に切っています。こちらは西側（玄関・寝室・水まわり）。",
};
function updateCaption() {
  let t = "";
  if (state.om === "on") t = CAP["om_" + state.season];
  else if (state.view === "cutE" || state.view === "cutW") t = CAP[state.view];
  document.getElementById("caption").innerHTML = t;
}

// ---------------------------------------------------------------- カメラの移動
let camTween = null;
function flyTo(pos, tgt, ms = 1400) {
  camTween = { a: camera.position.clone(), b: pos, ta: controls.target.clone(), tb: tgt, start: performance.now(), ms };
}
const far = () => (innerWidth / innerHeight < 0.8 ? 1.9 : 1.0);
function pull(pos, tgt) { return [tgt.clone().add(pos.clone().sub(tgt).multiplyScalar(far())), tgt]; }
const VIEWS = {
  cutE: () => pull(P(-5.5, 1.0, 10.5), P(15.0, 4.6, 3.2)),
  cutW: () => pull(P(29.0, 1.0, 10.5), P(8.0, 4.4, 2.0)),
};

// ---------------------------------------------------------------- UI
document.querySelectorAll(".opts").forEach((box) => {
  box.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const key = box.dataset.key, v = b.dataset.v;
    box.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    const prevView = state.view;
    state[key] = v;
    if (key === "om" && v === "on" && state.view !== "cutE") {
      state.view = "cutE";
      syncButtons();
    }
    if (key === "season") applySeason();
    if (key === "om") { airflow.show(v === "on"); }
    if (key === "view" || state.view !== prevView) {
      await showView();
      if (VIEWS[state.view]) { const [p, t] = VIEWS[state.view](); flyTo(p, t); }
      else if (prevView === "cutE" || prevView === "cutW") { const [p, t] = homeView(); flyTo(p, t); }
    }
    applyVisibility();
    updateCaption();
  });
});
function syncButtons() {
  document.querySelectorAll(".opts").forEach((box) => {
    box.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.v === state[box.dataset.key]));
  });
}
const panel = document.getElementById("panel");
document.getElementById("fold").addEventListener("click", () => panel.classList.toggle("closed"));

// AR
function arFile(ext) {
  const ppl = state.people === "on" ? "p" : "n";
  return `models/ar/${state.view}_${state.season}_${ppl}.${ext}`;
}
document.getElementById("arBtn").addEventListener("click", () => {
  if (isIOS) {
    const a = document.getElementById("arLink");
    a.href = arFile("usdz") + "#allowsContentScaling=1";
    a.click();
  } else if (isAndroid) {
    const url = new URL(arFile("glb"), location.href).href;
    const fallback = location.href;
    const intent = `intent://arvr.google.com/scene-viewer/1.0?file=${encodeURIComponent(url)}&mode=ar_preferred&resizable=true&title=${encodeURIComponent("SUWAMIRAI HANARE")}#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(fallback)};end;`;
    location.href = intent;
  } else {
    document.getElementById("qr").hidden = false;
  }
});
document.getElementById("qrClose").addEventListener("click", () => (document.getElementById("qr").hidden = true));

// ---------------------------------------------------------------- ループ
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const now = performance.now();
  if (camTween) {
    const k = Math.min(1, (now - camTween.start) / camTween.ms), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    camera.position.lerpVectors(camTween.a, camTween.b, e);
    controls.target.lerpVectors(camTween.ta, camTween.tb, e);
    if (k >= 1) camTween = null;
  }
  controls.update();
  // 子どもが走る
  for (const o of anim.kids) {
    const ph = now / 1000 * 1.4 + (o.name.endsWith("2") ? 1.7 : 0);
    o.position.copy(o.userData.base);
    o.position.x += Math.sin(ph) * 0.9;
    o.position.z += Math.cos(ph * 0.7) * 0.5;
    o.position.y += Math.abs(Math.sin(ph * 5)) * 0.06;
  }
  if (state.season !== "summer") fireLight.intensity = (state.season === "night" ? 6 : 2.5) * (0.85 + 0.15 * Math.sin(now / 90) * Math.sin(now / 37));
  airflow.update(dt, now);
  if (composer) composer.render(); else renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function fitCamera() {
  camera.aspect = innerWidth / innerHeight;
  // パソコンでは左のパネルの分だけ、家を右に寄せて見せる
  if (!isMobile && innerWidth > 900) camera.setViewOffset(innerWidth, innerHeight, -200, 0, innerWidth, innerHeight);
  else if (innerWidth / innerHeight < 0.8) camera.setViewOffset(innerWidth, innerHeight, 0, innerHeight * 0.07, innerWidth, innerHeight);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
addEventListener("resize", () => { fitCamera(); if (composer) composer.setSize(innerWidth, innerHeight); });
fitCamera();

// ---------------------------------------------------------------- 起動
(async () => {
  try {
    await loadModel("all", (e) => {
      if (e.total) { const p = Math.round((e.loaded / e.total) * 100); bar.style.width = p + "%"; pct.textContent = p + "%"; }
      else { pct.textContent = (e.loaded / 1e6).toFixed(1) + " MB"; }
    });
  } catch (err) {
    pct.textContent = "読み込めませんでした：" + err;
    return;
  }
  await showView();
  applySeason();
  document.getElementById("loading").classList.add("done");
  if (isMobile) panel.classList.add("closed");
  frame();
  // 断面モデルは裏で先に読んでおく
  setTimeout(() => { loadModel("cutE"); loadModel("cutW"); }, 2500);
})();
