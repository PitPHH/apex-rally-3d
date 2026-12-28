import type { CameraMode } from '../engine/ChaseCamera.ts';
import type { LiveRaceSnapshot, RaceEntrant } from '../engine/RaceSession.ts';
import type { CarPhysicsState } from '../physics/RallyCarPhysics.ts';
import type { TrackFrame } from '../tracks/TrackTypes.ts';
import { formatTimeSec } from './MenuOverlay.ts';
import { MinimapRenderer } from './MinimapRenderer.ts';

export interface HudCallbacks {
  onPause: () => void;
  onReturnToMenu: () => void;
  onToggleCamera: () => void;
  onResetCar: () => void;
}

/**
 * Compact, translucent, safe-area-aware Rally HUD designed for iPhone landscape & desktop:
 * - Top-left: Position (e.g. 2/6), Lap (1/3), Stage timer, optional FPS readout
 * - Top-right: Quick buttons (Camera, Reset, Pause, Menu) + live 2D Minimap with all 6 cars
 * - Bottom-center (mobile) / bottom-right (desktop): Speed (km/h), Gear, RPM bar, Surface & Drift badge
 * - Portrait orientation overlay ("Bitte Gerät drehen") for iPhone portrait detection
 */
export class HudController {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;
  private readonly minimap: MinimapRenderer;

  private readonly fpsEl: HTMLElement;
  private readonly stageTitleEl: HTMLElement;
  private readonly posBadgeEl: HTMLElement;
  private readonly lapSummaryEl: HTMLElement;
  private readonly stageTimeEl: HTMLElement;
  private readonly countdownEl: HTMLElement;
  private readonly speedEl: HTMLElement;
  private readonly gearEl: HTMLElement;
  private readonly rpmFillEl: HTMLElement;
  private readonly surfaceLabelEl: HTMLElement;
  private readonly driftLabelEl: HTMLElement;
  private readonly cameraBtn: HTMLButtonElement;

  private lastSpeedText = '';
  private lastGearText = '';
  private lastSurfaceId = '';
  private lastLapSummary = '';
  private lastCountdownText = '';
  private goBannerTimer = 0;

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    this.root.innerHTML = `
      <header class="hud-top">
        <div class="hud-brand hud-compact-pill">
          <div class="hud-brand-row">
            <span id="hud-pos-badge" class="hud-pos-badge">5/6</span>
            <div class="hud-stage-meta">
              <h1 id="hud-stage-title">ALPENPASS EIS &amp; SCHNEE</h1>
              <div class="hud-lap-inline">
                <span id="hud-lap-summary" class="hud-lap-summary">Rd. 1/3</span>
                <span class="hud-sep" aria-hidden="true">·</span>
                <span id="hud-stage-time" class="hud-lap-time">00:00.00</span>
                <span id="hud-fps" class="hud-fps is-hidden">-- FPS</span>
              </div>
            </div>
          </div>
        </div>

        <div class="hud-top-right">
          <nav class="hud-toolbar" aria-label="Schnellsteuerung">
            <div class="hud-group" role="group" aria-label="Kamera, Reset, Pause und Hauptmenü">
              <button id="btn-camera-mode" class="hud-btn is-active" type="button" aria-label="Kamera wechseln">CAM</button>
              <button id="btn-reset-car" class="hud-btn" type="button" aria-label="Auto zurücksetzen">RESET</button>
              <button id="btn-pause-race" class="hud-btn hud-btn-pause" type="button" aria-label="Pause">&#10074;&#10074;</button>
              <button id="btn-main-menu" class="hud-btn hud-btn-menu" type="button" aria-label="Zum Hauptmenü">MENÜ</button>
            </div>
          </nav>

          <div class="hud-minimap-wrap" aria-label="Strecken-Minimap">
            <canvas id="hud-minimap" class="hud-minimap-canvas"></canvas>
          </div>
        </div>
      </header>

      <div id="hud-countdown" class="hud-countdown is-hidden" aria-live="assertive"></div>

      <div id="hud-orientation-banner" class="hud-orientation-overlay" role="status" aria-label="Querformat-Hinweis">
        <div class="rotate-card">
          <svg class="rotate-icon" viewBox="0 0 64 64" width="54" height="54" aria-hidden="true">
            <rect x="20" y="8" width="24" height="44" rx="5" fill="none" stroke="currentColor" stroke-width="3" />
            <circle cx="32" cy="45" r="2" fill="currentColor" />
            <path d="M50 22 A18 18 0 0 1 50 42" fill="none" stroke="#f59e0b" stroke-width="3" stroke-linecap="round" />
            <polyline points="46,38 50,43 55,39" fill="none" stroke="#f59e0b" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <h2>Bitte Gerät drehen</h2>
          <p>Halte dein iPhone im Querformat für Lenkung, Pedale und volles 3D-Cockpit.</p>
          <button id="btn-dismiss-orientation" class="cta-btn cta-secondary" type="button">Trotzdem fortfahren</button>
        </div>
      </div>

      <footer class="hud-bottom">
        <div class="hud-controls-hint" aria-label="Tastatursteuerung">
          <span class="hud-key-item"><kbd class="hud-key">WASD</kbd>/<kbd class="hud-key">↑↓←→</kbd> Fahren</span>
          <span class="hud-key-item"><kbd class="hud-key">X</kbd> Rückw.</span>
          <span class="hud-key-item"><kbd class="hud-key">Space</kbd> Drift</span>
          <span class="hud-key-item"><kbd class="hud-key">C</kbd> Kamera</span>
          <span class="hud-key-item"><kbd class="hud-key">R</kbd> Reset</span>
          <span class="hud-key-item"><kbd class="hud-key">ESC</kbd> Pause</span>
        </div>

        <section class="hud-telemetry" aria-label="Fahrzeugtelemetrie">
          <div class="hud-telemetry-top">
            <div class="hud-speed-block">
              <span id="hud-speed" class="hud-speed-value">0</span>
              <span class="hud-speed-unit">km/h</span>
            </div>
            <div id="hud-gear" class="hud-gear-badge" aria-label="Aktueller Gang">1</div>
          </div>
          <div class="hud-rpm-track" aria-hidden="true">
            <div id="hud-rpm-fill" class="hud-rpm-fill"></div>
          </div>
          <div class="hud-meta-row">
            <span id="hud-surface-pill" class="hud-surface-pill">SCHNEE</span>
            <span id="hud-drift-pill" class="hud-drift-pill">GRIP</span>
          </div>
        </section>
      </footer>
    `;

