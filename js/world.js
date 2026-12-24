import * as THREE from "three";

function createSkyDome(weatherSpec) {
  const geo = new THREE.SphereGeometry(340, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(weatherSpec.skyTop) },
      horizonColor: { value: new THREE.Color(weatherSpec.skyHorizon) },
      sunDir: { value: new THREE.Vector3(0.55, weatherSpec.sunElev, 0.45).normalize() },
      sunColor: { value: new THREE.Color(weatherSpec.sunColor) },
      isNight: { value: weatherSpec.night ? 1.0 : 0.0 },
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
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform float isNight;
      varying vec3 vWorldPos;
      void main() {
        vec3 dir = normalize(vWorldPos);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(h, 0.58));
        float sunAmt = max(dot(dir, sunDir), 0.0);
        col += sunColor * pow(sunAmt, isNight > 0.5 ? 24.0 : 90.0) * (isNight > 0.5 ? 0.18 : 0.85);
        col += sunColor * smoothstep(0.9985, 0.9998, sunAmt) * (isNight > 0.5 ? 0.25 : 1.6);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

function createFacadeTexture(floors, cols, accentHex, night) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext("2d");

  const wallGrad = ctx.createLinearGradient(0, 0, 0, c.height);
  wallGrad.addColorStop(0, night ? "#141b29" : "#3a4556");
  wallGrad.addColorStop(1, night ? "#0b0f18" : "#242c38");
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, 0, c.width, c.height);

  const padX = 16;
  const padY = 18;
  const cellW = (c.width - padX * 2) / cols;
  const cellH = (c.height - padY * 2) / floors;

  for (let r = 0; r < floors; r++) {
    // Межэтажный пояс
    ctx.fillStyle = night ? "#1f2937" : "#4b5563";
    ctx.fillRect(0, padY + r * cellH - 3, c.width, 3);

    for (let col = 0; col < cols; col++) {
      const x = padX + col * cellW + 5;
      const y = padY + r * cellH + 6;
      const w = Math.max(8, cellW - 10);
      const h = Math.max(10, cellH - 13);

      // Стекло с диагональным бликом
      ctx.fillStyle = night ? "#0d1829" : "#263c54";
      ctx.fillRect(x, y, w, h);

      const lit = Math.random() > (night ? 0.36 : 0.72);
      if (lit) {
        ctx.fillStyle = Math.random() > 0.82 ? accentHex : (night ? "#fde68a" : "#e0f2fe");
        ctx.globalAlpha = night ? 0.78 : 0.38;
        ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
        ctx.globalAlpha = 1;
      }

      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 2, y + h - 2);
      ctx.lineTo(x + w - 2, y + 2);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createTree(rng, style = "pine") {
  const g = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3222, roughness: 0.92 });
  const scale = 0.8 + rng() * 0.75;

  if (style === "pine") {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.48, 3.6, 7), trunkMat);
    trunk.position.y = 1.8;
    trunk.castShadow = true;
    g.add(trunk);

    const leafMat = new THREE.MeshStandardMaterial({ color: rng() > 0.5 ? 0x1b4332 : 0x234e37, roughness: 0.86 });
    for (let i = 0; i < 3; i++) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(3.2 - i * 0.65, 4.4, 8), leafMat);
      cone.position.y = 4.6 + i * 2.1;
      cone.castShadow = true;
      g.add(cone);
    }
  } else {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.52, 4.2, 7), trunkMat);
    trunk.position.y = 2.1;
    trunk.castShadow = true;
    g.add(trunk);

    const leafMat = new THREE.MeshStandardMaterial({ color: rng() > 0.5 ? 0x2d6a4f : 0x3b7a57, roughness: 0.82 });
    const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(3.4, 1), leafMat);
    crown.position.y = 5.8;
    crown.scale.set(1.15, 0.85, 1.15);
    crown.castShadow = true;
    g.add(crown);
  }
  g.scale.setScalar(scale);
  return g;
}

