import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { PbrTextureSet } from '../shaders/PbrMaterialLibrary.ts';
import type { BiomeId } from '../tracks/TrackTypes.ts';

export interface CoreAssetPack {
  readonly rallyCarScene: THREE.Group;
  readonly pineTreeScene: THREE.Group;
}

export interface BiomeAssetPack {
  readonly biome: BiomeId;
  readonly roadPbr: PbrTextureSet;
  readonly bankAlbedo: THREE.Texture;
  readonly bankNormal: THREE.Texture;
  readonly cliffAlbedo: THREE.Texture;
  readonly cliffNormal: THREE.Texture;
  readonly barkAlbedo: THREE.Texture | null;
  readonly barkNormal: THREE.Texture | null;
  readonly foliageAlphaMap: THREE.Texture | null;
  readonly skyEquirect: THREE.Texture;
}

export type ProgressCallback = (fraction: number, statusLabel: string) => void;

function resolveAssetUrl(relPath: string): string {
  const base = (import.meta.env.BASE_URL || './').replace(/\/?$/, '/');
  return `${base}${relPath.replace(/^\//, '')}`;
}

/**
 * Multi-file studio asset loader & VRAM cache for Apex Rally 3D (Weg A).
 *
 * Loads compressed binary glTF 2.0 (.glb) 3D models, seamless photographic WebP PBR maps
 * (Albedo, Normal, Roughness, Height), transparent alpha foliage cards, and 2:1 360-degree
 * equirectangular photographic sky panoramas on demand per biome.
 */
export class AssetManager {
  private readonly gltfLoader = new GLTFLoader();
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly anisotropy: number;

  private corePromise: Promise<CoreAssetPack> | null = null;
  private corePack: CoreAssetPack | null = null;
  private readonly biomeCache = new Map<BiomeId, BiomeAssetPack>();
  private readonly loadedTextures: THREE.Texture[] = [];

  constructor(maxAnisotropy: number) {
    this.anisotropy = Math.min(Math.max(1, maxAnisotropy), 8);
  }

  public getCoreAssets(): CoreAssetPack | null {
    return this.corePack;
  }

  public getCachedBiomeAssets(biome: BiomeId): BiomeAssetPack | null {
    return this.biomeCache.get(biome) ?? null;
  }

  public async loadCoreAssets(onProgress?: ProgressCallback): Promise<CoreAssetPack> {
    if (this.corePack) {
      onProgress?.(1, '3D-Modelle bereit');
      return this.corePack;
    }
    if (this.corePromise) {
      return this.corePromise;
    }

    this.corePromise = (async () => {
      onProgress?.(0.1, 'Lade 3D-WRC-Rallye-Auto (GLB)…');
      const [carGltf, pineGltf] = await Promise.all([
        this.gltfLoader.loadAsync(resolveAssetUrl('assets/models/rally_car.glb')),
        this.gltfLoader.loadAsync(resolveAssetUrl('assets/models/pine_tree.glb')),
      ]);
      onProgress?.(1, '3D-Modelle geladen');
      const pack: CoreAssetPack = {
        rallyCarScene: carGltf.scene,
        pineTreeScene: pineGltf.scene,
      };
      this.corePack = pack;
      return pack;
    })();

    return this.corePromise;
  }

