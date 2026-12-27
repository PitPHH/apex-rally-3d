import type { DifficultyConfig } from '../physics/DifficultyConfig.ts';
import type { CarPhysicsState } from '../physics/RallyCarPhysics.ts';
import type { CarControlInput } from '../physics/VehicleConfig.ts';
import type { TrackSpatialIndex } from '../tracks/TrackSpatialIndex.ts';
import type { TrackQueryResult } from '../tracks/TrackTypes.ts';
import type { OtherCarSnapshot } from './AIDriverTypes.ts';
import type { RacerProfile } from './RacerProfiles.ts';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Full 3D-Spline Rally AI Driver featuring:
 * - Individual racing line bias & corner apex cutting
 * - Multi-horizon curvature look-ahead braking scaled by surface grip & difficulty
 * - Dynamic overtaking lane shifts & side-by-side collision avoidance
 * - Automatic stuck/wall-pin recovery maneuver
 */
export class RallyAIDriver {
  public readonly profile: RacerProfile;

  private overtakeOffset = 0;
  private paceNoisePhase: number;
  private stuckTimer = 0;
  private recoveryTimer = 0;

  constructor(profile: RacerProfile) {
    this.profile = profile;
    // Deterministic per-driver rhythm phase for realistic pace nuance
    let hash = 0;
    for (let i = 0; i < profile.id.length; i++) {
      hash = (hash * 31 + profile.id.charCodeAt(i)) | 0;
    }
    this.paceNoisePhase = (Math.abs(hash) % 100) * 0.0628;
  }

  public reset(): void {
    this.overtakeOffset = 0;
    this.stuckTimer = 0;
    this.recoveryTimer = 0;
  }

