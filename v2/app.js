import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { Sky } from "three/addons/objects/Sky.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { createPhoto } from "./photo.js";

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

const state = { view: "all", season: "summer", people: "on", om: "off", wall: "white", floor: "cherry", kitchen: "gray", mode: "orbit" };

// 端末で出し分け（SPEC_v2 F-6）：パソコン・メモリの多いスマホは2K、それ以外は1K。?q=hi / ?q=lo で指定も可
const QS = new URLSearchParams(location.search);
const TIER = QS.get("q") || (!isMobile ? "hi" : (navigator.deviceMemory >= 8 ? "hi" : "lo"));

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
const ktx2 = new KTX2Loader().setTranscoderPath("https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/basis/").detectSupport(renderer);
const loader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
const models = {};
const ALL_BYTES = { hi: 12373956, lo: 7718168 };  // hanare.glb の大きさ（読み込みの % 用）
const MODEL_NAME = { all: "hanare.glb", cutE: "hanare_cutE.glb", cutW: "hanare_cutW.glb" };
// 段階読み込み（SPEC_v2 F-5）：高画質の端末でも、まず軽い版（lo）をすぐ出し、裏で高画質版（hi）に差し替える
let loadTier = TIER === "hi" && !QS.get("q") ? "lo" : TIER;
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

const loading = {};
function loadModel(key, onProgress) {
  if (models[key]) return Promise.resolve(models[key]);
  if (loading[key]) return loading[key];
  return (loading[key] = new Promise((res, rej) => {
    loader.load(`models/${loadTier}/${MODEL_NAME[key]}`, (g) => { models[key] = prepare(g); models[key].userData.tier = loadTier; applySpec(models[key]); setNightMaterials(state.season === "night"); delete loading[key]; res(models[key]); }, onProgress, rej);
  }));
}
// 高画質版に差し替える（今の表示・仕様・季節はそのまま）
async function upgradeToHi() {
  loadTier = "hi";
  for (const key of ["all", "cutE", "cutW"]) {
    const old = models[key];
    if (old && old.userData.tier === "hi") continue;
    const g = await new Promise((res) => loader.load(`models/hi/${MODEL_NAME[key]}`, res, undefined, () => res(null)));
    if (!g) return;
    const m = prepare(g);
    m.userData.tier = "hi";
    models[key] = m;
    await applySpec(m);
    setNightMaterials(state.season === "night");
    if (current === old && old) {
      scene.remove(old);
      current = m;
      scene.add(m);
      applyVisibility();
      if (state.mode === "walk") { walk.collect(); applyWalkLight(); }
    }
    // 軽い版のメモリを返す（仕様切り替え用の質感は共用なので残す）
    if (old) old.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.dispose();
      for (const mt of Array.isArray(o.material) ? o.material : [o.material]) {
        const own = mt.userData.orig ? [mt.userData.orig.map, mt.userData.orig.normalMap] : [mt.map, mt.normalMap];
        own.forEach((t) => t && t.dispose());
        mt.dispose();
      }
    });
  }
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
    // 図面と重ねるときは、立面が隠れないように木を外す
    if (state.mode === "drawing" && (o.userData.group === "trees" || o.userData.group === "leaf")) o.visible = false;
    // 平面図と重ねるときは、カーポート・サウナの屋根も外す（下の図面が見えるように）
    if (o.userData.group === "ext") o.traverse((c) => {
      if (!c.isMesh) return;
      const mn = (Array.isArray(c.material) ? c.material[0] : c.material).name;
      c.visible = !(state.mode === "drawing" && state.sheet?.startsWith("plan") && ["roof", "soffit", "solar", "snow"].includes(mn));
    });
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
  if (state.mode === "walk") walk.collect();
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
  baseExposure = renderer.toneMappingExposure;
  applyWalkLight();
  sun.position.copy(dir.clone().multiplyScalar(60));
  sun.target.position.set(0, 0, 0);
  applyVisibility();
  airflow.setSeason(s);
  updateCaption();
}

// 室内を歩くとき：環境光（屋外の空）は壁や屋根でさえぎられないので、そのままだと室内が空の光で一様に明るく、
// 床に空が映って灰色っぽくなる。環境光を弱めて露出で補う（本格的には2晩目の光の焼き込みで解決する）
let baseExposure = 0.62;
function applyWalkLight() {
  const inside = state.mode === "walk" && state.season !== "night";
  const lm = inside && LM_ON;
  scene.environmentIntensity = inside ? (lm ? LM_ENV : 0.45) : 1;
  renderer.toneMappingExposure = baseExposure * (inside ? 1.45 : 1);
  if (LM_ON) applyLightmap(lm);
}

