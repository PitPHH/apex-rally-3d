import type { PbrTextureSurface } from '../physics/SurfaceConfig.ts';

export type TextureResolution = 1024 | 2048;

export interface RawPbrBuffers {
  readonly surface: PbrTextureSurface;
  readonly size: number;
  /** RGBA8 sRGB diffuse/albedo map */
  readonly albedo: Uint8Array;
  /** RGBA8 linear tangent-space normal map (OpenGL +Y up) */
  readonly normal: Uint8Array;
  /** RGBA8 linear roughness map (stored in G/RGB channels) */
  readonly roughness: Uint8Array;
  /** RGBA8 linear height map (0 = deepest trough/rut, 255 = highest crest) */
  readonly height: Uint8Array;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Deterministic integer 2D hash returning 0..1 with exact periodic wrap-around.
 * Uses fast bitmasking for power-of-two periods (guarantees 100% seamless tiling).
 */
function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const mask = period - 1;
  const isPot = (period & mask) === 0;
  const px = isPot ? ix & mask : ((ix % period) + period) % period;
  const py = isPot ? iy & mask : ((iy % period) + period) % period;
  let h = (px * 374761393 + py * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) * 2.3283064365386963e-10;
}

/**
 * Tileable 2D value noise with Hermite C1 smoothing over integer frequency `period`.
 */
function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = x | 0;
  const y0 = y | 0;
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const mask = period - 1;
  const isPot = (period & mask) === 0;
  const x1 = isPot ? (x0 + 1) & mask : (x0 + 1) % period;
  const y1 = isPot ? (y0 + 1) & mask : (y0 + 1) % period;
  const rx0 = isPot ? x0 & mask : ((x0 % period) + period) % period;
  const ry0 = isPot ? y0 & mask : ((y0 % period) + period) % period;

  const s = seed * 1442695041;
  let h00 = (rx0 * 374761393 + ry0 * 668265263 + s) | 0;
  h00 = ((h00 ^ (h00 >>> 13)) * 1274126177) | 0;
  const n00 = ((h00 ^ (h00 >>> 16)) >>> 0) * 2.3283064365386963e-10;

  let h10 = (x1 * 374761393 + ry0 * 668265263 + s) | 0;
  h10 = ((h10 ^ (h10 >>> 13)) * 1274126177) | 0;
  const n10 = ((h10 ^ (h10 >>> 16)) >>> 0) * 2.3283064365386963e-10;

  let h01 = (rx0 * 374761393 + y1 * 668265263 + s) | 0;
  h01 = ((h01 ^ (h01 >>> 13)) * 1274126177) | 0;
  const n01 = ((h01 ^ (h01 >>> 16)) >>> 0) * 2.3283064365386963e-10;

  let h11 = (x1 * 374761393 + y1 * 668265263 + s) | 0;
  h11 = ((h11 ^ (h11 >>> 13)) * 1274126177) | 0;
  const n11 = ((h11 ^ (h11 >>> 16)) >>> 0) * 2.3283064365386963e-10;

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

/**
 * Tileable fractal Brownian motion (multi-octave periodic noise).
 */
function periodicFbm(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number,
  persistence = 0.5
): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let freq = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += periodicNoise(u, v, freq, seed + i * 31) * amp;
    norm += amp;
    amp *= persistence;
    freq *= 2;
  }
  return sum / norm;
}

/**
 * Tileable cellular pebble/stone pattern (distance to nearest jittered cell center).
 */
function periodicWorley(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = x | 0;
  const iy = y | 0;
  let minDistSq = 4.0;

  for (let dy = -1; dy <= 1; dy++) {
    const cy = iy + dy;
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const jx = hash2Periodic(cx, cy, period, seed) * 0.78 + 0.11;
      const jy = hash2Periodic(cx, cy, period, seed + 17) * 0.78 + 0.11;
      const ddx = cx + jx - x;
      const ddy = cy + jy - y;
      const d2 = ddx * ddx + ddy * ddy;
      if (d2 < minDistSq) minDistSq = d2;
    }
  }
  return Math.sqrt(minDistSq);
}

/**
 * Generates dual parallel rally tire ruts along the V axis with subtle organic wobble.
 */
