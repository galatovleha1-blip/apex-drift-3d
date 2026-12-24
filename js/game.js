import * as THREE from "three";
import { SoundEngine } from "./audio.js";
import { CARS, MAPS, WEATHERS } from "./data.js";
import { createCarState, stepCarPhysics } from "./physics.js";
import { buildWorld } from "./world.js";

// --- DOM refs ---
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

// --- State & Storage ---
const STORAGE_KEY = "apex_drift_3d_v2";
const TUNE_COLORS = [
  0xff2e54, 0x38bdf8, 0xa855f7, 0x22d3ee,
  0xf59e0b, 0x10b981, 0xf8fafc, 0x1e293b, 0xef4444, 0xfacc15,
];

const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
})();

const settings = {
  carId: saved.carId || "silvia",
  mapId: saved.mapId || "city",
  weatherId: saved.weatherId || "rain",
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
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {}
}

// --- Three.js Setup ---
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.setSize(window.innerWidth, window.innerHeight);

function applyGraphicsQuality() {
  const q = settings.quality;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q === "high" ? 2 : q === "medium" ? 1.5 : 1));
  renderer.shadowMap.enabled = q !== "low";
  renderer.shadowMap.type = q === "high" ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
}
applyGraphicsQuality();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.15, 420);
const sound = new SoundEngine();

let currentWorld = null;
let playerMesh = null;
let playerCar = createCarState(0, 0, 0);
let policeUnits = [];
let smokeParticles = [];
let skidMarks = [];
let gameState = "menu";
let score = 0;
let driftBank = 0;
let driftCombo = 1;
let driftGrace = 0;
let wantedLevel = 0;
let bustMeter = 0;
let cameraMode = settings.cameraMode;
let camPos = new THREE.Vector3(0, 8, -15);
let camLook = new THREE.Vector3(0, 1, 0);
let lastTime = performance.now();
let menuOrbit = 0;
let sirenBlink = 0;

// --- Input ---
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
  const throttle =
    (keys.has("KeyW") || keys.has("ArrowUp") || touch.gas ? 1 : 0) -
    (keys.has("KeyS") || keys.has("ArrowDown") || touch.brake ? 1 : 0);
  const steer =
    (keys.has("KeyA") || keys.has("ArrowLeft") || touch.left ? 1 : 0) -
    (keys.has("KeyD") || keys.has("ArrowRight") || touch.right ? 1 : 0);
  return {
    throttle,
    steer,
    handbrake: keys.has("Space") || touch.handbrake,
    nitro: keys.has("ShiftLeft") || keys.has("ShiftRight") || touch.nitro,
  };
}

// --- Cockpit (1st Person Interior) ---
function buildCockpit() {
  const cockpit = new THREE.Group();
  const dashMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7, metalness: 0.2 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.35, metalness: 0.6 });

  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.36, 0.62), dashMat);
  dash.position.set(0, 0.92, 0.62);
  cockpit.add(dash);

  const hood = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.12, 0.28), dashMat);
  hood.position.set(-0.34, 1.12, 0.56);
  cockpit.add(hood);

  const dashCanvas = document.createElement("canvas");
  dashCanvas.width = 256;
  dashCanvas.height = 96;
  const dashCtx = dashCanvas.getContext("2d");
  const dashTex = new THREE.CanvasTexture(dashCanvas);
  const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.16), new THREE.MeshBasicMaterial({ map: dashTex }));
  cluster.position.set(-0.34, 1.01, 0.44);
  cluster.rotation.y = Math.PI;
  cockpit.add(cluster);

  const tvCanvas = document.createElement("canvas");
  tvCanvas.width = 192;
  tvCanvas.height = 112;
  const tvCtx = tvCanvas.getContext("2d");
  const tvTex = new THREE.CanvasTexture(tvCanvas);
  const tvFrame = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.26, 0.04), dashMat);
  tvFrame.position.set(0.08, 1.02, 0.43);
  cockpit.add(tvFrame);
  const tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.2), new THREE.MeshBasicMaterial({ map: tvTex }));
  tvScreen.position.set(0.08, 1.02, 0.408);
  tvScreen.rotation.y = Math.PI;
  cockpit.add(tvScreen);

  const wheelPivot = new THREE.Group();
  wheelPivot.position.set(-0.34, 0.94, 0.24);
  wheelPivot.add(new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.022, 10, 28), dashMat));
  const marker = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.05), trimMat);
  marker.position.set(0, 0.165, 0);
  wheelPivot.add(marker);
  for (let i = 0; i < 3; i++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.15, 0.02), trimMat);
    spoke.rotation.z = (i * Math.PI * 2) / 3 + Math.PI;
    spoke.position.set(Math.sin(spoke.rotation.z) * 0.07, Math.cos(spoke.rotation.z) * -0.07, 0);
    wheelPivot.add(spoke);
  }
  cockpit.add(wheelPivot);

  const hbPivot = new THREE.Group();
  hbPivot.position.set(-0.02, 0.72, 0.16);
  const hbStick = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.34, 8), trimMat);
  hbStick.position.set(0, 0.16, 0);
  hbStick.rotation.x = 0.25;
  hbPivot.add(hbStick);
  cockpit.add(hbPivot);

  cockpit.visible = false;
  return { cockpit, wheelPivot, hbPivot, dashCtx, dashTex, tvCtx, tvTex };
}

