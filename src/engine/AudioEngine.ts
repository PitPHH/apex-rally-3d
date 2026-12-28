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

// Tiny valid 1-sample silent PCM WAV data URI to promote iOS Safari to media playback channel
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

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
  const gearFactor = state.gear > 0 ? 1 + (state.gear - 1) * 0.045 : 0.94;
  const load = clamp(throttleLoad, 0, 1);

  // WRC 4-cyl turbo boxer fundamental (56 Hz idle -> ~226 Hz redline)
  const baseFreqHz = (56 + rpmNorm * 164) * gearFactor;
  const subFreqHz = baseFreqHz * 0.504;

  // Timbre opens dramatically under throttle & high RPM (audible on small iPhone speakers)
  const filterCutoffHz = 340 + rpmNorm * 1850 + load * 780;
  const engineGain = 0.22 + rpmNorm * 0.22 + load * 0.14;

  // Turbo spool whine above mid-RPM under throttle (or straight-cut whine in Reverse gear!)
  const isReverse = state.gear < 0 && state.speedKmh > 2;
  const turboSpool = isReverse
    ? clamp(state.speedKmh / 24, 0.2, 1.0)
    : clamp((rpmNorm - 0.34) / 0.66, 0, 1) * (0.28 + load * 0.72);
  const turboFreqHz = isReverse
    ? 680 + state.speedKmh * 22
    : 1350 + rpmNorm * 2250;
  const turboGain = turboSpool * (isReverse ? 0.095 : 0.055);

  // Surface-specific tire skid / gravel / snow / mud spray band
  const avgRearSlip = (state.wheelSlip[2] + state.wheelSlip[3]) * 0.5;
  const speedScale = clamp(state.speedKmh / 32, 0, 1);
  const driftNorm = clamp(state.driftAngleDeg / 36, 0, 1);
  const hbBoost = state.handbrakeActive && state.speedKmh > 10 ? 0.6 : 0;
  const skidIntensity = clamp(
    Math.max(driftNorm * 0.9, avgRearSlip * 0.95, hbBoost) * speedScale,
    0,
    1
  );

  const surfId: SurfaceType = state.surface.id;
  let skidFreqHz = 1220;
  let skidQ = 1.4;
  if (surfId === 'snow' || surfId === 'ice') {
    skidFreqHz = 2300 + speedScale * 700;
    skidQ = 0.9;
  } else if (surfId === 'sand' || surfId === 'deep_sand') {
    skidFreqHz = 960 + speedScale * 380;
    skidQ = 0.85;
  } else if (surfId === 'mud' || surfId === 'puddle') {
    skidFreqHz = 680 + speedScale * 340;
    skidQ = 0.75;
  } else if (surfId === 'tarmac') {
    skidFreqHz = 1580 + driftNorm * 520;
    skidQ = 3.0;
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
    skidGain: skidIntensity * 0.28,
  };
}

