import type { RaceEntrant } from '../engine/RaceSession.ts';
import type { TrackFrame } from '../tracks/TrackTypes.ts';

interface MinimapBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}

const CANVAS_CSS_SIZE = 104;
const PADDING = 11;

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/**
 * Compact 2D Rally Minimap canvas rendering the closed spline stage,
 * Start/Finish line, next active checkpoint, and all 6 live rally cars.
 */
export class MinimapRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private frames: readonly TrackFrame[] = [];
  private checkpointCount = 8;
  private bounds: MinimapBounds | null = null;
  private dpr = 1;
  private frameSkip = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize();
  }

  public resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(CANVAS_CSS_SIZE * this.dpr);
    this.canvas.height = Math.round(CANVAS_CSS_SIZE * this.dpr);
    if (this.frames.length > 0) {
      this.recomputeBounds();
    }
  }

  public setTrack(frames: readonly TrackFrame[], checkpointCount: number): void {
    this.frames = frames;
    this.checkpointCount = checkpointCount;
    this.recomputeBounds();
  }

  public render(
    entrants: readonly RaceEntrant[],
    nextCheckpointIndex: number,
    force = false
  ): void {
    if (!this.ctx || !this.bounds || this.frames.length === 0) return;

    // Update at ~30Hz (every 2nd frame) for minimal mobile CPU cost
    this.frameSkip++;
    if (!force && this.frameSkip % 2 !== 0) return;

    const ctx = this.ctx;
    const b = this.bounds;
    const w = CANVAS_CSS_SIZE;
    const h = CANVAS_CSS_SIZE;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const toX = (wx: number) => b.offsetX + (wx - b.minX) * b.scale;
    const toY = (wz: number) => b.offsetY + (wz - b.minZ) * b.scale;

    // 1. Closed spline track outline (outer dark casing + crisp inner road ribbon)
    ctx.beginPath();
    const step = Math.max(1, Math.floor(this.frames.length / 120));
    for (let i = 0; i < this.frames.length; i += step) {
      const f = this.frames[i]!;
      const px = toX(f.x);
      const py = toY(f.z);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 6.5;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.stroke();

    ctx.lineWidth = 3.2;
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.stroke();

    // 2. Start/Finish marker bar at frame 0
    const f0 = this.frames[0]!;
    const sx = toX(f0.x);
    const sy = toY(f0.z);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(Math.atan2(f0.rz, f0.rx));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-4.5, -1.3, 9, 2.6);
    ctx.restore();

    // 3. Next active checkpoint dot
    const cpIdx = nextCheckpointIndex % this.checkpointCount;
    if (cpIdx > 0) {
      const fCp = this.frames[Math.floor((cpIdx / this.checkpointCount) * this.frames.length)]!;
      ctx.beginPath();
      ctx.arc(toX(fCp.x), toY(fCp.z), 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#10b981';
      ctx.fill();
    }

    // 4. Draw 5 AI rivals first as livery-colored dots
    for (const e of entrants) {
      if (e.profile.isPlayer) continue;
      const cx = toX(e.physics.state.x);
      const cy = toY(e.physics.state.z);

      ctx.beginPath();
      ctx.arc(cx, cy, 3.3, 0, Math.PI * 2);
      ctx.fillStyle = hexToCss(e.profile.livery.primaryColor);
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#0b1017';
      ctx.stroke();
    }

    // 5. Draw Player car on top as a bright amber directional chevron
    const player = entrants[0];
    if (player) {
      const px = toX(player.physics.state.x);
      const py = toY(player.physics.state.z);
      const fwdX = -Math.sin(player.physics.state.heading);
      const fwdZ = -Math.cos(player.physics.state.heading);
      const angle = Math.atan2(fwdZ, fwdX);

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(6.2, 0);
      ctx.lineTo(-4.2, -3.9);
      ctx.lineTo(-2.2, 0);
      ctx.lineTo(-4.2, 3.9);
      ctx.closePath();
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = '#0b1017';
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  private recomputeBounds(): void {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const f of this.frames) {
      if (f.x < minX) minX = f.x;
      if (f.x > maxX) maxX = f.x;
      if (f.z < minZ) minZ = f.z;
      if (f.z > maxZ) maxZ = f.z;
    }

    const spanX = Math.max(10, maxX - minX);
    const spanZ = Math.max(10, maxZ - minZ);
    const usable = CANVAS_CSS_SIZE - PADDING * 2;
    const scale = Math.min(usable / spanX, usable / spanZ);
    const offsetX = PADDING + (usable - spanX * scale) * 0.5;
    const offsetY = PADDING + (usable - spanZ * scale) * 0.5;

    this.bounds = { minX, maxX, minZ, maxZ, scale, offsetX, offsetY };
  }
}