// --- Car Mesh Builder ---
function buildCarMesh(spec, isNight, withCockpit = false) {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);

  const w = spec.width;
  const l = spec.length;
  const h = spec.height;
  const halfW = w / 2;
  const halfL = l / 2;

  const paintMat = new THREE.MeshStandardMaterial({
    color: spec.isPolice ? 0xf8fafc : spec.color,
    roughness: spec.isSuv ? 0.38 : 0.18,
    metalness: 0.72,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0b1120, roughness: 0.42, metalness: 0.55 });
  const accentMat = new THREE.MeshStandardMaterial({ color: spec.accent, roughness: 0.28, metalness: 0.65 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: spec.stripeColor ?? spec.accent, roughness: 0.25, metalness: 0.5 });
  const tintOpacity = settings.tuning.tint === "dark" ? 0.96 : settings.tuning.tint === "light" ? 0.55 : 0.82;
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x070d19,
    roughness: 0.06,
    metalness: 0.92,
    transparent: true,
    opacity: tintOpacity,
  });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.14, metalness: 0.95 });

  const baseY = spec.isSuv ? 0.58 : 0.42;
  const chassisH = spec.isSuv ? h * 0.46 : h * 0.44;
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(w, chassisH, l), paintMat);
  chassis.position.y = baseY + chassisH / 2;
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  bodyGroup.add(chassis);

  // Contact shadow under car
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(w * 1.15, l * 1.12),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.03;
  group.add(shadowPlane);

  for (const sx of [-1, 1]) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, l * 0.58), darkMat);
    skirt.position.set(sx * (halfW + 0.05), baseY + 0.07, 0);
    bodyGroup.add(skirt);
  }

  const roofY = baseY + chassisH + (spec.isSuv ? h * 0.44 : h * 0.43);
  const cabinZ = spec.cabinOffsetZ ?? -0.2;
  if (!spec.isSuv) {
    const shape = new THREE.Shape();
    shape.moveTo(-l * 0.34, 0);
    shape.lineTo(l * 0.29, 0);
    shape.lineTo(l * 0.13, h * 0.43);
    shape.lineTo(-l * 0.2, h * 0.43);
    shape.closePath();
    const cabW = w * 0.82;
    const cabGeo = new THREE.ExtrudeGeometry(shape, { depth: cabW, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 2 });
    cabGeo.translate(0, 0, -cabW / 2);
    cabGeo.rotateY(Math.PI / 2);
    const cab = new THREE.Mesh(cabGeo, spec.isPolice ? paintMat : accentMat);
    cab.position.set(0, baseY + chassisH - 0.03, cabinZ);
    cab.castShadow = true;
    bodyGroup.add(cab);

    const glassGeo = new THREE.ExtrudeGeometry(shape, { depth: cabW + 0.05, bevelEnabled: false });
    glassGeo.scale(0.95, 0.82, 1);
    glassGeo.translate(0, 0.04, -(cabW + 0.05) / 2);
    glassGeo.rotateY(Math.PI / 2);
    const glass = new THREE.Mesh(glassGeo, glassMat);
    glass.position.set(0, baseY + chassisH - 0.02, cabinZ);
    bodyGroup.add(glass);
  }

  // Spoilers
  const spoilerZ = -halfL + 0.28;
  if (spec.spoiler === "gt" || spec.spoiler === "rally") {
    const wingY = spec.spoiler === "rally" ? roofY - 0.14 : baseY + chassisH + 0.42;
    const wingW = w + (spec.spoiler === "gt" ? 0.18 : 0.02);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(wingW, 0.07, 0.44), darkMat);
    wing.position.set(0, wingY, spoilerZ);
    wing.castShadow = true;
    bodyGroup.add(wing);
  } else if (spec.spoiler === "ducktail") {
    const lip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, 0.16, 0.22), accentMat);
    lip.position.set(0, baseY + chassisH + 0.08, -halfL + 0.12);
    lip.rotation.x = 0.45;
    bodyGroup.add(lip);
  } else if (spec.spoiler === "blade") {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(w * 1.06, 0.06, 0.28), stripeMat);
    blade.position.set(0, baseY + chassisH + 0.24, -halfL + 0.2);
    bodyGroup.add(blade);
  }

  // Headlights & Taillights
  const headMat = new THREE.MeshBasicMaterial({ color: 0xf0f9ff });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff1e4d });
  for (const sx of [-halfW * 0.7, halfW * 0.7]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.13, 0.08), headMat);
    hl.position.set(sx, baseY + chassisH * 0.66, halfL + 0.02);
    bodyGroup.add(hl);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.14, 0.08), tailMat);
    tl.position.set(sx, baseY + chassisH * 0.66, -halfL - 0.02);
    bodyGroup.add(tl);
  }

  // Nitro flames
  const flames = [];
  const flameMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 });
  for (const ex of [-0.46, 0.46]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.24, 10), chromeMat);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(ex, baseY + 0.08, -halfL - 0.08);
    bodyGroup.add(pipe);

    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.65, 8), flameMat);
    flame.rotation.x = -Math.PI / 2;
    flame.position.set(ex, baseY + 0.08, -halfL - 0.45);
    flame.visible = false;
    bodyGroup.add(flame);
    flames.push(flame);
  }

  // Police lights
  let redBar = null, blueBar = null, redLight = null, blueLight = null;
  if (spec.isPolice) {
    redBar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.28), new THREE.MeshBasicMaterial({ color: 0xff2222 }));
    redBar.position.set(-0.29, roofY + 0.1, cabinZ - 0.05);
    bodyGroup.add(redBar);
    blueBar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.28), new THREE.MeshBasicMaterial({ color: 0x3b82f6 }));
    blueBar.position.set(0.29, roofY + 0.1, cabinZ - 0.05);
    bodyGroup.add(blueBar);
    redLight = new THREE.PointLight(0xff2222, 0, 22);
    redLight.position.set(-0.6, roofY + 0.5, cabinZ);
    bodyGroup.add(redLight);
    blueLight = new THREE.PointLight(0x3b82f6, 0, 22);
    blueLight.position.set(0.6, roofY + 0.5, cabinZ);
    bodyGroup.add(blueLight);
  }

  if (isNight) {
    const glow = new THREE.PointLight(spec.underglow, 9, 10);
    glow.position.set(0, 0.22, 0);
    bodyGroup.add(glow);
    const ugMat = new THREE.MeshBasicMaterial({ color: spec.underglow });
    for (const sx of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, l * 0.62), ugMat);
      strip.position.set(sx * (halfW - 0.14), baseY - 0.04, 0);
      bodyGroup.add(strip);
    }
  }

  // Wheels
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9 });
  const rimMat = new THREE.MeshStandardMaterial({ color: spec.rimColor ?? 0xcbd5e1, metalness: 0.9, roughness: 0.18 });
  const wheels = [];
  const wheelR = spec.isSuv ? 0.46 : 0.38;
  const wheelCoords = [
    [-halfW - 0.04, wheelR, l * 0.31, true, 0.29],
    [halfW + 0.04, wheelR, l * 0.31, true, 0.29],
    [-halfW - 0.05, wheelR, -l * 0.31, false, 0.35],
    [halfW + 0.05, wheelR, -l * 0.31, false, 0.35],
  ];
  for (const [wx, wy, wz, front, tireW] of wheelCoords) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, wy, wz);
    const spinGroup = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, tireW, 18), tireMat);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    spinGroup.add(tire);
    for (let s = 0; s < 5; s++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(tireW + 0.04, wheelR * 0.14, wheelR * 1.18), rimMat);
      spoke.rotation.x = (s * Math.PI) / 5;
      spinGroup.add(spoke);
    }
    pivot.add(spinGroup);
    group.add(pivot);
    wheels.push({ pivot, spinGroup, front });
  }

  let cockpit = null;
  if (withCockpit) {
    cockpit = buildCockpit();
    bodyGroup.add(cockpit.cockpit);
  }

  return { group, bodyGroup, wheels, redBar, blueBar, redLight, blueLight, flames, cockpit };
}

