import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';

const V3 = THREE.Vector3;
const $ = (id) => document.getElementById(id);
import { api, CFG, items, normId, parseStr, invId } from '../shared/api.js';
import { bus } from '../shared/bus.js';
import { clock, hhmm, dayLabel, tsHHMM, isoLocal, dayStartMs } from '../shared/clock.js';
import { connectEvents, sseState } from '../shared/sse.js';
import { store, startStore, refreshAll, invState, stringRatio, STATE_LABEL, fmt, agentKey } from '../shared/store.js';
import { createReplay } from '../shared/replay.js';
import { decisionOf } from '../shared/text.js';
import { clay } from '../shared/avatar.js';
import { createWeatherFx, fxFromWeather, sound } from '../shared/weatherfx.js';
import { chipText, pickToInfo, infoToPick } from '../shared/mapLink.js';
const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

/* ---------------- renderer / scene ---------------- */
const host = $('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
} catch (e) {
  $('nogl').hidden = false;
  throw e;
}
const FORCE_HQ = location.hash === '#hq';
let PR = Math.min(window.devicePixelRatio, 1.75);
renderer.setPixelRatio(PR);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;
host.appendChild(renderer.domElement);
const canvas = renderer.domElement;

const scene = new THREE.Scene();
const SUN_DIR = new V3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(66), THREE.MathUtils.degToRad(70));
const sky = new Sky();
sky.scale.setScalar(1500);
{
  const u = sky.material.uniforms;
  u.turbidity.value = 6; u.rayleigh.value = 2.2; u.mieCoefficient.value = 0.006; u.mieDirectionalG.value = 0.86;
  u.sunPosition.value.copy(SUN_DIR);
}
scene.add(sky);
scene.fog = new THREE.FogExp2(0xd8ccb2, 0.0026);
const pmrem = new THREE.PMREMGenerator(renderer);
{
  const envScene = new THREE.Scene();
  envScene.add(sky.clone());
  const g = new THREE.Mesh(new THREE.CircleGeometry(400, 32), new THREE.MeshBasicMaterial({ color: 0x5e8a3e }));
  g.rotation.x = -Math.PI / 2; g.position.y = -2; envScene.add(g);
  scene.environment = pmrem.fromScene(envScene, 0.02).texture;
}
scene.environmentIntensity = 0.12;

const camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.5, 2000);
const HOME_T = new V3(6, 0, 6);
const HOME_P = new V3().setFromSphericalCoords(138, THREE.MathUtils.degToRad(52), THREE.MathUtils.degToRad(-24)).add(HOME_T);
camera.position.copy(HOME_P);
const controls = new OrbitControls(camera, canvas);
controls.target.copy(HOME_T);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 5;
controls.maxDistance = 190;
controls.maxPolarAngle = 1.38;
controls.update();

scene.add(new THREE.HemisphereLight(0xb9cfe6, 0x5b5636, 0.55));
const sun = new THREE.DirectionalLight(0xffc48a, 3.8);
sun.position.copy(SUN_DIR).multiplyScalar(160);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -105, right: 105, top: 95, bottom: -95, near: 10, far: 400 });
sun.shadow.radius = 3;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun);

const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...o });
function mesh(geo, mat, x = 0, y = 0, z = 0, parent = scene, cast = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = true;
  parent.add(m); return m;
}

/* ---------------- ground ---------------- */
const DETAIL_MEAN = { value: new THREE.Vector3(0.12, 0.17, 0.05) };
const DETAIL_TEX = (() => {
  const img = new Image();
  const t = new THREE.Texture(img);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
  img.onload = () => {
    t.needsUpdate = true;
    const c = document.createElement('canvas'); c.width = c.height = 16;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, 16, 16);
    const d = g.getImageData(0, 0, 16, 16).data; let r = 0, gg = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4, col = new THREE.Color(r / n / 255, gg / n / 255, b / n / 255).convertSRGBToLinear();
    DETAIL_MEAN.value.set(col.r, col.g, col.b);
  };
  img.src = window.__GRASS_URI || 'assets/grass1024.jpg';
  return t;
})();
{
  const geo = new THREE.PlaneGeometry(460, 380, 140, 110);
  geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  const n = (x, z) => Math.sin(x * 0.09) * 0.5 + Math.sin(z * 0.11 + 1.3) * 0.5 + Math.sin((x + z) * 0.05) * 0.6 + Math.sin(x * 0.31 - z * 0.27) * 0.18;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const d = Math.max(Math.abs(x) - 82, -56 - z, z - 48, 0);
    const nz = n(x, z);
    p.setY(i, d > 0 ? Math.min(d * 0.05, 4.5) * (0.7 + 0.3 * nz) : 0);
    if (d > 0) { const f = Math.min(1, d / 60); c.setRGB(0.86 - f * 0.18 + nz * 0.04, 0.9 - f * 0.12 + nz * 0.03, 0.74 - f * 0.1); }
    else c.setRGB(1, 1, 1);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const W = 2048, Hh = 1692;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = Hh;
  const x2 = cv.getContext('2d');
  const PX = (x) => ((x + 230) / 460) * W, PZ = (z) => ((z + 190) / 380) * Hh;
  x2.fillStyle = '#6f8a3e'; x2.fillRect(0, 0, W, Hh);
  for (let i = 0; i < 60000; i++) {
    const r = rnd();
    x2.fillStyle = r < 0.33 ? 'rgba(128,140,74,0.5)' : r < 0.66 ? 'rgba(82,96,46,0.55)' : 'rgba(150,146,92,0.35)';
    x2.fillRect(rnd() * W, rnd() * Hh, 1 + rnd() * 3, 1 + rnd() * 3);
  }
  for (let x = -80, k = 0; x < 80; x += 5, k++) { if (k % 2) { x2.fillStyle = 'rgba(255,240,200,0.035)'; x2.fillRect(PX(x), PZ(-52), PX(x + 5) - PX(x), PZ(44) - PZ(-52)); } }
  for (let i = 0; i < 6; i++) for (const bx of [-47.5, 12.2]) { x2.fillStyle = 'rgba(60,70,40,0.0)'; x2.fillRect(PX(bx), PZ(-36 + i * 8.4 - 2.4), PX(bx + 35.4) - PX(bx), PZ(2.6) - PZ(-2.4)); }
  x2.fillStyle = 'rgba(160,150,128,0.5)';
  x2.fillRect(PX(-79), PZ(10), PX(79) - PX(-79), PZ(16) - PZ(10));
  x2.fillRect(PX(-2.8), PZ(-45), PX(2.8) - PX(-2.8), PZ(12) - PZ(-45));
  for (const [x, z, rx, rz] of [[-42, 30, 9, 4], [44, 24, 7, 6], [-12, 26, 12, 4]]) { x2.beginPath(); x2.ellipse(PX(x), PZ(z), PX(rx) - PX(0), PZ(rz) - PZ(0), 0, 0, Math.PI * 2); x2.fillStyle = 'rgba(168,140,98,0.28)'; x2.fill(); }
  const gt = new THREE.CanvasTexture(cv); gt.colorSpace = THREE.SRGBColorSpace; gt.anisotropy = 8;
  const groundMat = new THREE.MeshStandardMaterial({ map: gt, vertexColors: true, roughness: 1 });
  groundMat.onBeforeCompile = (sh) => {
    sh.uniforms.detailMap = { value: DETAIL_TEX }; sh.uniforms.detailMean = DETAIL_MEAN;
    sh.fragmentShader = 'uniform sampler2D detailMap; uniform vec3 detailMean;\n' + sh.fragmentShader.replace('#include <map_fragment>',
      '#include <map_fragment>\n vec3 dt1 = texture2D(detailMap, vMapUv * 115.0).rgb; vec3 dt2 = texture2D(detailMap, vMapUv * 19.0).rgb;\n diffuseColor.rgb *= mix(vec3(1.0), (dt1 * 0.7 + dt2 * 0.3) / detailMean, 0.85);');
  };
  const g = new THREE.Mesh(geo, groundMat);
  g.receiveShadow = true;
  scene.add(g);
}

/* roads (laterite) */
const GRAVEL = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#9a9080'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 26000; i++) {
    const v = 110 + rnd() * 90, w = 1 + rnd() * 3.2;
    g.fillStyle = `rgba(${v + 8},${v},${v - 14},${0.5 + rnd() * 0.5})`;
    g.beginPath(); g.ellipse(rnd() * 512, rnd() * 512, w, w * (0.6 + rnd() * 0.4), rnd() * 3, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 900; i++) { g.fillStyle = 'rgba(40,36,30,0.35)'; g.fillRect(rnd() * 512, rnd() * 512, 1.5, 1.5); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16;
  return t;
})();
function road(cx, cz, w, d) {
  const t = GRAVEL.clone(); t.needsUpdate = true; t.repeat.set(w / 5, d / 5);
  mesh(new THREE.BoxGeometry(w, 0.06, d), new THREE.MeshStandardMaterial({ map: t, roughness: 0.95 }), cx, 0.03, cz, scene, false);
}
road(0, 13, 158, 5);
road(0, -16, 4.5, 58);
road(-42, 20, 4, 10);
road(44, 18.5, 4, 7);

/* fence */
{
  const posts = [];
  const X = 80, Z0 = -52, Z1 = 44;
  for (let x = -X; x <= X; x += 4) { posts.push([x, Z0]); posts.push([x, Z1]); }
  for (let z = Z0 + 4; z < Z1; z += 4) { posts.push([-X, z]); posts.push([X, z]); }
  const im = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.08, 0.08, 2.2, 6), std('#7d8893', { metalness: 0.5, roughness: 0.5 }), posts.length);
  const m4 = new THREE.Matrix4();
  posts.forEach((p, i) => { m4.makeTranslation(p[0], 1.1, p[1]); im.setMatrixAt(i, m4); });
  im.castShadow = true; scene.add(im);
  const pts = [];
  for (const h of [0.7, 1.4, 2.1]) {
    const c = [[-X, Z0], [X, Z0], [X, Z1], [-X, Z1], [-X, Z0]];
    for (let i = 0; i < 4; i++) { pts.push(new V3(c[i][0], h, c[i][1]), new V3(c[i + 1][0], h, c[i + 1][1])); }
  }
  scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x8a96a3 })));
}

/* oil palms (instanced, alpha-cut fronds) */
const clouds = [];
{
  const leaf = document.createElement('canvas'); leaf.width = 128; leaf.height = 512;
  const g = leaf.getContext('2d');
  g.lineCap = 'round';
  g.fillStyle = 'rgba(62,96,40,0.85)';
  g.beginPath(); g.moveTo(64, 512);
  for (let y = 512; y >= 0; y -= 16) { const t = 1 - y / 512; g.lineTo(64 + 54 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05)), 0.8), y - 18); }
  for (let y = 0; y <= 512; y += 16) { const t = 1 - y / 512; g.lineTo(64 - 54 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05)), 0.8), y - 18); }
  g.closePath(); g.fill();
  for (let y = 500; y > 8; y -= 7) {
    const t = 1 - y / 512;
    const L = 60 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05)), 0.7) + 4;
    for (const s of [-1, 1]) {
      const sh = 0.75 + rnd() * 0.25;
      g.strokeStyle = `rgba(${Math.round(70 * sh)},${Math.round(112 * sh)},${Math.round(44 * sh)},1)`;
      g.lineWidth = 5 * (1 - t * 0.45);
      g.beginPath(); g.moveTo(64, y); g.quadraticCurveTo(64 + s * L * 0.5, y - 10, 64 + s * L, y - 26 - rnd() * 6); g.stroke();
    }
  }
  g.strokeStyle = '#6b6a3a'; g.lineWidth = 4; g.beginPath(); g.moveTo(64, 512); g.lineTo(64, 4); g.stroke();
  const leafTex = new THREE.CanvasTexture(leaf); leafTex.colorSpace = THREE.SRGBColorSpace; leafTex.anisotropy = 8;

  const bark = document.createElement('canvas'); bark.width = 64; bark.height = 256;
  const b = bark.getContext('2d');
  b.fillStyle = '#3f372e'; b.fillRect(0, 0, 64, 256);
  for (let y = 0; y < 256; y += 16) for (let x = (y / 16) % 2 ? 0 : 8; x < 64; x += 16) {
    b.fillStyle = `rgba(${70 + rnd() * 25},${60 + rnd() * 18},${46 + rnd() * 12},1)`;
    b.beginPath(); b.moveTo(x, y + 8); b.lineTo(x + 8, y); b.lineTo(x + 16, y + 8); b.lineTo(x + 8, y + 16); b.fill();
  }
  const barkTex = new THREE.CanvasTexture(bark); barkTex.colorSpace = THREE.SRGBColorSpace; barkTex.wrapS = barkTex.wrapT = THREE.RepeatWrapping; barkTex.repeat.set(2, 3);

  const fg = new THREE.PlaneGeometry(2.4, 5.4, 4, 16);
  fg.rotateX(-Math.PI / 2); fg.translate(0, 0, 2.7);
  const fp = fg.attributes.position;
  for (let i = 0; i < fp.count; i++) {
    const x = fp.getX(i), z = fp.getZ(i), t = z / 5.4;
    fp.setY(i, fp.getY(i) + t * 1.1 - t * t * 2.6 + Math.abs(x) * 0.32 * (1 - t * 0.6));
    fp.setX(i, x * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.08))));
  }
  fg.computeVertexNormals();
  const frondMat = new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.32, side: THREE.DoubleSide, roughness: 0.75, color: '#e6efd6' });
  const trunkGeo = new THREE.CylinderGeometry(0.3, 0.42, 1, 10, 4); trunkGeo.translate(0, 0.5, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ map: barkTex, roughness: 0.95 });

  const spots = [];
  for (let x = -120; x <= 120; x += 10) for (let z = -66; z >= -124; z -= 9) spots.push([x + (rnd() - 0.5) * 1.5, z + (rnd() - 0.5) * 1.5]);
  for (let z = -46; z <= 44; z += 11) { spots.push([-94 - rnd() * 6, z]); spots.push([94 + rnd() * 6, z]); spots.push([-106 - rnd() * 6, z + 5]); spots.push([106 + rnd() * 6, z + 5]); }
  for (let x = -100; x <= 100; x += 13) if (Math.abs(x) > 8) spots.push([x + rnd() * 3, 58 + rnd() * 6]);
  const FR = 15;
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
  const fronds = new THREE.InstancedMesh(fg, frondMat, spots.length * FR);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new V3(), col = new THREE.Color();
  spots.forEach(([x, z], i) => {
    const h = 4.5 + rnd() * 3, w = 1.15 + rnd() * 0.3;
    const lean = new THREE.Euler((rnd() - 0.5) * 0.08, 0, (rnd() - 0.5) * 0.08);
    q.setFromEuler(lean);
    m4.compose(new V3(x, 0, z), q, new V3(w, h, w)); trunks.setMatrixAt(i, m4);
    const top = new V3(0, h, 0).applyEuler(lean).add(new V3(x, 0, z));
    for (let k = 0; k < FR; k++) {
      const ring = k % 3;
      e.set(-0.55 + ring * 0.32 + (rnd() - 0.5) * 0.15, (k / FR) * Math.PI * 2 + rnd() * 0.3, (rnd() - 0.5) * 0.25, 'YXZ');
      q.setFromEuler(e);
      const s = (0.85 + rnd() * 0.3) * (ring === 0 ? 0.85 : 1);
      m4.compose(top, q, sc.set(s, s, s));
      fronds.setMatrixAt(i * FR + k, m4);
      col.setRGB(0.85 + rnd() * 0.2, 0.9 + rnd() * 0.15, 0.8 + rnd() * 0.15);
      fronds.setColorAt(i * FR + k, col);
    }
  });
  trunks.castShadow = fronds.castShadow = true;
  trunks.receiveShadow = fronds.receiveShadow = true;
  scene.add(trunks, fronds);

  const bushMat = std('#3f5a2b', { roughness: 0.9 });
  const bushGeo = new THREE.SphereGeometry(1, 18, 12);
  for (const [x, z, s] of [[-52, 28, 1.2], [-50, 31, 0.9], [-31, 21, 1], [52, 28, 1.1], [57, 30, 0.8], [-60, 18, 1.3], [60, 16, 1]]) {
    for (let k = 0; k < 4; k++) {
      const r = s * (0.55 + rnd() * 0.4);
      const m = mesh(bushGeo, bushMat, x + (rnd() - 0.5) * s * 1.6, r * 0.75, z + (rnd() - 0.5) * s * 1.6);
      m.scale.set(r, r * 0.8, r);
    }
  }
}

