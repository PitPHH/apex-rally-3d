export type DifficultyId = 'amateur' | 'profi';

export interface DifficultyConfig {
  readonly id: DifficultyId;
  readonly label: string;
  readonly description: string;
  /** Counter-steer / drift stability assist multiplier for the player (0 = off in Profi) */
  readonly playerStabilityAssist: number;
  /** Player longitudinal & braking grip bonus (1.0 = raw physics) */
  readonly playerGripMultiplier: number;
  /** Player lateral grip bonus (1.0 = raw physics) */
  readonly playerLateralGripMultiplier: number;
  /** Scales rear-end mud/ice wheelspin instability (lower = more forgiving) */
  readonly playerInstabilityScale: number;
  /** Scales AI cornering & straight pace relative to track limit */
  readonly aiPaceMultiplier: number;
  /** AI braking safety margin (higher = brakes earlier/safer) */
  readonly aiBrakingCaution: number;
  /** AI pace variance (lower = faster & more consistent lap times in Profi) */
  readonly aiConsistency: number;
}

export const DIFFICULTY_PRESETS: Record<DifficultyId, DifficultyConfig> = {
  amateur: {
    id: 'amateur',
    label: 'Amateur',
    description: 'Traktions- & Drift-Stabilisierung aktiv · Moderates KI-Tempo',
    playerStabilityAssist: 0.78,
    playerGripMultiplier: 1.12,
    playerLateralGripMultiplier: 1.16,
    playerInstabilityScale: 0.42,
    aiPaceMultiplier: 0.8,
    aiBrakingCaution: 1.15,
    aiConsistency: 0.86,
  },
  profi: {
    id: 'profi',
    label: 'Profi',
    description: 'Reine Rally-Physik ohne Fahrhilfen · Schnelle, konstante KI',
    playerStabilityAssist: 0.0,
    playerGripMultiplier: 1.0,
    playerLateralGripMultiplier: 1.0,
    playerInstabilityScale: 1.0,
    aiPaceMultiplier: 0.96,
    aiBrakingCaution: 0.96,
    aiConsistency: 0.97,
  },
};

export const DEFAULT_DIFFICULTY: DifficultyId = 'amateur';
