import * as THREE from "three";
import { SoundEngine } from "./audio.js";
import { CARS, MAPS, WEATHERS } from "./data.js";
import { createCarState, stepCarPhysics } from "./physics.js";
import { buildWorld } from "./world.js";

const canvas = document.getElementById("gameCanvas");
const menuOverlay = document.getElementById("menuOverlay");
const pauseOverlay = document.getElementById("pauseOverlay");
const hud = document.getElementById("hud");
const minimapCanvas = document.getElementById("minimap");
const miniCtx = minimapCanvas.getContext("2d");

const hudScore = document.getElementById("hudScore");
const hudBest = document.getElementById("hudBest");
const driftBanner = document.getElementById("driftBanner");
const driftAngleEl = document.getElementById("driftAngle");
const driftCurrentEl = document.getElementById("driftCurrent");
const driftComboEl = document.getElementById("driftCombo");
const wantedStarsEl = document.getElementById("wantedStars");
const policeStatusEl = document.getElementById("policeStatus");
const hudSpeed = document.getElementById("hudSpeed");
const hudGear = document.getElementById("hudGear");
const hudState = document.getElementById("hudState");
const nitroFill = document.getElementById("nitroFill");
const bustBar = document.getElementById("bustBar");
const bustFill = document.getElementById("bustFill");

const STORAGE_KEY = "apex_drift_3d_v4";
const TUNE_COLORS = [
  0xff2e54, 0x38bdf8, 0xa855f7, 0x22d3ee,
  0xf59e0b, 0x10b981, 0xf8fafc, 0x1e293b, 0xef4444, 0xfacc15,
];

const saved = (() => {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"); } catch { return {}; }
})();

const settings = {
  carId: saved.carId || "silvia",
  mapId: saved.mapId || "city",
  weatherId: saved.weatherId || "storm",
  police: saved.police ?? true,
  sound: saved.sound ?? true,
  volume: saved.volume ?? 70,
  assist: saved.assist ?? true,
  particles: saved.particles ?? true,
  cameraMode: saved.cameraMode || "chase",
  quality: saved.quality || "high",
  bestScore: saved.bestScore || 0,
  tuning: {
    bodyColor: saved.tuning?.bodyColor ?? null,
    rimColor: saved.tuning?.rimColor ?? null,
    neonColor: saved.tuning?.neonColor ?? null,
    spoiler: saved.tuning?.spoiler || "stock",
    tint: saved.tuning?.tint || "medium",
    engineStage: saved.tuning?.engineStage ?? 0,
    suspStage: saved.tuning?.suspStage ?? 0,
  },
};

function persist() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch {}
}

// --- Integrity / Durability HUD (auto-injected so index.html doesn't even need edits) ---
const hpHud = document.createElement("div");
hpHud.className = "hud-card panel";
hpHud.style.cssText = "position:fixed;right:16px;bottom:158px;min-width:205px;pointer-events:none;z-index:11;padding:10px 14px;";
hpHud.innerHTML = `
  <div style="display:flex;justify-content:space-between;align-items:center;font-size:10px;letter-spacing:.14em;color:#8b9bb4;font-weight:700;">
    <span>ПРОЧНОСТЬ</span><span id="hudHpVal" style="color:#eef2f7;">100%</span>
  </div>
  <div style="margin-top:6px;height:6px;border-radius:99px;background:rgba(255,255,255,.12);overflow:hidden;">
    <div id="hudHpFill" style="height:100%;width:100%;background:#10b981;transition:width .12s ease;"></div>
  </div>
`;
document.body.appendChild(hpHud);
const hudHpVal = document.getElementById("hudHpVal");
const hudHpFill = document.getElementById("hudHpFill");

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.14;
renderer.setSize(window.innerWidth, window.innerHeight);

function applyGraphicsQuality() {
  const q = settings.quality;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q === "high" ? 2 : q === "medium" ? 1.5 : 1));
  renderer.shadowMap.enabled = q !== "low";
  renderer.shadowMap.type = q === "high" ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
}
applyGraphicsQuality();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.15, 680);
const sound = new SoundEngine();

let currentWorld = null;
let playerMesh = null;
let playerCar = createCarState(0, -14, 0);
let carHp = 100;
let policeUnits = [];
let smokeParticles = [];
let skidMarks = [];
let puddlesGroup = null;
let lightningBolt = null;
let lightningTimer = 4.5;
let lightningFlash = 0;
let pendingThunder = 0;
let gameState = "menu";
let score = 0, driftBank = 0, driftCombo = 1, driftGrace = 0, wantedLevel = 0, bustMeter = 0;
let cameraMode = settings.cameraMode;
let camPos = new THREE.Vector3(0, 8, -15);
let camLook = new THREE.Vector3(0, 1, 0);
let lastTime = performance.now(), menuOrbit = 0, sirenBlink = 0;

const keys = new Set();
const touch = { left: false, right: false, gas: false, brake: false, handbrake: false, nitro: false };

window.addEventListener("keydown", (e) => {
  keys.add(e.code);
  if (e.code === "Escape" && (gameState === "playing" || gameState === "paused")) togglePause();
  else if (e.code === "KeyC" && gameState === "playing") cycleCamera();
  else if (e.code === "KeyR" && gameState === "playing") respawnPlayer();
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
});
window.addEventListener("keyup", (e) => keys.delete(e.code));

document.querySelectorAll(".touch-btn").forEach((btn) => {
  const k = btn.dataset.key;
  const set = (v) => { touch[k] = v; };
  btn.addEventListener("pointerdown", (e) => { e.preventDefault(); set(true); sound.init(); });
  btn.addEventListener("pointerup", () => set(false));
  btn.addEventListener("pointerleave", () => set(false));
  btn.addEventListener("pointercancel", () => set(false));
});

