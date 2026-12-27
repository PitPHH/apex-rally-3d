import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { generateRawPbrBuffers } from '../src/shaders/PbrTextureGenerator.ts';
import type { SurfaceType } from '../src/physics/SurfaceConfig.ts';

const ALL_SURFACES: readonly SurfaceType[] = ['gravel', 'tarmac', 'snow', 'sand', 'mud'];

function analyzeBuffers(surface: SurfaceType, size: number) {
  const t0 = performance.now();
  const buf = generateRawPbrBuffers(surface, size);
  const elapsedMs = performance.now() - t0;

  const expectedLen = size * size * 4;
  assert.equal(buf.albedo.length, expectedLen, `${surface} albedo byte length`);
  assert.equal(buf.normal.length, expectedLen, `${surface} normal byte length`);
  assert.equal(buf.roughness.length, expectedLen, `${surface} roughness byte length`);
  assert.equal(buf.height.length, expectedLen, `${surface} height byte length`);

  let minH = 255;
  let maxH = 0;
  let minRough = 255;
  let maxRough = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let maxNormalLenErr = 0;

  const stride = Math.max(1, Math.floor(size / 128));
  let samples = 0;

  for (let y = 0; y < size; y += stride) {
    for (let x = 0; x < size; x += stride) {
      const i = (y * size + x) * 4;
      const h = buf.height[i]!;
      const r = buf.roughness[i]!;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
      if (r < minRough) minRough = r;
      if (r > maxRough) maxRough = r;

      sumR += buf.albedo[i]! / 255;
      sumG += buf.albedo[i + 1]! / 255;
      sumB += buf.albedo[i + 2]! / 255;

      const nx = (buf.normal[i]! / 255) * 2 - 1;
      const ny = (buf.normal[i + 1]! / 255) * 2 - 1;
      const nz = (buf.normal[i + 2]! / 255) * 2 - 1;
      assert.ok(nz > 0, `${surface} normal Z must face upward (>0), got ${nz}`);
      const lenErr = Math.abs(Math.hypot(nx, ny, nz) - 1.0);
      if (lenErr > maxNormalLenErr) maxNormalLenErr = lenErr;
      samples++;
    }
  }

  assert.ok(maxNormalLenErr < 0.04, `${surface} normal map unit length error too high: ${maxNormalLenErr}`);

  // Seamlessness check: average height difference across wrapped borders must be small & smooth
  let edgeDiffX = 0;
  let edgeDiffY = 0;
  for (let k = 0; k < size; k++) {
    const leftH = buf.height[(k * size + 0) * 4]!;
    const rightH = buf.height[(k * size + (size - 1)) * 4]!;
    edgeDiffX += Math.abs(leftH - rightH);

    const topH = buf.height[(0 * size + k) * 4]!;
    const bottomH = buf.height[((size - 1) * size + k) * 4]!;
    edgeDiffY += Math.abs(topH - bottomH);
  }
  const avgSeamX = edgeDiffX / size;
  const avgSeamY = edgeDiffY / size;
  assert.ok(avgSeamX < 8 && avgSeamY < 8, `${surface} border discontinuity detected: seamX=${avgSeamX.toFixed(2)}, seamY=${avgSeamY.toFixed(2)}`);

  return {
    elapsedMs,
    minH: minH / 255,
    maxH: maxH / 255,
    minRough: minRough / 255,
    maxRough: maxRough / 255,
    meanR: sumR / samples,
    meanG: sumG / samples,
    meanB: sumB / samples,
    avgSeamX,
    avgSeamY,
  };
}

// Test all 5 surfaces at 1024x1024
console.log('--- PBR Generator Verification (1024x1024) ---');
for (const surface of ALL_SURFACES) {
  const stats = analyzeBuffers(surface, 1024);

  if (surface === 'mud') {
    assert.ok(stats.minRough < 0.12, `Mud should have glossy wet puddles (minRough < 0.12), got ${stats.minRough.toFixed(2)}`);
    assert.ok(stats.maxH - stats.minH > 0.35, `Mud should have deep tire ruts, got span ${(stats.maxH - stats.minH).toFixed(2)}`);
  } else if (surface === 'snow') {
    assert.ok(stats.meanB > 0.72, `Snow/Ice should have bright cool albedo, got meanB=${stats.meanB.toFixed(2)}`);
    assert.ok(stats.minRough < 0.28 && stats.maxRough > 0.78, `Snow/Ice should mix glazed ice and powder snow`);
  } else if (surface === 'sand') {
    assert.ok(stats.meanR > stats.meanG && stats.meanG > stats.meanB, `Desert sand must have warm golden hue`);
    assert.ok(stats.maxH - stats.minH > 0.4, `Desert sand should have strong ripple/rut height relief`);
  } else if (surface === 'tarmac') {
    assert.ok(stats.meanR < 0.32, `Tarmac should be dark asphalt, got meanR=${stats.meanR.toFixed(2)}`);
  }

  console.log(
    `PASS [${surface.padEnd(6)} 1024]: ${stats.elapsedMs.toFixed(0)}ms | H=[${stats.minH.toFixed(2)}..${stats.maxH.toFixed(2)}] | Rough=[${stats.minRough.toFixed(2)}..${stats.maxRough.toFixed(2)}] | Seam=(${stats.avgSeamX.toFixed(2)}, ${stats.avgSeamY.toFixed(2)})`
  );
}

// Verify 2048x2048 high-res mode works cleanly and fast
console.log('\n--- High-Res 2048x2048 Verification ---');
const hiRes = analyzeBuffers('mud', 2048);
console.log(
  `PASS [mud    2048]: ${hiRes.elapsedMs.toFixed(0)}ms | H=[${hiRes.minH.toFixed(2)}..${hiRes.maxH.toFixed(2)}] | Rough=[${hiRes.minRough.toFixed(2)}..${hiRes.maxRough.toFixed(2)}] | Seam=(${hiRes.avgSeamX.toFixed(2)}, ${hiRes.avgSeamY.toFixed(2)})`
);

console.log('\nAll Step 2 PBR texture generator tests passed!');
