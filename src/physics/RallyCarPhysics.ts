import { DEFAULT_SURFACE, SURFACES, type SurfaceParams } from './SurfaceConfig.ts';
import { RALLY_CAR_CONFIG, type CarControlInput, type VehicleConfig } from './VehicleConfig.ts';

export interface TerrainContact {
  /** World ground elevation (meters) beneath the car center */
  readonly height: number;
  /** Road surface normal in world space (defaults to up [0, 1, 0]) */
  readonly normalX?: number;
  readonly normalY?: number;
  readonly normalZ?: number;
}

export interface BoundaryCorrection {
  /** Corrected world X clamped safely inside track wall */
  readonly clampedX: number;
  /** Corrected world Z clamped safely inside track wall */
  readonly clampedZ: number;
  /** Unit normal pointing inward from wall back toward track center */
  readonly inwardNormalX: number;
  readonly inwardNormalZ: number;
  /** Penetration depth (> 0 means contact with wall) */
  readonly penetration: number;
}

export interface PhysicsAssistProfile {
  /** Overrides default counter-steer stability assist (0 = pure Profi, ~0.78 = Amateur) */
  readonly stabilityAssist: number;
  /** Longitudinal grip multiplier (1.0 = raw, >1.0 = Amateur traction aid) */
  readonly gripMultiplier: number;
  /** Lateral grip multiplier (1.0 = raw, >1.0 = Amateur cornering aid) */
  readonly lateralGripMultiplier: number;
  /** Multiplier for mud/ice rear instability (1.0 = full Profi, ~0.42 = Amateur) */
  readonly instabilityScale: number;
}

export interface CarPhysicsState {
  /** World position (meters), Y = ground height at car center */
  x: number;
  y: number;
  z: number;
  /** World horizontal velocity (m/s) */
  vx: number;
  vz: number;
  /** Heading around +Y in radians (0 = facing -Z, + = left / CCW) */
  heading: number;
  /** Angular velocity around +Y (rad/s) */
  yawRate: number;
  /** Velocity projected onto local forward (-Z) axis (m/s) */
  forwardSpeed: number;
  /** Velocity projected onto local right (+X) axis (m/s) */
  lateralSpeed: number;
  /** Total horizontal speed in km/h */
  speedKmh: number;
  /** Signed slip angle in radians */
  slipAngleRad: number;
  /** Absolute drift angle in degrees */
  driftAngleDeg: number;
  /** True when sliding noticeably at rally speed */
  isDrifting: boolean;
  /** Brake light active */
  isBraking: boolean;
  /** Reverse light active */
  isReversing: boolean;
  /** Handbrake currently pulled */
  handbrakeActive: boolean;
  /** True when currently scraping or impacting the track edge barrier */
  wallContact: boolean;
  /** Smoothed steering -1 (left) .. +1 (right) */
  steerSmoothed: number;
  /** Front wheel steer angle in radians (+ = CCW / left) */
  frontWheelSteerAngle: number;
  /** Individual wheel spin angles in radians [FL, FR, RL, RR] */
  wheelSpin: [number, number, number, number];
  /** Individual wheel vertical offset in meters [FL, FR, RL, RR] */
  wheelCompression: [number, number, number, number];
  /** Individual wheel slip intensity 0..1 [FL, FR, RL, RR] for dust/skids */
  wheelSlip: [number, number, number, number];
  /** Smoothed terrain slope pitch aligned to car local X (+ = climbing uphill) */
  terrainPitch: number;
  /** Smoothed terrain banking roll aligned to car local Z */
  terrainRoll: number;
  /** Sprung chassis pitch in radians (+ = squat on accel, - = nose dive on brake) */
  bodyPitch: number;
  /** Sprung chassis roll in radians (- = lean right in left turn, + = lean left in right turn) */
  bodyRoll: number;
  /** Sprung chassis vertical heave offset in meters */
  bodyHeave: number;
  /** Current sequential gear (-1 = R, 1..6 = forward) */
  gear: number;
  /** Simulated engine RPM */
  rpm: number;
  /** Normalized RPM 0..1 for HUD shift light bar */
  rpmNormalized: number;
  /** Active surface parameters */
  surface: SurfaceParams;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function moveTowards(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
}

/**
 * Arcade-Sim 3D Rally Vehicle Physics (upgraded for 3D slopes, banking,
 * mud rear-end instability, deep-sand drag, and safe track-edge barrier collisions).
 *
 * Coordinate system (right-handed, matching Three.js):
 * - +Y = Up
 * - Car local forward = -Z -> world forward = (-sin(heading), 0, -cos(heading))
 * - Car local right   = +X -> world right   = ( cos(heading), 0, -sin(heading))
 * - Steering left (-1) yields positive steer angle & positive yaw rate (CCW around +Y).
 */
export class RallyCarPhysics {
  public readonly config: VehicleConfig;
  public readonly state: CarPhysicsState;

