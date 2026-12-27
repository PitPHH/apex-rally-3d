import type { CarPhysicsState } from '../physics/RallyCarPhysics.ts';
import type { SurfaceType } from '../physics/SurfaceConfig.ts';

export interface EngineSynthParams {
  readonly baseFreqHz: number;
  readonly subFreqHz: number;
  readonly filterCutoffHz: number;
  readonly engineGain: number;
  readonly turboFreqHz: number;
  readonly turboGain: number;
  readonly skidFreqHz: number;
  readonly skidQ: number;
  readonly skidGain: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Pure deterministic synthesis parameter curve derived from car telemetry
 * (exported for automated unit testing of pitch/timbre/drift scaling).
 */
export function computeEngineAudioParams(
  state: Pick<
    CarPhysicsState,
    'rpm' | 'rpmNormalized' | 'gear' | 'speedKmh' | 'driftAngleDeg' | 'handbrakeActive' | 'wheelSlip' | 'surface'
  >,
  throttleLoad: number
): EngineSynthParams {
  const rpmNorm = clamp(state.rpmNormalized, 0, 1);
  const gearFactor = state.gear > 0 ? 1 + (state.gear - 1) * 0.045 : 0.92;
  const load = clamp(throttleLoad, 0, 1);

  // WRC 4-cyl turbo boxer fundamental (52 Hz idle -> ~215 Hz redline)
  const baseFreqHz = (52 + rpmNorm * 158) * gearFactor;
  const subFreqHz = baseFreqHz * 0.504; // Slight detune gives rich rally burble

  // Timbre opens dramatically under throttle & high RPM
  const filterCutoffHz = 260 + rpmNorm * 1350 + load * 620;
  const engineGain = 0.08 + rpmNorm * 0.11 + load * 0.07;

  // Subtle turbo spool whine above mid-RPM under throttle
  const turboSpool = clamp((rpmNorm - 0.36) / 0.64, 0, 1) * (0.25 + load * 0.75);
  const turboFreqHz = 1350 + rpmNorm * 2250;
  const turboGain = turboSpool * 0.028;

  // Surface-specific tire skid / gravel / snow / mud spray band
  const avgRearSlip = (state.wheelSlip[2] + state.wheelSlip[3]) * 0.5;
  const speedScale = clamp(state.speedKmh / 35, 0, 1);
  const driftNorm = clamp(state.driftAngleDeg / 38, 0, 1);
  const hbBoost = state.handbrakeActive && state.speedKmh > 10 ? 0.55 : 0;
  const skidIntensity = clamp(
    Math.max(driftNorm * 0.85, avgRearSlip * 0.9, hbBoost) * speedScale,
    0,
    1
  );

  const surfId: SurfaceType = state.surface.id;
  let skidFreqHz = 1150;
  let skidQ = 1.4;
  if (surfId === 'snow' || surfId === 'ice') {
    skidFreqHz = 2200 + speedScale * 700;
    skidQ = 0.9;
  } else if (surfId === 'sand' || surfId === 'deep_sand') {
    skidFreqHz = 920 + speedScale * 380;
    skidQ = 0.85;
  } else if (surfId === 'mud' || surfId === 'puddle') {
    skidFreqHz = 640 + speedScale * 340;
    skidQ = 0.75;
  } else if (surfId === 'tarmac') {
    skidFreqHz = 1520 + driftNorm * 520;
    skidQ = 3.2;
  }

  return {
    baseFreqHz,
    subFreqHz,
    filterCutoffHz,
    engineGain,
    turboFreqHz,
    turboGain,
    skidFreqHz,
    skidQ,
    skidGain: skidIntensity * 0.19,
  };
}

function makeSoftClipCurve(amount = 18): Float32Array {
  const samples = 256;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

/**
 * 100% Procedural Web Audio API Rally Sound Synthesizer (zero external MP3s).
 *
 * Features:
 * - iOS Safari Autoplay/Audio-Policy automatic unlock on first touch/click/key
 * - RPM & gear-reactive rally boxer engine + turbo whine + upshift exhaust pop
 * - Surface-matched drift/skid/gravel/snow/mud spray filtered noise
 * - Impact thud & scrape sound on wall/car collisions + start-countdown beeps
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;
  private skidFilter: BiquadFilterNode | null = null;
  private skidGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private enabled = true;
  private paused = false;
  private unlocked = false;
  private lastGear = 1;
  private lastCollisionMs = 0;

  private readonly unlockBound: () => void;
  private readonly visibilityBound: () => void;

  constructor(initialEnabled = true) {
    this.enabled = initialEnabled;
    this.unlockBound = this.unlock.bind(this);
    this.visibilityBound = this.onVisibilityChange.bind(this);

    if (typeof window !== 'undefined') {
      // iOS Safari requires AudioContext creation/resume inside a direct user gesture
      window.addEventListener('touchstart', this.unlockBound, { passive: true });
      window.addEventListener('pointerdown', this.unlockBound, { passive: true });
      window.addEventListener('keydown', this.unlockBound, { passive: true });
      document.addEventListener('visibilitychange', this.visibilityBound);
    }
  }

  public isUnlocked(): boolean {
    return this.unlocked;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.syncMasterGain();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.syncMasterGain();
  }

  /**
   * Unlocks Web Audio on the first user touch/pointer/key gesture (iOS Safari requirement).
   */
  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Play 1-sample silent buffer to unlock iOS Safari hardware audio session reliably
      const silent = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);

      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      this.buildSynthGraph(ctx);
      this.unlocked = true;
      this.syncMasterGain();