function sampleTireRuts(
  u: number,
  v: number,
  wobble: number
): { rut: number; shoulder: number; tread: number } {
  const uw = u + wobble < 0 ? u + wobble + 1 : u + wobble >= 1 ? u + wobble - 1 : u + wobble;

  const dlRaw = Math.abs(uw - 0.27);
  const drRaw = Math.abs(uw - 0.73);
  const distLeft = dlRaw < 0.5 ? dlRaw : 1 - dlRaw;
  const distRight = drRaw < 0.5 ? drRaw : 1 - drRaw;
  const d = distLeft < distRight ? distLeft : distRight;

  const rut = 1 - smoothstep(0.025, 0.115, d);
  const shoulder =
    smoothstep(0.085, 0.13, d) * (1 - smoothstep(0.13, 0.20, d));

  const chevronPhase = (v * 28 + d * 18) * 6.283185307179586;
  const tread = (0.5 + 0.5 * Math.sin(chevronPhase)) * rut;

  return { rut, shoulder, tread };
}

/**
 * Generates a complete seamless PBR texture buffer set (Albedo, Normal, Roughness, Height)
 * in pure typed arrays (100% deterministic, works both in Browser and Node 22 tests).
 */
export function generateRawPbrBuffers(
  surface: PbrTextureSurface,
  size: TextureResolution | number
): RawPbrBuffers {
  const pixelCount = size * size;
  const heightField = new Float32Array(pixelCount);
  const albedo = new Uint8Array(pixelCount * 4);
  const normal = new Uint8Array(pixelCount * 4);
  const roughness = new Uint8Array(pixelCount * 4);
  const height = new Uint8Array(pixelCount * 4);

  const invSize = 1 / size;

  // Pre-select tire-rut wobble amplitude & seed once per surface
  const rutWobbleAmp =
    surface === 'gravel'
      ? 0.035
      : surface === 'tarmac'
        ? 0.012
        : surface === 'snow'
          ? 0.04
          : surface === 'sand'
            ? 0.045
            : 0.055;
  const rutWobbleSeed =
    surface === 'gravel'
      ? 201
      : surface === 'tarmac'
        ? 409
        : surface === 'snow'
          ? 601
          : surface === 'sand'
            ? 797
            : 1009;

  // Step 1: Synthesize height, albedo, and roughness per pixel
  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const rowOffset = y * size;
    const rowWobble = (periodicNoise(0.25, v, 2, rutWobbleSeed) - 0.5) * rutWobbleAmp;

    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = rowOffset + x;
      const rgbaIdx = idx * 4;

      let h = 0.5;
      let r = 0.5;
      let g = 0.5;
      let b = 0.5;
      let rough = 0.85;

      if (surface === 'gravel') {
        const macro = periodicFbm(u, v, 4, 4, 11, 0.52);
        const stonesCoarse = clamp01(1.0 - periodicWorley(u, v, 16, 41) * 1.45);
        const stonesFine = clamp01(1.0 - periodicWorley(u, v, 32, 73) * 1.55);
        const grit = periodicNoise(u, v, 128, 101);
        const { rut, shoulder, tread } = sampleTireRuts(u, v, rowWobble);

        // Raised loose gravel stones, compacted ruts, pushed-out gravel berms
        h =
          0.48 +
          (macro - 0.5) * 0.26 +
          stonesCoarse * 0.22 +
          stonesFine * 0.12 +
          (grit - 0.5) * 0.08 -
          rut * 0.28 +
          shoulder * 0.14 -
          tread * 0.035;
        h = clamp01(h);

        // Earthy Alpine ochre/slate gravel palette
        const stoneTint = smoothstep(0.35, 0.82, stonesCoarse);
        r = lerp(0.49, 0.64, macro) + stoneTint * 0.11 + (grit - 0.5) * 0.06;
        g = lerp(0.39, 0.51, macro) + stoneTint * 0.09 + (grit - 0.5) * 0.05;
        b = lerp(0.28, 0.37, macro) + stoneTint * 0.08 + (grit - 0.5) * 0.04;

        // Slightly darker compacted moist soil inside tire tracks
        const darken = 1 - rut * 0.2;
        r *= darken;
        g *= darken;
        b *= darken;

        rough = clamp01(0.88 - stoneTint * 0.14 + rut * 0.05 + (grit - 0.5) * 0.08);
      } else if (surface === 'tarmac') {
        const macro = periodicFbm(u, v, 4, 3, 301, 0.5);
        const aggregate = periodicNoise(u, v, 64, 331);
        const microGrain = periodicNoise(u, v, 128, 367);
        const crackField = Math.abs(periodicFbm(u, v, 8, 3, 397, 0.55) - 0.5);
        const crack = 1 - smoothstep(0.008, 0.026, crackField);
        const { rut } = sampleTireRuts(u, v, rowWobble);

        h =
          0.56 +
          (macro - 0.5) * 0.12 +
          (aggregate - 0.5) * 0.16 +
          (microGrain - 0.5) * 0.08 -
          crack * 0.34 -
          rut * 0.06;
        h = clamp01(h);

        // Asphalt dark charcoal with mineral aggregate speckles & dark rubber polish tracks
        const speckle = smoothstep(0.68, 0.92, aggregate) * 0.09;
        const base = lerp(0.16, 0.23, macro) + speckle + (microGrain - 0.5) * 0.03;
        const rubberDark = 1 - rut * 0.16;
        const crackDark = 1 - crack * 0.55;
        r = base * rubberDark * crackDark;
        g = (base + 0.006) * rubberDark * crackDark;
        b = (base + 0.015) * rubberDark * crackDark;

        // Slightly smoother polished tire lines & glossy tar cracks
        rough = clamp01(0.76 - rut * 0.18 - crack * 0.28 + (aggregate - 0.5) * 0.14);
      } else if (surface === 'snow') {
        const drift = periodicFbm(u, v, 4, 4, 503, 0.52);
        // Wind-blown sastrugi snow ripples (angled across the stage)
        const windCoord = (u * 3 + v * 5) * 6.283185307179586 + drift * 3.8;
        const ripple = 0.5 + 0.5 * Math.sin(windCoord);
        const sparkle = periodicNoise(u, v, 128, 541);
        const icePatch = smoothstep(0.56, 0.72, periodicFbm(u, v, 4, 3, 577, 0.5));
        const { rut, shoulder, tread } = sampleTireRuts(u, v, rowWobble);

        // Deep carved snow ruts + pushed-up snow banks + smooth glazed ice patches
        h =
          0.54 +
          (drift - 0.5) * 0.28 +
          (ripple - 0.5) * 0.14 * (1 - icePatch * 0.75) -
          rut * 0.38 +
          shoulder * 0.22 -
          tread * 0.06;
        h = clamp01(h);

        // Crisp Nordic snow with cool blue shadows in ruts & translucent ice glaze
        const snowR = lerp(0.82, 0.96, drift * 0.6 + ripple * 0.4);
        const snowG = lerp(0.87, 0.98, drift * 0.6 + ripple * 0.4);
        const snowB = lerp(0.93, 1.0, drift * 0.5 + ripple * 0.5);

        // Ice patches shift to cool glacier cyan-blue
        r = lerp(snowR, 0.64, icePatch * 0.75);
        g = lerp(snowG, 0.79, icePatch * 0.65);
        b = lerp(snowB, 0.92, icePatch * 0.45);

        // Ambient blue tint inside deep tracks
        r *= 1 - rut * 0.16;
        g *= 1 - rut * 0.1;
        b *= 1 - rut * 0.04;

        // Powder snow is rough (0.86), compacted rut ice & ice patches are mirror-slick (0.14)
        const glazed = clamp01(Math.max(icePatch, rut * 0.72));
        rough = clamp01(lerp(0.88, 0.14, glazed) + (sparkle - 0.5) * 0.08);
      } else if (surface === 'sand') {
        const dune = periodicFbm(u, v, 4, 3, 701, 0.5);
        const warp = periodicFbm(u, v, 4, 3, 733, 0.5) * 2.4;
        // Sharp asymmetric desert wind ripples (classic sawtooth-like dune crest!)
        const phase = ((v * 10 + u * 2 + warp * 0.25) % 1 + 1) % 1;
        const sandWave = Math.pow(Math.sin(phase * Math.PI), 0.75);
        const quartz = periodicNoise(u, v, 128, 761);
        const { rut, shoulder, tread } = sampleTireRuts(u, v, rowWobble);

        // Deep sand waves interrupted by wide carved rally tire trenches
        h =
          0.46 +
          (dune - 0.5) * 0.24 +
          (sandWave - 0.5) * 0.34 * (1 - rut * 0.85) +
          (quartz - 0.5) * 0.04 -
          rut * 0.34 +
          shoulder * 0.2 -
          tread * 0.055;
        h = clamp01(h);

        // Warm Sahara golden-amber desert sand (darker moist-looking troughs)
        const crestLight = sandWave * 0.12 + dune * 0.08;
        r = clamp01(0.76 + crestLight + (quartz - 0.5) * 0.04 - rut * 0.12);
        g = clamp01(0.58 + crestLight * 0.86 + (quartz - 0.5) * 0.035 - rut * 0.11);
        b = clamp01(0.35 + crestLight * 0.62 + (quartz - 0.5) * 0.03 - rut * 0.08);

        // Dry sand is matte (0.86..0.95) with subtle quartz micro-glint
        rough = clamp01(0.91 - smoothstep(0.88, 0.99, quartz) * 0.22 - rut * 0.04);
      } else {
        // 'mud' (Nasser Matsch): deep squelchy tire ruts + glossy pooled puddles + organic clods
        const macro = periodicFbm(u, v, 4, 4, 907, 0.54);
        const clods = clamp01(1.0 - periodicWorley(u, v, 16, 941) * 1.35);
        const micro = periodicNoise(u, v, 64, 977);
        const { rut, shoulder, tread } = sampleTireRuts(u, v, rowWobble);

        const rawH =
          0.52 +
          (macro - 0.5) * 0.34 +
          clods * 0.18 +
          (micro - 0.5) * 0.07 -
          rut * 0.44 +
          shoulder * 0.26 -
          tread * 0.05;

        // Water table puddles flatten lowest mud ruts & hollows into mirror-smooth wet pools!
        const waterLevel = 0.31;
        const puddleMask = 1 - smoothstep(waterLevel - 0.02, waterLevel + 0.055, rawH);
        const wetBankMask = 1 - smoothstep(waterLevel, waterLevel + 0.18, rawH);
        h = clamp01(Math.max(rawH, waterLevel - 0.015));

        // Rich dark chocolate wet mud transitioning to lighter damp clay ridges
        const dryMudR = lerp(0.24, 0.36, macro) + clods * 0.05;
        const dryMudG = lerp(0.17, 0.26, macro) + clods * 0.035;
        const dryMudB = lerp(0.11, 0.16, macro) + clods * 0.02;

        // Wet darkened soil + muddy puddle reflection tint
        const wetDark = lerp(1.0, 0.58, wetBankMask);
        r = lerp(dryMudR * wetDark, 0.13, puddleMask * 0.65);
        g = lerp(dryMudG * wetDark, 0.11, puddleMask * 0.65);
        b = lerp(dryMudB * wetDark, 0.09, puddleMask * 0.55);

        // Extremely glossy standing water (roughness ~0.07), slick wet clay (~0.24), damp ridges (~0.62)
        rough = clamp01(lerp(0.64, 0.22, wetBankMask) * (1 - puddleMask) + 0.07 * puddleMask);
      }

      heightField[idx] = h;

      albedo[rgbaIdx] = Math.round(clamp01(r) * 255);
      albedo[rgbaIdx + 1] = Math.round(clamp01(g) * 255);
      albedo[rgbaIdx + 2] = Math.round(clamp01(b) * 255);
      albedo[rgbaIdx + 3] = 255;

      const roughByte = Math.round(clamp01(rough) * 255);
      roughness[rgbaIdx] = roughByte;
      roughness[rgbaIdx + 1] = roughByte;
      roughness[rgbaIdx + 2] = roughByte;
      roughness[rgbaIdx + 3] = 255;

      const hByte = Math.round(clamp01(h) * 255);
      height[rgbaIdx] = hByte;
      height[rgbaIdx + 1] = hByte;
      height[rgbaIdx + 2] = hByte;
      height[rgbaIdx + 3] = 255;
    }
  }

  // Step 2: Derive seamless tangent-space Normal Map via periodic Sobel filter
  const normalStrength =
    surface === 'tarmac'
      ? 2.2
      : surface === 'gravel'
        ? 4.6
        : surface === 'snow'
          ? 4.2
          : surface === 'sand'
            ? 5.0
            : 5.6;

  // Scale normal strength relative to resolution so 1024 and 2048 have consistent visual slope steepness
  const resScale = normalStrength * (size / 512);
  const mask = size - 1; // Works cleanly for power-of-two 1024 & 2048; fallback modulo for non-POT
  const isPot = (size & mask) === 0;
  const wrap = (i: number) => (isPot ? i & mask : ((i % size) + size) % size);

  for (let y = 0; y < size; y++) {
    const ym1 = wrap(y - 1) * size;
    const y0 = y * size;
    const yp1 = wrap(y + 1) * size;

    for (let x = 0; x < size; x++) {
      const xm1 = wrap(x - 1);
      const xp1 = wrap(x + 1);

      const tl = heightField[ym1 + xm1]!;
      const t = heightField[ym1 + x]!;
      const tr = heightField[ym1 + xp1]!;
      const l = heightField[y0 + xm1]!;
      const rVal = heightField[y0 + xp1]!;
      const bl = heightField[yp1 + xm1]!;
      const bVal = heightField[yp1 + x]!;
      const br = heightField[yp1 + xp1]!;

      const dX = (tr + 2 * rVal + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * bVal + br) - (tl + 2 * t + tr);

      let nx = -dX * resScale;
      let ny = -dY * resScale;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const rgbaIdx = (y0 + x) * 4;
      normal[rgbaIdx] = Math.round((nx * 0.5 + 0.5) * 255);
      normal[rgbaIdx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normal[rgbaIdx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normal[rgbaIdx + 3] = 255;
    }
  }

  return { surface, size, albedo, normal, roughness, height };
}
