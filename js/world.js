import * as THREE from "three";

function createSkyDome(weatherSpec) {
  const geo = new THREE.SphereGeometry(560, 40, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(weatherSpec.skyTop) },
      horizonColor: { value: new THREE.Color(weatherSpec.skyHorizon) },
      cloudColor: { value: new THREE.Color(weatherSpec.cloudColor) },
      sunDir: { value: new THREE.Vector3(0.55, weatherSpec.sunElev, 0.45).normalize() },
      sunColor: { value: new THREE.Color(weatherSpec.sunColor) },
      isNight: { value: weatherSpec.night ? 1.0 : 0.0 },
      time: { value: 0 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 cloudColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform float isNight;
      uniform float time;
      varying vec3 vWorldPos;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.05; a *= 0.5; }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldPos);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(h, 0.52));

        if (dir.y > 0.04) {
          vec2 uv = dir.xz / (dir.y + 0.18) * 1.4 + vec2(time * 0.012, time * 0.006);
          float c = smoothstep(0.46, 0.78, fbm(uv));
          float fade = smoothstep(0.04, 0.24, dir.y);
          col = mix(col, cloudColor, c * fade * (isNight > 0.5 ? 0.55 : 0.72));
        }

        float sunAmt = max(dot(dir, sunDir), 0.0);
        col += sunColor * pow(sunAmt, isNight > 0.5 ? 20.0 : 80.0) * (isNight > 0.5 ? 0.22 : 0.75);
        col += sunColor * smoothstep(0.9982, 0.9997, sunAmt) * (isNight > 0.5 ? 0.35 : 1.5);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

function createFacadeTexture(floors, cols, accentHex, night) {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 512;
  const ctx = c.getContext("2d");
  ctx.fillStyle = night ? "#182235" : "#4b586e";
  ctx.fillRect(0, 0, c.width, c.height);

  const padX = 24, padY = 24;
  const cellW = (c.width - padX * 2) / cols;
  const cellH = (c.height - padY * 2) / floors;

  for (let r = 0; r < floors; r++) {
    ctx.fillStyle = night ? "#2d3b52" : "#64748b";
    ctx.fillRect(0, padY + r * cellH - 4, c.width, 4);
    for (let col = 0; col < cols; col++) {
      const x = padX + col * cellW + 6, y = padY + r * cellH + 8;
      const w = Math.max(12, cellW - 12), h = Math.max(14, cellH - 16);
      ctx.fillStyle = night ? "#0c192c" : "#1e3a5f";
      ctx.fillRect(x, y, w, h);
      const lit = Math.random() > (night ? 0.28 : 0.62);
      if (lit) {
        ctx.fillStyle = Math.random() > 0.85 ? accentHex : (night ? "#fef08a" : "#e0f2fe");
        ctx.globalAlpha = night ? 0.92 : 0.55;
        ctx.fillRect(x + 3, y + 3, w - 6, h - 6);
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, w, h);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createTree(rng, style = "pine") {
  const g = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c3d28, roughness: 0.9 });
  const scale = 0.85 + rng() * 0.7;

  if (style === "pine") {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.52, 4.0, 7), trunkMat);
    trunk.position.y = 2.0; trunk.castShadow = true; g.add(trunk);
    const leafMat = new THREE.MeshStandardMaterial({ color: rng() > 0.5 ? 0x1f513b : 0x2a6247, roughness: 0.82 });
    for (let i = 0; i < 4; i++) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(3.5 - i * 0.62, 4.2, 8), leafMat);
      cone.position.y = 4.6 + i * 1.9; cone.castShadow = true; g.add(cone);
    }
  } else {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.56, 4.4, 7), trunkMat);
    trunk.position.y = 2.2; trunk.castShadow = true; g.add(trunk);
    const leafMat = new THREE.MeshStandardMaterial({ color: rng() > 0.5 ? 0x2f7a57 : 0x458b4e, roughness: 0.78 });
    for (const [ox, oy, oz, rad] of [[0, 6.2, 0, 3.5], [1.8, 5.4, 1.1, 2.3], [-1.7, 5.6, -1.0, 2.4]]) {
      const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(rad, 1), leafMat);
      puff.position.set(ox, oy, oz); puff.castShadow = true; g.add(puff);
    }
  }
  g.scale.setScalar(scale);
  return g;
}