  // Suspension oscillator velocities
  private pitchVel = 0;
  private rollVel = 0;
  private heaveVel = 0;
  private travelDistance = 0;
  private elapsedTime = 0;
  private prevForwardSpeed = 0;
  private prevLateralSpeed = 0;

  constructor(config: VehicleConfig = RALLY_CAR_CONFIG) {
    this.config = config;
    this.state = {
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vz: 0,
      heading: 0,
      yawRate: 0,
      forwardSpeed: 0,
      lateralSpeed: 0,
      speedKmh: 0,
      slipAngleRad: 0,
      driftAngleDeg: 0,
      isDrifting: false,
      isBraking: false,
      isReversing: false,
      handbrakeActive: false,
      wallContact: false,
      steerSmoothed: 0,
      frontWheelSteerAngle: 0,
      wheelSpin: [0, 0, 0, 0],
      wheelCompression: [0, 0, 0, 0],
      wheelSlip: [0, 0, 0, 0],
      terrainPitch: 0,
      terrainRoll: 0,
      bodyPitch: 0,
      bodyRoll: 0,
      bodyHeave: 0,
      gear: 1,
      rpm: config.idleRpm,
      rpmNormalized: 0,
      surface: SURFACES[DEFAULT_SURFACE],
    };
  }

  public reset(x = 0, z = 0, heading = 0, y = 0): void {
    const s = this.state;
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = 0;
    s.vz = 0;
    s.heading = heading;
    s.yawRate = 0;
    s.forwardSpeed = 0;
    s.lateralSpeed = 0;
    s.speedKmh = 0;
    s.slipAngleRad = 0;
    s.driftAngleDeg = 0;
    s.isDrifting = false;
    s.isBraking = false;
    s.isReversing = false;
    s.handbrakeActive = false;
    s.wallContact = false;
    s.steerSmoothed = 0;
    s.frontWheelSteerAngle = 0;
    s.wheelCompression = [0, 0, 0, 0];
    s.wheelSlip = [0, 0, 0, 0];
    s.terrainPitch = 0;
    s.terrainRoll = 0;
    s.bodyPitch = 0;
    s.bodyRoll = 0;
    s.bodyHeave = 0;
    s.gear = 1;
    s.rpm = this.config.idleRpm;
    s.rpmNormalized = 0;

    this.pitchVel = 0;
    this.rollVel = 0;
    this.heaveVel = 0;
    this.prevForwardSpeed = 0;
    this.prevLateralSpeed = 0;
  }

