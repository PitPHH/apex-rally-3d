import type { OtherCarSnapshot } from '../ai/AIDriverTypes.ts';
import { ALL_RACER_PROFILES, type RacerProfile } from '../ai/RacerProfiles.ts';
import { RallyAIDriver } from '../ai/RallyAIDriver.ts';
import { resolveCarToCarCollisions } from '../physics/CarCollision.ts';
import {
  DIFFICULTY_PRESETS,
  type DifficultyConfig,
  type DifficultyId,
} from '../physics/DifficultyConfig.ts';
import {
  RallyCarPhysics,
  type PhysicsAssistProfile,
} from '../physics/RallyCarPhysics.ts';
import type { CarControlInput } from '../physics/VehicleConfig.ts';
import type { TrackSpatialIndex } from '../tracks/TrackSpatialIndex.ts';
import { getPointsForPosition, LAPS_PER_RACE } from './ChampionshipManager.ts';
import type { StageDriverResult } from './StorageService.ts';

export type RacePhase = 'idle' | 'countdown' | 'racing' | 'finished';

export interface RaceEntrant {
  readonly profile: RacerProfile;
  readonly physics: RallyCarPhysics;
  readonly ai: RallyAIDriver | null;
  lap: number;
  nextCheckpoint: number;
  u: number;
  lateralOffsetM: number;
  lapStartTimeSec: number;
  bestLapSec: number | null;
  lastLapSec: number | null;
  finishTimeSec: number | null;
  finished: boolean;
  totalProgress: number;
  position: number;
}

export interface LiveRaceSnapshot {
  readonly phase: RacePhase;
  readonly countdownSec: number;
  readonly raceTimeSec: number;
  readonly totalLaps: number;
  readonly playerPosition: number;
  readonly playerLap: number;
  readonly playerCheckpoint: number;
  readonly checkpointCount: number;
  readonly playerCurrentLapTimeSec: number;
  readonly playerBestLapSec: number | null;
  /** > 0 when player experienced a wall or car-to-car impact since last read */
  readonly playerCollisionIntensity: number;
  readonly order: readonly {
    readonly id: string;
    readonly shortName: string;
    readonly numberText: string;
    readonly position: number;
    readonly isPlayer: boolean;
    readonly accentColor: number;
  }[];
  readonly results: readonly StageDriverResult[] | null;
}

/**
 * Pure-TypeScript 6-car Rally Race Coordinator (Player + 5 AI rivals).
 * Handles staggered start grid, 3-2-1-GO countdown, sequential checkpoints,
 * 3-lap race completion, live rankings, car-to-car collisions, and results projection.
 */
export class RaceSession {
  public readonly entrants: readonly RaceEntrant[];
  public readonly totalLaps: number;

  private difficulty: DifficultyConfig = DIFFICULTY_PRESETS.amateur;
  private playerAssists: PhysicsAssistProfile;
  private phase: RacePhase = 'idle';
  private countdownSec = 3.0;
  private raceTimeSec = 0;
  private pendingPlayerCollision = 0;
  private finalResults: StageDriverResult[] | null = null;
  private readonly snapshotsScratch: OtherCarSnapshot[] = [];

  constructor(totalLaps = LAPS_PER_RACE) {
    this.totalLaps = totalLaps;
    this.playerAssists = this.buildPlayerAssists(this.difficulty);

    this.entrants = ALL_RACER_PROFILES.map((profile, idx) => ({
      profile,
      physics: new RallyCarPhysics(),
      ai: profile.isPlayer ? null : new RallyAIDriver(profile),
      lap: 1,
      nextCheckpoint: 1,
      u: 0,
      lateralOffsetM: 0,
      lapStartTimeSec: 0,
      bestLapSec: null,
      lastLapSec: null,
      finishTimeSec: null,
      finished: false,
      totalProgress: 0,
      position: idx + 1,
    }));
  }

  public getPlayer(): RaceEntrant {
    return this.entrants[0]!;
  }

  public getPhase(): RacePhase {
    return this.phase;
  }

  public setDifficulty(id: DifficultyId): void {
    this.difficulty = DIFFICULTY_PRESETS[id];
    this.playerAssists = this.buildPlayerAssists(this.difficulty);
  }

  public getDifficulty(): DifficultyConfig {
    return this.difficulty;
  }

