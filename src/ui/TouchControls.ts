import type { CarControlInput } from '../physics/VehicleConfig.ts';

type TouchAction = 'left' | 'right' | 'throttle' | 'brake' | 'reverse' | 'handbrake';

export type TiltPermissionResult = 'granted' | 'denied' | 'unsupported';

interface IOSDeviceOrientationEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Pure tilt angle -> normalized steering (-1..+1) converter for iPhone landscape
 * (exported for automated unit testing).
 */
export function computeTiltSteer(
  betaDeg: number | null,
  gammaDeg: number | null,
  screenAngleDeg: number
): number {
  // In iPhone Safari landscape:
  // - angle === 90 (home/indicator right, landscape-left): tilting top-left/right changes `beta`
  // - angle === -90 or 270 (landscape-right): sign of `beta` is inverted
  // - portrait fallback (0): `gamma` represents left/right roll
  let rawTilt = 0;
  if (screenAngleDeg === 90) {
    rawTilt = betaDeg ?? 0;
  } else if (screenAngleDeg === -90 || screenAngleDeg === 270) {
    rawTilt = -(betaDeg ?? 0);
  } else {
    rawTilt = gammaDeg ?? 0;
  }

  const deadzone = 3.5;
  const maxAngle = 26.0;
  if (Math.abs(rawTilt) <= deadzone) return 0;

  const adjusted = (Math.abs(rawTilt) - deadzone) / (maxAngle - deadzone);
  return clamp(Math.sign(rawTilt) * adjusted, -1, 1);
}

/**
 * Multi-Touch iPhone Safari controls + optional DeviceOrientation Gyroscope steering.
 *
 * - Bottom-left: Large Left/Right steering pads with thumb-slide support (or live tilt indicator when Gyro is active)
 * - Bottom-right: Simultaneous Gas, Brake, dedicated Reverse (R), and Handbrake/Drift pedals
 * - Safe-Area padded for iPhone Notch / Dynamic Island / Home Bar
 */
export class TouchControls {
  private readonly root: HTMLElement;
  private readonly steerClusterEl: HTMLElement;
  private readonly tiltIndicatorEl: HTMLElement;
  private readonly tiltMarkerEl: HTMLElement;
  private readonly buttons: Map<TouchAction, HTMLButtonElement>;
  private readonly onUserGesture?: () => void;

  private readonly activePointers = new Map<number, TouchAction>();
  private readonly isTouchDevice: boolean;
  private tiltEnabled = false;
  private tiltSteerSmoothed = 0;
  private visible = false;

  private readonly onDeviceOrientationBound: (e: DeviceOrientationEvent) => void;
  private readonly onGlobalPointerEndBound: (e: PointerEvent) => void;
  private readonly onGlobalPointerMoveBound: (e: PointerEvent) => void;
  private readonly onBlurBound: () => void;

