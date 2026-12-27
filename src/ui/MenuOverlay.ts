import { CHAMPIONSHIP_STAGES, LAPS_PER_RACE } from '../engine/ChampionshipManager.ts';
import { GRAPHICS_PRESETS, type GraphicsQualityId } from '../engine/GraphicsConfig.ts';
import type {
  ChampionshipSaveState,
  ChampionshipStanding,
  StageDriverResult,
  UserSettings,
} from '../engine/StorageService.ts';
import { DIFFICULTY_PRESETS, type DifficultyId } from '../physics/DifficultyConfig.ts';
import { TRACK_DEFINITIONS } from '../tracks/TrackDefinitions.ts';
import type { BiomeId } from '../tracks/TrackTypes.ts';

export interface MenuCallbacks {
  onChangeDifficulty: (difficulty: DifficultyId) => void;
  onChangeGraphics: (quality: GraphicsQualityId) => void;
  onToggleTiltSteering: () => void;
  onToggleSound: () => void;
  onToggleFps: () => void;
  onStartChampionship: () => void;
  onResumeChampionship: () => void;
  onStartSingleRace: (biome: BiomeId) => void;
  onResumePausedRace: () => void;
  onContinueNextStage: () => void;
  onShowPodium: () => void;
  onRestartCurrentRace: () => void;
  onReturnToMenu: () => void;
}

