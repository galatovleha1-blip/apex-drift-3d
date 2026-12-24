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

// --- Car Mesh Builder ---
function buildCarMesh(spec, isNight) {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: spec.color,
    roughness: 0.25,
    metalness: 0.65,
  });
  const cabinMat = new THREE.MeshStandardMaterial({
    color: spec.isPolice ? 0x0f172a : spec.accent,
    roughness: 0.2,
    metalness: 0.5,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0c1424,
    roughness: 0.1,
    metalness: 0.85,
  });

  // Lower chassis
  const chassis = new THREE.Mesh(
    new THREE.BoxGeometry(spec.width, spec.height * 0.52, spec.length),
    bodyMat
  );
  chassis.position.y = 0.66;
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  bodyGroup.add(chassis);

  // Cabin
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(spec.width * 0.84, spec.height * 0.45, spec.length * 0.5),
    spec.isPolice ? glassMat : cabinMat
  );
  cabin.position.set(0, 0.66 + spec.height * 0.44, -0.2);
  cabin.castShadow = true;
  bodyGroup.add(cabin);

  // Windshield glow
  const wind = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.78, spec.height * 0.32, 0.12), glassMat);
  wind.position.set(0, 0.66 + spec.height * 0.42, spec.length * 0.24 - 0.18);
  bodyGroup.add(wind);

  // Spoiler
  if (spec.spoiler) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(spec.width * 0.96, 0.08, 0.42), cabinMat);
    wing.position.set(0, 1.24, -spec.length / 2 + 0.32);
    wing.castShadow = true;
    bodyGroup.add(wing);
    for (const sx of [-0.55, 0.55]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.34, 0.14), cabinMat);
      strut.position.set(sx, 1.07, -spec.length / 2 + 0.34);
      bodyGroup.add(strut);
    }
  }

  // Headlights & Taillights
  const headMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff2a55 });
  for (const sx of [-spec.width * 0.34, spec.width * 0.34]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.08), headMat);
    hl.position.set(sx, 0.7, spec.length / 2 + 0.02);
    bodyGroup.add(hl);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.15, 0.08), tailMat);
    tl.position.set(sx, 0.74, -spec.length / 2 - 0.02);
    bodyGroup.add(tl);
  }

  if (isNight) {
    const spot = new THREE.SpotLight(0xe0f2fe, 45, 50, Math.PI / 5, 0.45, 1.4);
    spot.position.set(0, 1.0, spec.length / 2);
    const target = new THREE.Object3D();
    target.position.set(0, 0, spec.length / 2 + 24);
    bodyGroup.add(target);
    spot.target = target;
    bodyGroup.add(spot);

    const glow = new THREE.PointLight(spec.underglow, 6, 8);
    glow.position.set(0, 0.25, 0);
    bodyGroup.add(glow);
  }

  // Police lightbar
  let redBar = null;
  let blueBar = null;
  if (spec.isPolice) {
    redBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.18, 0.26),
      new THREE.MeshBasicMaterial({ color: 0xef4444 })
    );
    redBar.position.set(-0.32, 0.66 + spec.height * 0.72, -0.1);
    bodyGroup.add(redBar);

    blueBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.18, 0.26),
      new THREE.MeshBasicMaterial({ color: 0x3b82f6 })
    );
    blueBar.position.set(0.32, 0.66 + spec.height * 0.72, -0.1);
    bodyGroup.add(blueBar);
  }

  // Wheels
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.85, roughness: 0.2 });
  const wheels = [];
  const wheelCoords = [
    [-spec.width / 2 - 0.04, 0.36, spec.length * 0.31, true],
    [spec.width / 2 + 0.04, 0.36, spec.length * 0.31, true],
    [-spec.width / 2 - 0.04, 0.36, -spec.length * 0.31, false],
    [spec.width / 2 + 0.04, 0.36, -spec.length * 0.31, false],
  ];
  for (const [wx, wy, wz, front] of wheelCoords) {
    const pivot = new THREE.Group();
    pivot.position.set(wx, wy, wz);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.28, 12), wheelMat);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    pivot.add(tire);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.3, 8), rimMat);
    rim.rotation.z = Math.PI / 2;
    pivot.add(rim);
    group.add(pivot);
    wheels.push({ pivot, tire, rim, front });
  }

  return { group, bodyGroup, wheels, redBar, blueBar };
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
    w.tire.rotation.x = state.wheelSpin;
    w.rim.rotation.x = state.wheelSpin;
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

    // Blink lightbars
    if (unit.mesh.redBar && unit.mesh.blueBar) {
      const flip = Math.sin(sirenBlink * 14) > 0;
      unit.mesh.redBar.material.color.setHex(flip ? 0xff2222 : 0x3b0a0a);
      unit.mesh.blueBar.material.color.setHex(flip ? 0x0a1c3b : 0x3b82f6);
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