  constructor(parent: HTMLElement, onUserGesture?: () => void) {
    this.onUserGesture = onUserGesture;
    this.isTouchDevice =
      typeof window !== 'undefined' &&
      (Boolean(window.matchMedia?.('(pointer: coarse)').matches) ||
        navigator.maxTouchPoints > 0 ||
        'ontouchstart' in window);

    this.root = document.createElement('div');
    this.root.id = 'touch-controls';
    this.root.className = 'touch-controls is-hidden';
    this.root.innerHTML = `
      <div class="touch-left-zone">
        <div id="touch-steer-cluster" class="touch-steer-cluster" role="group" aria-label="Lenkung">
          <button id="touch-left" class="touch-btn touch-steer-btn" type="button" data-action="left" aria-label="Links lenken">
            <span class="touch-arrow" aria-hidden="true">&#9664;</span>
          </button>
          <button id="touch-right" class="touch-btn touch-steer-btn" type="button" data-action="right" aria-label="Rechts lenken">
            <span class="touch-arrow" aria-hidden="true">&#9654;</span>
          </button>
        </div>
        <div id="touch-tilt-indicator" class="touch-tilt-indicator is-hidden" aria-label="Neigungssteuerung aktiv">
          <span class="touch-tilt-label">GYRO LENKUNG</span>
          <div class="touch-tilt-bar">
            <div class="touch-tilt-center"></div>
            <div id="touch-tilt-marker" class="touch-tilt-marker"></div>
          </div>
        </div>
      </div>

      <div class="touch-right-zone" role="group" aria-label="Pedale">
        <div class="touch-aux-row">
          <button id="touch-reverse" class="touch-btn touch-reverse-btn" type="button" data-action="reverse" aria-label="Rückwärtsgang">
            <span>R · RÜCKW</span>
          </button>
          <button id="touch-handbrake" class="touch-btn touch-drift-btn" type="button" data-action="handbrake" aria-label="Handbremse Drift">
            <span>DRIFT</span>
          </button>
        </div>
        <div class="touch-pedals-row">
          <button id="touch-brake" class="touch-btn touch-brake-btn" type="button" data-action="brake" aria-label="Bremse">
            <span>BREMSE</span>
          </button>
          <button id="touch-throttle" class="touch-btn touch-gas-btn" type="button" data-action="throttle" aria-label="Gas geben">
            <span>GAS</span>
          </button>
        </div>
      </div>
    `;
    parent.appendChild(this.root);

    this.steerClusterEl = this.root.querySelector('#touch-steer-cluster')!;
    this.tiltIndicatorEl = this.root.querySelector('#touch-tilt-indicator')!;
    this.tiltMarkerEl = this.root.querySelector('#touch-tilt-marker')!;

    this.buttons = new Map<TouchAction, HTMLButtonElement>([
      ['left', this.root.querySelector<HTMLButtonElement>('#touch-left')!],
      ['right', this.root.querySelector<HTMLButtonElement>('#touch-right')!],
      ['throttle', this.root.querySelector<HTMLButtonElement>('#touch-throttle')!],
      ['brake', this.root.querySelector<HTMLButtonElement>('#touch-brake')!],
      ['reverse', this.root.querySelector<HTMLButtonElement>('#touch-reverse')!],
      ['handbrake', this.root.querySelector<HTMLButtonElement>('#touch-handbrake')!],
    ]);

    this.onDeviceOrientationBound = this.onDeviceOrientation.bind(this);
    this.onGlobalPointerEndBound = this.onGlobalPointerEnd.bind(this);
    this.onGlobalPointerMoveBound = this.onGlobalPointerMove.bind(this);
    this.onBlurBound = () => this.clearAllPointers();

    for (const [action, btn] of this.buttons.entries()) {
      btn.addEventListener(
        'pointerdown',
        (e: PointerEvent) => {
          e.preventDefault();
          this.onUserGesture?.();
          this.activePointers.set(e.pointerId, action);
          this.syncButtonVisuals();
        },
        { passive: false }
      );
      // Prevent iOS Safari native touch callout / double-tap zoom while still unlocking Web Audio
      btn.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          this.onUserGesture?.();
        },
        { passive: false }
      );
      btn.addEventListener(
        'touchend',
        () => {
          this.onUserGesture?.();
        },
        { passive: true }
      );
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    window.addEventListener('pointermove', this.onGlobalPointerMoveBound, { passive: true });
    window.addEventListener('pointerup', this.onGlobalPointerEndBound, { passive: true });
    window.addEventListener('pointercancel', this.onGlobalPointerEndBound, { passive: true });
    window.addEventListener('blur', this.onBlurBound);
  }

  public isTouchCapable(): boolean {
    return this.isTouchDevice;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    const shouldShow = visible && this.isTouchDevice;
    this.root.classList.toggle('is-hidden', !shouldShow);
    if (!shouldShow) {
      this.clearAllPointers();
    }
  }

  /**
   * Requests iOS 13+ DeviceOrientation permission inside a user tap handler
   * and enables/disables Gyroscope tilt steering.
   */
  public async setTiltSteeringEnabled(enable: boolean): Promise<TiltPermissionResult> {
    if (!enable) {
      this.tiltEnabled = false;
      this.tiltSteerSmoothed = 0;
      window.removeEventListener('deviceorientation', this.onDeviceOrientationBound);
      this.syncSteerModeUI();
      return 'granted';
    }

    if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
      this.tiltEnabled = false;
      this.syncSteerModeUI();
      return 'unsupported';
    }

    const iosOrientation = DeviceOrientationEvent as unknown as IOSDeviceOrientationEvent;
    if (typeof iosOrientation.requestPermission === 'function') {
      try {
        const res = await iosOrientation.requestPermission();
        if (res !== 'granted') {
          this.tiltEnabled = false;
          this.syncSteerModeUI();
          return 'denied';
        }
      } catch {
        this.tiltEnabled = false;
        this.syncSteerModeUI();
        return 'denied';
      }
    }

    this.tiltEnabled = true;
    this.tiltSteerSmoothed = 0;
    window.addEventListener('deviceorientation', this.onDeviceOrientationBound, { passive: true });
    this.syncSteerModeUI();
    return 'granted';
  }

  public isTiltSteeringEnabled(): boolean {
    return this.tiltEnabled;
  }

  /**
   * Returns current active touch/gyro override (or null when idle so keyboard still works cleanly).
   */
  public getControlOverride(): Partial<CarControlInput> | null {
    if (!this.visible) return null;

    let left = false;
    let right = false;
    let throttle = false;
    let brake = false;
    let reverse = false;
    let handbrake = false;

    for (const action of this.activePointers.values()) {
      if (action === 'left') left = true;
      else if (action === 'right') right = true;
      else if (action === 'throttle') throttle = true;
      else if (action === 'brake') brake = true;
      else if (action === 'reverse') reverse = true;
      else if (action === 'handbrake') handbrake = true;
    }

    const hasAnyTouch = left || right || throttle || brake || reverse || handbrake;
    if (!hasAnyTouch && !this.tiltEnabled) {
      return null;
    }

    const override: Partial<CarControlInput> = {};
    if (this.tiltEnabled) {
      override.steer = this.tiltSteerSmoothed;
    } else if (left || right) {
      override.steer = (right ? 1 : 0) - (left ? 1 : 0);
    }

    if (throttle) override.throttle = 1;
    if (brake) override.brake = 1;
    if (reverse) override.reverse = 1;
    if (handbrake) override.handbrake = true;

    return override;
  }

  public dispose(): void {
    window.removeEventListener('deviceorientation', this.onDeviceOrientationBound);
    window.removeEventListener('pointermove', this.onGlobalPointerMoveBound);
    window.removeEventListener('pointerup', this.onGlobalPointerEndBound);
    window.removeEventListener('pointercancel', this.onGlobalPointerEndBound);
    window.removeEventListener('blur', this.onBlurBound);
    this.root.remove();
  }

  private onGlobalPointerMove(e: PointerEvent): void {
    const current = this.activePointers.get(e.pointerId);
    // Allow fluid thumb sliding between Left and Right steering buttons!
    if (current !== 'left' && current !== 'right') return;

    const el = document.elementFromPoint(e.clientX, e.clientY);
    const btn = el?.closest<HTMLButtonElement>('[data-action]');
    const nextAction = btn?.dataset.action as TouchAction | undefined;
    if (nextAction === 'left' || nextAction === 'right') {
      if (nextAction !== current) {
        this.activePointers.set(e.pointerId, nextAction);
        this.syncButtonVisuals();
      }
    }
  }

  private onGlobalPointerEnd(e: PointerEvent): void {
    if (this.activePointers.delete(e.pointerId)) {
      this.syncButtonVisuals();
    }
  }

  private clearAllPointers(): void {
    if (this.activePointers.size === 0) return;
    this.activePointers.clear();
    this.syncButtonVisuals();
  }

  private syncButtonVisuals(): void {
    const pressedSet = new Set(this.activePointers.values());
    for (const [action, btn] of this.buttons.entries()) {
      btn.classList.toggle('is-pressed', pressedSet.has(action));
    }
  }

  private syncSteerModeUI(): void {
    this.steerClusterEl.classList.toggle('is-hidden', this.tiltEnabled);
    this.tiltIndicatorEl.classList.toggle('is-hidden', !this.tiltEnabled);
  }

  private onDeviceOrientation(e: DeviceOrientationEvent): void {
    if (!this.tiltEnabled) return;
    const screenAngle =
      typeof screen !== 'undefined' && screen.orientation
        ? screen.orientation.angle
        : ((window as unknown as { orientation?: number }).orientation ?? 0);

    const raw = computeTiltSteer(e.beta, e.gamma, screenAngle);
    this.tiltSteerSmoothed += (raw - this.tiltSteerSmoothed) * 0.28;

    // Update live tilt marker position (0..100%)
    const pct = 50 + this.tiltSteerSmoothed * 46;
    this.tiltMarkerEl.style.left = `${pct.toFixed(1)}%`;
  }
}
