import * as THREE from 'three';
import type { CarPhysicsState } from '../physics/RallyCarPhysics.ts';
import type { RallyCarModel } from './RallyCarModel.ts';

export type CameraMode = 'chase' | 'hood';

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

/**
 * Rally camera rig featuring:
 * - Third-person chase camera with soft spring-lag, drift-angle swing, and speed-dependent FOV
 * - Hood-cam (Motorhauben-Ansicht) with suspension coupling & subtle gravel vibration
 */
export class ChaseCamera {
  public mode: CameraMode = 'chase';

  private readonly camera: THREE.PerspectiveCamera;
  private readonly currentPos = new THREE.Vector3(0, 3, 7);
  private readonly currentLookAt = new THREE.Vector3(0, 0.8, -4);
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLookAt = new THREE.Vector3();
  private readonly forwardVec = new THREE.Vector3();
  private readonly velVec = new THREE.Vector3();
  private readonly camHeadingVec = new THREE.Vector3(0, 0, -1);
  private readonly hoodWorldPos = new THREE.Vector3();
  private readonly hoodLookTarget = new THREE.Vector3();

  private currentFov = 58;
  private initialized = false;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  public toggleMode(): CameraMode {
    this.mode = this.mode === 'chase' ? 'hood' : 'chase';
    return this.mode;
  }

  public setMode(mode: CameraMode): void {
    this.mode = mode;
  }

  public snapToCar(state: CarPhysicsState, carModel: RallyCarModel): void {
    this.initialized = false;
    this.update(state, carModel, 1 / 60, 0);
  }

  public update(
    state: CarPhysicsState,
    carModel: RallyCarModel,
    dt: number,
    elapsed: number
  ): void {
    const speedNorm = Math.min(1, state.speedKmh / 185);

    if (this.mode === 'hood') {
      this.updateHoodCamera(state, carModel, dt, elapsed, speedNorm);
      return;
    }

    this.updateChaseCamera(state, dt, speedNorm);
  }

  private updateChaseCamera(state: CarPhysicsState, dt: number, speedNorm: number): void {
    // Car forward unit vector (-Z rotated by heading)
    const sinH = Math.sin(state.heading);
    const cosH = Math.cos(state.heading);
    this.forwardVec.set(-sinH, 0, -cosH);

    // Blend camera trailing direction slightly toward velocity vector during drifts
    // so the player sees both the sideways slide and the corner exit!
    const speedMs = Math.hypot(state.vx, state.vz);
    if (speedMs > 5.0 && state.forwardSpeed > 1.5) {
      this.velVec.set(state.vx / speedMs, 0, state.vz / speedMs);
      this.desiredPos.copy(this.forwardVec).lerp(this.velVec, 0.36).normalize();
    } else {
      this.desiredPos.copy(this.forwardVec);
    }

    if (!this.initialized) {
      this.camHeadingVec.copy(this.desiredPos);
    } else {
      const headingLambda = 5.2;
      const t = 1 - Math.exp(-headingLambda * dt);
      this.camHeadingVec.lerp(this.desiredPos, t).normalize();
    }

    // Pull back gently as speed climbs for dramatic acceleration feel
    const distance = 6.15 + speedNorm * 1.15;
    const height = 2.32 + speedNorm * 0.18;

    this.desiredPos.set(
      state.x - this.camHeadingVec.x * distance,
      state.y + height,
      state.z - this.camHeadingVec.z * distance
    );

    // Look ahead of the car nose, slightly offset into the drift direction
    const lookAhead = 5.4 + speedNorm * 3.8;
    this.desiredLookAt.set(
      state.x + this.forwardVec.x * lookAhead,
      state.y + 0.92 + state.bodyPitch * 1.4,
      state.z + this.forwardVec.z * lookAhead
    );

    if (!this.initialized) {
      this.currentPos.copy(this.desiredPos);
      this.currentLookAt.copy(this.desiredLookAt);
      this.currentFov = 58;
      this.initialized = true;
    } else {
      const posT = 1 - Math.exp(-8.5 * dt);
      const lookT = 1 - Math.exp(-12.5 * dt);
      this.currentPos.lerp(this.desiredPos, posT);
      this.currentLookAt.lerp(this.desiredLookAt, lookT);
    }

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLookAt);

    // Subtle speed-based dynamic FOV (58 deg -> 76 deg)
    const targetFov = 58 + speedNorm * 18;
    this.currentFov = damp(this.currentFov, targetFov, 5.5, dt);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateHoodCamera(
    state: CarPhysicsState,
    carModel: RallyCarModel,
    dt: number,
    elapsed: number,
    speedNorm: number
  ): void {
    carModel.root.updateMatrixWorld(true);
    carModel.hoodCamAnchor.getWorldPosition(this.hoodWorldPos);

    // Subtle high-frequency gravel/engine vibration on hood view
    const vibAmp = (0.004 + state.surface.suspensionRoughness * 0.012) * speedNorm;
    const vibY = Math.sin(elapsed * 47) * vibAmp;
    const vibX = Math.cos(elapsed * 33) * vibAmp * 0.55;

    this.hoodWorldPos.x += vibX;
    this.hoodWorldPos.y += vibY;

    // Look forward along car's chassis heading + subtle pitch response
    const sinH = Math.sin(state.heading);
    const cosH = Math.cos(state.heading);
    const lookDist = 26;
    this.hoodLookTarget.set(
      this.hoodWorldPos.x - sinH * lookDist,
      this.hoodWorldPos.y - 0.85 + state.bodyPitch * 14,
      this.hoodWorldPos.z - cosH * lookDist
    );

    if (!this.initialized) {
      this.currentPos.copy(this.hoodWorldPos);
      this.currentLookAt.copy(this.hoodLookTarget);
      this.initialized = true;
    } else {
      // Snappy lock to hood with tiny micro-smoothing to feel grounded
      const lockT = 1 - Math.exp(-36 * dt);
      this.currentPos.lerp(this.hoodWorldPos, lockT);
      this.currentLookAt.lerp(this.hoodLookTarget, lockT);
    }

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLookAt);
    // Subtle chassis roll transmitted to hood view
    this.camera.rotateZ(state.bodyRoll * 0.35);

    const targetFov = 64 + speedNorm * 16;
    this.currentFov = damp(this.currentFov, targetFov, 6.5, dt);
    if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
  }
}