/* grass blades, far hills */
const WIND = { value: 0 };
let GRASS = null;
{
  const pos = [], colr = [], idx = [];
  let base = 0;
  for (let b = 0; b < 9; b++) {
    const yaw = rnd() * Math.PI * 2, r = rnd() * 0.22, ox = Math.cos(yaw) * r, oz = Math.sin(yaw) * r;
    const h = 0.11 + rnd() * 0.2, w = 0.02 + rnd() * 0.012, lean = 0.03 + rnd() * 0.08, ry = rnd() * Math.PI * 2;
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const pts = [[-w, 0], [w, 0], [-w * 0.65, 0.4], [w * 0.65, 0.4], [-w * 0.3, 0.75], [w * 0.3, 0.75], [0, 1]];
    for (const [px, t] of pts) {
      const lz = t * t * lean;
      pos.push(ox + px * cy + lz * sy, t * h, oz - px * sy + lz * cy);
      const k = t;
      colr.push(0.07 + k * 0.13, 0.13 + k * 0.22, 0.03 + k * 0.05);
    }
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4, base + 3, base + 5, base + 4, base + 4, base + 5, base + 6);
    base += 7;
  }
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  bg.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  bg.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  bg.setIndex(idx);
  const grassMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85 });
  grassMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = WIND;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 ip = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      float hh = position.y * position.y * 6.0;
      float gust = sin(uTime * 0.6 + ip.x * 0.05) * 0.5 + 0.5;
      transformed.x += sin(uTime * 1.9 + ip.x * 0.35 + ip.z * 0.22) * 0.035 * hh * (0.6 + gust);
      transformed.z += cos(uTime * 1.5 + ip.x * 0.18 + ip.z * 0.3) * 0.02 * hh;`);
  };
  const N = 70000;
  const grass = new THREE.InstancedMesh(bg, grassMat, N);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  let n = 0;
  while (n < N) {
    const x = (rnd() - 0.5) * 182, z = -60 + rnd() * 116;
    if (Math.abs(z - 13) < 2.8 || (Math.abs(x) < 2.4 && z < 13 && z > -45)) continue;
    if (x > -48.5 && x < -35.5 && z > 19.3 && z < 26.8) continue;
    if (Math.abs(z - 23) < 1.4 && x > -23.2 && x < -9.8) continue;
    if (Math.hypot(x - 44, z - 24) < 4.3) continue;
    if (Math.abs(x + 42) < 2.2 && z > 15 && z < 25) continue;
    if (Math.abs(x - 44) < 2.2 && z > 15 && z < 22) continue;
    const s = 0.8 + rnd() * 0.7;
    q.setFromAxisAngle(new V3(0, 1, 0), rnd() * 6.28);
    m4.compose(new V3(x, 0, z), q, new V3(s, s * (0.7 + rnd() * 0.8), s));
    grass.setMatrixAt(n, m4);
    const dry = rnd();
    col.setRGB(0.85 + rnd() * 0.3 + (dry > 0.95 ? 0.4 : 0), 0.85 + rnd() * 0.25 + (dry > 0.95 ? 0.2 : 0), 0.8 + rnd() * 0.2);
    grass.setColorAt(n, col);
    n++;
  }
  grass.receiveShadow = true;
  scene.add(grass);
  GRASS = grass;
  const hillMat = std('#6f8a76', { roughness: 1 });
  const hillGeo = new THREE.IcosahedronGeometry(1, 5);
  for (let i = 0; i < 18; i++) {
    const a = -Math.PI + (i / 17) * Math.PI;
    const r = 380 + rnd() * 120;
    const h = mesh(hillGeo, hillMat, Math.cos(a) * r, -8, Math.sin(a) * r - 40, scene, false);
    const w = 90 + rnd() * 80; h.scale.set(w, 35 + rnd() * 45, w * 0.7); h.rotation.y = rnd() * 3;
  }
}

/* ---------------- solar arrays ---------------- */
// 12 rows (one per inverter), 34 columns × 2 panels. Each row is split into 18 string segments,
// so every panel instance knows which platform string (INV-xx.PVyy) it stands for.
const TILT = 0.21, H = 1.7, COLS = 34, MW = 1.02;
const BLOCKS = [{ x0: -47.2, inv0: 1, invX: -11.4 }, { x0: 12.5, inv0: 7, invX: 11.4 }];
const rowZ = (i) => -36 + i * 8.4;
const panelTex = (() => {
  const W = 300, Hh = 504;
  const c = document.createElement('canvas'); c.width = W; c.height = Hh;
  const g = c.getContext('2d');
  g.fillStyle = '#2b3038'; g.fillRect(0, 0, W, Hh);
  const cw = (W - 14) / 6, ch = (Hh - 22) / 10;
  for (let i = 0; i < 6; i++) for (let j = 0; j < 10; j++) {
    const x = 7 + i * cw + 1.2, y = 11 + j * ch + 1.2, w = cw - 2.4, h = ch - 2.4, k = 5;
    const v = 0.9 + rnd() * 0.1;
    g.fillStyle = `rgb(${Math.round(132 * v)},${Math.round(150 * v)},${Math.round(188 * v)})`;
    g.beginPath(); g.moveTo(x + k, y); g.lineTo(x + w - k, y); g.lineTo(x + w, y + k); g.lineTo(x + w, y + h - k); g.lineTo(x + w - k, y + h); g.lineTo(x + k, y + h); g.lineTo(x, y + h - k); g.lineTo(x, y + k); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(160,175,205,0.16)'; g.lineWidth = 0.6;
    for (let fy = y + 2; fy < y + h; fy += 2.6) { g.beginPath(); g.moveTo(x, fy); g.lineTo(x + w, fy); g.stroke(); }
    g.strokeStyle = 'rgba(235,240,248,0.75)'; g.lineWidth = 0.9;
    for (let b = 1; b <= 9; b++) { const bx = x + (w * b) / 10; g.beginPath(); g.moveTo(bx, y); g.lineTo(bx, y + h); g.stroke(); }
  }
  g.fillStyle = 'rgba(220,225,232,0.6)'; g.fillRect(W / 2 - 18, 2, 36, 5);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
  return t;
})();
const panelCount = 2 * 6 * COLS * 2;
const panels = new THREE.InstancedMesh(
  new THREE.BoxGeometry(0.95, 0.04, 1.6),
  new THREE.MeshPhysicalMaterial({ map: panelTex, roughness: 0.28, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 6 }),
  panelCount
);
const frames = new THREE.InstancedMesh(new THREE.BoxGeometry(1.0, 0.035, 1.66), new THREE.MeshStandardMaterial({ color: '#c9ced6', metalness: 0.85, roughness: 0.3 }), panelCount);
frames.castShadow = true; frames.receiveShadow = true; scene.add(frames);
panels.castShadow = true; panels.receiveShadow = true;
scene.add(panels);
const CLEAN = new THREE.Color('#1a2640');
const LOW = new THREE.Color('#e9a64a');     // below baseline (cause unknown)
const DUST = new THREE.Color('#e9cf98');    // confirmed soiling
const SHADE = new THREE.Color('#4a4f63');   // confirmed shading
const ZERO = new THREE.Color('#e0524a');    // no current while others produce
const NODATA = new THREE.Color('#5b6270');  // inverter offline
const FLASH = new THREE.Color('#38c98a');
const PANEL = [];          // per instance: {inv, pv, col, s, pos}
const STRING_PANELS = {};  // 'INV-09.PV07' -> [instance idx]
const STR_LOOK = {};       // 'INV-09.PV07' -> {cur: Color, want: Color, flash}
const INVERTERS = [];
const strKey = (inv, pv) => `INV-${String(inv).padStart(2, '0')}.PV${String(pv).padStart(2, '0')}`;
{
  const dummy = new THREE.Object3D();
  let idx = 0;
  const railMat = std('#a7adb2', { metalness: 0.75, roughness: 0.42 });
  const postGeo = new THREE.BoxGeometry(0.12, 1, 0.09);
  const postPos = [];
  BLOCKS.forEach((b, bi) => {
    for (let i = 0; i < 6; i++) {
      const z = rowZ(i);
      const invNo = b.inv0 + i;
      for (let col = 0; col < COLS; col++) {
        const x = b.x0 + 0.51 + col * MW;
        const pv = Math.min(18, Math.floor((col * 18) / COLS) + 1);
        for (const s of [-0.85, 0.85]) {
          dummy.position.set(x, H - s * Math.sin(TILT), z + s * Math.cos(TILT));
          dummy.rotation.set(TILT, 0, 0);
          dummy.updateMatrix();
          frames.setMatrixAt(idx, dummy.matrix);
          dummy.translateY(0.012); dummy.updateMatrix();
          panels.setMatrixAt(idx, dummy.matrix);
          panels.setColorAt(idx, CLEAN);
          const k = strKey(invNo, pv);
          PANEL[idx] = { inv: invNo, pv, col, s, pos: dummy.position.clone() };
          (STRING_PANELS[k] = STRING_PANELS[k] || []).push(idx);
          idx++;
        }
      }
      const len = COLS * MW, cx = b.x0 + len / 2;
      mesh(new THREE.BoxGeometry(len, 0.07, 0.07), railMat, cx, 1.36, z + 1.2);
      mesh(new THREE.BoxGeometry(len, 0.07, 0.07), railMat, cx, 1.9, z - 1.2);
      for (let x = b.x0 + 1; x < b.x0 + len; x += 4.3) { postPos.push([x, z + 1.2, 1.36]); postPos.push([x, z - 1.2, 1.9]); }
      // inverter
      const inv = new THREE.Group(); inv.position.set(b.invX, 0, z + 1.5); scene.add(inv);
      const box = mesh(new RoundedBoxGeometry(0.95, 1.25, 0.5, 2, 0.06), std('#eef1f4', { roughness: 0.5 }), 0, 0.95, 0, inv);
      mesh(new THREE.BoxGeometry(0.1, 0.35, 0.1), std('#8a949e'), 0, 0.17, 0, inv);
      const led = mesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshBasicMaterial({ color: 0x35d07f }), 0.3, 1.38, 0.26, inv, false);
      const hit = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.2, 1.2), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
      hit.position.y = 1; inv.add(hit);
      inv.userData = { id: invNo, led, hit, rowZ: z, x0: b.x0, x1: b.x0 + len };
      hit.userData.inverter = invNo;
      INVERTERS.push(inv);
    }
  });
  const pm = new THREE.InstancedMesh(postGeo, railMat, postPos.length);
  const m4 = new THREE.Matrix4();
  postPos.forEach((p, i) => { m4.compose(new V3(p[0], p[2] / 2, p[1]), new THREE.Quaternion(), new V3(1, p[2], 1)); pm.setMatrixAt(i, m4); });
  pm.castShadow = true; scene.add(pm);
  panels.instanceColor.needsUpdate = true;
  for (const k of Object.keys(STRING_PANELS)) STR_LOOK[k] = { cur: CLEAN.clone(), want: CLEAN.clone(), flash: 0 };
}
function inv(id) { return INVERTERS.find((v) => v.userData.id === id); }
// centre of a set of strings (for zones, drone paths, labels)
function stringsBox(ids) {
  const box = new THREE.Box3();
  for (const id of ids) for (const i of STRING_PANELS[id] || []) box.expandByPoint(PANEL[i].pos);
  return box;
}
// panel instance that holds module m (1..22) of a string
function modulePanel(id, m) {
  const list = (STRING_PANELS[id] || []).slice().sort((a, b) => PANEL[a].col - PANEL[b].col || PANEL[a].s - PANEL[b].s);
  if (!list.length) return null;
  return list[Math.min(list.length - 1, Math.floor(((m - 1) / 22) * list.length))];
}

/* zone highlight (follows the strings of the newest open anomaly) */
const zoneLineMat = new THREE.LineBasicMaterial({ color: 0xf5a623, transparent: true, opacity: 1 });
const zone = new THREE.Group(); zone.visible = false; scene.add(zone);
zone.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), zoneLineMat));
const zoneFillMat = new THREE.MeshBasicMaterial({ color: 0xf5a623, transparent: true, opacity: 0.1, depthWrite: false });
zone.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), zoneFillMat));
function placeZone(ids) {
  const b = stringsBox(ids); if (b.isEmpty()) { zone.visible = false; return; }
  const c = b.getCenter(new V3()), s = b.getSize(new V3());
  zone.position.set(c.x, 1.8, c.z); zone.scale.set(s.x + 1.4, 3.8, 4.4); zone.visible = true;
}

/* hotspot marker (optimizer temp_delta) */
const hotspot = new THREE.Group(); hotspot.visible = false; scene.add(hotspot);
{
  const glowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 64, 2, 64, 64, 62);
    gr.addColorStop(0, 'rgba(255,240,200,1)'); gr.addColorStop(0.25, 'rgba(255,120,60,0.9)'); gr.addColorStop(1, 'rgba(255,60,40,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
  })();
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  sp.scale.set(2.4, 2.4, 1); hotspot.add(sp); hotspot.userData.sprite = sp;
}

/* ---------------- buildings ---------------- */
function textPlate(text, w, h, bg, fg) {
  const c = document.createElement('canvas'); c.width = 512; c.height = Math.round(512 * h / w);
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = fg; g.font = `700 ${Math.round(c.height * 0.5)}px Inter, system-ui, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, c.width / 2, c.height / 2 + 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t }));
}
{
  const b = new THREE.Group(); b.position.set(-42, 0, 23); scene.add(b);
  mesh(new THREE.BoxGeometry(12, 4.2, 7), std('#e8e4dc', { roughness: 0.7 }), 0, 2.1, 0, b);
  mesh(new THREE.BoxGeometry(12.8, 0.35, 7.8), std('#3a3f46', { roughness: 0.6 }), 0, 4.35, 0, b);
  const glass = std('#22303c', { roughness: 0.06, metalness: 0.7, emissive: '#ffb56b', emissiveIntensity: 0.08 });
  for (const x of [-4, -1.2, 3.8]) mesh(new THREE.BoxGeometry(2.2, 1.4, 0.08), glass, x, 2.5, 3.52, b);
  mesh(new THREE.BoxGeometry(1.3, 2.4, 0.08), std('#55667a'), 1.4, 1.2, 3.52, b);
  const sign = textPlate('CONTROL ROOM', 4.2, 0.6, '#1f2a37', '#ffffff'); sign.position.set(1.4, 3.35, 3.57); b.add(sign);
  mesh(new THREE.BoxGeometry(1.4, 0.8, 1), std('#d5dbe1'), -3.5, 4.9, -1.5, b);
  mesh(new THREE.BoxGeometry(1.4, 0.8, 1), std('#d5dbe1'), -1.6, 4.9, -1.5, b);
  for (let i = 0; i < 4; i++) { const p = mesh(new THREE.BoxGeometry(1.6, 0.05, 1.0), std('#1d3d78', { metalness: 0.3, roughness: 0.25 }), 2 + i * 1.7, 4.9, 1.2, b); p.rotation.x = 0.25; }
}
{ // ESS containers + transformer
  for (const x of [-20, -13]) {
    const g = new THREE.Group(); g.position.set(x, 0, 23); scene.add(g);
    mesh(new THREE.BoxGeometry(6.06, 2.6, 2.44), std('#dcdeda', { roughness: 0.6 }), 0, 1.3, 0, g);
    for (let k = -2.7; k <= 2.7; k += 0.45) mesh(new THREE.BoxGeometry(0.06, 2.4, 0.04), std('#c9ccc8'), k, 1.3, 1.23, g, false);
    mesh(new THREE.BoxGeometry(6.08, 0.12, 2.46), std('#4f7d63'), 0, 2.2, 0, g, false);
  }
  const t = new THREE.Group(); t.position.set(-4.5, 0, 24); scene.add(t);
  mesh(new THREE.BoxGeometry(2.8, 2.2, 2), std('#7b8e86'), 0, 1.1, 0, t);
  for (let k = -1.2; k <= 1.2; k += 0.3) mesh(new THREE.BoxGeometry(0.05, 1.7, 0.5), std('#6b7d75'), k, 1.1, 1.2, t);
  for (const x of [-0.8, 0, 0.8]) mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.7, 8), std('#c9b98a'), x, 2.5, 0, t);
}
{
  const poleM = std('#8d9399', { metalness: 0.7, roughness: 0.45 });
  const headM = std('#2e3237', { roughness: 0.4 });
  const lensM = new THREE.MeshStandardMaterial({ color: '#fff3dc', emissive: '#ffe2b0', emissiveIntensity: 0.6 });
  for (let x = -66; x <= 66; x += 22) {
    const p = new THREE.Group(); p.position.set(x, 0, 16.8); scene.add(p);
    mesh(new THREE.CylinderGeometry(0.07, 0.11, 7.5, 10), poleM, 0, 3.75, 0, p);
    mesh(new THREE.BoxGeometry(0.08, 0.08, 1.6), poleM, 0, 7.4, -0.75, p);
    mesh(new THREE.BoxGeometry(0.32, 0.12, 0.7), headM, 0, 7.35, -1.5, p);
    mesh(new THREE.BoxGeometry(0.26, 0.02, 0.6), lensM, 0, 7.28, -1.5, p, false);
  }
  for (const [x, z] of [[-79, -51], [79, -51], [-79, 43], [79, 43]]) {
    const p = new THREE.Group(); p.position.set(x, 0, z); scene.add(p);
    mesh(new THREE.CylinderGeometry(0.06, 0.09, 6, 10), poleM, 0, 3, 0, p);
    mesh(new THREE.BoxGeometry(0.22, 0.2, 0.45), std('#e7e8e6', { roughness: 0.35 }), 0, 5.8, 0.15, p);
  }
}
const PAD = new V3(44, 0, 24);
{
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#2b323b'; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#ffc928'; g.lineWidth = 10; g.beginPath(); g.arc(128, 128, 110, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#ffffff'; g.fillRect(84, 64, 22, 128); g.fillRect(150, 64, 22, 128); g.fillRect(84, 118, 88, 20);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  mesh(new THREE.CylinderGeometry(4, 4.2, 0.14, 48), std('#2b323b'), PAD.x, 0.07, PAD.z, scene, false);
  const top = new THREE.Mesh(new THREE.CircleGeometry(3.9, 48), new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 }));
  top.rotation.x = -Math.PI / 2; top.position.set(PAD.x, 0.15, PAD.z); top.receiveShadow = true; scene.add(top);
  mesh(new RoundedBoxGeometry(1.6, 1.1, 1.2, 2, 0.1), std('#e3e7eb'), PAD.x + 5.4, 0.55, PAD.z - 1.5);
}

