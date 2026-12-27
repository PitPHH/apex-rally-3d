import type { BiomeId, TrackDefinition } from './TrackTypes.ts';

/**
 * Three handcrafted closed-loop 3D rally stages with elevation changes,
 * banked corners, checkpoints, and distinct biome hazards:
 *
 * 1. Winter / Schnee: Alpine mountain pass with ice patches & snow walls
 * 2. Sand (Wüste): High-speed desert dune rally with boggy deep off-track sand
 * 3. Matsch (Wald/Regen): Technical curvy forest stage with reflective puddles
 */
export const TRACK_DEFINITIONS: Record<BiomeId, TrackDefinition> = {
  winter: {
    id: 'winter',
    name: 'Alpenpass Eis & Schnee',
    subtitle: 'Winter-Bergstrecke · Glatteis & Schneewände',
    primarySurface: 'snow',
    offTrackSurface: 'snow',
    weather: 'snow',
    roadHalfWidthM: 6.8,
    shoulderWidthM: 2.6,
    wallHalfWidthM: 9.0,
    maxBankingRad: (10.5 * Math.PI) / 180,
    checkpointCount: 8,
    controlPoints: [
      { x: 0, y: 2.0, z: 0 },
      { x: 0, y: 3.5, z: -72 },
      { x: 26, y: 9.0, z: -140 },
      { x: 92, y: 15.5, z: -175 },
      { x: 162, y: 21.0, z: -148 },
      { x: 196, y: 23.5, z: -84 },
      { x: 166, y: 19.0, z: -22 },
      { x: 112, y: 14.0, z: 10 },
      { x: 136, y: 11.5, z: 76 },
      { x: 96, y: 8.0, z: 132 },
      { x: 26, y: 4.5, z: 120 },
      { x: -16, y: 2.4, z: 66 },
    ],
    specialZones: [
      { uStart: 0.14, uEnd: 0.21, lateralOffsetM: -0.6, halfWidthM: 4.8, surface: 'ice' },
      { uStart: 0.37, uEnd: 0.44, lateralOffsetM: 0.8, halfWidthM: 5.0, surface: 'ice' },
      { uStart: 0.62, uEnd: 0.69, lateralOffsetM: 0.0, halfWidthM: 4.6, surface: 'ice' },
      { uStart: 0.83, uEnd: 0.89, lateralOffsetM: -0.4, halfWidthM: 4.8, surface: 'ice' },
    ],
  },

  desert: {
    id: 'desert',
    name: 'Sahara Dünen-Sprint',
    subtitle: 'Wüsten-Rally · Schnelle Dünen & Tiefsand-Rand',
    primarySurface: 'sand',
    offTrackSurface: 'deep_sand',
    weather: 'none',
    roadHalfWidthM: 7.2,
    shoulderWidthM: 5.6,
    wallHalfWidthM: 12.2,
    maxBankingRad: (12.0 * Math.PI) / 180,
    checkpointCount: 8,
    controlPoints: [
      { x: 0, y: 1.5, z: 0 },
      { x: 6, y: 4.0, z: -88 },
      { x: 54, y: 11.5, z: -168 },
      { x: 144, y: 16.5, z: -195 },
      { x: 224, y: 12.0, z: -140 },
      { x: 238, y: 6.5, z: -48 },
      { x: 186, y: 13.5, z: 34 },
      { x: 132, y: 17.0, z: 112 },
      { x: 48, y: 9.0, z: 148 },
      { x: -42, y: 5.5, z: 118 },
      { x: -64, y: 8.0, z: 42 },
      { x: -18, y: 2.8, z: 54 },
    ],
    specialZones: [],
  },

  mud_forest: {
    id: 'mud_forest',
    name: 'Schwarzwald Regen-Etappe',
    subtitle: 'Technische Waldstrecke · Matsch & Wasserpfützen',
    primarySurface: 'mud',
    offTrackSurface: 'mud',
    weather: 'rain',
    roadHalfWidthM: 6.2,
    shoulderWidthM: 2.6,
    wallHalfWidthM: 8.4,
    maxBankingRad: (8.5 * Math.PI) / 180,
    checkpointCount: 8,
    controlPoints: [
      { x: 0, y: 2.5, z: 0 },
      { x: -8, y: 4.5, z: -64 },
      { x: 34, y: 9.2, z: -116 },
      { x: 18, y: 13.5, z: -172 },
      { x: 86, y: 14.0, z: -188 },
      { x: 132, y: 9.5, z: -136 },
      { x: 96, y: 4.0, z: -78 },
      { x: 148, y: 1.4, z: -26 },
      { x: 132, y: 3.8, z: 46 },
      { x: 74, y: 7.6, z: 86 },
      { x: 34, y: 3.0, z: 42 },
      { x: -14, y: 1.6, z: 58 },
    ],
    specialZones: [
      { uStart: 0.09, uEnd: 0.135, lateralOffsetM: -0.7, halfWidthM: 3.6, surface: 'puddle' },
      { uStart: 0.27, uEnd: 0.315, lateralOffsetM: 0.8, halfWidthM: 3.8, surface: 'puddle' },
      { uStart: 0.48, uEnd: 0.535, lateralOffsetM: 0.0, halfWidthM: 4.2, surface: 'puddle' },
      { uStart: 0.64, uEnd: 0.695, lateralOffsetM: -0.5, halfWidthM: 4.0, surface: 'puddle' },
      { uStart: 0.78, uEnd: 0.825, lateralOffsetM: 0.6, halfWidthM: 3.7, surface: 'puddle' },
      { uStart: 0.91, uEnd: 0.955, lateralOffsetM: -0.3, halfWidthM: 3.9, surface: 'puddle' },
    ],
  },
};

export const BIOME_ORDER: readonly BiomeId[] = ['winter', 'desert', 'mud_forest'];
