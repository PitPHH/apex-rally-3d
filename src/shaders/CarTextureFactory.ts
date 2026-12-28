import * as THREE from 'three';
import type { CarLiverySpec } from '../ai/RacerProfiles.ts';

export interface AutomotiveTexturePack {
  readonly paintFlakeNormal: THREE.DataTexture;
  readonly carbonAlbedo: THREE.DataTexture;
  readonly carbonNormal: THREE.DataTexture;
  readonly tireTreadBump: THREE.DataTexture;
  readonly brakeRotorMap: THREE.DataTexture;
  readonly grilleAlbedo: THREE.CanvasTexture | null;
  readonly softGlowTexture: THREE.CanvasTexture | null;
}

export interface CarLiveryPbrMaps {
  readonly sideAlbedo: THREE.CanvasTexture | null;
  readonly sideNormal: THREE.DataTexture | null;
  readonly sideRoughness: THREE.CanvasTexture | null;
  readonly hoodAlbedo: THREE.CanvasTexture | null;
  readonly hoodNormal: THREE.DataTexture | null;
  readonly rearAlbedo: THREE.CanvasTexture | null;
}

let cachedPack: AutomotiveTexturePack | null = null;

function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) * 2.3283064365386963e-10;
}

function hexToCss(hex: number): string {
  return `#${(hex & 0xffffff).toString(16).padStart(6, '0')}`;
}