  public step(
    input: CarControlInput,
    dt: number,
    surface: SurfaceParams = this.state.surface,
    terrainOrHeight: number | TerrainContact = 0,
    assists?: PhysicsAssistProfile
  ): void {
    if (dt <= 0) return;

    const terrain: TerrainContact =
      typeof terrainOrHeight === 'number'
        ? { height: terrainOrHeight, normalX: 0, normalY: 1, normalZ: 0 }
        : terrainOrHeight;

    const cfg = this.config;
    const s = this.state;
    s.surface = surface;
    s.wallContact = false;
    this.elapsedTime += dt;

    const effectiveGrip = surface.grip * (assists?.gripMultiplier ?? 1.0);
    const effectiveSurfLatGrip = surface.lateralGrip * (assists?.lateralGripMultiplier ?? 1.0);
    const activeStabilityAssist = assists?.stabilityAssist ?? cfg.stabilityAssist;
    const effectiveRearInstability = surface.rearInstability * (assists?.instabilityScale ?? 1.0);

    const throttle = clamp(input.throttle, 0, 1);
    const brake = clamp(input.brake, 0, 1);
    const reversePedal = clamp(input.reverse ?? 0, 0, 1);
    const rawSteer = clamp(input.steer, -1, 1);
    const handbrake = input.handbrake;

    // 1. Decompose world velocity & terrain normal into car local frame
    const sinH = Math.sin(s.heading);
    const cosH = Math.cos(s.heading);
    const fwdX = -sinH;
    const fwdZ = -cosH;
    const rightX = cosH;
    const rightZ = -sinH;

    const nX = terrain.normalX ?? 0;
    const nY = Math.max(0.25, terrain.normalY ?? 1);
    const nZ = terrain.normalZ ?? 0;

    // Project road normal onto car forward & right axes to obtain slope pitch & banking roll
    const normalDotFwd = nX * fwdX + nZ * fwdZ;
    const normalDotRight = nX * rightX + nZ * rightZ;
    const targetTerrainPitch = clamp(Math.atan2(-normalDotFwd, nY), -0.35, 0.35);
    const targetTerrainRoll = clamp(Math.atan2(-normalDotRight, nY), -0.32, 0.32);

    const alignBlend = 1 - Math.exp(-14 * dt);
    s.terrainPitch += (targetTerrainPitch - s.terrainPitch) * alignBlend;
    s.terrainRoll += (targetTerrainRoll - s.terrainRoll) * alignBlend;

    let vFwd = s.vx * fwdX + s.vz * fwdZ;
    let vLat = s.vx * rightX + s.vz * rightZ;
    const speedMag = Math.hypot(vFwd, vLat);

    // 2. Smooth steering input with faster centering & speed-sensitive lock
    const steerRate =
      Math.abs(rawSteer) < Math.abs(s.steerSmoothed) || rawSteer * s.steerSmoothed < 0
        ? cfg.steerReturnRate
        : cfg.steerResponseRate;
    s.steerSmoothed = moveTowards(s.steerSmoothed, rawSteer, steerRate * dt);

    const speedRatio = clamp(Math.abs(vFwd) / cfg.steerFadeSpeedMs, 0, 1);
    const maxSteerAtSpeed =
      cfg.maxSteerAngleRad +
      (cfg.highSpeedSteerAngleRad - cfg.maxSteerAngleRad) * Math.pow(speedRatio, 0.85);

    // Counter-steer assist (active in Amateur, 0 in Profi for raw drift control!)
    const currentSlip = speedMag > 2.5 ? Math.atan2(vLat, Math.max(Math.abs(vFwd), 2.5)) : 0;
    const counterAssist =
      speedMag > 6 && !handbrake && activeStabilityAssist > 0
        ? clamp(currentSlip * activeStabilityAssist * 0.45, -0.22, 0.22)
        : 0;

    const frontSteerRad = -s.steerSmoothed * maxSteerAtSpeed + counterAssist;
    s.frontWheelSteerAngle = clamp(frontSteerRad, -cfg.maxSteerAngleRad, cfg.maxSteerAngleRad);

    // 3. Longitudinal dynamics (drive, brake, dedicated & auto reverse, slope gravity, deep-sand drag)
    let longForce = 0;
    let isBraking = false;
    let isReversing = false;

    const forwardSpeedNorm = clamp(Math.max(0, vFwd) / cfg.maxForwardSpeedMs, 0, 1.15);
    const torqueCurve = Math.max(0.18, 1.12 - 0.72 * Math.pow(forwardSpeedNorm, 1.35));
    // Guarantee reliable reverse traction even on steep snowy/muddy banks so the player never gets stuck
    const reverseGrip = Math.max(0.82, effectiveGrip);

    if (throttle > 0.01 && reversePedal < 0.05) {
      if (vFwd < -1.0) {
        longForce += cfg.maxBrakeForceN * throttle * effectiveGrip;
        isBraking = true;
      } else {
        const hbDriveScale = handbrake ? 0.42 : 1.0;
        longForce += cfg.maxDriveForceN * throttle * torqueCurve * effectiveGrip * hbDriveScale;
      }
    }

    if (reversePedal > 0.01) {
      if (vFwd > 2.2) {
        longForce -= cfg.maxBrakeForceN * reversePedal * Math.max(0.75, effectiveGrip);
        isBraking = true;
      } else {
        isReversing = true;
        const revNorm = clamp(Math.abs(Math.min(0, vFwd)) / cfg.maxReverseSpeedMs, 0, 1);
        const revScale = Math.max(0.15, 1 - revNorm);
        longForce -= cfg.maxReverseForceN * reversePedal * revScale * reverseGrip;
      }
    } else if (brake > 0.01) {
      if (vFwd > 1.25) {
        longForce -= cfg.maxBrakeForceN * brake * effectiveGrip;
        isBraking = true;
      } else if (throttle < 0.05) {
        isReversing = true;
        const revNorm = clamp(Math.abs(Math.min(0, vFwd)) / cfg.maxReverseSpeedMs, 0, 1);
        const revScale = Math.max(0.15, 1 - revNorm);
        longForce -= cfg.maxReverseForceN * brake * revScale * reverseGrip;
      }
    }

    if (handbrake && Math.abs(vFwd) > 0.3) {
      longForce -= Math.sign(vFwd) * cfg.maxBrakeForceN * 0.42 * effectiveGrip;
      isBraking = true;
    }

    const slopeGravityForce = -cfg.massKg * 9.81 * Math.sin(s.terrainPitch) * 0.65;

    const engineBrakeForce =
      throttle < 0.05 && brake < 0.05 && reversePedal < 0.05 && Math.abs(vFwd) > 0.2
        ? -Math.sign(vFwd) * 950
        : 0;
    const rollingForce =
      Math.abs(vFwd) > 0.08
        ? -Math.sign(vFwd) *
          (surface.rollingResistance * cfg.massKg * 1.65 +
            Math.abs(vFwd) * (14 + surface.rollingResistance * 42))
        : 0;
    const aeroForce = -cfg.aeroDragCoeff * vFwd * Math.abs(vFwd) * 1.25;
    const driftScrubForce =
      Math.abs(vFwd) > 2.0 ? -Math.sign(vFwd) * Math.abs(vLat) * 165 * effectiveGrip : 0;

    longForce +=
      slopeGravityForce + engineBrakeForce + rollingForce + aeroForce + driftScrubForce;

    const longAccel = longForce / cfg.massKg;
    vFwd += longAccel * dt;

    if (
      throttle < 0.02 &&
      brake < 0.02 &&
      reversePedal < 0.02 &&
      Math.abs(vFwd) < 0.14 &&
      Math.abs(s.terrainPitch) < 0.03
    ) {
      vFwd = 0;
    }
    vFwd = clamp(
      vFwd,
      -cfg.maxReverseSpeedMs,
      cfg.maxForwardSpeedMs * (0.82 + 0.22 * effectiveGrip)
    );

    // 4. Lateral, Banking Gravity & Rally Drift Yaw Dynamics
    const throttleOversteer =
      throttle > 0.45 && Math.abs(s.steerSmoothed) > 0.22 && vFwd > 7
        ? 1 - 0.24 * surface.driftAngleFactor * throttle
        : 1.0;

    const handbrakeGripFactor = handbrake ? surface.handbrakeLateralFactor : 1.0;
    const effectiveLateralGrip =
      cfg.lateralStiffness * effectiveSurfLatGrip * handbrakeGripFactor * throttleOversteer;

    const speedFactorForTurn = clamp(Math.abs(vFwd) / 3.2, 0, 1);
    const reverseSign = vFwd >= -0.05 ? 1 : -1;
    const kinematicYawRate =
      (Math.abs(vFwd) / cfg.wheelbaseM) * Math.tan(s.frontWheelSteerAngle) * reverseSign;

    const driftYawMultiplier = handbrake
      ? surface.handbrakeYawBoost * 1.18
      : 1.0 + (surface.driftAngleFactor - 0.55) * 0.28 * throttle;

    const maxYawRate = handbrake ? 2.4 : 2.15;
    const targetYawRate = clamp(
      kinematicYawRate * driftYawMultiplier * speedFactorForTurn,
      -maxYawRate,
      maxYawRate
    );

    const yawResponsiveness = (handbrake ? 6.8 : 5.6) * (0.65 + 0.45 * effectiveSurfLatGrip);
    s.yawRate += (targetYawRate - s.yawRate) * clamp(yawResponsiveness * dt, 0, 1);

    const preDriftDeg = Math.abs((currentSlip * 180) / Math.PI);
    if (
      handbrake &&
      Math.abs(s.steerSmoothed) > 0.15 &&
      vFwd > 7.5 &&
      preDriftDeg < surface.maxDriftAngleDeg * 0.78
    ) {
      const flickDirection = -Math.sign(s.steerSmoothed);
      s.yawRate += flickDirection * surface.handbrakeYawBoost * 0.95 * dt;
    }

    // Mud / Puddle / Ice rear-axle wheelspin instability under heavy throttle acceleration
    const activeRearWheelspin =
      effectiveRearInstability > 0.05 && throttle > 0.5 && vFwd > 4.0 && !handbrake;
    if (activeRearWheelspin) {
      const powerFactor = throttle * clamp(vFwd / 20, 0.35, 1.15);
      const wiggleWave =
        Math.sin(this.elapsedTime * 4.2 + this.travelDistance * 0.24) * 0.7 +
        Math.sin(this.elapsedTime * 7.8 + 1.3) * 0.3;
      const steerBias = -s.steerSmoothed * 0.75;
      s.yawRate +=
        (wiggleWave * 0.85 + steerBias) * effectiveRearInstability * powerFactor * 4.6 * dt;
    }

    if (Math.abs(s.steerSmoothed) < 0.05 && !handbrake) {
      const dampScale = activeRearWheelspin ? 0.35 : 1.0;
      s.yawRate *= Math.exp(-cfg.yawDamping * effectiveSurfLatGrip * dampScale * dt);
    }

    s.heading += s.yawRate * dt;

    // Rotate velocity into turned frame + banking sideways gravity assistance
    const dHeading = s.yawRate * dt;
    const prevVFwd = vFwd;
    const prevVLat = vLat;
    vFwd = prevVFwd - prevVLat * dHeading;
    vLat = prevVLat + prevVFwd * dHeading;

    // Banked corners pull the car gently toward the inside of the bank (-g * sin(terrainRoll))
    vLat += -Math.sin(s.terrainRoll) * 9.81 * 0.45 * dt;

    const slipSpeed = Math.abs(vLat);
    const gripSaturation = 1 / (1 + slipSpeed * 0.075 * surface.driftAngleFactor);
    const lateralDecay = effectiveLateralGrip * gripSaturation;
    vLat *= Math.exp(-lateralDecay * dt);

    const totalSpeed = Math.hypot(vFwd, vLat);
    if (totalSpeed > 4.0) {
      const maxSlipRad = (surface.maxDriftAngleDeg * Math.PI) / 180;
      const slipAngle = Math.atan2(vLat, Math.max(Math.abs(vFwd), 1.0));
      if (Math.abs(slipAngle) > maxSlipRad) {
        const clampedSlip = Math.sign(slipAngle) * maxSlipRad;
        const targetLat = Math.tan(clampedSlip) * Math.max(Math.abs(vFwd), 1.0);
        vLat += (targetLat - vLat) * clamp(10.0 * dt, 0, 1);
        if (Math.sign(s.yawRate) === Math.sign(slipAngle)) {
          s.yawRate *= Math.exp(-7.5 * dt);
        }
      }
    }

    if (Math.abs(vLat) < 0.02 && Math.abs(vFwd) < 0.1) {
      vLat = 0;
    }

    // 5. Reconstruct world velocity & integrate world position
    const newSinH = Math.sin(s.heading);
    const newCosH = Math.cos(s.heading);
    const newFwdX = -newSinH;
    const newFwdZ = -newCosH;
    const newRightX = newCosH;
    const newRightZ = -newSinH;

    s.vx = vFwd * newFwdX + vLat * newRightX;
    s.vz = vFwd * newFwdZ + vLat * newRightZ;

    s.x += s.vx * dt;
    s.z += s.vz * dt;
    s.y = terrain.height;

    s.forwardSpeed = vFwd;
    s.lateralSpeed = vLat;
    const finalSpeed = Math.hypot(s.vx, s.vz);
    s.speedKmh = finalSpeed * 3.6;

    s.slipAngleRad = finalSpeed > 2.0 ? Math.atan2(vLat, Math.max(Math.abs(vFwd), 1.5)) : 0;
    s.driftAngleDeg = Math.abs((s.slipAngleRad * 180) / Math.PI);
    s.isDrifting = (s.driftAngleDeg > 8.5 && finalSpeed > 6.0) || (handbrake && finalSpeed > 5.0);
    s.isBraking = isBraking;
    s.isReversing = isReversing && vFwd < -0.15;
    s.handbrakeActive = handbrake;

    // 6. Suspension: dynamic pitch, roll, and surface roughness heave (spring-damper ODE)
    const measuredLongAccel = clamp((vFwd - this.prevForwardSpeed) / dt, -22, 18);
    const centripetalLatAccel = vFwd * s.yawRate;
    const lateralChangeAccel = (vLat - this.prevLateralSpeed) / dt;
    const feltLatAccel = clamp(centripetalLatAccel - lateralChangeAccel * 0.35, -20, 20);

    this.prevForwardSpeed = vFwd;
    this.prevLateralSpeed = vLat;

    const targetPitch = clamp(measuredLongAccel * 0.0052, -cfg.maxPitchRad, cfg.maxPitchRad);
    const pitchForce =
      cfg.pitchStiffness * (targetPitch - s.bodyPitch) - cfg.pitchDamping * this.pitchVel;
    this.pitchVel += pitchForce * dt;
    s.bodyPitch = clamp(
      s.bodyPitch + this.pitchVel * dt,
      -cfg.maxPitchRad * 1.25,
      cfg.maxPitchRad * 1.25
    );

    const targetRoll = clamp(-feltLatAccel * 0.0078, -cfg.maxRollRad, cfg.maxRollRad);
    const rollForce =
      cfg.rollStiffness * (targetRoll - s.bodyRoll) - cfg.rollDamping * this.rollVel;
    this.rollVel += rollForce * dt;
    s.bodyRoll = clamp(
      s.bodyRoll + this.rollVel * dt,
      -cfg.maxRollRad * 1.25,
      cfg.maxRollRad * 1.25
    );

    this.travelDistance += finalSpeed * dt;
    const speedBumpFactor = clamp(finalSpeed / 22, 0, 1.35);
    const bumpSignal =
      (Math.sin(this.travelDistance * 1.9) * 0.55 +
        Math.sin(this.travelDistance * 4.7 + 1.2) * 0.3 +
        Math.sin(this.travelDistance * 9.3 + 2.4) * 0.15) *
      surface.suspensionRoughness *
      0.028 *
      speedBumpFactor;

    const heaveForce =
      cfg.heaveStiffness * (bumpSignal - s.bodyHeave) - cfg.heaveDamping * this.heaveVel;
    this.heaveVel += heaveForce * dt;
    s.bodyHeave = clamp(
      s.bodyHeave + this.heaveVel * dt,
      -cfg.maxSuspensionTravelM * 0.6,
      cfg.maxSuspensionTravelM * 0.6
    );

    // 7. Individual 4-wheel compression, angular spin, and slip intensity
    const halfWB = cfg.wheelbaseM * 0.5;
    const halfTrack = cfg.trackWidthM * 0.5;
    const frontPitchDrop = s.bodyPitch * halfWB;
    const rightRollDrop = -s.bodyRoll * halfTrack;
    const clampTravel = (v: number) =>
      clamp(v, -cfg.maxSuspensionTravelM, cfg.maxSuspensionTravelM);

    s.wheelCompression[0] = clampTravel(-s.bodyHeave - frontPitchDrop - rightRollDrop);
    s.wheelCompression[1] = clampTravel(-s.bodyHeave - frontPitchDrop + rightRollDrop);
    s.wheelCompression[2] = clampTravel(-s.bodyHeave + frontPitchDrop - rightRollDrop);
    s.wheelCompression[3] = clampTravel(-s.bodyHeave + frontPitchDrop + rightRollDrop);

    const wheelAngVelBase = -vFwd / cfg.wheelRadiusM;
    const throttleWheelspin =
      throttle > 0.5 && finalSpeed < 22 ? -throttle * (1.25 - surface.grip) * 8.5 : 0;
    const frontAngVel = wheelAngVelBase + throttleWheelspin * 0.65;
    const rearAngVel = handbrake ? 0 : wheelAngVelBase + throttleWheelspin;

    s.wheelSpin[0] += frontAngVel * dt;
    s.wheelSpin[1] += frontAngVel * dt;
    s.wheelSpin[2] += rearAngVel * dt;
    s.wheelSpin[3] += rearAngVel * dt;

    const latSlipNorm = clamp(Math.abs(vLat) / 9.5, 0, 1);
    const launchSlip = throttle > 0.7 && finalSpeed < 16 ? (1.15 - surface.grip) * 0.7 : 0;
    const rearHbSlip = handbrake && finalSpeed > 3.5 ? 1.0 : 0;
    const brakeLockSlip = isBraking && !handbrake && finalSpeed > 12 && brake > 0.85 ? 0.45 : 0;

    s.wheelSlip[0] = clamp(latSlipNorm * 0.75 + launchSlip * 0.55 + brakeLockSlip, 0, 1);
    s.wheelSlip[1] = clamp(latSlipNorm * 0.75 + launchSlip * 0.55 + brakeLockSlip, 0, 1);
    s.wheelSlip[2] = clamp(Math.max(latSlipNorm * 1.1 + launchSlip, rearHbSlip), 0, 1);
    s.wheelSlip[3] = clamp(Math.max(latSlipNorm * 1.1 + launchSlip, rearHbSlip), 0, 1);

    // 8. Sequential 6-speed gearbox & RPM simulation
    this.updateDrivetrainTelemetry(vFwd, throttle, dt);
  }

