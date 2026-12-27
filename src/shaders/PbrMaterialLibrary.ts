import * as THREE from 'three';
import type { PbrTextureSurface } from '../physics/SurfaceConfig.ts';
import {
  generateRawPbrBuffers,
  type TextureResolution,
} from './PbrTextureGenerator.ts';

export interface PbrTextureSet {
  readonly surface: PbrTextureSurface;
  readonly resolution: TextureResolution;
  readonly albedoMap: THREE.DataTexture;
  readonly normalMap: THREE.DataTexture;
  readonly roughnessMap: THREE.DataTexture;
  readonly heightMap: THREE.DataTexture;
}

/**
 * Manages procedural High-Res PBR DataTexture sets (1024x1024 or 2048x2048)
 * with lazy per-surface caching and strict GPU disposal on resolution switch
 * to keep VRAM safe on iOS Safari.
 */
export class PbrMaterialLibrary {
  private resolution: TextureResolution;
  private readonly anisotropy: number;
  private readonly cache = new Map<PbrTextureSurface, PbrTextureSet>();

  constructor(initialResolution: TextureResolution, maxAnisotropy: number) {
    this.resolution = initialResolution;
    // Cap anisotropy at 8 for optimal mobile bandwidth vs sharp glancing angles
    this.anisotropy = Math.min(Math.max(1, maxAnisotropy), 8);
  }

  public getResolution(): TextureResolution {
    return this.resolution;
  }

  public getTextureSet(surface: PbrTextureSurface): PbrTextureSet {
    const existing = this.cache.get(surface);
    if (existing && existing.resolution === this.resolution) {
      return existing;
    }

    if (existing) {
      this.disposeSet(existing);
    }

    const buffers = generateRawPbrBuffers(surface, this.resolution);

    const albedoMap = this.createDataTexture(buffers.albedo, buffers.size, THREE.SRGBColorSpace);
    const normalMap = this.createDataTexture(buffers.normal, buffers.size, THREE.NoColorSpace);
    const roughnessMap = this.createDataTexture(buffers.roughness, buffers.size, THREE.NoColorSpace);
    const heightMap = this.createDataTexture(buffers.height, buffers.size, THREE.NoColorSpace);

    const set: PbrTextureSet = {
      surface,
      resolution: this.resolution,
      albedoMap,
      normalMap,
      roughnessMap,
      heightMap,
    };

    this.cache.set(surface, set);
    return set;
  }

  /**
   * Switches global procedural texture resolution (1024 <-> 2048),
   * immediately freeing previous GPU textures before regeneration.
   */
  public setResolution(next: TextureResolution): void {
    if (next === this.resolution) return;
    this.clearCache();
    this.resolution = next;
  }

  public clearCache(): void {
    for (const set of this.cache.values()) {
      this.disposeSet(set);
    }
    this.cache.clear();
  }

  public dispose(): void {
    this.clearCache();
  }

  private createDataTexture(
    data: Uint8Array,
    size: number,
    colorSpace: THREE.ColorSpace
  ): THREE.DataTexture {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = colorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = this.anisotropy;
    tex.needsUpdate = true;
    return tex;
  }

  private disposeSet(set: PbrTextureSet): void {
    set.albedoMap.dispose();
    set.normalMap.dispose();
    set.roughnessMap.dispose();
    set.heightMap.dispose();
  }
}
