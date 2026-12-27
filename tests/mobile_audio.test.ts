import assert from 'node:assert/strict';
import { computeEngineAudioParams } from '../src/engine/AudioEngine.ts';
import { GRAPHICS_PRESETS } from '../src/engine/GraphicsConfig.ts';
import { StorageService, type StorageLike } from '../src/engine/StorageService.ts';
import { SURFACES } from '../src/physics/SurfaceConfig.ts';
import { computeTiltSteer } from '../src/ui/TouchControls.ts';

function createMockStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

console.log('--- Step 5 Mobile UX, Web Audio & Graphics Presets Tests ---');

// 1. Verify High & Ultra graphics presets match iPhone Safari performance specs
{
  const high = GRAPHICS_PRESETS.high;
  const ultra = GRAPHICS_PRESETS.ultra;

  assert.equal(high.textureResolution, 1024, 'High preset must use 1024px textures');
  assert.equal(high.pomEnabled, true, 'High preset must keep POM active');
  assert.equal(high.reflectionUpdateInterval, 4, 'High preset must update CubeCamera every 4 frames');

  assert.equal(ultra.textureResolution, 2048, 'Ultra preset must use 2048px textures');
  assert.ok(ultra.pomMaxLayers > high.pomMaxLayers, 'Ultra preset must use higher POM layer steps');
  assert.equal(ultra.reflectionUpdateInterval, 2, 'Ultra preset must update CubeCamera every 2 frames');

  console.log(
    `PASS [Graphics Presets]: Hoch=(${high.textureResolution}px, POM ${high.pomMinLayers}-${high.pomMaxLayers}, Refl 1/${high.reflectionUpdateInterval}f) | Ultra=(${ultra.textureResolution}px, POM ${ultra.pomMinLayers}-${ultra.pomMaxLayers}, Refl 1/${ultra.reflectionUpdateInterval}f)`
  );
}

// 2. Verify persisted settings roundtrip in localStorage
{
  const backend = createMockStorage();
  const s1 = new StorageService(backend);
  s1.updateSettings({
    graphicsQuality: 'high',
    showFps: true,
    soundEnabled: false,
    tiltSteering: true,
  });

  const s2 = new StorageService(backend);
  const loaded = s2.getSettings();
  assert.equal(loaded.graphicsQuality, 'high');
  assert.equal(loaded.showFps, true);
  assert.equal(loaded.soundEnabled, false);
  assert.equal(loaded.tiltSteering, true);
  console.log('PASS [Settings Persistence]: graphicsQuality, showFps, soundEnabled, tiltSteering OK');
}

// 3. Verify procedural Web Audio synth frequency, timbre, turbo & surface drift scaling
{
  const idle = computeEngineAudioParams(
    {
      rpm: 1100,
      rpmNormalized: 0.02,
      gear: 1,
      speedKmh: 0,
      driftAngleDeg: 0,
      handbrakeActive: false,
      wheelSlip: [0, 0, 0, 0],
      surface: SURFACES.snow,
    },
    0
  );

  const highRpmDriftSnow = computeEngineAudioParams(
    {
      rpm: 7600,
      rpmNormalized: 0.92,
      gear: 4,
      speedKmh: 120,
      driftAngleDeg: 36,
      handbrakeActive: true,
      wheelSlip: [0.5, 0.5, 1.0, 1.0],
      surface: SURFACES.snow,
    },
    1
  );

  const driftMud = computeEngineAudioParams(
    {
      rpm: 6200,
      rpmNormalized: 0.72,
      gear: 3,
      speedKmh: 85,
      driftAngleDeg: 30,
      handbrakeActive: false,
      wheelSlip: [0.4, 0.4, 0.9, 0.9],
      surface: SURFACES.mud,
    },
    0.8
  );

  assert.ok(highRpmDriftSnow.baseFreqHz > idle.baseFreqHz * 3, 'Engine frequency must scale sharply with RPM/gear');
  assert.ok(highRpmDriftSnow.filterCutoffHz > idle.filterCutoffHz * 4, 'Filter timbre must open under load');
  assert.ok(highRpmDriftSnow.turboGain > 0.015 && idle.turboGain === 0, 'Turbo whine must spool at high RPM');
  assert.ok(highRpmDriftSnow.skidGain > 0.12 && idle.skidGain === 0, 'Drift noise must activate during slides');
  assert.ok(highRpmDriftSnow.skidFreqHz > driftMud.skidFreqHz + 1000, 'Snow drift hiss must sit higher than wet mud splash');

  console.log(
    `PASS [Procedural Audio Synth]: Idle=${idle.baseFreqHz.toFixed(0)}Hz -> 4th/Redline=${highRpmDriftSnow.baseFreqHz.toFixed(0)}Hz | Skid Snow=${highRpmDriftSnow.skidFreqHz.toFixed(0)}Hz vs Mud=${driftMud.skidFreqHz.toFixed(0)}Hz`
  );
}

// 4. Verify iPhone landscape Gyroscope tilt steering orientation & deadzone math
{
  assert.equal(computeTiltSteer(2.0, 0, 90), 0, 'Small tilt inside deadzone must return 0');
  const rightLandscape90 = computeTiltSteer(16, 0, 90);
  const rightLandscape270 = computeTiltSteer(16, 0, 270);
  assert.ok(rightLandscape90 > 0.45 && rightLandscape90 < 0.7, `Expected ~0.55 steer at 16° tilt, got ${rightLandscape90}`);
  assert.ok(Math.abs(rightLandscape90 + rightLandscape270) < 1e-6, 'Landscape-right (270°) must invert beta sign cleanly');
  assert.equal(computeTiltSteer(45, 0, 90), 1, 'Extreme tilt must clamp to +1');
  assert.equal(computeTiltSteer(-45, 0, 90), -1, 'Extreme negative tilt must clamp to -1');
  console.log(`PASS [iPhone Gyro Tilt Math]: deadzone=0, 16°(90°)=+${rightLandscape90.toFixed(2)}, 16°(270°)=${rightLandscape270.toFixed(2)}`);
}

console.log('\nAll Step 5 Mobile UX, Audio & Graphics Preset tests passed!');
