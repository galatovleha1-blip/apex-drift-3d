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
    handbrake: false,
    nitro: 100,
    nitroActive: false,
    bodyRoll: 0,
    bodyPitch: 0,
    wheelSpin: 0,
    crashed: 0,
    rpm: 0.15,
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

  car.handbrake = !!input.handbrake;

  // Nitro
  const wantsNitro = input.nitro && car.nitro > 3 && input.throttle > 0;
  car.nitroActive = wantsNitro;
  if (wantsNitro) {
    car.nitro = Math.max(0, car.nitro - dt * 24);
  } else {
    car.nitro = Math.min(100, car.nitro + dt * (car.drifting ? 18 : 7));
  }

  // Realistic speed curve & aerodynamic drag
  const maxSpd = spec.maxSpeed * (wantsNitro ? 1.34 : 1.0);
  const baseAccel = spec.accel * (wantsNitro ? 1.55 : 1.0);
  const speedRatio = Math.min(1, Math.abs(fwd) / (maxSpd + 0.001));

  if (input.throttle > 0) {
    // High torque off the line, tapering smoothly toward top speed
    const torqueCurve = 1.0 - 0.52 * Math.pow(speedRatio, 1.7);
    fwd += baseAccel * torqueCurve * input.throttle * dt;
  } else if (input.throttle < 0) {
    if (fwd > 2.5) {
      fwd -= baseAccel * 1.55 * dt;
    } else {
      fwd += baseAccel * 0.58 * input.throttle * dt;
    }
  } else {
    // Rolling resistance + aero drag
    fwd *= Math.pow(0.58, dt);
    fwd -= Math.sign(fwd) * (fwd * fwd) * 0.0014 * dt;
  }

  if (input.handbrake) {
    // Gentle slowdown so you can initiate high-speed drifts without stalling
    fwd *= Math.pow(0.76, dt);
  }

  // Aero drag limit
  fwd = Math.max(-maxSpd * 0.36, Math.min(maxSpd, fwd));

  // Steering (progressive, smoother at high speed)
  const targetSteer = input.steer;
  const steerResp = Math.abs(targetSteer) > Math.abs(car.steer) ? 9.5 : 12.5;
  car.steer += (targetSteer - car.steer) * Math.min(1, dt * steerResp);

  const speedFactor = Math.min(1, Math.abs(fwd) / 6.5);
  const dirSign = fwd >= -0.5 ? 1 : -1;
  const highSpeedFactor = 1.0 - 0.22 * Math.min(1, Math.abs(fwd) / 70);
  const handbrakeTurnBoost = input.handbrake ? 1.38 : 1.0;
  const driftTurnBoost = Math.abs(lat) > 4 ? 1.18 : 1.0;
  const targetAngVel =
    car.steer * spec.turnRate * speedFactor * highSpeedFactor * dirSign * handbrakeTurnBoost * driftTurnBoost;

  car.angularVel += (targetAngVel - car.angularVel) * Math.min(1, dt * (assist ? 9.0 : 12.5));
  car.angle += car.angularVel * dt;

  // Recompute basis after rotation
  const nfX = Math.sin(car.angle);
  const nfZ = Math.cos(car.angle);
  const nrX = Math.cos(car.angle);
  const nrZ = -Math.sin(car.angle);

  // High-speed drift grip model
  const wetGrip = weather.gripMult;
  const isPowerSliding = input.throttle > 0 && Math.abs(car.steer) > 0.35 && Math.abs(fwd) > 18;
  let latKeep = input.handbrake
    ? spec.driftGrip
    : isPowerSliding
    ? Math.max(spec.normalGrip, spec.driftGrip - 0.015)
    : spec.normalGrip;

  if (Math.abs(lat) > 4.5 && Math.abs(car.steer) > 0.12) {
    latKeep = Math.max(latKeep, spec.driftGrip);
  }
  latKeep = Math.min(0.988, latKeep * wetGrip);

  lat *= Math.pow(latKeep, dt * 60 * 0.24);

  // Drift kick on handbrake OR aggressive power-slide at high speed
  if (input.handbrake && Math.abs(car.steer) > 0.18 && Math.abs(fwd) > 6) {
    lat -= car.steer * (9.5 + Math.abs(fwd) * 0.12) * dt;
  } else if (isPowerSliding && Math.abs(fwd) > 22) {
    lat -= car.steer * (4.2 + Math.abs(fwd) * 0.07) * dt;
  }

  // Drift assist stabilizes extreme spin-outs while preserving big angles
  if (assist) {
    const maxLat = Math.max(10, Math.abs(fwd) * 1.05);
    if (Math.abs(lat) > maxLat) {
      lat *= Math.pow(0.35, dt);
    }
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

  // AABB collisions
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

  // Metrics & suspension visuals
  car.forwardSpeed = fwd;
  car.lateralSpeed = lat;
  car.speed = Math.hypot(car.vx, car.vz);
  car.driftAngle = car.speed > 4 ? Math.abs((Math.atan2(lat, Math.abs(fwd) + 0.001) * 180) / Math.PI) : 0;
  car.drifting = car.speed > 7 && car.driftAngle > 12;
  car.wheelSpin += fwd * dt * 0.92;

  const kmh = car.speed * 3.8;
  const gearProgress = (kmh % 42) / 42;
  car.rpm = Math.min(1, Math.max(0.16, 0.2 + gearProgress * 0.78 + (car.drifting ? 0.14 : 0)));

  const targetRoll = Math.max(-0.16, Math.min(0.16, -lat * 0.0068 - car.steer * 0.045));
  const targetPitch = Math.max(
    -0.085,
    Math.min(0.085, (input.throttle > 0 ? -0.045 : input.throttle < 0 ? 0.055 : 0) + (wantsNitro ? -0.032 : 0))
  );
  car.bodyRoll += (targetRoll - car.bodyRoll) * Math.min(1, dt * 8.5);
  car.bodyPitch += (targetPitch - car.bodyPitch) * Math.min(1, dt * 8.5);
  car.crashed = hitStrength;

  return hitStrength;
}