// ---------------------------------------------------------------- 光の焼き込み（SPEC_v2 F-3）
// Cycles で焼いた「空の光のまわり込み（間接光＋AO）」を、歩くモードの室内にライトマップとして使う。
// 太陽の直射と影はこれまでどおりリアルタイム。屋外の空の光が壁を通り抜けて室内を一様に照らす問題を、焼いた光で置き換える。
// 朝の確認が済むまでは ?lm=1 のときだけ有効（承認済みの見た目を勝手に変えないため）。?lmk=1.2 で強さ、?lmenv=0.12 で残す空の光
const LM_ON = QS.get("lm") === "1";
const LM_K = +(QS.get("lmk") || 1);
const LM_ENV = +(QS.get("lmenv") || 0.12);
let _lm = null;
function lightmapTex() {
  if (_lm) return _lm;
  return (_lm = (async () => {
    const info = await fetch("models/lightmap.json").then((r) => r.json());
    const t = await new THREE.TextureLoader().loadAsync(`models/${TIER === "hi" ? "hi" : "lo"}/lightmap.jpg`);
    t.flipY = false;               // glTF の UV の向きに合わせる
    t.channel = 1;                 // 2つ目のUV（LM）
    t.colorSpace = THREE.SRGBColorSpace;
    t.userData.scale = info.scale;
    return t;
  })());
}
async function applyLightmap(on) {
  const root = models.all;
  if (!root) return;
  const tex = on ? await lightmapTex().catch(() => null) : null;
  // 焼いた形（uv1 を持つ）だけに付ける。同じ材質を使う焼いていない形（人・木など）には、ライトマップなしの複製を渡す
  const baked = new Set();
  root.traverse((o) => { if (o.isMesh && o.geometry.attributes.uv1) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => baked.add(m)); });
  root.traverse((o) => {
    if (!o.isMesh || o.geometry.attributes.uv1) return;
    const fix = (m) => {
      if (!baked.has(m)) return m;
      m.userData.lmFree = m.userData.lmFree || m.clone();
      return m.userData.lmFree;
    };
    o.material = Array.isArray(o.material) ? o.material.map(fix) : fix(o.material);
  });
  // Blender の焼き値（白い面の明るさ）＝ three では lightMap × 1/π が掛かるので π を掛ける
  const k = tex ? tex.userData.scale * Math.PI * LM_K : 1;
  for (const m of baked) {
    if (m.lightMap !== tex || m.lightMapIntensity !== k) { m.lightMap = tex; m.lightMapIntensity = k; m.needsUpdate = true; }
  }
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
    // 室内を歩くときは、空の映り込みを弱める（環境光は屋外の空なので、室内の床に空が映りすぎる）
    m.envMapIntensity = m.userData.envBase * (on ? 0.35 : 1);
  });
}

// ---------------------------------------------------------------- 仕様の切り替え（SPEC_v2 C）
// 質感は site/v2/tex/{hi,lo}/*.ktx2。最初の質感（図面どおり）はモデルの中のものを使う
const SPEC = {
  wall: {
    white: { label: "白の塗り壁", tex: null, rough: 0.92, metal: 0 },
    gray: { label: "グレーの塗り壁", tex: "wall_ext_gray", rough: 0.92, metal: 0 },
    galva: { label: "黒のガルバリウム", tex: "wall_galva", rough: 0.42, metal: 0.55 },
    yakisugi: { label: "焼杉", tex: "wall_yakisugi", rough: 0.95, metal: 0 },
  },
  floor: {
    cherry: { tex: null }, oak: { tex: "floor_oak" }, walnut: { tex: "floor_walnut" }, pine: { tex: "floor_pine" },
  },
  kitchen: {
    gray: { color: null }, white: { color: 0xf2f0eb, rough: 0.35 }, wood: { tex: "kitchen_wood", color: 0xffffff, rough: 0.55 },
  },
};
const MAT_OF = { wall: "wall_ext", floor: "floor", kitchen: "kitchen" };
const texCache = {};
function specTex(name, normal) {
  const key = name + (normal ? "_n" : "");
  if (!texCache[key]) texCache[key] = new Promise((res) => ktx2.load(`tex/${TIER}/${key}.ktx2`, (t) => {
    t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = normal ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    res(t);
  }, undefined, () => res(null)));
  return texCache[key];
}
function matsNamed(root, name) {
  const out = [];
  root.traverse((o) => { if (o.isMesh) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { if (m.name === name && !out.includes(m)) out.push(m); }); });
  return out;
}
async function applySpec(only) {
  const roots = only ? [only] : Object.values(models);
  for (const key of ["wall", "floor", "kitchen"]) {
    const sp = SPEC[key][state[key]];
    const map = sp.tex ? await specTex(sp.tex, false) : null;
    const nmap = sp.tex && key !== "kitchen" ? await specTex(sp.tex, true) : null;
    for (const r of roots) for (const m of matsNamed(r, MAT_OF[key])) {
      const o = m.userData.orig || (m.userData.orig = { map: m.map, normalMap: m.normalMap, color: m.color.clone(), rough: m.roughness, metal: m.metalness });
      m.map = map || o.map;
      if (key !== "kitchen") m.normalMap = nmap || o.normalMap;
      if (key === "kitchen") m.color.set(sp.color === null ? o.color : sp.color); else m.color.copy(o.color);
      m.roughness = sp.rough ?? o.rough;
      m.metalness = sp.metal ?? o.metal;
      m.needsUpdate = true;
    }
  }
}