  /**
   * Lines up all 6 cars in a staggered 2x3 motorsport starting grid just behind Start/Finish
   * and starts the 3-2-1-GO countdown (or stays in 'idle' for live menu preview).
   */
  public setupGrid(
    spatial: TrackSpatialIndex,
    startPhase: 'idle' | 'countdown' | 'racing' = 'countdown',
    gridOrderIds?: readonly string[]
  ): void {
    this.phase = startPhase;
    this.countdownSec = startPhase === 'countdown' ? 3.2 : 0;
    this.raceTimeSec = 0;
    this.finalResults = null;

    // Default grid: AI rivals P1..P4, Player P5, AI #88 P6 for immediate overtaking excitement
    const ordered: RaceEntrant[] = gridOrderIds
      ? [...this.entrants].sort((a, b) => {
          const ia = gridOrderIds.indexOf(a.profile.id);
          const ib = gridOrderIds.indexOf(b.profile.id);
          return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
        })
      : [
          this.entrants[1]!, // #07 Lindqvist P1
          this.entrants[2]!, // #12 Moreau P2
          this.entrants[3]!, // #23 Takahashi P3
          this.entrants[4]!, // #44 Rossi P4
          this.entrants[0]!, // #01 Player P5
          this.entrants[5]!, // #88 Lindholm P6
        ];

    const frames = spatial.frames;
    const n = frames.length;
    const avgSegLen = spatial.totalLengthM / n;

    for (let slot = 0; slot < ordered.length; slot++) {
      const entrant = ordered[slot]!;
      // Place grid rows 6m apart behind Start/Finish gantry (u = 0)
      const backMeters = 7.0 + slot * 6.0;
      const backFrames = Math.round(backMeters / avgSegLen);
      const frameIdx = (n - (backFrames % n)) % n;
      const f = frames[frameIdx]!;
      const latOffset = slot % 2 === 0 ? -2.25 : 2.25;

      const gx = f.x + f.rx * latOffset;
      const gz = f.z + f.rz * latOffset;
      const gy = f.y + f.ry * latOffset;
      const heading = Math.atan2(-f.tx, -f.tz);

      entrant.physics.reset(gx, gz, heading, gy);
      entrant.ai?.reset();
      entrant.lap = 1;
      entrant.nextCheckpoint = 1;
      entrant.u = f.u;
      entrant.lateralOffsetM = latOffset;
      entrant.lapStartTimeSec = 0;
      entrant.bestLapSec = null;
      entrant.lastLapSec = null;
      entrant.finishTimeSec = null;
      entrant.finished = false;
      entrant.totalProgress = -0.01 * (slot + 1);
      entrant.position = slot + 1;
    }
  }

