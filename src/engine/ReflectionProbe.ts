import * as THREE from 'three';

/**
 * Dynamic real-time PMREM environment reflection probe mounted to the player car.
 *
 * Uses a Safari/WebGL2-safe UnsignedByteType THREE.CubeCamera piped through
 * THREE.PMREMGenerator.fromCubemap() to produce a true prefiltered CubeUV environment map
 * (`scene.environment`) with razor-sharp Clearcoat mirror reflections & physically accurate
 * roughness blur on paint, glass, alloys, chrome, ice patches, and wet mud puddles.
 */
export class ReflectionProbe {
  public renderTarget: THREE.WebGLCubeRenderTarget;
  public cubeCamera: THREE.CubeCamera;
  public envMap: THREE.Texture | null = null;

  private readonly pmremGenerator: THREE.PMREMGenerator;
  private pmremTarget: THREE.WebGLRenderTarget | null = null;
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
    this.pmremGenerator = new THREE.PMREMGenerator(renderer);
    this.pmremGenerator.compileCubemapShader();

    this.renderTarget = this.createCubeTarget(this.resolution);
    this.cubeCamera = new THREE.CubeCamera(0.4, 580, this.renderTarget);
  }

  public setUpdateInterval(frames: number): void {
    this.updateIntervalFrames = Math.max(1, Math.round(frames));
  }

  public getUpdateInterval(): number {
    return this.updateIntervalFrames;
  }

  /**
   * Switches CubeCamera resolution (e.g. 256px High <-> 512px Ultra).
   */
  public setResolution(resolution: number): boolean {
    if (resolution === this.resolution) return false;
    this.resolution = resolution;
    this.renderTarget.dispose();
    this.renderTarget = this.createCubeTarget(this.resolution);
    this.cubeCamera = new THREE.CubeCamera(0.4, 580, this.renderTarget);
    this.hasInitialCapture = false;
    return true;
  }

  /**
   * Captures the live 360-degree environment around the player car every N frames
   * (or immediately on force), converts it via PMREMGenerator into a CubeUV IBL map,
   * and writes it directly into `scene.environment` so every PBR material updates seamlessly.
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

    this.cubeCamera.position.set(carX, carY + 0.92, carZ);

    const prevVisible = carRoot.visible;
    const prevToneMapping = renderer.toneMapping;
    carRoot.visible = false;
    // Capture linear scene values cleanly into cubemap (ACES runs once in main OutputPass)
    renderer.toneMapping = THREE.NoToneMapping;
    this.cubeCamera.update(renderer, scene);
    renderer.toneMapping = prevToneMapping;
    carRoot.visible = prevVisible;

    const nextPmrem = this.pmremGenerator.fromCubemap(this.renderTarget.texture);
    if (this.pmremTarget) {
      this.pmremTarget.dispose();
    }
    this.pmremTarget = nextPmrem;
    this.envMap = nextPmrem.texture;
    scene.environment = this.envMap;

    this.hasInitialCapture = true;
    return true;
  }

  public dispose(): void {
    this.renderTarget.dispose();
    this.pmremTarget?.dispose();
    this.pmremGenerator.dispose();
  }

  private createCubeTarget(resolution: number): THREE.WebGLCubeRenderTarget {
    // UnsignedByteType + generateMipmaps:false is 100% compliant on all iOS Safari / Metal WebGL2 GPUs;
    // PMREMGenerator builds the full prefiltered roughness mip pyramid cleanly in CubeUV format.
    return new THREE.WebGLCubeRenderTarget(resolution, {
      type: THREE.UnsignedByteType,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
  }
}
