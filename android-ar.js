// Android の AR（v1・v2 共通）。iPhone では一切使わない。
//  1) Chrome の WebXR が使えれば、ページ内でそのまま AR
//  2) 使えない・うまくいかないときは Scene Viewer（Google のAR表示）
//  3) それも開けないときは、日本語の案内（?ar=fail でも出る）
// 確認用：?ar=sv を付けると、はじめから Scene Viewer を使う
import * as THREE from "three";

const UA = navigator.userAgent;
const QS = new URLSearchParams(location.search);
export const isInApp = /\bLine\/|FBAN|FBAV|Instagram|Twitter|MicroMessenger|YJApp|; wv\)/i.test(UA);
const TITLE = { r: "SUWAMIRAI HANARE（実物大）", m: "SUWAMIRAI HANARE（模型）" };

let xrOK = false;
if (navigator.xr && !isInApp && QS.get("ar") !== "sv") navigator.xr.isSessionSupported("immersive-ar").then((v) => { xrOK = v; }).catch(() => {});

const css = document.createElement("style");
css.textContent = `
.aa { position: fixed; inset: 0; background: rgba(29,28,25,.5); display: grid; place-items: center; z-index: 40; }
.aa[hidden] { display: none; }
.aa-in { background: #f3efe7; color: #1d1c19; width: min(340px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); overflow: auto; padding: 24px 24px 20px; border-top: 3px solid #1d1c19; }
.aa-in h3 { font: 600 18px/1.6 "Noto Serif JP", serif; margin: 0 0 10px; }
.aa-in p, .aa-in li { font: 400 13.5px/1.75 "Noto Sans JP", sans-serif; margin: 0 0 10px; }
.aa-in ol { padding-left: 1.4em; margin: 0 0 6px; }
.aa-in button { display: block; width: 100%; min-height: 46px; margin-top: 8px; border: 1px solid #1d1c19; background: none; color: #1d1c19; font: 500 14px "Noto Sans JP", sans-serif; }
.aa-in button.pri { background: #1d1c19; color: #f3efe7; }
.aa-help { display: block; margin: 8px 0 0; padding: 8px 0; background: none; border: 0; color: inherit; font: 400 12px "Noto Sans JP", sans-serif; text-decoration: underline; text-underline-offset: 3px; opacity: .85; }
.xo { position: fixed; inset: 0; z-index: 50; touch-action: none; user-select: none; -webkit-user-select: none; }
.xo[hidden] { display: none; }
.xo p { position: absolute; left: 16px; right: 16px; bottom: calc(84px + env(safe-area-inset-bottom)); margin: 0 auto; width: fit-content; max-width: 330px; padding: 10px 14px; background: rgba(243,239,231,.94); color: #1d1c19; font: 500 14px/1.6 "Noto Sans JP", sans-serif; text-align: center; }
.xo div { position: absolute; left: 16px; right: 16px; bottom: calc(20px + env(safe-area-inset-bottom)); display: flex; gap: 8px; justify-content: center; }
.xo button { min-height: 48px; padding: 0 18px; border: 0; background: #1d1c19; color: #f3efe7; font: 500 14px "Noto Sans JP", sans-serif; }
`;
document.head.append(css);