      window.removeEventListener('touchstart', this.unlockBound);
      window.removeEventListener('pointerdown', this.unlockBound);
      window.removeEventListener('keydown', this.unlockBound);
    } catch {
      // Ignore restricted audio environments cleanly
    }
  }

  public update(state: CarPhysicsState, throttleLoad: number): void {
    if (!this.ctx || !this.unlocked || !this.enabled || this.paused) return;

    const now = this.ctx.currentTime;
    const params = computeEngineAudioParams(state, throttleLoad);

    this.engineOsc1?.frequency.setTargetAtTime(params.baseFreqHz, now, 0.035);
    this.engineOsc2?.frequency.setTargetAtTime(params.subFreqHz, now, 0.035);
    this.engineFilter?.frequency.setTargetAtTime(params.filterCutoffHz, now, 0.04);
    this.engineGain?.gain.setTargetAtTime(params.engineGain, now, 0.045);

    this.turboOsc?.frequency.setTargetAtTime(params.turboFreqHz, now, 0.05);
    this.turboGain?.gain.setTargetAtTime(params.turboGain, now, 0.06);

    this.skidFilter?.frequency.setTargetAtTime(params.skidFreqHz, now, 0.05);
    this.skidFilter?.Q.setTargetAtTime(params.skidQ, now, 0.06);
    this.skidGain?.gain.setTargetAtTime(params.skidGain, now, 0.04);

    // Subtle sequential rally gearbox upshift exhaust pop
    if (state.gear > this.lastGear && state.speedKmh > 35) {
      this.triggerExhaustPop();
    }
    this.lastGear = state.gear;
  }

  public triggerCollision(intensity = 0.65): void {
    if (!this.ctx || !this.masterGain || !this.unlocked || !this.enabled || this.paused) return;

    const nowMs = performance.now();
    if (nowMs - this.lastCollisionMs < 165) return;
    this.lastCollisionMs = nowMs;

    const strength = clamp(intensity, 0.15, 1.0);
    const now = this.ctx.currentTime;

    // 1. Low chassis thud
    const thudOsc = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thudOsc.type = 'triangle';
    thudOsc.frequency.setValueAtTime(145 * (0.85 + strength * 0.3), now);
    thudOsc.frequency.exponentialRampToValueAtTime(38, now + 0.16);
    thudGain.gain.setValueAtTime(0.32 * strength, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    thudOsc.connect(thudGain);
    thudGain.connect(this.masterGain);
    thudOsc.start(now);
    thudOsc.stop(now + 0.19);

    // 2. Short gravel/body scrape crunch burst
    if (this.noiseBuffer) {
      const noiseSrc = this.ctx.createBufferSource();
      noiseSrc.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(780, now);
      bp.Q.setValueAtTime(1.1, now);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.22 * strength, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      noiseSrc.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      noiseSrc.start(now, Math.random() * 1.2, 0.15);
    }
  }

  public playCountdownTone(isGo: boolean): void {
    if (!this.ctx || !this.masterGain || !this.unlocked || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isGo ? 880 : 440, now);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.34 : 0.16));
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (isGo ? 0.36 : 0.18));
  }

  public dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('touchstart', this.unlockBound);
      window.removeEventListener('pointerdown', this.unlockBound);
      window.removeEventListener('keydown', this.unlockBound);
      document.removeEventListener('visibilitychange', this.visibilityBound);
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private buildSynthGraph(ctx: AudioContext): void {
    const master = ctx.createGain();
    master.gain.value = this.enabled ? 0.62 : 0;
    master.connect(ctx.destination);
    this.masterGain = master;

    // 1. Dual-oscillator rally engine through soft overdrive & dynamic lowpass filter
    const shaper = ctx.createWaveShaper();
    shaper.curve = makeSoftClipCurve(16) as Float32Array<ArrayBuffer>;
    shaper.oversample = '2x';

    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 320;
    engineFilter.Q.value = 2.4;

    const engineGain = ctx.createGain();
    engineGain.gain.value = 0.08;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 56;

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 28.2;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.85;

    osc1.connect(shaper);
    osc2.connect(subGain);
    subGain.connect(shaper);
    shaper.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(master);

    osc1.start();
    osc2.start();

    this.engineOsc1 = osc1;
    this.engineOsc2 = osc2;
    this.engineFilter = engineFilter;
    this.engineGain = engineGain;

    // 2. Subtle rally turbocharger whine
    const turboOsc = ctx.createOscillator();
    turboOsc.type = 'sine';
    turboOsc.frequency.value = 1400;
    const turboGain = ctx.createGain();
    turboGain.gain.value = 0;
    turboOsc.connect(turboGain);
    turboGain.connect(master);
    turboOsc.start();
    this.turboOsc = turboOsc;
    this.turboGain = turboGain;

    // 3. Looping white-noise buffer for surface-aware tire drift / snow / sand / mud spray
    const sampleRate = ctx.sampleRate;
    const bufferLen = sampleRate * 2;
    const noiseBuf = ctx.createBuffer(1, bufferLen, sampleRate);
    const channel = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufferLen; i++) {
      channel[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = noiseBuf;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    const skidFilter = ctx.createBiquadFilter();
    skidFilter.type = 'bandpass';
    skidFilter.frequency.value = 1200;
    skidFilter.Q.value = 1.2;

    const skidGain = ctx.createGain();
    skidGain.gain.value = 0;

    noiseSrc.connect(skidFilter);
    skidFilter.connect(skidGain);
    skidGain.connect(master);
    noiseSrc.start();

    this.skidFilter = skidFilter;
    this.skidGain = skidGain;
  }

  private triggerExhaustPop(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(340, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.5, 0.07);
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.enabled && !this.paused ? 0.62 : 0;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.05);
  }

  private onVisibilityChange(): void {
    if (!this.ctx) return;
    if (document.hidden) {
      void this.ctx.suspend();
    } else if (this.enabled) {
      void this.ctx.resume();
    }
  }
}
