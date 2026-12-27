import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/**
 * Lightweight photorealistic finishing pass:
 * - Contrast-Adaptive Sharpening (CAS) to make 2K PBR road ruts, foliage & car livery razor-sharp
 * - Subtle optical lens vignette & gentle filmic saturation polish
 * Designed for 1 single full-screen pass on iPhone Safari WebGL2.
 */
const CinematicFinishShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uSharpenStrength: { value: 0.36 },
    uVignetteStrength: { value: 0.22 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uSharpenStrength;
    uniform float uVignetteStrength;

    varying vec2 vUv;

    void main() {
      vec2 texel = 1.0 / max( uResolution, vec2( 1.0 ) );
      vec4 centerSample = texture2D( tDiffuse, vUv );
      vec3 c = centerSample.rgb;

      // 4-tap Contrast-Adaptive Sharpening (CAS) — crisp edges without ringing halos
      if ( uSharpenStrength > 0.01 ) {
        vec3 n = texture2D( tDiffuse, vUv + vec2( 0.0, texel.y ) ).rgb;
        vec3 s = texture2D( tDiffuse, vUv - vec2( 0.0, texel.y ) ).rgb;
        vec3 e = texture2D( tDiffuse, vUv + vec2( texel.x, 0.0 ) ).rgb;
        vec3 w = texture2D( tDiffuse, vUv - vec2( texel.x, 0.0 ) ).rgb;

        vec3 mn = min( c, min( min( n, s ), min( e, w ) ) );
        vec3 mx = max( c, max( max( n, s ), max( e, w ) ) );
        vec3 localContrast = clamp( ( mx - mn ) / max( mx, vec3( 0.001 ) ), 0.0, 1.0 );
        vec3 laplacian = c * 4.0 - ( n + s + e + w );
        // Attenuate sharpening on ultra-high-contrast edges to avoid shimmering aliasing
        vec3 weight = uSharpenStrength * ( 1.0 - localContrast * 0.65 );
        c = max( vec3( 0.0 ), c + laplacian * weight * 0.22 );
      }

      // Subtle filmic saturation boost for rich automotive clearcoat & biome contrast
      float luma = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
      c = mix( vec3( luma ), c, 1.06 );

      // Gentle optical camera lens vignette
      vec2 centered = ( vUv - 0.5 ) * 2.0;
      float vig = 1.0 - dot( centered, centered ) * uVignetteStrength * 0.42;
      c *= clamp( vig, 0.72, 1.0 );

      gl_FragColor = vec4( c, centerSample.a );
    }
  `,
};

/**
 * HDR Cinematic Post-Processing Pipeline:
 * RenderPass -> High-Threshold Subtle UnrealBloomPass -> OutputPass (ACES Filmic + sRGB) -> CAS Sharpen + Vignette.
 * Putting OutputPass before CAS sharpening ensures sharpening operates in perceptual sRGB space cleanly.
 */
export class PostProcessingPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly finishPass: ShaderPass;
  private enabled = true;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    isMobileCoarse = false
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    const supportsHalfFloatTarget =
      renderer.capabilities.isWebGL2 &&
      (renderer.extensions.has('EXT_color_buffer_float') ||
        renderer.extensions.has('EXT_color_buffer_half_float'));

    const renderTarget = new THREE.WebGLRenderTarget(Math.max(1, width), Math.max(1, height), {
      type: supportsHalfFloatTarget ? THREE.HalfFloatType : THREE.UnsignedByteType,
      samples: renderer.capabilities.isWebGL2 ? (isMobileCoarse ? 2 : 4) : 0,
    });

    this.composer = new EffectComposer(renderer, renderTarget);
    this.composer.setPixelRatio(renderer.getPixelRatio());
    this.composer.setSize(Math.max(1, width), Math.max(1, height));

    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    // High threshold (0.94) so snow/sand stay sharp while sun disc, headlights, brake lights & hot rotors glow!
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, width), Math.max(1, height)),
      0.26,
      0.42,
      0.94
    );
    this.composer.addPass(this.bloomPass);

    // ACESFilmicToneMapping + Linear->sRGB conversion
    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);

    // Perceptual-space CAS sharpening + subtle natural vignette
    this.finishPass = new ShaderPass(CinematicFinishShader);
    this.updateResolutionUniform(width, height, renderer.getPixelRatio());
    this.composer.addPass(this.finishPass);
  }

  public applyQuality(opts: {
    readonly enabled: boolean;
    readonly bloomStrength: number;
    readonly sharpenStrength: number;
  }): void {
    this.enabled = opts.enabled;
    this.bloomPass.strength = opts.bloomStrength;
    this.bloomPass.enabled = opts.bloomStrength > 0.01;
    this.finishPass.uniforms.uSharpenStrength!.value = opts.sharpenStrength;
  }

  public setSize(width: number, height: number, pixelRatio: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    this.updateResolutionUniform(w, h, pixelRatio);
  }

  public render(): void {
    if (!this.enabled) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.composer.render();
  }

  public dispose(): void {
    this.bloomPass.dispose();
    this.composer.dispose();
  }

  private updateResolutionUniform(width: number, height: number, pixelRatio: number): void {
    const res = this.finishPass.uniforms.uResolution!.value as THREE.Vector2;
    res.set(Math.max(1, width * pixelRatio), Math.max(1, height * pixelRatio));
  }
}