function readInput() {
  return {
    throttle: (keys.has("KeyW") || keys.has("ArrowUp") || touch.gas ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") || touch.brake ? 1 : 0),
    steer: (keys.has("KeyA") || keys.has("ArrowLeft") || touch.left ? 1 : 0) - (keys.has("KeyD") || keys.has("ArrowRight") || touch.right ? 1 : 0),
    handbrake: keys.has("Space") || touch.handbrake,
    nitro: keys.has("ShiftLeft") || keys.has("ShiftRight") || touch.nitro,
  };
}

function getCarSpec() {
  const base = CARS.find((c) => c.id === settings.carId) || CARS[0];
  const t = settings.tuning;
  return {
    ...base,
    color: t.bodyColor ?? base.color,
    rimColor: t.rimColor ?? base.rimColor,
    underglow: t.neonColor ?? base.underglow,
    spoiler: t.spoiler === "stock" ? base.spoiler : t.spoiler,
    maxSpeed: base.maxSpeed + t.engineStage * 5.5,
    accel: base.accel + t.engineStage * 4.5,
    turnRate: base.turnRate + t.suspStage * 0.14,
    driftGrip: Math.min(0.975, base.driftGrip + t.suspStage * 0.008),
  };
}
function getMapSpec() { return MAPS.find((m) => m.id === settings.mapId) || MAPS[0]; }
function getWeatherSpec() { return WEATHERS.find((w) => w.id === settings.weatherId) || WEATHERS[0]; }

function buildCockpit() {
  const cockpit = new THREE.Group();
  const dashMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7, metalness: 0.25 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.35, metalness: 0.6 });
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.36, 0.62), dashMat);
  dash.position.set(0, 0.92, 0.62); cockpit.add(dash);

  const dashCanvas = document.createElement("canvas"); dashCanvas.width = 256; dashCanvas.height = 96;
  const dashCtx = dashCanvas.getContext("2d");
  const dashTex = new THREE.CanvasTexture(dashCanvas);
  const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.16), new THREE.MeshBasicMaterial({ map: dashTex }));
  cluster.position.set(-0.34, 1.01, 0.44); cluster.rotation.y = Math.PI; cockpit.add(cluster);

  const wheelPivot = new THREE.Group(); wheelPivot.position.set(-0.34, 0.94, 0.24);
  wheelPivot.add(new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.022, 10, 28), dashMat));
  const marker = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.05), trimMat); marker.position.set(0, 0.165, 0); wheelPivot.add(marker);
  cockpit.add(wheelPivot);

  const hbPivot = new THREE.Group(); hbPivot.position.set(-0.02, 0.72, 0.16);
  const hbStick = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.34, 8), trimMat);
  hbStick.position.set(0, 0.16, 0); hbStick.rotation.x = 0.25; hbPivot.add(hbStick);
  cockpit.add(hbPivot);

  cockpit.visible = false;
  return { cockpit, wheelPivot, hbPivot, dashCtx, dashTex };
}