// --- Specs & Session ---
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

function clearEntities() {
  if (currentWorld) scene.remove(currentWorld.worldGroup);
  if (playerMesh) scene.remove(playerMesh.group);
  for (const p of policeUnits) scene.remove(p.mesh.group);
  for (const s of smokeParticles) scene.remove(s.mesh);
  for (const k of skidMarks) scene.remove(k);
  policeUnits = [];
  smokeParticles = [];
  skidMarks = [];
}

function loadSession() {
  clearEntities();
  const mapSpec = getMapSpec();
  const weatherSpec = getWeatherSpec();
  const carSpec = getCarSpec();

  currentWorld = buildWorld(scene, mapSpec, weatherSpec);
  playerMesh = buildCarMesh(carSpec, weatherSpec.night, true);
  scene.add(playerMesh.group);

  playerCar = createCarState(0, -10, 0);
  syncMesh(playerMesh, playerCar, true);

  score = 0;
  driftBank = 0;
  driftCombo = 1;
  driftGrace = 0;
  wantedLevel = 0;
  bustMeter = 0;
  bustBar.classList.add("hidden");

  if (settings.police) {
    spawnPoliceUnit(56, 56);
    spawnPoliceUnit(-56, 56);
  }
  updateHud();
}

function spawnPoliceUnit(x, z) {
  const weatherSpec = getWeatherSpec();
  const pdSpec = { ...CARS.find((c) => c.id === "interceptor"), maxSpeed: 50, accel: 32 };
  const mesh = buildCarMesh(pdSpec, weatherSpec.night, false);
  scene.add(mesh.group);
  const state = createCarState(x, z, Math.random() * Math.PI * 2);
  syncMesh(mesh, state, false);
  policeUnits.push({ mesh, state, spec: pdSpec });
}

