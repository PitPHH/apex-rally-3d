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
  baseScale: number;
}

const MAX_PARTICLES = 280;

/**
 * Lightweight zero-allocation InstancedMesh tire dust / gravel plume / snow spray system.
 * Designed for 1 draw call on mobile WebGL2 GPUs.
 */
export class ParticleSystem {
  public readonly mesh: THREE.InstancedMesh;

  private readonly particles: DustParticle[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly tempColor = new THREE.Color();
  private nextIndex = 0;

  constructor() {
    const geometry = new THREE.DodecahedronGeometry(0.24, 0);
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0.0,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, MAX_PARTICLES);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        age: 0,
        life: 0.6,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        baseScale: 1,
      });

      this.dummy.position.set(0, -100, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.tempColor.setHex(0xc8a47c));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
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
    const p = this.particles[this.nextIndex]!;
    this.nextIndex = (this.nextIndex + 1) % MAX_PARTICLES;

    p.active = true;
    p.age = 0;
    p.life = 0.42 + Math.random() * 0.36;
    p.x = x + (Math.random() - 0.5) * 0.25;
    p.y = y + 0.08 + Math.random() * 0.1;
    p.z = z + (Math.random() - 0.5) * 0.25;
    p.vx = vx + (Math.random() - 0.5) * 1.6;
    p.vy = vy + 0.8 + Math.random() * 1.1;
    p.vz = vz + (Math.random() - 0.5) * 1.6;
    p.baseScale = (0.55 + Math.random() * 0.65) * (0.6 + intensity * 0.8);

    // Subtle color brightness variance per puff
    this.tempColor.setHex(colorHex);
    const tint = 0.9 + Math.random() * 0.18;
    this.tempColor.multiplyScalar(tint);
    this.mesh.setColorAt(this.nextIndex === 0 ? MAX_PARTICLES - 1 : this.nextIndex - 1, this.tempColor);
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  public update(dt: number): void {
    let anyActive = false;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i]!;
      if (!p.active) continue;

      anyActive = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const t = p.age / p.life;
      p.vx *= Math.exp(-2.8 * dt);
      p.vz *= Math.exp(-2.8 * dt);
      p.vy -= 1.2 * dt;

      p.x += p.vx * dt;
      p.y = Math.max(0.05, p.y + p.vy * dt);
      p.z += p.vz * dt;

      // Expand quickly, then shrink smoothly at fade-out
      const sizeCurve = Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.5) * (1 - t * 0.68);
      const scale = Math.max(0.01, p.baseScale * (0.7 + t * 2.1) * sizeCurve);

      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.age * 2.2, p.age * 1.7, i * 0.3);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }

    if (anyActive) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
