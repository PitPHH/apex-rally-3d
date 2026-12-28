import assert from 'node:assert/strict';
import { RallyCarPhysics } from '../src/physics/RallyCarPhysics.ts';
import { SURFACES } from '../src/physics/SurfaceConfig.ts';
import { StubAIDriver } from '../src/ai/StubAIDriver.ts';

const DT = 1 / 120;

function runSteps(
  physics: RallyCarPhysics,
  seconds: number,
  input: { throttle: number; brake: number; steer: number; handbrake: boolean },
  surface = SURFACES.gravel
): void {
  const count = Math.round(seconds / DT);
  for (let i = 0; i < count; i++) {
    physics.step(input, DT, surface, 0);
  }
}

// 1. Acceleration, forward -Z direction, sequential gears, and squat pitch
{
  const car = new RallyCarPhysics();
  runSteps(car, 3.0, { throttle: 1, brake: 0, steer: 0, handbrake: false }, SURFACES.tarmac);

  assert.ok(car.state.speedKmh > 90, `Expected >90 km/h after 3s tarmac launch, got ${car.state.speedKmh.toFixed(1)}`);
  assert.ok(car.state.z < -30, `Expected car to move along -Z, got z=${car.state.z.toFixed(2)}`);
  assert.ok(car.state.gear >= 3, `Expected upshift to gear >= 3, got gear=${car.state.gear}`);
  assert.ok(car.state.bodyPitch > 0.005, `Expected rear squat (positive pitch) under accel, got ${car.state.bodyPitch}`);
  assert.ok(car.state.wheelSpin[0] < -10, `Expected negative X wheel rotation moving toward -Z, got ${car.state.wheelSpin[0]}`);
  console.log(`PASS [Accel & Gears]: ${car.state.speedKmh.toFixed(1)} km/h, Gear ${car.state.gear}, Pitch +${(car.state.bodyPitch * 180 / Math.PI).toFixed(2)}°`);
}

// 2. Hard braking -> brake lights + nose dive (negative pitch)
{
  const car = new RallyCarPhysics();
  runSteps(car, 2.5, { throttle: 1, brake: 0, steer: 0, handbrake: false }, SURFACES.tarmac);
  const speedBefore = car.state.speedKmh;
  runSteps(car, 0.35, { throttle: 0, brake: 1, steer: 0, handbrake: false }, SURFACES.tarmac);

  assert.ok(car.state.speedKmh < speedBefore - 15, 'Expected substantial braking deceleration');
  assert.equal(car.state.isBraking, true, 'Expected brake lights active');
  assert.ok(car.state.bodyPitch < -0.01, `Expected nose dive (negative pitch) under braking, got ${car.state.bodyPitch}`);
  console.log(`PASS [Braking & Nose Dive]: ${speedBefore.toFixed(1)} -> ${car.state.speedKmh.toFixed(1)} km/h, Pitch ${(car.state.bodyPitch * 180 / Math.PI).toFixed(2)}°`);
}

// 3. Reverse gear from standstill (auto-reverse on brake & dedicated R button on snow)
{
  const car = new RallyCarPhysics();
  runSteps(car, 1.5, { throttle: 0, brake: 1, steer: 0, handbrake: false }, SURFACES.gravel);

  assert.equal(car.state.gear, -1, 'Expected Reverse gear (-1)');
  assert.equal(car.state.isReversing, true, 'Expected reverse lights active');
  assert.ok(car.state.z > 2, `Expected car reversing toward +Z, got z=${car.state.z.toFixed(2)}`);

  const snowCar = new RallyCarPhysics();
  runSteps(snowCar, 1.4, { throttle: 0, brake: 0, reverse: 1, steer: 0, handbrake: false }, SURFACES.snow);
  assert.equal(snowCar.state.gear, -1, 'Expected dedicated R button to engage Reverse (-1) on snow');
  assert.ok(snowCar.state.speedKmh > 18, `Expected strong snow reverse speed, got ${snowCar.state.speedKmh.toFixed(1)} km/h`);
  console.log(`PASS [Reverse]: Gravel=${car.state.speedKmh.toFixed(1)} km/h, Snow(R)=${snowCar.state.speedKmh.toFixed(1)} km/h`);
}