/* ---------------- drone ---------------- */
const drone = new THREE.Group();
const rotors = [];
{
  const white = std('#f4f6f8', { roughness: 0.4 });
  const dark = std('#2a2f36', { roughness: 0.5 });
  mesh(new RoundedBoxGeometry(0.7, 0.2, 0.7, 3, 0.08), white, 0, 0, 0, drone);
  mesh(new THREE.SphereGeometry(0.1, 12, 10), dark, 0, -0.14, 0.26, drone);
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const ax = Math.sin(a) * 0.62, az = Math.cos(a) * 0.62;
    const arm = mesh(new THREE.BoxGeometry(0.08, 0.06, 0.62), dark, ax / 2, 0, az / 2, drone); arm.rotation.y = a;
    mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.12, 10), dark, ax, 0.06, az, drone);
    const r = mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.012, 24), new THREE.MeshBasicMaterial({ color: 0x9aa4ae, transparent: true, opacity: 0.45, depthWrite: false }), ax, 0.13, az, drone, false);
    const blade = mesh(new THREE.BoxGeometry(0.62, 0.01, 0.06), dark, 0, 0.005, 0, r, false);
    rotors.push(r);
  }
  const led = mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: 0x36e08a }), 0, 0.12, -0.34, drone, false);
  drone.userData.led = led;
}
drone.scale.setScalar(2.3);
drone.position.set(PAD.x, 0.6, PAD.z);
scene.add(drone);
const beam = new THREE.Mesh(
  new THREE.ConeGeometry(3.2, 9, 40, 1, true),
  new THREE.MeshBasicMaterial({ color: 0xffc23d, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide })
);
beam.visible = false; scene.add(beam);
let droneSpin = 0;

/* ---------------- cleaning robot ---------------- */
const ROBOT_PARK = 48.2;
const robot = new THREE.Group();
{
  const z = rowZ(2);
  const n = new V3(0, Math.cos(TILT), Math.sin(TILT));
  robot.position.set(ROBOT_PARK, H, z).addScaledVector(n, 0.2);
  robot.rotation.x = TILT;
  mesh(new RoundedBoxGeometry(0.45, 0.28, 3.8, 2, 0.06), std('#eef1f4', { roughness: 0.5 }), 0, 0.06, 0, robot);
  mesh(new THREE.BoxGeometry(0.47, 0.06, 3.82), std('#1aa3c4'), 0, 0.2, 0, robot, false);
  const brush = mesh(new THREE.CylinderGeometry(0.11, 0.11, 3.7, 12), std('#ff9b3d'), -0.3, -0.05, 0, robot);
  brush.rotation.x = Math.PI / 2;
  robot.userData.brush = brush;
  scene.add(robot);
}

/* ---------------- characters ---------------- */
const gradMap = (() => {
  const t = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255, 190, 190, 190, 255, 255, 255, 255, 255]), 3, 1);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
})();
const toon = (color, o = {}) => new THREE.MeshToonMaterial({ color, gradientMap: gradMap, ...o });
const OUT = new THREE.MeshBasicMaterial({ color: 0x1e2230, side: THREE.BackSide });
function part(parent, geo, mat, x, y, z, outline = 0.05) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.castShadow = true; parent.add(m);
  if (outline) { const o = new THREE.Mesh(geo, OUT); o.scale.setScalar(1 + outline); m.add(o); }
  return m;
}

const BLOB_TEX = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  gr.addColorStop(0, 'rgba(20,30,20,0.9)'); gr.addColorStop(1, 'rgba(20,30,20,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
})();
function makeCharacter(cfg) {
  const root = new THREE.Group();
  const body = new THREE.Group(); body.scale.setScalar(1.7); root.add(body);
  const M = (c, r = 0.8, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...o });
  const skin = M(cfg.skin, 0.55), top = M(cfg.top, 0.82), pants = M(cfg.pants, 0.88), shoe = M(cfg.shoes, 0.45), hair = M(cfg.hair, 0.55);
  const sleeve = cfg.sleeve ? M(cfg.sleeve, 0.82) : top;
  const add = (parent, geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; };
  const legs = [], knees = [];
  for (const s of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(s * 0.09, 0.92, 0); body.add(hip);
    add(hip, new THREE.CapsuleGeometry(0.072, 0.3, 6, 14), pants, 0, -0.21, 0);
    const knee = new THREE.Group(); knee.position.y = -0.43; hip.add(knee);
    add(knee, new THREE.CapsuleGeometry(0.056, 0.3, 6, 14), pants, 0, -0.21, 0);
    add(knee, new RoundedBoxGeometry(0.1, 0.07, 0.25, 3, 0.03), shoe, 0, -0.455, 0.05);
    legs.push(hip); knees.push(knee);
  }
  add(body, new THREE.SphereGeometry(0.15, 24, 16), pants, 0, 0.96, 0).scale.set(1.08, 0.62, 0.78);
  const prof = [[0.001, 0.94], [0.135, 0.955], [0.142, 1.05], [0.158, 1.2], [0.172, 1.33], [0.162, 1.42], [0.1, 1.47], [0.05, 1.49], [0.001, 1.495]].map((p) => new THREE.Vector2(p[0], p[1]));
  add(body, new THREE.LatheGeometry(prof, 32), top, 0, 0, 0).scale.z = 0.7;
  if (cfg.vest) {
    const vp = [[0.15, 1.0], [0.152, 1.05], [0.168, 1.2], [0.182, 1.33], [0.17, 1.42], [0.12, 1.46]].map((p) => new THREE.Vector2(p[0], p[1]));
    const v = add(body, new THREE.LatheGeometry(vp, 32), M(cfg.vest, 0.7, { side: THREE.DoubleSide }), 0, 0, 0); v.scale.z = 0.72;
    const refl = M('#e4e8ea', 0.35, { metalness: 0.4, emissive: '#ffffff', emissiveIntensity: 0.05 });
    for (const y of [1.12, 1.26]) { const r = add(body, new THREE.CylinderGeometry(0.168 + (y - 1.12) * 0.09, 0.166 + (y - 1.12) * 0.09, 0.028, 32, 1, true), refl, 0, y, 0); r.scale.z = 0.73; }
  }
  if (cfg.accent) {
    const sc = add(body, new THREE.TorusGeometry(0.075, 0.022, 10, 24), M(cfg.accent, 0.6), 0, 1.47, 0.01); sc.rotation.x = Math.PI / 2; sc.scale.set(1.1, 1, 1);
  }
  add(body, new THREE.CylinderGeometry(0.042, 0.048, 0.1, 16), skin, 0, 1.53, 0);
  const head = new THREE.Group(); head.position.set(0, 1.645, 0); body.add(head);
  add(head, new THREE.SphereGeometry(0.1, 32, 24), skin, 0, 0, 0).scale.set(0.9, 1.12, 1.0);
  add(head, new THREE.SphereGeometry(0.016, 12, 8), skin, 0, -0.012, 0.098);
  for (const s of [-1, 1]) add(head, new THREE.SphereGeometry(0.02, 10, 8), skin, s * 0.09, 0, 0).scale.set(0.5, 1, 0.8);
  const eyeM = M('#22202a', 0.3);
  for (const s of [-1, 1]) add(head, new THREE.SphereGeometry(0.011, 10, 8), eyeM, s * 0.034, 0.014, 0.088).scale.set(1, 1.25, 0.6);
  if (cfg.mus) { const mu = add(head, new THREE.CapsuleGeometry(0.009, 0.04, 4, 8), M('#2a1f1a', 0.7), 0, -0.04, 0.093); mu.rotation.z = Math.PI / 2; }
  const capGeo = (r, th) => new THREE.SphereGeometry(r, 32, 16, 0, Math.PI * 2, 0, Math.PI * th);
  const backGeo = (r, th) => new THREE.SphereGeometry(r, 32, 16, Math.PI, Math.PI, 0, Math.PI * th);
  if (cfg.style === 'bun') {
    const c = add(head, capGeo(0.104, 0.5), hair, 0, 0.004, -0.004); c.scale.set(0.93, 1.13, 1.03); c.rotation.x = -0.32;
    add(head, backGeo(0.103, 0.7), hair, 0, 0, -0.006).scale.set(0.94, 1.13, 1.02);
    add(head, new THREE.SphereGeometry(0.048, 20, 14), hair, 0, 0.02, -0.12);
  } else if (cfg.style === 'short') {
    const c = add(head, capGeo(0.104, 0.46), hair, 0, 0.008, -0.004); c.scale.set(0.93, 1.13, 1.03); c.rotation.x = -0.25;
    add(head, backGeo(0.102, 0.6), hair, 0, 0, -0.005).scale.set(0.93, 1.13, 1.02);
    const fm = M('#1c1f24', 0.3, { metalness: 0.6 });
    for (const s of [-1, 1]) { const g = add(head, new THREE.TorusGeometry(0.022, 0.0035, 6, 20), fm, s * 0.034, 0.012, 0.094); }
    add(head, new THREE.BoxGeometry(0.02, 0.004, 0.004), fm, 0, 0.014, 0.1);
  } else if (cfg.style === 'helmet') {
    add(head, backGeo(0.102, 0.62), hair, 0, 0, -0.005).scale.set(0.93, 1.13, 1.02);
    const hm = M(cfg.helmet || '#f2f2ee', 0.35);
    add(head, new THREE.SphereGeometry(0.122, 32, 14, 0, Math.PI * 2, 0, Math.PI / 2), hm, 0, 0.035, -0.004).scale.set(0.97, 0.92, 1.06);
    add(head, new THREE.CylinderGeometry(0.135, 0.14, 0.012, 32), hm, 0, 0.038, 0.012).scale.set(1, 1, 1.12);
    add(head, new THREE.BoxGeometry(0.02, 0.025, 0.2), hm, 0, 0.145, -0.005);
  } else if (cfg.style === 'hijab') {
    const hj = M(cfg.hair, 0.8, { side: THREE.DoubleSide }), hjd = M(cfg.hijabDark || cfg.hair, 0.8, { side: THREE.DoubleSide });
    // wrap round the head with the face left open, a crown over the forehead, and a drape over neck and shoulders
    const wrap = add(head, new THREE.SphereGeometry(0.114, 36, 20, Math.PI / 2 + 0.95, Math.PI * 2 - 1.9, 0, Math.PI * 0.86), hj, 0, -0.004, -0.006); wrap.scale.set(0.95, 1.14, 1.04);
    const crown = add(head, new THREE.SphereGeometry(0.116, 36, 10, 0, Math.PI * 2, 0, Math.PI * 0.3), hjd, 0, -0.002, -0.004); crown.scale.set(0.95, 1.14, 1.04);
    const dp = [[0.07, 1.66], [0.095, 1.57], [0.15, 1.5], [0.2, 1.44], [0.215, 1.35], [0.19, 1.27]].map((q) => new THREE.Vector2(q[0], q[1]));
    add(body, new THREE.LatheGeometry(dp, 36), hj, 0, 0, 0).scale.z = 0.8;
  }
  const arms = [], elbows = [];
  for (const s of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(s * 0.205, 1.4, 0); body.add(sh);
    add(sh, new THREE.CapsuleGeometry(0.046, 0.2, 6, 12), sleeve, 0, -0.145, 0);
    const el = new THREE.Group(); el.position.y = -0.29; sh.add(el);
    add(el, new THREE.CapsuleGeometry(0.04, 0.19, 6, 12), sleeve, 0, -0.135, 0);
    add(el, new THREE.SphereGeometry(0.042, 14, 10), skin, 0, -0.29, 0.005).scale.set(0.75, 1.1, 0.55);
    arms.push(sh); elbows.push(el);
  }
  let prop = null;
  if (cfg.prop === 'tablet') {
    prop = new THREE.Group(); prop.position.set(-0.07, 1.06, 0.25); prop.rotation.set(-0.95, 0.2, 0); body.add(prop);
    add(prop, new RoundedBoxGeometry(0.19, 0.012, 0.26, 2, 0.006), M('#2a2d33', 0.3, { metalness: 0.6 }), 0, 0, 0);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.24), new THREE.MeshBasicMaterial({ color: 0x9d8cff })); scr.rotation.x = -Math.PI / 2; scr.position.y = 0.007; prop.add(scr);
    prop.userData.screen = scr;
  } else if (cfg.prop === 'laptop') {
    prop = new THREE.Group(); prop.position.set(0, 1.0, 0.28); body.add(prop);
    const al = M('#b9bdc4', 0.3, { metalness: 0.8 });
    add(prop, new RoundedBoxGeometry(0.32, 0.016, 0.22, 2, 0.006), al, 0, 0, 0);
    const lid = new THREE.Group(); lid.position.set(0, 0.008, -0.105); lid.rotation.x = -1.8; prop.add(lid);
    add(lid, new RoundedBoxGeometry(0.32, 0.01, 0.22, 2, 0.004), al, 0, 0, 0.11);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.29, 0.19), new THREE.MeshBasicMaterial({ color: 0x7fe7ff })); scr.rotation.x = Math.PI / 2; scr.position.set(0, -0.006, 0.11); lid.add(scr);
    prop.userData.screen = scr;
  } else if (cfg.prop === 'remote') {
    prop = new THREE.Group(); prop.position.set(0, 1.05, 0.25); prop.rotation.x = -0.6; body.add(prop);
    add(prop, new RoundedBoxGeometry(0.2, 0.035, 0.1, 2, 0.015), M('#2a2d33', 0.4), 0, 0, 0);
    for (const s of [-1, 1]) add(prop, new THREE.CylinderGeometry(0.011, 0.011, 0.03, 8), M('#8892a0', 0.4), s * 0.055, 0.03, 0);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.045), new THREE.MeshBasicMaterial({ color: 0xffc23d })); scr.rotation.x = -Math.PI / 2; scr.position.set(0, 0.019, 0); prop.add(scr);
    prop.userData.screen = scr;
  }
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 2.3), new THREE.MeshBasicMaterial({ map: BLOB_TEX, transparent: true, depthWrite: false, opacity: 0.5 }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.05; root.add(blob);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 0.95, 64), new THREE.MeshBasicMaterial({ color: cfg.color, transparent: true, opacity: 0, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06; root.add(ring);
  const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 3.2, 12), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  hit.position.y = 1.6; root.add(hit);
  scene.add(root);
  return { root, body, legs, knees, arms, elbows, head, eyes: [], prop, ring, hit };
}

/* ---------------- agents ---------------- */
const AGENTS = {
  mgr: {
    id: 'mgr', name: 'Farm Manager', role: 'AI agent', color: '#7c5ce0',
    blurb: '',
    tools: [],
    home: new V3(-37, 0, 30.5), yaw: 0.35,
    cfg: { style: 'hijab', skin: '#e3ad86', hair: '#9b7cf0', hijabDark: '#8a6ae6', top: '#7c5ce0', pants: '#2d2840', shoes: '#1d1e22', prop: 'tablet' },
    holdL: [-0.25, 0.12, -1.55], holdR: null,
  },
  pe: {
    id: 'pe', name: 'Platform Engineer', role: 'AI agent', color: '#1aa3c4',
    blurb: '',
    tools: [],
    home: new V3(-27, 0, 30.5), yaw: -0.25,
    cfg: { style: 'short', skin: '#f2c9a2', hair: '#2a2420', top: '#1aa3c4', pants: '#2c3440', shoes: '#ecebe6', prop: 'laptop' },
    holdL: [-0.32, 0.2, -1.3], holdR: [-0.32, -0.2, -1.3],
  },
  ops: {
    id: 'ops', name: 'Field Ops Manager', role: 'AI agent', color: '#f08a24',
    blurb: '',
    tools: [],
    home: new V3(35, 0, 27), yaw: -0.5,
    cfg: { style: 'helmet', skin: '#b0734b', hair: '#221a15', top: '#f08a24', pants: '#4a4f5a', shoes: '#4b3a2a', prop: 'remote', vest: '#ffd23d', helmet: '#ffc23d', mus: true },
    holdL: [-0.3, 0.18, -1.2], holdR: [-0.3, -0.18, -1.2],
  },
};
const agents = Object.values(AGENTS);
const pickables = [];
for (const a of agents) {
  a.char = makeCharacter({ ...a.cfg, color: a.color });
  a.root = a.char.root;
  a.root.traverse((o) => { o.userData.agent = a.id; });
  pickables.push(a.char.hit);
  Object.assign(a, { trace: [], kind: 'idle', task: '', path: [], speed: 3.4, phase: 0, yawNow: a.yaw, yawWant: a.yaw, bubble: null, nextBlink: 2 + rnd() * 3, arrive: null, lookAt: null });
}

/* ---------------- skinned character models ---------------- */
const LOOK = {
  mgr: { body: '#ece8f3', joint: '#6b55c9', glow: '#7c5ce0' },
  pe: { body: '#2b3036', joint: '#1aa3c4', glow: '#1aa3c4' },
  ops: { body: '#e3772b', joint: '#2b2e33', glow: '#000000' },
};
function attachModel(a, gltf) {
  const m = cloneSkinned(gltf.scene);
  m.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(m);
  const s = 2.7 / Math.max(0.01, box.max.y - box.min.y);
  m.scale.setScalar(s); m.position.y = -box.min.y * s;
  const L = LOOK[a.id];
  m.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      o.material = o.material.clone();
      if (/joint/i.test(o.material.name)) {
        o.material.color.set(L.joint); o.material.metalness = 0.55; o.material.roughness = 0.3;
        o.material.emissive = new THREE.Color(L.glow); o.material.emissiveIntensity = 0.25;
      } else {
        o.material.color.set(L.body); o.material.metalness = 0.2; o.material.roughness = 0.3;
      }
      o.userData.agent = a.id;
    }
  });
  a.root.add(m);
  a.char.body.visible = false;
  const mixer = new THREE.AnimationMixer(m);
  const clip = (n) => gltf.animations.find((c) => c.name === n);
  const idle = mixer.clipAction(clip('idle')), walk = mixer.clipAction(clip('walk'));
  const ag = clip('agree').clone(); THREE.AnimationUtils.makeClipAdditive(ag);
  const agree = mixer.clipAction(ag); agree.setLoop(THREE.LoopOnce, 1);
  idle.play(); walk.play(); walk.setEffectiveWeight(0);
  idle.time = rnd() * 3;
  let head = null; m.traverse((o) => { if (o.isBone && /Head$/.test(o.name)) head = o; });
  a.model = { m, mixer, idle, walk, agree, head, w: 0, think: 0 };
}
function loadModels() {
  const parse = (buf) => new GLTFLoader().parse(buf, '', (gltf) => { for (const a of agents) attachModel(a, gltf); }, (e) => console.error(e));
  if (window.__XBOT_B64) {
    const bin = atob(window.__XBOT_B64); const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    parse(buf.buffer); return;
  }
  fetch('assets/Xbot.glb').then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status))).then(parse).catch((e) => console.warn('Xbot.glb not loaded, using built-in characters', e));
}