    this.fpsEl = this.query('#hud-fps');
    this.stageTitleEl = this.query('#hud-stage-title');
    this.posBadgeEl = this.query('#hud-pos-badge');
    this.lapSummaryEl = this.query('#hud-lap-summary');
    this.stageTimeEl = this.query('#hud-stage-time');
    this.countdownEl = this.query('#hud-countdown');
    this.speedEl = this.query('#hud-speed');
    this.gearEl = this.query('#hud-gear');
    this.rpmFillEl = this.query('#hud-rpm-fill');
    this.surfaceLabelEl = this.query('#hud-surface-pill');
    this.driftLabelEl = this.query('#hud-drift-pill');
    this.cameraBtn = this.query<HTMLButtonElement>('#btn-camera-mode');

    const minimapCanvas = this.query<HTMLCanvasElement>('#hud-minimap');
    this.minimap = new MinimapRenderer(minimapCanvas);

    const pauseBtn = this.query<HTMLButtonElement>('#btn-pause-race');
    pauseBtn.addEventListener('click', () => {
      pauseBtn.blur();
      this.callbacks.onPause();
    });

    const menuBtn = this.query<HTMLButtonElement>('#btn-main-menu');
    menuBtn.addEventListener('click', () => {
      menuBtn.blur();
      this.callbacks.onReturnToMenu();
    });

    this.cameraBtn.addEventListener('click', () => {
      this.cameraBtn.blur();
      this.callbacks.onToggleCamera();
    });

    const resetBtn = this.query<HTMLButtonElement>('#btn-reset-car');
    resetBtn.addEventListener('click', () => {
      resetBtn.blur();
      this.callbacks.onResetCar();
    });