function respawnPlayer() {
  playerCar = createCarState(0, -10, 0);
  bustMeter = 0;
  bustBar.classList.add("hidden");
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
    for (const f of carMesh.flames) {
      f.visible = show;
      if (show) f.scale.set(1, flick, 1);
    }
  }
  if (isPlayer && carMesh.cockpit && carMesh.cockpit.cockpit.visible) {
    carMesh.cockpit.wheelPivot.rotation.z = state.steer * 1.15;
    carMesh.cockpit.hbPivot.rotation.x = state.handbrake ? -0.62 : 0;

    const dc = carMesh.cockpit.dashCtx;
    dc.fillStyle = "#060a14";
    dc.fillRect(0, 0, 256, 96);
    dc.fillStyle = "#38bdf8";
    dc.font = "bold 42px sans-serif";
    dc.fillText(`${Math.round(state.speed * 3.8)}`, 18, 52);
    dc.fillStyle = "#94a3b8";
    dc.font = "14px sans-serif";
    dc.fillText("КМ/Ч", 112, 50);
    dc.fillStyle = "#1e293b";
    dc.fillRect(18, 68, 220, 14);
    dc.fillStyle = state.rpm > 0.85 ? "#ef4444" : "#38bdf8";
    dc.fillRect(18, 68, 220 * state.rpm, 14);
    carMesh.cockpit.dashTex.needsUpdate = true;

    const tc = carMesh.cockpit.tvCtx;
    tc.fillStyle = "#0b1120";
    tc.fillRect(0, 0, 192, 112);
    tc.fillStyle = "#a855f7";
    tc.font = "bold 12px sans-serif";
    tc.fillText("APEX FM  •  LIVE", 14, 22);
    const t = performance.now() * 0.008;
    for (let i = 0; i < 10; i++) {
      const barH = 14 + Math.abs(Math.sin(t + i * 0.7)) * 54;
      tc.fillStyle = i % 2 === 0 ? "#38bdf8" : "#ec4899";
      tc.fillRect(16 + i * 16, 96 - barH, 10, barH);
    }
    carMesh.cockpit.tvTex.needsUpdate = true;
  }
}

// --- Smoke & Skid FX ---
function createSmokeTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  g.addColorStop(0, "rgba(248, 250, 252, 0.92)");
  g.addColorStop(0.42, "rgba(226, 232, 240, 0.58)");
  g.addColorStop(0.75, "rgba(203, 213, 225, 0.22)");
  g.addColorStop(1, "rgba(203, 213, 225, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
const smokeTex = createSmokeTexture();
const skidGeo = new THREE.PlaneGeometry(0.32, 0.9);
const skidMat = new THREE.MeshBasicMaterial({ color: 0x0a0d14, transparent: true, opacity: 0.42, depthWrite: false });

function emitDriftFX(state, spec, intensity) {
  if (!settings.particles) return;
  const fX = Math.sin(state.angle);
  const fZ = Math.cos(state.angle);
  const rX = Math.cos(state.angle);
  const rZ = -Math.sin(state.angle);
  const rearOffset = -spec.length * 0.34;
  const sideOffset = spec.width * 0.46;

  for (const side of [-1, 1]) {
    const wx = state.x + fX * rearOffset + rX * side * sideOffset;
    const wz = state.z + fZ * rearOffset + rZ * side * sideOffset;

    if (smokeParticles.length < 210) {
      const mat = new THREE.SpriteMaterial({
        map: smokeTex,
        color: state.nitroActive ? 0xc084fc : 0xf1f5f9,
        transparent: true,
        opacity: Math.min(0.72, 0.32 + intensity * 0.38),
        depthWrite: false,
        rotation: Math.random() * Math.PI * 2,
      });
      const s = new THREE.Sprite(mat);
      const startSize = 1.0 + intensity * 0.9;
      s.scale.set(startSize, startSize, 1);
      s.position.set(wx + (Math.random() - 0.5) * 0.25, 0.32, wz + (Math.random() - 0.5) * 0.25);
      scene.add(s);
      smokeParticles.push({
        mesh: s,
        life: 0.95 + Math.random() * 0.45,
        maxLife: 1.4,
        vx: -state.vx * 0.08 + (Math.random() - 0.5) * 1.4,
        vz: -state.vz * 0.08 + (Math.random() - 0.5) * 1.4,
        vy: 0.75 + Math.random() * 1.15,
        rotSpeed: (Math.random() - 0.5) * 1.2,
      });
    }

    if (skidMarks.length > 320) scene.remove(skidMarks.shift());
    const mark = new THREE.Mesh(skidGeo, skidMat);
    mark.rotation.x = -Math.PI / 2;
    mark.rotation.z = -state.angle;
    mark.position.set(wx, 0.055, wz);
    scene.add(mark);
    skidMarks.push(mark);
  }
}

function updateEffects(dt) {
  for (let i = smokeParticles.length - 1; i >= 0; i--) {
    const p = smokeParticles[i];
    p.life -= dt;
    if (p.life <= 0) {
      scene.remove(p.mesh);
      p.mesh.material.dispose();
      smokeParticles.splice(i, 1);
    } else {
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      const grow = 1 + dt * 2.4;
      p.mesh.scale.x *= grow;
      p.mesh.scale.y *= grow;
      p.mesh.material.rotation += p.rotSpeed * dt;
      p.mesh.material.opacity = Math.max(0, (p.life / p.maxLife) * 0.72);
    }
  }
  if (currentWorld?.rain) {
    const pos = currentWorld.rain.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let y = pos.getY(i) - dt * 38;
      if (y < 0) {
        y = 48;
        pos.setX(i, playerCar.x + (Math.random() - 0.5) * 140);
        pos.setZ(i, playerCar.z + (Math.random() - 0.5) * 140);
      }
      pos.setY(i, y);
    }
    pos.needsUpdate = true;
  }
}

