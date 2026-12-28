import * as THREE from 'three';
import type { BiomeId } from './TrackTypes.ts';

function hash2(x: number, y: number): number {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return h - Math.floor(h);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

function fbm2D(x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, y * freq) * amp;
    norm += amp;
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum / Math.max(norm, 1e-5);
}

function ridgedFbm2D(x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(valueNoise2D(x * freq, y * freq) * 2.0 - 1.0);
    sum += n * n * amp;
    norm += amp;
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum / Math.max(norm, 1e-5);
}

function periodicHash(ix: number, iy: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  let h = (px * 374761393 + py * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) * 2.3283064365386963e-10;
}

function periodicNoise2D(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = periodicHash(ix, iy, period, seed);
  const b = periodicHash(ix + 1, iy, period, seed);
  const c = periodicHash(ix, iy + 1, period, seed);
  const d = periodicHash(ix + 1, iy + 1, period, seed);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

function periodicFbm2D(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += periodicNoise2D(u, v, p, seed + i * 29) * amp;
    norm += amp;
    p *= 2;
    amp *= 0.5;
  }
  return sum / Math.max(norm, 1e-5);
}

function buildNormalTextureFromHeight(
  heightField: Float32Array,
  size: number,
  strength: number,
  repeatX: number,
  repeatY: number
): THREE.DataTexture {
  const normalData = new Uint8Array(size * size * 4);
  const mask = size - 1;
  for (let y = 0; y < size; y++) {
    const ym1 = ((y - 1) & mask) * size;
    const y0 = y * size;
    const yp1 = ((y + 1) & mask) * size;
    for (let x = 0; x < size; x++) {
      const xm1 = (x - 1) & mask;
      const xp1 = (x + 1) & mask;
      const dx =
        heightField[ym1 + xp1]! +
        2 * heightField[y0 + xp1]! +
        heightField[yp1 + xp1]! -
        (heightField[ym1 + xm1]! + 2 * heightField[y0 + xm1]! + heightField[yp1 + xm1]!);
      const dy =
        heightField[yp1 + xm1]! +
        2 * heightField[yp1 + x]! +
        heightField[yp1 + xp1]! -
        (heightField[ym1 + xm1]! + 2 * heightField[ym1 + x]! + heightField[ym1 + xp1]!);
      const nx = -dx * strength;
      const ny = -dy * strength;
      const inv = 1 / Math.hypot(nx, ny, 1);
      const idx = (y0 + x) * 4;
      normalData[idx] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      normalData[idx + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      normalData[idx + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      normalData[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export interface PropPbrPair {
  readonly albedoMap: THREE.DataTexture;
  readonly normalMap: THREE.DataTexture;
}

/**
 * Generates seamless High-Res 1024x1024 Mountain Rock / Snow-Gully / Sandstone-Cliff
 * Albedo + Normal PBR maps so the 360-degree mountain horizon looks photographic rather than low-poly.
 */
export function createMountainPbrTextures(biome: BiomeId): PropPbrPair {
  const size = 512;
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const seed = biome === 'winter' ? 17 : biome === 'desert' ? 53 : 89;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const pIdx = idx * 4;

      const rockFbm = periodicFbm2D(u, v, 8, 5, seed);
      const strata = Math.sin((v * 18 + rockFbm * 2.4) * Math.PI * 2) * 0.5 + 0.5;
      const ridge = 1.0 - Math.abs(periodicFbm2D(u, v, 16, 4, seed + 13) * 2 - 1);
      const micro = periodicNoise2D(u, v, 128, seed + 37);

      const hVal = Math.max(0, Math.min(1, rockFbm * 0.45 + ridge * 0.35 + strata * 0.14 + micro * 0.06));
      height[idx] = hVal;

      let r = 0.5;
      let g = 0.5;
      let b = 0.5;
      if (biome === 'winter') {
        // Granite crags streaked with crisp snow gullies
        const snowStreak = Math.max(0, Math.min(1, (hVal - 0.52) * 2.6));
        const crag = 0.38 + ridge * 0.28 + micro * 0.08;
        r = crag * 0.85 * (1 - snowStreak) + 0.94 * snowStreak;
        g = crag * 0.92 * (1 - snowStreak) + 0.97 * snowStreak;
        b = crag * 1.02 * (1 - snowStreak) + 1.0 * snowStreak;
      } else if (biome === 'desert') {
        // Warm layered Saharan sandstone cliffs & wind-swept ochre ledges
        const band = 0.62 + strata * 0.26 + (micro - 0.5) * 0.08;
        r = Math.min(1, band * 1.12);
        g = Math.min(1, band * 0.82);
        b = Math.min(1, band * 0.52);
      } else {
        // Dense misty Black Forest mountain slopes & damp granite rock outcrops
        const canopy = 0.24 + rockFbm * 0.28 + micro * 0.12;
        const slate = Math.max(0, (ridge - 0.58) * 1.8);
        r = canopy * 0.72 * (1 - slate) + 0.34 * slate;
        g = canopy * 1.08 * (1 - slate) + 0.38 * slate;
        b = canopy * 0.82 * (1 - slate) + 0.41 * slate;
      }

      albedo[pIdx] = Math.round(Math.max(0, Math.min(1, r)) * 255);
      albedo[pIdx + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
      albedo[pIdx + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
      albedo[pIdx + 3] = 255;
    }
  }

  const albedoMap = new THREE.DataTexture(albedo, size, size, THREE.RGBAFormat);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.wrapS = THREE.RepeatWrapping;
  albedoMap.wrapT = THREE.RepeatWrapping;
  albedoMap.repeat.set(1, 1);
  albedoMap.generateMipmaps = true;
  albedoMap.minFilter = THREE.LinearMipmapLinearFilter;
  albedoMap.anisotropy = 4;
  albedoMap.needsUpdate = true;

  const normalMap = buildNormalTextureFromHeight(height, size, 3.8, 1, 1);
  return { albedoMap, normalMap };
}

/**
 * Generates dedicated seamless 512x512 natural roadside bank PBR Albedo + Normal maps
 * (wind-carved snowdrifts + granite, desert dune ripples, mossy wet forest bank)
 * so road walls NEVER show sideways tire ruts!
 */
export function createBiomeBankPbrTextures(biome: BiomeId): PropPbrPair {
  const size = 512;
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const seed = biome === 'winter' ? 211 : biome === 'desert' ? 313 : 419;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const pIdx = idx * 4;

      const macro = periodicFbm2D(u, v, 4, 5, seed);
      const detail = periodicFbm2D(u, v, 16, 4, seed + 19);
      const micro = periodicNoise2D(u, v, 128, seed + 47);

      let h = macro * 0.55 + detail * 0.35 + micro * 0.1;
      let r = 0.5;
      let g = 0.5;
      let b = 0.5;

      if (biome === 'winter') {
        // Packed snowbanks with subtle wind drifts & dark rocky alpine shoulder patches
        const drift = 0.5 + 0.5 * Math.sin((u * 4 + v * 6 + macro * 2.5) * Math.PI * 2);
        const rockPatch = Math.max(0, Math.min(1, (detail - 0.68) * 3.2));
        h = 0.45 + drift * 0.25 + macro * 0.2 + rockPatch * 0.12 + (micro - 0.5) * 0.08;
        const snowR = 0.8 + drift * 0.14;
        const snowG = 0.86 + drift * 0.11;
        const snowB = 0.94 + drift * 0.06;
        r = snowR * (1 - rockPatch * 0.72) + 0.34 * rockPatch * 0.72;
        g = snowG * (1 - rockPatch * 0.72) + 0.37 * rockPatch * 0.72;
        b = snowB * (1 - rockPatch * 0.72) + 0.42 * rockPatch * 0.72;
      } else if (biome === 'desert') {
        // Pure golden wind-rippled Sahara sandbank & scattered red-ochre pebbles
        const ripple = Math.pow(0.5 + 0.5 * Math.sin((v * 14 + u * 2 + macro * 2.8) * Math.PI * 2), 0.78);
        h = 0.4 + ripple * 0.38 + detail * 0.16 + micro * 0.06;
        r = 0.78 + ripple * 0.14 + (micro - 0.5) * 0.06;
        g = 0.58 + ripple * 0.11 + (micro - 0.5) * 0.05;
        b = 0.34 + ripple * 0.07 + (micro - 0.5) * 0.04;
      } else {
        // Lush damp mossy Black Forest bank with dark soil, emerald moss & wet granite stones
        const mossMask = Math.max(0, Math.min(1, (macro - 0.44) * 2.8));
        const stoneMask = Math.max(0, Math.min(1, (detail - 0.7) * 3.5));
        h = 0.42 + macro * 0.3 + detail * 0.22 + micro * 0.08;
        const soilR = 0.2 + detail * 0.1;
        const soilG = 0.15 + detail * 0.08;
        const soilB = 0.1 + detail * 0.05;
        const mossR = 0.14 + micro * 0.06;
        const mossG = 0.29 + detail * 0.12;
        const mossB = 0.11 + micro * 0.04;
        r = (soilR * (1 - mossMask) + mossR * mossMask) * (1 - stoneMask) + 0.36 * stoneMask;
        g = (soilG * (1 - mossMask) + mossG * mossMask) * (1 - stoneMask) + 0.37 * stoneMask;
        b = (soilB * (1 - mossMask) + mossB * mossMask) * (1 - stoneMask) + 0.36 * stoneMask;
      }

      height[idx] = Math.max(0, Math.min(1, h));
      albedo[pIdx] = Math.round(Math.max(0, Math.min(1, r)) * 255);
      albedo[pIdx + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
      albedo[pIdx + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
      albedo[pIdx + 3] = 255;
    }
  }

  const albedoMap = new THREE.DataTexture(albedo, size, size, THREE.RGBAFormat);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.wrapS = THREE.RepeatWrapping;
  albedoMap.wrapT = THREE.RepeatWrapping;
  albedoMap.generateMipmaps = true;
  albedoMap.minFilter = THREE.LinearMipmapLinearFilter;
  albedoMap.anisotropy = 4;
  albedoMap.needsUpdate = true;

  const normalMap = buildNormalTextureFromHeight(height, size, 4.2, 1, 1);
  return { albedoMap, normalMap };
}

/**
 * Merges multiple indexed or non-indexed BufferGeometries (with position, normal, uv, and optional color)
 * into a single BufferGeometry for minimal InstancedMesh draw calls on iPhone Safari.
 */
export function mergeGeometriesWithColors(
  geometries: readonly THREE.BufferGeometry[]
): THREE.BufferGeometry {
  const nonIndexed = geometries.map((g) => (g.index ? g.toNonIndexed() : g.clone()));
  let totalVerts = 0;
  for (const g of nonIndexed) {
    totalVerts += g.attributes.position!.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (const g of nonIndexed) {
    const pos = g.attributes.position as THREE.BufferAttribute;
    const norm = g.attributes.normal as THREE.BufferAttribute | undefined;
    const uv = g.attributes.uv as THREE.BufferAttribute | undefined;
    const col = g.attributes.color as THREE.BufferAttribute | undefined;
    const count = pos.count;

    positions.set(pos.array as Float32Array, offset * 3);
    if (norm) normals.set(norm.array as Float32Array, offset * 3);
    if (uv) uvs.set(uv.array as Float32Array, offset * 2);
    if (col) {
      colors.set(col.array as Float32Array, offset * 3);
    } else {
      for (let i = 0; i < count; i++) {
        colors[(offset + i) * 3] = 1;
        colors[(offset + i) * 3 + 1] = 1;
        colors[(offset + i) * 3 + 2] = 1;
      }
    }

    offset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Generates High-Res 512x512 furrowed pine bark PBR Albedo + Normal Map pair.
 */
export function createBarkPbrTextures(): PropPbrPair {
  const size = 256;
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const pIdx = idx * 4;

      const furrow = periodicFbm2D(u * 1, v * 0.25, 16, 4, 601);
      const plates = Math.abs(Math.sin((u * 18 + furrow * 3.2) * Math.PI));
      const grain = periodicNoise2D(u, v, 64, 619);
      const h = plates * 0.65 + furrow * 0.25 + grain * 0.1;
      height[idx] = h;

      const shade = 0.14 + h * 0.26;
      albedo[pIdx] = Math.round(Math.min(1, shade * 1.28) * 255);
      albedo[pIdx + 1] = Math.round(Math.min(1, shade * 0.96) * 255);
      albedo[pIdx + 2] = Math.round(Math.min(1, shade * 0.72) * 255);
      albedo[pIdx + 3] = 255;
    }
  }

  const albedoMap = new THREE.DataTexture(albedo, size, size, THREE.RGBAFormat);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.wrapS = THREE.RepeatWrapping;
  albedoMap.wrapT = THREE.RepeatWrapping;
  albedoMap.repeat.set(2, 3);
  albedoMap.generateMipmaps = true;
  albedoMap.minFilter = THREE.LinearMipmapLinearFilter;
  albedoMap.needsUpdate = true;

  const normalMap = buildNormalTextureFromHeight(height, size, 4.5, 2, 3);
  return { albedoMap, normalMap };
}

/**
 * Generates High-Res 512x512 organic needle-cluster pine foliage Albedo + Normal Map.
 */
export function createPineFoliagePbrTextures(isWinter: boolean): PropPbrPair {
  const size = 512;
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const seed = isWinter ? 701 : 733;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const pIdx = idx * 4;

      const clump = periodicFbm2D(u, v, 8, 4, seed);
      const needles = periodicFbm2D(u, v, 32, 3, seed + 17);
      const fine = periodicNoise2D(u, v, 128, seed + 41);
      const h = clump * 0.48 + needles * 0.36 + fine * 0.16;
      height[idx] = h;

      if (isWinter && h > 0.62) {
        // Clumped frosty snow resting on upper boughs
        const sf = Math.min(1, (h - 0.62) * 4.5);
        albedo[pIdx] = Math.round((0.18 * (1 - sf) + 0.92 * sf) * 255);
        albedo[pIdx + 1] = Math.round((0.32 * (1 - sf) + 0.96 * sf) * 255);
        albedo[pIdx + 2] = Math.round((0.25 * (1 - sf) + 1.0 * sf) * 255);
      } else {
        const lum = 0.55 + h * 0.85;
        albedo[pIdx] = Math.round(Math.min(1, (isWinter ? 0.14 : 0.11) * lum) * 255);
        albedo[pIdx + 1] = Math.round(Math.min(1, (isWinter ? 0.27 : 0.29) * lum) * 255);
        albedo[pIdx + 2] = Math.round(Math.min(1, (isWinter ? 0.21 : 0.14) * lum) * 255);
      }
      albedo[pIdx + 3] = 255;
    }
  }

  const albedoMap = new THREE.DataTexture(albedo, size, size, THREE.RGBAFormat);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.wrapS = THREE.RepeatWrapping;
  albedoMap.wrapT = THREE.RepeatWrapping;
  albedoMap.repeat.set(3, 3);
  albedoMap.generateMipmaps = true;
  albedoMap.minFilter = THREE.LinearMipmapLinearFilter;
  albedoMap.anisotropy = 4;
  albedoMap.needsUpdate = true;

  const normalMap = buildNormalTextureFromHeight(height, size, 4.0, 3, 3);
  return { albedoMap, normalMap };
}

/**
 * Generates High-Res 512x512 stratified Saharan sandstone rock Albedo + Normal Map.
 */
export function createSandstonePbrTextures(): PropPbrPair {
  const size = 512;
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const pIdx = idx * 4;

      const macro = periodicFbm2D(u, v, 4, 4, 809);
      const strata =
        0.5 +
        0.32 * Math.sin((v * 16 + macro * 2.2) * Math.PI * 2) +
        0.18 * Math.sin((v * 38 + macro * 4.0) * Math.PI * 2);
      const grit = periodicNoise2D(u, v, 128, 827);
      const h = Math.max(0, Math.min(1, strata * 0.55 + macro * 0.35 + grit * 0.1));
      height[idx] = h;

      albedo[pIdx] = Math.round(Math.min(1, 0.52 + h * 0.42) * 255);
      albedo[pIdx + 1] = Math.round(Math.min(1, 0.33 + h * 0.32) * 255);
      albedo[pIdx + 2] = Math.round(Math.min(1, 0.19 + h * 0.21) * 255);
      albedo[pIdx + 3] = 255;
    }
  }

  const albedoMap = new THREE.DataTexture(albedo, size, size, THREE.RGBAFormat);
  albedoMap.colorSpace = THREE.SRGBColorSpace;
  albedoMap.wrapS = THREE.RepeatWrapping;
  albedoMap.wrapT = THREE.RepeatWrapping;
  albedoMap.repeat.set(2, 2);
  albedoMap.generateMipmaps = true;
  albedoMap.minFilter = THREE.LinearMipmapLinearFilter;
  albedoMap.anisotropy = 4;
  albedoMap.needsUpdate = true;

  const normalMap = buildNormalTextureFromHeight(height, size, 4.6, 2, 2);
  return { albedoMap, normalMap };
}

/**
 * Creates a crisp reflective rally corner chevron sign texture (red/white or desert amber/black).
 */
export function createChevronBoardTexture(isDesert: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = isDesert ? '#111827' : '#f8fafc';
    ctx.fillRect(0, 0, 512, 256);

    ctx.fillStyle = isDesert ? '#f59e0b' : '#dc2626';
    for (let offset = -80; offset < 560; offset += 164) {
      ctx.beginPath();
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset + 88, 0);
      ctx.lineTo(offset + 152, 128);
      ctx.lineTo(offset + 88, 256);
      ctx.lineTo(offset, 256);
      ctx.lineTo(offset + 64, 128);
      ctx.closePath();
      ctx.fill();
    }

    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, 502, 246);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a crisp photorealistic WRC-style Start/Finish gantry banner texture (1024x192).
 */
export function createStartBannerTexture(stageName: string, biome: BiomeId): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 1024, 0);
    if (biome === 'winter') {
      grad.addColorStop(0, '#0c4a6e');
      grad.addColorStop(0.5, '#0369a1');
      grad.addColorStop(1, '#0c4a6e');
    } else if (biome === 'desert') {
      grad.addColorStop(0, '#78350f');
      grad.addColorStop(0.5, '#b45309');
      grad.addColorStop(1, '#78350f');
    } else {
      grad.addColorStop(0, '#14532d');
      grad.addColorStop(0.5, '#166534');
      grad.addColorStop(1, '#14532d');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1024, 192);

    const sq = 24;
    for (let side = 0; side < 2; side++) {
      const startX = side === 0 ? 12 : 1024 - 12 - sq * 4;
      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 4; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#0f172a';
          ctx.fillRect(startX + c * sq, 24 + r * sq, sq, sq);
        }
      }
    }

    ctx.fillStyle = '#fbbf24';
    ctx.font = '900 32px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('APEX RALLY CHAMPIONSHIP', 512, 62);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 46px system-ui, -apple-system, sans-serif';
    ctx.fillText(stageName.toUpperCase(), 512, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds an organic 4-tier drooping spruce/fir canopy geometry with irregular branch lobes
 * and realistic vertex-color vertical shading + winter snow-cap dusting.
 */
export function buildOrganicConiferCanopyGeometry(isWinter: boolean): THREE.BufferGeometry {
  const tiers = [
    { yBase: 1.85, height: 2.85, radius: 2.25, lobes: 9, phase: 0.0, snowBias: 0.25 },
    { yBase: 3.35, height: 2.65, radius: 1.82, lobes: 8, phase: 0.6, snowBias: 0.55 },
    { yBase: 4.75, height: 2.45, radius: 1.38, lobes: 7, phase: 1.3, snowBias: 0.82 },
    { yBase: 6.05, height: 2.15, radius: 0.88, lobes: 6, phase: 2.1, snowBias: 1.0 },
  ];

  const parts: THREE.BufferGeometry[] = [];
  const baseDark = new THREE.Color(isWinter ? 0x52645d : 0x506655);
  const midGreen = new THREE.Color(isWinter ? 0x8ea39a : 0x86a38a);
  const tipTint = new THREE.Color(isWinter ? 0xffffff : 0xb2ccae);
  const tmpColor = new THREE.Color();

  for (const tier of tiers) {
    const radialSegs = 14;
    const heightSegs = 4;
    const geo = new THREE.ConeGeometry(tier.radius, tier.height, radialSegs, heightSegs, false);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colArr = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);

      const hNorm = (y + tier.height * 0.5) / tier.height;
      const angle = Math.atan2(z, x);
      const r = Math.hypot(x, z);

      const lobe =
        0.84 +
        0.22 * Math.sin(angle * tier.lobes + tier.phase) +
        0.08 * Math.cos(angle * (tier.lobes * 2 - 1));
      const flare = 1.0 + (1.0 - hNorm) * 0.14;
      if (r > 0.001) {
        x *= lobe * flare;
        z *= lobe * flare;
      }
      const droop =
        (1.0 - hNorm) *
        (1.0 - hNorm) *
        (0.28 + 0.14 * Math.sin(angle * tier.lobes + tier.phase));
      y = y + tier.yBase + tier.height * 0.5 - droop;

      pos.setXYZ(i, x, y, z);

      tmpColor.copy(baseDark).lerp(midGreen, Math.min(1, hNorm * 1.15));
      if (isWinter) {
        const snowAmount = Math.max(0, (hNorm - 0.2) * 1.1) * tier.snowBias;
        tmpColor.lerp(tipTint, Math.min(0.95, snowAmount));
      } else {
        const sunRim = Math.max(0, hNorm - 0.35) * 0.55 * tier.snowBias;
        tmpColor.lerp(tipTint, sunRim);
      }

      colArr[i * 3] = tmpColor.r;
      colArr[i * 3 + 1] = tmpColor.g;
      colArr[i * 3 + 2] = tmpColor.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    geo.computeVertexNormals();
    parts.push(geo);
  }

  return mergeGeometriesWithColors(parts);
}