function buildCarMesh(spec, isNight, withCockpit = false) {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);

  const w = spec.width, l = spec.length, h = spec.height, halfW = w / 2, halfL = l / 2;
  const paintMat = new THREE.MeshStandardMaterial({ color: spec.isPolice ? 0xf8fafc : spec.color, roughness: 0.18, metalness: 0.72 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0b1120, roughness: 0.42, metalness: 0.55 });
  const accentMat = new THREE.MeshStandardMaterial({ color: spec.accent, roughness: 0.28, metalness: 0.65 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: spec.stripeColor ?? spec.accent, roughness: 0.25, metalness: 0.5 });
  const tintOpacity = settings.tuning.tint === "dark" ? 0.96 : settings.tuning.tint === "light" ? 0.55 : 0.82;
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x070d19, roughness: 0.06, metalness: 0.92, transparent: true, opacity: tintOpacity });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.14, metalness: 0.95 });

  const baseY = spec.isSuv ? 0.58 : 0.42;
  const chassisH = spec.isSuv ? h * 0.46 : h * 0.44;
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(w, chassisH, l), paintMat);
  chassis.position.y = baseY + chassisH / 2; chassis.castShadow = true; chassis.receiveShadow = true; bodyGroup.add(chassis);

  const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.15, l * 1.12), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false }));
  shadowPlane.rotation.x = -Math.PI / 2; shadowPlane.position.y = 0.03; group.add(shadowPlane);

  const roofY = baseY + chassisH + (spec.isSuv ? h * 0.44 : h * 0.43);
  const cabinZ = spec.cabinOffsetZ ?? -0.2;
  if (!spec.isSuv) {
    const shape = new THREE.Shape();
    shape.moveTo(-l * 0.34, 0); shape.lineTo(l * 0.29, 0); shape.lineTo(l * 0.13, h * 0.43); shape.lineTo(-l * 0.2, h * 0.43); shape.closePath();
    const cabW = w * 0.82;
    const cabGeo = new THREE.ExtrudeGeometry(shape, { depth: cabW, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 2 });
    cabGeo.translate(0, 0, -cabW / 2); cabGeo.rotateY(Math.PI / 2);
    const cab = new THREE.Mesh(cabGeo, spec.isPolice ? paintMat : accentMat);
    cab.position.set(0, baseY + chassisH - 0.03, cabinZ); cab.castShadow = true; bodyGroup.add(cab);

    const glassGeo = new THREE.ExtrudeGeometry(shape, { depth: cabW + 0.05, bevelEnabled: false });
    glassGeo.scale(0.95, 0.82, 1); glassGeo.translate(0, 0.04, -(cabW + 0.05) / 2); glassGeo.rotateY(Math.PI / 2);
    const glass = new THREE.Mesh(glassGeo, glassMat);
    glass.position.set(0, baseY + chassisH - 0.02, cabinZ); bodyGroup.add(glass);
  }

  const spoilerZ = -halfL + 0.28;
  if (spec.spoiler === "gt" || spec.spoiler === "rally") {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, 0.07, 0.44), darkMat);
    wing.position.set(0, spec.spoiler === "rally" ? roofY - 0.14 : baseY + chassisH + 0.42, spoilerZ); wing.castShadow = true; bodyGroup.add(wing);
  } else if (spec.spoiler === "ducktail") {
    const lip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, 0.16, 0.22), accentMat);
    lip.position.set(0, baseY + chassisH + 0.08, -halfL + 0.12); lip.rotation.x = 0.45; bodyGroup.add(lip);
  } else if (spec.spoiler === "blade") {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(w * 1.06, 0.06, 0.28), stripeMat);
    blade.position.set(0, baseY + chassisH + 0.24, -halfL + 0.2); bodyGroup.add(blade);
  }

  const headMat = new THREE.MeshBasicMaterial({ color: 0xf0f9ff });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff1e4d });
  for (const sx of [-halfW * 0.7, halfW * 0.7]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.13, 0.08), headMat); hl.position.set(sx, baseY + chassisH * 0.66, halfL + 0.02); bodyGroup.add(hl);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.14, 0.08), tailMat); tl.position.set(sx, baseY + chassisH * 0.66, -halfL - 0.02); bodyGroup.add(tl);
  }

  const flames = [];
  const flameMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 });
  for (const ex of [-0.46, 0.46]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.24, 10), chromeMat);
    pipe.rotation.x = Math.PI / 2; pipe.position.set(ex, baseY + 0.08, -halfL - 0.08); bodyGroup.add(pipe);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.65, 8), flameMat);
    flame.rotation.x = -Math.PI / 2; flame.position.set(ex, baseY + 0.08, -halfL - 0.45); flame.visible = false; bodyGroup.add(flame); flames.push(flame);
  }

  let redBar = null, blueBar = null, redLight = null, blueLight = null;
  if (spec.isPolice) {
    redBar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.28), new THREE.MeshBasicMaterial({ color: 0xff2222 })); redBar.position.set(-0.29, roofY + 0.1, cabinZ - 0.05); bodyGroup.add(redBar);
    blueBar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.28), new THREE.MeshBasicMaterial({ color: 0x3b82f6 })); blueBar.position.set(0.29, roofY + 0.1, cabinZ - 0.05); bodyGroup.add(blueBar);
    redLight = new THREE.PointLight(0xff2222, 0, 22); redLight.position.set(-0.6, roofY + 0.5, cabinZ); bodyGroup.add(redLight);
    blueLight = new THREE.PointLight(0x3b82f6, 0, 22); blueLight.position.set(0.6, roofY + 0.5, cabinZ); bodyGroup.add(blueLight);
  }

  if (isNight) {
    const glow = new THREE.PointLight(spec.underglow, 9, 10); glow.position.set(0, 0.22, 0); bodyGroup.add(glow);
  }

  const tireMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9 });
  const rimMat = new THREE.MeshStandardMaterial({ color: spec.rimColor ?? 0xcbd5e1, metalness: 0.9, roughness: 0.18 });
  const wheels = [];
  const wheelR = spec.isSuv ? 0.46 : 0.38;
  for (const [wx, wy, wz, front, tireW] of [
    [-halfW - 0.04, wheelR, l * 0.31, true, 0.29], [halfW + 0.04, wheelR, l * 0.31, true, 0.29],
    [-halfW - 0.05, wheelR, -l * 0.31, false, 0.35], [halfW + 0.05, wheelR, -l * 0.31, false, 0.35],
  ]) {
    const pivot = new THREE.Group(); pivot.position.set(wx, wy, wz);
    const spinGroup = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, tireW, 18), tireMat); tire.rotation.z = Math.PI / 2; tire.castShadow = true; spinGroup.add(tire);
    pivot.add(spinGroup); group.add(pivot); wheels.push({ pivot, spinGroup, front });
  }

  let cockpit = null;
  if (withCockpit) { cockpit = buildCockpit(); bodyGroup.add(cockpit.cockpit); }
  return { group, bodyGroup, wheels, redBar, blueBar, redLight, blueLight, flames, cockpit };
}

function buildPuddles(weatherSpec) {
  if (puddlesGroup) { scene.remove(puddlesGroup); puddlesGroup = null; }
  if (!weatherSpec.rain && !weatherSpec.storm) return;
  puddlesGroup = new THREE.Group();
  const c = document.createElement("canvas"); c.width = 128; c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  g.addColorStop(0, "rgba(125, 211, 252, 0.42)");
  g.addColorStop(0.65, "rgba(56, 189, 248, 0.22)");
  g.addColorStop(1, "rgba(56, 189, 248, 0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, opacity: 0.72, roughness: 0.05, metalness: 0.95, depthWrite: false });
  const spots = [-260, -130, 0, 130, 260];
  for (const x of spots) {
    for (const z of spots) {
      for (let i = 0; i < 4; i++) {
        const p = new THREE.Mesh(new THREE.CircleGeometry(4.5 + Math.random() * 5.5, 18), mat);
        p.rotation.x = -Math.PI / 2;
        p.position.set(x + (Math.random() - 0.5) * 48, 0.045, z + (Math.random() - 0.5) * 48);
        p.scale.set(1.4, 0.75, 1);
        puddlesGroup.add(p);
      }
    }
  }
  scene.add(puddlesGroup);
}

function triggerLightning() {
  if (lightningBolt) { scene.remove(lightningBolt); lightningBolt = null; }
  const pts = [];
  let x = (Math.random() - 0.5) * 260;
  let y = 165;
  let z = (Math.random() - 0.5) * 260 - 60;
  for (let i = 0; i < 12; i++) {
    pts.push(new THREE.Vector3(x, y, z));
    x += (Math.random() - 0.5) * 22;
    y -= 14;
    z += (Math.random() - 0.5) * 16;
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 1 });
  lightningBolt = new THREE.Line(geo, mat);
  scene.add(lightningBolt);
  lightningFlash = 1.0;
  pendingThunder = 0.35 + Math.random() * 0.9;
}

