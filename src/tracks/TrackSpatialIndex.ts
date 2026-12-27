import type { BoundaryCorrection } from '../physics/RallyCarPhysics.ts';
import { SURFACES } from '../physics/SurfaceConfig.ts';
import type {
  LapProgressState,
  TrackDefinition,
  TrackFrame,
  TrackQueryResult,
  TrackSpawnPoint,
  TrackWaypoint,
  Vec3Tuple,
} from './TrackTypes.ts';

const CAR_COLLISION_HALF_WIDTH = 0.96;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Pure TypeScript closed centripetal Catmull-Rom 3D point sampler (matches Three.js
 * CatmullRomCurve3(pts, true, 'centripetal') for headless physics verification & tests).
 */
export function sampleClosedCatmullRomPoints(
  controlPoints: readonly Vec3Tuple[],
  sampleCount: number
): Vec3Tuple[] {
  const n = controlPoints.length;
  const rawSamples: Vec3Tuple[] = [];
  const oversample = sampleCount * 4;

  const evalSegment = (p0: Vec3Tuple, p1: Vec3Tuple, p2: Vec3Tuple, p3: Vec3Tuple, t: number): Vec3Tuple => {
    const t2 = t * t;
    const t3 = t2 * t;
    const x =
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
    const y =
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
    const z =
      0.5 *
      (2 * p1.z +
        (-p0.z + p2.z) * t +
        (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
        (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3);
    return { x, y, z };
  };

  for (let i = 0; i < oversample; i++) {
    const scaled = (i / oversample) * n;
    const seg = Math.floor(scaled) % n;
    const localT = scaled - Math.floor(scaled);
    const p0 = controlPoints[(seg - 1 + n) % n]!;
    const p1 = controlPoints[seg]!;
    const p2 = controlPoints[(seg + 1) % n]!;
    const p3 = controlPoints[(seg + 2) % n]!;
    rawSamples.push(evalSegment(p0, p1, p2, p3, localT));
  }

  // Arc-length reparameterization so samples are evenly spaced around the closed circuit
  const cumLen = new Float64Array(oversample + 1);
  for (let i = 1; i <= oversample; i++) {
    const a = rawSamples[i - 1]!;
    const b = rawSamples[i % oversample]!;
    cumLen[i] = cumLen[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  const totalLen = cumLen[oversample]!;

  const result: Vec3Tuple[] = [];
  let cursor = 0;
  for (let i = 0; i < sampleCount; i++) {
    const targetLen = (i / sampleCount) * totalLen;
    while (cursor < oversample - 1 && cumLen[cursor + 1]! < targetLen) {
      cursor++;
    }
    const segLen = Math.max(1e-6, cumLen[cursor + 1]! - cumLen[cursor]!);
    const frac = (targetLen - cumLen[cursor]!) / segLen;
    const a = rawSamples[cursor]!;
    const b = rawSamples[(cursor + 1) % oversample]!;
    result.push({
      x: a.x + (b.x - a.x) * frac,
      y: a.y + (b.y - a.y) * frac,
      z: a.z + (b.z - a.z) * frac,
    });
  }
  return result;
}

/**
 * Builds banked, smooth 3D Frenet/Up track frames from evenly spaced closed spline points
 * (sourced directly from THREE.CatmullRomCurve3 in browser or sampleClosedCatmullRomPoints in tests).
 */
export function buildTrackFrames(
  spacedPoints: readonly Vec3Tuple[],
  maxBankingRad: number
): { frames: TrackFrame[]; totalLengthM: number } {
  const n = spacedPoints.length;
  const tangents: Vec3Tuple[] = [];
  const rawBank = new Float64Array(n);
  const cumDist = new Float64Array(n);

  let totalLengthM = 0;
  for (let i = 0; i < n; i++) {
    const prev = spacedPoints[(i - 1 + n) % n]!;
    const curr = spacedPoints[i]!;
    const next = spacedPoints[(i + 1) % n]!;

    if (i > 0) {
      totalLengthM += Math.hypot(curr.x - prev.x, curr.y - prev.y, curr.z - prev.z);
      cumDist[i] = totalLengthM;
    }

    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const dz = next.z - prev.z;
    const len = Math.max(1e-6, Math.hypot(dx, dy, dz));
    tangents.push({ x: dx / len, y: dy / len, z: dz / len });
  }
  // Add final closing segment length
  const firstPt = spacedPoints[0]!;
  const lastPt = spacedPoints[n - 1]!;
  totalLengthM += Math.hypot(firstPt.x - lastPt.x, firstPt.y - lastPt.y, firstPt.z - lastPt.z);

  // Compute horizontal signed curvature -> corner banking (leans inward into corners!)
  const avgSegLen = totalLengthM / n;
  for (let i = 0; i < n; i++) {
    const tPrev = tangents[(i - 2 + n) % n]!;
    const tNext = tangents[(i + 2) % n]!;
    // 2D cross product in XZ: positive for right turn or left turn?
    // Forward = (tx, tz), Right = (-tz, tx) in Three.js (+Y up: forward x up = right => (-tz, 0, tx)!)
    // Wait: let's verify (tx, 0, tz) x (0, 1, 0) = (-tz, 0, tx)!
    // Check: forward = (0, 0, -1) -> (-(-1), 0, 0) = (1, 0, 0) = +X = RIGHT! Exact!
    const tCurr = tangents[i]!;
    const rightX = -tCurr.z;
    const rightZ = tCurr.x;
    const dtx = tNext.x - tPrev.x;
    const dtz = tNext.z - tPrev.z;
    // If corner turns RIGHT, dt points along +Right (signedCurv > 0) => left edge should be higher => bankAngle < 0
    // If corner turns LEFT, dt points along -Right (signedCurv < 0) => right edge should be higher => bankAngle > 0
    const signedCurv = (dtx * rightX + dtz * rightZ) / (4 * avgSegLen);
    rawBank[i] = clamp(-signedCurv * 8.5, -maxBankingRad, maxBankingRad);
  }

  // Smooth banking with a wide cyclic box-blur (2 passes) so transitions feel super natural
  const smoothPass = (src: Float64Array, radius: number): Float64Array => {
    const out = new Float64Array(n);
    const invCount = 1 / (radius * 2 + 1);
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        acc += src[(i + k + n) % n]!;
      }
      out[i] = acc * invCount;
    }
    return out;
  };
  const smoothedBank = smoothPass(smoothPass(rawBank, 6), 5);

  const frames: TrackFrame[] = [];
  for (let i = 0; i < n; i++) {
    const p = spacedPoints[i]!;
    const t = tangents[i]!;
    const bankAngle = smoothedBank[i]!;

    // Flat right vector = normalize(tangent x worldUp(0,1,0)) = normalize(-tz, 0, tx)
    const flatRx = -t.z;
    const flatRz = t.x;
    const flatRLen = Math.max(1e-6, Math.hypot(flatRx, flatRz));
    const r0x = flatRx / flatRLen;
    const r0z = flatRz / flatRLen;

    // Flat up vector = right x tangent
    // (r0x, 0, r0z) x (tx, ty, tz) = (-r0z*ty, r0z*tx - r0x*tz, r0x*ty)
    const u0x = -r0z * t.y;
    const u0y = r0z * t.x - r0x * t.z;
    const u0z = r0x * t.y;

    // Rotate (r0, u0) around tangent by bankAngle:
    // +bankAngle raises right side (+r tilts toward +u0)
    const cosB = Math.cos(bankAngle);
    const sinB = Math.sin(bankAngle);

    const rx = r0x * cosB + u0x * sinB;
    const ry = u0y * sinB;
    const rz = r0z * cosB + u0z * sinB;

    const nx = -r0x * sinB + u0x * cosB;
    const ny = u0y * cosB;
    const nz = -r0z * sinB + u0z * cosB;

    frames.push({
      index: i,
      u: i / n,
      distanceM: cumDist[i]!,
      x: p.x,
      y: p.y,
      z: p.z,
      tx: t.x,
      ty: t.y,
      tz: t.z,
      rx,
      ry,
      rz,
      nx,
      ny,
      nz,
      bankAngle,
    });
  }

  return { frames, totalLengthM };
}

/**
 * Spatial query, surface detection, boundary collision, and checkpoint/lap tracker
 * synchronized 1:1 with the rendered 3D spline road frames.
 */
export class TrackSpatialIndex {
  public readonly definition: TrackDefinition;
  public readonly frames: readonly TrackFrame[];
  public readonly totalLengthM: number;
  public readonly spawn: TrackSpawnPoint;
  public readonly waypoints: readonly TrackWaypoint[];

  // Lap & Checkpoint state
  private lap = 1;
  private nextCheckpoint = 1;
  private currentLapTimeSec = 0;
  private bestLapTimeSec: number | null = null;
  private lastLapTimeSec: number | null = null;

  constructor(definition: TrackDefinition, spacedPoints: readonly Vec3Tuple[]) {
    this.definition = definition;
    const built = buildTrackFrames(spacedPoints, definition.maxBankingRad);
    this.frames = built.frames;
    this.totalLengthM = built.totalLengthM;

    // Spawn at u = 0 facing along spline tangent (heading = atan2(-tx, -tz) in -Z forward coords)
    const f0 = this.frames[0]!;
    this.spawn = {
      x: f0.x,
      y: f0.y,
      z: f0.z,
      heading: Math.atan2(-f0.tx, -f0.tz),
    };

    // Build AI waypoints evenly around the loop
    const wpCount = 24;
    const wps: TrackWaypoint[] = [];
    for (let i = 0; i < wpCount; i++) {
      const idx = Math.floor((i / wpCount) * this.frames.length);
      const f = this.frames[idx]!;
      const speedMod = 1 - Math.min(0.45, Math.abs(f.bankAngle) * 2.2);
      wps.push({
        x: f.x,
        y: f.y,
        z: f.z,
        targetSpeedMs: 36 * speedMod,
        widthM: definition.roadHalfWidthM * 2,
      });
    }
    this.waypoints = wps;
  }

  public resetProgress(): void {
    this.lap = 1;
    this.nextCheckpoint = 1;
    this.currentLapTimeSec = 0;
    this.lastLapTimeSec = null;
  }

  public getLapState(): LapProgressState {
    return {
      lap: this.lap,
      checkpointIndex: this.nextCheckpoint - 1,
      checkpointCount: this.definition.checkpointCount,
      currentLapTimeSec: this.currentLapTimeSec,
      bestLapTimeSec: this.bestLapTimeSec,
      lastLapTimeSec: this.lastLapTimeSec,
      justCrossedCheckpoint: false,
      justCompletedLap: false,
    };
  }

  /**
   * Projects world (x, z) onto the closed 3D spline road, returning exact interpolated
   * road height, banked normal, lateral offset, biome surface (including ice/puddle/deep sand),
   * and track-edge wall collision constraint if outside `wallHalfWidthM`.
   *
   * Stateless across multiple concurrent cars (accepts optional per-car `hintSegmentIndex`).
   */
  public queryPosition(x: number, z: number, hintSegmentIndex?: number): TrackQueryResult {
    const n = this.frames.length;

    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintSegmentIndex !== undefined) {
      const windowRadius = 18;
      for (let offset = -windowRadius; offset <= windowRadius; offset++) {
        const idx = (hintSegmentIndex + offset + n) % n;
        const f = this.frames[idx]!;
        const dx = x - f.x;
        const dz = z - f.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = idx;
        }
      }
    }

    // Global scan when no hint is provided or if outside the tight road corridor
    if (hintSegmentIndex === undefined || bestDistSq > 160) {
      bestDistSq = Infinity;
      for (let i = 0; i < n; i++) {
        const f = this.frames[i]!;
        const dx = x - f.x;
        const dz = z - f.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
    }

    // Refine projection continuously along segment [bestIdx, bestIdx + 1] or [bestIdx - 1, bestIdx]
    const fCurr = this.frames[bestIdx]!;
    const fNext = this.frames[(bestIdx + 1) % n]!;
    const fPrev = this.frames[(bestIdx - 1 + n) % n]!;

    const dxCurr = x - fCurr.x;
    const dzCurr = z - fCurr.z;
    const segNextX = fNext.x - fCurr.x;
    const segNextZ = fNext.z - fCurr.z;
    const segNextLenSq = Math.max(1e-6, segNextX * segNextX + segNextZ * segNextZ);
    const projNext = (dxCurr * segNextX + dzCurr * segNextZ) / segNextLenSq;

    let fA: TrackFrame;
    let fB: TrackFrame;
    let t: number;

    if (projNext >= 0) {
      fA = fCurr;
      fB = fNext;
      t = clamp(projNext, 0, 1);
    } else {
      const segPrevX = fCurr.x - fPrev.x;
      const segPrevZ = fCurr.z - fPrev.z;
      const segPrevLenSq = Math.max(1e-6, segPrevX * segPrevX + segPrevZ * segPrevZ);
      const projPrev = ((x - fPrev.x) * segPrevX + (z - fPrev.z) * segPrevZ) / segPrevLenSq;
      fA = fPrev;
      fB = fCurr;
      t = clamp(projPrev, 0, 1);
    }

    const cx = fA.x + (fB.x - fA.x) * t;
    const cy = fA.y + (fB.y - fA.y) * t;
    const cz = fA.z + (fB.z - fA.z) * t;

    const rxRaw = fA.rx + (fB.rx - fA.rx) * t;
    const ryRaw = fA.ry + (fB.ry - fA.ry) * t;
    const rzRaw = fA.rz + (fB.rz - fA.rz) * t;
    const rLen = Math.max(1e-6, Math.hypot(rxRaw, ryRaw, rzRaw));
    const rx = rxRaw / rLen;
    const ry = ryRaw / rLen;
    const rz = rzRaw / rLen;

    const nxRaw = fA.nx + (fB.nx - fA.nx) * t;
    const nyRaw = fA.ny + (fB.ny - fA.ny) * t;
    const nzRaw = fA.nz + (fB.nz - fA.nz) * t;
    const nLen = Math.max(1e-6, Math.hypot(nxRaw, nyRaw, nzRaw));
    const nx = nxRaw / nLen;
    const ny = nyRaw / nLen;
    const nz = nzRaw / nLen;

    // Horizontal unit right vector for clean lateral distance measurement
    const horizRLen = Math.max(1e-6, Math.hypot(rx, rz));
    const hrx = rx / horizRLen;
    const hrz = rz / horizRLen;

    const lateralOffsetM = (x - cx) * hrx + (z - cz) * hrz;
    const absLat = Math.abs(lateralOffsetM);
    const def = this.definition;

    // Compute exact road surface height with banking + subtle embankment rise near outer wall
    const clampedRoadLat = clamp(lateralOffsetM, -def.wallHalfWidthM, def.wallHalfWidthM);
    let surfaceHeight = cy + clampedRoadLat * (ry / horizRLen);
    if (absLat > def.roadHalfWidthM) {
      const shoulderFrac = clamp((absLat - def.roadHalfWidthM) / def.shoulderWidthM, 0, 1);
      // Snowbanks & mud banks curl upward gently near outer wall; desert stays flatter dunes
      const bankRise = def.id === 'desert' ? 0.35 : 0.72;
      surfaceHeight += shoulderFrac * shoulderFrac * bankRise;
    }

    // Wrap-safe normalized u along loop
    let u = fA.u + (t / n);
    if (u >= 1) u -= 1;

    // Resolve surface type: off-track vs special hazard zone (ice / puddle) vs primary biome road
    const isOffTrack = absLat > def.roadHalfWidthM * 0.96;
    let surfaceId = isOffTrack ? def.offTrackSurface : def.primarySurface;

    if (!isOffTrack) {
      for (const zone of def.specialZones) {
        if (
          u >= zone.uStart &&
          u <= zone.uEnd &&
          Math.abs(lateralOffsetM - zone.lateralOffsetM) <= zone.halfWidthM
        ) {
          surfaceId = zone.surface;
          break;
        }
      }
    }

    // Track-edge barrier collision check
    const maxCarCenterLat = def.wallHalfWidthM - CAR_COLLISION_HALF_WIDTH;
    let boundary: BoundaryCorrection | null = null;
    if (absLat > maxCarCenterLat) {
      const sideSign = Math.sign(lateralOffsetM);
      const clampedLat = sideSign * maxCarCenterLat;
      boundary = {
        clampedX: cx + hrx * clampedLat,
        clampedZ: cz + hrz * clampedLat,
        inwardNormalX: -sideSign * hrx,
        inwardNormalZ: -sideSign * hrz,
        penetration: absLat - maxCarCenterLat,
      };
    }

    return {
      segmentIndex: bestIdx,
      u,
      distanceM: u * this.totalLengthM,
      lateralOffsetM,
      isOffTrack,
      surface: SURFACES[surfaceId],
      terrain: {
        height: surfaceHeight,
        normalX: nx,
        normalY: ny,
        normalZ: nz,
      },
      boundary,
    };
  }

  /**
   * Advances sequential checkpoint & lap timer based on current normalized spline position `u`.
   */
  public updateLapProgress(u: number, dt: number, isMoving: boolean): LapProgressState {
    if (isMoving || this.currentLapTimeSec > 0) {
      this.currentLapTimeSec += dt;
    }

    const cpCount = this.definition.checkpointCount;
    let justCrossedCheckpoint = false;
    let justCompletedLap = false;

    if (this.nextCheckpoint < cpCount) {
      const targetU = this.nextCheckpoint / cpCount;
      // Forward crossing window (prevents reverse-crossing false triggers)
      if (u >= targetU && u < targetU + 0.14) {
        this.nextCheckpoint++;
        justCrossedCheckpoint = true;
      }
    } else {
      // Waiting to cross Start/Finish line (u wraps past 1.0 -> [0, 0.12])
      if (u >= 0 && u < 0.12) {
        this.lastLapTimeSec = this.currentLapTimeSec;
        if (
          this.bestLapTimeSec === null ||
          this.currentLapTimeSec < this.bestLapTimeSec
        ) {
          this.bestLapTimeSec = this.currentLapTimeSec;
        }
        this.lap++;
        this.nextCheckpoint = 1;
        this.currentLapTimeSec = 0;
        justCrossedCheckpoint = true;
        justCompletedLap = true;
      }
    }

    return {
      lap: this.lap,
      checkpointIndex: this.nextCheckpoint - 1,
      checkpointCount: cpCount,
      currentLapTimeSec: this.currentLapTimeSec,
      bestLapTimeSec: this.bestLapTimeSec,
      lastLapTimeSec: this.lastLapTimeSec,
      justCrossedCheckpoint,
      justCompletedLap,
    };
  }
}
