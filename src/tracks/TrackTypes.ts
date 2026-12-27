import type { BoundaryCorrection, TerrainContact } from '../physics/RallyCarPhysics.ts';
import type { SurfaceParams, SurfaceType } from '../physics/SurfaceConfig.ts';

export type BiomeId = 'winter' | 'desert' | 'mud_forest';
export type WeatherMode = 'snow' | 'none' | 'rain';

export interface Vec3Tuple {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface TrackSpecialZone {
  /** Normalized spline start u (0..1) */
  readonly uStart: number;
  /** Normalized spline end u (0..1) */
  readonly uEnd: number;
  /** Lateral center offset in meters (0 = road centerline) */
  readonly lateralOffsetM: number;
  /** Lateral half-width of the patch in meters */
  readonly halfWidthM: number;
  /** Physics surface override inside this zone ('ice' or 'puddle') */
  readonly surface: SurfaceType;
}

export interface TrackDefinition {
  readonly id: BiomeId;
  readonly name: string;
  readonly subtitle: string;
  readonly primarySurface: SurfaceType;
  readonly offTrackSurface: SurfaceType;
  readonly weather: WeatherMode;
  readonly roadHalfWidthM: number;
  readonly shoulderWidthM: number;
  readonly wallHalfWidthM: number;
  /** Maximum automatic corner banking in radians */
  readonly maxBankingRad: number;
  /** Number of checkpoints around the closed loop (including Start/Finish at u=0) */
  readonly checkpointCount: number;
  /** Closed 3D Catmull-Rom control points (meters) */
  readonly controlPoints: readonly Vec3Tuple[];
  /** Special surface hazards (ice patches on winter, reflective water puddles on mud forest) */
  readonly specialZones: readonly TrackSpecialZone[];
}

export interface TrackFrame {
  readonly index: number;
  /** Normalized parameter 0..1 */
  readonly u: number;
  /** Cumulative arc length in meters */
  readonly distanceM: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Unit forward tangent along spline */
  readonly tx: number;
  readonly ty: number;
  readonly tz: number;
  /** Unit right vector perpendicular to tangent (including banking tilt) */
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
  /** Unit surface up normal (tilted by slope & banking) */
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  /** Banking angle in radians (+ raises right edge for left turns, - raises left edge for right turns) */
  readonly bankAngle: number;
}

export interface TrackQueryResult {
  readonly segmentIndex: number;
  readonly u: number;
  readonly distanceM: number;
  readonly lateralOffsetM: number;
  readonly isOffTrack: boolean;
  readonly surface: SurfaceParams;
  readonly terrain: TerrainContact;
  readonly boundary: BoundaryCorrection | null;
}

export interface TrackWaypoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly targetSpeedMs: number;
  readonly widthM: number;
}

export interface TrackSpawnPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
}

export interface LapProgressState {
  readonly lap: number;
  readonly checkpointIndex: number;
  readonly checkpointCount: number;
  readonly currentLapTimeSec: number;
  readonly bestLapTimeSec: number | null;
  readonly lastLapTimeSec: number | null;
  readonly justCrossedCheckpoint: boolean;
  readonly justCompletedLap: boolean;
}