function clearEntities() {
  if (currentWorld) scene.remove(currentWorld.worldGroup);
  if (playerMesh) scene.remove(playerMesh.group);
  for (const p of policeUnits) scene.remove(p.mesh.group);
  for (const s of smokeParticles) scene.remove(s.mesh);
  for (const k of skidMarks) scene.remove(k);
  if (puddlesGroup) scene.remove(puddlesGroup);
  if (lightningBolt) scene.remove(lightningBolt);
  policeUnits = []; smokeParticles = []; skidMarks = []; puddlesGroup = null; lightningBolt = null;
}

function loadSession() {
  clearEntities();
  const weather = getWeatherSpec();
  currentWorld = buildWorld(scene, getMapSpec(), weather);
  buildPuddles(weather);
  playerMesh = buildCarMesh(getCarSpec(), weather.night, true);
  scene.add(playerMesh.group);
  playerCar = createCarState(0, -14, 0);
  carHp = 100;
  syncMesh(playerMesh, playerCar, true);
  score = 0; driftBank = 0; driftCombo = 1; driftGrace = 0; wantedLevel = 0; bustMeter = 0;
  lightningTimer = 2.5 + Math.random() * 3.5; lightningFlash = 0; pendingThunder = 0;
  bustBar.classList.add("hidden");
  if (settings.police) { spawnPoliceUnit(130, 130); spawnPoliceUnit(-130, 130); }
  updateHud();
}

function spawnPoliceUnit(x, z) {
  const pdSpec = { ...CARS.find((c) => c.id === "interceptor"), maxSpeed: 58, accel: 36 };
  const mesh = buildCarMesh(pdSpec, getWeatherSpec().night, false);
  scene.add(mesh.group);
  const state = createCarState(x, z, Math.random() * Math.PI * 2);
  syncMesh(mesh, state, false);
  policeUnits.push({ mesh, state, spec: pdSpec });
}

function respawnPlayer() {
  playerCar = createCarState(0, -14, 0);
  carHp = 100;
  bustMeter = 0; bustBar.classList.add("hidden");
  syncMesh(playerMesh, playerCar, true);
}

function syncMesh(carMesh, state, isPlayer = false) {
  carMesh.group.position.set(state.x, 0, state.z);
  carMesh.group.rotation.y = state.angle;
  carMesh.bodyGroup.rotation.z = state.bodyRoll;
  carMesh.bodyGroup.rotation.x = state.bodyPitch;
  for (const w of carMesh.wheels) {
    if (w.front) w.pivot.rotation.y = state.steer * 0.48;
    w.spinGroup.rotation.x = state.wheelSpin;
  }
  if (carMesh.flames) {
    const show = state.nitroActive;
    const flick = 0.8 + Math.random() * 0.55;
    for (const f of carMesh.flames) { f.visible = show; if (show) f.scale.set(1, flick, 1); }
  }
  if (isPlayer && carMesh.cockpit && carMesh.cockpit.cockpit.visible) {
    carMesh.cockpit.wheelPivot.rotation.z = state.steer * 1.15;
    carMesh.cockpit.hbPivot.rotation.x = state.handbrake ? -0.62 : 0;
    const dc = carMesh.cockpit.dashCtx;
    dc.fillStyle = "#060a14"; dc.fillRect(0, 0, 256, 96);
    dc.fillStyle = "#38bdf8"; dc.font = "bold 42px sans-serif"; dc.fillText(`${Math.round(state.speed * 3.8)}`, 18, 52);
    dc.fillStyle = carHp < 35 ? "#ef4444" : "#94a3b8"; dc.font = "bold 16px sans-serif"; dc.fillText(`HP ${Math.round(carHp)}%`, 132, 48);
    carMesh.cockpit.dashTex.needsUpdate = true;
  }
}

