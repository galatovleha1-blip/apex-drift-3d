export function createCarState(x = 0, z = 0, angle = 0) {
  return {
    x,
    z,
    vx: 0,
    vz: 0,
    angle,
    angularVel: 0,
    steer: 0,
    speed: 0,
    forwardSpeed: 0,
    lateralSpeed: 0,
    driftAngle: 0,
    drifting: false,
    nitro: 100,
    nitroActive: false,
    bodyRoll: 0,
    bodyPitch: 0,
    wheelSpin: 0,
    crashed: 0,
  };
}

export function stepCarPhysics(car, input, spec, weather, assist, colliders, halfBound, dt) {
  const forwardX = Math.sin(car.angle);
  const forwardZ = Math.cos(car.angle);
  const rightX = Math.cos(car.angle);
  const rightZ = -Math.sin(car.angle);

  // Decompose velocity into forward & lateral components
  let fwd = car.vx * forwardX + car.vz * forwardZ;
  let lat = car.vx * rightX + car.vz * rightZ;

  // Nitro
  const wantsNitro = input.nitro && car.nitro > 4 && input.throttle > 0;
  car.nitroActive = wantsNitro;
  if (wantsNitro) {
    car.nitro = Math.max(0, car.nitro - dt * 28);
  } else {
    car.nitro = Math.min(100, car.nitro + dt * (car.drifting ? 15 : 6));
  }

  // Throttle & Brake
  const maxSpd = spec.maxSpeed * (wantsNitro ? 1.32 : 1);
  const accel = spec.accel * (wantsNitro ? 1.55 : 1);
  if (input.throttle > 0) {
    fwd += accel * input.throttle * dt;
  } else if (input.throttle < 0) {
    if (fwd > 2) {
      fwd -= accel * 1.4 * dt;
    } else {
      fwd += accel * 0.55 * input.throttle * dt;
    }
  } else {
    fwd *= Math.pow(0.42, dt);
  }

  if (input.handbrake) {
    fwd *= Math.pow(0.62, dt);
  }

  fwd = Math.max(-maxSpd * 0.35, Math.min(maxSpd, fwd));

  // Steering
  const targetSteer = input.steer;
  car.steer += (targetSteer - car.steer) * Math.min(1, dt * 10);

  const speedFactor = Math.min(1, Math.abs(fwd) / 8);
  const dirSign = fwd >= -0.5 ? 1 : -1;
  const handbrakeTurnBoost = input.handbrake ? 1.32 : 1;
  const driftTurnBoost = Math.abs(lat) > 4 ? 1.16 : 1;
  const targetAngVel = car.steer * spec.turnRate * speedFactor * dirSign * handbrakeTurnBoost * driftTurnBoost;

  // Smooth angular velocity for buttery drift transitions
  car.angularVel += (targetAngVel - car.angularVel) * Math.min(1, dt * (assist ? 9.5 : 13));
  car.angle += car.angularVel * dt;

  // Recompute forward/right basis after turning
  const nfX = Math.sin(car.angle);
  const nfZ = Math.cos(car.angle);
  const nrX = Math.cos(car.angle);
  const nrZ = -Math.sin(car.angle);

  // Grip / Lateral slip
  const wetGrip = weather.gripMult;
  let latKeep = input.handbrake ? spec.driftGrip : spec.normalGrip;
  if (Math.abs(lat) > 5 && Math.abs(car.steer) > 0.15) {
    latKeep = Math.max(latKeep, spec.driftGrip);
  }
  latKeep = Math.min(0.985, latKeep * wetGrip);

  lat *= Math.pow(latKeep, dt * 60 * 0.28);

  // Slight drift kick when handbrake + steer
  if (input.handbrake && Math.abs(car.steer) > 0.2 && Math.abs(fwd) > 8) {
    lat -= car.steer * 8.5 * dt;
  }

  // Drift assist stabilizes extreme spin-outs
  if (assist && Math.abs(lat) > Math.abs(fwd) * 0.95) {
    lat *= Math.pow(0.28, dt);
  }

  // Recompose world velocity
  car.vx = nfX * fwd + nrX * lat;
  car.vz = nfZ * fwd + nrZ * lat;

  // Integrate position
  car.x += car.vx * dt;
  car.z += car.vz * dt;

  // World bounds
  let hitStrength = 0;
  const margin = 3.2;
  if (car.x > halfBound - margin) {
    car.x = halfBound - margin;
    hitStrength = Math.max(hitStrength, Math.abs(car.vx) / 40);
    car.vx *= -0.35;
  } else if (car.x < -halfBound + margin) {
    car.x = -halfBound + margin;
    hitStrength = Math.max(hitStrength, Math.abs(car.vx) / 40);
    car.vx *= -0.35;
  }
  if (car.z > halfBound - margin) {
    car.z = halfBound - margin;
    hitStrength = Math.max(hitStrength, Math.abs(car.vz) / 40);
    car.vz *= -0.35;
  } else if (car.z < -halfBound + margin) {
    car.z = -halfBound + margin;
    hitStrength = Math.max(hitStrength, Math.abs(car.vz) / 40);
    car.vz *= -0.35;
  }

  // Building / obstacle AABB collisions
  const carRadius = 1.65;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const nearestX = Math.max(c.minX, Math.min(car.x, c.maxX));
    const nearestZ = Math.max(c.minZ, Math.min(car.z, c.maxZ));
    const dx = car.x - nearestX;
    const dz = car.z - nearestZ;
    const distSq = dx * dx + dz * dz;
    if (distSq < carRadius * carRadius) {
      const dist = Math.sqrt(distSq) || 0.001;
      const nx = dx / dist;
      const nz = dz / dist;
      const overlap = carRadius - dist;
      car.x += nx * overlap;
      car.z += nz * overlap;

      const vn = car.vx * nx + car.vz * nz;
      if (vn < 0) {
        hitStrength = Math.max(hitStrength, Math.min(1, Math.abs(vn) / 28));
        car.vx -= 1.45 * vn * nx;
        car.vz -= 1.45 * vn * nz;
        car.vx *= 0.72;
        car.vz *= 0.72;
      }
    }
  }

  // Metrics & visuals
  car.forwardSpeed = fwd;
  car.lateralSpeed = lat;
  car.speed = Math.hypot(car.vx, car.vz);
  car.driftAngle = car.speed > 4 ? Math.abs((Math.atan2(lat, Math.abs(fwd) + 0.001) * 180) / Math.PI) : 0;
  car.drifting = car.speed > 8 && car.driftAngle > 14;
  car.wheelSpin += fwd * dt * 0.9;

  const targetRoll = Math.max(-0.14, Math.min(0.14, -lat * 0.0065 - car.steer * 0.04));
  const targetPitch = Math.max(-0.07, Math.min(0.07, (input.throttle > 0 ? -0.04 : input.throttle < 0 ? 0.05 : 0) + (wantsNitro ? -0.03 : 0)));
  car.bodyRoll += (targetRoll - car.bodyRoll) * Math.min(1, dt * 8);
  car.bodyPitch += (targetPitch - car.bodyPitch) * Math.min(1, dt * 8);
  car.crashed = hitStrength;

  return hitStrength;
}