/* ---------------- animation helpers (real time; the platform owns sim time) ---------------- */
let realT = 0;
let tweens = [];
function tween(dur, fn) { return new Promise((res) => tweens.push({ t: 0, dur, fn, res })); }
function walkTo(a, pts) {
  a.path = pts.map((p) => new V3(p[0], 0, p[1]));
  a.lookAt = null;
  return new Promise((res) => { a.arrive = { res }; });
}
function face(a, b) { a.lookAt = b; }
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

/* ---------------- UI ---------------- */
const KIND = {
  idle: ['Idle', '#8a94a3'], watch: ['Watching', '#2fb36b'], think: ['Thinking', '#1aa3c4'], walk: ['Walking', '#2fb36b'],
  wait: ['Waiting', '#e09a1a'], busy: ['Working', '#3f7fe0'], talk: ['Talking', '#7c5ce0'], done: ['Done', '#2fb36b'],
};
const STATUS_KIND = { idle: 'idle', watching: 'watch', thinking: 'think', walking: 'walk', waiting: 'wait', working: 'busy', busy: 'busy', talking: 'talk', done: 'done' };
const overlay = $('overlay');
for (const a of agents) {
  const el = document.createElement('div'); el.className = 'tag';
  el.innerHTML = `<div class="bubble" hidden></div><button type="button" class="name" aria-label="Open ${a.name}, ${a.role}"><span class="dot"></span><span class="nm">${a.name}</span><span class="rl">${a.role}</span></button>`;
  overlay.appendChild(el);
  el.querySelector('.name').addEventListener('click', () => openCard(a));
  a.tagEl = el; a.bubbleEl = el.querySelector('.bubble'); a.dotEl = el.querySelector('.dot');
}
const siteLabels = [
  ['Control room', new V3(-42, 6.2, 23)], ['Battery storage', new V3(-16.5, 4, 23)],
  ['Block A · INV-01 to 06', new V3(-30, 4, -44)], ['Block B · INV-07 to 12', new V3(30, 4, -44)],
].map(([t, p]) => { const el = document.createElement('div'); el.className = 'site'; el.textContent = t; overlay.appendChild(el); return { el, p }; });
// inverter labels (only shown when something is wrong)
const invLabels = INVERTERS.map((iv) => {
  const el = document.createElement('div'); el.className = 'site invl'; el.hidden = true; overlay.appendChild(el);
  return { el, iv, p: new V3(iv.position.x, 3.2, iv.position.z) };
});
const zoneEl = document.createElement('div'); zoneEl.className = 'zone'; zoneEl.hidden = true;
zoneEl.innerHTML = '<b></b><span></span>'; overlay.appendChild(zoneEl);
let zoneAnchor = new V3();
function setZone(title, text, tone) { zoneEl.hidden = false; zoneEl.querySelector('b').textContent = title; zoneEl.querySelector('span').textContent = text; zoneEl.dataset.tone = tone; }
const hotEl = document.createElement('button'); hotEl.type = 'button'; hotEl.className = 'zone hot'; hotEl.hidden = true; overlay.appendChild(hotEl);
hotEl.addEventListener('click', () => { if (hotspot.userData.id) openInfo({ kind: 'string', id: hotspot.userData.string, module: hotspot.userData.module }); });
const crewEl = document.createElement('div'); crewEl.className = 'site crew'; crewEl.hidden = true; overlay.appendChild(crewEl);

function setStatus(a, kind, task) {
  a.kind = kind; a.task = task || a.task;
  a.dotEl.style.background = KIND[kind][1];
  if (kind === 'think') a.bubble = { type: 'think' };
  else if (a.bubble && a.bubble.type === 'think') a.bubble = null;
  renderBubble(a);
  if (cardAgent === a) renderCard();
}
function say(a, text, dur = 3.5) {
  a.bubble = { type: 'say', text, until: realT + dur }; renderBubble(a);
  if (a.model) { a.model.agree.reset(); a.model.agree.play(); }
}
function renderBubble(a) {
  const b = a.bubble, el = a.bubbleEl;
  if (!b) { el.hidden = true; return; }
  el.hidden = false;
  el.className = 'bubble ' + b.type;
  if (b.type === 'think') el.innerHTML = '<i></i><i></i><i></i>';
  else el.textContent = b.text;
  el.style.setProperty('--c', a.color);
}
const STEP_KIND = { trigger: 'TRIGGER', thought: 'THOUGHT', action: 'ACTION', observation: 'OBSERVATION', decision: 'DECISION', result: 'RESULT', handoff: 'HANDOFF' };
function log(ids, kind, text, code = '', from = ids[0], to = null, t = null, key = null) {
  const e = { t: t || hhmm(clock.nowMs() || Date.now()), kind, text, code, from, to };
  for (const id of ids) {
    const A = AGENTS[id]; if (!A) continue;
    const ck = `${e.t}|${kind}|${String(text).slice(0, 40)}`;
    if (A.trace.some((x) => x.ck === ck)) continue;
    A.trace.push({ ...e, key, ck }); if (A.trace.length > 120) A.trace.shift();
  }
  if (cardAgent && ids.includes(cardAgent.id)) renderCard();
  for (const id of ids) { const A = AGENTS[id]; if (!A) continue; const n = A.tagEl.querySelector('.name'); n.classList.remove('ping'); void n.offsetWidth; n.classList.add('ping'); }
}
function toast(text, tone = 'info') {
  const el = document.createElement('div'); el.className = 'toast'; el.dataset.tone = tone; el.textContent = text;
  $('toasts').appendChild(el);
  while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  setTimeout(() => el.classList.add('out'), 5200);
  setTimeout(() => el.remove(), 5700);
}
bus.on('toast', (t) => toast(t.text, t.tone));

/* ---------------- side card: agents and equipment ---------------- */
let cardAgent = null, cardInfo = null;
const card = $('card');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function openCard(a) {
  cardAgent = a; cardInfo = null; focus = { agent: a, t: 0 }; homeAnim = null;
  card.classList.add('open'); card.classList.remove('info'); card.setAttribute('aria-hidden', 'false');
  renderCard();
  api.agentProfile(a.id).then((p) => {
    const soul = String((p.soul && p.soul.text) || '').split(/\n\s*\n/).map((x) => x.trim()).filter((x) => x && !/^#\s/.test(x));
    a.blurb = soul[0] || ''; a.tools = p.tools || [];
  }).catch((e) => { a.blurb = `Profile unavailable: ${e.message}`; a.tools = []; })
    .finally(() => { if (cardAgent === a) renderCard(); });
  $('cClose').focus({ preventScroll: true });
  $('hint').classList.add('gone');
}
function openInfo(target, notify = true) {
  if (notify && !DASH && parent !== window) {
    const info = pickToInfo({ [target.kind]: target.id });
    if (info && target.module) info.module = target.module;
    parent.postMessage({ type: 'vsf:map-select', info }, location.origin);
  }
  cardAgent = null; cardInfo = target; homeAnim = null;
  const p = target.kind === 'emi' ? EMI_POS.clone().setY(5) : target.kind === 'inverter' ? inv(target.id).position.clone().add(new V3(0, 1, 0)) : stringsBox(target.scope?.length ? target.scope : [target.id]).getCenter(new V3());
  const extent = target.scope?.length > 1 ? stringsBox(target.scope).getSize(new V3()).length() : 0;
  focus = { point: p, t: 0, dist: target.kind === 'emi' ? 16 : Math.max(22, extent * 1.4) };
  card.classList.add('open', 'info'); card.setAttribute('aria-hidden', 'false');
  renderInfo();
  $('hint').classList.add('gone');
}
function closeCard(notify = true) {
  if (!cardAgent && !cardInfo) return;
  if (notify && cardInfo && parent !== window) parent.postMessage({type:'vsf:map-select', info:null}, location.origin);
  cardAgent = null; cardInfo = null; focus = null; homeAnim = { t: 0 };
  card.classList.remove('open', 'info'); card.setAttribute('aria-hidden', 'true');
  selBox.visible = false;
}
$('cClose').addEventListener('click', closeCard);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCard(); });
function renderCard() {
  const a = cardAgent; if (!a) return;
  card.style.setProperty('--c', a.color);
  $('cAvatar').style.background = `radial-gradient(circle at 50% 35%, #2c3646, #11151d)`;
  $('cAvatar').style.border = `2px solid ${a.color}`;
  $('cAvatar').innerHTML = clay(a.id);
  $('cName').textContent = a.name;
  $('cRole').textContent = a.role;
  // who the agent is and its tools come from solar-agents (SOUL.md, agent.json), read when the card opens
  $('cBlurb').textContent = a.blurb || 'Loading this agent\'s profile from solar-agents…';
  const k = KIND[a.kind] || KIND.idle;
  $('cStatus').innerHTML = `<span class="pill" style="--p:${k[1]}"><span></span>${k[0]}</span><span class="task">${esc(a.task)}</span>`;
  $('cTools').innerHTML = a.tools.map((t) => `<code>${esc(t)}</code>`).join('');
  const list = $('cTrace');
  if (!a.trace.length) {
    list.innerHTML = '<p class="empty">No steps yet. My steps appear here as I work.</p>';
  } else {
    list.innerHTML = a.trace.map((e) => {
      const who = e.from && e.from !== a.id ? `<span class="from">from ${esc(AGENTS[e.from] ? AGENTS[e.from].name : e.from)}</span>` : (e.to ? `<span class="from">to ${esc(AGENTS[e.to] ? AGENTS[e.to].name : e.to)}</span>` : '');
      return `<li data-k="${e.kind}"><div class="meta"><time>${e.t}</time><b>${e.kind}</b>${who}</div><p>${esc(e.text)}</p>${e.code ? `<pre>${esc(e.code)}</pre>` : ''}</li>`;
    }).join('') + (a.kind === 'think' ? '<li class="live"><i></i><i></i><i></i> reasoning</li>' : '');
  }
  const sc = $('cScroll'); sc.scrollTop = sc.scrollHeight;
}

const ST_TONE = { normal: ['Normal', '#2fb36b'], low: ['Below baseline', '#e09a1a'], zero: ['No current', '#e0524a'], no_data: ['No data', '#8a94a3'] };
const pct = (v) => (v == null ? '—' : Math.round(v * 100) + '%');
let infoSeq = 0;
async function renderInfo() {
  const t = cardInfo; if (!t) return;
  const my = ++infoSeq;
  card.style.setProperty('--c', '#f5a623');
  $('cAvatar').style.background = '#3a4556'; $('cAvatar').style.border = '0';
  if (t.kind === 'emi') {
    const e = store.emi || {}, w = store.weather || {};
    const cond = String(w.condition || '—').replace('_', ' ');
    $('cAvatar').textContent = '☀'; $('cName').textContent = 'EMI-01'; $('cRole').textContent = 'Environmental monitor · weather station';
    $('cBlurb').textContent = 'The plant’s reference for sunlight. Every string and inverter is judged against what this station measures.';
    $('cStatus').innerHTML = `<span class="pill" style="--p:${e.online === false ? '#8a94a3' : '#2fb36b'}"><span></span>${e.online === false ? 'No data' : 'Online'}</span><span class="task">${esc(cond)}${w.cloud_pct != null ? ` · ${w.cloud_pct}% cloud` : ''}${w.rain_mm ? ` · ${w.rain_mm} mm rain` : ''}</span>`;
    const dirTxt = e.wind_direction_deg == null ? '' : ' ' + ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(e.wind_direction_deg / 45) % 8];
    $('cInfo').innerHTML = `<dl class="kv2">
      <div><dt>Irradiance (POA)</dt><dd>${fmt(e.irradiance_w_m2, 0)} W/m²</dd></div><div><dt>Irradiation today</dt><dd>${fmt(e.irradiation_today_kwh_m2, 2)} kWh/m²</dd></div>
      <div><dt>Module temp</dt><dd>${fmt(e.module_temp_c, 1)} °C</dd></div><div><dt>Ambient temp</dt><dd>${fmt(e.ambient_temp_c, 1)} °C</dd></div>
      <div><dt>Wind</dt><dd>${fmt(e.wind_speed_m_s, 1)} m/s${dirTxt}</dd></div><div><dt>Humidity</dt><dd>${w.humidity_pct == null ? '—' : w.humidity_pct + '%'}</dd></div>
      <div><dt>Visibility</dt><dd>${fmt(w.visibility_km, 0)} km</dd></div><div><dt>Data as of</dt><dd>${esc(tsHHMM(e.as_of))}</dd></div></dl>
      <h4>Irradiance today</h4><div id="emiSpark" class="spark"><p class="empty">Loading…</p></div>
      <p class="empty" style="margin-top:6px">Rain and cloud come from the met service feed; the station measures sunlight, temperature and wind.</p>`;
    selectStrings([]);
    const now = clock.nowMs(); if (now == null) return;
    let pts = [];
    try { const d = await api.history('EMI-01', 'irradiance_w_m2', isoLocal(dayStartMs(now)), isoLocal(now), '5m'); pts = ((d && d.series && d.series[0]) || {}).points || []; } catch (er) { /* keep the empty note */ }
    if (my !== infoSeq || !$('emiSpark')) return;
    const xs = pts.filter((q) => q[1] != null); if (!xs.length) { $('emiSpark').innerHTML = '<p class="empty">No readings yet today.</p>'; return; }
    const d0 = dayStartMs(now), X = (ts) => ((Date.parse(ts) - d0) / 86400000) * 340, Y = (v) => 70 - Math.min(1, v / 1000) * 64;
    const line = xs.map((q, i) => `${i ? 'L' : 'M'}${X(q[0]).toFixed(1)} ${Y(q[1]).toFixed(1)}`).join('');
    $('emiSpark').innerHTML = `<svg viewBox="0 0 340 82" width="100%" height="82" aria-label="Irradiance since midnight"><path d="${line}L${X(xs[xs.length - 1][0]).toFixed(1)} 70L${X(xs[0][0]).toFixed(1)} 70Z" fill="rgba(245,166,35,.18)"/><path d="${line}" fill="none" stroke="#f5a623" stroke-width="1.8"/><line x1="0" x2="340" y1="70" y2="70" stroke="rgba(255,255,255,.15)"/>${[6, 12, 18].map((h) => `<text x="${(h / 24) * 340}" y="80" font-size="9" fill="#8a94a3" text-anchor="middle">${h}:00</text>`).join('')}<text x="2" y="10" font-size="9" fill="#8a94a3">1000 W/m²</text></svg>`;
    return;
  }
  if (t.kind === 'inverter') {
    const id = invId(t.id), d = store.inverters[id] || {}, st = invState(d);
    const list = store.strings[id] || [];
    const low = list.filter((s) => s.status === 'low' || s.status === 'zero');
    $('cAvatar').textContent = '⚡'; $('cName').textContent = id; $('cRole').textContent = 'Inverter · 185 kW · 18 strings';
    $('cBlurb').textContent = '';
    const alarm = store.alarms.find((x) => x.device_id === id);
    $('cStatus').innerHTML = `<span class="pill" style="--p:${st === 'grid_connected' ? '#2fb36b' : st === 'comm_lost' ? '#8a94a3' : '#e09a1a'}"><span></span>${esc(STATE_LABEL[st] || st)}</span><span class="task">${alarm ? esc(alarm.name) : low.length ? `${low.length} string(s) below baseline` : 'All strings normal'}</span>`;
    $('cInfo').innerHTML = `<dl class="kv2">
      <div><dt>AC power</dt><dd>${fmt(d.ac_power_kw, 1)} kW</dd></div><div><dt>DC power</dt><dd>${fmt(d.dc_power_kw, 1)} kW</dd></div>
      <div><dt>Efficiency</dt><dd>${d.efficiency == null ? '—' : (d.efficiency * 100).toFixed(1) + '%'}</dd></div><div><dt>Internal temp</dt><dd>${fmt(d.internal_temp_c, 1)} °C</dd></div>
      <div><dt>Energy today</dt><dd>${fmt(d.energy_today_kwh, 0)} kWh</dd></div><div><dt>Data as of</dt><dd>${esc(tsHHMM(d.as_of))}</dd></div></dl>
      <h4>Strings</h4><div class="sgrid">${list.map((s) => `<button type="button" data-s="${esc(s.string_id)}" class="sg ${esc(s.status)}" title="${esc(s.string_id)}">${s.string_id.slice(-2)}<small>${pct(stringRatio(s))}</small></button>`).join('')}</div>`;
    $('cInfo').querySelectorAll('[data-s]').forEach((b) => b.addEventListener('click', () => openInfo({ kind: 'string', id: b.dataset.s })));
    selectStrings(list.map((s) => s.string_id));
    return;
  }
  // string (+ optimizers on INV-12)
  const ps = parseStr(t.id); if (!ps) return;
  const iid = invId(ps.inv);
  const s = (store.strings[iid] || []).find((x) => x.string_id === t.id) || {};
  const tone = ST_TONE[s.status] || ST_TONE.normal;
  $('cAvatar').textContent = 'PV'; $('cName').textContent = t.id; $('cRole').textContent = `String · 22 × 580 W · ${iid}`;
  $('cBlurb').textContent = s.status === 'low' && s.low_since ? `Below baseline since ${tsHHMM(s.low_since)}.` : '';
  $('cStatus').innerHTML = `<span class="pill" style="--p:${tone[1]}"><span></span>${tone[0]}</span><span class="task">${s.comparable === false ? 'Not comparable right now (low light, limit or offline)' : ''}</span>`;
  selectStrings(t.scope?.length ? t.scope : [t.id]);
  const base = `<dl class="kv2">
    <div><dt>Current</dt><dd>${fmt(s.current_a, 2)} A</dd></div><div><dt>Voltage</dt><dd>${fmt(s.voltage_v, 0)} V</dd></div>
    <div><dt>vs peers</dt><dd>${pct(s.peer_ratio)}</dd></div><div><dt>vs own baseline</dt><dd>${pct(s.baseline_ratio)}</dd></div>
    <div><dt>Power</dt><dd>${fmt(s.power_kw, 2)} kW</dd></div><div><dt>Lost today</dt><dd>${fmt(s.est_loss_today_kwh, 1)} kWh</dd></div></dl>`;
  $('cInfo').innerHTML = base + (s.optimizer_count ? '<h4>Modules (optimizers)</h4><div class="mstrip" id="mstrip"><p class="empty">Loading…</p></div><div id="mdetail"></div>' : '<p class="empty">No module-level optimizers on this string.</p>');
  if (!s.optimizer_count) return;
  let opts = [];
  try { opts = items(await api.optimizers(t.id)); } catch (e) { if (my === infoSeq) $('mstrip').innerHTML = `<p class="empty">Optimizer data unavailable: ${esc(e.message)}</p>`; return; }
  if (my !== infoSeq) return;
  if (!opts.length) { $('mstrip').innerHTML = '<p class="empty">Optimizers are off (no light).</p>'; return; }
  const pick = (m) => {
    const o = opts.find((x) => (x.position || x.module) === m) || opts[0];
    $('mdetail').innerHTML = `<dl class="kv2"><div><dt>Module</dt><dd>M${String(o.position || o.module).padStart(2, '0')}</dd></div><div><dt>Output</dt><dd>${fmt(o.output_power_w, 0)} W</dd></div>
      <div><dt>vs string</dt><dd>${pct(o.peer_ratio)}</dd></div><div><dt>Temperature</dt><dd>${fmt(o.temp_c, 1)} °C (${o.temp_delta_c >= 0 ? '+' : ''}${fmt(o.temp_delta_c, 1)})</dd></div></dl>`;
    $('mstrip').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.m === (o.position || o.module))));
  };
  $('mstrip').innerHTML = opts.map((o) => {
    const m = o.position || o.module, d = o.temp_delta_c || 0;
    const heat = Math.max(0, Math.min(1, d / 18));
    const bg = o.status === 'disconnected' ? '#3a4556' : `hsl(${Math.round(210 - heat * 200)} ${55 + heat * 35}% ${30 + heat * 22}%)`;
    return `<button type="button" data-m="${m}" style="background:${bg}" title="M${m}: ${fmt(o.output_power_w, 0)} W, ${fmt(o.temp_c, 1)} °C">${m}</button>`;
  }).join('');
  $('mstrip').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => pick(+b.dataset.m)));
  const worst = t.module || opts.reduce((a, b) => ((b.temp_delta_c || 0) > (a.temp_delta_c || 0) ? b : a)).position;
  pick(worst);
}
bus.on('store:telemetry', () => { if (cardInfo) renderInfo(); });

