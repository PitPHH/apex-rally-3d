export interface CarLiverySpec {
  readonly primaryColor: number;
  readonly accentColor: number;
  readonly stripeColor: number;
  readonly rimColor: number;
  readonly numberText: string;
}

export interface RacerProfile {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly nation: string;
  readonly isPlayer: boolean;
  readonly livery: CarLiverySpec;
  /** Base AI pace factor 0.88..1.00 (ignored for player) */
  readonly baseSkill: number;
  /** Preferred racing line bias in meters (- = left, + = right) */
  readonly lineBiasM: number;
  /** How aggressively this driver cuts corner apexes (0.3..0.85) */
  readonly apexAffinity: number;
}

export const PLAYER_PROFILE: RacerProfile = {
  id: 'player',
  name: 'Du (Spieler)',
  shortName: 'DU',
  nation: 'GER',
  isPlayer: true,
  livery: {
    primaryColor: 0x0d47a1, // Classic WRC Rally Blue
    accentColor: 0xf59e0b,  // Racing Amber
    stripeColor: 0xf1f5f9,  // Alpine White
    rimColor: 0xd9a426,     // WRC Gold
    numberText: '01',
  },
  baseSkill: 1.0,
  lineBiasM: 0,
  apexAffinity: 0.6,
};

export const AI_RACER_PROFILES: readonly RacerProfile[] = [
  {
    id: 'ai-lindqvist',
    name: 'M. Lindqvist',
    shortName: 'LIN',
    nation: 'SWE',
    isPlayer: false,
    livery: {
      primaryColor: 0xb91c1c, // Scandinavian Crimson Red
      accentColor: 0xfacc15,  // Nordic Yellow
      stripeColor: 0xf8fafc,
      rimColor: 0xe5e7eb,     // White Rally Alloys
      numberText: '07',
    },
    baseSkill: 0.99,
    lineBiasM: -0.65,
    apexAffinity: 0.78,
  },
  {
    id: 'ai-moreau',
    name: 'L. Moreau',
    shortName: 'MOR',
    nation: 'FRA',
    isPlayer: false,
    livery: {
      primaryColor: 0x047857, // Forest Emerald Green
      accentColor: 0xa3e635,  // Volt Lime
      stripeColor: 0xf8fafc,
      rimColor: 0xd4a024,     // Gold Alloys
      numberText: '12',
    },
    baseSkill: 0.96,
    lineBiasM: 0.75,
    apexAffinity: 0.72,
  },
  {
    id: 'ai-takahashi',
    name: 'K. Takahashi',
    shortName: 'TAK',
    nation: 'JPN',
    isPlayer: false,
    livery: {
      primaryColor: 0xe2e8f0, // Championship Pearl White
      accentColor: 0xdc2626,  // Motorsport Red
      stripeColor: 0x1e293b,
      rimColor: 0x9a6b3b,     // Forged Bronze
      numberText: '23',
    },
    baseSkill: 0.94,
    lineBiasM: -0.25,
    apexAffinity: 0.68,
  },
  {
    id: 'ai-rossi',
    name: 'E. Rossi',
    shortName: 'ROS',
    nation: 'ITA',
    isPlayer: false,
    livery: {
      primaryColor: 0xd95f02, // Sunset Rally Orange
      accentColor: 0x38bdf8,  // Sky Blue Trim
      stripeColor: 0x0f172a,
      rimColor: 0x475569,     // Gunmetal Anthracite
      numberText: '44',
    },
    baseSkill: 0.91,
    lineBiasM: 0.45,
    apexAffinity: 0.58,
  },
  {
    id: 'ai-lindholm',
    name: 'H. Lindholm',
    shortName: 'LND',
    nation: 'FIN',
    isPlayer: false,
    livery: {
      primaryColor: 0x334155, // Titanium Slate
      accentColor: 0x38bdf8,  // Ice Cyan
      stripeColor: 0xe2e8f0,
      rimColor: 0xcbd5e1,     // Brushed Silver
      numberText: '88',
    },
    baseSkill: 0.88,
    lineBiasM: -0.95,
    apexAffinity: 0.62,
  },
];

export const ALL_RACER_PROFILES: readonly RacerProfile[] = [
  PLAYER_PROFILE,
  ...AI_RACER_PROFILES,
];
