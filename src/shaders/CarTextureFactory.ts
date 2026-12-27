import * as THREE from 'three';

export interface AutomotiveTexturePack {
  readonly paintFlakeNormal: THREE.DataTexture;
  readonly carbonAlbedo: THREE.DataTexture;
  readonly carbonNormal: THREE.DataTexture;
  readonly tireTreadBump: THREE.DataTexture;
  readonly brakeRotorMap: THREE.DataTexture;
  readonly softGlowTexture: THREE.CanvasTexture | null;
}

let cachedPack: AutomotiveTexturePack | null = null;

function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) * 2.3283064365386963e-10;
}

/**
 * Generates shared high-detail procedural automotive PBR textures once:
 * - Metallic clearcoat micro-flake normal map (creates sparkling car paint highlights)
 * - 2x2 twill woven carbon fiber albedo & normal map
 * - Deep-chevron rally tire tread bump/roughness map
 * - Radial brushed ventilated brake rotor texture
 * - Soft radial glow sprite for headlights / brake lens optics
 */
export function getAutomotiveTexturePack(): AutomotiveTexturePack {
  if (cachedPack) return cachedPack;

  // 1. Metallic Paint Micro-Flake Normal Map (256x256 seamless)
  const flakeSize = 256;
  const flakeData = new Uint8Array(flakeSize * flakeSize * 4);
  for (let y = 0; y < flakeSize; y++) {
    for (let x = 0; x < flakeSize; x++) {
      const i = (y * flakeSize + x) * 4;
      const rx = (hash2(x, y, 11) - 0.5) * 0.24;
      const ry = (hash2(x, y, 29) - 0.5) * 0.24;
      const rz = 1.0;
      const inv = 1 / Math.hypot(rx, ry, rz);
      flakeData[i] = Math.round((rx * inv * 0.5 + 0.5) * 255);
      flakeData[i + 1] = Math.round((ry * inv * 0.5 + 0.5) * 255);
      flakeData[i + 2] = Math.round((rz * inv * 0.5 + 0.5) * 255);
      flakeData[i + 3] = 255;
    }
  }
  const paintFlakeNormal = new THREE.DataTexture(
    flakeData,
    flakeSize,
    flakeSize,
    THREE.RGBAFormat
  );
  paintFlakeNormal.wrapS = THREE.RepeatWrapping;
  paintFlakeNormal.wrapT = THREE.RepeatWrapping;
  paintFlakeNormal.repeat.set(14, 14);
  paintFlakeNormal.generateMipmaps = true;
  paintFlakeNormal.minFilter = THREE.LinearMipmapLinearFilter;
  paintFlakeNormal.needsUpdate = true;

  // 2. 2x2 Twill Carbon Fiber Albedo & Normal Map (128x128 seamless)
  const cSize = 128;
  const cAlbedo = new Uint8Array(cSize * cSize * 4);
  const cNormal = new Uint8Array(cSize * cSize * 4);
  for (let y = 0; y < cSize; y++) {
    for (let x = 0; x < cSize; x++) {
      const cellX = (x >> 2) & 3;
      const cellY = (y >> 2) & 3;
      const warp = ((cellX + cellY) & 3) < 2;
      const localU = ((x & 3) + 0.5) / 4;
      const localV = ((y & 3) + 0.5) / 4;
      const ridge = warp
        ? Math.sin(localU * Math.PI)
        : Math.sin(localV * Math.PI);
      const shade = warp ? 26 + ridge * 26 : 18 + ridge * 20;

      const idx = (y * cSize + x) * 4;
      cAlbedo[idx] = Math.round(shade);
      cAlbedo[idx + 1] = Math.round(shade * 1.03);
      cAlbedo[idx + 2] = Math.round(shade * 1.08);
      cAlbedo[idx + 3] = 255;

      const slopeX = warp ? Math.cos(localU * Math.PI) * 0.45 : 0;
      const slopeY = warp ? 0 : Math.cos(localV * Math.PI) * 0.45;
      const inv = 1 / Math.hypot(slopeX, slopeY, 1);
      cNormal[idx] = Math.round((slopeX * inv * 0.5 + 0.5) * 255);
      cNormal[idx + 1] = Math.round((slopeY * inv * 0.5 + 0.5) * 255);
      cNormal[idx + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      cNormal[idx + 3] = 255;
    }
  }
  const carbonAlbedo = new THREE.DataTexture(cAlbedo, cSize, cSize, THREE.RGBAFormat);
  carbonAlbedo.colorSpace = THREE.SRGBColorSpace;
  carbonAlbedo.wrapS = THREE.RepeatWrapping;
  carbonAlbedo.wrapT = THREE.RepeatWrapping;
  carbonAlbedo.repeat.set(8, 8);
  carbonAlbedo.generateMipmaps = true;
  carbonAlbedo.minFilter = THREE.LinearMipmapLinearFilter;
  carbonAlbedo.needsUpdate = true;

  const carbonNormal = new THREE.DataTexture(cNormal, cSize, cSize, THREE.RGBAFormat);
  carbonNormal.wrapS = THREE.RepeatWrapping;
  carbonNormal.wrapT = THREE.RepeatWrapping;
  carbonNormal.repeat.set(8, 8);
  carbonNormal.generateMipmaps = true;
  carbonNormal.minFilter = THREE.LinearMipmapLinearFilter;
  carbonNormal.needsUpdate = true;

  // 3. Rally Gravel Tire Chevron Tread Height/Bump Map (256x256)
  const tSize = 256;
  const tData = new Uint8Array(tSize * tSize * 4);
  for (let y = 0; y < tSize; y++) {
    const v = y / tSize;
    for (let x = 0; x < tSize; x++) {
      const u = x / tSize;
      const centerDist = Math.abs(u - 0.5) * 2;
      const chevron = Math.sin((v * 22 + centerDist * 3.4) * Math.PI * 2);
      const centerGroove = Math.abs(u - 0.5) < 0.04 ? 0 : 1;
      const sideGroove = Math.abs(centerDist - 0.52) < 0.05 ? 0.25 : 1;
      const lug = (chevron > -0.15 ? 0.92 : 0.22) * centerGroove * sideGroove;
      const grain = hash2(x, y, 71) * 0.08;
      const val = Math.round(Math.min(1, lug + grain) * 255);
      const idx = (y * tSize + x) * 4;
      tData[idx] = val;
      tData[idx + 1] = val;
      tData[idx + 2] = val;
      tData[idx + 3] = 255;
    }
  }
  const tireTreadBump = new THREE.DataTexture(tData, tSize, tSize, THREE.RGBAFormat);
  tireTreadBump.wrapS = THREE.RepeatWrapping;
  tireTreadBump.wrapT = THREE.RepeatWrapping;
  tireTreadBump.generateMipmaps = true;
  tireTreadBump.minFilter = THREE.LinearMipmapLinearFilter;
  tireTreadBump.needsUpdate = true;

  // 4. Radial Brushed Ventilated Brake Disc Map (128x128)
  const rSize = 128;
  const rData = new Uint8Array(rSize * rSize * 4);
  for (let y = 0; y < rSize; y++) {
    const dy = (y / rSize - 0.5) * 2;
    for (let x = 0; x < rSize; x++) {
      const dx = (x / rSize - 0.5) * 2;
      const rad = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const brush = 0.72 + 0.14 * Math.sin(rad * 72);
      const slot = Math.abs(Math.sin(ang * 6 + rad * 5.5)) < 0.08 && rad > 0.35 && rad < 0.9 ? 0.35 : 1.0;
      const v = Math.round(Math.min(1, brush * slot) * 225);
      const idx = (y * rSize + x) * 4;
      rData[idx] = v;
      rData[idx + 1] = Math.round(v * 0.98);
      rData[idx + 2] = Math.round(v * 0.96);
      rData[idx + 3] = 255;
    }
  }
  const brakeRotorMap = new THREE.DataTexture(rData, rSize, rSize, THREE.RGBAFormat);
  brakeRotorMap.colorSpace = THREE.SRGBColorSpace;
  brakeRotorMap.needsUpdate = true;

  // 5. Soft Radial Optical Lens Flare / Glow Sprite (for headlights & brake lights)
  let softGlowTexture: THREE.CanvasTexture | null = null;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      grad.addColorStop(0.25, 'rgba(255, 244, 214, 0.65)');
      grad.addColorStop(0.6, 'rgba(255, 232, 180, 0.16)');
      grad.addColorStop(1.0, 'rgba(255, 232, 180, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);
      softGlowTexture = new THREE.CanvasTexture(c);
      softGlowTexture.colorSpace = THREE.SRGBColorSpace;
    }
  }

  cachedPack = {
    paintFlakeNormal,
    carbonAlbedo,
    carbonNormal,
    tireTreadBump,
    brakeRotorMap,
    softGlowTexture,
  };
  return cachedPack;
}

/**
 * Generates a crisp motorsport start-number plate texture (256x256) with sponsor stripe.
 */
export function createNumberPlateTexture(
  numberText: string,
  accentHex: number
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 256);

  const accentCss = `#${accentHex.toString(16).padStart(6, '0')}`;
  ctx.fillStyle = accentCss;
  ctx.fillRect(0, 0, 256, 46);

  ctx.fillStyle = '#0f172a';
  ctx.font = '800 22px "SF Pro Display", -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('APEX WRC', 128, 24);

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 246, 246);

  ctx.fillStyle = '#0b1017';
  ctx.font = '900 138px "SF Pro Display", -apple-system, sans-serif';
  ctx.fillText(numberText, 128, 158);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