/* selection outline for strings */
const selBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0xffffff }));
selBox.visible = false; scene.add(selBox);
function selectStrings(ids) {
  const b = stringsBox(ids); if (b.isEmpty()) { selBox.visible = false; return; }
  const c = b.getCenter(new V3()), s = b.getSize(new V3());
  selBox.position.set(c.x, 1.8, c.z); selBox.scale.set(s.x + 1.2, 0.7, s.z + 1.6); selBox.visible = true;
}

/* ---------------- HUD controls (drive the platform clock) ---------------- */
const speedBox = $('speeds');
speedBox.innerHTML = CFG.speedPresets.map((p) => `<button class="ib" type="button" data-speed="${p.speed}" aria-pressed="false">${esc(p.label)}</button>`).join('');
$('play').addEventListener('click', () => clock.control({ action: clock.paused ? 'play' : 'pause' }));
speedBox.querySelectorAll('[data-speed]').forEach((b) => b.addEventListener('click', () => clock.control({ action: clock.paused ? 'pause' : 'play', speed: +b.dataset.speed })));
function syncHud() {
  $('play').dataset.paused = clock.paused ? '1' : '0';
  $('play').setAttribute('aria-label', clock.paused ? 'Play' : 'Pause');
  speedBox.querySelectorAll('[data-speed]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.speed === clock.speed)));
}
bus.on('clock:mode', syncHud);
// operator panel (?op=1): branch switch and reset — never shown to the audience
if (new URLSearchParams(location.search).get(CFG.operatorParam) === '1') {
  const op = $('opPanel'); op.hidden = false;
  op.querySelector('#opBranch').addEventListener('change', async (e) => { try { await api.simBranch(e.target.value); toast(`Branch: ${e.target.value}`); } catch (er) { toast(er.message, 'warn'); } clock.sync(); });
  op.querySelector('#opReset').addEventListener('click', async () => { try { await api.simReset(); } catch (er) { toast(er.message, 'warn'); } resetScene(); clock.sync(); });
  bus.on('clock:mode', (m) => { if (m.branch) op.querySelector('#opBranch').value = m.branch; });
}
// connection badge
const liveEl = $('live');
function setLive() {
  const ok = clock.ready && !clock.error && sseState.connected;
  liveEl.textContent = !clock.ready || clock.error ? 'Platform offline' : sseState.connected ? (clock.paused ? 'Paused' : 'Live') : 'Reconnecting…';
  liveEl.dataset.state = ok ? (clock.paused ? 'paused' : 'live') : 'off';
}
bus.on('sse:state', setLive); bus.on('clock:mode', setLive); bus.on('clock:error', setLive);
setInterval(setLive, 3000);

/* ---------------- data → scene ---------------- */
const confirmed = {}; // string id -> 'soiling' | 'shading' (from drone results)
function paintStrings() {
  for (const [iid, list] of Object.entries(store.strings)) {
    for (const s of list || []) {
      const L = STR_LOOK[s.string_id]; if (!L) continue;
      const r = stringRatio(s);
      const was = L.status;
      if (DASH && mapMode === 'heat') L.want.copy(heatColor(s.status === 'no_data' ? null : r));
      else if (s.status === 'no_data') L.want.copy(NODATA);
      else if (s.status === 'zero') L.want.copy(ZERO);
      else if (s.status === 'low') {
        const k = Math.max(0.25, Math.min(1, (1 - (r == null ? 0.8 : r)) / 0.3));
        const tint = confirmed[s.string_id] === 'soiling' ? DUST : confirmed[s.string_id] === 'shading' ? SHADE : LOW;
        L.want.copy(CLEAN).lerp(tint, 0.35 + 0.55 * k);
      } else L.want.copy(CLEAN);
      if ((was === 'low' || was === 'zero') && s.status === 'normal') L.flash = 1;
      L.status = s.status;
    }
  }
}
function updatePanelColors(dt) {
  const k = 1 - Math.exp(-dt * 2.5);
  const c = new THREE.Color();
  let dirty = false;
  for (const [id, L] of Object.entries(STR_LOOK)) {
    const before = L.cur.getHex();
    L.cur.lerp(L.want, k);
    L.flash = Math.max(0, L.flash - dt * 0.35);
    if (L.cur.getHex() === before && L.flash <= 0 && !L.flashing) continue;
    L.flashing = L.flash > 0;
    c.copy(L.cur).lerp(FLASH, L.flash * 0.7);
    for (const i of STRING_PANELS[id]) panels.setColorAt(i, c);
    dirty = true;
  }
  if (dirty) panels.instanceColor.needsUpdate = true;
}
function paintInverters() {
  for (const iv of INVERTERS) {
    const id = invId(iv.userData.id), d = store.inverters[id], st = invState(d);
    const alarm = store.alarms.find((a) => a.device_id === id);
    const low = (store.strings[id] || []).filter((s) => s.status === 'low' || s.status === 'zero').length;
    let col = 0x35d07f, label = '';
    if (st === 'comm_lost') { col = 0x6f7a89; label = 'no data'; }
    else if (alarm && (alarm.severity === 'critical' || alarm.severity === 'major')) { col = 0xff5d5d; label = alarm.name; }
    else if (st === 'limited') { col = 0x5fa0ff; label = 'grid curtailment'; }
    else if (st === 'derating' || (d && d.internal_temp_c >= 70)) { col = 0xffb03a; label = 'derating'; }
    else if (st === 'no_irradiance') { col = 0x2a3a4a; }
    else if (low) { col = 0xf5a623; }
    iv.userData.led.material.color.setHex(col);
    const L = invLabels.find((x) => x.iv === iv);
    L.el.hidden = !label; if (label) L.el.textContent = `${id} · ${label}`;
  }
}
function paintHotspot() {
  const top = (store.hotspots || [])[0];
  const id = top && (top.optimizer_id || '');
  const ps = parseStr(id);
  if (!top || !ps || ps.m == null || (top.temp_delta_c || 0) < 10) { hotspot.visible = false; hotEl.hidden = true; hotspot.userData.id = null; return; }
  const sid = strKey(ps.inv, ps.pv), pi = modulePanel(sid, ps.m);
  if (pi == null) return;
  hotspot.position.copy(PANEL[pi].pos).add(new V3(0, 0.6, 0)); hotspot.visible = true;
  hotspot.userData = { ...hotspot.userData, id, string: sid, module: ps.m };
  hotEl.hidden = false;
  hotEl.innerHTML = `<b>${esc(sid.replace('.', ' '))} · M${String(ps.m).padStart(2, '0')}</b><span>hotspot +${fmt(top.temp_delta_c, 1)} °C · ${pct(top.peer_ratio)} of string</span>`;
  hotEl.dataset.tone = 'hot';
}
// zone follows the newest open incident that targets strings
function paintZone() {
  const cases = (store.incidents || []).filter((i) => (i.targets || []).some((t) => /\.PV\d+$/.test(normId(t))));
  const inc = !store.replaying && mapSelection?.incidentId
    ? {targets: mapSelection.targets || [], status: mapSelection.status}
    : cases.at(-1);
  if (!inc) { if (!zoneHold) { zone.visible = false; zoneEl.hidden = true; } return; }
  const ids = inc.targets.map(normId).filter(id => parseStr(id));
  if (!ids.length) { zone.visible = false; zoneEl.hidden = true; return; }
  placeZone(ids);
  const ratios = ids.map((id) => { const ps = parseStr(id); return ((store.strings[invId(ps.inv)] || []).find((s) => s.string_id === id) || {}).baseline_ratio; }).filter((x) => x != null);
  const avg = ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length : null;
  const ok = inc.status === 'resolved' || inc.status === 'closed';
  zoneLineMat.color.set(ok ? 0x2fb36b : 0xf5a623); zoneFillMat.color.set(ok ? 0x2fb36b : 0xf5a623);
  const cause = ids.some((x) => confirmed[x] === 'soiling') ? 'soiling confirmed' : ids.some((x) => confirmed[x] === 'shading') ? 'shading confirmed' : 'cause unknown';
  setZone(rangeLabel(ids), ok ? `${pct(avg)} of baseline · resolved` : `${pct(avg)} of baseline · ${cause !== 'cause unknown' ? cause : STATUS_TEXT[inc.status] || cause}`, ok ? 'ok' : 'warn');
  const b = stringsBox(ids); zoneAnchor.set(b.max.x + 1, 1.5, (b.min.z + b.max.z) / 2 + 2);
}
let zoneHold = null;
const STATUS_TEXT = { open: 'cause unknown', investigating: 'investigating', awaiting_field: 'waiting for the field', awaiting_approval: 'waiting for approval', in_progress: 'being fixed' };
function rangeLabel(ids) {
  const ps = ids.map(parseStr).filter(Boolean); if (!ps.length) return '';
  const pvs = ps.map((p) => p.pv).sort((a, b) => a - b);
  return `${invId(ps[0].inv)} · PV${String(pvs[0]).padStart(2, '0')}${pvs.length > 1 ? '–' + String(pvs[pvs.length - 1]).padStart(2, '0') : ''}`;
}

/* weather → light, fog, clouds, rain */
const WX = { fog: 0.0026, sunK: 1, rain: 0, cloud: 0, gust: 0, dark: 0, flash: 0, dome: 0, fogCol: new THREE.Color(0xd8ccb2), domeCol: new THREE.Color(0x56606b) };
const cloudTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  for (let i = 0; i < 26; i++) {
    const x = 50 + rnd() * 156, y = 90 + rnd() * 76, r = 30 + rnd() * 42;
    const gr = g.createRadialGradient(x, y, 2, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  }
  return new THREE.CanvasTexture(c);
})();
for (let i = 0; i < 14; i++) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(90, 50), new THREE.MeshBasicMaterial({ map: cloudTex, transparent: true, depthWrite: false, opacity: 0, color: 0xffffff }));
  m.rotation.x = -Math.PI / 2; m.position.set(-220 + rnd() * 440, 70 + rnd() * 25, -150 + rnd() * 260);
  m.userData.v = 1.5 + rnd() * 2; m.userData.o = 0.5 + rnd() * 0.5; scene.add(m); clouds.push(m);
}
const RAIN_N = 6000;
const rain = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xbfd3e6, transparent: true, opacity: 0.45 }));
{
  const p = new Float32Array(RAIN_N * 6);
  for (let i = 0; i < RAIN_N; i++) { const x = (rnd() - 0.5) * 220, y = rnd() * 60, z = (rnd() - 0.5) * 180; p.set([x, y, z, x + 0.15, y - 1.3, z], i * 6); }
  rain.geometry.setAttribute('position', new THREE.BufferAttribute(p, 3));
  rain.frustumCulled = false; rain.visible = false; scene.add(rain);
}
const SUN_BASE = sun.intensity, HEMI = scene.children.find((o) => o.isHemisphereLight), HEMI_BASE = HEMI ? HEMI.intensity : 0.55;
const EXPO_BASE = renderer.toneMappingExposure;
function applyWeather() {
  const w = store.weather || {}, e = store.emi || {};
  const vis = w.visibility_km != null ? w.visibility_km : 16;
  const cond = String(w.condition || 'clear');
  WX.fog = 0.0018 + Math.max(0, (16 - vis) / 16) * 0.0055 + (cond.includes('rain') || cond === 'thunderstorm' ? 0.0015 : 0); // keep the plant readable in storms
  WX.cloud = Math.max(0, Math.min(1, (w.cloud_pct != null ? w.cloud_pct : 0) / 100 + (cond === 'overcast' ? 0.3 : 0)));
  WX.rain = cond === 'thunderstorm' ? 1 : cond === 'heavy_rain' ? 0.85 : cond === 'light_rain' ? 0.45 : (w.rain_mm > 0 ? 0.4 : 0);
  WX.gust = Math.max(0, ((w.gust_m_s || 0) - 4) / 6);
  const irr = e.irradiance_w_m2;
  // light follows measured irradiance, kept bright enough to read the scene
  WX.sunK = irr == null ? 1 : Math.max(0.12, Math.min(1.15, irr / 750));
  $('wx').textContent = w.condition ? `${cond.replace('_', ' ')} · ${fmt(e.ambient_temp_c, 0)} °C` : '';
  const fx = fxFromWeather(w); wxfx.set(fx);
  WX.dark = fx.dark;
  // fog and sky tint: sandy haze on dry days, cold grey under rain clouds
  WX.fogCol.set(cond === 'thunderstorm' ? 0x4e5762 : cond === 'heavy_rain' ? 0x67717c : cond === 'light_rain' ? 0x8a939d : cond === 'overcast' ? 0xa7aeb5 : cond === 'haze' ? 0xcbbf9f : 0xd8ccb2);
  WX.dome = cond === 'thunderstorm' ? 0.92 : cond === 'heavy_rain' ? 0.85 : cond === 'light_rain' ? 0.7 : cond === 'overcast' ? 0.6 : cond === 'partly_cloudy' ? 0.12 : cond === 'haze' ? 0.3 : 0;
  WX.domeCol.set(cond === 'haze' ? 0xc8bc9c : cond === 'overcast' ? 0x9aa3ac : 0x56606b);
}
const wxfx = createWeatherFx(document.body, { fixed: true, z: 0, isActive: () => !window.__vsfPaused, onFlash: (f) => { WX.flash = f; } });
$('overlay').before(wxfx.el); window.__wxfx = wxfx;
const dome = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.MeshBasicMaterial({ color: 0x56606b, side: THREE.BackSide, transparent: true, opacity: 0, fog: false, depthWrite: false }));
dome.renderOrder = -1; scene.add(dome);
{
  const b = $('snd');
  const paintSnd = () => { b.textContent = sound.muted ? '🔇' : '🔊'; b.title = sound.muted ? 'Weather sound off' : 'Weather sound on (rain, thunder)'; };
  b.addEventListener('click', (e) => { e.stopPropagation(); sound.toggle(); paintSnd(); }); paintSnd();
}
function updateWeather(dt) {
  const k = 1 - Math.exp(-dt * 0.8);
  scene.fog.density += (WX.fog - scene.fog.density) * k;
  scene.fog.color.lerp(WX.fogCol, k);
  dome.material.opacity += (WX.dome - dome.material.opacity) * k;
  dome.material.color.lerp(WX.domeCol, k);
  dome.visible = dome.material.opacity > 0.01;
  if (dome.visible) dome.position.copy(camera.position);
  sun.intensity += (SUN_BASE * WX.sunK * (1 - WX.cloud * 0.45) * (1 - WX.dark * 0.5) - sun.intensity) * k;
  if (HEMI) HEMI.intensity += (HEMI_BASE * (0.55 + 0.45 * WX.sunK) * (1 - WX.dark * 0.35) - HEMI.intensity) * k;
  renderer.toneMappingExposure += (EXPO_BASE * (0.6 + 0.4 * Math.min(1, WX.sunK + 0.2)) * (1 - WX.dark * 0.25) - renderer.toneMappingExposure) * k;
  // lightning lights the whole scene for a moment
  if (WX.flash > 0.02) { if (HEMI) HEMI.intensity = Math.max(HEMI.intensity, HEMI_BASE * (0.6 + 2.6 * WX.flash)); dome.material.color.setRGB(0.34 + 0.6 * WX.flash, 0.38 + 0.58 * WX.flash, 0.44 + 0.56 * WX.flash); }
  for (const cl of clouds) {
    cl.material.opacity += (Math.min(0.85, WX.cloud * cl.userData.o * 1.2) - cl.material.opacity) * k;
    cl.visible = cl.material.opacity > 0.01;
    cl.material.color.setScalar(1 - WX.rain * 0.45);
    cl.position.x += dt * cl.userData.v * (1 + WX.gust * 2); if (cl.position.x > 240) cl.position.x = -240;
  }
  rain.visible = WX.rain > 0.02;
  if (rain.visible) {
    rain.material.opacity = 0.35 + WX.rain * 0.4;
    const p = rain.geometry.attributes.position.array, fall = dt * (38 + 20 * WX.rain), drift = dt * (2 + WX.gust * 8);
    const fw = new THREE.Vector3(); camera.getWorldDirection(fw);
    const cx = camera.position.x + fw.x * 30, cz = camera.position.z + fw.z * 30, cy = camera.position.y + fw.y * 30;
    for (let i = 0; i < RAIN_N; i++) {
      const o = i * 6; p[o + 1] -= fall; p[o + 4] -= fall; p[o] += drift; p[o + 3] += drift;
      if (p[o + 4] < Math.max(0, cy - 32) || Math.abs(p[o] - cx) > 45 || Math.abs(p[o + 2] - cz) > 45 || i > RAIN_N * WX.rain) {
        const x = cx + (rnd() - 0.5) * 90, y = cy - 30 + rnd() * 60, z = cz + (rnd() - 0.5) * 90;
        p[o] = x; p[o + 1] = y; p[o + 2] = z; p[o + 3] = x + 0.25 + WX.gust * 0.8; p[o + 4] = y - 2.4; p[o + 5] = z;
        if (i > RAIN_N * WX.rain) { p[o + 1] = -50; p[o + 4] = -50; }
      }
    }
    rain.geometry.attributes.position.needsUpdate = true;
  }
  WIND.value += dt * (1 + WX.gust * 3);
}