  /**
   * Advances one fixed physics tick (1/120s) for all 6 rally cars, resolving
   * AI driving, car-to-car collisions, track walls, checkpoints, and race finish.
   */
  public stepFixed(
    playerInput: CarControlInput,
    spatial: TrackSpatialIndex,
    dt: number
  ): void {
    if (this.phase === 'idle') return;

    if (this.phase === 'countdown') {
      this.countdownSec -= dt;
      // Allow player to rev engine on the line while brakes hold the car
      const player = this.getPlayer();
      const q = spatial.queryPosition(player.physics.state.x, player.physics.state.z);
      player.physics.step(
        { throttle: 0, brake: 1, steer: playerInput.steer, handbrake: true },
        dt,
        q.surface,
        q.terrain,
        this.playerAssists
      );
      // Visual engine revving on throttle during countdown
      if (playerInput.throttle > 0.05) {
        player.physics.state.rpm =
          player.physics.config.idleRpm + playerInput.throttle * 4800;
        player.physics.state.rpmNormalized = Math.min(1, playerInput.throttle * 0.72);
      }
      if (this.countdownSec <= 0) {
        this.countdownSec = 0;
        this.phase = 'racing';
      }
      return;
    }

    if (this.phase === 'finished') {
      // Gently coast cars after checkered flag
      for (const e of this.entrants) {
        const q = spatial.queryPosition(e.physics.state.x, e.physics.state.z);
        e.physics.step(
          { throttle: 0, brake: 0.45, steer: 0, handbrake: false },
          dt,
          q.surface,
          q.terrain
        );
        const qPost = spatial.queryPosition(e.physics.state.x, e.physics.state.z);
        if (qPost.boundary) {
          e.physics.resolveBoundaryCollision(qPost.boundary, dt);
        }
      }
      return;
    }

    // Active racing tick
    this.raceTimeSec += dt;

    // 1. Pre-query all 6 cars so AI has up-to-date snapshots for overtaking & avoidance
    const queries = this.entrants.map((e) =>
      spatial.queryPosition(e.physics.state.x, e.physics.state.z)
    );
    this.snapshotsScratch.length = 0;
    for (let i = 0; i < this.entrants.length; i++) {
      const e = this.entrants[i]!;
      const q = queries[i]!;
      e.u = q.u;
      e.lateralOffsetM = q.lateralOffsetM;
      this.snapshotsScratch.push({
        id: e.profile.id,
        x: e.physics.state.x,
        z: e.physics.state.z,
        u: q.u,
        lateralOffsetM: q.lateralOffsetM,
        speedMs: Math.max(0, e.physics.state.forwardSpeed),
      });
    }

    // 2. Step physics for Player + 5 AI cars
    for (let i = 0; i < this.entrants.length; i++) {
      const e = this.entrants[i]!;
      const q = queries[i]!;

      if (e.profile.isPlayer) {
        e.physics.step(playerInput, dt, q.surface, q.terrain, this.playerAssists);
      } else {
        const aiCtrl = e.ai!.computeControl(
          e.physics.state,
          spatial,
          q,
          this.snapshotsScratch,
          this.difficulty,
          dt
        );
        // Scale AI mechanical grip subtly with difficulty so Profi launches & exits corners sharper than Amateur
        const aiGripScale = this.difficulty.id === 'profi' ? 1.08 : 0.88;
        e.physics.step(aiCtrl, dt, q.surface, q.terrain, {
          stabilityAssist: 0.55,
          gripMultiplier: aiGripScale,
          lateralGripMultiplier: this.difficulty.id === 'profi' ? 1.1 : 0.95,
          instabilityScale: 0.5,
        });
      }
    }

    // 3. Physical car-to-car soft collision separation & momentum transfer
    const playerState = this.getPlayer().physics.state;
    const playerSpeedBefore = Math.hypot(playerState.vx, playerState.vz);
    const carContacts = resolveCarToCarCollisions(this.entrants.map((e) => e.physics.state));
    if (carContacts > 0) {
      const playerDeltaV = Math.abs(Math.hypot(playerState.vx, playerState.vz) - playerSpeedBefore);
      if (playerDeltaV > 0.65) {
        this.pendingPlayerCollision = Math.max(
          this.pendingPlayerCollision,
          Math.min(1, playerDeltaV / 9)
        );
      }
    }

    // 4. Track boundary containment + checkpoint & 3-lap progression for all 6 cars
    const cpCount = spatial.definition.checkpointCount;
    for (const e of this.entrants) {
      const qPost = spatial.queryPosition(e.physics.state.x, e.physics.state.z);
      if (qPost.boundary) {
        const preSpd = e.physics.state.speedKmh;
        e.physics.resolveBoundaryCollision(qPost.boundary, dt);
        if (e.profile.isPlayer && preSpd > 14) {
          this.pendingPlayerCollision = Math.max(
            this.pendingPlayerCollision,
            Math.min(1, preSpd / 85)
          );
        }
        const qClamped = spatial.queryPosition(e.physics.state.x, e.physics.state.z);
        e.physics.state.y = qClamped.terrain.height;
        e.u = qClamped.u;
        e.lateralOffsetM = qClamped.lateralOffsetM;
      } else {
        e.u = qPost.u;
        e.lateralOffsetM = qPost.lateralOffsetM;
      }

      if (!e.finished) {
        this.advanceEntrantProgress(e, cpCount);
      }
    }

    // 5. Update live race positions (1..6)
    this.updateLiveRankings();

    // 6. When the player completes all laps, finalize stage results immediately
    const player = this.getPlayer();
    if (player.finished && this.finalResults === null) {
      this.finalizeStage(spatial);
    }
  }

  public consumePlayerCollisionIntensity(): number {
    const v = this.pendingPlayerCollision;
    this.pendingPlayerCollision = 0;
    return v;
  }