  /**
   * Resolves track-edge barrier collision cleanly: clamps position inside the track,
   * reflects/eliminates outward velocity, applies scrape braking drag, and adds a
   * suspension jolt so the car slows smoothly instead of launching out of the world.
   */
  public resolveBoundaryCollision(correction: BoundaryCorrection, dt: number): void {
    const s = this.state;
    s.x = correction.clampedX;
    s.z = correction.clampedZ;
    s.wallContact = true;

    const nx = correction.inwardNormalX;
    const nz = correction.inwardNormalZ;

    // Velocity along inward wall normal (< 0 means moving INTO the barrier)
    const vn = s.vx * nx + s.vz * nz;
    if (vn < 0) {
      const impactSpeed = -vn;
      // Remove outward component + gentle elastic bounce back onto the stage
      const restitution = 0.22;
      s.vx -= (1 + restitution) * vn * nx;
      s.vz -= (1 + restitution) * vn * nz;

      // Impact energy loss & suspension impact jolt
      const impactBrake = clamp(1 - impactSpeed * 0.024, 0.52, 0.94);
      s.vx *= impactBrake;
      s.vz *= impactBrake;
      s.yawRate *= 0.55;
      this.heaveVel += Math.min(1.6, impactSpeed * 0.14);
    }

    // Continuous scraping friction along snowbanks / rocks / muddy forest banks
    const scrapeDrag = Math.exp(-3.4 * dt);
    s.vx *= scrapeDrag;
    s.vz *= scrapeDrag;

    // Gently rotate nose away from the wall so cars glide cleanly along barriers instead of wedging
    const sinH = Math.sin(s.heading);
    const cosH = Math.cos(s.heading);
    const fwdX = -sinH;
    const fwdZ = -cosH;
    const fwdIntoWall = -(fwdX * nx + fwdZ * nz);
    if (fwdIntoWall > 0.08) {
      // Cross product in XZ tells which way to turn nose back toward inwardNormal
      const turnDir = Math.sign(fwdZ * nx - fwdX * nz);
      s.heading += turnDir * Math.min(0.65, fwdIntoWall * 2.2) * dt * 2.4;
    }

    // Re-project local speeds & km/h cleanly
    const nSinH = Math.sin(s.heading);
    const nCosH = Math.cos(s.heading);
    s.forwardSpeed = s.vx * -nSinH + s.vz * -nCosH;
    s.lateralSpeed = s.vx * nCosH + s.vz * -nSinH;
    s.speedKmh = Math.hypot(s.vx, s.vz) * 3.6;
  }

