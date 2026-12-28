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
    sunColor: 0xe6f2ff,
    sunIntensity: 2.45,
    sunOffset: [46, 34, 42],
    hemiSkyColor: 0xc4ddf4,
    hemiGroundColor: 0xa2b9ce,
    hemiIntensity: 0.92,
    fogColor: 0xc6d7e6,
    fogDensity: 0.0042,
    exposure: 1.03,
    headlightMultiplier: 0.95,
    sky: {
      topColor: 0x355e8a,
      horizonColor: 0xcbdbe9,
      groundColor: 0x9ab0c4,
      sunColor: 0xf2f8ff,
      cloudColor: 0xe8f0f8,
      sunDirection: [46, 34, 42],
    },
  },
  desert: {
    id: 'desert',
    label: 'Wüstensonne',
    sunColor: 0xffd599,
    sunIntensity: 3.2,
    // Low-angle desert sun for long dramatic shadows across dunes and car!
    sunOffset: [78, 21, 36],
    hemiSkyColor: 0xbcd4eb,
    hemiGroundColor: 0xb8894e,
    hemiIntensity: 0.74,
    fogColor: 0xd8bd98,
    fogDensity: 0.0022,
    exposure: 1.04,
    headlightMultiplier: 0.55,
    sky: {
      topColor: 0x1b5292,
      horizonColor: 0xe5c396,
      groundColor: 0x997347,
      sunColor: 0xffd18a,
      cloudColor: 0xf7e4c8,
      sunDirection: [78, 21, 36],
    },
  },
  mud_forest: {
    id: 'mud_forest',
    label: 'Regenwald',
    sunColor: 0xb2c3d0,
    sunIntensity: 1.45,
    sunOffset: [32, 46, -28],
    hemiSkyColor: 0x708492,
    hemiGroundColor: 0x352c22,
    hemiIntensity: 0.84,
    fogColor: 0x5d6a72,
    fogDensity: 0.0062,
    exposure: 1.0,
    headlightMultiplier: 2.0,
    sky: {
      topColor: 0x36434d,
      horizonColor: 0x6b7982,
      groundColor: 0x2a2f2b,
      sunColor: 0xc2d0da,
      cloudColor: 0x586670,
      sunDirection: [32, 46, -28],
    },
  },
  dusk: {
    id: 'dusk',
    label: 'Dämmerung',
    sunColor: 0xff8d52,
    sunIntensity: 1.55,
    sunOffset: [-64, 15, -42],
    hemiSkyColor: 0x455f8c,
    hemiGroundColor: 0x242129,
    hemiIntensity: 0.54,
    fogColor: 0x303c52,
    fogDensity: 0.0036,
    exposure: 0.98,
    headlightMultiplier: 2.2,
    sky: {
      topColor: 0x0f1d38,
      horizonColor: 0x87545a,
      groundColor: 0x1b202b,
      sunColor: 0xff9d66,
      cloudColor: 0x7c6070,
      sunDirection: [-64, 15, -42],
    },
  },
};

const PRESET_ORDER: readonly LightingPresetId[] = ['winter', 'desert', 'mud_forest', 'dusk'];
const SHADOW_MAP_SIZE = 2048;
const SHADOW_FRUSTUM_HALF = 28;

/**
 * Photorealistic rally lighting rig:
 * - Sun DirectionalLight with 2048x2048 PCFSoftShadowMap & texel-snapped following frustum
 * - Real-time PMREMGenerator HDR Image-Based Lighting (scene.environment) prefiltered from the atmospheric SkyDome
 * - Surface-adaptive HemisphereLight for realistic sky/ground bounce
 * - Biome-tailored atmospheres synchronized with ACESFilmicToneMapping and SkyDome.
 */
export class LightingSystem {
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly skyDome: SkyDomeHandle;

  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private readonly iblScene: THREE.Scene;
  private readonly iblSky: SkyDomeHandle;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;

  private readonly targetGroundBounce = new THREE.Color(0xa0b7cc);
  private readonly sunOffset = new THREE.Vector3();
  private activeSkyPanorama: THREE.Texture | null = null;

  private preset: LightingPresetConfig = LIGHTING_PRESETS.winter;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;

    this.pmremGenerator = new THREE.PMREMGenerator(renderer);
    this.pmremGenerator.compileEquirectangularShader();
    this.iblScene = new THREE.Scene();
    this.iblSky = createSkyDome(this.preset.sky);
    this.iblScene.add(this.iblSky.mesh);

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
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.022;
    this.sunLight.shadow.radius = 2.2;

    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.skyDome = createSkyDome(this.preset.sky);
    this.scene.add(this.skyDome.mesh);

    this.applyPreset('winter');
  }

  /**
   * Binds a real photographic 2:1 360-degree equirectangular sky panorama to scene.background
   * and prefilters it into a studio-grade PMREM IBL environment map for clearcoat & glass reflections.
   */
  public setSkyPanorama(panorama: THREE.Texture | null): void {
    this.activeSkyPanorama = panorama;
    if (panorama) {
      this.skyDome.mesh.visible = false;
      this.scene.background = panorama;
      this.scene.backgroundIntensity = this.preset.id === 'dusk' ? 0.55 : 1.0;
      const nextTarget = this.pmremGenerator.fromEquirectangular(panorama);
      if (this.envRenderTarget) {
        this.envRenderTarget.dispose();
      }
      this.envRenderTarget = nextTarget;
      this.scene.environment = nextTarget.texture;
    } else {
      this.skyDome.mesh.visible = true;
      this.scene.background = new THREE.Color(this.preset.fogColor);
      this.rebuildEnvironmentIBL(this.preset.sky);
    }
  }

  public applyBiomeLighting(biome: BiomeId, skyPanorama?: THREE.Texture | null): void {
    this.applyPreset(biome);
    if (skyPanorama !== undefined) {
      this.setSkyPanorama(skyPanorama);
    }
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

    this.scene.fog = new THREE.FogExp2(p.fogColor, p.fogDensity);
    this.renderer.toneMappingExposure = p.exposure;
    this.skyDome.applyPalette(p.sky);

    if (id === 'dusk' || !this.activeSkyPanorama) {
      this.skyDome.mesh.visible = true;
      this.scene.background = new THREE.Color(p.fogColor);
      this.rebuildEnvironmentIBL(p.sky);
    } else {
      this.skyDome.mesh.visible = false;
      this.scene.background = this.activeSkyPanorama;
      this.scene.backgroundIntensity = 1.0;
    }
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

    if (this.skyDome.mesh.visible) {
      this.skyDome.update(elapsed, cameraPos);
    }
  }

  public dispose(): void {
    this.skyDome.dispose();
    this.iblSky.dispose();
    this.envRenderTarget?.dispose();
    this.pmremGenerator.dispose();
  }

  private rebuildEnvironmentIBL(sky: SkyPalette): void {
    this.iblSky.applyPalette(sky);
    const nextTarget = this.pmremGenerator.fromScene(this.iblScene, 0.025);
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
    }
    this.envRenderTarget = nextTarget;
    this.scene.environment = nextTarget.texture;
  }
}