    const dismissOrientationBtn = this.query<HTMLButtonElement>('#btn-dismiss-orientation');
    const orientationBanner = this.query('#hud-orientation-banner');
    dismissOrientationBtn.addEventListener('click', () => {
      orientationBanner.classList.add('is-dismissed');
    });
  }

  public setVisible(visible: boolean): void {
    this.root.style.opacity = visible ? '1' : '0';
    this.root.style.pointerEvents = visible ? '' : 'none';
  }

  public setShowFps(show: boolean): void {
    this.fpsEl.classList.toggle('is-hidden', !show);
  }

  public setFps(fps: number): void {
    this.fpsEl.textContent = `${fps} FPS`;
  }

  public setStageHeader(stageName: string, modeTag: string): void {
    this.stageTitleEl.textContent = `${stageName.toUpperCase()} · ${modeTag}`;
  }

  public setTrackMinimap(frames: readonly TrackFrame[], checkpointCount: number): void {
    this.minimap.setTrack(frames, checkpointCount);
  }

  public renderMinimap(
    entrants: readonly RaceEntrant[],
    nextCheckpointIndex: number,
    force = false
  ): void {
    this.minimap.render(entrants, nextCheckpointIndex, force);
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraBtn.textContent = mode === 'chase' ? 'CAM: 3P' : 'CAM: HAUBE';
  }

  /**
   * Updates race position, lap, stage timer, and 3-2-1-GO countdown.
   * Returns a countdown audio cue ('tick' | 'go' | null) whenever the visible digit changes.
   */
  public updateRaceSnapshot(
    snap: LiveRaceSnapshot,
    dt: number
  ): 'tick' | 'go' | null {
    this.posBadgeEl.textContent = `${snap.playerPosition}/6`;

    const summary = `Rd. ${snap.playerLap}/${snap.totalLaps}`;
    if (summary !== this.lastLapSummary) {
      this.lastLapSummary = summary;
      this.lapSummaryEl.textContent = summary;
    }
    this.stageTimeEl.textContent = formatTimeSec(snap.raceTimeSec);

    let audioCue: 'tick' | 'go' | null = null;

    if (snap.phase === 'countdown') {
      const n = Math.ceil(snap.countdownSec);
      const text = n > 0 ? String(n) : 'GO!';
      this.goBannerTimer = 0.85;
      if (text !== this.lastCountdownText) {
        this.lastCountdownText = text;
        this.countdownEl.textContent = text;
        this.countdownEl.className = 'hud-countdown';
        audioCue = n > 0 ? 'tick' : 'go';
      }
    } else if (snap.phase === 'racing' && this.goBannerTimer > 0) {
      this.goBannerTimer -= dt;
      if (this.lastCountdownText !== 'GO!') {
        this.lastCountdownText = 'GO!';
        this.countdownEl.textContent = 'GO!';
        this.countdownEl.className = 'hud-countdown is-go';
        audioCue = 'go';
      }
      if (this.goBannerTimer <= 0) {
        this.countdownEl.className = 'hud-countdown is-hidden';
        this.lastCountdownText = '';
      }
    } else if (this.lastCountdownText !== '') {
      this.countdownEl.className = 'hud-countdown is-hidden';
      this.lastCountdownText = '';
    }

    return audioCue;
  }

  public updateTelemetry(state: CarPhysicsState): void {
    const speedStr = String(Math.round(state.speedKmh));
    if (speedStr !== this.lastSpeedText) {
      this.lastSpeedText = speedStr;
      this.speedEl.textContent = speedStr;
    }

    const gearStr = state.gear < 0 ? 'R' : String(state.gear);
    if (gearStr !== this.lastGearText) {
      this.lastGearText = gearStr;
      this.gearEl.textContent = gearStr;
    }

    const rpmPct = Math.round(state.rpmNormalized * 100);
    this.rpmFillEl.style.width = `${rpmPct}%`;

    if (state.surface.id !== this.lastSurfaceId) {
      this.lastSurfaceId = state.surface.id;
      this.surfaceLabelEl.textContent = state.surface.label.toUpperCase();
      const isHazard =
        state.surface.id === 'ice' ||
        state.surface.id === 'deep_sand' ||
        state.surface.id === 'puddle';
      this.surfaceLabelEl.classList.toggle('is-hazard', isHazard);
    }

    if (state.wallContact) {
      this.driftLabelEl.textContent = 'RAND';
      this.driftLabelEl.className = 'hud-drift-pill is-handbrake';
    } else if (state.handbrakeActive && state.speedKmh > 12) {
      this.driftLabelEl.textContent = `DRIFT ${Math.round(state.driftAngleDeg)}°`;
      this.driftLabelEl.className = 'hud-drift-pill is-handbrake';
    } else if (state.isDrifting) {
      this.driftLabelEl.textContent = `DRIFT ${Math.round(state.driftAngleDeg)}°`;
      this.driftLabelEl.className = 'hud-drift-pill is-drifting';
    } else {
      this.driftLabelEl.textContent = 'GRIP';
      this.driftLabelEl.className = 'hud-drift-pill';
    }
  }

  private query<T extends HTMLElement = HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) {
      throw new Error(`Missing HUD element: ${selector}`);
    }
    return el;
  }
}
