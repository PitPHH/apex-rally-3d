import type { CarControlInput } from '../physics/VehicleConfig.ts';
import type { BiomeId } from '../tracks/TrackTypes.ts';

export interface InputActions {
  onToggleCamera?: () => void;
  onResetCar?: () => void;
  onSelectStage?: (biome: BiomeId) => void;
  onToggleHeadlights?: () => void;
  onCycleLighting?: () => void;
  onTogglePom?: () => void;
  onToggleMenu?: () => void;
}

const PREVENT_DEFAULT_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

/**
 * Keyboard input handler (WASD / Arrow keys + Space handbrake + Stage/Graphics shortcuts),
 * with an analog touch-override slot for mobile iOS controls.
 */
export class InputManager {
  private readonly keysDown = new Set<string>();
  private readonly actions: InputActions;
  private touchOverride: Partial<CarControlInput> | null = null;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;

  constructor(actions: InputActions = {}) {
    this.actions = actions;

    this.onKeyDownBound = this.onKeyDown.bind(this);
    this.onKeyUpBound = this.onKeyUp.bind(this);
    this.onBlurBound = () => this.keysDown.clear();

    window.addEventListener('keydown', this.onKeyDownBound, { passive: false });
    window.addEventListener('keyup', this.onKeyUpBound, { passive: true });
    window.addEventListener('blur', this.onBlurBound);
  }

  public setTouchOverride(override: Partial<CarControlInput> | null): void {
    this.touchOverride = override;
  }

  public getCarInput(): CarControlInput {
    const throttleKey =
      this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp') ? 1 : 0;
    const brakeKey =
      this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown') ? 1 : 0;
    const reverseKey =
      this.keysDown.has('KeyX') || this.keysDown.has('ShiftRight') ? 1 : 0;
    const leftKey =
      this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft') ? 1 : 0;
    const rightKey =
      this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight') ? 1 : 0;
    const handbrakeKey = this.keysDown.has('Space');

    const base: CarControlInput = {
      throttle: throttleKey,
      brake: brakeKey,
      reverse: reverseKey,
      steer: rightKey - leftKey,
      handbrake: handbrakeKey,
    };

    if (!this.touchOverride) {
      return base;
    }

    return {
      throttle: this.touchOverride.throttle ?? base.throttle,
      brake: this.touchOverride.brake ?? base.brake,
      reverse: this.touchOverride.reverse ?? base.reverse,
      steer: this.touchOverride.steer ?? base.steer,
      handbrake: this.touchOverride.handbrake ?? base.handbrake,
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (PREVENT_DEFAULT_CODES.has(e.code)) {
      e.preventDefault();
    }

    if (!e.repeat) {
      switch (e.code) {
        case 'KeyC':
          this.actions.onToggleCamera?.();
          break;
        case 'KeyR':
          this.actions.onResetCar?.();
          break;
        case 'KeyL':
          this.actions.onToggleHeadlights?.();
          break;
        case 'KeyT':
          this.actions.onCycleLighting?.();
          break;
        case 'KeyP':
          this.actions.onTogglePom?.();
          break;
        case 'Escape':
          this.actions.onToggleMenu?.();
          break;
        case 'Digit1':
          this.actions.onSelectStage?.('winter');
          break;
        case 'Digit2':
          this.actions.onSelectStage?.('desert');
          break;
        case 'Digit3':
          this.actions.onSelectStage?.('mud_forest');
          break;
      }
    }

    this.keysDown.add(e.code);
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keysDown.delete(e.code);
  }
}