  public getLiveSnapshot(checkpointCount: number): LiveRaceSnapshot {
    const player = this.getPlayer();
    const sorted = [...this.entrants].sort((a, b) => a.position - b.position);

    return {
      phase: this.phase,
      countdownSec: this.countdownSec,
      raceTimeSec: this.raceTimeSec,
      totalLaps: this.totalLaps,
      playerPosition: player.position,
      playerLap: Math.min(player.lap, this.totalLaps),
      playerCheckpoint: player.nextCheckpoint - 1,
      checkpointCount,
      playerCurrentLapTimeSec: Math.max(0, this.raceTimeSec - player.lapStartTimeSec),
      playerBestLapSec: player.bestLapSec,
      playerCollisionIntensity: this.pendingPlayerCollision,
      order: sorted.map((e) => ({
        id: e.profile.id,
        shortName: e.profile.shortName,
        numberText: e.profile.livery.numberText,
        position: e.position,
        isPlayer: e.profile.isPlayer,
        accentColor: e.profile.livery.primaryColor,
      })),
      results: this.finalResults,
    };
  }

  private advanceEntrantProgress(e: RaceEntrant, cpCount: number): void {
    const u = e.u;

    if (e.nextCheckpoint < cpCount) {
      const targetU = e.nextCheckpoint / cpCount;
      if (u >= targetU && u < targetU + 0.16) {
        e.nextCheckpoint++;
      }
    } else {
      // Ready to cross Start/Finish (u wraps around 0)
      if (u >= 0 && u < 0.14) {
        const lapDuration = Math.max(1, this.raceTimeSec - e.lapStartTimeSec);
        e.lastLapSec = lapDuration;
        if (e.bestLapSec === null || lapDuration < e.bestLapSec) {
          e.bestLapSec = lapDuration;
        }
        e.lapStartTimeSec = this.raceTimeSec;

        if (e.lap >= this.totalLaps) {
          e.finished = true;
          e.finishTimeSec = this.raceTimeSec;
          e.totalProgress = this.totalLaps + 1;
          return;
        }

        e.lap++;
        e.nextCheckpoint = 1;
      }
    }

    // Continuous monotonic progress (guards against u=0.98 behind start line counting as +0.98!)
    let effectiveU = u;
    if (e.nextCheckpoint === 1 && u > 0.78) {
      effectiveU = u - 1.0; // Still on start grid slightly behind u = 0
    } else if (e.nextCheckpoint === cpCount && u < 0.14) {
      effectiveU = 1.0 + u;
    }
    e.totalProgress = (e.lap - 1) + effectiveU;
  }

  private updateLiveRankings(): void {
    const sorted = [...this.entrants].sort((a, b) => {
      if (a.finished && b.finished) {
        return (a.finishTimeSec ?? 9999) - (b.finishTimeSec ?? 9999);
      }
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.totalProgress - a.totalProgress;
    });

    for (let i = 0; i < sorted.length; i++) {
      sorted[i]!.position = i + 1;
    }
  }

  /**
   * Projects finish times cleanly for any unfinished AI rivals when the player
   * finishes Lap 3, then builds the sorted 1..6 StageDriverResult table with points.
   */
  private finalizeStage(spatial: TrackSpatialIndex): void {
    this.phase = 'finished';

    for (const e of this.entrants) {
      if (!e.finished) {
        const remainingLaps = Math.max(0.01, this.totalLaps - e.totalProgress);
        const remainingMeters = remainingLaps * spatial.totalLengthM;
        const avgPaceMs = Math.max(
          16,
          e.totalProgress > 0.3
            ? (e.totalProgress * spatial.totalLengthM) / Math.max(1, this.raceTimeSec)
            : 26 * this.difficulty.aiPaceMultiplier * e.profile.baseSkill
        );
        e.finishTimeSec = this.raceTimeSec + remainingMeters / avgPaceMs;
        if (e.bestLapSec === null) {
          e.bestLapSec = spatial.totalLengthM / avgPaceMs;
        }
        e.finished = true;
      }
    }

    this.updateLiveRankings();

    const sorted = [...this.entrants].sort((a, b) => a.position - b.position);
    this.finalResults = sorted.map((e, idx) => {
      const pos = idx + 1;
      return {
        driverId: e.profile.id,
        name: e.profile.name,
        numberText: e.profile.livery.numberText,
        isPlayer: e.profile.isPlayer,
        position: pos,
        totalTimeSec: e.finishTimeSec ?? this.raceTimeSec,
        bestLapSec: e.bestLapSec,
        pointsEarned: getPointsForPosition(pos),
      };
    });
  }

  private buildPlayerAssists(diff: DifficultyConfig): PhysicsAssistProfile {
    return {
      stabilityAssist: diff.playerStabilityAssist,
      gripMultiplier: diff.playerGripMultiplier,
      lateralGripMultiplier: diff.playerLateralGripMultiplier,
      instabilityScale: diff.playerInstabilityScale,
    };
  }
}