function createGarage(x, z, rotY, accentHex) {
  const g = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.75, metalness: 0.2 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, metalness: 0.4 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.5, metalness: 0.65 });

  const box = new THREE.Mesh(new THREE.BoxGeometry(11, 4.4, 7.2), wallMat);
  box.position.y = 2.2;
  box.castShadow = true;
  box.receiveShadow = true;
  g.add(box);

  // Скатная крыша с козырьком
  const roof = new THREE.Mesh(new THREE.BoxGeometry(11.8, 0.45, 7.9), roofMat);
  roof.position.set(0, 4.55, 0);
  roof.rotation.x = 0.08;
  roof.castShadow = true;
  g.add(roof);

  // Рольставни ворот
  for (const gx of [-2.6, 2.6]) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(4.1, 3.1, 0.22), doorMat);
    door.position.set(gx, 1.55, 3.62);
    g.add(door);
  }
  const strip = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.22, 0.25), new THREE.MeshBasicMaterial({ color: accentHex }));
  strip.position.set(0, 3.55, 3.63);
  g.add(strip);

  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  return g;
}

function createBuildingWithRoof(x, z, w, d, h, tex, roofColor, trimColor, night) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.48,
    metalness: 0.35,
    emissive: new THREE.Color(night ? 0x172554 : 0x000000),
    emissiveMap: night ? tex : null,
    emissiveIntensity: night ? 0.85 : 0,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  body.position.y = h / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // Обязательная крыша + парапет
  const roofMat = new THREE.MeshStandardMaterial({ color: roofColor, roughness: 0.72, metalness: 0.25 });
  const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 0.7, d + 0.5), roofMat);
  roof.position.y = h + 0.35;
  roof.castShadow = true;
  roof.receiveShadow = true;
  g.add(roof);

  // Блоки вентиляции / лифтовая надстройка
  const penthouse = new THREE.Mesh(new THREE.BoxGeometry(w * 0.36, 2.4, d * 0.34), roofMat);
  penthouse.position.set(w * 0.12, h + 1.8, -d * 0.1);
  penthouse.castShadow = true;
  g.add(penthouse);

  if (night && trimColor) {
    const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.65, 0.32, d + 0.65), new THREE.MeshBasicMaterial({ color: trimColor }));
    trim.position.y = h + 0.72;
    g.add(trim);
  }
  g.position.set(x, 0, z);
  return g;
}