/* ---------------- field assets: drone, robot, technician ---------------- */
const DR = { phase: 'docked', targets: [], t: 0, task: null };
async function droneMission(task) {
  if (DR.phase !== 'docked') return;
  DR.phase = 'out'; DR.task = task.task_id; droneSpin = 1;
  const box = stringsBox(task.targets.map(normId));
  const p0 = drone.position.clone();
  await tween(1.6, (k) => drone.position.set(p0.x, p0.y + ease(k) * 12, p0.z));
  const a = drone.position.clone(), b = new V3(box.isEmpty() ? 40 : box.max.x + 2, 10, box.isEmpty() ? 0 : (box.min.z + box.max.z) / 2 + 1);
  drone.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
  await tween(3.2, (k) => { drone.position.lerpVectors(a, b, ease(k)); drone.rotation.x = Math.sin(k * Math.PI) * 0.25; });
  drone.rotation.set(0, -Math.PI / 2, 0);
  DR.phase = 'scan'; DR.from = b.x; DR.to = box.isEmpty() ? b.x - 18 : box.min.x - 1; DR.z = b.z; DR.t = 0;
  beam.visible = true;
}
async function droneReturn() {
  if (DR.phase === 'docked' || DR.phase === 'back') return;
  while (DR.phase === 'out') await sleep(0.2);
  DR.phase = 'back'; beam.visible = false;
  const c = drone.position.clone(), d = new V3(PAD.x, 12.6, PAD.z);
  drone.rotation.y = Math.atan2(d.x - c.x, d.z - c.z);
  await tween(3.2, (k) => { drone.position.lerpVectors(c, d, ease(k)); drone.rotation.x = Math.sin(k * Math.PI) * 0.25; });
  drone.rotation.set(0, 0, 0);
  await tween(1.6, (k) => drone.position.set(PAD.x, 12.6 - ease(k) * 12, PAD.z));
  droneSpin = 0; DR.phase = 'docked';
}
function updateDrone(dt) {
  if (DR.phase !== 'scan') return;
  DR.t += dt;
  const k = (Math.sin(DR.t * 0.45 - Math.PI / 2) + 1) / 2; // sweep back and forth until the task completes
  drone.position.set(DR.from + (DR.to - DR.from) * k, 10 + Math.sin(DR.t * 3) * 0.15, DR.z);
  drone.rotation.y = Math.cos(DR.t * 0.45 - Math.PI / 2) > 0 ? -Math.PI / 2 : Math.PI / 2;
}
const RB = { phase: 'parked', task: null };
const robotRow = (invNo) => { const iv = inv(invNo); return iv ? iv.userData : null; };
function robotPark(invNo) {
  const r = robotRow(invNo || 9); if (!r) return;
  const n = new V3(0, Math.cos(TILT), Math.sin(TILT));
  const parkX = r.x0 > 0 ? r.x1 + 1 : r.x0 - 1;
  robot.position.set(parkX, H, r.rowZ).addScaledVector(n, 0.2);
  RB.parkX = parkX;
}
robotPark(9);
async function robotMission(task) {
  if (RB.phase !== 'parked') return;
  const ids = task.targets.map(normId), ps = parseStr(ids[0]); if (!ps) return;
  RB.phase = 'cleaning'; RB.task = task.task_id; robotPark(ps.inv);
  const box = stringsBox(ids);
  RB.from = RB.parkX; RB.to = RB.parkX > 0 ? box.min.x - 0.6 : box.max.x + 0.6; RB.t = 0; RB.ids = ids;
}
async function robotReturn(ok) {
  if (RB.phase !== 'cleaning') return;
  RB.phase = 'back';
  for (const id of RB.ids || []) { if (STR_LOOK[id]) STR_LOOK[id].flash = ok ? 1 : 0; }
  const x0 = robot.position.x;
  await tween(2.4, (k) => { robot.position.x = x0 + (RB.parkX - x0) * ease(k); });
  RB.phase = 'parked';
}
function updateRobot(dt) {
  robot.userData.brush.rotation.y += dt * (RB.phase === 'cleaning' ? 14 : 0);
  if (RB.phase !== 'cleaning') return;
  RB.t += dt;
  const k = Math.min(1, RB.t / 9);
  robot.position.x = RB.from + (RB.to - RB.from) * (k < 1 ? k : 1) + (k >= 1 ? Math.sin(RB.t * 0.8) * 0.4 : 0);
}
// technician (vendor field visit)
const tech = { a: null };
function techShow(target, text) {
  if (!tech.a) {
    tech.a = { id: 'tech', name: 'Technician', color: '#2fb36b', cfg: { style: 'helmet', skin: '#c99a76', hair: '#1d1712', top: '#3e6b4f', pants: '#3b3f46', shoes: '#2b2b2b', vest: '#2fb36b', helmet: '#f3f2ed' } };
    tech.a.char = makeCharacter({ ...tech.a.cfg, color: tech.a.color });
  }
  const ps = parseStr(normId(target)); const sid = ps ? strKey(ps.inv, ps.pv) : null;
  const pi = sid ? modulePanel(sid, ps.m || 11) : null;
  const p = pi != null ? PANEL[pi].pos : new V3(30, 0, 0);
  tech.a.char.root.position.set(p.x, 0, p.z + 2.6); tech.a.char.root.rotation.y = Math.PI; tech.a.char.root.visible = true;
  crewEl.hidden = false; crewEl.textContent = text; tech.anchor = new V3(p.x, 3.6, p.z + 2.6);
}
function techHide() { if (tech.a) tech.a.char.root.visible = false; crewEl.hidden = true; }

/* ---------------- events → agents ---------------- */
const chain = {}; // per-agent promise chain so walks never overlap
const pendingWalks = {};
function queue(id, fn) { chain[id] = (chain[id] || Promise.resolve()).then(fn).catch((e) => console.error(e)); return chain[id]; }
const NEAR = (a, b) => { const d = new V3().subVectors(b.root.position, a.root.position); d.y = 0; const len = d.length(); return d.setLength(Math.max(0, len - 1.8)).add(a.root.position); };
function routeTo(a, p) {
  // stay on the service road (z = 15) between the control room and the field
  const pts = [];
  if (Math.abs(a.root.position.z - 15) > 1) pts.push([a.root.position.x, 15]);
  pts.push([p.x, 15], [p.x, p.z]);
  return walkTo(a, pts);
}
async function doHandoff(fromId, toId, summary, quick) {
  const A = AGENTS[fromId], B = AGENTS[toId]; if (!A || !B) return;
  const gen = sceneGen;
  // at high replay speed or with a backlog, skip the walk so the scene keeps up with the platform
  const k = Math.max(replayPace, Math.min(3, (clock.speed || 60) / 60));
  for (const x of [A, B]) x.speed = 3.4 * k;
  if (quick) {
    setStatus(A, 'talk', `Handing over to ${B.name}`); say(A, summary.length > 110 ? summary.slice(0, 107) + '…' : summary, 3);
    await sleep(1.5); setStatus(B, 'think', B.task); setStatus(A, A.status ? STATUS_KIND[A.status] || 'idle' : 'idle', A.serverTask || A.task);
    return;
  }
  setStatus(A, 'walk', `Handing over to ${B.name}`);
  await routeTo(A, NEAR(A, B));
  if (gen !== sceneGen) return;
  face(A, B); face(B, A);
  setStatus(A, 'talk', `Talking to ${B.name}`); setStatus(B, 'talk', `Listening to ${A.name}`);
  say(A, summary.length > 110 ? summary.slice(0, 107) + '…' : summary, 4);
  await sleep(4);
  if (gen !== sceneGen) return;
  face(A, null); face(B, null);
  setStatus(B, 'think', B.task);
  setStatus(A, 'walk', 'Back to base');
  await routeTo(A, A.home);
  A.yawWant = A.yaw;
  setStatus(A, A.status ? STATUS_KIND[A.status] || 'idle' : 'idle', A.serverTask || A.task);
}
const agentOf = (x) => AGENTS[agentKey(x)];
function stepCode(d) {
  const tc = d.tool_call; if (!tc) return '';
  if (typeof tc === 'string') return tc;
  return `${tc.method || ''} ${tc.path || tc.tool || ''}${tc.params ? '\n' + JSON.stringify(tc.params) : ''}${tc.response_summary ? '\n→ ' + tc.response_summary : ''}`.trim();
}
bus.on('ev:agent.status', (ev) => {
  const A = agentOf(ev.data.agent); if (!A) return;
  A.status = ev.data.status; A.serverTask = ev.data.task || ev.data.current_task || A.serverTask;
  if (A.path.length || A.kind === 'talk') return; // keep walking/talking; status applies when back
  setStatus(A, STATUS_KIND[ev.data.status] || 'idle', A.serverTask);
});
bus.on('ev:incident.step', (ev) => {
  const d = ev.data, A = agentOf(d.agent); if (!A) return;
  const kind = STEP_KIND[d.kind] || String(d.kind || '').toUpperCase();
  log([A.id], kind, d.text, stepCode(d), A.id, null, ev.time ? tsHHMM(ev.time) : null, ev.seq != null ? 'e' + ev.seq : null);
  if ((d.kind === 'decision' || d.kind === 'result') && !A.path.length) say(A, d.text.length > 90 ? d.text.slice(0, 87) + '…' : d.text, 4);
});
bus.on('ev:handoff', (ev) => {
  const d = ev.data, A = agentOf(d.from), B = agentOf(d.to); if (!A || !B) return;
  log([A.id, B.id], 'HANDOFF', d.summary || d.type, d.type ? `handoff(type: "${d.type}")` : '', A.id, B.id, ev.time ? tsHHMM(ev.time) : null, ev.seq != null ? 'e' + ev.seq : null);
  pendingWalks[A.id] = (pendingWalks[A.id] || 0) + 1;
  queue(A.id, () => doHandoff(A.id, B.id, d.summary || '', pendingWalks[A.id] > 1 || (clock.speed || 60) > 180).finally(() => { pendingWalks[A.id]--; }));
});
bus.on('ev:anomaly.detected', (ev) => {
  const ids = (ev.data.targets || []).map(normId);
  placeZone(ids); setZone(rangeLabel(ids), `${pct(ev.data.value)} of baseline · cause unknown`, 'warn');
  const b = stringsBox(ids); zoneAnchor.set(b.max.x + 1, 1.5, (b.min.z + b.max.z) / 2 + 2);
  toast(`anomaly.detected · ${rangeLabel(ids)} below baseline${ev.incident_id ? ' · ' + ev.incident_id : ''}`, 'warn');
});
bus.on('ev:incident.updated', (ev) => {
  if (ev.data.status === 'resolved' || ev.data.status === 'closed') {
    if (zone.visible && !zoneEl.hidden) {
      zoneLineMat.color.set(0x2fb36b); zoneFillMat.color.set(0x2fb36b);
      zoneEl.dataset.tone = 'ok'; zoneEl.querySelector('span').textContent = 'resolved';
    }
    toast(`${ev.incident_id || 'Incident'} ${ev.data.status}${ev.data.title ? ' · ' + ev.data.title : ''}`, 'ok');
    zoneHold = setTimeout(() => { zoneHold = null; paintZone(); }, 12000);
  }
});
bus.on('ev:task.started', (ev) => {
  const d = ev.data; store.tasks[d.task_id] = d;
  if (d.type === 'drone_inspection') { droneMission(d); toast(`task.started · ${d.task_id} drone ${d.asset_id || ''}`.trim()); }
  if (d.type === 'robot_cleaning') { robotMission(d); toast(`task.started · ${d.task_id} robot cleaning`); }
});
bus.on('ev:task.completed', (ev) => {
  const d = ev.data;
  if (d.type === 'drone_inspection' || DR.task === d.task_id) {
    droneReturn();
    const f = d.result && d.result.finding;
    if (f === 'soiling' || f === 'shading') for (const id of (d.targets || []).map(normId)) confirmed[id] = f;
    paintStrings(); paintZone();
    toast(`task.completed · ${d.task_id}${f ? ' · finding: ' + f.replace('_', ' ') : ''}`);
  }
  if (d.type === 'robot_cleaning' || RB.task === d.task_id) { robotReturn(true); for (const id of (d.targets || []).map(normId)) delete confirmed[id]; toast(`task.completed · ${d.task_id} cleaning`, 'ok'); }
});
bus.on('ev:task.failed', (ev) => { droneReturn(); robotReturn(false); toast(`task.failed · ${ev.data.task_id}`, 'warn'); });
bus.on('ev:approval.requested', (ev) => toast(`approval.requested · ${ev.data.summary || ev.data.approval_id}`, 'warn'));
bus.on('ev:approval.decided', (ev) => { const word = decisionOf(ev.data); toast(`approval.decided · ${ev.data.approval_id} ${word}`.trim(), word === 'approved' ? 'ok' : 'warn'); });
bus.on('ev:alarm.raised', (ev) => toast(`alarm · ${ev.data.device_id} ${ev.data.name}`, 'warn'));
bus.on('ev:alarm.cleared', (ev) => toast(`alarm cleared · ${ev.data.device_id} ${ev.data.name}`, 'ok'));
bus.on('ev:ticket.updated', (ev) => toast(`Vendor ticket ${ev.data.ticket_id} · ${ev.data.status}${ev.data.text ? ': ' + ev.data.text : ''}`));
bus.on('ev:field.visit', (ev) => {
  const d = ev.data;
  if (d.status === 'arrived' || d.status === 'technician_arrived') {
    const target = d.target || d.targets?.[0] || 'INV-12.PV03.M14';
    techShow(target, `${d.who || 'Technician'} · ${rangeLabel([target.replace(/\.M\d+$/, '')])}`);
    toast(`field.visit · ${d.who || 'technician'} arrived`);
  }
  else { techHide(); toast(`field.visit · ${d.status}${d.result ? ' · ' + d.result : ''}`, 'ok'); }
});
bus.on('ev:isolation.updated', (ev) => toast(`Isolation ${ev.data.target || ''} · ${ev.data.status}`, ev.data.status === 'pending_approval' ? 'warn' : 'info'));
bus.on('ev:schedule.daily_review', () => { const A = AGENTS.pe; setStatus(A, 'think', 'Daily review (18:00)'); });