function createGarage(x, z, rotY, accentHex) {
  const g = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.72, metalness: 0.25 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.45 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.45, metalness: 0.7 });

  const box = new THREE.Mesh(new THREE.BoxGeometry(13, 4.8, 8.2), wallMat);
  box.position.y = 2.4; box.castShadow = true; box.receiveShadow = true; g.add(box);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(14, 0.55, 9.0), roofMat);
  roof.position.set(0, 5.0, 0); roof.castShadow = true; g.add(roof);

  for (const gx of [-3.1, 3.1]) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(4.8, 3.3, 0.25), doorMat);
    door.position.set(gx, 1.65, 4.12); g.add(door);
  }
  const strip = new THREE.Mesh(new THREE.BoxGeometry(12.6, 0.26, 0.28), new THREE.MeshBasicMaterial({ color: accentHex }));
  strip.position.set(0, 3.85, 4.15); g.add(strip);

  g.position.set(x, 0, z); g.rotation.y = rotY;
  return g;
}

function createVillageHouse(x, z, rotY, wallHex, roofHex, night) {
  const g = new THREE.Group();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(11, 5.2, 9), new THREE.MeshStandardMaterial({ color: wallHex, roughness: 0.82 }));
  wall.position.y = 2.6; wall.castShadow = true; wall.receiveShadow = true; g.add(wall);

  const roof = new THREE.Mesh(new THREE.ConeGeometry(8.2, 3.6, 4), new THREE.MeshStandardMaterial({ color: roofHex, roughness: 0.75 }));
  roof.position.y = 7.0; roof.rotation.y = Math.PI / 4; roof.castShadow = true; g.add(roof);

  const winMat = new THREE.MeshBasicMaterial({ color: night ? 0xfde047 : 0x38bdf8 });
  for (const wx of [-2.8, 2.8]) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.4, 0.2), winMat);
    win.position.set(wx, 2.9, 4.52); g.add(win);
  }
  g.position.set(x, 0, z); g.rotation.y = rotY;
  return g;
}

function createBuildingWithRoof(x, z, w, d, h, tex, roofColor, trimColor, night) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    map: tex, roughness: 0.45, metalness: 0.35,
    emissive: new THREE.Color(night ? 0x1e3a8a : 0x000000),
    emissiveMap: night ? tex : null, emissiveIntensity: night ? 0.95 : 0,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  body.position.y = h / 2; body.castShadow = true; body.receiveShadow = true; g.add(body);

  const roofMat = new THREE.MeshStandardMaterial({ color: roofColor, roughness: 0.68, metalness: 0.3 });
  const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.8, 0.9, d + 0.8), roofMat);
  roof.position.y = h + 0.45; roof.castShadow = true; roof.receiveShadow = true; g.add(roof);

  const penthouse = new THREE.Mesh(new THREE.BoxGeometry(w * 0.38, 3.0, d * 0.36), roofMat);
  penthouse.position.set(w * 0.14, h + 2.3, -d * 0.12); penthouse.castShadow = true; g.add(penthouse);

  if (night && trimColor) {
    const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 1.0, 0.45, d + 1.0), new THREE.MeshBasicMaterial({ color: trimColor }));
    trim.position.y = h + 0.92; g.add(trim);
  }
  g.position.set(x, 0, z);
  return g;
}