  public computeControl(
    state: CarPhysicsState,
    spatial: TrackSpatialIndex,
    query: TrackQueryResult,
    otherCars: readonly OtherCarSnapshot[],
    difficulty: DifficultyConfig,
    dt: number
  ): CarControlInput {
    this.paceNoisePhase += dt * 0.45;

    const frames = spatial.frames;
    const n = frames.length;
    const avgSegLen = spatial.totalLengthM / n;
    const roadHalfW = spatial.definition.roadHalfWidthM;
    const safeHalfW = Math.max(2.2, roadHalfW - 1.45);
    const speedMs = Math.max(0, state.forwardSpeed);

    // 1. Stuck detection & quick reverse-recovery back toward centerline
    if (this.recoveryTimer > 0) {
      this.recoveryTimer -= dt;
      // Steer opposite to lateral offset while reversing to point back onto track
      const recoverSteer = query.lateralOffsetM > 0 ? 0.7 : -0.7;
      return {
        throttle: 0,
        brake: 0.9,
        steer: recoverSteer,
        handbrake: false,
      };
    }

    if (state.speedKmh < 7.5) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 1.5) {
        this.stuckTimer = 0;
        this.recoveryTimer = 0.85;
      }
    } else {
      this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2);
    }

    // 2. Overtaking & collision avoidance against player + other AI rivals
    let desiredAvoidOffset = 0;
    let blockingSlowFactor = 1.0;
    let urgentPass = false;

    for (const other of otherCars) {
      if (other.id === this.profile.id) continue;

      // Signed wrapped distance along the closed track (-halfLen .. +halfLen)
      let du = other.u - query.u;
      if (du > 0.5) du -= 1;
      if (du < -0.5) du += 1;
      const aheadM = du * spatial.totalLengthM;

      if (aheadM < -5.0 || aheadM > 26.0) continue;

      const latDiff = other.lateralOffsetM - query.lateralOffsetM;
      const absLat = Math.abs(latDiff);

      if (aheadM > 0.6 && absLat < 3.4) {
        // Car ahead blocking our line -> smoothly pick wider passing side!
        const passDir =
          other.lateralOffsetM > 0.25
            ? -1
            : other.lateralOffsetM < -0.25
              ? 1
              : this.profile.lineBiasM >= 0
                ? 1
                : -1;
        const passStrength = clamp(1.15 - aheadM / 26, 0.35, 1.0);
        const passLimit = safeHalfW * 0.78;
        const targetPassLat = clamp(other.lateralOffsetM + passDir * 3.3, -passLimit, passLimit);
        desiredAvoidOffset = (targetPassLat - this.profile.lineBiasM) * passStrength;

        if (aheadM < 12.0 && other.speedMs < speedMs + 2.0) {
          urgentPass = true;
        }
        if (aheadM < 5.5 && absLat < 2.1 && other.speedMs < speedMs) {
          blockingSlowFactor = Math.min(blockingSlowFactor, 0.78);
        }
      } else if (Math.abs(aheadM) <= 5.2 && absLat < 2.65) {
        // Side-by-side wheel-to-wheel -> give safe racing room without running off road!
        const yieldDir = latDiff >= 0 ? -1 : 1;
        desiredAvoidOffset += yieldDir * (2.65 - absLat) * 0.65;
        urgentPass = true;
      }
    }

    desiredAvoidOffset = clamp(desiredAvoidOffset, -safeHalfW * 0.75, safeHalfW * 0.75);
    const avoidRate = urgentPass ? 8.5 : 4.6;
    const avoidBlend = 1 - Math.exp(-avoidRate * dt);
    this.overtakeOffset += (desiredAvoidOffset - this.overtakeOffset) * avoidBlend;

    // 3. Individual racing line + apex cutting + look-ahead steering target
    const lookAheadM = clamp(10.5 + speedMs * 0.42, 10.5, 25.0);
    const lookSteps = Math.max(2, Math.round(lookAheadM / avgSegLen));
    const targetFrame = frames[(query.segmentIndex + lookSteps) % n]!;

    // Cut toward the inside of banked corners according to driver's apexAffinity
    const apexSign = targetFrame.bankAngle > 0.015 ? -1 : targetFrame.bankAngle < -0.015 ? 1 : 0;
    const apexAmount =
      apexSign *
      Math.min(1, Math.abs(targetFrame.bankAngle) * 7.2) *
      (safeHalfW * 0.58) *
      this.profile.apexAffinity;

    const targetLat = clamp(
      this.profile.lineBiasM + apexAmount + this.overtakeOffset,
      -safeHalfW,
      safeHalfW
    );

    const aimX = targetFrame.x + targetFrame.rx * targetLat;
    const aimZ = targetFrame.z + targetFrame.rz * targetLat;

    const dx = aimX - state.x;
    const dz = aimZ - state.z;
    const desiredHeading = Math.atan2(-dx, -dz);
    const headingError = normalizeAngle(desiredHeading - state.heading);

    // Positive headingError = target is to the LEFT => steer = -1
    // Mild damping from current yawRate prevents fishtailing on ice/mud
    const steerGain = 1.65;
    const steer = clamp(-headingError * steerGain + state.yawRate * 0.16, -1, 1);

    // 4. Multi-horizon dynamic corner braking & upcoming hazard (ice/puddle) awareness
    let maxCurvature = 0;
    let upcomingHazardFactor = 1.0;
    const horizonsM = [14, 28, 44, 60];
    for (const hM of horizonsM) {
      const idx = (query.segmentIndex + Math.round(hM / avgSegLen)) % n;
      const fCurr = frames[idx]!;
      const fPrev = frames[(idx - 2 + n) % n]!;
      const fNext = frames[(idx + 2) % n]!;
      const chordAngle = Math.hypot(fNext.tx - fPrev.tx, fNext.tz - fPrev.tz);
      const curv = chordAngle / (4 * avgSegLen);
      if (curv > maxCurvature) maxCurvature = curv;

      // Brake proactively when approaching ice patches or deep forest puddles
      for (const zone of spatial.definition.specialZones) {
        if (fCurr.u >= zone.uStart && fCurr.u <= zone.uEnd) {
          upcomingHazardFactor = Math.min(
            upcomingHazardFactor,
            zone.surface === 'ice' ? 0.72 : 0.82
          );
        }
      }
    }

    // Surface-specific grip limit (respects snow/ice/mud grip so Profi AI stays off walls!)
    const surfGripFactor = clamp(
      query.surface.grip * 0.4 + query.surface.lateralGrip * 0.6,
      0.32,
      1.15
    );

    // Consistency oscillation: Profi stays razor-consistent, Amateur has natural human variance
    const consistencySwing =
      1 - (1 - difficulty.aiConsistency) * (0.5 + 0.5 * Math.sin(this.paceNoisePhase));
    const driverPace = this.profile.baseSkill * difficulty.aiPaceMultiplier * consistencySwing;

    // Straightaway speed cap & corner speed ceiling (v = sqrt(a_lat / curvature))
    const straightCapMs = 44.0 * driverPace * (0.72 + 0.32 * Math.sqrt(surfGripFactor));
    const lateralAccelBudget =
      (11.2 * surfGripFactor * upcomingHazardFactor * (0.65 + 0.45 * driverPace)) /
      difficulty.aiBrakingCaution;
    const cornerSpeedMs =
      maxCurvature > 0.0035
        ? Math.sqrt(lateralAccelBudget / maxCurvature)
        : straightCapMs;

    // Pull back gently if running off-track (e.g. desert deep sand) to rejoin cleanly
    const offTrackFactor = query.isOffTrack ? 0.75 : 1.0;
    const targetSpeedMs =
      Math.min(straightCapMs, cornerSpeedMs) * blockingSlowFactor * offTrackFactor;

    const speedError = targetSpeedMs - speedMs;
    let throttle = 0;
    let brake = 0;

    if (speedError >= -0.6) {
      const driftThrottleScale = clamp(1 - (state.driftAngleDeg - 16) * 0.018, 0.4, 1.0);
      throttle = clamp(0.58 + speedError * 0.16, 0.15, 1.0) * driftThrottleScale;
    } else {
      brake = clamp((-speedError - 0.6) * 0.22, 0.12, 1.0);
    }

    // Brief rally handbrake tap only on tight non-ice hairpins
    const handbrake =
      Math.abs(headingError) > 0.82 && speedMs > 15 && query.surface.id !== 'ice';

    return { throttle, brake, steer, handbrake };
  }
}