// --- Police AI ---
function updatePolice(dt) {
  let closestDist = 999;
  const weather = getWeatherSpec();

  for (const unit of policeUnits) {
    const dx = playerCar.x - unit.state.x;
    const dz = playerCar.z - unit.state.z;
    const dist = Math.hypot(dx, dz);
    closestDist = Math.min(closestDist, dist);

    const chase = wantedLevel >= 1;
    let targetAngle = Math.atan2(dx, dz);
    if (!chase) targetAngle = unit.state.angle + Math.sin(performance.now() * 0.0007 + unit.state.x * 0.02) * 0.5;

    let angleDiff = targetAngle - unit.state.angle;
    while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
    while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;

    const aiInput = {
      throttle: chase ? (dist > 8 ? 0.96 : 0.45) : 0.35,
      steer: Math.max(-1, Math.min(1, angleDiff * 1.9)),
      handbrake: false,
      nitro: chase && dist > 38 && wantedLevel >= 3,
    };

    stepCarPhysics(unit.state, aiInput, unit.spec, weather, true, currentWorld.colliders, currentWorld.halfBound, dt);
    syncMesh(unit.mesh, unit.state, false);

    if (unit.mesh.redBar && unit.mesh.blueBar) {
      const flip = Math.sin(sirenBlink * 14) > 0;
      unit.mesh.redBar.material.color.setHex(flip ? 0xff2222 : 0x3b0a0a);
      unit.mesh.blueBar.material.color.setHex(flip ? 0x0a1c3b : 0x3b82f6);
      if (unit.mesh.redLight && unit.mesh.blueLight) {
        unit.mesh.redLight.intensity = flip ? 28 : 0;
        unit.mesh.blueLight.intensity = flip ? 0 : 28;
      }
    }

    if (dist < 3.6) {
      const nx = dx / (dist || 1);
      const nz = dz / (dist || 1);
      playerCar.vx += nx * 8;
      playerCar.vz += nz * 8;
      unit.state.vx -= nx * 6;
      unit.state.vz -= nz * 6;
      sound.playCrash(0.5);
    }
  }

  if (wantedLevel >= 1 && closestDist < 7.5 && playerCar.speed < 12) {
    bustMeter = Math.min(100, bustMeter + dt * 42);
    bustBar.classList.remove("hidden");
    bustFill.style.width = `${bustMeter}%`;
    if (bustMeter >= 100) triggerBusted();
  } else {
    bustMeter = Math.max(0, bustMeter - dt * 28);
    if (bustMeter <= 0.5) bustBar.classList.add("hidden");
    else bustFill.style.width = `${bustMeter}%`;
  }

  return wantedLevel >= 1 ? Math.max(0, 1 - closestDist / 90) : 0;
}

function triggerBusted() {
  gameState = "busted";
  bustBar.classList.add("hidden");
  document.getElementById("modalTitle").textContent = "ЗАДЕРЖАН!";
  document.getElementById("modalText").textContent = "Полиция заблокировала машину. Попробуйте уйти в дрифт или нажать нитро!";
  document.getElementById("modalScore").textContent = Math.floor(score).toLocaleString("ru-RU");
  document.getElementById("modalBest").textContent = Math.floor(settings.bestScore).toLocaleString("ru-RU");
  document.getElementById("resumeBtn").style.display = "none";
  pauseOverlay.classList.add("visible");
  sound.update(0, { active: false });
}

// --- Camera ---
function cycleCamera() {
  const order = ["chase", "cockpit", "hood", "top"];
  cameraMode = order[(order.indexOf(cameraMode) + 1) % order.length];
  settings.cameraMode = cameraMode;
  persist();
}