function createSmokeTexture() {
  const c = document.createElement("canvas"); c.width = 128; c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  g.addColorStop(0, "rgba(248, 250, 252, 0.92)");
  g.addColorStop(0.5, "rgba(203, 213, 225, 0.45)");
  g.addColorStop(1, "rgba(203, 213, 225, 0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
const smokeTex = createSmokeTexture();
const skidGeo = new THREE.PlaneGeometry(0.36, 1.0);
const skidMat = new THREE.MeshBasicMaterial({ color: 0x090c12, transparent: true, opacity: 0.46, depthWrite: false });

function emitDriftFX(state, spec, intensity, colorHex = null) {
  if (!settings.particles) return;
  const fX = Math.sin(state.angle), fZ = Math.cos(state.angle), rX = Math.cos(state.angle), rZ = -Math.sin(state.angle);
  for (const side of [-1, 1]) {
    const wx = state.x + fX * (-spec.length * 0.34) + rX * side * (spec.width * 0.46);
    const wz = state.z + fZ * (-spec.length * 0.34) + rZ * side * (spec.width * 0.46);
    if (smokeParticles.length < 220) {
      const mat = new THREE.SpriteMaterial({ map: smokeTex, color: colorHex ?? (state.nitroActive ? 0x7dd3fc : 0xf1f5f9), transparent: true, opacity: Math.min(0.75, 0.32 + intensity * 0.4), depthWrite: false, rotation: Math.random() * Math.PI * 2 });
      const s = new THREE.Sprite(mat); const sz = 1.05 + intensity * 0.95; s.scale.set(sz, sz, 1);
      s.position.set(wx + (Math.random() - 0.5) * 0.25, 0.34, wz + (Math.random() - 0.5) * 0.25);
      scene.add(s);
      smokeParticles.push({ mesh: s, life: 1.1 + Math.random() * 0.4, maxLife: 1.5, vx: -state.vx * 0.08 + (Math.random() - 0.5) * 1.4, vz: -state.vz * 0.08 + (Math.random() - 0.5) * 1.4, vy: 0.8 + Math.random() * 1.1, rotSpeed: (Math.random() - 0.5) * 1.2 });
    }
    if (skidMarks.length > 340) scene.remove(skidMarks.shift());
    const mark = new THREE.Mesh(skidGeo, skidMat); mark.rotation.x = -Math.PI / 2; mark.rotation.z = -state.angle; mark.position.set(wx, 0.055, wz);
    scene.add(mark); skidMarks.push(mark);
  }
}

function updateEffects(dt) {
  for (let i = smokeParticles.length - 1; i >= 0; i--) {
    const p = smokeParticles[i]; p.life -= dt;
    if (p.life <= 0) { scene.remove(p.mesh); p.mesh.material.dispose(); smokeParticles.splice(i, 1); }
    else {
      p.mesh.position.x += p.vx * dt; p.mesh.position.y += p.vy * dt; p.mesh.position.z += p.vz * dt;
      const g = 1 + dt * 2.4; p.mesh.scale.x *= g; p.mesh.scale.y *= g;
      p.mesh.material.rotation += p.rotSpeed * dt; p.mesh.material.opacity = Math.max(0, (p.life / p.maxLife) * 0.72);
    }
  }
  if (currentWorld?.rain) {
    const pos = currentWorld.rain.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let y = pos.getY(i) - dt * 44;
      if (y < 0) { y = 75; pos.setX(i, playerCar.x + (Math.random() - 0.5) * 260); pos.setZ(i, playerCar.z + (Math.random() - 0.5) * 260); }
      pos.setY(i, y);
    }
    pos.needsUpdate = true;
  }
  if (currentWorld?.skyDome) currentWorld.skyDome.material.uniforms.time.value = performance.now() * 0.001;
  if (currentWorld?.turbines) for (const t of currentWorld.turbines) t.hub.rotation.z += dt * 0.55;

  const weather = getWeatherSpec();
  if (weather.storm && gameState === "playing") {
    lightningTimer -= dt;
    if (lightningTimer <= 0) { triggerLightning(); lightningTimer = 4.5 + Math.random() * 7.5; }
  }
  if (pendingThunder > 0) {
    pendingThunder -= dt;
    if (pendingThunder <= 0 && typeof sound.playCrash === "function") sound.playCrash(0.75);
  }
  if (lightningFlash > 0) {
    lightningFlash = Math.max(0, lightningFlash - dt * 2.8);
    if (currentWorld?.sun) currentWorld.sun.intensity = weather.sunIntensity + lightningFlash * 7.2;
    if (lightningBolt) {
      lightningBolt.material.opacity = lightningFlash;
      if (lightningFlash <= 0.02) { scene.remove(lightningBolt); lightningBolt = null; }
    }
  }
}

function updatePolice(dt) {
  let closestDist = 999;
  const weather = getWeatherSpec();
  for (const unit of policeUnits) {
    const dx = playerCar.x - unit.state.x, dz = playerCar.z - unit.state.z, dist = Math.hypot(dx, dz);
    closestDist = Math.min(closestDist, dist);
    const chase = wantedLevel >= 1;
    let targetAngle = chase ? Math.atan2(dx, dz) : unit.state.angle + Math.sin(performance.now() * 0.0007 + unit.state.x * 0.02) * 0.5;
    let angleDiff = targetAngle - unit.state.angle;
    while (angleDiff > Math.PI) angleDiff -= Math.PI * 2; while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
    stepCarPhysics(unit.state, { throttle: chase ? (dist > 8 ? 0.96 : 0.45) : 0.35, steer: Math.max(-1, Math.min(1, angleDiff * 1.9)), handbrake: false, nitro: chase && dist > 42 && wantedLevel >= 3 }, unit.spec, weather, true, currentWorld.colliders, currentWorld.halfBound, dt);
    syncMesh(unit.mesh, unit.state, false);
    if (unit.mesh.redBar && unit.mesh.blueBar) {
      const flip = Math.sin(sirenBlink * 14) > 0;
      unit.mesh.redBar.material.color.setHex(flip ? 0xff2222 : 0x3b0a0a); unit.mesh.blueBar.material.color.setHex(flip ? 0x0a1c3b : 0x3b82f6);
      if (unit.mesh.redLight && unit.mesh.blueLight) { unit.mesh.redLight.intensity = flip ? 28 : 0; unit.mesh.blueLight.intensity = flip ? 0 : 28; }
    }
    if (dist < 3.6) {
      const nx = dx / (dist || 1), nz = dz / (dist || 1);
      playerCar.vx += nx * 8; playerCar.vz += nz * 8; unit.state.vx -= nx * 6; unit.state.vz -= nz * 6;
      carHp = Math.max(0, carHp - 7.5);
      sound.playCrash(0.55);
      if (carHp <= 0) triggerWrecked();
    }
  }
  if (wantedLevel >= 1 && closestDist < 7.5 && playerCar.speed < 12) {
    bustMeter = Math.min(100, bustMeter + dt * 42); bustBar.classList.remove("hidden"); bustFill.style.width = `${bustMeter}%`;
    if (bustMeter >= 100) triggerBusted();
  } else {
    bustMeter = Math.max(0, bustMeter - dt * 28);
    if (bustMeter <= 0.5) bustBar.classList.add("hidden"); else bustFill.style.width = `${bustMeter}%`;
  }
  return wantedLevel >= 1 ? Math.max(0, 1 - closestDist / 95) : 0;
}

function triggerBusted() {
  gameState = "busted"; bustBar.classList.add("hidden");
  document.getElementById("modalTitle").textContent = "ЗАДЕРЖАНИЕ";
  document.getElementById("modalText").textContent = "Патруль заблокировал автомобиль.";
  document.getElementById("modalScore").textContent = Math.floor(score).toLocaleString("ru-RU");
  document.getElementById("modalBest").textContent = Math.floor(settings.bestScore).toLocaleString("ru-RU");
  document.getElementById("resumeBtn").style.display = "none"; pauseOverlay.classList.add("visible"); sound.update(0, { active: false });
}

function triggerWrecked() {
  gameState = "wrecked"; bustBar.classList.add("hidden");
  document.getElementById("modalTitle").textContent = "АВТОМОБИЛЬ РАЗБИТ";
  document.getElementById("modalText").textContent = "Прочность упала до 0%. Нажмите «Заново» или R для эвакуации.";
  document.getElementById("modalScore").textContent = Math.floor(score).toLocaleString("ru-RU");
  document.getElementById("modalBest").textContent = Math.floor(settings.bestScore).toLocaleString("ru-RU");
  document.getElementById("resumeBtn").style.display = "none"; pauseOverlay.classList.add("visible"); sound.update(0, { active: false });
}

function cycleCamera() {
  const order = ["chase", "cockpit", "hood", "top"];
  cameraMode = order[(order.indexOf(cameraMode) + 1) % order.length];
  settings.cameraMode = cameraMode; persist();
}

function updateCamera(dt) {
  const fX = Math.sin(playerCar.angle), fZ = Math.cos(playerCar.angle);
  if (gameState === "menu") {
    if (playerMesh?.cockpit) playerMesh.cockpit.cockpit.visible = false;
    menuOrbit += dt * 0.25;
    camera.position.set(playerCar.x + Math.sin(menuOrbit) * 14, 5.8, playerCar.z + Math.cos(menuOrbit) * 14);
    camera.lookAt(playerCar.x, 1.0, playerCar.z); return;
  }
  const desiredFov = (cameraMode === "cockpit" ? 72 : 62) + Math.min(16, playerCar.speed * 0.2) + (playerCar.nitroActive ? 8 : 0);
  camera.fov += (desiredFov - camera.fov) * Math.min(1, dt * 6); camera.updateProjectionMatrix();

  if (cameraMode === "cockpit") {
    if (playerMesh?.cockpit) playerMesh.cockpit.cockpit.visible = true;
    const rX = Math.cos(playerCar.angle), rZ = -Math.sin(playerCar.angle);
    camera.position.set(playerCar.x - rX * 0.34 - fX * 0.05, 1.28, playerCar.z - rZ * 0.34 - fZ * 0.05);
    camera.lookAt(playerCar.x - rX * 0.34 + fX * 22, 1.12, playerCar.z - rZ * 0.34 + fZ * 22); return;
  }
  if (playerMesh?.cockpit) playerMesh.cockpit.cockpit.visible = false;
  const shake = lightningFlash > 0.3 ? (lightningFlash - 0.3) * 0.22 : 0;
  if (cameraMode === "hood") {
    camera.position.set(playerCar.x + fX * 1.1, 1.55 + shake, playerCar.z + fZ * 1.1);
    camera.lookAt(playerCar.x + fX * 24, 1.0, playerCar.z + fZ * 24);
  } else if (cameraMode === "top") {
    camPos.lerp(new THREE.Vector3(playerCar.x, 48, playerCar.z - 18), Math.min(1, dt * 6));
    camera.position.copy(camPos); camera.lookAt(playerCar.x, 0, playerCar.z);
  } else {
    camPos.lerp(new THREE.Vector3(playerCar.x - fX * (10.8 + playerCar.speed * 0.045) + (Math.random() - 0.5) * shake, 4.5 + (playerCar.drifting ? 0.5 : 0) + shake, playerCar.z - fZ * (10.8 + playerCar.speed * 0.045)), Math.min(1, dt * 6.5));
    camLook.lerp(new THREE.Vector3(playerCar.x + fX * 5.5, 1.25, playerCar.z + fZ * 5.5), Math.min(1, dt * 9));
    camera.position.copy(camPos); camera.lookAt(camLook);
  }
}

function drawMinimap() {
  const w = minimapCanvas.width, h = minimapCanvas.height, half = currentWorld ? currentWorld.halfBound : 390, scale = w / (half * 2);
  const toX = (x) => w / 2 + x * scale, toY = (z) => h / 2 - z * scale;
  miniCtx.fillStyle = "rgba(8, 12, 20, 0.92)"; miniCtx.fillRect(0, 0, w, h);
  miniCtx.strokeStyle = "rgba(148, 163, 184, 0.25)"; miniCtx.lineWidth = 4;
  for (const r of [-260, -130, 0, 130, 260]) {
    miniCtx.beginPath(); miniCtx.moveTo(0, toY(r)); miniCtx.lineTo(w, toY(r)); miniCtx.stroke();
    miniCtx.beginPath(); miniCtx.moveTo(toX(r), 0); miniCtx.lineTo(toX(r), h); miniCtx.stroke();
  }
  for (const p of policeUnits) {
    miniCtx.fillStyle = Math.sin(sirenBlink * 14) > 0 ? "#ef4444" : "#38bdf8";
    miniCtx.beginPath(); miniCtx.arc(toX(p.state.x), toY(p.state.z), 3.5, 0, Math.PI * 2); miniCtx.fill();
  }
  miniCtx.fillStyle = "#38bdf8"; miniCtx.beginPath(); miniCtx.arc(toX(playerCar.x), toY(playerCar.z), 4.5, 0, Math.PI * 2); miniCtx.fill();
}

function updateHud() {
  hudScore.textContent = Math.floor(score).toLocaleString("ru-RU");
  hudBest.textContent = Math.floor(settings.bestScore).toLocaleString("ru-RU");
  const kmh = Math.round(playerCar.speed * 3.8);
  hudSpeed.textContent = kmh;
  hudGear.textContent = playerCar.forwardSpeed < -1 ? "R" : kmh < 3 ? "N" : Math.min(6, 1 + Math.floor(kmh / 42));
  hudState.className = "state-chip";
  if (playerCar.nitroActive) { hudState.textContent = "NITRO"; hudState.classList.add("nitro"); }
  else if (playerCar.drifting) { hudState.textContent = "DRIFT"; hudState.classList.add("drift"); }
  else { hudState.textContent = "GRIP"; }
  nitroFill.style.width = `${playerCar.nitro}%`;
  hudHpVal.textContent = `${Math.round(carHp)}%`;
  hudHpFill.style.width = `${carHp}%`;
  hudHpFill.style.background = carHp > 60 ? "#10b981" : carHp > 30 ? "#eab308" : "#ef4444";
  if (driftBank > 10) {
    driftBanner.classList.add("active"); driftAngleEl.textContent = `${Math.round(playerCar.driftAngle)}°`;
    driftCurrentEl.textContent = `+${Math.floor(driftBank).toLocaleString("ru-RU")}`; driftComboEl.textContent = `x${driftCombo.toFixed(1)}`;
  } else driftBanner.classList.remove("active");
  wantedStarsEl.textContent = settings.police ? "★".repeat(wantedLevel) + "☆".repeat(5 - wantedLevel) : "OFF";
  policeStatusEl.textContent = !settings.police ? "Выкл." : wantedLevel === 0 ? "Патруль" : "Преследование";
}

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - lastTime) / 1000); lastTime = now; sirenBlink += dt;
  if (gameState === "playing") {
    const spec = getCarSpec(), weather = getWeatherSpec(), input = readInput();
    const hit = stepCarPhysics(playerCar, input, spec, weather, settings.assist, currentWorld.colliders, currentWorld.halfBound, dt);
    syncMesh(playerMesh, playerCar, true);
    if (hit > 0.22) {
      carHp = Math.max(0, carHp - hit * 24);
      sound.playCrash(hit);
      if (hit > 0.45) { emitDriftFX(playerCar, spec, 0.7, 0xf97316); driftBank = 0; driftCombo = 1; }
      if (carHp <= 0) triggerWrecked();
    }
    if (carHp < 40 && settings.particles && Math.random() < 0.35) emitDriftFX(playerCar, spec, 0.25, 0x334155);
    if (playerCar.drifting) {
      driftBank += (playerCar.driftAngle * 2.2 + playerCar.speed * 1.4) * dt * 2.8;
      driftCombo = Math.min(5, driftCombo + dt * 0.45); driftGrace = 0.85;
      emitDriftFX(playerCar, spec, Math.min(1, playerCar.driftAngle / 42));
    } else if (driftBank > 0) {
      driftGrace -= dt;
      if (driftGrace <= 0) { score += driftBank * driftCombo; if (score > settings.bestScore) { settings.bestScore = Math.floor(score); persist(); } driftBank = 0; driftCombo = 1; }
    }
    if (playerCar.nitroActive && settings.particles) emitDriftFX(playerCar, spec, 0.35);
    if (settings.police) {
      const targetWanted = Math.min(5, Math.floor((score + driftBank) / 1500) + (playerCar.speed > 56 ? 1 : 0));
      if (targetWanted > wantedLevel) wantedLevel = targetWanted;
      if (wantedLevel >= 3 && policeUnits.length < 3) spawnPoliceUnit(260, -260);
      if (wantedLevel >= 5 && policeUnits.length < 4) spawnPoliceUnit(-260, -260);
    } else wantedLevel = 0;
    const sirenLevel = settings.police ? updatePolice(dt) : 0;
    updateEffects(dt);
    sound.update(dt, { speedNorm: Math.min(1, playerCar.speed / 72), driftIntensity: playerCar.drifting ? Math.min(1, playerCar.driftAngle / 40) : 0, nitroActive: playerCar.nitroActive, sirenLevel, active: true });
    updateHud(); drawMinimap();
  } else { sound.update(dt, { active: false }); if (currentWorld?.rain) updateEffects(dt); }
  updateCamera(dt); renderer.render(scene, camera);
}

