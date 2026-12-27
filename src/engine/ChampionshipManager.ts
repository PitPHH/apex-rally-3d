import { ALL_RACER_PROFILES } from '../ai/RacerProfiles.ts';
import type { DifficultyId } from '../physics/DifficultyConfig.ts';
import type { BiomeId } from '../tracks/TrackTypes.ts';
import {
  StorageService,
  type ChampionshipSaveState,
  type ChampionshipStanding,
  type StageDriverResult,
} from './StorageService.ts';

export const CHAMPIONSHIP_STAGES: readonly BiomeId[] = ['winter', 'desert', 'mud_forest'];
export const POINTS_BY_POSITION: readonly number[] = [10, 6, 4, 3, 2, 1];
export const LAPS_PER_RACE = 3;

export function getPointsForPosition(position: number): number {
  return POINTS_BY_POSITION[position - 1] ?? 0;
}

/**
 * Manages the 3-Stage Rally Championship (1. Winter, 2. Desert, 3. Mud Forest),
 * points allocation (10-6-4-3-2-1), standings tiebreakers, and localStorage sync.
 */
export class ChampionshipManager {
  private readonly storage: StorageService;

  constructor(storage: StorageService) {
    this.storage = storage;
  }

  public hasActiveChampionship(): boolean {
    const active = this.storage.getActiveChampionship();
    return active !== null && active.stageIndex < CHAMPIONSHIP_STAGES.length;
  }

  public getState(): ChampionshipSaveState | null {
    return this.storage.getActiveChampionship();
  }

  public getCurrentBiome(): BiomeId | null {
    const state = this.storage.getActiveChampionship();
    if (!state || state.stageIndex >= CHAMPIONSHIP_STAGES.length) return null;
    return CHAMPIONSHIP_STAGES[state.stageIndex] ?? null;
  }

  public startNewChampionship(difficulty: DifficultyId): ChampionshipSaveState {
    const standings: ChampionshipStanding[] = ALL_RACER_PROFILES.map((p) => ({
      driverId: p.id,
      name: p.name,
      numberText: p.livery.numberText,
      isPlayer: p.isPlayer,
      accentColor: p.livery.primaryColor,
      points: 0,
      wins: 0,
      bestFinish: 6,
      stagePoints: [],
    }));

    const state: ChampionshipSaveState = {
      difficulty,
      stageIndex: 0,
      standings,
      stageResults: [],
    };

    this.storage.setDifficulty(difficulty);
    this.storage.saveChampionship(state);
    return state;
  }

  public recordStageFinish(results: readonly StageDriverResult[]): {
    standings: ChampionshipStanding[];
    completedStageIndex: number;
    isChampionshipComplete: boolean;
    nextBiome: BiomeId | null;
  } {
    const state = this.storage.getActiveChampionship();
    if (!state) {
      throw new Error('Cannot record championship stage finish without active championship.');
    }

    const completedStageIndex = state.stageIndex;
    const byId = new Map(state.standings.map((s) => [s.driverId, s]));

    for (const r of results) {
      const entry = byId.get(r.driverId);
      if (!entry) continue;
      entry.points += r.pointsEarned;
      if (r.position === 1) entry.wins++;
      if (r.position < entry.bestFinish) entry.bestFinish = r.position;
      entry.stagePoints.push(r.pointsEarned);
    }

    state.stageResults.push([...results]);
    state.stageIndex = Math.min(CHAMPIONSHIP_STAGES.length, state.stageIndex + 1);

    const sorted = this.sortStandings(state.standings);
    const isChampionshipComplete = state.stageIndex >= CHAMPIONSHIP_STAGES.length;
    const nextBiome = isChampionshipComplete
      ? null
      : (CHAMPIONSHIP_STAGES[state.stageIndex] ?? null);

    // Keep finished championship accessible until user starts a new one or clears it
    this.storage.saveChampionship(state);

    return {
      standings: sorted,
      completedStageIndex,
      isChampionshipComplete,
      nextBiome,
    };
  }

  public getSortedStandings(): ChampionshipStanding[] {
    const state = this.storage.getActiveChampionship();
    if (!state) return [];
    return this.sortStandings(state.standings);
  }

  public clearChampionship(): void {
    this.storage.saveChampionship(null);
  }

  private sortStandings(list: readonly ChampionshipStanding[]): ChampionshipStanding[] {
    return [...list].sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (a.bestFinish !== b.bestFinish) return a.bestFinish - b.bestFinish;
      return a.isPlayer ? -1 : b.isPlayer ? 1 : a.name.localeCompare(b.name);
    });
  }
}
