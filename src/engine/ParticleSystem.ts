import * as THREE from 'three';

interface DustParticle {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  baseSize: number;
  maxOpacity: number;
  rotation: number;
  rotSpeed: number;
  r: number;
  g: number;
  b: number;
}

const MAX_PARTICLES = 360;

/**
 * Generates a soft organic multi-lobe volumetric cloud puff texture (128x128)
 * so tire spray renders as photorealistic billowing snow powder, desert dust, and mud mist.
 */
function createCloudPuffTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const lobes: readonly [number, number, number, number][] = [
      [64, 64, 52, 0.52],
      [48, 56, 36, 0.34],
      [80, 58, 34, 0.32],
      [60, 78, 36, 0.30],
      [68, 46, 30, 0.28],
    ];
    for (const [cx, cy, r, a] of lobes) {
      const grad = ctx.createRadialGradient(cx, cy, r * 0.08, cx, cy, r);
      grad.addColorStop(0, `rgba(255,255,255,${a})`);
      grad.addColorStop(0.5, `rgba(255,255,255,${(a * 0.55).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Photorealistic zero-allocation soft billboard tire plume system (1 GPU draw call).
 * Renders billowing snow powder, desert dust clouds, and misty mud spray with
 * per-particle rotation, perspective size attenuation, and smooth alpha fade.
 */
export class ParticleSystem {
  public readonly mesh: THREE.Points;

  private readonly particles: DustParticle[] = [];
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly rotations: Float32Array;

  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  private readonly rotAttr: THREE.BufferAttribute;

  private readonly cloudTexture: THREE.CanvasTexture;
  private readonly material: THREE.ShaderMaterial;
  private readonly tempColor = new THREE.Color();
  private nextIndex = 0;

  constructor() {
    this.positions = new Float32Array(MAX_PARTICLES * 3);
    this.colors = new Float32Array(MAX_PARTICLES * 3);
    this.sizes = new Float32Array(MAX_PARTICLES);
    this.alphas = new Float32Array(MAX_PARTICLES);
    this.rotations = new Float32Array(MAX_PARTICLES);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        age: 0,
        life: 0.7,
        x: 0,
        y: -120,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        baseSize: 1.0,
        maxOpacity: 0.5,
        rotation: 0,
        rotSpeed: 0,
        r: 1,
        g: 1,
        b: 1,
      });
      this.positions[i * 3 + 1] = -120;
      this.sizes[i] = 0;
      this.alphas[i] = 0;
    }

    const geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.colAttr = new THREE.BufferAttribute(this.colors, 3);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1);
    this.rotAttr = new THREE.BufferAttribute(this.rotations, 1);

    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.rotAttr.setUsage(THREE.DynamicDrawUsage);

    geometry.setAttribute('position', this.posAttr);
    geometry.setAttribute('aColor', this.colAttr);
    geometry.setAttribute('aSize', this.sizeAttr);
    geometry.setAttribute('aAlpha', this.alphaAttr);
    geometry.setAttribute('aRotation', this.rotAttr);

    this.cloudTexture = createCloudPuffTexture();

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uMap: { value: this.cloudTexture },
        uPixelScale: { value: 360.0 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        attribute float aRotation;

        uniform float uPixelScale;

        varying vec3 vColor;
        varying float vAlpha;
        varying float vRotation;

        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vRotation = aRotation;
          vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
          float dist = max( -mvPosition.z, 0.8 );
          gl_PointSize = clamp( aSize * uPixelScale / dist, 0.0, 180.0 );
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;

        varying vec3 vColor;
        varying float vAlpha;
        varying float vRotation;

        void main() {
          if ( vAlpha <= 0.005 ) discard;
          vec2 uv = gl_PointCoord - vec2( 0.5 );
          float c = cos( vRotation );
          float s = sin( vRotation );
          vec2 rotUv = vec2( uv.x * c - uv.y * s, uv.x * s + uv.y * c ) + vec2( 0.5 );
          vec4 tex = texture2D( uMap, rotUv );
          float alpha = tex.a * vAlpha;
          if ( alpha <= 0.005 ) discard;
          // Subtle soft top-lit cloud shading (brighter top, warmer shadow base)
          float topLight = mix( 0.82, 1.12, clamp( 1.0 - gl_PointCoord.y, 0.0, 1.0 ) );
          gl_FragColor = vec4( vColor * topLight, alpha );
        }
      `,
    });

    this.mesh = new THREE.Points(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  public emit(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    intensity: number
  ): void {
    const idx = this.nextIndex;
    this.nextIndex = (this.nextIndex + 1) % MAX_PARTICLES;
    const p = this.particles[idx]!;

    p.active = true;
    p.age = 0;
    p.life = 0.52 + Math.random() * 0.44;
    p.x = x + (Math.random() - 0.5) * 0.28;
    p.y = y + 0.14 + Math.random() * 0.12;
    p.z = z + (Math.random() - 0.5) * 0.28;
    p.vx = vx + (Math.random() - 0.5) * 1.9;
    p.vy = vy + 0.65 + Math.random() * 1.05;
    p.vz = vz + (Math.random() - 0.5) * 1.9;
    p.baseSize = (0.75 + Math.random() * 0.65) * (0.65 + Math.min(1.4, intensity) * 0.78);
    p.maxOpacity = Math.min(0.62, 0.26 + intensity * 0.32);
    p.rotation = Math.random() * Math.PI * 2;
    p.rotSpeed = (Math.random() - 0.5) * 2.6;

    this.tempColor.setHex(colorHex);
    const tint = 0.88 + Math.random() * 0.2;
    this.tempColor.multiplyScalar(tint);
    p.r = this.tempColor.r;
    p.g = this.tempColor.g;
    p.b = this.tempColor.b;

    this.colors[idx * 3] = p.r;
    this.colors[idx * 3 + 1] = p.g;
    this.colors[idx * 3 + 2] = p.b;
    this.colAttr.needsUpdate = true;
  }

  public update(dt: number): void {
    // Keep point scale consistent with Retina / iPhone DPR
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    this.material.uniforms.uPixelScale!.value = 340.0 * dpr;

    let anyActive = false;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i]!;
      if (!p.active) continue;

      anyActive = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this.positions[i * 3 + 1] = -120;
        this.sizes[i] = 0;
        this.alphas[i] = 0;
        continue;
      }

      const t = p.age / p.life;
      const drag = Math.exp(-2.4 * dt);
      p.vx *= drag;
      p.vz *= drag;
      p.vy -= 1.05 * dt;

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rotation += p.rotSpeed * dt;

      // Billow outward smoothly as the cloud ages
      const growth = 0.65 + Math.pow(t, 0.72) * 2.45;
      // Smooth fade-in then long feathery dissipation
      const fadeIn = Math.min(1, t * 5.0);
      const fadeOut = Math.pow(1 - t, 1.45);

      this.positions[i * 3] = p.x;
      this.positions[i * 3 + 1] = p.y;
      this.positions[i * 3 + 2] = p.z;
      this.sizes[i] = p.baseSize * growth;
      this.alphas[i] = p.maxOpacity * fadeIn * fadeOut;
      this.rotations[i] = p.rotation;
    }

    if (anyActive) {
      this.posAttr.needsUpdate = true;
      this.sizeAttr.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
      this.rotAttr.needsUpdate = true;
    }
  }

  public clear(): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles[i]!.active = false;
      this.positions[i * 3 + 1] = -120;
      this.sizes[i] = 0;
      this.alphas[i] = 0;
    }
    this.posAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.cloudTexture.dispose();
  }
}
