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
const STORAGE_KEY = "apex_drift_3d_v1";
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
  bestScore: saved.bestScore || 0,
};

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {}
}

// --- Three.js Setup ---
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.2, 420);

const sound = new SoundEngine();

let currentWorld = null;
let playerMesh = null;
let playerCar = createCarState(0, 0, 0);
let policeUnits = [];
let smokeParticles = [];
let skidMarks = [];
let gameState = "menu"; // menu | playing | paused | busted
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
  if (e.code === "Escape" && (gameState === "playing" || gameState === "paused")) {
    togglePause();
  } else if (e.code === "KeyC" && gameState === "playing") {
    cycleCamera();
  } else if (e.code === "KeyR" && gameState === "playing") {
    respawnPlayer();
  }
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
    e.preventDefault();
  }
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

// --- Detailed Multi-Part Car Mesh Builder ---
function buildCarMesh(spec, isNight) {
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
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x0b1120,
    roughness: 0.42,
    metalness: 0.55,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: spec.accent,
    roughness: 0.28,
    metalness: 0.65,
  });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: spec.stripeColor ?? spec.accent,
    roughness: 0.25,
    metalness: 0.5,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x070d19,
    roughness: 0.06,
    metalness: 0.92,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.14,
    metalness: 0.95,
  });

  // Lower main chassis
  const baseY = spec.isSuv ? 0.58 : 0.42;
  const chassisH = spec.isSuv ? h * 0.46 : h * 0.44;
  const chassis = new THREE.Mesh(
    new THREE.BoxGeometry(w, chassisH, l),
    paintMat
  );
  chassis.position.y = baseY + chassisH / 2;
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  bodyGroup.add(chassis);

  // Police two-tone black nose & tail
  if (spec.isPolice) {
    const frontClip = new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, chassisH + 0.01, l * 0.31), darkMat);
    frontClip.position.set(0, baseY + chassisH / 2, halfL - l * 0.155);
    bodyGroup.add(frontClip);
    const rearClip = new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, chassisH + 0.01, l * 0.28), darkMat);
    rearClip.position.set(0, baseY + chassisH / 2, -halfL + l * 0.14);
    bodyGroup.add(rearClip);
    // Side blue badge stripe
    for (const sx of [-1, 1]) {
      const sideBadge = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, l * 0.38), stripeMat);
      sideBadge.position.set(sx * (halfW + 0.015), baseY + chassisH * 0.55, 0.02);
      bodyGroup.add(sideBadge);
    }
  } else {
    // Racing stripe(s) along hood/trunk
    const stripeW = spec.style === "muscle" ? 0.24 : 0.18;
    const offsets = spec.style === "muscle" ? [-0.2, 0.2] : [0];
    for (const ox of offsets) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(stripeW, 0.025, l - 0.12), stripeMat);
      stripe.position.set(ox, baseY + chassisH + 0.008, 0);
      bodyGroup.add(stripe);
    }
  }

  // Widebody fender flares & side skirts
  for (const sx of [-1, 1]) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, l * 0.58), darkMat);
    skirt.position.set(sx * (halfW + 0.05), baseY + 0.07, 0);
    bodyGroup.add(skirt);

    for (const fz of [l * 0.31, -l * 0.31]) {
      const flare = new THREE.Mesh(new THREE.BoxGeometry(0.12, chassisH * 0.58, 0.98), spec.isSuv ? darkMat : paintMat);
      flare.position.set(sx * (halfW + 0.045), baseY + 0.24, fz);
      flare.castShadow = true;
      bodyGroup.add(flare);
    }
  }

  // Front aero splitter & intake grille
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, 0.08, 0.42), darkMat);
  splitter.position.set(0, baseY - 0.02, halfL + 0.08);
  bodyGroup.add(splitter);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(w * 0.56, chassisH * 0.36, 0.08), darkMat);
  grille.position.set(0, baseY + chassisH * 0.34, halfL + 0.01);
  bodyGroup.add(grille);

  // Rear diffuser with fins
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(w * 0.94, 0.18, 0.26), darkMat);
  diffuser.position.set(0, baseY + 0.08, -halfL - 0.05);
  bodyGroup.add(diffuser);
  for (const fx of [-0.45, -0.15, 0.15, 0.45]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.22), accentMat);
    fin.position.set(fx, baseY + 0.08, -halfL - 0.12);
    bodyGroup.add(fin);
  }

  // Sculpted Cabin (extruded profile for sleek coupe, boxy for SUV)
  const roofY = baseY + chassisH + (spec.isSuv ? h * 0.44 : h * 0.43);
  const cabinZ = spec.cabinOffsetZ ?? -0.2;
  if (spec.isSuv) {
    const cab = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, h * 0.45, l * 0.62), paintMat);
    cab.position.set(0, baseY + chassisH + h * 0.225, -0.35);
    cab.castShadow = true;
    bodyGroup.add(cab);
    const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(w * 0.92, h * 0.28, l * 0.52), glassMat);
    sideGlass.position.set(0, baseY + chassisH + h * 0.26, -0.35);
    bodyGroup.add(sideGlass);
    // Roof rack
    for (const rx of [-0.66, 0.66]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, l * 0.5), chromeMat);
      rail.position.set(rx, roofY + 0.06, -0.35);
      bodyGroup.add(rail);
    }
    // Rear spare wheel
    const spare = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.26, 14), darkMat);
    spare.rotation.x = Math.PI / 2;
    spare.position.set(0, baseY + chassisH + 0.05, -halfL - 0.14);
    bodyGroup.add(spare);
    // Bullbar
    const bull = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, 0.42, 0.14), chromeMat);
    bull.position.set(0, baseY + chassisH * 0.55, halfL + 0.18);
    bodyGroup.add(bull);
  } else {
    const shape = new THREE.Shape();
    const frontLen = l * 0.29;
    const rearLen = -l * 0.34;
    const cabH = h * 0.43;
    shape.moveTo(rearLen, 0);
    shape.lineTo(frontLen, 0);
    shape.lineTo(frontLen * 0.46, cabH);
    shape.lineTo(rearLen * 0.58, cabH);
    shape.closePath();

    const cabW = w * 0.82;
    const cabGeo = new THREE.ExtrudeGeometry(shape, { depth: cabW, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 2 });
    cabGeo.translate(0, 0, -cabW / 2);
    cabGeo.rotateY(Math.PI / 2);
    const cab = new THREE.Mesh(cabGeo, spec.isPolice ? paintMat : accentMat);
    cab.position.set(0, baseY + chassisH - 0.03, cabinZ);
    cab.castShadow = true;
    bodyGroup.add(cab);

    // Tinted glass shell slightly inset
    const glassGeo = new THREE.ExtrudeGeometry(shape, { depth: cabW + 0.05, bevelEnabled: false });
    glassGeo.scale(0.95, 0.82, 1);
    glassGeo.translate(0, 0.04, -(cabW + 0.05) / 2);
    glassGeo.rotateY(Math.PI / 2);
    const glass = new THREE.Mesh(glassGeo, glassMat);
    glass.position.set(0, baseY + chassisH - 0.02, cabinZ);
    bodyGroup.add(glass);

    // Roof panel on police car
    if (spec.isPolice) {
      const roofTop = new THREE.Mesh(new THREE.BoxGeometry(cabW * 0.84, 0.06, l * 0.28), paintMat);
      roofTop.position.set(0, roofY - 0.02, cabinZ - 0.08);
      bodyGroup.add(roofTop);
    }
  }

  // Side mirrors
  for (const sx of [-1, 1]) {
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.16), spec.isPolice ? darkMat : paintMat);
    mirror.position.set(sx * (halfW - 0.02), baseY + chassisH + 0.12, 0.55);
    bodyGroup.add(mirror);
  }

  // Hood scoop (V8 Muscle)
  if (spec.hoodScoop) {
    const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.18, 0.92), darkMat);
    scoop.position.set(0, baseY + chassisH + 0.08, halfL * 0.45);
    bodyGroup.add(scoop);
    const intake = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.09, 0.05), chromeMat);
    intake.position.set(0, baseY + chassisH + 0.1, halfL * 0.45 + 0.46);
    bodyGroup.add(intake);
  }

  // Roof scoop (Rally Evo)
  if (spec.roofScoop) {
    const rs = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.55), stripeMat);
    rs.position.set(0, roofY + 0.06, cabinZ + 0.18);
    bodyGroup.add(rs);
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
    for (const sx of [-0.62, 0.62]) {
      const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.24, 0.52), stripeMat);
      endplate.position.set(sx * (wingW / 1.24), wingY - 0.02, spoilerZ);
      bodyGroup.add(endplate);
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.07, wingY - (baseY + chassisH) + 0.06, 0.16), darkMat);
      strut.position.set(sx * 0.85, baseY + chassisH + (wingY - (baseY + chassisH)) / 2, spoilerZ + 0.05);
      bodyGroup.add(strut);
    }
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
  const drlMat = new THREE.MeshBasicMaterial({ color: spec.lightBarFront ? 0x38bdf8 : 0xe0f2fe });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff1e4d });

  if (spec.lightBarFront) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w * 0.88, 0.09, 0.08), drlMat);
    bar.position.set(0, baseY + chassisH * 0.7, halfL + 0.02);
    bodyGroup.add(bar);
  } else {
    for (const sx of [-halfW * 0.7, halfW * 0.7]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.13, 0.08), headMat);
      hl.position.set(sx, baseY + chassisH * 0.66, halfL + 0.02);
      bodyGroup.add(hl);
    }
  }

  if (spec.lightBarRear) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, 0.11, 0.08), tailMat);
    bar.position.set(0, baseY + chassisH * 0.68, -halfL - 0.02);
    bodyGroup.add(bar);
  } else if (spec.quadTail) {
    for (const tx of [-0.72, -0.44, 0.44, 0.72]) {
      const tl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.07, 12), tailMat);
      tl.rotation.x = Math.PI / 2;
      tl.position.set(tx, baseY + chassisH * 0.64, -halfL - 0.02);
      bodyGroup.add(tl);
    }
  } else {
    for (const sx of [-halfW * 0.7, halfW * 0.7]) {
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.14, 0.08), tailMat);
      tl.position.set(sx, baseY + chassisH * 0.66, -halfL - 0.02);
      bodyGroup.add(tl);
    }
  }

  // Exhaust pipes + nitro flames
  const flames = [];
  const exhaustCount = spec.exhausts || 2;
  const exPositions = exhaustCount === 4 ? [-0.62, -0.44, 0.44, 0.62] : [-0.46, 0.46];
  const flameMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 });
  for (const ex of exPositions) {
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

  // Police extra hardware: Push bumper, roof LED lightbar, flashing lights & antenna
  let redBar = null;
  let blueBar = null;
  let redLight = null;
  let blueLight = null;
  if (spec.isPolice) {
    // Front push bumper (ram bar)
    const ramBase = new THREE.Mesh(new THREE.BoxGeometry(w * 0.68, 0.12, 0.18), darkMat);
    ramBase.position.set(0, baseY + chassisH * 0.22, halfL + 0.18);
    bodyGroup.add(ramBase);
    for (const rx of [-0.36, 0.36]) {
      const upright = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.44, 0.16), darkMat);
      upright.position.set(rx, baseY + chassisH * 0.44, halfL + 0.16);
      bodyGroup.add(upright);
    }

    // Lightbar housing
    const housing = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.09, 0.34), darkMat);
    housing.position.set(0, roofY + 0.03, cabinZ - 0.05);
    bodyGroup.add(housing);

    redBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.14, 0.28),
      new THREE.MeshBasicMaterial({ color: 0xff2222 })
    );
    redBar.position.set(-0.29, roofY + 0.1, cabinZ - 0.05);
    bodyGroup.add(redBar);

    blueBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.14, 0.28),
      new THREE.MeshBasicMaterial({ color: 0x3b82f6 })
    );
    blueBar.position.set(0.29, roofY + 0.1, cabinZ - 0.05);
    bodyGroup.add(blueBar);

    redLight = new THREE.PointLight(0xff2222, 0, 22);
    redLight.position.set(-0.6, roofY + 0.5, cabinZ);
    bodyGroup.add(redLight);

    blueLight = new THREE.PointLight(0x3b82f6, 0, 22);
    blueLight.position.set(0.6, roofY + 0.5, cabinZ);
    bodyGroup.add(blueLight);

    // Rear radio antenna
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.9, 5), chromeMat);
    ant.position.set(0.55, baseY + chassisH + 0.45, -halfL + 0.45);
    ant.rotation.x = -0.18;
    bodyGroup.add(ant);
  }

  // Night headlights & neon underglow strips
  if (isNight) {
    const spot = new THREE.SpotLight(0xe0f2fe, 52, 56, Math.PI / 5, 0.45, 1.35);
    spot.position.set(0, baseY + 0.5, halfL);
    const target = new THREE.Object3D();
    target.position.set(0, 0, halfL + 26);
    bodyGroup.add(target);
    spot.target = target;
    bodyGroup.add(spot);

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

  // Detailed multi-spoke wheels + brake calipers
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9 });
  const rimMat = new THREE.MeshStandardMaterial({ color: spec.rimColor ?? 0xcbd5e1, metalness: 0.9, roughness: 0.18 });
  const calMat = new THREE.MeshStandardMaterial({ color: spec.caliperColor ?? 0xef4444, metalness: 0.4, roughness: 0.4 });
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

    // Fixed brake caliper inside wheel
    const caliper = new THREE.Mesh(new THREE.BoxGeometry(tireW * 0.55, wheelR * 0.45, wheelR * 0.36), calMat);
    caliper.position.set(wx < 0 ? 0.05 : -0.05, wheelR * 0.16, -wheelR * 0.28);
    pivot.add(caliper);

    const spinGroup = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, tireW, 18), tireMat);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    spinGroup.add(tire);

    const rim = new THREE.Mesh(new THREE.CylinderGeometry(wheelR * 0.66, wheelR * 0.66, tireW + 0.02, 12), darkMat);
    rim.rotation.z = Math.PI / 2;
    spinGroup.add(rim);

    // 5 alloy spokes
    for (let s = 0; s < 5; s++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(tireW + 0.04, wheelR * 0.14, wheelR * 1.18), rimMat);
      spoke.rotation.x = (s * Math.PI) / 5;
      spinGroup.add(spoke);
    }

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(wheelR * 0.18, wheelR * 0.18, tireW + 0.06, 10), rimMat);
    hub.rotation.z = Math.PI / 2;
    spinGroup.add(hub);

    pivot.add(spinGroup);
    group.add(pivot);
    wheels.push({ pivot, spinGroup, front });
  }

  return { group, bodyGroup, wheels, redBar, blueBar, redLight, blueLight, flames };
}