function renderSwatches(containerId, key) {
  const wrap = document.getElementById(containerId); if (!wrap) return; wrap.innerHTML = "";
  for (const hex of TUNE_COLORS) {
    const btn = document.createElement("button"); btn.type = "button";
    btn.className = `swatch-btn ${settings.tuning[key] === hex ? "active" : ""}`;
    btn.style.background = `#${hex.toString(16).padStart(6, "0")}`;
    btn.addEventListener("click", () => { settings.tuning[key] = settings.tuning[key] === hex ? null : hex; persist(); renderSwatches(containerId, key); loadSession(); });
    wrap.appendChild(btn);
  }
}

function renderMenus() {
  const carGrid = document.getElementById("carGrid"); carGrid.innerHTML = "";
  for (const c of CARS) {
    const el = document.createElement("button"); el.type = "button"; el.className = `choice-card ${settings.carId === c.id ? "selected" : ""}`;
    el.innerHTML = `<div class="choice-head"><span class="choice-title">${c.name}</span><span class="color-dot" style="background:#${c.color.toString(16).padStart(6, "0")}"></span></div><div class="choice-desc">${c.classLabel} — ${c.desc}</div>`;
    el.addEventListener("click", () => { settings.carId = c.id; persist(); renderMenus(); loadSession(); }); carGrid.appendChild(el);
  }
  const mapGrid = document.getElementById("mapGrid"); mapGrid.innerHTML = "";
  for (const m of MAPS) {
    const el = document.createElement("button"); el.type = "button"; el.className = `choice-card ${settings.mapId === m.id ? "selected" : ""}`;
    el.innerHTML = `<div class="choice-title">${m.name}</div><div class="choice-desc" style="margin-top:4px">${m.desc}</div>`;
    el.addEventListener("click", () => { settings.mapId = m.id; persist(); renderMenus(); loadSession(); }); mapGrid.appendChild(el);
  }
  const weatherGrid = document.getElementById("weatherGrid"); weatherGrid.innerHTML = "";
  for (const w of WEATHERS) {
    const el = document.createElement("button"); el.type = "button"; el.className = `choice-card ${settings.weatherId === w.id ? "selected" : ""}`;
    el.innerHTML = `<div class="choice-title">${w.name}</div><div class="choice-desc" style="margin-top:4px">${w.desc}</div>`;
    el.addEventListener("click", () => { settings.weatherId = w.id; persist(); renderMenus(); loadSession(); }); weatherGrid.appendChild(el);
  }
  renderSwatches("tuneBodyColor", "bodyColor"); renderSwatches("tuneRimColor", "rimColor"); renderSwatches("tuneNeonColor", "neonColor");
  document.getElementById("tuneSpoiler").value = settings.tuning.spoiler; document.getElementById("tuneTint").value = settings.tuning.tint;
  document.getElementById("tuneEngine").value = settings.tuning.engineStage; document.getElementById("tuneEngineVal").textContent = `Stage ${settings.tuning.engineStage}`;
  document.getElementById("tuneSusp").value = settings.tuning.suspStage; document.getElementById("tuneSuspVal").textContent = `Stage ${settings.tuning.suspStage}`;
  document.getElementById("summaryCar").textContent = getCarSpec().name; document.getElementById("summaryMap").textContent = getMapSpec().name;
  document.getElementById("summaryWeather").textContent = getWeatherSpec().name; document.getElementById("summaryBest").textContent = Math.floor(settings.bestScore).toLocaleString("ru-RU");
  document.getElementById("optQuality").value = settings.quality; document.getElementById("optPolice").checked = settings.police;
  document.getElementById("optSound").checked = settings.sound; document.getElementById("optVolume").value = settings.volume;
  document.getElementById("optVolumeVal").textContent = `${settings.volume}%`; document.getElementById("optAssist").checked = settings.assist;
  document.getElementById("optParticles").checked = settings.particles; document.getElementById("optCamera").value = settings.cameraMode;
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active"); document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
  });
});

