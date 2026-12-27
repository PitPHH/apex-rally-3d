import * as THREE from 'three';
import type { SurfaceType } from '../physics/SurfaceConfig.ts';

const MAX_SKID_QUADS = 520;
const TIRE_WIDTH_M = 0.27;
const MIN_STAMP_DIST_SQ = 0.24 * 0.24;

interface WheelTrailAnchor {
  active: boolean;
  x: number;
  y: number;
  z: number;
}

/**
 * Generates a subtle treaded alpha mask texture for tire ruts & drift skidmarks.
 */
function createSkidTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 64, 64);
    // Soft feathered tire contact patch with subtle longitudinal tread grooves
    const grad = ctx.createLinearGradient(0, 0, 64, 0);
    grad.addColorStop(0.0, 'rgba(255,255,255,0.0)');
    grad.addColorStop(0.14, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.32, 'rgba(255,255,255,0.52)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.92)');
    grad.addColorStop(0.68, 'rgba(255,255,255,0.52)');
    grad.addColorStop(0.86, 'rgba(255,255,255,0.85)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);

    // Subtle transverse tire block ribs
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    for (let y = 0; y < 64; y += 16) {
      ctx.fillRect(0, y, 64, 4);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Zero-allocation ring-buffer 3D tire skidmark & snow/sand/mud rut system (1 draw call).
 * Stamps surface-conforming quads behind all 4 player wheels during drifts, hard braking,
 * and loose-surface wheelspin.
 */
export class SkidmarkSystem {
  public readonly mesh: THREE.Mesh;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly skidTexture: THREE.CanvasTexture;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;

  private readonly wheelAnchors: WheelTrailAnchor[] = [
    { active: false, x: 0, y: 0, z: 0 },
    { active: false, x: 0, y: 0, z: 0 },
    { active: false, x: 0, y: 0, z: 0 },
    { active: false, x: 0, y: 0, z: 0 },
  ];

  private readonly tempColor = new THREE.Color();
  private headQuad = 0;

  constructor() {
    // 4 vertices & 2 triangles per quad
    const vertCount = MAX_SKID_QUADS * 4;
    this.positions = new Float32Array(vertCount * 3);
    this.colors = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices = new Uint16Array(MAX_SKID_QUADS * 6);

    for (let q = 0; q < MAX_SKID_QUADS; q++) {
      const vBase = q * 4;
      const iBase = q * 6;

      // Collapse inactive quads below ground
      for (let k = 0; k < 4; k++) {
        this.positions[(vBase + k) * 3 + 1] = -200;
        this.colors[(vBase + k) * 3] = 0.2;
        this.colors[(vBase + k) * 3 + 1] = 0.2;
        this.colors[(vBase + k) * 3 + 2] = 0.2;
      }

      uvs[vBase * 2] = 0;
      uvs[vBase * 2 + 1] = 0;
      uvs[(vBase + 1) * 2] = 1;
      uvs[(vBase + 1) * 2 + 1] = 0;
      uvs[(vBase + 2) * 2] = 0;
      uvs[(vBase + 2) * 2 + 1] = 1;
      uvs[(vBase + 3) * 2] = 1;
      uvs[(vBase + 3) * 2 + 1] = 1;

      indices[iBase] = vBase;
      indices[iBase + 1] = vBase + 1;
      indices[iBase + 2] = vBase + 2;
      indices[iBase + 3] = vBase + 1;
      indices[iBase + 4] = vBase + 3;
      indices[iBase + 5] = vBase + 2;
    }

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.colAttr = new THREE.BufferAttribute(this.colors, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('color', this.colAttr);
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));

    this.skidTexture = createSkidTexture();
    this.material = new THREE.MeshBasicMaterial({
      map: this.skidTexture,
      vertexColors: true,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /**
   * Stamps a continuous surface-aligned tire track segment for a given wheel index (0..3).
   * Call with `emitting = false` when the wheel isn't slipping/carving to break the ribbon cleanly.
   */
  public recordWheel(
    wheelIndex: number,
    wx: number,
    wy: number,
    wz: number,
    nx: number,
    ny: number,
    nz: number,
    emitting: boolean,
    surfaceId: SurfaceType
  ): void {
    const anchor = this.wheelAnchors[wheelIndex];
    if (!anchor) return;

    if (!emitting) {
      anchor.active = false;
      return;
    }

    const lift = 0.032;
    const px = wx + nx * lift;
    const py = wy + ny * lift;
    const pz = wz + nz * lift;

    if (!anchor.active) {
      anchor.active = true;
      anchor.x = px;
      anchor.y = py;
      anchor.z = pz;
      return;
    }

    const dx = px - anchor.x;
    const dy = py - anchor.y;
    const dz = pz - anchor.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq < MIN_STAMP_DIST_SQ) return;

    // If car teleported/reset, start a fresh ribbon instead of stretching across the map
    if (distSq > 25.0) {
      anchor.x = px;
      anchor.y = py;
      anchor.z = pz;
      return;
    }

    // Side vector = normalize(cross(forwardDir, surfaceNormal))
    const sxRaw = dy * nz - dz * ny;
    const syRaw = dz * nx - dx * nz;
    const szRaw = dx * ny - dy * nx;
    const sLen = Math.hypot(sxRaw, syRaw, szRaw);
    if (sLen < 1e-4) return;

    const halfW = TIRE_WIDTH_M * 0.5;
    const sx = (sxRaw / sLen) * halfW;
    const sy = (syRaw / sLen) * halfW;
    const sz = (szRaw / sLen) * halfW;

    const q = this.headQuad;
    this.headQuad = (this.headQuad + 1) % MAX_SKID_QUADS;
    const vBase = q * 4;

    // 0: prev left, 1: prev right, 2: curr left, 3: curr right
    this.positions[vBase * 3] = anchor.x - sx;
    this.positions[vBase * 3 + 1] = anchor.y - sy;
    this.positions[vBase * 3 + 2] = anchor.z - sz;

    this.positions[(vBase + 1) * 3] = anchor.x + sx;
    this.positions[(vBase + 1) * 3 + 1] = anchor.y + sy;
    this.positions[(vBase + 1) * 3 + 2] = anchor.z + sz;

    this.positions[(vBase + 2) * 3] = px - sx;
    this.positions[(vBase + 2) * 3 + 1] = py - sy;
    this.positions[(vBase + 2) * 3 + 2] = pz - sz;

    this.positions[(vBase + 3) * 3] = px + sx;
    this.positions[(vBase + 3) * 3 + 1] = py + sy;
    this.positions[(vBase + 3) * 3 + 2] = pz + sz;

    // Surface-authentic carved rut / rubber color
    const hex =
      surfaceId === 'snow'
        ? 0x7089a3
        : surfaceId === 'ice'
          ? 0x5c7c99
          : surfaceId === 'sand' || surfaceId === 'deep_sand'
            ? 0x7c5328
            : surfaceId === 'mud' || surfaceId === 'puddle'
              ? 0x1e160f
              : 0x22252a;
    this.tempColor.setHex(hex);
    for (let k = 0; k < 4; k++) {
      this.colors[(vBase + k) * 3] = this.tempColor.r;
      this.colors[(vBase + k) * 3 + 1] = this.tempColor.g;
      this.colors[(vBase + k) * 3 + 2] = this.tempColor.b;
    }

    anchor.x = px;
    anchor.y = py;
    anchor.z = pz;

    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
  }

  public clear(): void {
    for (const a of this.wheelAnchors) {
      a.active = false;
    }
    this.headQuad = 0;
    for (let i = 0; i < MAX_SKID_QUADS * 4; i++) {
      this.positions[i * 3 + 1] = -200;
    }
    this.posAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.skidTexture.dispose();
  }
}