  public async loadBiomeAssets(
    biome: BiomeId,
    onProgress?: ProgressCallback
  ): Promise<BiomeAssetPack> {
    const cached = this.biomeCache.get(biome);
    if (cached) {
      onProgress?.(1, 'Biom-Texturen bereit');
      return cached;
    }

    const label =
      biome === 'winter'
        ? 'Alpenpass-Texturen & 360°-Himmel'
        : biome === 'desert'
          ? 'Sahara-Dünen-Texturen & 360°-Himmel'
          : 'Schwarzwald-Matsch-Texturen & 360°-Himmel';

    const roadPrefix =
      biome === 'winter' ? 'snow_road' : biome === 'desert' ? 'sand_road' : 'mud_road';
    const bankPrefix =
      biome === 'winter' ? 'snow_bank' : biome === 'desert' ? 'sand_bank' : 'forest_bank';
    const cliffPrefix =
      biome === 'winter'
        ? 'alpine_cliff'
        : biome === 'desert'
          ? 'desert_rock'
          : 'forest_bank';
    const skyFile =
      biome === 'winter'
        ? 'assets/env/sky_winter.webp'
        : biome === 'desert'
          ? 'assets/env/sky_desert.webp'
          : 'assets/env/sky_mud_forest.webp';
    const hasTrees = biome === 'winter' || biome === 'mud_forest';
    const foliageFile =
      biome === 'winter'
        ? 'assets/textures/pine_bough_winter.webp'
        : 'assets/textures/pine_bough_forest.webp';

    const totalTasks = hasTrees ? 12 : 9;
    let done = 0;
    const track = async <T>(promise: Promise<T>): Promise<T> => {
      const res = await promise;
      done++;
      onProgress?.(done / totalTasks, `Lade ${label} (${Math.round((done / totalTasks) * 100)}%)…`);
      return res;
    };

    onProgress?.(0.04, `Lade ${label}…`);

    const [
      roadAlbedo,
      roadNormal,
      roadRoughness,
      roadHeight,
      bankAlbedo,
      bankNormal,
      cliffAlbedo,
      cliffNormal,
      skyEquirect,
      barkAlbedo,
      barkNormal,
      foliageAlphaMap,
    ] = await Promise.all([
      track(this.loadTilingTexture(`assets/textures/${roadPrefix}_albedo.webp`, true)),
      track(this.loadTilingTexture(`assets/textures/${roadPrefix}_normal.webp`, false)),
      track(this.loadTilingTexture(`assets/textures/${roadPrefix}_roughness.webp`, false)),
      track(this.loadTilingTexture(`assets/textures/${roadPrefix}_height.webp`, false)),
      track(this.loadTilingTexture(`assets/textures/${bankPrefix}_albedo.webp`, true)),
      track(this.loadTilingTexture(`assets/textures/${bankPrefix}_normal.webp`, false)),
      track(this.loadTilingTexture(`assets/textures/${cliffPrefix}_albedo.webp`, true)),
      track(this.loadTilingTexture(`assets/textures/${cliffPrefix}_normal.webp`, false)),
      track(this.loadSkyPanorama(skyFile)),
      hasTrees
        ? track(this.loadTilingTexture('assets/textures/pine_bark_albedo.webp', true))
        : Promise.resolve(null),
      hasTrees
        ? track(this.loadTilingTexture('assets/textures/pine_bark_normal.webp', false))
        : Promise.resolve(null),
      hasTrees
        ? track(this.loadFoliageCard(foliageFile))
        : Promise.resolve(null),
    ]);

    const roadSurface = biome === 'winter' ? 'snow' : biome === 'desert' ? 'sand' : 'mud';
    const pack: BiomeAssetPack = {
      biome,
      roadPbr: {
        surface: roadSurface,
        resolution: 1024,
        albedoMap: roadAlbedo,
        normalMap: roadNormal,
        roughnessMap: roadRoughness,
        heightMap: roadHeight,
      },
      bankAlbedo,
      bankNormal,
      cliffAlbedo,
      cliffNormal,
      barkAlbedo,
      barkNormal,
      foliageAlphaMap,
      skyEquirect,
    };

    this.biomeCache.set(biome, pack);
    return pack;
  }

  public dispose(): void {
    for (const tex of this.loadedTextures) {
      tex.dispose();
    }
    this.loadedTextures.length = 0;
    this.biomeCache.clear();
  }

  private async loadTilingTexture(relPath: string, isSrgb: boolean): Promise<THREE.Texture> {
    const tex = await this.textureLoader.loadAsync(resolveAssetUrl(relPath));
    tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = this.anisotropy;
    tex.needsUpdate = true;
    this.loadedTextures.push(tex);
    return tex;
  }

  private async loadFoliageCard(relPath: string): Promise<THREE.Texture> {
    const tex = await this.textureLoader.loadAsync(resolveAssetUrl(relPath));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = this.anisotropy;
    tex.needsUpdate = true;
    this.loadedTextures.push(tex);
    return tex;
  }

  private async loadSkyPanorama(relPath: string): Promise<THREE.Texture> {
    const tex = await this.textureLoader.loadAsync(resolveAssetUrl(relPath));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    this.loadedTextures.push(tex);
    return tex;
  }
}