// ---------------------------------------------------------------- 案内
let last = null; // 最後に押したAR { file, scale }
function panel(title, body, buttons) {
  document.querySelector(".aa")?.remove();
  const el = document.createElement("div");
  el.className = "aa"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", title);
  el.innerHTML = `<div class="aa-in"><h3>${title}</h3>${body}</div>`;
  for (const [label, fn, pri] of [...buttons, ["閉じる", null]]) {
    const b = document.createElement("button");
    b.textContent = label; if (pri) b.className = "pri";
    b.onclick = () => { el.remove(); fn?.(); };
    el.firstChild.append(b);
  }
  document.body.append(el);
}
function cleanURL(extra) {
  const u = new URL(location.href); u.searchParams.delete("ar"); u.hash = "";
  if (extra) u.searchParams.set("ar", extra);
  return u.href;
}
function openInChrome() {
  const u = new URL(cleanURL());
  location.href = `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=${u.protocol.slice(0, -1)};package=com.android.chrome;end;`;
}
export function showInApp() {
  panel("Chrome で開いてください", "<p>いまの画面は、アプリの中の簡易ブラウザです。ここからは AR を開けないことがあります。</p><p>下のボタンで開かないときは、画面の右上などにあるメニューから「ブラウザで開く」を選んでください。</p>", [["Chrome で開く", openInChrome, true]]);
}
export function showHelp(lead) {
  const b = [];
  if (last) b.push(["もう一度ためす（Google のAR表示）", () => sceneViewer(last.file, last.scale), true]);
  if (isInApp || !/Chrome\//.test(UA)) b.push(["Chrome で開く", openInChrome]);
  panel("ARが出ないとき", `<p>${lead || "次の順に確かめてください。"}</p><ol>
<li>このページを <b>Chrome</b> で開く</li>
<li>Playストアで「<b>Google</b>」と「<b>Google Play 開発者サービス（AR）</b>」を最新にする</li>
<li>カメラの使用を聞かれたら「許可」を選ぶ</li></ol>
<p>それでも出ないときは、お使いの機種が AR に対応していない可能性があります。その場合も、このページの3Dはそのまま動かして見られます。</p>`, b);
}

// ---------------------------------------------------------------- Scene Viewer
export function sceneViewerURL(file, scale) {
  const url = new URL(file, location.href).href;
  return `intent://arvr.google.com/scene-viewer/1.0?file=${encodeURIComponent(url)}&mode=ar_preferred&resizable=${scale === "m"}&title=${encodeURIComponent(TITLE[scale])}#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(cleanURL("fail"))};end;`;
}
function sceneViewer(file, scale) {
  // 4秒たってもこのページが前に出たままなら、開けなかったとみなして案内を出す
  let left = false;
  const seen = () => { if (document.hidden) left = true; };
  const blur = () => { left = true; };
  document.addEventListener("visibilitychange", seen); addEventListener("blur", blur);
  setTimeout(() => {
    document.removeEventListener("visibilitychange", seen); removeEventListener("blur", blur);
    if (!left && !document.hidden) showHelp("AR の画面を開けなかったようです。次の順に確かめてください。");
  }, 4000);
  location.href = sceneViewerURL(file, scale);
}

// ---------------------------------------------------------------- WebXR（ページ内のAR）
let busy = false;
async function webXR(file, scale) {
  const ui = document.createElement("div");
  ui.className = "xo"; ui.innerHTML = `<p></p><div><button data-a="re" hidden>置き直す</button><button data-a="sv">うまく出ない</button><button data-a="end">終わる</button></div>`;
  document.body.append(ui);
  const msg = (t) => { const p = ui.querySelector("p"); p.textContent = t; p.hidden = !t; };
  const btn = (a) => ui.querySelector(`[data-a=${a}]`);
  let session, renderer, hitSrc = null, timer;
  try {
    session = await navigator.xr.requestSession("immersive-ar", { requiredFeatures: ["hit-test"], optionalFeatures: ["dom-overlay"], domOverlay: { root: ui } });
  } catch (e) { ui.remove(); throw e; }
  let after = null;
  const ended = new Promise((r) => session.addEventListener("end", r, { once: true }));
  try {
    msg("モデルを読み込んでいます…");
    btn("end").onclick = () => session.end();
    btn("sv").onclick = () => { after = "help"; session.end(); };
    ui.querySelectorAll("button").forEach((b) => b.addEventListener("beforexrselect", (e) => e.preventDefault()));

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
    renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType("local");
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, 0.05, 150);
    await renderer.xr.setSession(session);

    const ring = new THREE.Mesh(new THREE.RingGeometry(0.075, 0.09, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    ring.matrixAutoUpdate = false; ring.visible = false; scene.add(ring);
    const place = new THREE.Group(); place.visible = false; scene.add(place);
    let model = null, box = null, placed = false, found = false, pose = null;
    hitSrc = await session.requestHitTestSource({ space: await session.requestReferenceSpace("viewer") });

    const guide = () => {
      if (!model) return msg("モデルを読み込んでいます…");
      if (placed) return msg(scale === "m" ? "指1本で動かす・2本で大きさと向き" : "1本指で移動・2本指で向き");
      msg(found ? (scale === "m" ? "白い丸の所をタップすると、家を置きます" : "白い丸の所をタップすると、その先に実物大で建ちます") : (scale === "m" ? "机や床を、ゆっくりなぞるように映してください" : "広い所で、地面をゆっくりなぞるように映してください"));
    };
    guide();
    // いつまでも床が見つからないとき
    timer = setTimeout(() => { if (!placed && !found) msg("床が見つかりにくいようです。明るい所で、模様のある床や机を映してください"); }, 15000);

    session.addEventListener("select", () => {
      if (placed || !model || !pose) return;
      const cam = renderer.xr.getCamera().getWorldPosition(new THREE.Vector3()), p = new THREE.Vector3().setFromMatrixPosition(pose);
      const dir = p.clone().sub(cam).setY(0); if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1); dir.normalize();
      place.rotation.set(0, Math.atan2(-dir.x, -dir.z), 0); // 南の面を手前に
      place.scale.setScalar(1);
      // 実物大は、家の手前の面まで7mほど空けて建てる（近すぎて壁しか見えない・家の中に入ってしまうのを防ぐ）
      if (scale === "r") p.addScaledVector(dir, box.max.z + Math.max(0.5, 7 - Math.hypot(p.x - cam.x, p.z - cam.z)));
      place.position.copy(p); place.visible = true; placed = true; ring.visible = false; btn("re").hidden = false; btn("sv").hidden = true;
      renderer.shadowMap.needsUpdate = true; guide(); setTimeout(() => { if (placed) msg(""); }, 6000);
    });
    btn("re").onclick = () => { placed = false; found = false; pose = null; place.visible = false; btn("re").hidden = true; btn("sv").hidden = false; guide(); };

    // 指の操作：1本＝床の上で動かす、2本＝向き（模型は大きさも）
    const fingers = new Map(); let g0 = null;
    const two = () => { const [a, b] = [...fingers.values()]; return { d: Math.hypot(b.x - a.x, b.y - a.y), a: Math.atan2(b.y - a.y, b.x - a.x) }; };
    const start2 = () => { g0 = fingers.size === 2 ? { ...two(), s: place.scale.x, r: place.rotation.y } : null; };
    ui.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); start2(); });
    ui.addEventListener("pointermove", (e) => {
      const f = fingers.get(e.pointerId); if (!f || !placed) return;
      const dx = e.clientX - f.x, dy = e.clientY - f.y; f.x = e.clientX; f.y = e.clientY;
      if (fingers.size === 1) {
        const c = renderer.xr.getCamera(), cp = c.getWorldPosition(new THREE.Vector3()), fw = c.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
        const k = Math.min(cp.distanceTo(place.position), 12) / innerHeight * 1.2, rt = new THREE.Vector3(-fw.z, 0, fw.x);
        place.position.addScaledVector(rt, dx * k).addScaledVector(fw, -dy * k * 1.6);
      } else if (g0 && fingers.size === 2) {
        const t = two(); place.rotation.y = g0.r - (t.a - g0.a);
        if (scale === "m" && g0.d > 1) place.scale.setScalar(THREE.MathUtils.clamp(g0.s * t.d / g0.d, 0.2, 8));
      }
      renderer.shadowMap.needsUpdate = true;
    });
    for (const n of ["pointerup", "pointercancel"]) ui.addEventListener(n, (e) => { fingers.delete(e.pointerId); start2(); });

    renderer.setAnimationLoop((_, frame) => {
      if (frame && !placed) {
        const h = frame.getHitTestResults(hitSrc)[0], ps = h?.getPose(renderer.xr.getReferenceSpace());
        const m = ps && new THREE.Matrix4().fromArray(ps.transform.matrix);
        const flat = m && m.elements[5] > 0.85; // 上向きの面だけ（壁には置かない）
        if (flat && !found) { found = true; guide(); }
        if (flat) { pose = m; ring.matrix.copy(m); }
        ring.visible = !!flat && !!model;
        if (!flat) pose = null;
      }
      renderer.render(scene, camera);
    });

    const [{ GLTFLoader }, { RoomEnvironment }] = await Promise.all([import("three/addons/loaders/GLTFLoader.js"), import("three/addons/environments/RoomEnvironment.js")]);
    const gltf = await Promise.race([new GLTFLoader().loadAsync(file), ended.then(() => null)]);
    if (gltf) {
      const xrWas = renderer.xr.enabled; renderer.xr.enabled = false; // 映り込み用の画像を作る間だけ切る
      const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.75; pm.dispose();
      renderer.xr.enabled = xrWas;
      model = gltf.scene; box = new THREE.Box3().setFromObject(model);
      model.traverse((o) => { if (o.isMesh) { o.castShadow = o.material.name !== "glass"; o.receiveShadow = true; o.frustumCulled = false; for (const t of [o.material.map, o.material.normalMap]) if (t && t.minFilter !== THREE.NearestFilter) t.anisotropy = 4; } });
      const R = box.getSize(new THREE.Vector3()).length() / 2, sun = new THREE.DirectionalLight(0xfff4e2, 2.4);
      sun.position.set(R * 0.7, R * 1.5, R * 0.9); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
      Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: R * 0.1, far: R * 4 }); sun.shadow.normalBias = scale === "m" ? 0.0006 : 0.03; sun.shadow.bias = -0.0004;
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(R * 4, R * 4).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.35 })); floor.receiveShadow = true; floor.position.y = box.min.y;
      const lift = new THREE.Group(); lift.position.y = -box.min.y; lift.add(model, floor); place.add(lift, sun, sun.target);
      guide();
    }
    window.__xr = QS.has("debug") ? { place, renderer, scene, get placed() { return placed; } } : undefined;
  } catch (e) {
    console.error(e); after = "help"; session.end().catch(() => {});
  }
  await ended;
  clearTimeout(timer);
  renderer?.setAnimationLoop(null); renderer?.dispose(); renderer?.forceContextLoss(); ui.remove();
  if (after === "help") showHelp("別の開き方をためせます。それでも出ないときは、下の順に確かめてください。");
}

// ---------------------------------------------------------------- 入口
export async function openAndroidAR(file, scale) {
  if (isInApp) return showInApp();
  last = { file, scale };
  if (!xrOK) return sceneViewer(file, scale);
  if (busy) return;
  busy = true;
  try { await webXR(file, scale); }
  catch (e) { console.warn(e); showHelp("AR を始められませんでした。カメラの使用を許可したうえで、もう一度ためすか、別の開き方をためしてください。"); }
  finally { busy = false; }
}
// 最初に1回呼ぶ：ARボタンの下に「ARが出ないとき」を付け、必要な案内を出す
export function setupAndroidAR(anchor) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "aa-help"; b.textContent = isInApp ? "ARは Chrome で開いてください" : "ARが出ないとき";
  b.onclick = () => (isInApp ? showInApp() : showHelp());
  anchor(b);
  if (isInApp) showInApp();
  else if (QS.get("ar") === "fail") { showHelp("AR の画面を開けませんでした。次の順に確かめてください。"); history.replaceState(null, "", cleanURL()); }
}
