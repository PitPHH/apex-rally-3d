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
  /** CubeCamera texture resolution (256 = High, 512 = Ultra Photoreal) */
  readonly reflectionResolution: 256 | 512;
  readonly postProcessingEnabled: boolean;
  readonly bloomStrength: number;
  readonly sharpenStrength: number;
}

export const GRAPHICS_PRESETS: Record<GraphicsQualityId, GraphicsPresetConfig> = {
  high: {
    id: 'high',
    label: 'Hoch',
    description: '1024px PBR · Parallax & HDR Bloom · 256px Reflections 1/4f (iPhone 60 FPS)',
    textureResolution: 1024,
    pomEnabled: true,
    pomMinLayers: 6,
    pomMaxLayers: 12,
    pomFadeEnd: 46,
    reflectionUpdateInterval: 4,
    reflectionResolution: 256,
    postProcessingEnabled: true,
    bloomStrength: 0.22,
    sharpenStrength: 0.34,
  },
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    description: '2048px PBR · Max POM · 512px Reflections · HDR Bloom & CAS-Schärfung',
    textureResolution: 2048,
    pomEnabled: true,
    pomMinLayers: 12,
    pomMaxLayers: 24,
    pomFadeEnd: 64,
    reflectionUpdateInterval: 2,
    reflectionResolution: 512,
    postProcessingEnabled: true,
    bloomStrength: 0.32,
    sharpenStrength: 0.46,
  },
};

export function getDefaultGraphicsQuality(isMobileCoarse: boolean): GraphicsQualityId {
  return isMobileCoarse ? 'high' : 'ultra';
}