  private updateDrivetrainTelemetry(vFwd: number, throttle: number, dt: number): void {
    const cfg = this.config;
    const s = this.state;

    if (s.isReversing || vFwd < -0.5) {
      s.gear = -1;
      const revNorm = clamp(Math.abs(vFwd) / cfg.maxReverseSpeedMs, 0, 1);
      const targetRpm = cfg.idleRpm + revNorm * 4200 + throttle * 600;
      s.rpm += (targetRpm - s.rpm) * clamp(12 * dt, 0, 1);
    } else {
      const absFwd = Math.max(0, vFwd);
      let gear = 1;
      for (let i = 0; i < cfg.gearTopSpeedsMs.length; i++) {
        const top = cfg.gearTopSpeedsMs[i]!;
        if (absFwd <= top * 0.96 || i === cfg.gearTopSpeedsMs.length - 1) {
          gear = i + 1;
          break;
        }
      }
      s.gear = gear;

      const gearTop = cfg.gearTopSpeedsMs[gear - 1] ?? cfg.maxForwardSpeedMs;
      const prevTop = gear > 1 ? (cfg.gearTopSpeedsMs[gear - 2] ?? 0) * 0.68 : 0;
      const gearProgress = clamp((absFwd - prevTop) / Math.max(gearTop - prevTop, 1), 0, 1);
      const baseRpm =
        gear === 1
          ? cfg.idleRpm + gearProgress * (cfg.redlineRpm - cfg.idleRpm)
          : 3400 + gearProgress * (cfg.redlineRpm - 3400);

      const slipBoost = (s.wheelSlip[2] + s.wheelSlip[3]) * 420 * throttle;
      const targetRpm = clamp(baseRpm + throttle * 450 + slipBoost, cfg.idleRpm, cfg.redlineRpm);
      s.rpm += (targetRpm - s.rpm) * clamp(14 * dt, 0, 1);
    }

    s.rpmNormalized = clamp((s.rpm - cfg.idleRpm) / (cfg.redlineRpm - cfg.idleRpm), 0, 1);
  }
}
