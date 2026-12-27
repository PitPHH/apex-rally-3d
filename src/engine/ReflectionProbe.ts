import * as THREE from 'three';

const CUBE_RESOLUTION = 256;

/**
 * Dynamic real-time environment reflection probe mounted to the player car.
 *
 * Uses a 256px THREE.CubeCamera updated on a staggered cadence (default every 3 frames)
 * to deliver live sky, sun, mountain, and terrain reflections on Clearcoat paint & windows
 * while preserving 60 FPS on iPhone Safari WebGL2.
 */
export class ReflectionProbe {
  public readonly renderTarget: THREE.WebGLCubeRenderTarget;
  public readonly cubeCamera: THREE.CubeCamera;
  public readonly envMap: THREE.CubeTexture;

  private updateIntervalFrames: number;
  private frameCounter = 0;
  private hasInitialCapture = false;

  constructor(renderer: THREE.WebGLRenderer, updateIntervalFrames = 4) {
    this.updateIntervalFrames = Math.max(1, updateIntervalFrames);

    // Prefer HalfFloatType for HDR ACES specular highlights when supported (WebGL2 standard)
    const supportsHalfFloat =
      renderer.capabilities.isWebGL2 ||
      renderer.extensions.has('OES_texture_half_float');

    this.renderTarget = new THREE.WebGLCubeRenderTarget(CUBE_RESOLUTION, {
      type: supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });

    this.cubeCamera = new THREE.CubeCamera(0.35, 560, this.renderTarget);
    this.envMap = this.renderTarget.texture;
  }

  public setUpdateInterval(frames: number): void {
    this.updateIntervalFrames = Math.max(1, Math.round(frames));
  }

  public getUpdateInterval(): number {
    return this.updateIntervalFrames;
  }

  /**
   * Updates the CubeCamera at the car's world position every N frames (or immediately on force).
   * Temporarily hides `carRoot` so the car never reflects its own interior geometry.
   */
  public update(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    carRoot: THREE.Object3D,
    carX: number,
    carY: number,
    carZ: number,
    force = false
  ): boolean {
    const shouldCapture =
      force ||
      !this.hasInitialCapture ||
      this.frameCounter % this.updateIntervalFrames === 0;

    this.frameCounter++;

    if (!shouldCapture) {
      return false;
    }

    this.cubeCamera.position.set(carX, carY + 0.82, carZ);

    const prevVisible = carRoot.visible;
    carRoot.visible = false;
    this.cubeCamera.update(renderer, scene);
    carRoot.visible = prevVisible;

    this.hasInitialCapture = true;
    return true;
  }

  public dispose(): void {
    this.renderTarget.dispose();
  }
}
