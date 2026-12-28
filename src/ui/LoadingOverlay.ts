/**
 * Sleek translucent motorsport loading screen shown while GLB 3D models and
 * photographic 2K/1K PBR biome packs stream from public/assets/.
 */
export class LoadingOverlay {
  private readonly root: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly barFillEl: HTMLElement;
  private readonly pctEl: HTMLElement;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'loading-overlay';
    this.root.className = 'loading-overlay';
    this.root.innerHTML = `
      <div class="loading-card" role="status" aria-live="polite">
        <div class="loading-eyebrow">APEX RALLY 3D · STUDIO PBR ENGINE</div>
        <h2 class="loading-title">Strecke &amp; Fotografie-Assets werden geladen</h2>
        <div class="loading-bar-track">
          <div id="loading-bar-fill" class="loading-bar-fill"></div>
        </div>
        <div class="loading-meta">
          <span id="loading-status" class="loading-status">Initialisiere WebGL2…</span>
          <span id="loading-pct" class="loading-pct">0%</span>
        </div>
      </div>
    `;
    parent.appendChild(this.root);

    this.statusEl = this.root.querySelector('#loading-status')!;
    this.barFillEl = this.root.querySelector('#loading-bar-fill')!;
    this.pctEl = this.root.querySelector('#loading-pct')!;
  }

  public show(status = 'Lade Assets…', fraction = 0): void {
    this.root.classList.remove('is-hidden');
    this.setProgress(fraction, status);
  }

  public setProgress(fraction: number, status?: string): void {
    const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)));
    this.barFillEl.style.width = `${pct}%`;
    this.pctEl.textContent = `${pct}%`;
    if (status) {
      this.statusEl.textContent = status;
    }
  }

  public hide(): void {
    this.root.classList.add('is-hidden');
  }

  public dispose(): void {
    this.root.remove();
  }
}
