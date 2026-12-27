import * as THREE from 'three';

/**
 * Dynamic real-time environment reflection probe mounted to the player car.
 *
 * Uses a 256px (High / iPhone 60 FPS) or 512px (Ultra Photoreal) THREE.CubeCamera
 * updated on a staggered cadence to deliver live sky, sun, mountain, and terrain reflections
 * on metallic Clearcoat paint & glass.
 */
export class ReflectionProbe {
  public renderTarget: THREE.WebGLCubeRenderTarget;
  public cubeCamera: THREE.CubeCamera;
  public envMap: THREE.CubeTexture;

  private readonly supportsHalfFloat: boolean;
  private resolution: number;
  private updateIntervalFrames: number;
  private frameCounter = 0;
  private hasInitialCapture = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    updateIntervalFrames = 4,
    resolution = 256
  ) {
    this.updateIntervalFrames = Math.max(1, updateIntervalFrames);
    this.resolution = resolution;

    // Prefer HalfFloatType for HDR ACES specular highlights when supported (WebGL2 standard)
    this.supportsHalfFloat =
      renderer.capabilities.isWebGL2 ||
      renderer.extensions.has('OES_texture_half_float');

    this.renderTarget = this.createCubeTarget(this.resolution);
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
   * Switches CubeCamera resolution (e.g. 256px High <-> 512px Ultra).
   * Returns true if a new envMap texture was allocated and needs re-binding on materials.
   */
  public setResolution(resolution: number): boolean {
    if (resolution === this.resolution) return false;
    this.resolution = resolution;
    this.renderTarget.dispose();
    this.renderTarget = this.createCubeTarget(this.resolution);
    this.cubeCamera = new THREE.CubeCamera(0.35, 560, this.renderTarget);
    this.envMap = this.renderTarget.texture;
    this.hasInitialCapture = false;
    return true;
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

  private createCubeTarget(resolution: number): THREE.WebGLCubeRenderTarget {
    return new THREE.WebGLCubeRenderTarget(resolution, {
      type: this.supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });
  }
}