// 4. Steering & Body Roll sign check (Left turn = +heading, roof leans right = negative roll)
{
  const car = new RallyCarPhysics();
  runSteps(car, 2.0, { throttle: 1, brake: 0, steer: 0, handbrake: false }, SURFACES.gravel);
  runSteps(car, 0.7, { throttle: 0.7, brake: 0, steer: -1, handbrake: false }, SURFACES.gravel);

  assert.ok(car.state.frontWheelSteerAngle > 0.1, 'Left steer should rotate front wheels CCW (+Y)');
  assert.ok(car.state.heading > 0.25, `Left steer should increase heading, got ${car.state.heading}`);
  assert.ok(car.state.x < -1, `Left turn from -Z should move toward -X, got x=${car.state.x}`);
  assert.ok(car.state.bodyRoll < -0.01, `Left turn should roll body outward to right (-Z rot), got ${car.state.bodyRoll}`);
  console.log(`PASS [Left Turn & Roll]: heading=${(car.state.heading * 180 / Math.PI).toFixed(1)}°, roll=${(car.state.bodyRoll * 180 / Math.PI).toFixed(2)}°`);
}

// 5. Handbrake Drift: locks rear wheels, kicks rear out into wide slip angle
{
  const car = new RallyCarPhysics();
  runSteps(car, 2.8, { throttle: 1, brake: 0, steer: 0, handbrake: false }, SURFACES.gravel);
  const rearSpinBefore = car.state.wheelSpin[2];
  runSteps(car, 0.55, { throttle: 0.3, brake: 0, steer: 1, handbrake: true }, SURFACES.gravel);

  assert.equal(car.state.wheelSpin[2], rearSpinBefore, 'Handbrake must lock rear wheel spin');
  assert.equal(car.state.wheelSlip[2], 1, 'Handbrake must max rear tire slip for dust/skids');
  assert.equal(car.state.isDrifting, true, 'Handbrake corner entry must enter drift state');
  assert.ok(
    car.state.driftAngleDeg > 18 && car.state.driftAngleDeg <= 52,
    `Expected controllable rally drift angle (18..52°), got ${car.state.driftAngleDeg.toFixed(1)}°`
  );
  console.log(`PASS [Handbrake Drift]: drift=${car.state.driftAngleDeg.toFixed(1)}°, rearSlip=${car.state.wheelSlip[2]}`);
}

// 6. Surface physics comparison: Tarmac > Gravel > Snow grip & acceleration
{
  const tarmacCar = new RallyCarPhysics();
  const gravelCar = new RallyCarPhysics();
  const snowCar = new RallyCarPhysics();

  runSteps(tarmacCar, 2.5, { throttle: 1, brake: 0, steer: 0, handbrake: false }, SURFACES.tarmac);
  runSteps(gravelCar, 2.5, { throttle: 1, brake: 0, steer: 0, handbrake: false }, SURFACES.gravel);
  runSteps(snowCar, 2.5, { throttle: 1, brake: 0, steer: 0, handbrake: false }, SURFACES.snow);

  assert.ok(
    tarmacCar.state.speedKmh > gravelCar.state.speedKmh &&
      gravelCar.state.speedKmh > snowCar.state.speedKmh,
    `Expected Tarmac (${tarmacCar.state.speedKmh.toFixed(1)}) > Gravel (${gravelCar.state.speedKmh.toFixed(1)}) > Snow (${snowCar.state.speedKmh.toFixed(1)})`
  );
  console.log(
    `PASS [Surface Grip]: Tarmac=${tarmacCar.state.speedKmh.toFixed(1)} > Gravel=${gravelCar.state.speedKmh.toFixed(1)} > Snow=${snowCar.state.speedKmh.toFixed(1)} km/h`
  );
}

// 7. AI Driver pure-pursuit sanity check
{
  const ai = new StubAIDriver();
  const car = new RallyCarPhysics();
  const ctrlLeft = ai.computeControl(car.state, [{ x: -30, y: 0, z: -30, targetSpeedMs: 30, widthM: 10 }], DT);
  assert.ok(ctrlLeft.steer < -0.5, `AI should steer left (-1) toward (-30, -30), got ${ctrlLeft.steer}`);
  assert.ok(ctrlLeft.throttle > 0.5, 'AI should apply throttle when below target speed');
  console.log(`PASS [AI Driver Skeleton]: steer=${ctrlLeft.steer.toFixed(2)}, throttle=${ctrlLeft.throttle.toFixed(2)}`);
}

console.log('\nAll Rally 3D Step 1 physics & AI tests passed!');