/**
 * Builds a tapered pine trunk geometry with origin at ground base Y = 0.
 */
export function buildOrganicTrunkGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.14, 0.34, 3.2, 8, 2);
  geo.translate(0, 1.55, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const rootFlare = y < 0.6 ? 1.0 + (0.6 - y) * 0.45 : 1.0;
    pos.setXYZ(i, x * rootFlare, y, z * rootFlare);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an organically displaced, stratified sandstone desert boulder/monolith geometry.
 */
export function buildOrganicSandstoneRockGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(2.1, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  const shadowTone = new THREE.Color(0x8a7466);
  const midTone = new THREE.Color(0xd4c2b0);
  const sunTone = new THREE.Color(0xf7e8d8);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const len = Math.max(0.001, Math.hypot(x, y, z));
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;

    const strata = Math.sin(ny * 10.5) * 0.08 + Math.sin(ny * 21.0 + 0.8) * 0.035;
    const crag = (fbm2D(nx * 2.8 + 4.1, nz * 2.8 + ny * 1.9, 3) - 0.5) * 0.36;
    const flatTop = ny > 0.58 ? (ny - 0.58) * 0.55 : 0;
    const scale = 1.0 + strata + crag - flatTop;

    pos.setXYZ(i, x * scale, y * scale * 0.82, z * scale);

    const h = Math.max(0, Math.min(1, ny * 0.5 + 0.5));
    tmp
      .copy(shadowTone)
      .lerp(midTone, Math.min(1, h * 1.2))
      .lerp(sunTone, Math.max(0, h - 0.52) * 1.1);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an organic spiky desert scrub tuft with origin at Y = 0.
 */
export function buildDesertScrubGeometry(): THREE.BufferGeometry {
  const fronds: THREE.BufferGeometry[] = [];
  const frondCount = 7;
  for (let i = 0; i < frondCount; i++) {
    const angle = (i / frondCount) * Math.PI * 2 + (i % 2) * 0.25;
    const g = new THREE.ConeGeometry(0.18, 0.95 + (i % 3) * 0.14, 5);
    g.translate(0, 0.45, 0);
    g.rotateZ(0.45 + (i % 2) * 0.18);
    g.rotateY(angle);
    fronds.push(g);
  }
  return mergeGeometriesWithColors(fronds);
}

/**
 * Builds a seamless 360-degree high-resolution displaced mountain range & horizon ring
 * textured with high-res PBR mountain rock/snow/canyon Albedo + Normal maps.
 */
export function buildMountainHorizonRing(
  biome: BiomeId,
  centerX: number,
  centerZ: number,
  overridePbr?: { readonly albedoMap: THREE.Texture; readonly normalMap: THREE.Texture }
): {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  textures: THREE.Texture[];
} {
  const angularSegs = 160;
  const radialRings = 10;
  const innerRadius = 210;
  const outerRadius = 470;

  const vertsPerRing = angularSegs + 1;
  const vertCount = (radialRings + 1) * vertsPerRing;
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  const valleyColor = new THREE.Color(
    biome === 'winter' ? 0x9ab0c4 : biome === 'desert' ? 0xd4aa7d : 0x62756a
  );
  const midSlopeColor = new THREE.Color(
    biome === 'winter' ? 0xc6d6e6 : biome === 'desert' ? 0xebd0ae : 0x85998f
  );
  const peakColor = new THREE.Color(
    biome === 'winter' ? 0xffffff : biome === 'desert' ? 0xffe8ca : 0xaabbb4
  );
  const tmpColor = new THREE.Color();

  const seedOff = biome === 'winter' ? 11.3 : biome === 'desert' ? 47.7 : 83.2;
  const maxPeakHeight = biome === 'winter' ? 124 : biome === 'desert' ? 60 : 82;

  for (let r = 0; r <= radialRings; r++) {
    const rt = r / radialRings;
    const radius = innerRadius + (outerRadius - innerRadius) * rt;
    const envelope = Math.sin(rt * Math.PI);
    const ridgeWeight = Math.pow(envelope, 0.82);

    for (let a = 0; a <= angularSegs; a++) {
      const ang = (a / angularSegs) * Math.PI * 2;
      const wx = centerX + Math.cos(ang) * radius;
      const wz = centerZ + Math.sin(ang) * radius;

      const primary = ridgedFbm2D(wx * 0.0046 + seedOff, wz * 0.0046 + seedOff, 5);
      const detail = ridgedFbm2D(wx * 0.015 + seedOff * 2, wz * 0.015, 3);
      const silhouette =
        biome === 'desert'
          ? Math.pow(primary, 0.88) * 0.72 + detail * 0.28
          : Math.pow(primary, 1.32) * 0.8 + detail * 0.2;

      const y = -7.5 + ridgeWeight * (14 + silhouette * maxPeakHeight);

      const idx = r * vertsPerRing + a;
      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = wz;

      // High-density UV tiling across the mountain ring for sharp photographic rock & snow detail
      uvs[idx * 2] = (a / angularSegs) * 28;
      uvs[idx * 2 + 1] = rt * 6;

      const elevNorm = Math.max(0, Math.min(1, (y + 6) / (maxPeakHeight * 0.86)));
      if (biome === 'winter') {
        const snowBlend = Math.max(0, Math.min(1, (elevNorm - 0.34 + (detail - 0.5) * 0.16) * 2.5));
        tmpColor
          .copy(valleyColor)
          .lerp(midSlopeColor, Math.min(1, elevNorm * 1.4))
          .lerp(peakColor, snowBlend);
      } else if (biome === 'desert') {
        const band = Math.sin(y * 0.24) * 0.08;
        tmpColor
          .copy(valleyColor)
          .lerp(midSlopeColor, Math.min(1, elevNorm + 0.25 + band))
          .lerp(peakColor, Math.max(0, elevNorm - 0.45) * 1.2);
      } else {
        tmpColor
          .copy(valleyColor)
          .lerp(midSlopeColor, Math.min(1, elevNorm * 1.15))
          .lerp(peakColor, Math.max(0, elevNorm - 0.55) * 1.1);
      }

      colors[idx * 3] = tmpColor.r;
      colors[idx * 3 + 1] = tmpColor.g;
      colors[idx * 3 + 2] = tmpColor.b;
    }
  }

  for (let r = 0; r < radialRings; r++) {
    for (let a = 0; a < angularSegs; a++) {
      const i0 = r * vertsPerRing + a;
      const i1 = i0 + 1;
      const i2 = (r + 1) * vertsPerRing + a;
      const i3 = i2 + 1;
      indices.push(i0, i2, i1);
      indices.push(i1, i2, i3);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const pbr = overridePbr ?? createMountainPbrTextures(biome);
  const ownedTextures = overridePbr ? [] : [pbr.albedoMap, pbr.normalMap];
  const material = new THREE.MeshStandardMaterial({
    map: pbr.albedoMap,
    normalMap: pbr.normalMap,
    normalScale: new THREE.Vector2(1.45, 1.45),
    vertexColors: true,
    roughness: biome === 'winter' ? 0.78 : 0.9,
    metalness: 0.02,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `MountainHorizon_${biome}`;
  mesh.receiveShadow = false;
  mesh.castShadow = false;

  return { mesh, geometry, material, textures: ownedTextures };
}