function updateCamera(dt) {
  const fX = Math.sin(playerCar.angle);
  const fZ = Math.cos(playerCar.angle);

  if (gameState === "menu") {
    if (playerMesh?.cockpit) playerMesh.cockpit.cockpit.visible = false;
    menuOrbit += dt * 0.25;
    camera.position.set(playerCar.x + Math.sin(menuOrbit) * 14, 5.8, playerCar.z + Math.cos(menuOrbit) * 14);
    camera.lookAt(playerCar.x, 1.0, playerCar.z);
    return;
  }

  const desiredFov = (cameraMode === "cockpit" ? 72 : 62) + Math.min(16, playerCar.speed * 0.2) + (playerCar.nitroActive ? 8 : 0);
  camera.fov += (desiredFov - camera.fov) * Math.min(1, dt * 6);
  camera.updateProjectionMatrix();

  if (cameraMode === "cockpit") {
    if (playerMesh?.cockpit) playerMesh.cockpit.cockpit.visible = true;
    const rX = Math.cos(playerCar.angle);
    const rZ = -Math.sin(playerCar.angle);
    camera.position.set(playerCar.x - rX * 0.34 - fX * 0.05, 1.28, playerCar.z - rZ * 0.34 - fZ * 0.05);
    camera.lookAt(playerCar.x - rX * 0.34 + fX * 22, 1.12, playerCar.z - rZ * 0.34 + fZ * 22);
    return;
  }
  if (playerMesh?.cockpit) playerMesh.cockpit.cockpit.visible = false;

  if (cameraMode === "hood") {
    camera.position.set(playerCar.x + fX * 1.1, 1.55, playerCar.z + fZ * 1.1);
    camera.lookAt(playerCar.x + fX * 24, 1.0, playerCar.z + fZ * 24);
  } else if (cameraMode === "top") {
    const desired = new THREE.Vector3(playerCar.x, 42, playerCar.z - 16);
    camPos.lerp(desired, Math.min(1, dt * 6));
    camera.position.copy(camPos);
    camera.lookAt(playerCar.x, 0, playerCar.z);
  } else {
    const desiredPos = new THREE.Vector3(
      playerCar.x - fX * (10.5 + playerCar.speed * 0.045),
      4.4 + (playerCar.drifting ? 0.5 : 0),
      playerCar.z - fZ * (10.5 + playerCar.speed * 0.045)
    );
    const desiredLook = new THREE.Vector3(playerCar.x + fX * 5.5, 1.25, playerCar.z + fZ * 5.5);
    camPos.lerp(desiredPos, Math.min(1, dt * 6.5));
    camLook.lerp(desiredLook, Math.min(1, dt * 9));
    camera.position.copy(camPos);
    camera.lookAt(camLook);
  }
}

// --- Minimap & HUD ---
function drawMinimap() {
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  const half = currentWorld ? currentWorld.halfBound : 130;
  const scale = w / (half * 2);
  const toX = (x) => w / 2 + x * scale;
  const toY = (z) => h / 2 - z * scale;

  miniCtx.fillStyle = "rgba(8, 12, 22, 0.9)";
  miniCtx.fillRect(0, 0, w, h);
  miniCtx.strokeStyle = "rgba(148, 163, 184, 0.25)";
  miniCtx.lineWidth = 5;
  for (const r of [-84, -28, 28, 84]) {
    miniCtx.beginPath(); miniCtx.moveTo(0, toY(r)); miniCtx.lineTo(w, toY(r)); miniCtx.stroke();
    miniCtx.beginPath(); miniCtx.moveTo(toX(r), 0); miniCtx.lineTo(toX(r), h); miniCtx.stroke();
  }
  if (currentWorld) {
    miniCtx.fillStyle = "rgba(100, 116, 139, 0.55)";
    for (const c of currentWorld.colliders) {
      if (c.w < 4) continue;
      miniCtx.fillRect(toX(c.minX), toY(c.maxZ), c.w * scale, c.d * scale);
    }
  }
  for (const p of policeUnits) {
    miniCtx.fillStyle = Math.sin(sirenBlink * 14) > 0 ? "#ef4444" : "#3b82f6";
    miniCtx.beginPath(); miniCtx.arc(toX(p.state.x), toY(p.state.z), 3.5, 0, Math.PI * 2); miniCtx.fill();
  }
  miniCtx.fillStyle = "#38bdf8";
  miniCtx.beginPath(); miniCtx.arc(toX(playerCar.x), toY(playerCar.z), 4.5, 0, Math.PI * 2); miniCtx.fill();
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
  if (driftBank > 10) {
    driftBanner.classList.add("active");
    driftAngleEl.textContent = `${Math.round(playerCar.driftAngle)}°`;
    driftCurrentEl.textContent = `+${Math.floor(driftBank).toLocaleString("ru-RU")}`;
    driftComboEl.textContent = `x${driftCombo.toFixed(1)}`;
  } else {
    driftBanner.classList.remove("active");
  }
  wantedStarsEl.textContent = settings.police ? "★".repeat(wantedLevel) + "☆".repeat(5 - wantedLevel) : "OFF";
  policeStatusEl.textContent = !settings.police ? "Отключена" : wantedLevel === 0 ? "Патруль" : "ПОГОНЯ!";
}

