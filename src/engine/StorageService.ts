import { DEFAULT_DIFFICULTY, type DifficultyId } from '../physics/DifficultyConfig.ts';
import type { BiomeId } from '../tracks/TrackTypes.ts';
import type { GraphicsQualityId } from './GraphicsConfig.ts';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StageDriverResult {
  readonly driverId: string;
  readonly name: string;
  readonly numberText: string;
  readonly isPlayer: boolean;
  readonly position: number; // 1..6
  readonly totalTimeSec: number;
  readonly bestLapSec: number | null;
  readonly pointsEarned: number;
}

export interface ChampionshipStanding {
  readonly driverId: string;
  readonly name: string;
  readonly numberText: string;
  readonly isPlayer: boolean;
  readonly accentColor: number;
  points: number;
  wins: number;
  bestFinish: number;
  stagePoints: number[];
}

export interface ChampionshipSaveState {
  readonly difficulty: DifficultyId;
  /** 0 = Winter, 1 = Desert, 2 = Mud Forest, 3 = Completed */
  stageIndex: number;
  readonly standings: ChampionshipStanding[];
  readonly stageResults: StageDriverResult[][];
}

export interface UserSettings {
  graphicsQuality: GraphicsQualityId;
  showFps: boolean;
  soundEnabled: boolean;
  tiltSteering: boolean;
}

export interface PersistedGameData {
  difficulty: DifficultyId;
  settings: UserSettings;
  bestLapByBiome: Partial<Record<BiomeId, number>>;
  bestRaceByBiome: Partial<Record<BiomeId, number>>;
  activeChampionship: ChampionshipSaveState | null;
}

const STORAGE_KEY = 'apex_rally_3d_save_v1';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function getDefaultBrowserStorage(): StorageLike {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const probe = '__apex_probe__';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      return window.localStorage;
    }
  } catch {
    // Private browsing or blocked storage -> fall back safely to in-memory storage
  }
  return createMemoryStorage();
}

function detectDefaultQuality(): GraphicsQualityId {
  if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches) {
    return 'high';
  }
  return 'ultra';
}

/**
 * Persists ongoing championship progress, difficulty, graphics/audio/control settings,
 * and per-stage personal best lap/race times in localStorage with safe fallback.
 */
export class StorageService {
  private readonly backend: StorageLike;
  private data: PersistedGameData;

  constructor(backend?: StorageLike) {
    this.backend = backend ?? getDefaultBrowserStorage();
    this.data = this.readFromBackend();
  }

  public getData(): PersistedGameData {
    return this.data;
  }

  public getDifficulty(): DifficultyId {
    return this.data.difficulty;
  }

  public setDifficulty(difficulty: DifficultyId): void {
    this.data.difficulty = difficulty;
    this.flush();
  }

  public getSettings(): UserSettings {
    return this.data.settings;
  }

  public updateSettings(patch: Partial<UserSettings>): UserSettings {
    this.data.settings = { ...this.data.settings, ...patch };
    this.flush();
    return this.data.settings;
  }

  public getBestLap(biome: BiomeId): number | null {
    return this.data.bestLapByBiome[biome] ?? null;
  }

  public getBestRace(biome: BiomeId): number | null {
    return this.data.bestRaceByBiome[biome] ?? null;
  }

  public recordBestLap(biome: BiomeId, lapTimeSec: number): boolean {
    if (!Number.isFinite(lapTimeSec) || lapTimeSec <= 1) return false;
    const prev = this.data.bestLapByBiome[biome];
    if (prev === undefined || lapTimeSec < prev) {
      this.data.bestLapByBiome[biome] = lapTimeSec;
      this.flush();
      return true;
    }
    return false;
  }

  public recordBestRace(biome: BiomeId, totalTimeSec: number): boolean {
    if (!Number.isFinite(totalTimeSec) || totalTimeSec <= 1) return false;
    const prev = this.data.bestRaceByBiome[biome];
    if (prev === undefined || totalTimeSec < prev) {
      this.data.bestRaceByBiome[biome] = totalTimeSec;
      this.flush();
      return true;
    }
    return false;
  }

  public getActiveChampionship(): ChampionshipSaveState | null {
    return this.data.activeChampionship;
  }

  public saveChampionship(state: ChampionshipSaveState | null): void {
    this.data.activeChampionship = state;
    this.flush();
  }

  private readFromBackend(): PersistedGameData {
    const defaultSettings: UserSettings = {
      graphicsQuality: detectDefaultQuality(),
      showFps: false,
      soundEnabled: true,
      tiltSteering: false,
    };

    const empty: PersistedGameData = {
      difficulty: DEFAULT_DIFFICULTY,
      settings: defaultSettings,
      bestLapByBiome: {},
      bestRaceByBiome: {},
      activeChampionship: null,
    };

    try {
      const raw = this.backend.getItem(STORAGE_KEY);
      if (!raw) return empty;
      const parsed = JSON.parse(raw) as Partial<PersistedGameData>;
      const rawSettings = (parsed.settings ?? {}) as Partial<UserSettings>;
      return {
        difficulty: parsed.difficulty === 'profi' ? 'profi' : 'amateur',
        settings: {
          graphicsQuality:
            rawSettings.graphicsQuality === 'ultra' || rawSettings.graphicsQuality === 'high'
              ? rawSettings.graphicsQuality
              : defaultSettings.graphicsQuality,
          showFps: typeof rawSettings.showFps === 'boolean' ? rawSettings.showFps : false,
          soundEnabled:
            typeof rawSettings.soundEnabled === 'boolean' ? rawSettings.soundEnabled : true,
          tiltSteering:
            typeof rawSettings.tiltSteering === 'boolean' ? rawSettings.tiltSteering : false,
        },
        bestLapByBiome: parsed.bestLapByBiome ?? {},
        bestRaceByBiome: parsed.bestRaceByBiome ?? {},
        activeChampionship: parsed.activeChampionship ?? null,
      };
    } catch {
      return empty;
    }
  }

  private flush(): void {
    try {
      this.backend.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // Ignore quota errors gracefully
    }
  }
}