export function formatTimeSec(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '--:--.--';
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const hundredths = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/**
 * Full-screen translucent motorsport UI overlay for:
 * 1. Main Menu (Difficulty Amateur/Profi, Championship Start/Resume, Single Race cards, Graphics/Audio/Gyro Settings)
 * 2. Clean Pause Dialog (Resume, Restart, Live Settings, Return to Menu)
 * 3. Post-Stage Results & Live Championship Standings (10-6-4-3-2-1 points)
 * 4. Final Championship Podium & Overall Winner Ceremony
 */
export class MenuOverlay {
  private readonly container: HTMLElement;
  private readonly callbacks: MenuCallbacks;
  private statusNotice = '';

  constructor(parent: HTMLElement, callbacks: MenuCallbacks) {
    this.callbacks = callbacks;
    this.container = document.createElement('div');
    this.container.id = 'menu-overlay';
    this.container.className = 'overlay-backdrop is-hidden';
    parent.appendChild(this.container);
  }

  public setStatusNotice(message: string): void {
    this.statusNotice = message;
    const noticeEl = this.container.querySelector('#settings-notice');
    if (noticeEl) {
      noticeEl.textContent = message;
      noticeEl.classList.toggle('is-hidden', message.length === 0);
    }
  }

  public hide(): void {
    this.container.classList.add('is-hidden');
    this.container.innerHTML = '';
    this.statusNotice = '';
  }

  public isVisible(): boolean {
    return !this.container.classList.contains('is-hidden');
  }

  public showMainMenu(params: {
    difficulty: DifficultyId;
    settings: UserSettings;
    activeChampionship: ChampionshipSaveState | null;
    bestLapByBiome: Partial<Record<BiomeId, number>>;
  }): void {
    const { difficulty, settings, activeChampionship, bestLapByBiome } = params;
    const canResume =
      activeChampionship !== null &&
      activeChampionship.stageIndex < CHAMPIONSHIP_STAGES.length;
    const nextStageLabel = canResume
      ? TRACK_DEFINITIONS[CHAMPIONSHIP_STAGES[activeChampionship.stageIndex]!]?.name ?? ''
      : '';

    const diffCfg = DIFFICULTY_PRESETS[difficulty];

    const stageCardsHtml = CHAMPIONSHIP_STAGES.map((biome, i) => {
      const def = TRACK_DEFINITIONS[biome];
      const bestLap = bestLapByBiome[biome] ?? null;
      return `
        <button class="stage-card stage-${biome}" type="button" data-single-biome="${biome}">
          <span class="stage-card-eyebrow">Etappe ${i + 1} · ${LAPS_PER_RACE} Runden</span>
          <strong class="stage-card-title">${def.name}</strong>
          <span class="stage-card-sub">${def.subtitle}</span>
          <span class="stage-card-best">Bestrunde: ${formatTimeSec(bestLap)}</span>
        </button>
      `;
    }).join('');

    this.container.innerHTML = `
      <div class="overlay-card menu-card" role="dialog" aria-modal="true" aria-label="Apex Rally 3D Hauptmenü">
        <div class="menu-header">
          <div>
            <span class="menu-eyebrow">WebGL2 · PBR + POM · iPhone &amp; Desktop</span>
            <h2 class="menu-title">APEX RALLY 3D</h2>
          </div>
          <div class="difficulty-switch" role="group" aria-label="Schwierigkeitsgrad">
            <button id="btn-diff-amateur" class="diff-btn ${difficulty === 'amateur' ? 'is-active' : ''}" type="button">Amateur</button>
            <button id="btn-diff-profi" class="diff-btn ${difficulty === 'profi' ? 'is-active' : ''}" type="button">Profi</button>
          </div>
        </div>

        <p class="difficulty-desc" id="menu-diff-desc">${diffCfg.description}</p>

        <section class="menu-section">
          <div class="menu-section-head">
            <h3>Meisterschaft (3 Etappen)</h3>
            <span class="menu-points-hint">Punkte: 10 · 6 · 4 · 3 · 2 · 1</span>
          </div>
          <div class="championship-actions">
            ${
              canResume
                ? `<button id="btn-resume-champ" class="cta-btn cta-primary" type="button">
                    Meisterschaft fortsetzen · Etappe ${activeChampionship.stageIndex + 1}/3 (${nextStageLabel})
                  </button>`
                : ''
            }
            <button id="btn-start-champ" class="cta-btn ${canResume ? 'cta-secondary' : 'cta-primary'}" type="button">
              ${canResume ? 'Neue Meisterschaft starten' : 'Meisterschaft starten (Schnee → Sand → Matsch)'}
            </button>
          </div>
        </section>

        <section class="menu-section">
          <div class="menu-section-head">
            <h3>Einzelrennen (Freie Streckenwahl)</h3>
            <span class="menu-points-hint">Gegen 5 KI-Gegner</span>
          </div>
          <div class="stage-grid">
            ${stageCardsHtml}
          </div>
        </section>

        ${this.renderSettingsSection(settings)}
      </div>
    `;

    this.container.classList.remove('is-hidden');

    this.container.querySelector('#btn-diff-amateur')?.addEventListener('click', () => {
      this.callbacks.onChangeDifficulty('amateur');
    });
    this.container.querySelector('#btn-diff-profi')?.addEventListener('click', () => {
      this.callbacks.onChangeDifficulty('profi');
    });
    this.container.querySelector('#btn-start-champ')?.addEventListener('click', () => {
      this.callbacks.onStartChampionship();
    });
    this.container.querySelector('#btn-resume-champ')?.addEventListener('click', () => {
      this.callbacks.onResumeChampionship();
    });

    this.container.querySelectorAll<HTMLButtonElement>('[data-single-biome]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const biome = btn.dataset.singleBiome as BiomeId;
        this.callbacks.onStartSingleRace(biome);
      });
    });

    this.bindSettingsHandlers();
  }

  public showPauseDialog(params: {
    stageName: string;
    modeTag: string;
    lap: number;
    totalLaps: number;
    position: number;
    settings: UserSettings;
  }): void {
    const { stageName, modeTag, lap, totalLaps, position, settings } = params;

    this.container.innerHTML = `
      <div class="overlay-card pause-card" role="dialog" aria-modal="true" aria-label="Rennen pausiert">
        <div class="results-header">
          <div>
            <span class="menu-eyebrow">${modeTag} · Pause</span>
            <h2 class="menu-title">${stageName}</h2>
          </div>
          <span class="finish-pos-badge">POS ${position}/6 · RD. ${lap}/${totalLaps}</span>
        </div>

        ${this.renderSettingsSection(settings)}

        <div class="overlay-actions">
          <button id="btn-pause-resume" class="cta-btn cta-primary" type="button">Weiterfahren</button>
          <button id="btn-pause-restart" class="cta-btn cta-secondary" type="button">Neu starten</button>
          <button id="btn-pause-menu" class="cta-btn cta-secondary" type="button">Hauptmenü</button>
        </div>
      </div>
    `;

    this.container.classList.remove('is-hidden');

    this.container.querySelector('#btn-pause-resume')?.addEventListener('click', () => {
      this.callbacks.onResumePausedRace();
    });
    this.container.querySelector('#btn-pause-restart')?.addEventListener('click', () => {
      this.callbacks.onRestartCurrentRace();
    });
    this.container.querySelector('#btn-pause-menu')?.addEventListener('click', () => {
      this.callbacks.onReturnToMenu();
    });

    this.bindSettingsHandlers();
  }

  public showStageResults(params: {
    mode: 'championship' | 'single';
    biome: BiomeId;
    stageNumber: number;
    results: readonly StageDriverResult[];
    standings: readonly ChampionshipStanding[] | null;
    isChampionshipComplete: boolean;
    newBestLap: boolean;
  }): void {
    const { mode, biome, stageNumber, results, standings, isChampionshipComplete, newBestLap } = params;
    const def = TRACK_DEFINITIONS[biome];
    const playerResult = results.find((r) => r.isPlayer);

    const resultsRows = results
      .map(
        (r) => `
          <tr class="${r.isPlayer ? 'is-player-row' : ''}">
            <td class="col-pos">${r.position}.</td>
            <td class="col-num">#${r.numberText}</td>
            <td class="col-name">${r.name}</td>
            <td class="col-time">${formatTimeSec(r.totalTimeSec)}</td>
            <td class="col-time">${formatTimeSec(r.bestLapSec)}</td>
            <td class="col-pts">+${r.pointsEarned}</td>
          </tr>
        `
      )
      .join('');

    const standingsSection =
      mode === 'championship' && standings
        ? `
          <div class="results-panel">
            <h3>Meisterschafts-Gesamttabelle</h3>
            <table class="rally-table">
              <thead>
                <tr>
                  <th>Pl.</th>
                  <th>Nr.</th>
                  <th>Fahrer</th>
                  <th>Siege</th>
                  <th class="col-pts">Punkte</th>
                </tr>
              </thead>
              <tbody>
                ${standings
                  .map(
                    (s, idx) => `
                      <tr class="${s.isPlayer ? 'is-player-row' : ''}">
                        <td class="col-pos">${idx + 1}.</td>
                        <td class="col-num">#${s.numberText}</td>
                        <td class="col-name">${s.name}</td>
                        <td class="col-num">${s.wins}</td>
                        <td class="col-pts"><strong>${s.points}</strong></td>
                      </tr>
                    `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `
        : '';

    const primaryActionHtml =
      mode === 'championship'
        ? isChampionshipComplete
          ? `<button id="btn-to-podium" class="cta-btn cta-primary" type="button">Zur Siegerehrung &amp; Podium</button>`
          : `<button id="btn-next-stage" class="cta-btn cta-primary" type="button">Nächste Etappe starten (${stageNumber + 1}/3)</button>`
        : `<button id="btn-restart-single" class="cta-btn cta-primary" type="button">Erneut fahren</button>`;

    this.container.innerHTML = `
      <div class="overlay-card results-card" role="dialog" aria-modal="true" aria-label="Rennergebnis">
        <div class="results-header">
          <div>
            <span class="menu-eyebrow">${
              mode === 'championship' ? `Meisterschaft · Etappe ${stageNumber}/3` : 'Einzelrennen'
            }</span>
            <h2 class="menu-title">${def.name}</h2>
          </div>
          <div class="finish-badge-wrap">
            ${newBestLap ? '<span class="record-badge">NEUE BESTRUNDE</span>' : ''}
            <span class="finish-pos-badge">PLATZ ${playerResult?.position ?? '-'}</span>
          </div>
        </div>

        <div class="results-columns ${mode === 'championship' ? 'has-standings' : ''}">
          <div class="results-panel">
            <h3>Etappen-Ergebnis (${LAPS_PER_RACE} Runden)</h3>
            <table class="rally-table">
              <thead>
                <tr>
                  <th>Pl.</th>
                  <th>Nr.</th>
                  <th>Fahrer</th>
                  <th>Gesamt</th>
                  <th>Beste Rd.</th>
                  <th class="col-pts">Pkt.</th>
                </tr>
              </thead>
              <tbody>${resultsRows}</tbody>
            </table>
          </div>
          ${standingsSection}
        </div>

        <div class="overlay-actions">
          ${primaryActionHtml}
          <button id="btn-results-menu" class="cta-btn cta-secondary" type="button">Hauptmenü</button>
        </div>
      </div>
    `;

    this.container.classList.remove('is-hidden');

    this.container.querySelector('#btn-next-stage')?.addEventListener('click', () => {
      this.callbacks.onContinueNextStage();
    });
    this.container.querySelector('#btn-to-podium')?.addEventListener('click', () => {
      this.callbacks.onShowPodium();
    });
    this.container.querySelector('#btn-restart-single')?.addEventListener('click', () => {
      this.callbacks.onRestartCurrentRace();
    });
    this.container.querySelector('#btn-results-menu')?.addEventListener('click', () => {
      this.callbacks.onReturnToMenu();
    });
  }

  public showChampionshipPodium(
    standings: readonly ChampionshipStanding[],
    difficulty: DifficultyId
  ): void {
    const first = standings[0];
    const second = standings[1];
    const third = standings[2];
    const playerRank = standings.findIndex((s) => s.isPlayer) + 1;

    const podiumCard = (
      entry: ChampionshipStanding | undefined,
      place: 1 | 2 | 3,
      label: string
    ) => {
      if (!entry) return '';
      return `
        <div class="podium-step podium-place-${place} ${entry.isPlayer ? 'is-player' : ''}">
          <span class="podium-medal">${label}</span>
          <span class="podium-stripe" style="background:${hexToCss(entry.accentColor)}"></span>
          <strong class="podium-name">${entry.name}</strong>
          <span class="podium-meta">#${entry.numberText} · ${entry.points} Pkt.</span>
        </div>
      `;
    };

    const fullRows = standings
      .map(
        (s, idx) => `
          <tr class="${s.isPlayer ? 'is-player-row' : ''}">
            <td class="col-pos">${idx + 1}.</td>
            <td class="col-num">#${s.numberText}</td>
            <td class="col-name">${s.name}</td>
            <td class="col-num">${s.stagePoints[0] ?? 0}</td>
            <td class="col-num">${s.stagePoints[1] ?? 0}</td>
            <td class="col-num">${s.stagePoints[2] ?? 0}</td>
            <td class="col-pts"><strong>${s.points}</strong></td>
          </tr>
        `
      )
      .join('');

    this.container.innerHTML = `
      <div class="overlay-card podium-card" role="dialog" aria-modal="true" aria-label="Meisterschafts-Siegerehrung">
        <div class="results-header">
          <div>
            <span class="menu-eyebrow">Meisterschaft abgeschlossen · ${DIFFICULTY_PRESETS[difficulty].label}</span>
            <h2 class="menu-title">${
              first?.isPlayer
                ? 'GESAMTSIEGER DER RALLY-MEISTERSCHAFT!'
                : `GESAMTSIEGER: ${first?.name ?? ''}`
            }</h2>
          </div>
          <span class="finish-pos-badge">DEIN PLATZ: ${playerRank}.</span>
        </div>

        <div class="podium-stage">
          ${podiumCard(second, 2, '2. PLATZ')}
          ${podiumCard(first, 1, '1. PLATZ · CHAMPION')}
          ${podiumCard(third, 3, '3. PLATZ')}
        </div>

        <div class="results-panel">
          <h3>Endstand aller 3 Etappen</h3>
          <table class="rally-table">
            <thead>
              <tr>
                <th>Pl.</th>
                <th>Nr.</th>
                <th>Fahrer</th>
                <th>Schnee</th>
                <th>Sand</th>
                <th>Matsch</th>
                <th class="col-pts">Gesamt</th>
              </tr>
            </thead>
            <tbody>${fullRows}</tbody>
          </table>
        </div>

        <div class="overlay-actions">
          <button id="btn-new-champ-podium" class="cta-btn cta-primary" type="button">Neue Meisterschaft</button>
          <button id="btn-podium-menu" class="cta-btn cta-secondary" type="button">Hauptmenü</button>
        </div>
      </div>
    `;

    this.container.classList.remove('is-hidden');

    this.container.querySelector('#btn-new-champ-podium')?.addEventListener('click', () => {
      this.callbacks.onStartChampionship();
    });
    this.container.querySelector('#btn-podium-menu')?.addEventListener('click', () => {
      this.callbacks.onReturnToMenu();
    });
  }

  private renderSettingsSection(settings: UserSettings): string {
    const gfxDesc = GRAPHICS_PRESETS[settings.graphicsQuality].description;
    return `
      <section class="menu-section settings-box">
        <div class="menu-section-head">
          <h3>Einstellungen (Grafik · Steuerung · Audio)</h3>
          <span class="menu-points-hint">${gfxDesc}</span>
        </div>
        <div class="settings-grid">
          <div class="setting-item">
            <span class="setting-label">Grafik</span>
            <div class="setting-pills" role="group" aria-label="Grafikqualität">
              <button id="btn-gfx-high" class="pill-btn ${settings.graphicsQuality === 'high' ? 'is-active' : ''}" type="button">Hoch</button>
              <button id="btn-gfx-ultra" class="pill-btn ${settings.graphicsQuality === 'ultra' ? 'is-active' : ''}" type="button">Ultra</button>
            </div>
          </div>

          <div class="setting-item">
            <span class="setting-label">Lenkung (iPhone)</span>
            <button id="btn-toggle-tilt" class="pill-btn ${settings.tiltSteering ? 'is-active' : ''}" type="button">
              ${settings.tiltSteering ? 'Neigung (Gyro)' : 'Touch-Tasten'}
            </button>
          </div>

          <div class="setting-item">
            <span class="setting-label">Sound</span>
            <button id="btn-toggle-sound" class="pill-btn ${settings.soundEnabled ? 'is-active' : ''}" type="button">
              ${settings.soundEnabled ? 'An' : 'Aus'}
            </button>
          </div>

          <div class="setting-item">
            <span class="setting-label">FPS-Anzeige</span>
            <button id="btn-toggle-fps" class="pill-btn ${settings.showFps ? 'is-active' : ''}" type="button">
              ${settings.showFps ? 'An' : 'Aus'}
            </button>
          </div>
        </div>
        <p id="settings-notice" class="settings-notice ${this.statusNotice ? '' : 'is-hidden'}">${this.statusNotice}</p>
      </section>
    `;
  }

  private bindSettingsHandlers(): void {
    this.container.querySelector('#btn-gfx-high')?.addEventListener('click', () => {
      this.callbacks.onChangeGraphics('high');
    });
    this.container.querySelector('#btn-gfx-ultra')?.addEventListener('click', () => {
      this.callbacks.onChangeGraphics('ultra');
    });
    this.container.querySelector('#btn-toggle-tilt')?.addEventListener('click', () => {
      this.callbacks.onToggleTiltSteering();
    });
    this.container.querySelector('#btn-toggle-sound')?.addEventListener('click', () => {
      this.callbacks.onToggleSound();
    });
    this.container.querySelector('#btn-toggle-fps')?.addEventListener('click', () => {
      this.callbacks.onToggleFps();
    });
  }
}