// ---------------------------------------------------------------- OMソーラーの空気の流れ
const airflow = (() => {
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);

  // パステル調（線香の煙のように淡く）
  const COOL = new THREE.Color(0x8cbfe8), WARM = new THREE.Color(0xffb38a), HOT = new THREE.Color(0xf2a292);
  const N = isMobile ? 300 : 480, TRAIL = 14, SLOW = 1 / 3;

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
      void main(){ float d=length(gl_PointCoord-0.5); float a=smoothstep(0.5,0.0,d); a=pow(a,1.3); gl_FragColor=vec4(vC, a*vA); }`,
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
      hazeMat.uniforms.uColor.value.set(0xa6d0ee);
      hazeMat.uniforms.uStrength.value = 0.16;
    } else {
      for (const xi of [12.6, 14.2, 15.8, 17.4]) for (const b of ["dk", "liv", "doma"]) paths.push(sample(pathWinter(xi, b)));
      hazeMat.uniforms.uColor.value.set(0xffc6a2);
      hazeMat.uniforms.uStrength.value = se === "night" ? 0.24 : 0.2;
    }
    parts = [];
    for (let i = 0; i < N; i++) {
      const p = paths[i % paths.length];
      parts.push({ p, u: Math.random(), j: new THREE.Vector3((Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.35),
        v: 0.75 + Math.random() * 0.5, sz: 0.6 + Math.random() * 0.35, ph: Math.random() * 6.28, ph2: Math.random() * 6.28 });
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
      q.u += (dt * q.p.speed * q.v * SLOW) / q.p.len;
      if (q.u > 1) { q.u -= 1; }
      for (let tr = 0; tr < TRAIL; tr++) {
        const u = q.u - tr * (0.11 / q.p.len);
        const idx = k * TRAIL + tr;
        if (u < 0) { alp[idx] = 0; continue; }
        at(q.p, u, tmp).add(q.j);
        // 線香の煙のようにゆらぐ（経路に沿った波＋ゆっくりした揺れ）
        const w = u * q.p.len, tw = now * 0.00025;
        tmp.x += Math.sin(w * 1.1 + q.ph + tw) * 0.13;
        tmp.y += Math.sin(w * 0.7 + q.ph2 + tw * 0.8) * 0.06;
        tmp.z += Math.cos(w * 0.9 + q.ph2 + tw * 1.2) * 0.13;
        // 断面（東）では西側に出た粒を消す
        let a = Math.min(1, u * 10) * Math.min(1, (1 - u) * 5) * Math.pow(1 - tr / TRAIL, 0.8);
        if (cutX !== null && tmp.x < cutX - 0.05) a = 0;
        pos[idx * 3] = tmp.x; pos[idx * 3 + 1] = tmp.y; pos[idx * 3 + 2] = tmp.z;
        const tt = q.p.temp(u);
        c.copy(COOL).lerp(q.p.hot ? HOT : WARM, tt);
        col[idx * 3] = c.r; col[idx * 3 + 1] = c.g; col[idx * 3 + 2] = c.b;
        alp[idx] = a * (season === "night" ? 0.42 : 0.55);
        siz[idx] = q.sz * (0.75 + tr * 0.1);
      }
      k++;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.attributes.aAlpha.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
    // もやの水位：42秒かけて床から天井へ満ち、少し保ってから戻る（以前の1/3の速さ）
    const T = ((now - t0) / 1000) % 54;
    const lvl = T < 42 ? 0.4 + (T / 42) * 7.2 : 7.6;
    hazeMat.uniforms.uLevel.value = lvl;
    hazeMat.uniforms.uStrength.value = (season === "summer" ? 0.05 : 0.09) * (T > 49.5 ? (54 - T) / 4.5 : 1);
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
    if (key === "wall" || key === "floor" || key === "kitchen") { applySpec(); updateCaption(); return; }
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

// ---------------------------------------------------------------- AR（SPEC_v2 A）：実物大と模型
// 組み合わせごとの .gltf（形と画像は共有）を build/node/make_ar_combos.mjs で作ってある。
//  Android：軽くした別のモデル（models/ar_android/）を ../android-ar.js で開く（外壁の4種まで反映。床・キッチンは図面どおり）
//  iPhone：その .gltf をページ内で読み、床・キッチンも差し替えてから USDZ に書き出して Quick Look へ
function arCombo(scale) {
  const ppl = state.people === "on" ? "p" : "n";
  return `models/ar/${state.view}_${state.season}_${ppl}_${state.wall}_${scale}.gltf`;
}
// Android 用の軽いモデル（build/node/make_ar_android.mjs で作成）。人がいない冬は朝と夜が同じ形。
// 外観と白い外壁は1ファイルの .glb、それ以外は形と画像を共有する .gltf
function androidFile(scale) {
  const ppl = state.people === "on" ? "p" : "n", season = ppl === "n" && state.season === "night" ? "winter" : state.season;
  const ext = state.view === "all" || state.wall === "white" ? "glb" : "gltf";
  return `models/ar_android/${state.view}_${season}_${ppl}_${state.wall}_${scale}.${ext}`;
}
const androidAR = isAndroid ? import("../android-ar.js") : null;
androidAR?.then((m) => m.setupAndroidAR((b) => document.querySelector(".ar2").append(b)));
const arMsg = document.getElementById("arMsg");
function arStatus(t) { arMsg.textContent = t || ""; arMsg.hidden = !t; }
let arBusy = false;
async function makeUSDZ(scale) {
  const { USDZExporter } = await import("./lib/USDZExporter.js");
  const g = await new GLTFLoader().loadAsync(arCombo(scale));
  const root = g.scene;
  // 床・キッチンを今の仕様に（ARは軽いJPEG画像を使う）
  const tl = new THREE.TextureLoader();
  const jpg = (n) => new Promise((r) => tl.load(`models/ar/tex/${n}.jpg`, (t) => { t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; r(t); }, undefined, () => r(null)));
  const fl = SPEC.floor[state.floor], kt = SPEC.kitchen[state.kitchen];
  if (fl.tex) {
    const [m, n] = await Promise.all([jpg(fl.tex), jpg(fl.tex + "_n")]);
    for (const mt of matsNamed(root, "floor")) { if (m) { m.colorSpace = THREE.SRGBColorSpace; mt.map = m; } if (n) mt.normalMap = n; mt.needsUpdate = true; }
  }
  if (kt.color !== null) {
    const m = kt.tex ? await jpg(kt.tex) : null;
    if (m) m.colorSpace = THREE.SRGBColorSpace;
    for (const mt of matsNamed(root, "kitchen")) { mt.color.set(kt.color); mt.map = m; mt.roughness = kt.rough; mt.needsUpdate = true; }
  }
  const data = await new USDZExporter().parseAsync(root, {
    quickLookCompatible: true, maxTextureSize: 1024,
    ar: { anchoring: { type: "plane" }, planeAnchoring: { alignment: "horizontal" } },
  });
  return URL.createObjectURL(new Blob([data], { type: "model/vnd.usdz+zip" }));
}
async function openAR(scale) {
  if (arBusy) return;
  if (!isIOS && !isAndroid) { document.getElementById("qr").hidden = false; return; }
  if (isAndroid) {
    (await androidAR).openAndroidAR(androidFile(scale), scale);
    return;
  }
  arBusy = true;
  arStatus("ARの準備をしています…");
  try {
    const href = await makeUSDZ(scale);
    const a = document.getElementById("arLink");
    a.href = href + (scale === "m" ? "#allowsContentScaling=1" : "#allowsContentScaling=0");
    a.click();
    arStatus("");
  } catch (e) {
    console.error(e);
    arStatus("ARを開けませんでした。ページを読み込み直してください。");
  } finally { arBusy = false; }
}
// 確認用：?artest を付けると、USDZ の書き出しだけをパソコンで試せる
if (QS.has("debug")) window.__h = { scene, models, state, renderer, camera, THREE, applySpec, noAO: () => { composer = null; } };
if (QS.has("artest")) window.__makeUSDZ = async (scale) => { const u = await makeUSDZ(scale); const b = await (await fetch(u)).blob(); return { url: u, bytes: b.size }; };
document.getElementById("arReal").addEventListener("click", () => openAR("r"));
document.getElementById("arModel").addEventListener("click", () => openAR("m"));
document.getElementById("qrClose").addEventListener("click", () => (document.getElementById("qr").hidden = true));

// ---------------------------------------------------------------- 中を歩く（SPEC_v2 B）
// 目の高さ1.5m。床の丸印をタップするとそこへ歩く。ドラッグで見回す。部屋の名前でも移動できる。
const EYE = 1.5;
const WALKABLE = new Set(["floor", "tile", "deck", "concrete", "flagstone", "ub_floor", "stair", "rug", "rug2", "deck_dark", "grass", "gravel", "concrete_dk"]);
const ROOMS = {
  //  名前: [立つ位置 x, y, 床の高さの目安], [見る先 x, y, 高さ]
  ldk: [[13.0, 7.3, FL1], [17.6, 4.0, 1.5]],
  dk: [[13.3, 3.9, FL_DK], [16.6, 2.2, 1.3]],
  doma: [[12.9, 8.5, FL_LOW], [17.6, 5.0, 1.9]],
  loft: [[17.3, 3.9, FL2], [13.6, 7.0, 2.6]],
  bed: [[6.8, 6.1, FL1], [8.6, 8.8, 0.9]],
  deck: [[9.7, -0.5, 0.45], [5.8, -3.1, 1.0]],
};
// 床に並べる丸印（移動先の候補）。平面図の座標と床の高さの目安。読み込み後に床の実際の高さに合わせ、床が無い所は捨てる
const SPOTS = [
  [13.0, 5.6, FL1], [14.9, 5.3, FL1], [16.9, 5.4, FL1], [17.4, 7.3, FL1], [13.0, 7.3, FL1],
  [13.3, 8.6, FL_LOW], [15.3, 8.6, FL_LOW], [17.3, 8.6, FL_LOW],
  [13.1, 3.9, FL_DK], [14.3, 1.4, FL_DK], [16.2, 1.5, FL_DK], [17.6, 3.9, FL_DK], [15.4, 4.0, FL_DK],
  [10.9, 3.6, FL1], [10.9, 6.3, FL1], [7.0, 3.4, FL1 - 0.15], [7.1, 6.1, FL1], [8.7, 6.0, FL1], [7.2, 8.5, FL1],
  [14.4, 1.4, FL2], [16.2, 1.6, FL2], [17.5, 2.6, FL2], [15.2, 3.9, FL2], [17.4, 4.0, FL2], [10.9, 6.6, FL2],
  [9.3, -0.8, 0.45], [8.7, -2.6, 0.45], [5.6, -0.7, 0.45], [19.7, 2.6, 0.45], [19.7, 6.6, 0.45], [19.7, 8.9, 0.45], [14.2, 9.6, 0.3],
];
const walk = (() => {
  const marker = new THREE.Group();
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.26, 48), ringMat);
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.06, 24), ringMat);
  const shadow = new THREE.Mesh(new THREE.RingGeometry(0.17, 0.3, 48), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18, depthWrite: false }));
  [ring, dot, shadow].forEach((m) => { m.rotation.x = -Math.PI / 2; m.renderOrder = 5; marker.add(m); });
  marker.visible = false;
  scene.add(marker);
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let on = false, tween = null, walkables = [], down = null, saved = null, spots = [], lastVis = 0;
  const spotGeo = new THREE.RingGeometry(0.17, 0.23, 40), spotIn = new THREE.CircleGeometry(0.05, 20);
  const spotGroup = new THREE.Group();
  spotGroup.visible = false;
  scene.add(spotGroup);
  function buildSpots() {
    spotGroup.clear();
    spots = [];
    for (const [x, y, hz] of SPOTS) {
      const gy = groundAt(x, y, hz, true);
      if (gy === null || Math.abs(gy - hz) > 0.5) continue;
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false });
      const r = new THREE.Mesh(spotGeo, mat), c = new THREE.Mesh(spotIn, mat);
      [r, c].forEach((m) => { m.rotation.x = -Math.PI / 2; m.renderOrder = 5; g.add(m); });
      g.position.copy(P(x, y, 0)); g.position.y = gy + 0.012;
      g.userData.mat = mat;
      g.visible = false;
      spotGroup.add(g);
      spots.push(g);
    }
  }
  // 見えている（壁の向こうでない）・近すぎない・遠すぎない丸印だけ出す
  let rr = 0;
  function updateSpots(now) {
    if (now - lastVis < 120) return;      // 少しずつ（1回に8個）調べて、重くしない
    lastVis = now;
    const cp = camera.position;
    for (let k = 0; k < Math.min(8, spots.length); k++) {
      const g = spots[rr++ % spots.length];
      const d = g.position.distanceTo(cp);
      let vis = d > 1.0 && d < 9;
      if (vis) {
        const dir = g.position.clone().add(new THREE.Vector3(0, 0.05, 0)).sub(cp);
        const L = dir.length();
        ray.set(cp, dir.normalize()); ray.far = L;
        const h = ray.intersectObject(current, true).find((q) => visibleObj(q.object) && !(q.object.material?.transparent));
        vis = !h || h.distance > L - 0.2;
        ray.far = Infinity;
      }
      g.visible = vis;
      g.userData.mat.opacity = vis ? THREE.MathUtils.clamp(1.25 - d / 9, 0.35, 0.9) : 0;
    }
  }
  function spotAt(cx, cy) {
    const r = canvas.getBoundingClientRect();
    let best = null, bd = 46;
    for (const g of spots) {
      if (!g.visible) continue;
      const v = g.position.clone().project(camera);
      if (v.z > 1) continue;
      const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
      const dd = Math.hypot(sx - cx, sy - cy);
      if (dd < bd) { bd = dd; best = g; }
    }
    return best;
  }

  function collect() {
    walkables = [];
    if (!current) return;
    current.traverse((o) => {
      if (!o.isMesh) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (WALKABLE.has(m.name)) walkables.push(o);
    });
  }
  function visibleObj(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }
  function hitFloor(cx, cy) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    // まず見えている全部に当てて、一番手前が床かどうかを見る（壁の向こうの床へは行かない）
    const hits = ray.intersectObject(current, true).filter((h) => visibleObj(h.object) && !(h.object.material?.transparent));
    const h = hits[0];
    if (!h || !walkables.includes(h.object) || !h.face) return null;
    const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
    if (n.y < 0.7) return null;
    return h.point;
  }
  function groundAt(x, y, hint, strict) {
    const from = P(x, y, hint + 1.2);
    ray.set(from, new THREE.Vector3(0, -1, 0));
    // 家具などで隠れていない床だけ（いちばん上に当たったものが床のとき）
    const hits = ray.intersectObject(current, true).filter((q) => visibleObj(q.object) && !(q.object.material?.transparent));
    const h = strict ? (hits[0] && walkables.includes(hits[0].object) ? hits[0] : null) : hits.find((q) => walkables.includes(q.object));
    return h ? h.point.y : strict ? null : hint;
  }
  function goTo(p, look, ms) {
    const to = p.clone(); to.y += EYE;
    const dir = look ? look.clone().sub(to).normalize() : controls.target.clone().sub(camera.position).normalize();
    const d = camera.position.distanceTo(to);
    tween = { a: camera.position.clone(), b: to, da: controls.target.clone().sub(camera.position).normalize(), db: dir, start: performance.now(), ms: ms ?? THREE.MathUtils.clamp(d / 1.6 * 1000, 600, 2600) };
  }
  function room(key, instant) {
    const [[x, y, fz], [lx, ly, lz]] = ROOMS[key];
    const gy = groundAt(x, y, fz);
    const p = new THREE.Vector3().copy(P(x, y, 0)); p.y = gy;
    goTo(p, P(lx, ly, lz), instant ? 1 : 1800);
    document.querySelectorAll("#rooms button").forEach((b) => b.classList.toggle("on", b.dataset.r === key));
  }
  canvas.addEventListener("pointerdown", (e) => { if (on) down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  canvas.addEventListener("pointermove", (e) => {
    if (!on || e.pointerType === "touch") return;
    const p = hitFloor(e.clientX, e.clientY);
    marker.visible = !!p;
    if (p) marker.position.copy(p).add(new THREE.Vector3(0, 0.012, 0));
  });
  canvas.addEventListener("pointerup", (e) => {
    if (!on || !down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t;
    down = null;
    if (moved > 8 || dt > 600) return;
    const sp = spotAt(e.clientX, e.clientY);
    const p = sp ? sp.position.clone().setY(sp.position.y - 0.012) : hitFloor(e.clientX, e.clientY);
    if (!p) return;
    marker.visible = true;
    marker.position.copy(p).add(new THREE.Vector3(0, 0.012, 0));
    document.querySelectorAll("#rooms button").forEach((b) => b.classList.remove("on"));
    goTo(p);
  });
  return {
    get on() { return on; },
    enter() {
      on = true;
      saved = { pos: camera.position.clone(), tgt: controls.target.clone(), fov: camera.fov };
      camTween = null;
      collect();
      camera.fov = isMobile ? 72 : 62; camera.near = 0.05; camera.updateProjectionMatrix();
      Object.assign(controls, { minDistance: 0.01, maxDistance: 0.3, enableZoom: false, enablePan: false, rotateSpeed: -0.35, maxPolarAngle: Math.PI * 0.92, minPolarAngle: Math.PI * 0.08 });
      buildSpots();
      spotGroup.visible = true;
      lastVis = 0;
      room("ldk", true);
    },
    exit() {
      on = false; tween = null; marker.visible = false; spotGroup.visible = false;
      camera.fov = isMobile ? 52 : 36; camera.near = 0.1; camera.updateProjectionMatrix();
      Object.assign(controls, { minDistance: 6, maxDistance: 110, enableZoom: true, enablePan: true, rotateSpeed: 1, maxPolarAngle: Math.PI * 0.49, minPolarAngle: 0 });
      const [p, t] = homeView();
      camera.position.copy(saved ? saved.pos : p); controls.target.copy(saved ? saved.tgt : t);
    },
    room, collect: () => { collect(); if (on) buildSpots(); },
    update(now) {
      if (!on) return;
      if (tween) {
        const k = Math.min(1, (now - tween.start) / tween.ms), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        camera.position.lerpVectors(tween.a, tween.b, e);
        const d = tween.da.clone().lerp(tween.db, Math.min(1, e * 1.4)).normalize();
        controls.target.copy(camera.position).addScaledVector(d, 0.1);
        if (k >= 1) tween = null;
      } else {
        // 見回しても目の位置は動かさない（ターゲットを目の前 0.1m に保つ）
        const d = controls.target.clone().sub(camera.position);
        if (Math.abs(d.length() - 0.1) > 0.001) controls.target.copy(camera.position).addScaledVector(d.normalize(), 0.1);
      }
      const s = 1 + 0.08 * Math.sin(now / 260);
      ring.scale.setScalar(s);
      updateSpots(now);
    },
  };
})();

// ---------------------------------------------------------------- 図面と重ねる（SPEC_v2 E）
const draw = (() => {
  const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 400);
  const tl = new THREE.TextureLoader();
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);
  let meta = null, sheet = "plan1", opacity = 0.7, mesh = null;
  const mats = {};
  const ext = {};  // 表示範囲（カメラ座標の右・上方向の幅と中心）

  function quad(pts, uvs) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts.flatMap((v) => [v.x, v.y, v.z]), 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs.flat(), 2));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    return g;
  }
  async function load() {
    if (meta) return;
    meta = await (await fetch("drawings/drawings.json")).json();
  }
  function material(k) {
    if (!mats[k]) {
      const t = tl.load(`drawings/${k}.png`);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      mats[k] = new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false });
    }
    return mats[k];
  }
  // 視点：見る方向、カメラの上向き、図面の置き場所
  const SHEETS = {
    plan1: { view: "f1", label: "1階 平面図" }, plan2: { view: "noroof", label: "2階 平面図" },
    east: { view: "all", label: "東側 立面図", dir: [1, 0, 0], at: 26 }, south: { view: "all", label: "南側 立面図", dir: [0, 0, 1], at: 14 },
    west: { view: "all", label: "西側 立面図", dir: [-1, 0, 0], at: -4 }, north: { view: "all", label: "北側 立面図", dir: [0, 0, -1], at: -8 },
  };
  function build() {
    if (mesh) { group.remove(mesh); mesh.geometry.dispose(); }
    const m = meta[sheet], S = SHEETS[sheet];
    let pts, uvs, center, w, h;
    if (sheet.startsWith("plan")) {
      const [x0, x1] = m.x, [y0, y1] = m.y, z = sheet === "plan1" ? FL1 + 0.005 : FL2 + 0.005;
      pts = [P(x0, y0, z), P(x1, y0, z), P(x0, y1, z), P(x1, y1, z)];
      uvs = [[0, 1], [1, 1], [0, 0], [1, 0]];
      center = P((x0 + x1) / 2, (y0 + y1) / 2, 0);
      w = x1 - x0; h = y1 - y0;
      cam.up.set(0, 0, -1);
      cam.position.copy(center).add(new THREE.Vector3(0, 60, 0));
    } else {
      const [h0, h1] = m.h, [z0, z1] = m.z, at = S.at;
      const W = (hh, zz) => (m.axis === "y" ? P(at, hh, zz) : P(hh, at, zz));
      pts = [W(h0, z1), W(h1, z1), W(h0, z0), W(h1, z0)];
      uvs = [[0, 1], [1, 1], [0, 0], [1, 0]];
      const mid = (h0 + h1) / 2;
      center = m.axis === "y" ? P(CX, mid, (z0 + z1) / 2) : P(mid, CY, (z0 + z1) / 2);
      if (m.axis === "y") center.x = 0; else center.z = 0;
      w = h1 - h0; h = z1 - z0;
      cam.up.set(0, 1, 0);
      cam.position.copy(center).add(new THREE.Vector3(...S.dir).multiplyScalar(80));
    }
    cam.lookAt(center);
    ext.w = w; ext.h = h;
    mesh = new THREE.Mesh(quad(pts, uvs), material(sheet));
    mesh.renderOrder = 20;
    mesh.frustumCulled = false;
    group.add(mesh);
    fit();
  }
  function fit() {
    if (!ext.w) return;
    const desk = !isMobile && innerWidth > 900;
    const padL = desk ? 410 : 0, padB = desk ? 0 : Math.min(innerHeight * 0.62, panel.getBoundingClientRect().height);
    const aw = innerWidth - padL - 40, ah = innerHeight - padB - 60;
    const k = Math.max(ext.w / aw, ext.h / ah);            // 1px あたりの m
    const cx = padL + 20 + aw / 2, cy = 40 + ah / 2;        // 図面の中心を置く画面上の位置
    cam.left = -cx * k; cam.right = (innerWidth - cx) * k;
    cam.top = cy * k; cam.bottom = -(innerHeight - cy) * k;
    cam.updateProjectionMatrix();
  }
  return {
    cam, fit,
    async enter() {
      await load();
      group.visible = true;
      await this.sheet(sheet);
    },
    exit() { group.visible = false; },
    async sheet(k) {
      sheet = k; state.sheet = k;
      document.querySelectorAll("#sheets button").forEach((b) => b.classList.toggle("on", b.dataset.s === k));
      state.view = SHEETS[k].view;
      await showView();
      build();
    },
    setOpacity(v) { opacity = v; Object.values(mats).forEach((m) => (m.opacity = v)); },
  };
})();

// 図面の値と3Dの値の照合表（3Dの値はモデルの形から測る）
function measure() {
  const m = models.all;
  if (!m) return [];
  m.updateMatrixWorld(true);
  const up = {}, box = {};
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();
  m.traverse((o) => {
    if (!o.isMesh) return;
    let gq = o; while (gq && !gq.userData.group) gq = gq.parent;
    const grp = gq ? gq.userData.group : "";
    const mat = (Array.isArray(o.material) ? o.material[0] : o.material).name;
    const key = grp + "/" + mat;
    const bb = new THREE.Box3().setFromObject(o);
    box[key] = box[key] ? box[key].union(bb) : bb;
    if (!["floor", "roof"].includes(mat)) return;
    const pos = o.geometry.attributes.position, idx = o.geometry.index;
    const cnt = idx ? idx.count : pos.count;
    for (let i = 0; i < cnt; i += 3) {
      for (let j = 0; j < 3; j++) v[j].fromBufferAttribute(pos, idx ? idx.getX(i + j) : i + j).applyMatrix4(o.matrixWorld);
      e1.subVectors(v[1], v[0]); e2.subVectors(v[2], v[0]); n.crossVectors(e1, e2);
      const area = n.length() / 2; n.normalize();
      if (n.y < 0.6) continue;
      const k2 = mat === "floor" ? grp + "/floor@" + Math.round((v[0].y + v[1].y + v[2].y) / 3 * 1000) : grp + "/slope@" + (Math.hypot(n.x, n.z) / n.y).toFixed(2);
      up[k2] = (up[k2] || 0) + area;
    }
  });
  const topOf = (prefix) => {
    const c = Object.entries(up).filter(([k]) => k.startsWith(prefix)).sort((a, b) => b[1] - a[1]);
    return c.length ? +c[0][0].split("@")[1] : NaN;
  };
  const floorsF1 = Object.entries(up).filter(([k]) => k.startsWith("f1/floor@")).map(([k, a]) => [+k.split("@")[1], a]).sort((a, b) => b[1] - a[1]);
  const fl1 = floorsF1[0]?.[0], dk = floorsF1.find(([z]) => Math.abs(z - 1006) < 120)?.[0];
  const roofMax = box["roof/roof"] ? Math.round(box["roof/roof"].max.y * 1000) : NaN;
  const slopes = Object.entries(up).filter(([k]) => k.startsWith("roof/slope@")).sort((a, b) => b[1] - a[1]);
  const slope = slopes.length ? +slopes[0][0].split("@")[1] : NaN;
  // 壁の芯：外から水平に光線を当て、外壁の外面（wall_ext）と内面（wall_int）のまん中を芯とする
  const rc = new THREE.Raycaster();
  const matOf = (h) => (Array.isArray(h.object.material) ? h.object.material[0] : h.object.material).name;
  function wallCenter(from, dir) {
    rc.set(from, dir); rc.far = 40;
    const hits = rc.intersectObject(m, true);
    const i = hits.findIndex((h) => matOf(h) === "wall_ext");
    if (i < 0) return NaN;
    // 外壁は「外装の層（wall_ext）＋下地と内装の層（wall_int）」。いちばん奥の内装の面までを壁の厚みとする
    const inner = hits.filter((h, k) => k > i && matOf(h) === "wall_int" && h.distance - hits[i].distance < 0.35);
    if (!inner.length) return NaN;
    return (hits[i].distance + Math.max(...inner.map((h) => h.distance))) / 2;
  }
  function spanAlong(axis, a, b, fixed, z) {
    // axis "x"：平面の y=fixed の線上で東西に、"y"：x=fixed の線上で南北に測る（m）
    const A = axis === "x" ? P(a, fixed, z) : P(fixed, a, z), B = axis === "x" ? P(b, fixed, z) : P(fixed, b, z);
    const d = B.clone().sub(A), L = d.length(); d.normalize();
    const w1 = wallCenter(A, d), w2 = wallCenter(B, d.clone().negate());
    return Math.round((L - w1 - w2) * 1000);
  }
  return [
    ["1階の床の高さ（1階FL）", 556, fl1],
    ["DKの床（FL+450）", 1006, dk],
    ["2階の床の高さ（2階FL）", 3836, topOf("f2/floor@")],
    ["最高高さ（屋根のいちばん上）", 7975, roofMax],
    ["屋根の勾配（3寸＝3/10）", "0.30", isNaN(slope) ? NaN : slope.toFixed(2)],
    ["1階 東西の長さ（壁の芯々・水回り〜DK）", 12740, spanAlong("x", 2, 24, 1.2, FL1 + 1.3)],
    ["1階 南北の長さ（壁の芯々・寝室の東寄り）", 9100, spanAlong("y", -6, 14, 9.5, FL1 + 1.3)],
    ["2階 東西の長さ（壁の芯々）", 8190, spanAlong("x", 6, 24, 1.2, FL2 + 1.0)],
    ["2階 南北の長さ（壁の芯々・納戸）", 7735, spanAlong("y", -6, 14, 10.9, FL2 + 1.0)],
  ];
}
function renderTable() {
  const rows = measure();
  const fmt = (x) => (typeof x === "number" ? (isNaN(x) ? "—" : x.toLocaleString("ja-JP")) : x);
  document.getElementById("dimTable").innerHTML = "<tr><th>項目</th><th>図面</th><th>3D</th><th>差</th></tr>" + rows.map(([k, a, b]) => {
    const d = typeof a === "number" && typeof b === "number" && !isNaN(b) ? b - a : (typeof a === "string" && !isNaN(+b) ? (+b - +a).toFixed(2) : NaN);
    const ok = typeof d === "number" ? Math.abs(d) <= Math.max(30, a * 0.01) : Math.abs(+d) <= 0.01;
    return `<tr><td>${k}</td><td>${fmt(a)}</td><td>${fmt(b)}</td><td class="${ok ? "ok" : "ng"}">${typeof d === "number" && !isNaN(d) ? (d > 0 ? "+" : "") + d : d}</td></tr>`;
  }).join("");
}

// ---------------------------------------------------------------- モードの切り替え（外から見る／中を歩く／図面と重ねる）
async function setMode(m) {
  if (state.mode === m) return;
  const prev = state.mode;
  if (prev === "walk") { walk.exit(); state.mode = m; applyWalkLight(); }
  if (prev === "drawing") { draw.exit(); }
  if (prev === "photo") { photo.exit(); }
  state.mode = m;
  document.body.dataset.mode = m;
  document.querySelectorAll("#modes button").forEach((b) => b.classList.toggle("on", b.dataset.m === m));
  if (m === "walk") {
    if (state.view !== "all") { state.view = "all"; syncButtons(); await showView(); }
    if (state.om === "on") { state.om = "off"; airflow.show(false); syncButtons(); }
    walk.enter();
    applyWalkLight();
  } else if (m === "photo") {
    // 歩いていた部屋があれば、その部屋の 360°から見せる
    const cur = document.querySelector("#rooms button.on")?.dataset.r;
    photo.enter(prev === "walk" ? cur : null);
    updateCaption();
    return;
  } else if (m === "drawing") {
    if (isMobile) { panel.classList.remove("closed"); document.querySelector(".dims").open = false; }
    if (state.om === "on") { state.om = "off"; airflow.show(false); syncButtons(); }
    await draw.enter();
    renderTable();
  } else {
    state.view = "all"; syncButtons(); await showView();
  }
  applyVisibility();
  updateCaption();
}
document.getElementById("modes").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setMode(b.dataset.m); });
document.getElementById("rooms").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) walk.room(b.dataset.r); });
document.getElementById("sheets").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) draw.sheet(b.dataset.s); });
document.getElementById("opacity").addEventListener("input", (e) => draw.setOpacity(+e.target.value / 100));
// パネルの開け閉めで、図面が隠れないように合わせ直す
document.querySelector(".dims").addEventListener("toggle", () => draw.fit());
document.getElementById("fold").addEventListener("click", () => setTimeout(() => draw.fit(), 50));

const photo = createPhoto({ root: "", isMobile });

// ---------------------------------------------------------------- ループ
const clock = new THREE.Clock();
function frame() {
  if (state.mode === "photo") { clock.getDelta(); requestAnimationFrame(frame); return; }   // 写真を見ている間は 3D を止める
  const dt = Math.min(clock.getDelta(), 0.05);
  const now = performance.now();
  if (camTween) {
    const k = Math.min(1, (now - camTween.start) / camTween.ms), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    camera.position.lerpVectors(camTween.a, camTween.b, e);
    controls.target.lerpVectors(camTween.ta, camTween.tb, e);
    if (k >= 1) camTween = null;
  }
  if (state.mode !== "drawing") controls.update();
  walk.update(now);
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
  if (state.mode === "drawing") renderer.render(scene, draw.cam);
  else if (composer) composer.render(); else renderer.render(scene, camera);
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
addEventListener("resize", () => { fitCamera(); if (composer) composer.setSize(innerWidth, innerHeight); draw.fit(); });
fitCamera();

// ---------------------------------------------------------------- 起動
(async () => {
  try {
    await loadModel("all", (e) => {
      // 圧縮して届くと e.total は圧縮後の大きさになり 100% を超えるので、元の大きさと比べる
      const total = Math.max(e.total, ALL_BYTES[loadTier] || 0);
      if (total) { const p = Math.min(100, Math.round((e.loaded / total) * 100)); bar.style.width = p + "%"; pct.textContent = p + "%"; }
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
  // 断面モデルは裏で先に読んでおく。高画質の端末は、続けて高画質版へ差し替える
  if (TIER === "hi" && loadTier === "lo") setTimeout(() => upgradeToHi(), 800);
  else setTimeout(() => { loadModel("cutE"); loadModel("cutW"); }, 2500);
})();