document.getElementById("tuneSpoiler").addEventListener("change", (e) => { settings.tuning.spoiler = e.target.value; persist(); loadSession(); });
document.getElementById("tuneTint").addEventListener("change", (e) => { settings.tuning.tint = e.target.value; persist(); loadSession(); });
document.getElementById("tuneEngine").addEventListener("input", (e) => { settings.tuning.engineStage = Number(e.target.value); document.getElementById("tuneEngineVal").textContent = `Stage ${settings.tuning.engineStage}`; persist(); });
document.getElementById("tuneSusp").addEventListener("input", (e) => { settings.tuning.suspStage = Number(e.target.value); document.getElementById("tuneSuspVal").textContent = `Stage ${settings.tuning.suspStage}`; persist(); });
document.getElementById("optQuality").addEventListener("change", (e) => { settings.quality = e.target.value; persist(); applyGraphicsQuality(); loadSession(); });
document.getElementById("optPolice").addEventListener("change", (e) => { settings.police = e.target.checked; persist(); });
document.getElementById("optSound").addEventListener("change", (e) => { settings.sound = e.target.checked; persist(); sound.setSettings(settings.sound, settings.volume / 100); });
document.getElementById("optVolume").addEventListener("input", (e) => { settings.volume = parseInt(e.target.value, 10); document.getElementById("optVolumeVal").textContent = `${settings.volume}%`; persist(); sound.setSettings(settings.sound, settings.volume / 100); });
document.getElementById("optAssist").addEventListener("change", (e) => { settings.assist = e.target.checked; persist(); });
document.getElementById("optParticles").addEventListener("change", (e) => { settings.particles = e.target.checked; persist(); });
document.getElementById("optCamera").addEventListener("change", (e) => { settings.cameraMode = e.target.value; cameraMode = e.target.value; persist(); });