export function buildWorld(scene, mapSpec, weatherSpec) {
  const worldGroup = new THREE.Group();
  const colliders = [];
  const halfBound = mapSpec.size / 2;

  let seed = mapSpec.id.split("").reduce((a, ch) => a + ch.charCodeAt(0) * 131, 7);
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  scene.background = new THREE.Color(weatherSpec.skyHorizon);
  scene.fog = new THREE.Fog(weatherSpec.fog, weatherSpec.fogNear, weatherSpec.fogFar);
  worldGroup.add(createSkyDome(weatherSpec));

  const hemi = new THREE.HemisphereLight(
    weatherSpec.night ? 0x475569 : 0xdbeafe,
    weatherSpec.night ? 0x0b1018 : 0x3f4d3f,
    weatherSpec.ambient
  );
  worldGroup.add(hemi);

  const sun = new THREE.DirectionalLight(weatherSpec.sunColor, weatherSpec.sunIntensity);
  sun.position.set(130, 140 * Math.max(0.28, weatherSpec.sunElev), 95);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 25;
  sun.shadow.camera.far = 520;
  const shadowSpan = 190;
  sun.shadow.camera.left = -shadowSpan;
  sun.shadow.camera.right = shadowSpan;
  sun.shadow.camera.top = shadowSpan;
  sun.shadow.camera.bottom = -shadowSpan;
  worldGroup.add(sun);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(mapSpec.size + 120, mapSpec.size + 120),
    new THREE.MeshStandardMaterial({
      color: mapSpec.groundColor,
      roughness: weatherSpec.rain ? 0.24 : 0.88,
      metalness: weatherSpec.rain ? 0.42 : 0.06,
    })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  worldGroup.add(ground);

  const roadMat = new THREE.MeshStandardMaterial({
    color: mapSpec.roadColor,
    roughness: weatherSpec.rain ? 0.16 : 0.72,
    metalness: weatherSpec.rain ? 0.5 : 0.1,
  });
  const stripeMat = new THREE.MeshBasicMaterial({ color: weatherSpec.night ? 0xfacc15 : 0xe2e8f0 });
  const roadPositions = [-156, -78, 0, 78, 156];
  const roadWidth = 22;

  for (const pos of roadPositions) {
    const hRoad = new THREE.Mesh(new THREE.PlaneGeometry(mapSpec.size, roadWidth), roadMat);
    hRoad.rotation.x = -Math.PI / 2;
    hRoad.position.set(0, 0.02, pos);
    hRoad.receiveShadow = true;
    worldGroup.add(hRoad);

    const vRoad = new THREE.Mesh(new THREE.PlaneGeometry(roadWidth, mapSpec.size), roadMat);
    vRoad.rotation.x = -Math.PI / 2;
    vRoad.position.set(pos, 0.03, 0);
    vRoad.receiveShadow = true;
    worldGroup.add(vRoad);

    for (let s = -halfBound + 18; s < halfBound - 18; s += 18) {
      const dashH = new THREE.Mesh(new THREE.PlaneGeometry(8, 0.4), stripeMat);
      dashH.rotation.x = -Math.PI / 2;
      dashH.position.set(s, 0.05, pos);
      worldGroup.add(dashH);

      const dashV = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 8), stripeMat);
      dashV.rotation.x = -Math.PI / 2;
      dashV.position.set(pos, 0.05, s);
      worldGroup.add(dashV);
    }
  }

  // Кольцевая дрифт-площадка в центре
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(24, 25.5, 48),
    new THREE.MeshBasicMaterial({ color: mapSpec.id === "city" ? 0x38bdf8 : 0xf59e0b })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(0, 0.06, 0);
  worldGroup.add(ring);

  // Периметр
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65 });
  for (const [wx, wz, ww, wd] of [
    [0, -halfBound, mapSpec.size, 3],
    [0, halfBound, mapSpec.size, 3],
    [-halfBound, 0, 3, mapSpec.size],
    [halfBound, 0, 3, mapSpec.size],
  ]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, 3.2, wd), wallMat);
    wall.position.set(wx, 1.6, wz);
    wall.castShadow = true;
    wall.receiveShadow = true;
    worldGroup.add(wall);
  }

  const addBoxCollider = (x, z, w, d, h) => {
    colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, x, z, w, d, h });
  };

  const blocks = [-195, -117, -39, 39, 117, 195];
  const facadeA = createFacadeTexture(10, 6, "#38bdf8", weatherSpec.night);
  const facadeB = createFacadeTexture(7, 5, "#f59e0b", weatherSpec.night);
  const facadeC = createFacadeTexture(14, 7, "#a855f7", weatherSpec.night);
  const facades = [facadeA, facadeB, facadeC];

  for (const bx of blocks) {
    for (const bz of blocks) {
      if (Math.hypot(bx, bz) < 42) continue;

      if (mapSpec.id === "city") {
        const w = 26 + rng() * 14;
        const d = 26 + rng() * 14;
        const h = 24 + rng() * 68;
        const trim = weatherSpec.night ? (rng() > 0.5 ? 0x38bdf8 : 0x3b82f6) : null;
        worldGroup.add(createBuildingWithRoof(bx, bz, w, d, h, facades[Math.floor(rng() * 3)], 0x1e293b, trim, weatherSpec.night));
        addBoxCollider(bx, bz, w, d, h);
      } else if (mapSpec.id === "canyon") {
        if (rng() > 0.45) {
          for (let i = 0; i < 6; i++) {
            const tree = createTree(rng, "pine");
            const tx = bx + (rng() - 0.5) * 34;
            const tz = bz + (rng() - 0.5) * 34;
            tree.position.set(tx, 0, tz);
            worldGroup.add(tree);
            addBoxCollider(tx, tz, 2.2, 2.2, 6);
          }
        } else {
          const w = 22 + rng() * 16;
          const d = 22 + rng() * 16;
          const h = 14 + rng() * 30;
          const rock = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: 0x57534e, roughness: 0.94 }));
          rock.position.set(bx, h / 2, bz);
          rock.castShadow = true;
          rock.receiveShadow = true;
          worldGroup.add(rock);
          addBoxCollider(bx, bz, w, d, h);
        }
      } else if (mapSpec.id === "dockyard") {
        const w = 32;
        const d = 18;
        const h = 8 + Math.floor(rng() * 3) * 4.5;
        worldGroup.add(createBuildingWithRoof(bx, bz, w, d, h, facadeB, 0x334155, weatherSpec.night ? 0xf59e0b : null, weatherSpec.night));
        addBoxCollider(bx, bz, w, d, h);
      } else if (mapSpec.id === "industrial") {
        const w = 34;
        const d = 24;
        const h = 12 + rng() * 20;
        worldGroup.add(createBuildingWithRoof(bx, bz, w, d, h, facadeA, 0x27272a, weatherSpec.night ? 0x38bdf8 : null, weatherSpec.night));
        addBoxCollider(bx, bz, w, d, h);
        if (rng() > 0.55) {
          const pipe = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.8, h + 16, 10), new THREE.MeshStandardMaterial({ color: 0x3f3f46, metalness: 0.6, roughness: 0.5 }));
          pipe.position.set(bx + w * 0.45, (h + 16) / 2, bz - d * 0.35);
          pipe.castShadow = true;
          worldGroup.add(pipe);
        }
      } else {
        // Прибрежное шоссе: деревья + павильоны
        if (rng() > 0.35) {
          for (let i = 0; i < 5; i++) {
            const tree = createTree(rng, "broad");
            const tx = bx + (rng() - 0.5) * 32;
            const tz = bz + (rng() - 0.5) * 32;
            tree.position.set(tx, 0, tz);
            worldGroup.add(tree);
            addBoxCollider(tx, tz, 2.4, 2.4, 6);
          }
        } else {
          const w = 24;
          const d = 18;
          const h = 10 + rng() * 14;
          worldGroup.add(createBuildingWithRoof(bx, bz, w, d, h, facadeC, 0x334155, null, weatherSpec.night));
          addBoxCollider(bx, bz, w, d, h);
        }
      }
    }
  }

  // Гаражные боксы вдоль магистралей
  const garageSpots = [
    [-39, -62, 0],
    [39, -62, 0],
    [-117, 62, Math.PI],
    [117, 62, Math.PI],
  ];
  for (const [gx, gz, rot] of garageSpots) {
    const garage = createGarage(gx, gz, rot, mapSpec.id === "city" ? 0x38bdf8 : 0xf59e0b);
    worldGroup.add(garage);
    addBoxCollider(gx, gz, 11.4, 7.6, 4.6);
  }

  // Дождь
  let rain = null;
  if (weatherSpec.rain) {
    const count = 2200;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (rng() - 0.5) * 200;
      positions[i * 3 + 1] = rng() * 60;
      positions[i * 3 + 2] = (rng() - 0.5) * 200;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    rain = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xbae6fd, size: 0.42, transparent: true, opacity: 0.65 }));
    worldGroup.add(rain);
  }

  scene.add(worldGroup);
  return { worldGroup, colliders, halfBound, rain };
}
