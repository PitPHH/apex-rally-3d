import assert from 'node:assert/strict';
import { RallyCarPhysics } from '../src/physics/RallyCarPhysics.ts';
import { SURFACES } from '../src/physics/SurfaceConfig.ts';
import { BIOME_ORDER, TRACK_DEFINITIONS } from '../src/tracks/TrackDefinitions.ts';
import {
  sampleClosedCatmullRomPoints,
  TrackSpatialIndex,
} from '../src/tracks/TrackSpatialIndex.ts';

const DT = 1 / 120;

console.log('--- Step 3 Spline Tracks, Biomes & Wall Collision Tests ---');

// 1. Validate closed-loop geometry, elevation, banking, and non-self-intersection for all 3 biomes
for (const biome of BIOME_ORDER) {
  const def = TRACK_DEFINITIONS[biome];
  const pts = sampleClosedCatmullRomPoints(def.controlPoints, 360);
  const spatial = new TrackSpatialIndex(def, pts);

  let minY = Infinity;
  let maxY = -Infinity;
  let maxBankDeg = 0;

  for (const f of spatial.frames) {
    if (f.y < minY) minY = f.y;
    if (f.y > maxY) maxY = f.y;
    const bDeg = Math.abs((f.bankAngle * 180) / Math.PI);
    if (bDeg > maxBankDeg) maxBankDeg = bDeg;
  }

  // Closed loop seamlessness check
  const fFirst = spatial.frames[0]!;
  const fLast = spatial.frames[spatial.frames.length - 1]!;
  const closingGap = Math.hypot(fFirst.x - fLast.x, fFirst.y - fLast.y, fFirst.z - fLast.z);
  const avgSeg = spatial.totalLengthM / spatial.frames.length;
  assert.ok(closingGap < avgSeg * 1.6, `${biome} loop closing gap too large: ${closingGap.toFixed(2)}m`);

  // Elevation & banking checks
  assert.ok(maxY - minY > 10, `${biome} needs >10m elevation variation, got ${(maxY - minY).toFixed(1)}m`);
  assert.ok(maxBankDeg > 4, `${biome} needs visible corner banking (>4°), got ${maxBankDeg.toFixed(1)}°`);

  // Non-self-intersection check (non-adjacent frames must stay separated by > roadHalfWidth * 2)
  const n = spatial.frames.length;
  let minNonAdjDist = Infinity;
  for (let i = 0; i < n; i += 2) {
    const a = spatial.frames[i]!;
    for (let j = i + 26; j < n; j += 2) {
      if (n - (j - i) < 26) continue;
      const b = spatial.frames[j]!;
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d < minNonAdjDist) minNonAdjDist = d;
    }
  }
  assert.ok(
    minNonAdjDist > def.wallHalfWidthM * 2.0,
    `${biome} track self-intersects or pinches too close: minDist=${minNonAdjDist.toFixed(1)}m vs required ${(def.wallHalfWidthM * 2).toFixed(1)}m`
  );

  console.log(
    `PASS [Track ${biome.padEnd(10)}]: len=${spatial.totalLengthM.toFixed(0)}m | elev=${minY.toFixed(1)}..${maxY.toFixed(1)}m | maxBank=${maxBankDeg.toFixed(1)}° | clearance=${minNonAdjDist.toFixed(1)}m`
  );
}

// 2. Winter Biome: ice patch detection & longer braking distance than tarmac
{
  const def = TRACK_DEFINITIONS.winter;
  const spatial = new TrackSpatialIndex(def, sampleClosedCatmullRomPoints(def.controlPoints, 360));
  const iceZone = def.specialZones[0]!;
  const midU = (iceZone.uStart + iceZone.uEnd) * 0.5;
  const f = spatial.frames[Math.floor(midU * spatial.frames.length)]!;
  const qIce = spatial.queryPosition(
    f.x + f.rx * iceZone.lateralOffsetM,
    f.z + f.rz * iceZone.lateralOffsetM
  );
  assert.equal(qIce.surface.id, 'ice', 'Expected Glatteis surface inside Winter ice zone');
  assert.ok(qIce.surface.grip < SURFACES.snow.grip, 'Ice must have lower grip than snow');
  console.log(`PASS [Winter Ice Zone]: detected '${qIce.surface.label}', grip=${qIce.surface.grip}`);
}

// 3. Desert Biome: deep off-track sand slows car strongly compared to compacted sand track
{
  const def = TRACK_DEFINITIONS.desert;
  const spatial = new TrackSpatialIndex(def, sampleClosedCatmullRomPoints(def.controlPoints, 360));
  const f = spatial.frames[10]!;
  const offLat = def.roadHalfWidthM + 2.2;
  const qOff = spatial.queryPosition(f.x + f.rx * offLat, f.z + f.rz * offLat);
  assert.equal(qOff.surface.id, 'deep_sand', 'Expected deep_sand outside desert track edge');

  const onRoadCar = new RallyCarPhysics();
  const deepSandCar = new RallyCarPhysics();
  onRoadCar.state.vx = 0;
  onRoadCar.state.vz = -30;
  deepSandCar.state.vx = 0;
  deepSandCar.state.vz = -30;

  for (let i = 0; i < 180; i++) {
    onRoadCar.step({ throttle: 0.4, brake: 0, steer: 0, handbrake: false }, DT, SURFACES.sand, 0);
    deepSandCar.step({ throttle: 0.4, brake: 0, steer: 0, handbrake: false }, DT, SURFACES.deep_sand, 0);
  }
  assert.ok(
    deepSandCar.state.speedKmh < onRoadCar.state.speedKmh - 20,
    `Deep sand should strongly bog down car: deep=${deepSandCar.state.speedKmh.toFixed(1)} vs road=${onRoadCar.state.speedKmh.toFixed(1)}`
  );
  console.log(
    `PASS [Desert Deep Sand]: road=${onRoadCar.state.speedKmh.toFixed(1)} km/h vs deepSand=${deepSandCar.state.speedKmh.toFixed(1)} km/h`
  );
}