function startGame() {
  sound.init(); sound.setSettings(settings.sound, settings.volume / 100);
  menuOverlay.classList.remove("visible"); pauseOverlay.classList.remove("visible"); hud.classList.remove("hidden"); hpHud.classList.remove("hidden");
  loadSession(); gameState = "playing";
}

function togglePause() {
  if (gameState === "playing") {
    gameState = "paused";
    document.getElementById("modalTitle").textContent = "ПАУЗА"; document.getElementById("modalText").textContent = "Сессия приостановлена.";
    document.getElementById("modalScore").textContent = Math.floor(score).toLocaleString("ru-RU"); document.getElementById("modalBest").textContent = Math.floor(settings.bestScore).toLocaleString("ru-RU");
    document.getElementById("resumeBtn").style.display = "inline-block"; pauseOverlay.classList.add("visible");
  } else if (gameState === "paused") { gameState = "playing"; pauseOverlay.classList.remove("visible"); }
}

document.getElementById("playBtn").addEventListener("click", startGame);
document.getElementById("pauseBtn").addEventListener("click", togglePause);
document.getElementById("camBtn").addEventListener("click", cycleCamera);
document.getElementById("resetBtn").addEventListener("click", respawnPlayer);
document.getElementById("resumeBtn").addEventListener("click", togglePause);
document.getElementById("restartBtn").addEventListener("click", startGame);
document.getElementById("toMenuBtn").addEventListener("click", () => { pauseOverlay.classList.remove("visible"); hud.classList.add("hidden"); hpHud.classList.add("hidden"); menuOverlay.classList.add("visible"); gameState = "menu"; renderMenus(); });

window.addEventListener("resize", () => { camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); renderer.setSize(window.innerWidth, window.innerHeight); });

hpHud.classList.add("hidden");
renderMenus(); loadSession(); requestAnimationFrame(loop);
