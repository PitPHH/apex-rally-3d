export interface CarControlInput {
  /** Accelerator pedal 0..1 */
  throttle: number;
  /** Brake / auto-reverse pedal 0..1 */
  brake: number;
  /** Dedicated reverse gear pedal 0..1 (optional, engages R immediately) */
  reverse?: number;
  /** Steering input -1 (left) .. +1 (right) */
  steer: number;
  /** Handbrake engaged for drift initiation */
  handbrake: boolean;
}

export interface VehicleConfig {
  readonly massKg: number;
  readonly wheelbaseM: number;
  readonly trackWidthM: number;
  readonly wheelRadiusM: number;
  /** Peak longitudinal drive force in Newtons (AWD rally launch) */
  readonly maxDriveForceN: number;
  /** Peak braking force in Newtons */
  readonly maxBrakeForceN: number;
  /** Peak reverse drive force in Newtons */
  readonly maxReverseForceN: number;
  /** Target top speed on flat tarmac in m/s (~194 km/h) */
  readonly maxForwardSpeedMs: number;
  /** Target max reverse speed in m/s (~38 km/h) */
  readonly maxReverseSpeedMs: number;
  /** Aerodynamic drag coefficient * frontal area * 0.5 * airDensity */
  readonly aeroDragCoeff: number;
  /** Base lateral tire stiffness (N per m/s lateral velocity scaled by surface) */
  readonly lateralStiffness: number;
  /** Maximum front wheel steering angle at low speed (radians) */
  readonly maxSteerAngleRad: number;
  /** Minimum front wheel steering angle at high speed (radians) */
  readonly highSpeedSteerAngleRad: number;
  /** Speed (m/s) where steering sensitivity reaches its high-speed floor */
  readonly steerFadeSpeedMs: number;
  /** Steering input ramp speed (units/sec) */
  readonly steerResponseRate: number;
  /** Steering centering speed (units/sec) */
  readonly steerReturnRate: number;
  /** Natural yaw damping to keep slides controllable */
  readonly yawDamping: number;
  /** Mild counter-steer stability assist strength for keyboard/touch */
  readonly stabilityAssist: number;
  /** Suspension spring stiffness (pitch, roll, heave) */
  readonly pitchStiffness: number;
  readonly pitchDamping: number;
  readonly maxPitchRad: number;
  readonly rollStiffness: number;
  readonly rollDamping: number;
  readonly maxRollRad: number;
  readonly heaveStiffness: number;
  readonly heaveDamping: number;
  readonly maxSuspensionTravelM: number;
  /** 6-speed rally sequential gear top speeds (m/s) */
  readonly gearTopSpeedsMs: readonly number[];
  readonly idleRpm: number;
  readonly redlineRpm: number;
}

export const RALLY_CAR_CONFIG: VehicleConfig = {
  massKg: 1260,
  wheelbaseM: 2.56,
  trackWidthM: 1.66,
  wheelRadiusM: 0.34,
  maxDriveForceN: 15800,
  maxBrakeForceN: 20500,
  maxReverseForceN: 11200,
  maxForwardSpeedMs: 54.5, // ~196 km/h
  maxReverseSpeedMs: 13.5, // ~49 km/h
  aeroDragCoeff: 0.42,
  lateralStiffness: 7.4,
  maxSteerAngleRad: (34 * Math.PI) / 180,
  highSpeedSteerAngleRad: (13 * Math.PI) / 180,
  steerFadeSpeedMs: 46,
  steerResponseRate: 6.2,
  steerReturnRate: 9.0,
  yawDamping: 4.8,
  stabilityAssist: 0.42,
  pitchStiffness: 58,
  pitchDamping: 11.5,
  maxPitchRad: (5.2 * Math.PI) / 180,
  rollStiffness: 52,
  rollDamping: 9.8,
  maxRollRad: (7.5 * Math.PI) / 180,
  heaveStiffness: 95,
  heaveDamping: 14.5,
  maxSuspensionTravelM: 0.14,
  gearTopSpeedsMs: [12.5, 20.5, 29.0, 37.5, 46.0, 56.0],
  idleRpm: 1050,
  redlineRpm: 8200,
};