function deriveNormalFromHeightCanvas(canvas: HTMLCanvasElement, strength: number): THREE.DataTexture {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  const src = ctx ? ctx.getImageData(0, 0, w, h).data : new Uint8ClampedArray(w * h * 4);
  const out = new Uint8Array(w * h * 4);

  const sample = (x: number, y: number): number => {
    const cx = x < 0 ? 0 : x >= w ? w - 1 : x;
    const cy = y < 0 ? 0 : y >= h ? h - 1 : y;
    return src[(cy * w + cx) * 4]! / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const t = sample(x, y - 1);
      const b = sample(x, y + 1);
      const dx = (r - l) * strength;
      const dy = (b - t) * strength;
      const inv = 1 / Math.hypot(-dx, -dy, 1);
      const idx = (y * w + x) * 4;
      out[idx] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates shared high-detail procedural automotive PBR textures once:
 * - Subtle metallic clearcoat micro-flake normal map
 * - 2x2 twill woven carbon fiber albedo & normal map
 * - Deep-chevron rally tire tread bump map
 * - Radial brushed ventilated brake rotor texture
 * - High-res hexagonal intercooler front grille texture
 * - Soft radial glow sprite for headlight optics
 */
export function getAutomotiveTexturePack(): AutomotiveTexturePack {
  if (cachedPack) return cachedPack;

  // 1. Subtle Metallic Paint Micro-Flake Normal Map (256x256 seamless)
  const flakeSize = 256;
  const flakeData = new Uint8Array(flakeSize * flakeSize * 4);
  for (let y = 0; y < flakeSize; y++) {
    for (let x = 0; x < flakeSize; x++) {
      const i = (y * flakeSize + x) * 4;
      const rx = (hash2(x, y, 11) - 0.5) * 0.14;
      const ry = (hash2(x, y, 29) - 0.5) * 0.14;
      const rz = 1.0;
      const inv = 1 / Math.hypot(rx, ry, rz);
      flakeData[i] = Math.round((rx * inv * 0.5 + 0.5) * 255);
      flakeData[i + 1] = Math.round((ry * inv * 0.5 + 0.5) * 255);
      flakeData[i + 2] = Math.round((rz * inv * 0.5 + 0.5) * 255);
      flakeData[i + 3] = 255;
    }
  }
  const paintFlakeNormal = new THREE.DataTexture(flakeData, flakeSize, flakeSize, THREE.RGBAFormat);
  paintFlakeNormal.wrapS = THREE.RepeatWrapping;
  paintFlakeNormal.wrapT = THREE.RepeatWrapping;
  paintFlakeNormal.repeat.set(16, 16);
  paintFlakeNormal.generateMipmaps = true;
  paintFlakeNormal.minFilter = THREE.LinearMipmapLinearFilter;
  paintFlakeNormal.needsUpdate = true;

  // 2. 2x2 Twill Carbon Fiber Albedo & Normal Map (256x256 seamless)
  const cSize = 256;
  const cAlbedo = new Uint8Array(cSize * cSize * 4);
  const cNormal = new Uint8Array(cSize * cSize * 4);
  for (let y = 0; y < cSize; y++) {
    for (let x = 0; x < cSize; x++) {
      const cellX = (x >> 3) & 3;
      const cellY = (y >> 3) & 3;
      const warp = ((cellX + cellY) & 3) < 2;
      const localU = ((x & 7) + 0.5) / 8;
      const localV = ((y & 7) + 0.5) / 8;
      const ridge = warp ? Math.sin(localU * Math.PI) : Math.sin(localV * Math.PI);
      const shade = warp ? 26 + ridge * 30 : 16 + ridge * 22;

      const idx = (y * cSize + x) * 4;
      cAlbedo[idx] = Math.round(shade);
      cAlbedo[idx + 1] = Math.round(shade * 1.03);
      cAlbedo[idx + 2] = Math.round(shade * 1.08);
      cAlbedo[idx + 3] = 255;

      const slopeX = warp ? Math.cos(localU * Math.PI) * 0.55 : 0;
      const slopeY = warp ? 0 : Math.cos(localV * Math.PI) * 0.55;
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

  // 3. Rally Gravel Tire Chevron Tread Height/Bump Map (512x512)
  const tSize = 512;
  const tData = new Uint8Array(tSize * tSize * 4);
  for (let y = 0; y < tSize; y++) {
    const v = y / tSize;
    for (let x = 0; x < tSize; x++) {
      const u = x / tSize;
      const centerDist = Math.abs(u - 0.5) * 2;
      const chevron = Math.sin((v * 26 + centerDist * 3.8) * Math.PI * 2);
      const centerGroove = Math.abs(u - 0.5) < 0.036 ? 0.05 : 1;
      const sideGroove = Math.abs(centerDist - 0.52) < 0.045 ? 0.2 : 1;
      const lug = (chevron > -0.1 ? 0.94 : 0.18) * centerGroove * sideGroove;
      const grain = hash2(x, y, 71) * 0.09;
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

  // 4. Radial Brushed Ventilated Brake Disc Map (256x256)
  const rSize = 256;
  const rData = new Uint8Array(rSize * rSize * 4);
  for (let y = 0; y < rSize; y++) {
    const dy = (y / rSize - 0.5) * 2;
    for (let x = 0; x < rSize; x++) {
      const dx = (x / rSize - 0.5) * 2;
      const rad = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const brush = 0.72 + 0.16 * Math.sin(rad * 110);
      const slot =
        Math.abs(Math.sin(ang * 6 + rad * 5.5)) < 0.075 && rad > 0.34 && rad < 0.9 ? 0.28 : 1.0;
      const v = Math.round(Math.min(1, brush * slot) * 230);
      const idx = (y * rSize + x) * 4;
      rData[idx] = v;
      rData[idx + 1] = Math.round(v * 0.98);
      rData[idx + 2] = Math.round(v * 0.95);
      rData[idx + 3] = 255;
    }
  }
  const brakeRotorMap = new THREE.DataTexture(rData, rSize, rSize, THREE.RGBAFormat);
  brakeRotorMap.colorSpace = THREE.SRGBColorSpace;
  brakeRotorMap.needsUpdate = true;

  // 5. High-Res Honeycomb Front Intercooler Grille Texture (512x256)
  let grilleAlbedo: THREE.CanvasTexture | null = null;
  let softGlowTexture: THREE.CanvasTexture | null = null;

  if (typeof document !== 'undefined') {
    const gCanvas = document.createElement('canvas');
    gCanvas.width = 512;
    gCanvas.height = 256;
    const gCtx = gCanvas.getContext('2d');
    if (gCtx) {
      // Metallic intercooler core visible behind dark honeycomb mesh
      const icGrad = gCtx.createLinearGradient(0, 0, 0, 256);
      icGrad.addColorStop(0, '#1e242c');
      icGrad.addColorStop(0.28, '#64707d');
      icGrad.addColorStop(0.5, '#9aa6b2');
      icGrad.addColorStop(0.75, '#596470');
      icGrad.addColorStop(1, '#181c22');
      gCtx.fillStyle = icGrad;
      gCtx.fillRect(0, 0, 512, 256);

      // Horizontal aluminum cooling fins
      gCtx.fillStyle = 'rgba(18, 22, 28, 0.42)';
      for (let y = 0; y < 256; y += 8) {
        gCtx.fillRect(0, y, 512, 3);
      }

      // Crisp dark hexagonal honeycomb mesh overlay
      gCtx.strokeStyle = '#0d1015';
      gCtx.lineWidth = 4.5;
      const r = 14;
      const dx = r * 1.5;
      const dy = r * Math.sqrt(3);
      for (let col = -1; col < 512 / dx + 2; col++) {
        for (let row = -1; row < 256 / dy + 2; row++) {
          const cx = col * dx;
          const cy = row * dy + (col % 2 === 0 ? 0 : dy * 0.5);
          gCtx.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (k * Math.PI) / 3;
            const px = cx + Math.cos(a) * r;
            const py = cy + Math.sin(a) * r;
            if (k === 0) gCtx.moveTo(px, py);
            else gCtx.lineTo(px, py);
          }
          gCtx.closePath();
          gCtx.stroke();
        }
      }

      // Red motorsport tow strap accent
      gCtx.fillStyle = '#dc2626';
      gCtx.fillRect(42, 168, 44, 24);
      gCtx.strokeStyle = '#f8fafc';
      gCtx.lineWidth = 3;
      gCtx.strokeRect(46, 172, 36, 16);

      grilleAlbedo = new THREE.CanvasTexture(gCanvas);
      grilleAlbedo.colorSpace = THREE.SRGBColorSpace;
      grilleAlbedo.anisotropy = 4;
      grilleAlbedo.needsUpdate = true;
    }

    // 6. Soft Radial Optical Lens Flare / Glow Sprite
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
    grilleAlbedo,
    softGlowTexture,
  };
  return cachedPack;
}

/**
 * Generates high-resolution 1024px automotive WRC body livery, panel-seam normal maps,
 * and glossy-to-dusty-sill roughness maps per car so vehicles look like AAA motorsport machines
 * instead of flat untextured indie boxes.
 */
export function createCarLiveryPbrMaps(livery: CarLiverySpec): CarLiveryPbrMaps {
  if (typeof document === 'undefined') {
    return {
      sideAlbedo: null,
      sideNormal: null,
      sideRoughness: null,
      hoodAlbedo: null,
      hoodNormal: null,
      rearAlbedo: null,
    };
  }

  const baseCss = hexToCss(livery.primaryColor);
  const accentCss = hexToCss(livery.accentColor);
  const stripeCss = hexToCss(livery.stripeColor);

  // --- 1. SIDE DOOR / FENDER PANEL LIVERY (1024x512 Albedo + Normal + Roughness) ---
  const sCanvas = document.createElement('canvas');
  sCanvas.width = 1024;
  sCanvas.height = 512;
  const sCtx = sCanvas.getContext('2d')!;

  // Rich metallic gradient coat (subtle light catch on shoulder line)
  const bodyGrad = sCtx.createLinearGradient(0, 0, 0, 512);
  bodyGrad.addColorStop(0.0, baseCss);
  bodyGrad.addColorStop(0.32, baseCss);
  bodyGrad.addColorStop(0.75, baseCss);
  bodyGrad.addColorStop(1.0, '#10141a');
  sCtx.fillStyle = bodyGrad;
  sCtx.fillRect(0, 0, 1024, 512);

  // Subtle horizontal contour highlight along body crease
  const creaseGrad = sCtx.createLinearGradient(0, 110, 0, 210);
  creaseGrad.addColorStop(0, 'rgba(255,255,255,0.16)');
  creaseGrad.addColorStop(0.45, 'rgba(255,255,255,0.0)');
  creaseGrad.addColorStop(1, 'rgba(0,0,0,0.18)');
  sCtx.fillStyle = creaseGrad;
  sCtx.fillRect(0, 110, 1024, 100);

  // Sweeping diagonal WRC geometric livery stripes
  sCtx.save();
  sCtx.fillStyle = accentCss;
  sCtx.beginPath();
  sCtx.moveTo(0, 390);
  sCtx.lineTo(1024, 240);
  sCtx.lineTo(1024, 330);
  sCtx.lineTo(0, 455);
  sCtx.closePath();
  sCtx.fill();

  sCtx.fillStyle = stripeCss;
  sCtx.beginPath();
  sCtx.moveTo(0, 362);
  sCtx.lineTo(1024, 212);
  sCtx.lineTo(1024, 232);
  sCtx.lineTo(0, 382);
  sCtx.closePath();
  sCtx.fill();

  // Rear quarter motorsport slash graphic
  sCtx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  sCtx.beginPath();
  sCtx.moveTo(735, 0);
  sCtx.lineTo(870, 0);
  sCtx.lineTo(790, 512);
  sCtx.lineTo(655, 512);
  sCtx.closePath();
  sCtx.fill();
  sCtx.restore();

  // Official WRC Start Number Door Plate
  sCtx.fillStyle = '#f8fafc';
  sCtx.fillRect(390, 96, 236, 224);
  sCtx.fillStyle = accentCss;
  sCtx.fillRect(390, 96, 236, 44);
  sCtx.strokeStyle = '#0f172a';
  sCtx.lineWidth = 7;
  sCtx.strokeRect(393, 99, 230, 218);

  sCtx.fillStyle = '#0f172a';
  sCtx.font = '900 22px system-ui, -apple-system, sans-serif';
  sCtx.textAlign = 'center';
  sCtx.textBaseline = 'middle';
  sCtx.fillText('APEX WRC', 508, 119);

  sCtx.font = '900 132px system-ui, -apple-system, sans-serif';
  sCtx.fillText(livery.numberText, 508, 236);

  // Crisp motorsport sponsor decals along lower doors & quarter panel
  sCtx.fillStyle = '#f8fafc';
  sCtx.font = 'italic 900 34px system-ui, -apple-system, sans-serif';
  sCtx.textAlign = 'left';
  sCtx.fillText('TURBO 4WD', 110, 396);
  sCtx.font = '800 24px system-ui, -apple-system, sans-serif';
  sCtx.fillStyle = stripeCss;
  sCtx.fillText('RALLY ENGINEERING', 690, 412);

  // Realistic rally road dust / mud splatter along lower sill
  for (let i = 0; i < 650; i++) {
    const px = hash2(i, 1, 91) * 1024;
    const py = 395 + hash2(i, 2, 91) * 117;
    const rad = 1.5 + hash2(i, 3, 91) * 7.5;
    const alpha = 0.06 + hash2(i, 4, 91) * 0.18;
    sCtx.fillStyle = `rgba(92, 76, 58, ${alpha.toFixed(2)})`;
    sCtx.beginPath();
    sCtx.arc(px, py, rad, 0, Math.PI * 2);
    sCtx.fill();
  }

  // Crisp dark panel shutlines, door handle, fuel filler cap, and fender vents
  sCtx.strokeStyle = 'rgba(8, 12, 18, 0.72)';
  sCtx.lineWidth = 4;
  // Front door shutline
  sCtx.beginPath();
  sCtx.moveTo(260, 12);
  sCtx.lineTo(252, 470);
  sCtx.moveTo(680, 12);
  sCtx.lineTo(688, 470);
  sCtx.stroke();
  // Recessed black door handle
  sCtx.fillStyle = '#0f172a';
  sCtx.fillRect(580, 138, 66, 20);
  // Aero fender extractor vent slats behind front wheel
  for (let v = 0; v < 4; v++) {
    sCtx.fillStyle = '#0a0e14';
    sCtx.fillRect(142 + v * 18, 178 + v * 6, 9, 98);
  }
  // Aluminum racing fuel filler cap with 6 bolts
  sCtx.beginPath();
  sCtx.arc(845, 165, 24, 0, Math.PI * 2);
  sCtx.fillStyle = '#94a3b8';
  sCtx.fill();
  sCtx.lineWidth = 3;
  sCtx.stroke();

  const sideAlbedo = new THREE.CanvasTexture(sCanvas);
  sideAlbedo.colorSpace = THREE.SRGBColorSpace;
  sideAlbedo.anisotropy = 4;
  sideAlbedo.needsUpdate = true;

  // Side Height -> Normal Map (panel seams, door handle recess, vent slats, bolts)
  const snCanvas = document.createElement('canvas');
  snCanvas.width = 512;
  snCanvas.height = 256;
  const snCtx = snCanvas.getContext('2d')!;
  snCtx.fillStyle = '#808080';
  snCtx.fillRect(0, 0, 512, 256);
  snCtx.strokeStyle = '#202020';
  snCtx.lineWidth = 3;
  snCtx.beginPath();
  snCtx.moveTo(130, 4);
  snCtx.lineTo(126, 240);
  snCtx.moveTo(340, 4);
  snCtx.lineTo(344, 240);
  snCtx.stroke();
  // Body character crease ridge
  snCtx.fillStyle = '#a8a8a8';
  snCtx.fillRect(0, 62, 512, 16);
  snCtx.fillStyle = '#282828';
  snCtx.fillRect(290, 69, 33, 10);
  for (let v = 0; v < 4; v++) {
    snCtx.fillRect(71 + v * 9, 89 + v * 3, 5, 49);
  }
  snCtx.beginPath();
  snCtx.arc(422, 82, 12, 0, Math.PI * 2);
  snCtx.stroke();
  const sideNormal = deriveNormalFromHeightCanvas(snCanvas, 2.2);

  // Side Roughness Map (ultra-glossy top clearcoat ~0.12 -> dusty gritty lower sill ~0.78)
  const srCanvas = document.createElement('canvas');
  srCanvas.width = 512;
  srCanvas.height = 256;
  const srCtx = srCanvas.getContext('2d')!;
  const rGrad = srCtx.createLinearGradient(0, 0, 0, 256);
  rGrad.addColorStop(0.0, 'rgb(34,34,34)');
  rGrad.addColorStop(0.72, 'rgb(42,42,42)');
  rGrad.addColorStop(0.88, 'rgb(138,138,138)');
  rGrad.addColorStop(1.0, 'rgb(205,205,205)');
  srCtx.fillStyle = rGrad;
  srCtx.fillRect(0, 0, 512, 256);
  const sideRoughness = new THREE.CanvasTexture(srCanvas);
  sideRoughness.anisotropy = 4;
  sideRoughness.needsUpdate = true;

  // --- 2. HOOD & ROOF TOP LIVERY (1024x1024 Albedo + Normal) ---
  const hCanvas = document.createElement('canvas');
  hCanvas.width = 1024;
  hCanvas.height = 1024;
  const hCtx = hCanvas.getContext('2d')!;
  hCtx.fillStyle = baseCss;
  hCtx.fillRect(0, 0, 1024, 1024);

  // Twin rally racing stripes + center accent
  hCtx.fillStyle = stripeCss;
  hCtx.fillRect(432, 0, 160, 1024);
  hCtx.fillStyle = accentCss;
  hCtx.fillRect(392, 0, 28, 1024);
  hCtx.fillRect(604, 0, 28, 1024);

  // Carbon heat-extractor hood louvers left & right
  for (const lx of [172, 712]) {
    hCtx.fillStyle = '#11161f';
    hCtx.fillRect(lx, 210, 140, 210);
    hCtx.strokeStyle = '#334155';
    hCtx.lineWidth = 4;
    hCtx.strokeRect(lx, 210, 140, 210);
    for (let s = 0; s < 6; s++) {
      hCtx.fillStyle = '#05070a';
      hCtx.fillRect(lx + 14, 228 + s * 32, 112, 15);
    }
  }

  // Hood shutline seam & motorsport hood-lock pins
  hCtx.strokeStyle = 'rgba(10, 14, 20, 0.7)';
  hCtx.lineWidth = 5;
  hCtx.strokeRect(48, 36, 928, 952);
  for (const px of [150, 874]) {
    hCtx.beginPath();
    hCtx.arc(px, 118, 14, 0, Math.PI * 2);
    hCtx.fillStyle = '#cbd5e1';
    hCtx.fill();
    hCtx.stroke();
  }

  // Crisp sponsor header on front lip of hood
  hCtx.fillStyle = '#0f172a';
  hCtx.fillRect(280, 62, 464, 62);
  hCtx.fillStyle = '#f8fafc';
  hCtx.font = '900 36px system-ui, -apple-system, sans-serif';
  hCtx.textAlign = 'center';
  hCtx.textBaseline = 'middle';
  hCtx.fillText('APEX RALLY TEAM', 512, 94);

  const hoodAlbedo = new THREE.CanvasTexture(hCanvas);
  hoodAlbedo.colorSpace = THREE.SRGBColorSpace;
  hoodAlbedo.anisotropy = 4;
  hoodAlbedo.needsUpdate = true;

  const hnCanvas = document.createElement('canvas');
  hnCanvas.width = 512;
  hnCanvas.height = 512;
  const hnCtx = hnCanvas.getContext('2d')!;
  hnCtx.fillStyle = '#808080';
  hnCtx.fillRect(0, 0, 512, 512);
  hnCtx.strokeStyle = '#202020';
  hnCtx.lineWidth = 3;
  hnCtx.strokeRect(24, 18, 464, 476);
  for (const lx of [86, 356]) {
    for (let s = 0; s < 6; s++) {
      hnCtx.fillStyle = '#181818';
      hnCtx.fillRect(lx + 7, 114 + s * 16, 56, 8);
    }
  }
  const hoodNormal = deriveNormalFromHeightCanvas(hnCanvas, 2.4);

  // --- 3. REAR TAILGATE / BUMPER PLATE TEXTURE (1024x512) ---
  const rCanvas = document.createElement('canvas');
  rCanvas.width = 1024;
  rCanvas.height = 512;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = baseCss;
  rCtx.fillRect(0, 0, 1024, 512);

  // Dark gloss-black tail lamp surround fascia
  rCtx.fillStyle = '#0f172a';
  rCtx.fillRect(42, 42, 940, 126);

  // Accent stripe across rear hatch
  rCtx.fillStyle = accentCss;
  rCtx.fillRect(42, 168, 940, 22);

  // European Rally Plate ("APEX · 01")
  rCtx.fillStyle = '#f8fafc';
  rCtx.fillRect(362, 232, 300, 96);
  rCtx.fillStyle = '#1d4ed8';
  rCtx.fillRect(362, 232, 42, 96);
  rCtx.strokeStyle = '#0f172a';
  rCtx.lineWidth = 6;
  rCtx.strokeRect(365, 235, 294, 90);
  rCtx.fillStyle = '#ffffff';
  rCtx.font = '800 20px system-ui, sans-serif';
  rCtx.textAlign = 'center';
  rCtx.textBaseline = 'middle';
  rCtx.fillText('WRC', 383, 286);
  rCtx.fillStyle = '#0f172a';
  rCtx.font = '900 44px system-ui, -apple-system, sans-serif';
  rCtx.fillText(`APX · ${livery.numberText}`, 532, 282);

  // Lower bumper rally dust spray
  for (let i = 0; i < 420; i++) {
    const px = hash2(i, 5, 131) * 1024;
    const py = 360 + hash2(i, 6, 131) * 152;
    const rad = 2 + hash2(i, 7, 131) * 8;
    rCtx.fillStyle = `rgba(98, 82, 62, ${(0.08 + hash2(i, 8, 131) * 0.22).toFixed(2)})`;
    rCtx.beginPath();
    rCtx.arc(px, py, rad, 0, Math.PI * 2);
    rCtx.fill();
  }

  const rearAlbedo = new THREE.CanvasTexture(rCanvas);
  rearAlbedo.colorSpace = THREE.SRGBColorSpace;
  rearAlbedo.anisotropy = 4;
  rearAlbedo.needsUpdate = true;

  return {
    sideAlbedo,
    sideNormal,
    sideRoughness,
    hoodAlbedo,
    hoodNormal,
    rearAlbedo,
  };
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

  ctx.fillStyle = hexToCss(accentHex);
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
