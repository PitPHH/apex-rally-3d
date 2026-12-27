import * as THREE from 'three';

export interface EngineCallbacks {
  onFixedUpdate: (fixedDt: number) => void;
  onRenderUpdate: (dt: number, elapsed: number) => void;
  onFpsUpdate?: (fps: number) => void;
}

const MAX_PIXEL_RATIO = 2;
const FIXED_TIMESTEP = 1 / 120;
const MAX_FRAME_DELTA = 0.05;

/**
 * Core WebGL2 rendering & simulation loop engine tuned for iOS Safari landscape
 * and high-refresh mobile/desktop browsers.
 */
export class GameEngine {
  public readonly canvas: HTMLCanvasElement;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly isMobileCoarse: boolean;
  public readonly maxAnisotropy: number;

  private readonly callbacks: EngineCallbacks;
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private accumulator = 0;
  private elapsed = 0;

  // FPS telemetry
  private fpsFrames = 0;
  private fpsTimer = 0;

  // Optional post-processing render & resize hooks
  private customRenderFn: (() => void) | null = null;
  private customResizeFn: ((width: number, height: number, pixelRatio: number) => void) | null = null;
  private viewportWidth = 1280;
  private viewportHeight = 720;
  private viewportDpr = 1;

  // Bound event listeners for clean teardown
  private readonly handleResizeBound: () => void;
  private readonly preventGestureBound: (e: Event) => void;
  private readonly preventCanvasTouchMoveBound: (e: TouchEvent) => void;

  constructor(canvas: HTMLCanvasElement, callbacks: EngineCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.isMobileCoarse =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(pointer: coarse)').matches);

    // Request explicit WebGL2 context for POM derivatives, instancing, and HalfFloat CubeCamera
    const gl2 = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
    });

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      context: gl2 ?? undefined,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.15, 760);

    // Bind iOS Safari viewport & gesture protections
    this.handleResizeBound = this.handleResize.bind(this);
    this.preventGestureBound = (e: Event) => e.preventDefault();
    this.preventCanvasTouchMoveBound = (e: TouchEvent) => {
      if (e.target === this.canvas) {
        e.preventDefault();
      }
    };

    this.attachViewportGuards();
    this.handleResize();
  }

  public getViewportSize(): { width: number; height: number; pixelRatio: number } {
    return {
      width: this.viewportWidth,
      height: this.viewportHeight,
      pixelRatio: this.viewportDpr,
    };
  }

  public setRenderPipeline(
    renderFn: (() => void) | null,
    resizeFn?: (width: number, height: number, pixelRatio: number) => void
  ): void {
    this.customRenderFn = renderFn;
    this.customResizeFn = resizeFn ?? null;
    this.customResizeFn?.(this.viewportWidth, this.viewportHeight, this.viewportDpr);
  }

  public start(): void {
    if (this.rafId !== null) return;
    this.lastTimestamp = performance.now();
    this.accumulator = 0;

    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);

      const rawDt = (now - this.lastTimestamp) / 1000;
      this.lastTimestamp = now;
      const frameDt = Math.min(Math.max(rawDt, 0), MAX_FRAME_DELTA);

      this.accumulator += frameDt;
      this.elapsed += frameDt;

      while (this.accumulator >= FIXED_TIMESTEP) {
        this.callbacks.onFixedUpdate(FIXED_TIMESTEP);
        this.accumulator -= FIXED_TIMESTEP;
      }

      this.callbacks.onRenderUpdate(frameDt, this.elapsed);
      if (this.customRenderFn) {
        this.customRenderFn();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      // Smooth FPS reporting every 0.4s
      this.fpsFrames++;
      this.fpsTimer += frameDt;
      if (this.fpsTimer >= 0.4) {
        const fps = Math.round(this.fpsFrames / this.fpsTimer);
        this.callbacks.onFpsUpdate?.(fps);
        this.fpsFrames = 0;
        this.fpsTimer = 0;
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('orientationchange', this.handleResizeBound);
    window.visualViewport?.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('gesturestart', this.preventGestureBound);
    window.removeEventListener('gesturechange', this.preventGestureBound);
    window.removeEventListener('gestureend', this.preventGestureBound);
    this.canvas.removeEventListener('touchmove', this.preventCanvasTouchMoveBound);
    this.renderer.dispose();
  }

  private attachViewportGuards(): void {
    window.addEventListener('resize', this.handleResizeBound, { passive: true });
    window.addEventListener('orientationchange', this.handleResizeBound, { passive: true });
    window.visualViewport?.addEventListener('resize', this.handleResizeBound, { passive: true });

    // Prevent iOS Safari pinch-zoom and elastic overscroll bounce
    window.addEventListener('gesturestart', this.preventGestureBound, { passive: false });
    window.addEventListener('gesturechange', this.preventGestureBound, { passive: false });
    window.addEventListener('gestureend', this.preventGestureBound, { passive: false });
    this.canvas.addEventListener('touchmove', this.preventCanvasTouchMoveBound, { passive: false });
  }

  private handleResize(): void {
    const width = Math.max(1, Math.round(window.visualViewport?.width ?? window.innerWidth));
    const height = Math.max(1, Math.round(window.visualViewport?.height ?? window.innerHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);

    this.viewportWidth = width;
    this.viewportHeight = height;
    this.viewportDpr = dpr;

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.customResizeFn?.(width, height, dpr);
  }
}