/* store → scene */
bus.on('store:strings', () => { paintStrings(); paintZone(); paintInverters(); });
bus.on('store:inverters', paintInverters);
bus.on('store:alarms', paintInverters);
bus.on('store:hotspots', paintHotspot);
bus.on('store:incidents', paintZone);
bus.on('store:weather', applyWeather); bus.on('store:emi', applyWeather);
bus.on('store:agents', (list) => {
  for (const x of list || []) {
    const A = agentOf(x.agent_id || x.id || x.name); if (!A) continue;
    A.status = x.status; A.serverTask = x.current_task || x.task || '';
    if (!A.path.length && A.kind !== 'talk') setStatus(A, STATUS_KIND[x.status] || 'idle', A.serverTask);
  }
});
bus.on('store:assets', (list) => { // a page opened mid-task: show the drone or robot already out
  for (const a of list || []) {
    if (a.type === 'drone' && a.status === 'busy' && a.task_id && DR.phase === 'docked') api.task(a.task_id).then((t) => t && t.status === 'in_progress' && droneMission(t)).catch(() => {});
    if (a.type === 'cleaning_robot' && a.status === 'busy' && a.task_id && RB.phase === 'parked') api.task(a.task_id).then((t) => t && t.status === 'in_progress' && robotMission(t)).catch(() => {});
  }
});
// load reasoning history of open incidents into the agent cards
async function loadTraces() {
  if (store.replaying) return;
  for (const inc of store.incidents || []) {
    try {
      const d = await api.incident(inc.incident_id);
      for (const s0 of d.timeline || []) {
        const s = { ...s0, ts: s0.ts || s0.time };
        const A = agentOf(s.agent); if (!A) continue;
        const kind = s.kind === 'handoff' ? 'HANDOFF' : STEP_KIND[s.kind] || String(s.kind || '').toUpperCase();
        const B = s.to ? agentOf(s.to) : null;
        log(B ? [A.id, B.id] : [A.id], kind, s.text || s.summary || '', stepCode(s), A.id, B ? B.id : null, tsHHMM(s.ts), `${inc.incident_id}:${s.ts}:${s.kind}:${(s.text || '').slice(0, 20)}`);
      }
    } catch (e) { /* incident may be closed by now */ }
  }
}
bus.on('store:incidents', loadTraces);
bus.on('ev:field.visit', () => {});
// a reset clears local scene state
let sceneGen = 0; // a reset ends every walk and handoff in progress
function resetScene() {
  sceneGen += 1;
  for (const id of Object.keys(chain)) { chain[id] = Promise.resolve(); pendingWalks[id] = 0; }
  for (const a of agents) { if (a.arrive) a.arrive.res(); }
  for (const a of agents) { a.trace = []; a.bubble = null; a.path = []; a.arrive = null; a.lookAt = null; a.root.position.copy(a.home); a.yawNow = a.yawWant = a.yaw; renderBubble(a); }
  for (const k of Object.keys(confirmed)) delete confirmed[k];
  zone.visible = false; zoneEl.hidden = true; techHide();
  drone.position.set(PAD.x, 0.6, PAD.z); drone.rotation.set(0, 0, 0); droneSpin = 0; beam.visible = false; DR.phase = 'docked';
  RB.phase = 'parked'; robotPark(9);
  $('toasts').innerHTML = '';
  if (cardAgent) renderCard();
}
bus.on('ev:sim.reset', resetScene);

/* a story replay from Helio: recorded events of one incident, played on the scene (shared/replay.js) */
let replayPace = 1; // agents walk faster in a replay, so a handoff fits in its few seconds
const replay = createReplay({
  store, bus,
  onStart: () => { replayPace = 3; resetScene(); },
  onStop: () => { replayPace = 1; resetScene(); clock.sync(); refreshAll(); },
});
addEventListener('message', (e) => {
  const m = e.data;
  if (e.origin !== location.origin || e.source !== parent || !m || m.type !== 'vsf:replay') return;
  if (m.action === 'start') replay.start();
  else if (m.action === 'event') replay.event(m.ev);
  else if (m.action === 'stop') replay.stop();
});


/* ---------------- environmental monitor EMI-01 (weather station) ---------------- */
// Mast with a crossarm: two pyranometers (horizontal GHI + one tilted like the modules), a temperature/humidity
// radiation shield, a cup anemometer and a wind vane, plus the logger box and its small PV panel.
// Cups spin with the measured wind speed and the vane follows the measured wind direction.
const EMI_POS = new V3(-8, 0, 10);
const EMI = (() => {
  const g = new THREE.Group(); g.position.copy(EMI_POS); g.rotation.y = 0.35; g.scale.setScalar(1.3); scene.add(g);
  const steel = std('#b9bfc6', { metalness: 0.75, roughness: 0.35 }), white = std('#f2f3f1', { roughness: 0.4 }), dark = std('#2b2f35', { roughness: 0.45 });
  const glassM = new THREE.MeshStandardMaterial({ color: '#e8f4ff', transparent: true, opacity: 0.55, roughness: 0.05, metalness: 0.1 });
  mesh(new THREE.BoxGeometry(1.3, 0.24, 1.3), std('#a3a39b', { roughness: 0.95 }), 0, 0.12, 0, g);
  mesh(new THREE.CylinderGeometry(0.075, 0.095, 5.6, 14), steel, 0, 2.9, 0, g);
  // logger box with a status light, and the PV panel that powers it
  mesh(new RoundedBoxGeometry(0.75, 0.95, 0.36, 2, 0.04), std('#dfe2e5', { roughness: 0.5 }), 0, 1.9, 0.25, g);
  const led = mesh(new THREE.BoxGeometry(0.08, 0.08, 0.02), new THREE.MeshStandardMaterial({ color: '#36e08a', emissive: '#36e08a', emissiveIntensity: 1.2 }), 0.25, 2.25, 0.44, g, false);
  const pv = mesh(new THREE.BoxGeometry(0.95, 0.04, 0.62), std('#1d3d78', { metalness: 0.3, roughness: 0.25 }), 0, 3.25, -0.42, g); pv.rotation.x = -0.45;
  // crossarm
  mesh(new THREE.BoxGeometry(2.6, 0.08, 0.08), steel, 0, 5.15, 0, g);
  const pyr = (x, tilt) => {
    const p = new THREE.Group(); p.position.set(x, 5.27, 0); p.rotation.x = tilt; g.add(p);
    mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.05, 24), white, 0, 0, 0, p);
    mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.09, 20), dark, 0, 0.06, 0, p);
    mesh(new THREE.SphereGeometry(0.075, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), glassM, 0, 0.1, 0, p, false);
  };
  pyr(-1.15, 0); pyr(-0.62, -0.21);
  // temperature / humidity radiation shield
  mesh(new THREE.BoxGeometry(0.04, 0.5, 0.04), steel, 0.7, 4.9, 0, g);
  for (let i = 0; i < 7; i++) mesh(new THREE.CylinderGeometry(0.19, 0.24, 0.045, 22), white, 0.7, 4.2 + i * 0.075, 0, g);
  // wind sensors on a short mast at the arm's end
  mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 8), steel, 1.25, 5.6, 0, g);
  const cups = new THREE.Group(); cups.position.set(1.25, 6.08, 0); g.add(cups);
  mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.1, 12), dark, 0, 0, 0, cups);
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3, c = Math.cos(a), s = Math.sin(a);
    const arm = mesh(new THREE.BoxGeometry(0.34, 0.02, 0.02), dark, c * 0.17, 0, s * 0.17, cups); arm.rotation.y = -a;
    const cup = mesh(new THREE.SphereGeometry(0.075, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), white, c * 0.36, 0, s * 0.36, cups);
    cup.rotation.set(0, -a, Math.PI / 2);
  }
  mesh(new THREE.CylinderGeometry(0.03, 0.035, 1.2, 8), steel, 0, 6.2, 0, g);
  const vane = new THREE.Group(); vane.position.set(0, 6.85, 0); g.add(vane);
  mesh(new THREE.BoxGeometry(1.0, 0.03, 0.03), dark, 0, 0, 0, vane);
  const nose = mesh(new THREE.ConeGeometry(0.05, 0.18, 10), dark, 0.55, 0, 0, vane); nose.rotation.z = -Math.PI / 2;
  mesh(new THREE.BoxGeometry(0.28, 0.24, 0.02), white, -0.48, 0.04, 0, vane);
  const hit = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 7.4, 10), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  hit.position.y = 3.7; g.add(hit);
  return { g, cups, vane, led, hit, yaw: 0 };
})();
siteLabels.push((() => { const el = document.createElement('div'); el.className = 'site'; el.textContent = 'Weather station · EMI-01'; overlay.appendChild(el); return { el, p: EMI_POS.clone().setY(10) }; })());
function updateEmi(dt) {
  const e = store.emi || {}, ws = e.wind_speed_m_s != null ? e.wind_speed_m_s : 2;
  EMI.cups.rotation.y -= dt * (1.5 + ws * 2.4);
  // vane nose points to where the wind comes from (compass bearing; scene north = -z), in the station's frame
  const dir = ((e.wind_direction_deg != null ? e.wind_direction_deg : 200) * Math.PI) / 180;
  const want = Math.PI / 2 - dir - EMI.g.rotation.y + Math.sin(realT * (1.3 + WX.gust * 3)) * (0.05 + WX.gust * 0.25);
  let d = want - EMI.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); EMI.yaw += d * (1 - Math.exp(-dt * 2));
  EMI.vane.rotation.y = EMI.yaw;
  EMI.led.material.emissiveIntensity = Math.sin(realT * 4) > 0.6 ? 1.6 : 0.4;
}
bus.on('store:emi', () => { if (cardInfo && cardInfo.kind === 'emi') renderInfo(); });


/* ---------------- dashboard mode (index.html?view=dash) ---------------- */
// The dashboard's "Live 3D plant" card embeds this page. Here the farm's own controls are hidden, chips show the
// live devices, and a click goes to the dashboard's details panel. src/shared/mapLink.js is the contract.
const DASH = new URLSearchParams(location.search).get('view') === 'dash';
const dashChips = [];
let mapMode = 'panel';
const HEAT_LOW = new THREE.Color('#e5484d'), HEAT_MID = new THREE.Color('#f5a623'), HEAT_OK = new THREE.Color('#2f6fd6');
// "Output vs baseline": red at 60% or less of a string's own baseline, amber at 85%, blue at 100%
function heatColor(r) {
  const c = new THREE.Color();
  if (r == null) return c.copy(NODATA);
  if (r >= 0.85) return c.copy(HEAT_MID).lerp(HEAT_OK, Math.min(1, (r - 0.85) / 0.15));
  return c.copy(HEAT_LOW).lerp(HEAT_MID, Math.max(0, (r - 0.6) / 0.25));
}
let mapSelection = null, shellFarmTime = null;
function dashPick(p, info = null, silent = false) {
  mapSelection = info;
  // the camera goes there; the dashboard shows the details
  if (p && p.string) openInfo({ kind: 'string', id: p.string, module: info?.module,
    scope: info?.targets?.map(t => t.replace(/\.M\d+$/, '')).filter(t => parseStr(t)) }, false);
  else if (p && p.inverter) openInfo({ kind: 'inverter', id: p.inverter }, false);
  else if (p && p.emi) openInfo({ kind: 'emi', id: 'EMI-01' }, false);
  else if (p && (p.ess || p.meter)) {
    const point = p.ess ? new V3(-16.5, 4.5, 23) : new V3(-42, 7.6, 23);
    closeCard(false); focus = { point, t: 0, dist: 18 }; homeAnim = null;
  }
  else closeCard(false);
  if (!silent) parent.postMessage({ type: 'vsf:map-select', info: pickToInfo(p) }, location.origin);
}
if (DASH) {
  document.body.classList.add('dash');
  const st = document.createElement('style');
  st.textContent = `body.dash :is(#brand,#ctrl,#opPanel,#dashCard,#dashView,#hint,#toasts,#tip,#card.info){display:none!important}
body.dash .site{display:none!important}
.chip{position:absolute;left:0;top:0;padding:4px 10px;border-radius:999px;border:1px solid var(--b,rgba(255,255,255,.18));background:rgba(14,18,24,.86);color:#eef1f4;font:600 12px Inter,system-ui,sans-serif;white-space:nowrap;cursor:pointer;pointer-events:auto}
.chip:hover,.chip:focus-visible{background:rgba(30,38,50,.95);outline:none;border-color:#fff}`;
  document.head.append(st);
  const chip = (cls, p, border, pick) => {
    const el = document.createElement('button'); el.type = 'button'; el.className = 'chip ' + cls;
    if (border) el.style.setProperty('--b', border);
    el.addEventListener('click', () => dashPick(pick)); overlay.appendChild(el);
    const c = { el, p }; dashChips.push(c); return c;
  };
  const emi = chip('emi', EMI_POS.clone().setY(6.5), '#f5a623', { emi: true });
  const ess = chip('ess', new V3(-16.5, 4.5, 23), '#7be0a6', { ess: true });
  const grid = chip('grid', new V3(-42, 7.6, 23), '#4cc3dd', { meter: true });
  const invs = INVERTERS.map((iv) => Object.assign(chip('inv', new V3(iv.position.x, 3.2, iv.position.z), null, { inverter: iv.userData.id }), { id: invId(iv.userData.id) }));
  const paint = () => {
    emi.el.textContent = chipText.emi(store.emi); ess.el.textContent = chipText.ess(store.ess); grid.el.textContent = chipText.grid(store.meter);
    for (const c of invs) c.el.textContent = chipText.inverter(c.id, store.inverters[c.id]);
  };
  for (const k of ['telemetry', 'emi', 'ess', 'meter', 'inverters']) bus.on('store:' + k, paint);
  paint();
}
if (!DASH && parent !== window) {
  const ask = document.createElement('button');
  ask.type = 'button'; ask.textContent = 'Ask about this'; ask.className = 'ib';
  ask.addEventListener('click', () => parent.postMessage({type:'vsf:ask-agent'}, location.origin));
  $('cInfo').after(ask);
  const style = document.createElement('style');
  style.textContent = '#card:not(.info) #cInfo + button{display:none}';
  document.head.append(style);
}
if (DASH || parent !== window) {
  addEventListener('message', (e) => {
    const m = e.data;
    if (e.origin !== location.origin || e.source !== parent || !m || m.type !== 'vsf:map') return;
    if (Number.isFinite(m.farmTime)) shellFarmTime = m.farmTime;
    if (m.mode) { mapMode = m.mode === 'heat' ? 'heat' : 'panel'; paintStrings(); }
    if (m.focus === 'all') { cardAgent = null; cardInfo = null; card.classList.remove('open', 'info'); focus = null; homeAnim = { t: 0 }; }
    if (m.focus === 'issue') {
      const at = zone.visible ? zoneAnchor.clone() : hotspot.visible ? hotspot.position.clone() : null;
      if (at) { focus = { point: at, t: 0, dist: 30 }; homeAnim = null; }
    }
    if ('select' in m) dashPick(infoToPick(m.select), m.select, !!m.silent);
    if (m.clear) closeCard();
  });
  parent.postMessage({ type: 'vsf:map-ready' }, location.origin);
}

