import * as THREE from "three";

function createWindowTexture(colorHex) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#111827";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let y = 10; y < 246; y += 18) {
    for (let x = 10; x < 118; x += 18) {
      const lit = Math.random() > 0.35;
      if (lit) {
        ctx.fillStyle = Math.random() > 0.25 ? colorHex : "#fde68a";
        ctx.globalAlpha = 0.55 + Math.random() * 0.4;
        ctx.fillRect(x, y, 10, 10);
      }
    }
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function buildWorld(scene, mapSpec, weatherSpec) {
  const worldGroup = new THREE.Group();
  const colliders = [];
  const halfBound = mapSpec.size / 2;

  // Sky & Fog
  scene.background = new THREE.Color(weatherSpec.sky);
  scene.fog = new THREE.Fog(weatherSpec.fog, weatherSpec.fogNear, weatherSpec.fogFar);

  // Lights
  const hemi = new THREE.HemisphereLight(
    weatherSpec.night ? 0x3b4d78 : 0xcbe8ff,
    weatherSpec.night ? 0x0b0f18 : 0x3c4a3e,
    weatherSpec.ambient
  );
  worldGroup.add(hemi);

  const sun = new THREE.DirectionalLight(weatherSpec.sunColor, weatherSpec.sunIntensity);
  sun.position.set(85, 110, 65);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 320;
  const d = 115;
  sun.shadow.camera.left = -d;
  sun.shadow.camera.right = d;
  sun.shadow.camera.top = d;
  sun.shadow.camera.bottom = -d;
  worldGroup.add(sun);

  // Ground
  const groundMat = new THREE.MeshStandardMaterial({
    color: mapSpec.groundColor,
    roughness: weatherSpec.rain ? 0.28 : 0.85,
    metalness: weatherSpec.rain ? 0.35 : 0.05,
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(mapSpec.size + 40, mapSpec.size + 40), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  worldGroup.add(ground);

  // Road grid
  const roadMat = new THREE.MeshStandardMaterial({
    color: mapSpec.roadColor,
    roughness: weatherSpec.rain ? 0.18 : 0.72,
    metalness: weatherSpec.rain ? 0.45 : 0.08,
  });
  const stripeMat = new THREE.MeshBasicMaterial({ color: weatherSpec.night ? 0xfbbf24 : 0xe2e8f0 });
  const roadPositions = [-84, -28, 28, 84];
  const roadWidth = 18;

  for (const pos of roadPositions) {
    const hRoad = new THREE.Mesh(new THREE.PlaneGeometry(mapSpec.size, roadWidth), roadMat);
    hRoad.rotation.x = -Math.PI / 2;
    hRoad.position.set(0, 0.02, pos);
    hRoad.receiveShadow = true;
    worldGroup.add(hRoad);

    const vRoad = new THREE.Mesh(new THREE.PlaneGeometry(roadWidth, mapSpec.size), roadMat);
    vRoad.rotation.x = -Math.PI / 2;
    vRoad.position.set(pos, 0.025, 0);
    vRoad.receiveShadow = true;
    worldGroup.add(vRoad);

    // Center dashed lines
    for (let s = -halfBound + 12; s < halfBound - 12; s += 14) {
      const dashH = new THREE.Mesh(new THREE.PlaneGeometry(6, 0.35), stripeMat);
      dashH.rotation.x = -Math.PI / 2;
      dashH.position.set(s, 0.04, pos);
      worldGroup.add(dashH);

      const dashV = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 6), stripeMat);
      dashV.rotation.x = -Math.PI / 2;
      dashV.position.set(pos, 0.04, s);
      worldGroup.add(dashV);
    }
  }

  // Central Drift Plaza
  const plaza = new THREE.Mesh(new THREE.CircleGeometry(24, 36), roadMat);
  plaza.rotation.x = -Math.PI / 2;
  plaza.position.set(0, 0.03, 0);
  plaza.receiveShadow = true;
  worldGroup.add(plaza);

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(15, 16, 40),
    new THREE.MeshBasicMaterial({ color: mapSpec.id === "city" ? 0x38bdf8 : 0xf59e0b })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(0, 0.05, 0);
  worldGroup.add(ring);

  // Perimeter Guardrails
  const wallMat = new THREE.MeshStandardMaterial({
    color: mapSpec.id === "city" ? 0x334155 : 0x52525b,
    roughness: 0.6,
  });
  const wallH = 2.6;
  const walls = [
    [0, -halfBound, mapSpec.size, 2],
    [0, halfBound, mapSpec.size, 2],
    [-halfBound, 0, 2, mapSpec.size],
    [halfBound, 0, 2, mapSpec.size],
  ];
  for (const [wx, wz, ww, wd] of walls) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, wallH, wd), wallMat);
    wall.position.set(wx, wallH / 2, wz);
    wall.castShadow = true;
    wall.receiveShadow = true;
    worldGroup.add(wall);
  }

  const addBoxCollider = (x, z, w, d, h) => {
    colliders.push({
      minX: x - w / 2,
      maxX: x + w / 2,
      minZ: z - d / 2,
      maxZ: z + d / 2,
      x,
      z,
      w,
      d,
      h,
    });
  };

  // Block centers between roads: [-112, -56, 0, 56, 112]
  const blocks = [-112, -56, 56, 112];
  const neonColors = ["#38bdf8", "#a855f7", "#ff4d6d", "#22d3ee"];

  if (mapSpec.id === "city") {
    const winTexA = createWindowTexture(neonColors[0]);
    const winTexB = createWindowTexture(neonColors[1]);
    const winTexC = createWindowTexture(neonColors[2]);
    const textures = [winTexA, winTexB, winTexC];

    for (const bx of blocks) {
      for (const bz of blocks) {
        if (Math.abs(bx) < 35 && Math.abs(bz) < 35) continue;
        const w = 18 + Math.random() * 11;
        const d = 18 + Math.random() * 11;
        const h = 18 + Math.random() * 44;
        const tex = textures[Math.floor(Math.random() * textures.length)];
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.45,
          metalness: 0.35,
          emissive: new THREE.Color(weatherSpec.night ? 0x1e293b : 0x000000),
          emissiveMap: weatherSpec.night ? tex : null,
          emissiveIntensity: weatherSpec.night ? 0.95 : 0,
        });
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        b.position.set(bx, h / 2, bz);
        b.castShadow = true;
        b.receiveShadow = true;
        worldGroup.add(b);
        addBoxCollider(bx, bz, w, d, h);

        // Glowing neon roof trim
        if (weatherSpec.night) {
          const trimColor = new THREE.Color(neonColors[Math.floor(Math.random() * neonColors.length)]);
          const trim = new THREE.Mesh(
            new THREE.BoxGeometry(w + 0.3, 0.5, d + 0.3),
            new THREE.MeshBasicMaterial({ color: trimColor })
          );
          trim.position.set(bx, h - 0.6, bz);
          worldGroup.add(trim);
        }
      }
    }
  } else if (mapSpec.id === "canyon") {
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x57534e, roughness: 0.95 });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.9 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });

    for (const bx of blocks) {
      for (const bz of blocks) {
        if (Math.random() > 0.32) {
          const w = 16 + Math.random() * 12;
          const d = 16 + Math.random() * 12;
          const h = 10 + Math.random() * 24;
          const rock = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), rockMat);
          rock.position.set(bx, h / 2, bz);
          rock.castShadow = true;
          rock.receiveShadow = true;
          worldGroup.add(rock);
          addBoxCollider(bx, bz, w, d, h);
        } else {
          // Pine trees cluster
          for (let i = 0; i < 4; i++) {
            const tx = bx + (Math.random() - 0.5) * 20;
            const tz = bz + (Math.random() - 0.5) * 20;
            const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.6, 3.2, 6), trunkMat);
            trunk.position.set(tx, 1.6, tz);
            worldGroup.add(trunk);
            const foliage = new THREE.Mesh(new THREE.ConeGeometry(2.8, 7.5, 7), leafMat);
            foliage.position.set(tx, 6.2, tz);
            foliage.castShadow = true;
            worldGroup.add(foliage);
            addBoxCollider(tx, tz, 2.0, 2.0, 5);
          }
        }
      }
    }
  } else {
    // Dockyard containers & warehouses
    const colors = [0xef4444, 0x3b82f6, 0xf59e0b, 0x10b981, 0x64748b];
    for (const bx of blocks) {
      for (const bz of blocks) {
        const stacks = 1 + Math.floor(Math.random() * 3);
        const w = 22;
        const d = 10;
        const h = stacks * 4.2;
        const mat = new THREE.MeshStandardMaterial({
          color: colors[Math.floor(Math.random() * colors.length)],
          roughness: 0.6,
          metalness: 0.25,
        });
        const cont = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        cont.position.set(bx, h / 2, bz);
        cont.castShadow = true;
        cont.receiveShadow = true;
        worldGroup.add(cont);
        addBoxCollider(bx, bz, w, d, h);
      }
    }
  }

  // Street lamps along major intersections
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.6 });
  const bulbMat = new THREE.MeshBasicMaterial({ color: weatherSpec.night ? 0xe0f2fe : 0xfef3c7 });
  for (const x of [-40, 40, -96, 96]) {
    for (const z of [-40, 40]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 8.5, 6), poleMat);
      pole.position.set(x, 4.25, z);
      worldGroup.add(pole);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), bulbMat);
      bulb.position.set(x, 8.6, z);
      worldGroup.add(bulb);
      if (weatherSpec.night && Math.abs(x) < 60) {
        const light = new THREE.PointLight(mapSpec.id === "city" ? 0x38bdf8 : 0xffedd5, 16, 36);
        light.position.set(x, 8.2, z);
        worldGroup.add(light);
      }
    }
  }

  // Rain particles
  let rain = null;
  if (weatherSpec.rain) {
    const count = 1400;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 140;
      positions[i * 3 + 1] = Math.random() * 48;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 140;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xbde0fe,
      size: 0.35,
      transparent: true,
      opacity: 0.65,
    });
    rain = new THREE.Points(geo, mat);
    worldGroup.add(rain);
  }

  scene.add(worldGroup);
  return { worldGroup, colliders, halfBound, rain };
}