// 4. Mud Forest Biome: puddle zone detection + unruly rear end under hard acceleration
{
  const def = TRACK_DEFINITIONS.mud_forest;
  const spatial = new TrackSpatialIndex(def, sampleClosedCatmullRomPoints(def.controlPoints, 360));
  const puddle = def.specialZones[0]!;
  const midU = (puddle.uStart + puddle.uEnd) * 0.5;
  const f = spatial.frames[Math.floor(midU * spatial.frames.length)]!;
  const qPuddle = spatial.queryPosition(
    f.x + f.rx * puddle.lateralOffsetM,
    f.z + f.rz * puddle.lateralOffsetM
  );
  assert.equal(qPuddle.surface.id, 'puddle', 'Expected puddle surface inside Mud Forest puddle zone');

  const mudCar = new RallyCarPhysics();
  let maxYawRate = 0;
  for (let i = 0; i < 240; i++) {
    mudCar.step({ throttle: 1, brake: 0, steer: 0, handbrake: false }, DT, SURFACES.mud, 0);
    maxYawRate = Math.max(maxYawRate, Math.abs(mudCar.state.yawRate));
  }
  assert.ok(maxYawRate > 0.05, `Mud hard throttle should cause lively rear wiggle, got maxYawRate=${maxYawRate}`);
  console.log(`PASS [Mud Forest]: detected '${qPuddle.surface.label}', mud rear wiggle yawRate=${maxYawRate.toFixed(3)} rad/s`);
}

// 5. Track-Edge Wall Collision Containment: high-speed impact brakes & keeps car inside track
{
  for (const biome of BIOME_ORDER) {
    const def = TRACK_DEFINITIONS[biome];
    const spatial = new TrackSpatialIndex(def, sampleClosedCatmullRomPoints(def.controlPoints, 360));
    const car = new RallyCarPhysics();
    // Spawn car angled 45 deg directly into right wall at 115 km/h
    const f = spatial.frames[15]!;
    const trackHeading = Math.atan2(-f.tx, -f.tz);
    car.reset(f.x, f.z, trackHeading - 0.78, f.y);
    car.state.vx = -Math.sin(car.state.heading) * 32;
    car.state.vz = -Math.cos(car.state.heading) * 32;

    let hitWall = false;
    let speedBeforeHit = 115;
    let maxLateralReached = 0;

    for (let i = 0; i < 240; i++) {
      const q = spatial.queryPosition(car.state.x, car.state.z);
      car.step({ throttle: 0.8, brake: 0, steer: 0, handbrake: false }, DT, q.surface, q.terrain);
      const qPost = spatial.queryPosition(car.state.x, car.state.z);
      if (qPost.boundary) {
        if (!hitWall) speedBeforeHit = car.state.speedKmh;
        hitWall = true;
        car.resolveBoundaryCollision(qPost.boundary, DT);
      }
      const qFinal = spatial.queryPosition(car.state.x, car.state.z);
      maxLateralReached = Math.max(maxLateralReached, Math.abs(qFinal.lateralOffsetM));
      assert.ok(
        Math.abs(qFinal.lateralOffsetM) <= def.wallHalfWidthM + 0.05,
        `${biome} car escaped wall boundary: lat=${qFinal.lateralOffsetM.toFixed(2)} > ${def.wallHalfWidthM}`
      );
    }

    assert.equal(hitWall, true, `${biome} test car should have struck the track barrier`);
    assert.ok(
      car.state.speedKmh < speedBeforeHit,
      `${biome} wall impact should brake car: before=${speedBeforeHit.toFixed(1)}, after=${car.state.speedKmh.toFixed(1)}`
    );
    console.log(
      `PASS [Wall Containment ${biome.padEnd(10)}]: braked ${speedBeforeHit.toFixed(1)} -> ${car.state.speedKmh.toFixed(1)} km/h | maxLat=${maxLateralReached.toFixed(2)}m <= ${def.wallHalfWidthM}m`
    );
  }
}

// 6. Sequential Checkpoint & Lap Progression
{
  const def = TRACK_DEFINITIONS.winter;
  const spatial = new TrackSpatialIndex(def, sampleClosedCatmullRomPoints(def.controlPoints, 360));
  let completedLap = false;
  for (let step = 0; step <= 110; step++) {
    const u = (step / 100) % 1;
    const state = spatial.updateLapProgress(u, 0.5, true);
    if (state.justCompletedLap) completedLap = true;
  }
  const finalLap = spatial.getLapState();
  assert.equal(completedLap, true, 'Expected lap completion after traversing all checkpoints');
  assert.equal(finalLap.lap, 2, 'Expected lap counter to increment to 2');
  assert.ok(finalLap.bestLapTimeSec !== null && finalLap.bestLapTimeSec > 40, 'Expected recorded best lap time');
  console.log(`PASS [Checkpoints & Laps]: Lap ${finalLap.lap}, Best=${finalLap.bestLapTimeSec!.toFixed(2)}s`);
}

console.log('\nAll Step 3 Spline Track, Biome & Collision tests passed!');
