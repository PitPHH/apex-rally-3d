import type { TextureResolution } from '../shaders/PbrTextureGenerator.ts';

export type GraphicsQualityId = 'high' | 'ultra';

export interface GraphicsPresetConfig {
  readonly id: GraphicsQualityId;
  readonly label: string;
  readonly description: string;
  readonly textureResolution: TextureResolution;
  readonly pomEnabled: boolean;
  readonly pomMinLayers: number;
  readonly pomMaxLayers: number;
  readonly pomFadeEnd: number;
  /** CubeCamera update cadence in frames (4 = High / iPhone 60fps, 2 = Ultra) */
  readonly reflectionUpdateInterval: number;
}

export const GRAPHICS_PRESETS: Record<GraphicsQualityId, GraphicsPresetConfig> = {
  high: {
    id: 'high',
    label: 'Hoch',
    description: '1024px PBR · Parallax aktiv · Reflections alle 4 Frames (iPhone 60 FPS)',
    textureResolution: 1024,
    pomEnabled: true,
    pomMinLayers: 6,
    pomMaxLayers: 12,
    pomFadeEnd: 46,
    reflectionUpdateInterval: 4,
  },
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    description: '2048px PBR · Maximale POM-Tiefe · Reflections alle 2 Frames',
    textureResolution: 2048,
    pomEnabled: true,
    pomMinLayers: 12,
    pomMaxLayers: 24,
    pomFadeEnd: 64,
    reflectionUpdateInterval: 2,
  },
};

export function getDefaultGraphicsQuality(isMobileCoarse: boolean): GraphicsQualityId {
  return isMobileCoarse ? 'high' : 'ultra';
}
