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
    if (norm) {
      normals.set(norm.array as Float32Array, offset * 3);
    }
    if (uv) {
      uvs.set(uv.array as Float32Array, offset * 2);
    }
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
 * Generates furrowed pine bark albedo texture (256x256).
 */
export function createBarkTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#3b2b1e';
    ctx.fillRect(0, 0, size, size);
    for (let x = 0; x < size; x += 4) {
      const n = valueNoise2D(x * 0.14, 2.3);
      const shade = Math.round(34 + n * 38);
      ctx.fillStyle = `rgb(${shade + 18}, ${shade + 6}, ${Math.max(12, shade - 4)})`;
      ctx.fillRect(x, 0, 3, size);
    }
    for (let i = 0; i < 420; i++) {
      const rx = hash2(i, 1.1) * size;
      const ry = hash2(i, 2.7) * size;
      const h = 14 + hash2(i, 3.3) * 34;
      ctx.fillStyle = hash2(i, 4.9) > 0.5 ? 'rgba(20,13,8,0.45)' : 'rgba(92,68,48,0.28)';
      ctx.fillRect(rx, ry, 2.2, h);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates organic needle-cluster pine foliage texture (256x256) with winter snow dusting or damp forest sheen.
 */
export function createPineFoliageTexture(isWinter: boolean): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = isWinter ? '#233b30' : '#18321e';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 1600; i++) {
      const x = hash2(i, 1.7) * size;
      const y = hash2(i, 3.1) * size;
      const len = 5 + hash2(i, 5.2) * 10;
      const ang = (hash2(i, 7.4) - 0.5) * 1.4 + Math.PI * 0.5;
      const bright = hash2(i, 9.1);
      if (isWinter && bright > 0.72) {
        ctx.strokeStyle = 'rgba(232, 244, 252, 0.75)';
      } else if (isWinter) {
        ctx.strokeStyle = bright > 0.4 ? '#2d5041' : '#1a2f27';
      } else {
        ctx.strokeStyle = bright > 0.65 ? '#2b5732' : bright > 0.3 ? '#1e4024' : '#122616';
      }
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates stratified Saharan sandstone rock texture with warm sedimentary bands.
 */
export function createSandstoneTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    for (let y = 0; y < size; y++) {
      const strata =
        Math.sin(y * 0.14) * 0.5 +
        Math.sin(y * 0.39 + 1.4) * 0.3 +
        (valueNoise2D(2.1, y * 0.09) - 0.5) * 0.6;
      const r = Math.max(95, Math.min(225, Math.round(172 + strata * 26)));
      const g = Math.max(62, Math.min(170, Math.round(118 + strata * 20)));
      const b = Math.max(38, Math.min(125, Math.round(74 + strata * 14)));
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(0, y, size, 1);
    }
    for (let i = 0; i < 900; i++) {
      const x = hash2(i, 2.1) * size;
      const y = hash2(i, 4.3) * size;
      const w = 4 + hash2(i, 6.5) * 18;
      ctx.fillStyle = hash2(i, 8.7) > 0.5 ? 'rgba(65,38,20,0.16)' : 'rgba(242,202,148,0.14)';
      ctx.fillRect(x, y, w, 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a crisp reflective rally corner chevron sign texture (red/white or desert amber/black).
 */
export function createChevronBoardTexture(isDesert: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = isDesert ? '#111827' : '#f8fafc';
    ctx.fillRect(0, 0, 256, 128);

    ctx.fillStyle = isDesert ? '#f59e0b' : '#dc2626';
    for (let offset = -40; offset < 280; offset += 82) {
      ctx.beginPath();
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset + 44, 0);
      ctx.lineTo(offset + 76, 64);
      ctx.lineTo(offset + 44, 128);
      ctx.lineTo(offset, 128);
      ctx.lineTo(offset + 32, 64);
      ctx.closePath();
      ctx.fill();
    }

    // Crisp metallic border
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, 250, 122);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a crisp photorealistic WRC-style Start/Finish gantry banner texture.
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

    // Checkered rally endcaps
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

    // Center typography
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
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds an organic 4-tier drooping spruce/fir canopy geometry with irregular branch lobes
 * and realistic vertex-color vertical shading + winter snow-cap dusting.
 * Origin sits at the tree base (Y = 0) so trunk + canopy share identical instance transforms.
 */
export function buildOrganicConiferCanopyGeometry(isWinter: boolean): THREE.BufferGeometry {
  const tiers = [
    { yBase: 1.85, height: 2.85, radius: 2.25, lobes: 9, phase: 0.0, snowBias: 0.25 },
    { yBase: 3.35, height: 2.65, radius: 1.82, lobes: 8, phase: 0.6, snowBias: 0.55 },
    { yBase: 4.75, height: 2.45, radius: 1.38, lobes: 7, phase: 1.3, snowBias: 0.82 },
    { yBase: 6.05, height: 2.15, radius: 0.88, lobes: 6, phase: 2.1, snowBias: 1.0 },
  ];

  const parts: THREE.BufferGeometry[] = [];
  const baseDark = new THREE.Color(isWinter ? 0x1e382e : 0x142c19);
  const midGreen = new THREE.Color(isWinter ? 0x2f5343 : 0x244c2b);
  const tipTint = new THREE.Color(isWinter ? 0xeaf4fc : 0x346638);
  const tmpColor = new THREE.Color();

  for (const tier of tiers) {
    const radialSegs = 14;
    const heightSegs = 4;
    const geo = new THREE.ConeGeometry(tier.radius, tier.height, radialSegs, heightSegs, false);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colArr = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i); // [-height/2, +height/2]
      let z = pos.getZ(i);

      const hNorm = (y + tier.height * 0.5) / tier.height; // 0 = skirt rim, 1 = tip
      const angle = Math.atan2(z, x);
      const r = Math.hypot(x, z);

      // Organic bough scalloping & downward branch droop near outer skirt
      const lobe = 0.84 + 0.22 * Math.sin(angle * tier.lobes + tier.phase) + 0.08 * Math.cos(angle * (tier.lobes * 2 - 1));
      const flare = 1.0 + (1.0 - hNorm) * 0.14;
      if (r > 0.001) {
        x *= lobe * flare;
        z *= lobe * flare;
      }
      const droop = (1.0 - hNorm) * (1.0 - hNorm) * (0.28 + 0.14 * Math.sin(angle * tier.lobes + tier.phase));
      y = y + tier.yBase + tier.height * 0.5 - droop;

      pos.setXYZ(i, x, y, z);

      // Vertical ambient occlusion + top-surface snow/sunlight tinting
      tmpColor.copy(baseDark).lerp(midGreen, Math.min(1, hNorm * 1.15));
      if (isWinter) {
        const snowAmount = Math.max(0, (hNorm - 0.18) * 1.15) * tier.snowBias;
        tmpColor.lerp(tipTint, Math.min(0.95, snowAmount));
      } else {
        const sunRim = Math.max(0, hNorm - 0.35) * 0.65 * tier.snowBias;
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
    // Slight root flare near ground
    const rootFlare = y < 0.6 ? 1.0 + (0.6 - y) * 0.45 : 1.0;
    pos.setXYZ(i, x * rootFlare, y, z * rootFlare);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an organically displaced, stratified sandstone desert boulder/monolith geometry
 * using subdivided icosahedron + terraced rock noise + warm ochre/shadow vertex colors.
 */
export function buildOrganicSandstoneRockGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(2.1, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  const shadowTone = new THREE.Color(0x6e4226);
  const midTone = new THREE.Color(0xb87642);
  const sunTone = new THREE.Color(0xdba56a);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const len = Math.max(0.001, Math.hypot(x, y, z));
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;

    // Sedimentary wind-eroded strata + jagged fractures
    const strata = Math.sin(ny * 10.5) * 0.08 + Math.sin(ny * 21.0 + 0.8) * 0.035;
    const crag = (valueNoise2D(nx * 2.8 + 4.1, nz * 2.8 + ny * 1.9) - 0.5) * 0.34;
    const flatTop = ny > 0.58 ? (ny - 0.58) * 0.55 : 0;
    const scale = 1.0 + strata + crag - flatTop;

    pos.setXYZ(i, x * scale, y * scale * 0.82, z * scale);

    // Height & strata shading
    const h = Math.max(0, Math.min(1, ny * 0.5 + 0.5));
    tmp.copy(shadowTone).lerp(midTone, Math.min(1, h * 1.2)).lerp(sunTone, Math.max(0, h - 0.52) * 1.2 + strata * 1.5);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an organic spiky desert scrub tuft (agave / dry bush) with origin at Y = 0.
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
 * surrounding the entire rally stage with ridged multi-octave FBM peaks and biome vertex colors.
 */
export function buildMountainHorizonRing(
  biome: BiomeId,
  centerX: number,
  centerZ: number
): { mesh: THREE.Mesh; geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial } {
  const angularSegs = 144;
  const radialRings = 8;
  const innerRadius = 215;
  const outerRadius = 465;

  const vertsPerRing = angularSegs + 1;
  const vertCount = (radialRings + 1) * vertsPerRing;
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  const valleyColor = new THREE.Color(
    biome === 'winter' ? 0x5c7185 : biome === 'desert' ? 0xb5804a : 0x1c2c24
  );
  const midSlopeColor = new THREE.Color(
    biome === 'winter' ? 0x798fa3 : biome === 'desert' ? 0xcf9458 : 0x2b3e33
  );
  const peakColor = new THREE.Color(
    biome === 'winter' ? 0xf2f7fc : biome === 'desert' ? 0xe6be86 : 0x4b5c58
  );
  const tmpColor = new THREE.Color();

  const seedOff = biome === 'winter' ? 11.3 : biome === 'desert' ? 47.7 : 83.2;
  const maxPeakHeight = biome === 'winter' ? 118 : biome === 'desert' ? 56 : 78;

  for (let r = 0; r <= radialRings; r++) {
    const rt = r / radialRings; // 0 = inner skirt, 1 = outer skirt
    const radius = innerRadius + (outerRadius - innerRadius) * rt;
    // Smooth mountain ridge envelope: tapers gently to ground at inner & outer borders
    const envelope = Math.sin(rt * Math.PI);
    const ridgeWeight = Math.pow(envelope, 0.85);

    for (let a = 0; a <= angularSegs; a++) {
      const ang = (a / angularSegs) * Math.PI * 2;
      const wx = centerX + Math.cos(ang) * radius;
      const wz = centerZ + Math.sin(ang) * radius;

      // Seamless periodic sampling via world coordinates
      const primary = ridgedFbm2D(wx * 0.0046 + seedOff, wz * 0.0046 + seedOff, 5);
      const detail = ridgedFbm2D(wx * 0.014 + seedOff * 2, wz * 0.014, 3);
      const silhouette =
        biome === 'desert'
          ? Math.pow(primary, 0.9) * 0.72 + detail * 0.28
          : Math.pow(primary, 1.35) * 0.82 + detail * 0.18;

      const y = -7.5 + ridgeWeight * (14 + silhouette * maxPeakHeight);

      const idx = r * vertsPerRing + a;
      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = wz;

      uvs[idx * 2] = (a / angularSegs) * 24;
      uvs[idx * 2 + 1] = rt * 4;

      const elevNorm = Math.max(0, Math.min(1, (y + 6) / (maxPeakHeight * 0.88)));
      if (biome === 'winter') {
        // Sharp alpine snowline with rocky granite ribs beneath
        const snowBlend = Math.max(0, Math.min(1, (elevNorm - 0.36 + (detail - 0.5) * 0.18) * 2.6));
        tmpColor.copy(valleyColor).lerp(midSlopeColor, Math.min(1, elevNorm * 1.4)).lerp(peakColor, snowBlend);
      } else if (biome === 'desert') {
        // Warm sedimentary canyon bands & sunlit dune crests
        const band = Math.sin(y * 0.24) * 0.1;
        tmpColor.copy(valleyColor).lerp(midSlopeColor, Math.min(1, elevNorm + 0.25 + band)).lerp(peakColor, Math.max(0, elevNorm - 0.45) * 1.3);
      } else {
        // Layered misty Black Forest ridges
        tmpColor.copy(valleyColor).lerp(midSlopeColor, Math.min(1, elevNorm * 1.15)).lerp(peakColor, Math.max(0, elevNorm - 0.55) * 1.2);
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

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: biome === 'winter' ? 0.84 : 0.94,
    metalness: 0.02,
    flatShading: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `MountainHorizon_${biome}`;
  mesh.receiveShadow = false;
  mesh.castShadow = false;

  return { mesh, geometry, material };
}