// --- Scene Load ---
function getCarSpec() { return CARS.find((c) => c.id === settings.carId) || CARS[0]; }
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
  playerMesh = buildCarMesh(carSpec, weatherSpec.night);
  scene.add(playerMesh.group);

  playerCar = createCarState(0, -10, 0);
  syncMesh(playerMesh, playerCar);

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
  const pdSpec = {
    ...CARS.find((c) => c.id === "interceptor"),
    maxSpeed: 48,
    accel: 30,
  };
  const mesh = buildCarMesh(pdSpec, weatherSpec.night);
  scene.add(mesh.group);
  const state = createCarState(x, z, Math.random() * Math.PI * 2);
  syncMesh(mesh, state);
  policeUnits.push({ mesh, state, spec: pdSpec });
}

function respawnPlayer() {
  playerCar = createCarState(0, -10, 0);
  bustMeter = 0;
  bustBar.classList.add("hidden");
  syncMesh(playerMesh, playerCar);
}

function syncMesh(carMesh, state) {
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
}

// --- Effects ---
const smokeGeo = new THREE.SphereGeometry(0.42, 6, 6);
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

    if (smokeParticles.length < 130) {
      const mat = new THREE.MeshBasicMaterial({
        color: state.nitroActive ? 0xa855f7 : 0xdbeafe,
        transparent: true,
        opacity: Math.min(0.48, 0.25 + intensity * 0.22),
      });
      const m = new THREE.Mesh(smokeGeo, mat);
      m.position.set(wx, 0.25, wz);
      scene.add(m);
      smokeParticles.push({
        mesh: m,
        life: 0.55 + Math.random() * 0.25,
        vy: 0.9 + Math.random() * 1.1,
      });
    }

    if (skidMarks.length > 260) {
      const old = skidMarks.shift();
      scene.remove(old);
    }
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
      p.mesh.position.y += p.vy * dt;
      p.mesh.scale.multiplyScalar(1 + dt * 2.1);
      p.mesh.material.opacity = Math.max(0, p.life * 0.55);
    }
  }
  if (currentWorld?.rain) {
    const pos = currentWorld.rain.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let y = pos.getY(i) - dt * 36;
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
    if (!chase) {
      targetAngle = unit.state.angle + Math.sin(performance.now() * 0.0007 + unit.state.x * 0.02) * 0.5;
    }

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
    syncMesh(unit.mesh, unit.state);

    // Blink lightbars + cast real red/blue light on wet road
    if (unit.mesh.redBar && unit.mesh.blueBar) {
      const flip = Math.sin(sirenBlink * 14) > 0;
      unit.mesh.redBar.material.color.setHex(flip ? 0xff2222 : 0x3b0a0a);
      unit.mesh.blueBar.material.color.setHex(flip ? 0x0a1c3b : 0x3b82f6);
      if (unit.mesh.redLight && unit.mesh.blueLight) {
        unit.mesh.redLight.intensity = flip ? 28 : 0;
        unit.mesh.blueLight.intensity = flip ? 0 : 28;
      }
    }

    // Ram collision with player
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

  // Bust check
  if (wantedLevel >= 1 && closestDist < 7.5 && playerCar.speed < 12) {
    bustMeter = Math.min(100, bustMeter + dt * 42);
    bustBar.classList.remove("hidden");
    bustFill.style.width = `${bustMeter}%`;
    if (bustMeter >= 100) {
      triggerBusted();
    }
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
  const order = ["chase", "hood", "top"];
  cameraMode = order[(order.indexOf(cameraMode) + 1) % order.length];
  settings.cameraMode = cameraMode;
  persist();
}

function updateCamera(dt) {
  const fX = Math.sin(playerCar.angle);
  const fZ = Math.cos(playerCar.angle);

  if (gameState === "menu") {
    menuOrbit += dt * 0.25;
    camera.position.set(
      playerCar.x + Math.sin(menuOrbit) * 14,
      5.8,
      playerCar.z + Math.cos(menuOrbit) * 14
    );
    camera.lookAt(playerCar.x, 1.0, playerCar.z);
    return;
  }

  const desiredFov = 62 + Math.min(18, playerCar.speed * 0.22) + (playerCar.nitroActive ? 8 : 0);
  camera.fov += (desiredFov - camera.fov) * Math.min(1, dt * 6);
  camera.updateProjectionMatrix();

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

// --- Minimap ---
function drawMinimap() {
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  const half = currentWorld ? currentWorld.halfBound : 130;
  const scale = w / (half * 2);
  const toX = (x) => w / 2 + x * scale;
  const toY = (z) => h / 2 - z * scale;

  miniCtx.fillStyle = "rgba(8, 12, 22, 0.9)";
  miniCtx.fillRect(0, 0, w, h);

  // Roads
  miniCtx.strokeStyle = "rgba(148, 163, 184, 0.25)";
  miniCtx.lineWidth = 5;
  for (const r of [-84, -28, 28, 84]) {
    miniCtx.beginPath();
    miniCtx.moveTo(0, toY(r));
    miniCtx.lineTo(w, toY(r));
    miniCtx.stroke();
    miniCtx.beginPath();
    miniCtx.moveTo(toX(r), 0);
    miniCtx.lineTo(toX(r), h);
    miniCtx.stroke();
  }

  // Buildings
  if (currentWorld) {
    miniCtx.fillStyle = "rgba(100, 116, 139, 0.55)";
    for (const c of currentWorld.colliders) {
      if (c.w < 4) continue;
      miniCtx.fillRect(toX(c.minX), toY(c.maxZ), c.w * scale, c.d * scale);
    }
  }

  // Police
  for (const p of policeUnits) {
    miniCtx.fillStyle = Math.sin(sirenBlink * 14) > 0 ? "#ef4444" : "#3b82f6";
    miniCtx.beginPath();
    miniCtx.arc(toX(p.state.x), toY(p.state.z), 3.5, 0, Math.PI * 2);
    miniCtx.fill();
  }

  // Player
  miniCtx.fillStyle = "#38bdf8";
  miniCtx.beginPath();
  miniCtx.arc(toX(playerCar.x), toY(playerCar.z), 4.5, 0, Math.PI * 2);
  miniCtx.fill();
}

// --- HUD ---
function updateHud() {
  hudScore.textContent = Math.floor(score).toLocaleString("ru-RU");
  hudBest.textContent = Math.floor(settings.bestScore).toLocaleString("ru-RU");

  const kmh = Math.round(playerCar.speed * 3.6);
  hudSpeed.textContent = kmh;
  hudGear.textContent = playerCar.forwardSpeed < -1 ? "R" : kmh < 3 ? "N" : Math.min(6, 1 + Math.floor(kmh / 38));

  hudState.className = "state-chip";
  if (playerCar.nitroActive) {
    hudState.textContent = "NITRO";
    hudState.classList.add("nitro");
  } else if (playerCar.drifting) {
    hudState.textContent = "DRIFT";
    hudState.classList.add("drift");
  } else {
    hudState.textContent = "GRIP";
  }

  nitroFill.style.width = `${playerCar.nitro}%`;

  if (driftBank > 10) {
    driftBanner.classList.add("active");
    driftAngleEl.textContent = `${Math.round(playerCar.driftAngle)}°`;
    driftCurrentEl.textContent = `+${Math.floor(driftBank).toLocaleString("ru-RU")}`;
    driftComboEl.textContent = `x${driftCombo.toFixed(1)}`;
  } else {
    driftBanner.classList.remove("active");
  }

  const stars = "★".repeat(wantedLevel) + "☆".repeat(5 - wantedLevel);
  wantedStarsEl.textContent = settings.police ? stars : "OFF";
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
    const hit = stepCarPhysics(
      playerCar,
      input,
      spec,
      weather,
      settings.assist,
      currentWorld.colliders,
      currentWorld.halfBound,
      dt
    );
    syncMesh(playerMesh, playerCar);

    if (hit > 0.25) {
      sound.playCrash(hit);
      if (hit > 0.55) {
        driftBank = 0;
        driftCombo = 1;
      }
    }

    if (playerCar.drifting) {
      const gain = (playerCar.driftAngle * 2.2 + playerCar.speed * 1.4) * dt * 2.8;
      driftBank += gain;
      driftCombo = Math.min(5, driftCombo + dt * 0.45);
      driftGrace = 0.85;
      emitDriftFX(playerCar, spec, Math.min(1, playerCar.driftAngle / 45));
    } else if (driftBank > 0) {
      driftGrace -= dt;
      if (driftGrace <= 0) {
        score += driftBank * driftCombo;
        if (score > settings.bestScore) {
          settings.bestScore = Math.floor(score);
          persist();
        }
        driftBank = 0;
        driftCombo = 1;
      }
    }

    if (playerCar.nitroActive && settings.particles) {
      emitDriftFX(playerCar, spec, 0.35);
    }

    // Wanted level scales with drift score / speed
    if (settings.police) {
      const targetWanted = Math.min(5, Math.floor((score + driftBank) / 1500) + (playerCar.speed > 46 ? 1 : 0));
      if (targetWanted > wantedLevel) wantedLevel = targetWanted;
      if (wantedLevel >= 3 && policeUnits.length < 3) spawnPoliceUnit(84, -84);
      if (wantedLevel >= 5 && policeUnits.length < 4) spawnPoliceUnit(-84, -84);
    } else {
      wantedLevel = 0;
    }

    const sirenLevel = settings.police ? updatePolice(dt) : 0;
    updateEffects(dt);
    sound.update(dt, {
      speedNorm: Math.min(1, playerCar.speed / 60),
      driftIntensity: playerCar.drifting ? Math.min(1, playerCar.driftAngle / 40) : 0,
      nitroActive: playerCar.nitroActive,
      sirenLevel,
      active: true,
    });

    // Player car police lightbar blink
    if (playerMesh.redBar && playerMesh.blueBar) {
      const flip = Math.sin(sirenBlink * 14) > 0;
      playerMesh.redBar.material.color.setHex(flip ? 0xff2222 : 0x3b0a0a);
      playerMesh.blueBar.material.color.setHex(flip ? 0x0a1c3b : 0x3b82f6);
      if (playerMesh.redLight && playerMesh.blueLight) {
        playerMesh.redLight.intensity = flip ? 24 : 0;
        playerMesh.blueLight.intensity = flip ? 0 : 24;
      }
    }

    updateHud();
    drawMinimap();
  } else {
    sound.update(dt, { active: false });
    if (currentWorld?.rain) updateEffects(dt);
  }

  updateCamera(dt);
  renderer.render(scene, camera);
}

// --- Menu & UI Wiring ---
function renderMenus() {
  const carGrid = document.getElementById("carGrid");
  carGrid.innerHTML = "";
  for (const c of CARS) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `choice-card ${settings.carId === c.id ? "selected" : ""}`;
    const hex = `#${c.color.toString(16).padStart(6, "0")}`;
    el.innerHTML = `
      <div class="choice-head">
        <span class="choice-title">${c.name}</span>
        <span class="color-dot" style="background:${hex}"></span>
      </div>
      <div class="choice-desc">${c.classLabel} — ${c.desc}</div>
      <div class="stat-mini">
        <div class="stat-bar"><span>Скор.</span><div class="stat-track"><div class="stat-fill" style="width:${c.stats.speed}%"></div></div></div>
        <div class="stat-bar"><span>Дрифт</span><div class="stat-track"><div class="stat-fill" style="width:${c.stats.drift}%"></div></div></div>
        <div class="stat-bar"><span>Разгон</span><div class="stat-track"><div class="stat-fill" style="width:${c.stats.accel}%"></div></div></div>
      </div>
    `;
    el.addEventListener("click", () => {
      settings.carId = c.id;
      persist();
      renderMenus();
      loadSession();
    });
    carGrid.appendChild(el);
  }

  const mapGrid = document.getElementById("mapGrid");
  mapGrid.innerHTML = "";
  for (const m of MAPS) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `choice-card ${settings.mapId === m.id ? "selected" : ""}`;
    el.innerHTML = `<div class="choice-title">${m.name}</div><div class="choice-desc" style="margin-top:4px">${m.desc}</div>`;
    el.addEventListener("click", () => {
      settings.mapId = m.id;
      persist();
      renderMenus();
      loadSession();
    });
    mapGrid.appendChild(el);
  }

  const weatherGrid = document.getElementById("weatherGrid");
  weatherGrid.innerHTML = "";
  for (const w of WEATHERS) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `choice-card ${settings.weatherId === w.id ? "selected" : ""}`;
    el.innerHTML = `<div class="choice-title">${w.name}</div><div class="choice-desc" style="margin-top:4px">${w.desc}</div>`;
    el.addEventListener("click", () => {
      settings.weatherId = w.id;
      persist();
      renderMenus();
      loadSession();
    });
    weatherGrid.appendChild(el);
  }

  document.getElementById("summaryCar").textContent = getCarSpec().name;
  document.getElementById("summaryMap").textContent = getMapSpec().name;
  document.getElementById("summaryWeather").textContent = getWeatherSpec().name;
  document.getElementById("summaryBest").textContent = Math.floor(settings.bestScore).toLocaleString("ru-RU");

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

document.getElementById("optPolice").addEventListener("change", (e) => {
  settings.police = e.target.checked; persist(); loadSession();
});
document.getElementById("optSound").addEventListener("change", (e) => {
  settings.sound = e.target.checked; persist(); sound.setSettings(settings.sound, settings.volume / 100);
});
document.getElementById("optVolume").addEventListener("input", (e) => {
  settings.volume = parseInt(e.target.value, 10);
  document.getElementById("optVolumeVal").textContent = `${settings.volume}%`;
  persist();
  sound.setSettings(settings.sound, settings.volume / 100);
});
document.getElementById("optAssist").addEventListener("change", (e) => {
  settings.assist = e.target.checked; persist();
});
document.getElementById("optParticles").addEventListener("change", (e) => {
  settings.particles = e.target.checked; persist();
});
document.getElementById("optCamera").addEventListener("change", (e) => {
  settings.cameraMode = e.target.value; cameraMode = e.target.value; persist();
});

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

// Boot
renderMenus();
loadSession();
requestAnimationFrame(loop);
