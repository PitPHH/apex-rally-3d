import * as THREE from 'three';
import { createSkyDome, type SkyDomeHandle, type SkyPalette } from '../shaders/SkyDomeShader.ts';
import type { BiomeId } from '../tracks/TrackTypes.ts';

export type LightingPresetId = 'winter' | 'desert' | 'mud_forest' | 'dusk';

interface LightingPresetConfig {
  readonly id: LightingPresetId;
  readonly label: string;
  readonly sunColor: number;
  readonly sunIntensity: number;
  readonly sunOffset: readonly [number, number, number];
  readonly hemiSkyColor: number;
  readonly hemiGroundColor: number;
  readonly hemiIntensity: number;
  readonly fogColor: number;
  readonly fogDensity: number;
  readonly exposure: number;
  readonly headlightMultiplier: number;
  readonly sky: SkyPalette;
}

const LIGHTING_PRESETS: Record<LightingPresetId, LightingPresetConfig> = {
  winter: {
    id: 'winter',
    label: 'Winterlicht',
    sunColor: 0xe2f0ff,
    sunIntensity: 2.35,
    sunOffset: [46, 36, 42],
    hemiSkyColor: 0xc2daf2,
    hemiGroundColor: 0xa0b7cc,
    hemiIntensity: 0.96,
    fogColor: 0xc4d5e4,
    fogDensity: 0.0046,
    exposure: 1.04,
    headlightMultiplier: 0.95,
    sky: {
      topColor: 0x3b638f,
      horizonColor: 0xc9dae8,
      groundColor: 0x9ab0c4,
      sunColor: 0xedf6ff,
      cloudColor: 0xe6eff7,
      sunDirection: [46, 36, 42],
    },
  },
  desert: {
    id: 'desert',
    label: 'Wüstensonne',
    sunColor: 0xffd599,
    sunIntensity: 3.15,
    // Low-angle desert sun for long dramatic shadows across dunes and car!
    sunOffset: [78, 22, 36],
    hemiSkyColor: 0xbcd4eb,
    hemiGroundColor: 0xb5864c,
    hemiIntensity: 0.78,
    fogColor: 0xd8bd98,
    fogDensity: 0.0024,
    exposure: 1.05,
    headlightMultiplier: 0.55,
    sky: {
      topColor: 0x1e5696,
      horizonColor: 0xe3c296,
      groundColor: 0x997347,
      sunColor: 0xffd18a,
      cloudColor: 0xf7e4c8,
      sunDirection: [78, 22, 36],
    },
  },
  mud_forest: {
    id: 'mud_forest',
    label: 'Regenwald',
    sunColor: 0xaabbc8,
    sunIntensity: 1.35,
    sunOffset: [32, 46, -28],
    hemiSkyColor: 0x6c7f8c,
    hemiGroundColor: 0x332b22,
    hemiIntensity: 0.82,
    fogColor: 0x5c6970,
    fogDensity: 0.0068,
    exposure: 0.98,
    headlightMultiplier: 1.95,
    sky: {
      topColor: 0x36434d,
      horizonColor: 0x67757d,
      groundColor: 0x2a2f2b,
      sunColor: 0xbdcad4,
      cloudColor: 0x55626b,
      sunDirection: [32, 46, -28],
    },
  },
  dusk: {
    id: 'dusk',
    label: 'Dämmerung',
    sunColor: 0xff8d52,
    sunIntensity: 1.45,
    sunOffset: [-64, 16, -42],
    hemiSkyColor: 0x455f8c,
    hemiGroundColor: 0x242129,
    hemiIntensity: 0.56,
    fogColor: 0x303c52,
    fogDensity: 0.0038,
    exposure: 0.96,
    headlightMultiplier: 2.1,
    sky: {
      topColor: 0x0f1d38,
      horizonColor: 0x87545a,
      groundColor: 0x1b202b,
      sunColor: 0xff9d66,
      cloudColor: 0x7c6070,
      sunDirection: [-64, 16, -42],
    },
  },
};

const PRESET_ORDER: readonly LightingPresetId[] = ['winter', 'desert', 'mud_forest', 'dusk'];
const SHADOW_MAP_SIZE = 2048;
const SHADOW_FRUSTUM_HALF = 28;

