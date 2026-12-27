import type { CarPhysicsState } from '../physics/RallyCarPhysics.ts';
import type { CarControlInput } from '../physics/VehicleConfig.ts';
import type { TrackWaypoint } from '../tracks/TrackTypes.ts';
import type { AIDriver, AIDriverConfig } from './AIDriverTypes.ts';

const DEFAULT_AI_CONFIG: AIDriverConfig = {
  skill: 0.85,
  lookAheadM: 14,
  handbrakeCornerRad: 0.72,
};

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
 * Pure-pursuit rally AI skeleton ready to drive RallyCarPhysics
 * using the exact same CarControlInput contract as the player.
 */
export class StubAIDriver implements AIDriver {
  public readonly id: string;
  private readonly config: AIDriverConfig;
  private waypointIndex = 0;

  constructor(id = 'ai-rally-1', config: Partial<AIDriverConfig> = {}) {
    this.id = id;
    this.config = { ...DEFAULT_AI_CONFIG, ...config };
  }

  public reset(): void {
    this.waypointIndex = 0;
  }

  public computeControl(
    state: CarPhysicsState,
    waypoints: readonly TrackWaypoint[],
    _dt: number
  ): CarControlInput {
    if (waypoints.length === 0) {
      return { throttle: 0, brake: 1, steer: 0, handbrake: false };
    }

    let target = waypoints[this.waypointIndex % waypoints.length]!;
    const dist = Math.hypot(target.x - state.x, target.z - state.z);
    if (dist < this.config.lookAheadM) {
      this.waypointIndex = (this.waypointIndex + 1) % waypoints.length;
      target = waypoints[this.waypointIndex]!;
    }

    // Desired heading in Three.js (-Z forward) coordinates: atan2(-dx, -dz)
    const dx = target.x - state.x;
    const dz = target.z - state.z;
    const desiredHeading = Math.atan2(-dx, -dz);
    const headingError = normalizeAngle(desiredHeading - state.heading);

    // Positive headingError means target is to the LEFT => steer = -1
    const steer = clamp(-headingError * 1.45, -1, 1);

    const targetSpeed = target.targetSpeedMs * this.config.skill;
    const currentSpeed = Math.max(0, state.forwardSpeed);
    const speedDelta = targetSpeed - currentSpeed;

    const throttle = speedDelta > -1.0 ? clamp(0.45 + speedDelta * 0.12, 0, 1) : 0;
    const brake = speedDelta < -2.5 ? clamp((-speedDelta - 2.0) * 0.15, 0, 1) : 0;
    const handbrake =
      Math.abs(headingError) > this.config.handbrakeCornerRad && currentSpeed > 14;

    return { throttle, brake, steer, handbrake };
  }
}