// --- Main Loop ---
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  sirenBlink += dt;

  if (gameState === "playing") {
    const spec = getCarSpec();
    const weather = getWeatherSpec();
    const input = readInput();
    const hit = stepCarPhysics(playerCar, input, spec, weather, settings.assist, currentWorld.colliders, currentWorld.halfBound, dt);
    syncMesh(playerMesh, playerCar, true);

    if (hit > 0.25) {
      sound.playCrash(hit);
      if (hit > 0.55) { driftBank = 0; driftCombo = 1; }
    }

    if (playerCar.drifting) {
      driftBank += (playerCar.driftAngle * 2.2 + playerCar.speed * 1.4) * dt * 2.8;
      driftCombo = Math.min(5, driftCombo + dt * 0.45);
      driftGrace = 0.85;
      emitDriftFX(playerCar, spec, Math.min(1, playerCar.driftAngle / 42));
    } else if (driftBank > 0) {
      driftGrace -= dt;
      if (driftGrace <= 0) {
        score += driftBank * driftCombo;
        if (score > settings.bestScore) { settings.bestScore = Math.floor(score); persist(); }
        driftBank = 0; driftCombo = 1;
      }
    }

    if (playerCar.nitroActive && settings.particles) emitDriftFX(playerCar, spec, 0.35);

    if (settings.police) {
      const targetWanted = Math.min(5, Math.floor((score + driftBank) / 1500) + (playerCar.speed > 52 ? 1 : 0));
      if (targetWanted > wantedLevel) wantedLevel = targetWanted;
      if (wantedLevel >= 3 && policeUnits.length < 3) spawnPoliceUnit(84, -84);
      if (wantedLevel >= 5 && policeUnits.length < 4) spawnPoliceUnit(-84, -84);
    } else {
      wantedLevel = 0;
    }

    const sirenLevel = settings.police ? updatePolice(dt) : 0;
    updateEffects(dt);
    sound.update(dt, {
      speedNorm: Math.min(1, playerCar.speed / 65),
      driftIntensity: playerCar.drifting ? Math.min(1, playerCar.driftAngle / 40) : 0,
      nitroActive: playerCar.nitroActive,
      sirenLevel,
      active: true,
    });

    updateHud();
    drawMinimap();
  } else {
    sound.update(dt, { active: false });
    if (currentWorld?.rain) updateEffects(dt);
  }

  updateCamera(dt);
  renderer.render(scene, camera);
}

// --- Menus & Tuning UI ---
function renderSwatches(containerId, key) {
  const wrap = document.getElementById(containerId);
  if (!wrap) return;
  wrap.innerHTML = "";
  for (const hex of TUNE_COLORS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `swatch-btn ${settings.tuning[key] === hex ? "active" : ""}`;
    btn.style.background = `#${hex.toString(16).padStart(6, "0")}`;
    btn.addEventListener("click", () => {
      settings.tuning[key] = settings.tuning[key] === hex ? null : hex;
      persist();
      renderSwatches(containerId, key);
      loadSession();
    });
    wrap.appendChild(btn);
  }
}

function renderMenus() {
  const carGrid = document.getElementById("carGrid");
  carGrid.innerHTML = "";
  for (const c of CARS) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `choice-card ${settings.carId === c.id ? "selected" : ""}`;
    const hex = `#${c.color.toString(16).padStart(6, "0")}`;
    el.innerHTML = `
      <div class="choice-head"><span class="choice-title">${c.name}</span><span class="color-dot" style="background:${hex}"></span></div>
      <div class="choice-desc">${c.classLabel} — ${c.desc}</div>
    `;
    el.addEventListener("click", () => { settings.carId = c.id; persist(); renderMenus(); loadSession(); });
    carGrid.appendChild(el);
  }

  const mapGrid = document.getElementById("mapGrid");
  mapGrid.innerHTML = "";
  for (const m of MAPS) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `choice-card ${settings.mapId === m.id ? "selected" : ""}`;
    el.innerHTML = `<div class="choice-title">${m.name}</div><div class="choice-desc" style="margin-top:4px">${m.desc}</div>`;
    el.addEventListener("click", () => { settings.mapId = m.id; persist(); renderMenus(); loadSession(); });
    mapGrid.appendChild(el);
  }

  const weatherGrid = document.getElementById("weatherGrid");
  weatherGrid.innerHTML = "";
  for (const w of WEATHERS) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `choice-card ${settings.weatherId === w.id ? "selected" : ""}`;
    el.innerHTML = `<div class="choice-title">${w.name}</div><div class="choice-desc" style="margin-top:4px">${w.desc}</div>`;
    el.addEventListener("click", () => { settings.weatherId = w.id; persist(); renderMenus(); loadSession(); });
    weatherGrid.appendChild(el);
  }

  renderSwatches("tuneBodyColor", "bodyColor");
  renderSwatches("tuneRimColor", "rimColor");
  renderSwatches("tuneNeonColor", "neonColor");

  document.getElementById("tuneSpoiler").value = settings.tuning.spoiler;
  document.getElementById("tuneTint").value = settings.tuning.tint;
  document.getElementById("tuneEngine").value = settings.tuning.engineStage;
  document.getElementById("tuneEngineVal").textContent = `Stage ${settings.tuning.engineStage}`;
  document.getElementById("tuneSusp").value = settings.tuning.suspStage;
  document.getElementById("tuneSuspVal").textContent = `Stage ${settings.tuning.suspStage}`;

  document.getElementById("summaryCar").textContent = getCarSpec().name;
  document.getElementById("summaryMap").textContent = getMapSpec().name;
  document.getElementById("summaryWeather").textContent = getWeatherSpec().name;
  document.getElementById("summaryBest").textContent = Math.floor(settings.bestScore).toLocaleString("ru-RU");

  document.getElementById("optQuality").value = settings.quality;
  document.getElementById("optPolice").checked = settings.police;
  document.getElementById("optSound").checked = settings.sound;
  document.getElementById("optVolume").value = settings.volume;
  document.getElementById("optVolumeVal").textContent = `${settings.volume}%`;
  document.getElementById("optAssist").checked = settings.assist;
  document.getElementById("optParticles").checked = settings.particles;
  document.getElementById("optCamera").value = settings.cameraMode;
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
  });
});