function createWindTurbine(x, z, rng) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.3, 46, 10), new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5 }));
  pole.position.y = 23; pole.castShadow = true; g.add(pole);

  const hub = new THREE.Group(); hub.position.set(0, 46, 1.2);
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
  for (let i = 0; i < 3; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(1.1, 18, 0.35), bladeMat);
    blade.rotation.z = (i * Math.PI * 2) / 3; blade.position.set(Math.sin(blade.rotation.z) * 8.5, Math.cos(blade.rotation.z) * 8.5, 0);
    hub.add(blade);
  }
  hub.rotation.z = rng() * Math.PI;
  g.add(hub); g.position.set(x, 0, z);
  return { group: g, hub };
}

export function buildWorld(scene, mapSpec, weatherSpec) {
  const worldGroup = new THREE.Group();
  const colliders = [];
  const turbines = [];
  const halfBound = mapSpec.size / 2;

  let seed = mapSpec.id.split("").reduce((a, ch) => a + ch.charCodeAt(0) * 197, 13);
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

  scene.background = new THREE.Color(weatherSpec.skyHorizon);
  scene.fog = new THREE.Fog(weatherSpec.fog, weatherSpec.fogNear, weatherSpec.fogFar);
  const skyDome = createSkyDome(weatherSpec);
  worldGroup.add(skyDome);

  const hemi = new THREE.HemisphereLight(weatherSpec.night ? 0x64748b : 0xe0f2fe, weatherSpec.night ? 0x1e293b : 0x4d644b, weatherSpec.ambient);
  worldGroup.add(hemi);

  const sun = new THREE.DirectionalLight(weatherSpec.sunColor, weatherSpec.sunIntensity);
  sun.position.set(180, 190 * Math.max(0.28, weatherSpec.sunElev), 120);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 30; sun.shadow.camera.far = 720;
  const span = 260;
  sun.shadow.camera.left = -span; sun.shadow.camera.right = span; sun.shadow.camera.top = span; sun.shadow.camera.bottom = -span;
  worldGroup.add(sun);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(mapSpec.size + 220, mapSpec.size + 220),
    new THREE.MeshStandardMaterial({ color: mapSpec.groundColor, roughness: weatherSpec.rain ? 0.22 : 0.86, metalness: weatherSpec.rain ? 0.48 : 0.06 })
  );
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; worldGroup.add(ground);

  // Полоса воды для Прибрежного Шоссе
  if (mapSpec.id === "coast") {
    const sea = new THREE.Mesh(
      new THREE.PlaneGeometry(mapSpec.size + 360, 180),
      new THREE.MeshStandardMaterial({ color: weatherSpec.night ? 0x0f2942 : 0x0ea5e9, roughness: 0.14, metalness: 0.75, transparent: true, opacity: 0.88 })
    );
    sea.rotation.x = -Math.PI / 2; sea.position.set(0, 0.04, -halfBound + 45); worldGroup.add(sea);
  }

  const roadMat = new THREE.MeshStandardMaterial({ color: mapSpec.roadColor, roughness: weatherSpec.rain ? 0.16 : 0.72, metalness: weatherSpec.rain ? 0.52 : 0.1 });
  const stripeMat = new THREE.MeshBasicMaterial({ color: weatherSpec.night ? 0xfacc15 : 0xf1f5f9 });
  const roadPositions = [-260, -130, 0, 130, 260];
  const roadWidth = 24;

  for (const pos of roadPositions) {
    const hRoad = new THREE.Mesh(new THREE.PlaneGeometry(mapSpec.size, roadWidth), roadMat);
    hRoad.rotation.x = -Math.PI / 2; hRoad.position.set(0, 0.03, pos); hRoad.receiveShadow = true; worldGroup.add(hRoad);
    const vRoad = new THREE.Mesh(new THREE.PlaneGeometry(roadWidth, mapSpec.size), roadMat);
    vRoad.rotation.x = -Math.PI / 2; vRoad.position.set(pos, 0.035, 0); vRoad.receiveShadow = true; worldGroup.add(vRoad);
    for (let s = -halfBound + 24; s < halfBound - 24; s += 22) {
      const dh = new THREE.Mesh(new THREE.PlaneGeometry(9, 0.45), stripeMat);
      dh.rotation.x = -Math.PI / 2; dh.position.set(s, 0.06, pos); worldGroup.add(dh);
      const dv = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 9), stripeMat);
      dv.rotation.x = -Math.PI / 2; dv.position.set(pos, 0.06, s); worldGroup.add(dv);
    }
  }

  const ring = new THREE.Mesh(new THREE.RingGeometry(28, 30, 56), new THREE.MeshBasicMaterial({ color: mapSpec.id === "city" ? 0x38bdf8 : 0xfacc15 }));
  ring.rotation.x = -Math.PI / 2; ring.position.set(0, 0.07, 0); worldGroup.add(ring);

  const wallMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.65 });
  for (const [wx, wz, ww, wd] of [[0, -halfBound, mapSpec.size, 4], [0, halfBound, mapSpec.size, 4], [-halfBound, 0, 4, mapSpec.size], [halfBound, 0, 4, mapSpec.size]]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, 3.6, wd), wallMat);
    wall.position.set(wx, 1.8, wz); wall.castShadow = true; wall.receiveShadow = true; worldGroup.add(wall);
  }

  const addBoxCollider = (x, z, w, d, h) => colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, x, z, w, d, h });

  const blocks = [-325, -195, -65, 65, 195, 325];
  const facades = [
    createFacadeTexture(12, 8, "#38bdf8", weatherSpec.night),
    createFacadeTexture(8, 6, "#f59e0b", weatherSpec.night),
    createFacadeTexture(16, 8, "#a855f7", weatherSpec.night),
  ];

  for (const bx of blocks) {
    for (const bz of blocks) {
      if (Math.hypot(bx, bz) < 52) continue;

      if (mapSpec.id === "city") {
        const w = 36 + rng() * 22, d = 36 + rng() * 22, h = 34 + rng() * 96;
        const trim = weatherSpec.night ? (rng() > 0.5 ? 0x38bdf8 : 0x60a5fa) : null;
        worldGroup.add(createBuildingWithRoof(bx, bz, w, d, h, facades[Math.floor(rng() * 3)], 0x334155, trim, weatherSpec.night));
        addBoxCollider(bx, bz, w, d, h);
      } else if (mapSpec.id === "canyon") {
        const count = 8 + Math.floor(rng() * 6);
        for (let i = 0; i < count; i++) {
          const tree = createTree(rng, "pine");
          const tx = bx + (rng() - 0.5) * 76, tz = bz + (rng() - 0.5) * 76;
          tree.position.set(tx, 0, tz); worldGroup.add(tree); addBoxCollider(tx, tz, 2.4, 2.4, 7);
        }
        if (rng() > 0.55) {
          const w = 28 + rng() * 18, d = 28 + rng() * 18, h = 20 + rng() * 42;
          const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(w * 0.55, 1), new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.92 }));
          rock.scale.set(1.1, h / (w * 0.6), 1.0); rock.position.set(bx, h * 0.35, bz); rock.castShadow = true; rock.receiveShadow = true;
          worldGroup.add(rock); addBoxCollider(bx, bz, w, d, h);
        }
      } else if (mapSpec.id === "dockyard") {
        const w = 48, d = 28, h = 12 + Math.floor(rng() * 3) * 6;
        worldGroup.add(createBuildingWithRoof(bx, bz, w, d, h, facades[1], 0x475569, weatherSpec.night ? 0xf59e0b : null, weatherSpec.night));
        addBoxCollider(bx, bz, w, d, h);
      } else if (mapSpec.id === "industrial") {
        const w = 52, d = 34, h = 18 + rng() * 26;
        worldGroup.add(createBuildingWithRoof(bx, bz, w, d, h, facades[0], 0x3f3f46, weatherSpec.night ? 0x38bdf8 : null, weatherSpec.night));
        addBoxCollider(bx, bz, w, d, h);
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.6, h + 28, 12), new THREE.MeshStandardMaterial({ color: 0x52525b, metalness: 0.55, roughness: 0.5 }));
        pipe.position.set(bx + w * 0.45, (h + 28) / 2, bz - d * 0.35); pipe.castShadow = true; worldGroup.add(pipe);
      } else if (mapSpec.id === "coast") {
        for (let i = 0; i < 7; i++) {
          const tree = createTree(rng, "broad");
          const tx = bx + (rng() - 0.5) * 70, tz = bz + (rng() - 0.5) * 70;
          tree.position.set(tx, 0, tz); worldGroup.add(tree); addBoxCollider(tx, tz, 2.5, 2.5, 7);
        }
      } else if (mapSpec.id === "field") {
        if (rng() > 0.62) {
          const t = createWindTurbine(bx, bz, rng);
          worldGroup.add(t.group); turbines.push(t); addBoxCollider(bx, bz, 3.2, 3.2, 46);
        } else {
          for (let i = 0; i < 5; i++) {
            const tree = createTree(rng, "broad");
            const tx = bx + (rng() - 0.5) * 65, tz = bz + (rng() - 0.5) * 65;
            tree.position.set(tx, 0, tz); worldGroup.add(tree); addBoxCollider(tx, tz, 2.4, 2.4, 6);
          }
        }
      } else {
        // Деревня: дома с крышами + деревья
        const walls = [0xd6d3d1, 0xfef3c7, 0xdbeafe, 0xe7e5e4];
        const roofs = [0x991b1b, 0x3f6212, 0x334155];
        worldGroup.add(createVillageHouse(bx, bz, rng() * Math.PI * 2, walls[Math.floor(rng() * walls.length)], roofs[Math.floor(rng() * roofs.length)], weatherSpec.night));
        addBoxCollider(bx, bz, 11.5, 9.5, 8);
        for (let i = 0; i < 5; i++) {
          const tree = createTree(rng, rng() > 0.4 ? "broad" : "pine");
          const tx = bx + (rng() - 0.5) * 66, tz = bz + (rng() - 0.5) * 66;
          if (Math.hypot(tx - bx, tz - bz) < 12) continue;
          tree.position.set(tx, 0, tz); worldGroup.add(tree); addBoxCollider(tx, tz, 2.3, 2.3, 6);
        }
      }
    }
  }

  // Гаражные боксы вдоль трасс
  for (const [gx, gz, rot] of [[-65, -104, 0], [65, -104, 0], [-195, 104, Math.PI], [195, 104, Math.PI], [0, 104, Math.PI]]) {
    worldGroup.add(createGarage(gx, gz, rot, mapSpec.id === "city" ? 0x38bdf8 : 0xfacc15));
    addBoxCollider(gx, gz, 13.5, 8.8, 5.2);
  }

  // Фонари вдоль дорог
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.6, roughness: 0.4 });
  const bulbMat = new THREE.MeshBasicMaterial({ color: weatherSpec.night ? 0xe0f2fe : 0xfef3c7 });
  for (const x of [-130, 0, 130]) {
    for (const z of [-130, 130]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.28, 10.5, 7), poleMat);
      pole.position.set(x + 13.5, 5.25, z); worldGroup.add(pole);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.65, 8, 8), bulbMat);
      bulb.position.set(x + 13.5, 10.8, z); worldGroup.add(bulb);
    }
  }

  let rain = null;
  if (weatherSpec.rain) {
    const count = 3200;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (rng() - 0.5) * 260; positions[i * 3 + 1] = rng() * 75; positions[i * 3 + 2] = (rng() - 0.5) * 260;
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    rain = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xbae6fd, size: 0.48, transparent: true, opacity: 0.7 }));
    worldGroup.add(rain);
  }

  scene.add(worldGroup);
  return { worldGroup, colliders, halfBound, rain, skyDome, turbines, sun };
}