function makeSoftClipCurve(amount = 22): Float32Array {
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
 * Hardened for iOS Safari & iPhone Speakers:
 * - Configures navigator.audioSession.type = 'playback' (iOS 17+) & plays silent WAV <audio>
 *   so audio plays clearly even when the iPhone hardware Silent/Ringer switch is enabled.
 * - Retries AudioContext resume on touchstart, touchend, pointerdown, click & keydown until running.
 * - Multi-harmonic boxer engine (fundamental + sub + 2x mid-range exhaust growl + formant peak)
 *   tuned for small smartphone speakers, plus reverse gearbox whine, turbo, drift noise & collisions.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineHarmonicOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private exhaustFormant: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;
  private skidFilter: BiquadFilterNode | null = null;
  private skidGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private iosUnlockAudioEl: HTMLAudioElement | null = null;

  private enabled = true;
  private paused = false;
  private graphBuilt = false;
  private iosChannelPrimed = false;
  private lastGear = 1;
  private lastCollisionMs = 0;

  private readonly unlockBound: () => void;
  private readonly visibilityBound: () => void;

  constructor(initialEnabled = true) {
    this.enabled = initialEnabled;
    this.unlockBound = this.unlock.bind(this);
    this.visibilityBound = this.onVisibilityChange.bind(this);

    if (typeof window !== 'undefined') {
      // iOS Safari requires user gesture on touchend/click/touchstart/pointerdown to move to 'running'
      window.addEventListener('touchstart', this.unlockBound, { passive: true, capture: true });
      window.addEventListener('touchend', this.unlockBound, { passive: true, capture: true });
      window.addEventListener('pointerdown', this.unlockBound, { passive: true, capture: true });
      window.addEventListener('click', this.unlockBound, { passive: true, capture: true });
      window.addEventListener('keydown', this.unlockBound, { passive: true, capture: true });
      document.addEventListener('visibilitychange', this.visibilityBound);
    }
  }

  public isUnlocked(): boolean {
    return this.graphBuilt && this.ctx?.state === 'running';
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) this.unlock();
    this.syncMasterGain();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused && this.ctx?.state === 'suspended') {
      void this.ctx.resume();
    }
    this.syncMasterGain();
  }

  /**
   * Unlocks Web Audio & promotes iOS Safari audio session to 'playback' inside user gestures.
   * Safe to call repeatedly — keeps trying until ctx.state === 'running'.
   */
  public unlock(): void {
    if (typeof window === 'undefined') return;

    // 1. iOS 17+ AudioSession API: allow game audio even when physical Silent/Ringer switch is on
    try {
      const navWithSession = navigator as unknown as { audioSession?: { type: string } };
      if (navWithSession.audioSession && navWithSession.audioSession.type !== 'playback') {
        navWithSession.audioSession.type = 'playback';
      }
    } catch {
      // Unsupported browser
    }

    // 2. iOS 15/16 fallback: prime HTML5 <audio> playback channel once on user gesture
    if (!this.iosChannelPrimed && typeof Audio !== 'undefined') {
      try {
        if (!this.iosUnlockAudioEl) {
          const el = new Audio(SILENT_WAV_DATA_URI);
          el.setAttribute('playsinline', 'true');
          el.volume = 0.01;
          this.iosUnlockAudioEl = el;
        }
        const playPromise = this.iosUnlockAudioEl.play();
        if (playPromise && typeof playPromise.then === 'function') {
          void playPromise
            .then(() => {
              this.iosChannelPrimed = true;
            })
            .catch(() => {
              // Retry on next gesture
            });
        } else {
          this.iosChannelPrimed = true;
        }
      } catch {
        // Ignore
      }
    }

    // 3. Create or resume Web AudioContext
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      const ctx = this.ctx;

      if (!this.graphBuilt) {
        this.buildSynthGraph(ctx);
        this.graphBuilt = true;
      }

      // Play 1-sample silent buffer to wake hardware output on Safari
      if (ctx.state !== 'running') {
        const silent = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = silent;
        src.connect(ctx.destination);
        src.start(0);
        void ctx.resume().then(() => {
          this.syncMasterGain();
        });
      }

      this.syncMasterGain();
    } catch {
      // Ignore restricted audio environments cleanly
    }
  }

  public update(state: CarPhysicsState, throttleLoad: number): void {
    if (!this.ctx || !this.graphBuilt || !this.enabled || this.paused) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const isRev = state.gear < 0 && state.speedKmh > 1.5;
    const effectiveLoad = isRev ? Math.max(throttleLoad, 0.55) : throttleLoad;
    const params = computeEngineAudioParams(state, effectiveLoad);

    this.engineOsc1?.frequency.setTargetAtTime(params.baseFreqHz, now, 0.03);
    this.engineOsc2?.frequency.setTargetAtTime(params.subFreqHz, now, 0.03);
    // 2x harmonic cuts clearly through small iPhone speakers!
    this.engineHarmonicOsc?.frequency.setTargetAtTime(params.baseFreqHz * 2.01, now, 0.03);
    this.engineFilter?.frequency.setTargetAtTime(params.filterCutoffHz, now, 0.035);
    this.exhaustFormant?.frequency.setTargetAtTime(
      310 + state.rpmNormalized * 680 + effectiveLoad * 180,
      now,
      0.04
    );
    this.engineGain?.gain.setTargetAtTime(params.engineGain, now, 0.04);

    this.turboOsc?.frequency.setTargetAtTime(params.turboFreqHz, now, 0.045);
    this.turboGain?.gain.setTargetAtTime(params.turboGain, now, 0.05);

    this.skidFilter?.frequency.setTargetAtTime(params.skidFreqHz, now, 0.045);
    this.skidFilter?.Q.setTargetAtTime(params.skidQ, now, 0.05);
    this.skidGain?.gain.setTargetAtTime(params.skidGain, now, 0.035);

    // Sequential rally gearbox upshift exhaust pop
    if (state.gear > this.lastGear && this.lastGear > 0 && state.speedKmh > 35) {
      this.triggerExhaustPop();
    }
    this.lastGear = state.gear;
  }

  public triggerCollision(intensity = 0.65): void {
    if (!this.ctx || !this.masterGain || !this.graphBuilt || !this.enabled || this.paused) return;
    if (this.ctx.state !== 'running') return;

    const nowMs = performance.now();
    if (nowMs - this.lastCollisionMs < 165) return;
    this.lastCollisionMs = nowMs;

    const strength = clamp(intensity, 0.15, 1.0);
    const now = this.ctx.currentTime;

    // 1. Punchy chassis thud (mid-bass 210 Hz -> 52 Hz so audible on iPhone speakers)
    const thudOsc = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thudOsc.type = 'triangle';
    thudOsc.frequency.setValueAtTime(210 * (0.85 + strength * 0.3), now);
    thudOsc.frequency.exponentialRampToValueAtTime(52, now + 0.16);
    thudGain.gain.setValueAtTime(0.45 * strength, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    thudOsc.connect(thudGain);
    thudGain.connect(this.masterGain);
    thudOsc.start(now);
    thudOsc.stop(now + 0.19);

    // 2. Gravel/body scrape crunch burst
    if (this.noiseBuffer) {
      const noiseSrc = this.ctx.createBufferSource();
      noiseSrc.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1050, now);
      bp.Q.setValueAtTime(1.0, now);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.32 * strength, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      noiseSrc.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      noiseSrc.start(now, Math.random() * 1.2, 0.15);
    }
  }

  public playCountdownTone(isGo: boolean): void {
    if (!this.ctx || !this.masterGain || !this.graphBuilt || !this.enabled) return;
    if (this.ctx.state !== 'running') {
      void this.ctx.resume();
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isGo ? 988 : 494, now);
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.36 : 0.18));
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (isGo ? 0.38 : 0.2));
  }

  public dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('touchstart', this.unlockBound, true);
      window.removeEventListener('touchend', this.unlockBound, true);
      window.removeEventListener('pointerdown', this.unlockBound, true);
      window.removeEventListener('click', this.unlockBound, true);
      window.removeEventListener('keydown', this.unlockBound, true);
      document.removeEventListener('visibilitychange', this.visibilityBound);
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private buildSynthGraph(ctx: AudioContext): void {
    // Master limiter keeps audio bold & clear on iPhone speakers without clipping
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 12;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.12;
    compressor.connect(ctx.destination);

    const master = ctx.createGain();
    master.gain.value = this.enabled && !this.paused ? 0.92 : 0;
    master.connect(compressor);
    this.masterGain = master;

    // 1. Multi-harmonic rally boxer engine (fundamental + sub + 2x mid-range growl + exhaust formant)
    const shaper = ctx.createWaveShaper();
    shaper.curve = makeSoftClipCurve(20) as Float32Array<ArrayBuffer>;
    shaper.oversample = '2x';

    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    engineFilter.Q.value = 2.0;

    // Resonant peaking filter around 350-950 Hz gives real WRC exhaust body on phone speakers
    const exhaustFormant = ctx.createBiquadFilter();
    exhaustFormant.type = 'peaking';
    exhaustFormant.frequency.value = 380;
    exhaustFormant.Q.value = 1.6;
    exhaustFormant.gain.value = 7.5;

    const engineGain = ctx.createGain();
    engineGain.gain.value = 0.22;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 58;

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 29.2;

    const oscHarm = ctx.createOscillator();
    oscHarm.type = 'sawtooth';
    oscHarm.frequency.value = 116.5;

    const subGain = ctx.createGain();
    subGain.gain.value = 0.7;

    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.52;

    osc1.connect(shaper);
    osc2.connect(subGain);
    subGain.connect(shaper);
    oscHarm.connect(harmGain);
    harmGain.connect(shaper);

    shaper.connect(engineFilter);
    engineFilter.connect(exhaustFormant);
    exhaustFormant.connect(engineGain);
    engineGain.connect(master);

    osc1.start();
    osc2.start();
    oscHarm.start();

    this.engineOsc1 = osc1;
    this.engineOsc2 = osc2;
    this.engineHarmonicOsc = oscHarm;
    this.engineFilter = engineFilter;
    this.exhaustFormant = exhaustFormant;
    this.engineGain = engineGain;

    // 2. Rally turbocharger / reverse straight-cut gearbox whine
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
    skidFilter.frequency.value = 1250;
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
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(520, now);
    bp.Q.setValueAtTime(0.9, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.5, 0.08);
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.enabled && !this.paused ? 0.92 : 0;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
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