/* ---------------- picking ---------------- */
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let down = null, hoverId = null;
const invHits = INVERTERS.map((iv) => iv.userData.hit);
function pick(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const h = ray.intersectObjects(pickables, false);
  if (h.length) return { agent: AGENTS[h[0].object.userData.agent] };
  if (ray.intersectObject(EMI.hit, false).length) return { emi: true };
  const hi = ray.intersectObjects(invHits, false);
  if (hi.length) return { inverter: hi[0].object.userData.inverter };
  const hp = ray.intersectObject(panels, false);
  if (hp.length && PANEL[hp[0].instanceId]) { const p = PANEL[hp[0].instanceId]; return { string: strKey(p.inv, p.pv) }; }
  return null;
}
canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]); down = null;
  if (moved > 6) return;
  const p = pick(e);
  if (DASH && !(p && p.agent)) return dashPick(p);
  if (!p) closeCard();
  else if (p.agent) openCard(p.agent);
  else if (p.emi) openInfo({ kind: 'emi', id: 'EMI-01' });
  else if (p.inverter) openInfo({ kind: 'inverter', id: p.inverter });
  else if (p.string) openInfo({ kind: 'string', id: p.string });
});
const tipEl = $('tip');
canvas.addEventListener('pointermove', (e) => {
  const p = pick(e);
  hoverId = p && p.agent ? p.agent.id : null;
  canvas.style.cursor = p ? 'pointer' : '';
  if (p && p.string) {
    const ps = parseStr(p.string), s = (store.strings[invId(ps.inv)] || []).find((x) => x.string_id === p.string);
    tipEl.innerHTML = `<b>${esc(p.string)}</b><br>${s ? (s.status === 'no_data' ? 'no data' : `${fmt(s.current_a, 2)} A · ${pct(stringRatio(s))} of baseline`) : '…'}`;
    tipEl.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`; tipEl.hidden = false;
  } else if (p && p.inverter) {
    const d = store.inverters[invId(p.inverter)];
    tipEl.innerHTML = `<b>${invId(p.inverter)}</b><br>${d ? `${fmt(d.ac_power_kw, 1)} kW · ${esc(STATE_LABEL[invState(d)] || '')}` : '…'}`;
    tipEl.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`; tipEl.hidden = false;
  } else if (p && p.emi) {
    const em = store.emi || {};
    tipEl.innerHTML = `<b>EMI-01 · weather station</b><br>${fmt(em.irradiance_w_m2, 0)} W/m² · ${fmt(em.ambient_temp_c, 1)} °C · wind ${fmt(em.wind_speed_m_s, 1)} m/s`;
    tipEl.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`; tipEl.hidden = false;
  } else tipEl.hidden = true;
});
canvas.addEventListener('pointerleave', () => { tipEl.hidden = true; });
controls.addEventListener('start', () => { homeAnim = null; intro = null; });

/* ---------------- camera focus ---------------- */
let focus = null, homeAnim = null, viewOff = 0;
const introFrom = new THREE.Spherical().setFromVector3(new V3(160, 140, 170));
const introTo = new THREE.Spherical().setFromVector3(HOME_P.clone().sub(HOME_T));
let intro = { t: 0 };
camera.position.setFromSpherical(introFrom).add(HOME_T);
function updateCamera(rdt) {
  if (intro) {
    intro.t += rdt;
    const k = ease(Math.min(1, intro.t / 4.2));
    const sph = new THREE.Spherical(
      introFrom.radius + (introTo.radius - introFrom.radius) * k,
      introFrom.phi + (introTo.phi - introFrom.phi) * k,
      introFrom.theta + angDiff(introFrom.theta, introTo.theta) * k);
    controls.target.copy(HOME_T);
    camera.position.setFromSpherical(sph).add(HOME_T);
    if (k >= 1) intro = null;
  }
  if (focus) {
    intro = null;
    focus.t += rdt;
    const want = focus.agent ? focus.agent.root.position.clone().add(new V3(0, 1.5, 0)) : focus.point.clone();
    const delta = want.sub(controls.target).multiplyScalar(1 - Math.exp(-rdt * 5));
    controls.target.add(delta); camera.position.add(delta);
    if (focus.t < 1.6) {
      const dir = camera.position.clone().sub(controls.target);
      const len = dir.length();
      dir.setLength(len + ((focus.dist || 9) - len) * (1 - Math.exp(-rdt * 3.5)));
      camera.position.copy(controls.target).add(dir);
    }
  } else if (homeAnim) {
    homeAnim.t += rdt;
    const k = 1 - Math.exp(-rdt * 3);
    controls.target.lerp(HOME_T, k); camera.position.lerp(HOME_P, k);
    if (homeAnim.t > 2.2) homeAnim = null;
  }
  const wide = window.innerWidth > 760;
  const want = (cardAgent || cardInfo) && wide ? Math.min(220, card.offsetWidth / 2 + 12) : 0;
  viewOff += (want - viewOff) * (1 - Math.exp(-rdt * 6));
  const w = window.innerWidth, h = window.innerHeight;
  if (viewOff > 0.5) camera.setViewOffset(w, h, viewOff, 0, w, h); else if (camera.view) camera.clearViewOffset();
}

/* ---------------- post-processing ---------------- */
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
composer.setPixelRatio(PR);
composer.setSize(window.innerWidth, window.innerHeight);
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, window.innerWidth, window.innerHeight);
gtao.blendIntensity = 0.85;
gtao.updateGtaoMaterial({ radius: 1.2, distanceExponent: 1.3, thickness: 1.0, scale: 1, samples: 16 });
composer.addPass(gtao);
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.22, 0.5, 0.94);
bloom.enabled = false;
const TiltShader = {
  uniforms: { tDiffuse: { value: null }, dir: { value: new THREE.Vector2() }, amount: { value: 2.4 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 dir; uniform float amount; varying vec2 vUv;
    void main(){
      float b = smoothstep(0.6, 1.0, vUv.y) + 0.55 * smoothstep(0.1, 0.0, vUv.y);
      vec2 o = dir * b * amount;
      vec4 c = texture2D(tDiffuse, vUv) * 0.2270270;
      c += (texture2D(tDiffuse, vUv + o * 1.3846) + texture2D(tDiffuse, vUv - o * 1.3846)) * 0.3162162;
      c += (texture2D(tDiffuse, vUv + o * 3.2308) + texture2D(tDiffuse, vUv - o * 3.2308)) * 0.0702703;
      gl_FragColor = c;
    }`,
};
const tiltH = new ShaderPass(TiltShader), tiltV = new ShaderPass(TiltShader);

const bokeh = new BokehPass(scene, camera, { focus: 30, aperture: 0.0001, maxblur: 0.007 });
bokeh.enabled = false;
composer.addPass(bokeh);
composer.addPass(new OutputPass());
const vignette = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 } },
  vertexShader: TiltShader.vertexShader,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime; varying vec2 vUv;
    void main(){ vec2 d = vUv - 0.5; vec2 off = d * 0.0035 * length(d);
      vec4 c = vec4(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b, 1.0); float v = smoothstep(0.85, 0.25, length(d * vec2(1.0, 1.15)));
      c.rgb *= mix(0.82, 1.0, v); float l = dot(c.rgb, vec3(0.299, 0.587, 0.114)); c.rgb = mix(c.rgb, vec3(l), 0.08); c.rgb *= mix(vec3(0.96, 0.99, 1.04), vec3(1.04, 1.0, 0.95), smoothstep(0.15, 0.75, l)); c.rgb = (c.rgb - 0.5) * 1.07 + 0.5; float gr = fract(sin(dot(vUv * 1000.0 + fract(uTime) * 91.7, vec2(12.9898, 78.233))) * 43758.5453); c.rgb += (gr - 0.5) * 0.022; gl_FragColor = c; }`,
});
composer.addPass(vignette);
function sizeTilt() { const w = window.innerWidth * PR, h = window.innerHeight * PR; tiltH.uniforms.dir.value.set(1 / w, 0); tiltV.uniforms.dir.value.set(0, 1 / h); }
sizeTilt();
let perfFrames = 0, perfT = 0, perfDone = FORCE_HQ, LOWQ = false;
function adaptQuality(rdt) {
  if (perfDone) return;
  perfFrames++;
  if (perfFrames > 30) perfT += rdt;
  if (perfFrames === 150) {
    perfDone = true;
    const avg = perfT / 120;
    if (avg > 0.03) { gtao.enabled = false; LOWQ = true; if (GRASS) GRASS.count = 20000; }
    if (avg > 0.045) { bloom.enabled = false; PR = 1; renderer.setPixelRatio(1); composer.setPixelRatio(1); composer.setSize(window.innerWidth, window.innerHeight); sizeTilt(); }
  }
}

/* ---------------- per-frame ---------------- */
const tmp = new V3();
function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }
function updateAgent(a, dt) {
  const c = a.char;
  let walking = false;
  if (a.path.length) {
    walking = true;
    const t = a.path[0];
    tmp.subVectors(t, a.root.position); tmp.y = 0;
    const dist = tmp.length(), step = a.speed * dt;
    if (dist > 0.001) a.yawWant = Math.atan2(tmp.x, tmp.z);
    if (dist <= step) { a.root.position.copy(t); a.path.shift(); if (!a.path.length && a.arrive) { const r = a.arrive; a.arrive = null; r.res(); } }
    else a.root.position.addScaledVector(tmp.normalize(), step);
  } else if (a.lookAt) {
    tmp.subVectors(a.lookAt.root.position, a.root.position);
    a.yawWant = Math.atan2(tmp.x, tmp.z);
  }
  a.yawNow += angDiff(a.yawNow, a.yawWant) * (1 - Math.exp(-dt * 9));
  a.root.rotation.y = a.yawNow;

  const T = realT;
  if (walking) a.phase += dt * 8.5;
  const sw = walking ? Math.sin(a.phase) : 0;
  const lerp = (o, v, k) => o + (v - o) * k;
  const kk = 1 - Math.exp(-dt * 12);
  c.legs[0].rotation.x = lerp(c.legs[0].rotation.x, -sw * 0.5, kk);
  c.legs[1].rotation.x = lerp(c.legs[1].rotation.x, sw * 0.5, kk);
  c.knees[0].rotation.x = lerp(c.knees[0].rotation.x, walking ? Math.max(0, Math.sin(a.phase - 1.3)) * 0.95 + 0.05 : 0.02, kk);
  c.knees[1].rotation.x = lerp(c.knees[1].rotation.x, walking ? Math.max(0, Math.sin(a.phase - 1.3 + Math.PI)) * 0.95 + 0.05 : 0.02, kk);
  const thinking = a.kind === 'think';
  for (let i = 0; i < 2; i++) {
    const hold = i === 0 ? a.holdL : a.holdR;
    const arm = c.arms[i], el = c.elbows[i], s = i === 0 ? -1 : 1;
    let rx, rz, ex;
    if (hold) { rx = hold[0] + (walking ? (i ? -sw : sw) * 0.06 : 0); rz = hold[1]; ex = hold[2] + (thinking && a.id === 'pe' ? Math.sin(T * 20 + i * 2) * 0.06 : 0); }
    else if (thinking) { rx = -0.55; rz = -s * 0.32; ex = -2.35; }
    else { rx = (i ? -sw : sw) * 0.42; rz = s * 0.07; ex = walking ? -0.35 : -0.12; }
    arm.rotation.x = lerp(arm.rotation.x, rx, kk);
    arm.rotation.z = lerp(arm.rotation.z, rz, kk);
    el.rotation.x = lerp(el.rotation.x, ex, kk);
  }
  c.body.position.y = walking ? Math.abs(Math.cos(a.phase)) * 0.035 : Math.sin(T * 1.6 + a.home.x) * 0.004;
  if (a.model) {
    const md = a.model, k2 = 1 - Math.exp(-dt * 6);
    md.w += ((walking ? 1 : 0) - md.w) * k2;
    md.think += ((thinking ? 1 : 0) - md.think) * k2;
    md.walk.setEffectiveWeight(md.w); md.idle.setEffectiveWeight(1 - md.w);
    md.walk.timeScale = a.speed / 1.95;
    md.mixer.update(dt);
    if (md.head) { md.head.rotation.x += md.think * 0.32; md.head.rotation.z += md.think * 0.14; }
  }
  c.head.rotation.z = lerp(c.head.rotation.z, thinking ? 0.1 : Math.sin(T * 0.5 + a.home.x) * 0.03, kk);
  c.head.rotation.x = lerp(c.head.rotation.x, thinking ? (a.cfg.prop === 'tablet' ? -0.1 : 0.3) : (a.cfg.prop === 'tablet' ? 0.2 : 0.05), kk);
  if (c.prop && c.prop.userData.screen) {
    const on = thinking || a.kind === 'busy';
    c.prop.userData.screen.material.color.setHSL(on ? (a.id === 'pe' ? 0.52 : a.id === 'ops' ? 0.11 : 0.72) : 0.6, on ? 0.9 : 0.15, on ? 0.6 + Math.sin(T * 6) * 0.1 : 0.4);
  }
  // blink
  if (T > a.nextBlink) { a.nextBlink = T + 2.5 + rnd() * 3; a.blinkUntil = T + 0.13; }
  const eyeY = a.blinkUntil && T < a.blinkUntil ? 0.12 : 1.15;
  for (const e of c.eyes) e.scale.y = eyeY;
  // ring
  const sel = cardAgent === a, hov = hoverId === a.id;
  c.ring.material.opacity = lerp(c.ring.material.opacity, sel ? 0.7 + Math.sin(realT * 4) * 0.2 : hov ? 0.45 : 0, 0.2);
  // speech expiry
  if (a.bubble && a.bubble.type === 'say' && realT > a.bubble.until) { a.bubble = a.kind === 'think' ? { type: 'think' } : null; renderBubble(a); }
}

const proj = new V3();
function place(el, p, dy = 0) {
  proj.copy(p).project(camera);
  if (proj.z > 1) { el.style.visibility = 'hidden'; return; }
  el.style.visibility = '';
  const x = (proj.x * 0.5 + 0.5) * window.innerWidth;
  const y = (-proj.y * 0.5 + 0.5) * window.innerHeight + dy;
  const hw = el.offsetWidth / 2;
  const cx = Math.max(hw + 8, Math.min(window.innerWidth - hw - 8, x));
  el._x = cx; el._y = y; el._w = el.offsetWidth; el._h = el.offsetHeight;
  el.style.transform = `translate(${cx.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
}
function declutter() {
  const tags = agents.map((a) => a.tagEl).filter((e) => e.style.visibility !== 'hidden').sort((p, q) => q._y - p._y);
  for (let i = 0; i < tags.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = tags[i], b = tags[j];
      const ox = Math.abs(a._x - b._x) < (a._w + b._w) / 2 + 4;
      const oy = a._y > b._y - b._h - 4 && a._y - a._h < b._y;
      if (ox && oy) { a._y = b._y - b._h - 6; a.style.transform = `translate(${a._x.toFixed(1)}px, ${a._y.toFixed(1)}px) translate(-50%, -100%)`; }
    }
  }
}

import { mountInv09 } from './inv09-story.js';
const caseMode = window.__INV09_STANDALONE === true || new URLSearchParams(location.search).get('case') === 'inv09';
let advanceCase = null;
let lastClock = '', lastKw = '';
let lastNow = performance.now();
function frame() {
  const now = performance.now(); const rdt = Math.min((now - lastNow) / 1000, 0.2); lastNow = now;
  realT += rdt;
  const dt = rdt;
  for (const t of tweens.slice()) {
    t.t += dt; const k = Math.min(1, t.t / t.dur); t.fn(k);
    if (k >= 1) { tweens.splice(tweens.indexOf(t), 1); t.res(); }
  }
  for (const a of agents) updateAgent(a, dt);
  if (tech.a && tech.a.char.root.visible) { const c = tech.a.char; c.arms[1].rotation.x = -0.9 + Math.sin(realT * 3) * 0.25; c.elbows[1].rotation.x = -1.2; }
  updatePanelColors(dt);
  updateWeather(dt);
  updateEmi(dt);
  updateDrone(dt);
  updateRobot(dt);
  for (const r of rotors) r.rotation.y += rdt * (droneSpin ? 40 : 0);
  if (beam.visible) { beam.position.set(drone.position.x, drone.position.y - 4.6, drone.position.z); }
  drone.userData.led.material.color.setHex(droneSpin && Math.sin(realT * 10) > 0 ? 0xff5a4a : 0x36e08a);
  if (zone.visible) zoneLineMat.opacity = 0.55 + Math.sin(realT * 4) * 0.45;
  if (hotspot.visible) { const s = 2.2 + Math.sin(realT * 5) * 0.5; hotspot.userData.sprite.scale.set(s, s, 1); }

  if (advanceCase) advanceCase(rdt); else updateCamera(rdt);
  controls.update();
  vignette.uniforms.uTime.value = realT;
  bokeh.enabled = !!cardAgent && !LOWQ;
  if (bokeh.enabled) bokeh.uniforms.focus.value = camera.position.distanceTo(tmp.copy(cardAgent.root.position).setY(1.4));
  const tiltWant = cardAgent || cardInfo ? 0.7 : 1.7;
  tiltH.uniforms.amount.value += (tiltWant - tiltH.uniforms.amount.value) * 0.05;
  tiltV.uniforms.amount.value = tiltH.uniforms.amount.value;
  // a hidden frame (Helio's other tab, a closed dashboard card) has no size: skip the render
  if (!document.hidden && !window.__vsfPaused && window.innerWidth > 0) {
    if (window.__raw) renderer.render(scene, camera); else composer.render(rdt);
  }
  adaptQuality(rdt);

  for (const a of agents) place(a.tagEl, tmp.copy(a.root.position).add(new V3(0, 3.3, 0)));
  declutter();
  for (const s of siteLabels) place(s.el, s.p);
  for (const L of invLabels) if (!L.el.hidden) place(L.el, L.p);
  for (const c of dashChips) place(c.el, c.p);
  if (!zoneEl.hidden) place(zoneEl, zoneAnchor);
  if (!hotEl.hidden) place(hotEl, tmp.copy(hotspot.position).add(new V3(0, 1.4, 0)));
  if (!crewEl.hidden && tech.anchor) place(crewEl, tech.anchor);
  const ms = shellFarmTime ?? clock.nowMs();
  const cs = ms == null ? 'connecting…' : `${dayLabel(ms)} · ${hhmm(ms)}`;
  const label = [cs, mapSelection?.incidentId, mapSelection?.status].filter(Boolean).join(' · ');
  if (label !== lastClock) {
    $('clock').textContent = label; lastClock = label;
  }
  const ac = store.realtime && store.realtime.ac_power_kw;
  const kw = ac == null ? '— kW' : Math.round(ac).toLocaleString('en-US') + ' kW';
  if (kw !== lastKw) { $('kw').textContent = kw; lastKw = kw; }
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  bloom.setSize(window.innerWidth, window.innerHeight);
  sizeTilt();
});

for (const a of agents) { a.root.position.copy(a.home); a.root.rotation.y = a.yaw; }
setTimeout(() => $('hint').classList.add('gone'), 9000);
syncHud();
if (caseMode) {
  intro=null;
  advanceCase=mountInv09({THREE,scene,renderer,camera,controls,panels,panelInfo:PANEL,
    stringPanels:STRING_PANELS,robot,parkX:RB.parkX,clean:CLEAN,dust:DUST,placeZone,zone,
    homePosition:HOME_P,homeTarget:HOME_T,pick});
} else {
  clock.start();
  connectEvents();
  startStore();
  if (!DASH) {
    const a=document.createElement('a');
    const url=new URL(location.href);url.searchParams.set('case','inv09');
    a.href=url.href;a.textContent='INV-09 cleaning replay';a.className='inv09-launch';
    a.style.cssText='position:fixed;right:14px;bottom:14px;z-index:21;padding:8px 12px;border-radius:9px;background:#14201ded;color:#ffdb9b;font:13px system-ui;text-decoration:none';
    document.body.append(a);
  }
}
frame();
window.__vsf = { DR, RB, drone, robot, zone, get tech() { return tech; }, sun, bokeh, get grass() { return GRASS; }, skipIntro: () => { intro = { t: 99 }; }, gtao, bloom, tiltH, tiltV, vignette, renderer, camera, controls, openCard, openInfo, AGENTS, store };