document.getElementById("tuneSpoiler").addEventListener("change", (e) => { settings.tuning.spoiler = e.target.value; persist(); loadSession(); });
document.getElementById("tuneTint").addEventListener("change", (e) => { settings.tuning.tint = e.target.value; persist(); loadSession(); });
document.getElementById("tuneEngine").addEventListener("input", (e) => {
  settings.tuning.engineStage = Number(e.target.value);
  document.getElementById("tuneEngineVal").textContent = `Stage ${settings.tuning.engineStage}`;
  persist();
});
document.getElementById("tuneSusp").addEventListener("input", (e) => {
  settings.tuning.suspStage = Number(e.target.value);
  document.getElementById("tuneSuspVal").textContent = `Stage ${settings.tuning.suspStage}`;
  persist();
});
document.getElementById("optQuality").addEventListener("change", (e) => { settings.quality = e.target.value; persist(); applyGraphicsQuality(); loadSession(); });
document.getElementById("optPolice").addEventListener("change", (e) => { settings.police = e.target.checked; persist(); loadSession(); });
document.getElementById("optSound").addEventListener("change", (e) => { settings.sound = e.target.checked; persist(); sound.setSettings(settings.sound, settings.volume / 100); });
document.getElementById("optVolume").addEventListener("input", (e) => {
  settings.volume = parseInt(e.target.value, 10);
  document.getElementById("optVolumeVal").textContent = `${settings.volume}%`;
  persist(); sound.setSettings(settings.sound, settings.volume / 100);
});
document.getElementById("optAssist").addEventListener("change", (e) => { settings.assist = e.target.checked; persist(); });
document.getElementById("optParticles").addEventListener("change", (e) => { settings.particles = e.target.checked; persist(); });
document.getElementById("optCamera").addEventListener("change", (e) => { settings.cameraMode = e.target.value; cameraMode = e.target.value; persist(); });

function startGame() {
  sound.init();
  sound.setSettings(settings.sound, settings.volume / 100);
  menuOverlay.classList.remove("visible");
  pauseOverlay.classList.remove("visible");
  hud.classList.remove("hidden");
  loadSession();
  gameState = "playing";
}

function togglePause() {
  if (gameState === "playing") {
    gameState = "paused";
    document.getElementById("modalTitle").textContent = "ПАУЗА";
    document.getElementById("modalText").textContent = "Вы можете продолжить заезд или вернуться в главное меню.";
    document.getElementById("modalScore").textContent = Math.floor(score).toLocaleString("ru-RU");
    document.getElementById("modalBest").textContent = Math.floor(settings.bestScore).toLocaleString("ru-RU");
    document.getElementById("resumeBtn").style.display = "inline-block";
    pauseOverlay.classList.add("visible");
  } else if (gameState === "paused") {
    gameState = "playing";
    pauseOverlay.classList.remove("visible");
  }
}

document.getElementById("playBtn").addEventListener("click", startGame);
document.getElementById("pauseBtn").addEventListener("click", togglePause);
document.getElementById("camBtn").addEventListener("click", cycleCamera);
document.getElementById("resetBtn").addEventListener("click", respawnPlayer);
document.getElementById("resumeBtn").addEventListener("click", togglePause);
document.getElementById("restartBtn").addEventListener("click", startGame);
document.getElementById("toMenuBtn").addEventListener("click", () => {
  pauseOverlay.classList.remove("visible");
  hud.classList.add("hidden");
  menuOverlay.classList.add("visible");
  gameState = "menu";
  renderMenus();
});

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

renderMenus();
loadSession();
requestAnimationFrame(loop);
