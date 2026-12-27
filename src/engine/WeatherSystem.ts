import * as THREE from 'three';
import type { WeatherMode } from '../tracks/TrackTypes.ts';

const BOX_XZ = 54;
const BOX_Y = 24;
const SNOW_COUNT = 720;
const RAIN_COUNT = 820;

function wrapCoord(val: number, center: number, span: number): number {
  const half = span * 0.5;
  let rel = val - center;
  if (rel < -half) rel += span * Math.ceil((-half - rel) / span);
  else if (rel > half) rel -= span * Math.ceil((rel - half) / span);
  return center + rel;
}

/**
 * Lightweight 1-draw-call GPU weather effects wrapped seamlessly around the camera:
 * - 'snow': Soft circular drifting snowflakes (ShaderMaterial Points) for Winter stage
 * - 'rain': Fast slanted rain streaks (LineSegments) for Mud Forest rain stage
 * - 'none': Disabled with zero render overhead for Desert stage
 */
export class WeatherSystem {
  public readonly group: THREE.Group;

  private readonly snowPoints: THREE.Points;
  private readonly snowPos: Float32Array;
  private readonly snowPhase: Float32Array;

  private readonly rainLines: THREE.LineSegments;
  private readonly rainPos: Float32Array;
  private readonly rainSpeeds: Float32Array;

  private mode: WeatherMode = 'none';

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'WeatherSystem';

    // 1. Falling Snowflakes (soft procedural circles via gl_PointCoord, zero texture upload)
    this.snowPos = new Float32Array(SNOW_COUNT * 3);
    this.snowPhase = new Float32Array(SNOW_COUNT);
    for (let i = 0; i < SNOW_COUNT; i++) {
      this.snowPos[i * 3] = (Math.random() - 0.5) * BOX_XZ;
      this.snowPos[i * 3 + 1] = Math.random() * BOX_Y;
      this.snowPos[i * 3 + 2] = (Math.random() - 0.5) * BOX_XZ;
      this.snowPhase[i] = Math.random() * Math.PI * 2;
    }

    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3));
    const snowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uColor: { value: new THREE.Color(0xf4f9ff) },
      },
      vertexShader: /* glsl */ `
        void main() {
          vec4 mvPos = modelViewMatrix * vec4( position, 1.0 );
          gl_PointSize = clamp( 125.0 / max( -mvPos.z, 1.0 ), 2.0, 7.0 );
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        void main() {
          vec2 c = gl_PointCoord - vec2( 0.5 );
          float d = length( c );
          if ( d > 0.5 ) discard;
          float alpha = smoothstep( 0.5, 0.12, d ) * 0.82;
          gl_FragColor = vec4( uColor, alpha );
        }
      `,
    });
    this.snowPoints = new THREE.Points(snowGeo, snowMat);
    this.snowPoints.frustumCulled = false;
    this.snowPoints.visible = false;
    this.group.add(this.snowPoints);

    // 2. Slanted Rain Streaks (LineSegments = 2 vertices per raindrop streak)
    this.rainPos = new Float32Array(RAIN_COUNT * 2 * 3);
    this.rainSpeeds = new Float32Array(RAIN_COUNT);
    for (let i = 0; i < RAIN_COUNT; i++) {
      const rx = (Math.random() - 0.5) * BOX_XZ;
      const ry = Math.random() * BOX_Y;
      const rz = (Math.random() - 0.5) * BOX_XZ;
      const base = i * 6;
      this.rainPos[base] = rx;
      this.rainPos[base + 1] = ry;
      this.rainPos[base + 2] = rz;
      this.rainPos[base + 3] = rx - 0.16;
      this.rainPos[base + 4] = ry - 1.15;
      this.rainPos[base + 5] = rz - 0.1;
      this.rainSpeeds[i] = 24 + Math.random() * 12;
    }

    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xc2d4e0,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.visible = false;
    this.group.add(this.rainLines);
  }

  public setMode(mode: WeatherMode): void {
    this.mode = mode;
    this.snowPoints.visible = mode === 'snow';
    this.rainLines.visible = mode === 'rain';
  }

  public getMode(): WeatherMode {
    return this.mode;
  }

  public update(dt: number, elapsed: number, centerPos: THREE.Vector3): void {
    if (this.mode === 'none') return;

    const cx = centerPos.x;
    const cy = centerPos.y + 6;
    const cz = centerPos.z;

    if (this.mode === 'snow') {
      const pos = this.snowPos;
      for (let i = 0; i < SNOW_COUNT; i++) {
        const idx = i * 3;
        const phase = this.snowPhase[i]!;
        const x = pos[idx]! + Math.sin(elapsed * 1.4 + phase) * 1.25 * dt;
        const y = pos[idx + 1]! - (2.6 + (i % 5) * 0.25) * dt;
        const z = pos[idx + 2]! + Math.cos(elapsed * 1.1 + phase) * 0.9 * dt;

        pos[idx] = wrapCoord(x, cx, BOX_XZ);
        pos[idx + 1] = wrapCoord(y, cy, BOX_Y);
        pos[idx + 2] = wrapCoord(z, cz, BOX_XZ);
      }
      (this.snowPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    } else if (this.mode === 'rain') {
      const pos = this.rainPos;
      for (let i = 0; i < RAIN_COUNT; i++) {
        const base = i * 6;
        const spd = this.rainSpeeds[i]!;
        const nx = wrapCoord(pos[base]! - 3.6 * dt, cx, BOX_XZ);
        const ny = wrapCoord(pos[base + 1]! - spd * dt, cy, BOX_Y);
        const nz = wrapCoord(pos[base + 2]! - 2.2 * dt, cz, BOX_XZ);

        pos[base] = nx;
        pos[base + 1] = ny;
        pos[base + 2] = nz;
        // Streak tail slanted in wind direction
        pos[base + 3] = nx - 0.16;
        pos[base + 4] = ny - 1.15;
        pos[base + 5] = nz - 0.1;
      }
      (this.rainLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public dispose(): void {
    this.snowPoints.geometry.dispose();
    (this.snowPoints.material as THREE.Material).dispose();
    this.rainLines.geometry.dispose();
    (this.rainLines.material as THREE.Material).dispose();
  }
}
