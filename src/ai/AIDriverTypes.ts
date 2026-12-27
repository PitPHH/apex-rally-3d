import type { CarPhysicsState } from '../physics/RallyCarPhysics.ts';
import type { CarControlInput } from '../physics/VehicleConfig.ts';
import type { TrackWaypoint } from '../tracks/TrackTypes.ts';

export interface AIDriverConfig {
  readonly skill: number;
  readonly lookAheadM: number;
  readonly handbrakeCornerRad: number;
}

export interface OtherCarSnapshot {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly u: number;
  readonly lateralOffsetM: number;
  readonly speedMs: number;
}

export interface AIDriver {
  readonly id: string;
  computeControl(
    state: CarPhysicsState,
    waypoints: readonly TrackWaypoint[],
    dt: number
  ): CarControlInput;
  reset(): void;
}
