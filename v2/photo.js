// 写真で見る（SPEC_v2 B の 360°・D の静止画と紹介動画）
// Blender Cycles で描いた 360°写真（正距円筒）をページ内で見回す。静止画6枚と紹介動画もここで見る。
import * as THREE from "three";

const ROOMS = [
  ["ldk", "リビング"], ["dk", "DK"], ["doma", "土間テラス"], ["loft", "ロフト"], ["bed", "寝室"], ["deck", "サウナ前デッキ"],
];
// 最初に向く方角（書いていない部屋は正面＝180）。デッキはサウナの壁が目の前なので、母屋と寝椅子の方へ向ける
const START = { deck: { lon: 85, lonMobile: 58, lat: -4, fov: 90 } };
// 暗すぎる写真だけ明るく見せる倍率
const GAIN = { deck_night: 2.8 };
const STILLS = [
  ["ext_se", "外観・南東から（夏の朝）"], ["ext_sw", "外観・南西から（夏の朝）"], ["ldk", "リビング・ダイニング"],
  ["sauna", "サウナとデッキ"], ["loft", "ロフト"], ["night", "冬の夜"],
];

export function createPhoto({ root, isMobile }) {
  const box = document.getElementById("photo");
  const cv = document.getElementById("pc");
  const gal = document.getElementById("gallery");
  const movie = document.getElementById("movie");
  const cap = document.getElementById("photoCap");
  const st = { room: "ldk", season: "summer", kind: "pano", on: false };

  // ---- 360° ビューア（自分専用の小さな three）
  const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(isMobile ? 80 : 70, 1, 0.1, 100);
  const geo = new THREE.SphereGeometry(50, 96, 48);
  geo.scale(-1, 1, 1);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  scene.add(new THREE.Mesh(geo, mat));
  const loader = new THREE.TextureLoader();
  const cache = new Map();
  let lon = 180, lat = 0, raf = 0, token = 0;

  function load(url) {
    if (cache.has(url)) return cache.get(url);
    const p = new Promise((res, rej) => loader.load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = renderer.capabilities.getMaxAnisotropy();
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      res(t);
    }, undefined, rej));
    cache.set(url, p);
    return p;
  }
  // 小さい版をすぐ出し、裏で大きい版（4096×2048）に差し替える
  async function showPano(resetView) {
    const my = ++token;
    const base = `${root}photo/pano_${st.room}_${st.season}`;
    if (resetView) { const s = START[st.room] ?? {}; lon = (isMobile && s.lonMobile) || (s.lon ?? 180); lat = s.lat ?? 0; cam.fov = s.fov ?? (isMobile ? 80 : 70); cam.updateProjectionMatrix(); }
    box.classList.add("busy");
    try {
      const s = await load(`${base}_s.jpg`);
      if (my !== token) return;
      mat.color.setScalar(GAIN[`${st.room}_${st.season}`] ?? 1);
      mat.map = s; mat.needsUpdate = true;
      const big = await load(`${base}.jpg`);
      if (my !== token) return;
      mat.map = big; mat.needsUpdate = true;
    } catch (e) {
      cap.textContent = "写真を読み込めませんでした。";
    }
    box.classList.remove("busy");
    // 使っていない大きい写真はメモリから外す（スマホのメモリ対策）
    for (const [u, p] of cache) if (!u.startsWith(base) && !u.endsWith("_s.jpg")) { p.then((t) => t.dispose()); cache.delete(u); }
  }

  function size() {
    const w = box.clientWidth, h = box.clientHeight;
    renderer.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
  }
  function loop() {
    raf = requestAnimationFrame(loop);
    const phi = THREE.MathUtils.degToRad(90 - lat), th = THREE.MathUtils.degToRad(lon);
    cam.lookAt(Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th));
    renderer.render(scene, cam);
  }

  // ---- 操作：ドラッグで見回す、ピンチ・ホイールで寄る
  const pts = new Map();
  let pinch0 = 0, fov0 = 70;
  cv.addEventListener("pointerdown", (e) => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); fov0 = cam.fov; } });
  cv.addEventListener("pointermove", (e) => {
    const p = pts.get(e.pointerId); if (!p) return;
    if (pts.size === 2) {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const [a, b] = [...pts.values()];
      cam.fov = THREE.MathUtils.clamp(fov0 * pinch0 / Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), 30, 95); cam.updateProjectionMatrix();
      return;
    }
    const k = cam.fov / box.clientHeight;
    lon -= (e.clientX - p.x) * k; lat = THREE.MathUtils.clamp(lat + (e.clientY - p.y) * k, -85, 85);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  const up = (e) => pts.delete(e.pointerId);
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  cv.addEventListener("wheel", (e) => { e.preventDefault(); cam.fov = THREE.MathUtils.clamp(cam.fov + e.deltaY * 0.04, 30, 95); cam.updateProjectionMatrix(); }, { passive: false });
  addEventListener("resize", () => st.on && size());

  // ---- 静止画・動画
  function showGallery() {
    if (!gal.dataset.built) {
      gal.innerHTML = STILLS.map(([k, t]) => `<figure><a href="${root}photo/still_${k}.jpg" target="_blank" rel="noopener"><img loading="lazy" src="${root}photo/still_${k}_s.jpg" alt="${t}"></a><figcaption>${t}</figcaption></figure>`).join("");
      gal.dataset.built = "1";
    }
  }

  function apply(resetView) {
    box.dataset.kind = st.kind;
    gal.hidden = st.kind !== "stills";
    movie.hidden = st.kind !== "movie";
    cv.hidden = st.kind !== "pano";
    if (st.kind !== "movie") movie.pause();
    document.querySelectorAll("#pRooms button").forEach((b) => b.classList.toggle("on", st.kind === "pano" && b.dataset.r === st.room));
    document.querySelectorAll("#pSeason button").forEach((b) => b.classList.toggle("on", b.dataset.v === st.season));
    document.querySelectorAll("#pKind button").forEach((b) => b.classList.toggle("on", b.dataset.k === st.kind));
    if (st.kind === "pano") {
      const r = ROOMS.find((x) => x[0] === st.room)[1];
      cap.textContent = `${r}・${st.season === "summer" ? "夏の朝 10:00" : "冬の夜 21:00"}　ドラッグで見回す ・ ピンチで寄る`;
      showPano(resetView);
    } else if (st.kind === "stills") {
      cap.textContent = "写真をタップすると大きく開きます（Blender Cycles で描いたフォトリアル静止画）";
      showGallery();
    } else {
      cap.textContent = "紹介動画（60秒）";
      if (!movie.src) { movie.src = `${root}photo/hanare_movie.mp4`; movie.poster = `${root}photo/movie_poster.jpg`; }
    }
  }

  document.getElementById("pRooms").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; st.room = b.dataset.r; st.kind = "pano"; apply(true); });
  document.getElementById("pSeason").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; st.season = b.dataset.v; st.kind = "pano"; apply(false); });
  document.getElementById("pKind").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; st.kind = b.dataset.k; apply(false); });

  return {
    enter(room) {
      st.on = true; box.hidden = false;
      if (room && ROOMS.some((x) => x[0] === room)) st.room = room;
      size(); apply(true);
      cancelAnimationFrame(raf); loop();
    },
    exit() {
      st.on = false; box.hidden = true; movie.pause();
      cancelAnimationFrame(raf);
    },
  };
}