/**
 * Dynamic rally lighting rig:
 * - Sun DirectionalLight with 2048x2048 PCFSoftShadowMap & texel-snapped following frustum
 * - Surface-adaptive HemisphereLight for realistic sky/ground bounce
 * - Biome-tailored atmospheres (Winter Cold Fog, Low-Angle Desert Sun, Overcast Rainy Forest)
 *   plus optional Dusk override, synchronized with ACESFilmicToneMapping and SkyDome.
 */
export class LightingSystem {
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly skyDome: SkyDomeHandle;

  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly targetGroundBounce = new THREE.Color(0xa0b7cc);
  private readonly sunOffset = new THREE.Vector3();

  private preset: LightingPresetConfig = LIGHTING_PRESETS.winter;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;

    this.hemiLight = new THREE.HemisphereLight(
      this.preset.hemiSkyColor,
      this.preset.hemiGroundColor,
      this.preset.hemiIntensity
    );
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(
      this.preset.sunColor,
      this.preset.sunIntensity
    );
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 210;
    this.sunLight.shadow.camera.left = -SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.camera.right = SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.camera.top = SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.camera.bottom = -SHADOW_FRUSTUM_HALF;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.shadow.radius = 2.0;

    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.skyDome = createSkyDome(this.preset.sky);
    this.scene.add(this.skyDome.mesh);

    this.applyPreset('winter');
  }

  public applyBiomeLighting(biome: BiomeId): void {
    this.applyPreset(biome);
  }

  public getPreset(): LightingPresetId {
    return this.preset.id;
  }

  public getPresetLabel(): string {
    return this.preset.label;
  }

  public getHeadlightMultiplier(): number {
    return this.preset.headlightMultiplier;
  }

  public cyclePreset(): LightingPresetId {
    const idx = PRESET_ORDER.indexOf(this.preset.id);
    const next = PRESET_ORDER[(idx + 1) % PRESET_ORDER.length]!;
    this.applyPreset(next);
    return next;
  }

  public applyPreset(id: LightingPresetId): void {
    const p = LIGHTING_PRESETS[id];
    this.preset = p;

    this.sunOffset.set(...p.sunOffset);
    this.sunLight.color.setHex(p.sunColor);
    this.sunLight.intensity = p.sunIntensity;

    this.hemiLight.color.setHex(p.hemiSkyColor);
    this.hemiLight.intensity = p.hemiIntensity;
    this.targetGroundBounce.setHex(p.hemiGroundColor);

    this.scene.background = new THREE.Color(p.fogColor);
    this.scene.fog = new THREE.FogExp2(p.fogColor, p.fogDensity);
    this.renderer.toneMappingExposure = p.exposure;

    this.skyDome.applyPalette(p.sky);
  }

  public setSurfaceBounceColor(hex: number, dt: number): void {
    this.targetGroundBounce.setHex(hex);
    if (this.preset.id === 'dusk') {
      this.targetGroundBounce.multiplyScalar(0.38);
    } else if (this.preset.id === 'mud_forest') {
      this.targetGroundBounce.multiplyScalar(0.75);
    }
    const blend = Math.min(1, dt * 4.0);
    this.hemiLight.groundColor.lerp(this.targetGroundBounce, blend);
  }

  public update(
    carX: number,
    carY: number,
    carZ: number,
    cameraPos: THREE.Vector3,
    elapsed: number
  ): void {
    const texelWorldSize = (SHADOW_FRUSTUM_HALF * 2) / SHADOW_MAP_SIZE;
    const snap = texelWorldSize * 8;
    const sx = Math.round(carX / snap) * snap;
    const sz = Math.round(carZ / snap) * snap;

    this.sunLight.target.position.set(sx, carY, sz);
    this.sunLight.position.set(
      sx + this.sunOffset.x,
      carY + this.sunOffset.y,
      sz + this.sunOffset.z
    );
    this.sunLight.target.updateMatrixWorld();

    this.skyDome.update(elapsed, cameraPos);
  }

  public dispose(): void {
    this.skyDome.dispose();
  }
}
