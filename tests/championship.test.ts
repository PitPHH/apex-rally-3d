import assert from 'node:assert/strict';
import { AI_RACER_PROFILES, ALL_RACER_PROFILES } from '../src/ai/RacerProfiles.ts';
import {
  CHAMPIONSHIP_STAGES,
  ChampionshipManager,
  POINTS_BY_POSITION,
} from '../src/engine/ChampionshipManager.ts';
import { RaceSession } from '../src/engine/RaceSession.ts';
import { StorageService, type StorageLike } from '../src/engine/StorageService.ts';
import { resolveCarToCarCollisions } from '../src/physics/CarCollision.ts';
import { DIFFICULTY_PRESETS } from '../src/physics/DifficultyConfig.ts';
import { RallyCarPhysics } from '../src/physics/RallyCarPhysics.ts';
import { SURFACES } from '../src/physics/SurfaceConfig.ts';
import { TRACK_DEFINITIONS } from '../src/tracks/TrackDefinitions.ts';
import {
  sampleClosedCatmullRomPoints,
  TrackSpatialIndex,
} from '../src/tracks/TrackSpatialIndex.ts';

const DT = 1 / 120;

function createMockStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => {
      store.delete(k);
    },
  };
}

console.log('--- Step 4 AI, Difficulty & Championship Verification ---');

// 1. Verify 5 distinct AI profiles (unique names, numbers, liveries)
{
  assert.equal(AI_RACER_PROFILES.length, 5, 'Expected exactly 5 AI rivals');
  assert.equal(ALL_RACER_PROFILES.length, 6, 'Expected 6 total racers (Player + 5 AI)');
  const numbers = new Set(ALL_RACER_PROFILES.map((p) => p.livery.numberText));
  const colors = new Set(ALL_RACER_PROFILES.map((p) => p.livery.primaryColor));
  assert.equal(numbers.size, 6, 'All 6 cars must have distinct start numbers');
  assert.equal(colors.size, 6, 'All 6 cars must have distinct primary liveries');
  console.log('PASS [5 Distinct AI Rivals]: 6 unique numbers & Clearcoat liveries verified');
}

// 2. Verify Amateur vs Profi player physics assists
{
  const ama = new RallyCarPhysics();
  const pro = new RallyCarPhysics();
  const amaCfg = DIFFICULTY_PRESETS.amateur;
  const proCfg = DIFFICULTY_PRESETS.profi;

  assert.equal(proCfg.playerStabilityAssist, 0, 'Profi must have zero stability assist');
  assert.ok(amaCfg.playerStabilityAssist > 0.5, 'Amateur must have active stability assist');

  let amaMaxYaw = 0;
  let proMaxYaw = 0;
  for (let i = 0; i < 240; i++) {
    ama.step({ throttle: 1, brake: 0, steer: 0, handbrake: false }, DT, SURFACES.mud, 0, {
      stabilityAssist: amaCfg.playerStabilityAssist,
      gripMultiplier: amaCfg.playerGripMultiplier,
      lateralGripMultiplier: amaCfg.playerLateralGripMultiplier,
      instabilityScale: amaCfg.playerInstabilityScale,
    });
    pro.step({ throttle: 1, brake: 0, steer: 0, handbrake: false }, DT, SURFACES.mud, 0, {
      stabilityAssist: proCfg.playerStabilityAssist,
      gripMultiplier: proCfg.playerGripMultiplier,
      lateralGripMultiplier: proCfg.playerLateralGripMultiplier,
      instabilityScale: proCfg.playerInstabilityScale,
    });
    amaMaxYaw = Math.max(amaMaxYaw, Math.abs(ama.state.yawRate));
    proMaxYaw = Math.max(proMaxYaw, Math.abs(pro.state.yawRate));
  }

  assert.ok(
    ama.state.speedKmh > pro.state.speedKmh,
    `Amateur traction bonus should accelerate faster on mud: ama=${ama.state.speedKmh.toFixed(1)} vs pro=${pro.state.speedKmh.toFixed(1)}`
  );
  assert.ok(
    proMaxYaw > amaMaxYaw * 1.4,
    `Profi mud instability should be significantly livelier than Amateur: pro=${proMaxYaw.toFixed(3)} vs ama=${amaMaxYaw.toFixed(3)}`
  );
  console.log(
    `PASS [Amateur vs Profi Player]: Mud speed Ama=${ama.state.speedKmh.toFixed(1)} > Pro=${pro.state.speedKmh.toFixed(1)} km/h | Mud wiggle Pro=${proMaxYaw.toFixed(3)} > Ama=${amaMaxYaw.toFixed(3)}`
  );
}

// 3. Verify 5 AI cars drive cleanly around all 3 biomes & Profi AI is faster than Amateur AI
{
  const simAiDistance = (biome: 'winter' | 'desert' | 'mud_forest', diff: 'amateur' | 'profi', seconds: number) => {
    const def = TRACK_DEFINITIONS[biome];
    const spatial = new TrackSpatialIndex(def, sampleClosedCatmullRomPoints(def.controlPoints, 360));
    const session = new RaceSession(3);
    session.setDifficulty(diff);
    session.setupGrid(spatial, 'racing');

    const startProgress = new Map(session.entrants.map((e) => [e.profile.id, e.totalProgress]));

    const steps = Math.round(seconds / DT);
    for (let s = 0; s < steps; s++) {
      // Hold player stationary on grid with handbrake so AI cars overtake cleanly around a stalled car
      session.stepFixed({ throttle: 0, brake: 0, steer: 0, handbrake: true }, spatial, DT);
    }

    const aiEntrants = session.entrants.filter((e) => !e.profile.isPlayer);
    let minDriven = Infinity;
    let sumDriven = 0;
    for (const ai of aiEntrants) {
      assert.ok(
        Math.abs(ai.lateralOffsetM) <= def.wallHalfWidthM + 0.2,
        `AI ${ai.profile.name} stayed within ${biome} track walls`
      );
      const driven = (ai.totalProgress - (startProgress.get(ai.profile.id) ?? 0)) * spatial.totalLengthM;
      minDriven = Math.min(minDriven, driven);
      sumDriven += driven;
    }
    return {
      avgMeters: sumDriven / aiEntrants.length,
      minMeters: minDriven,
    };
  };

  for (const biome of CHAMPIONSHIP_STAGES) {
    const amaStats = simAiDistance(biome, 'amateur', 14);
    const proStats = simAiDistance(biome, 'profi', 14);
    assert.ok(
      amaStats.minMeters > 120 && proStats.minMeters > 140,
      `All 5 AI cars should cover >120m cleanly on ${biome} in 14s (amaMin=${amaStats.minMeters.toFixed(0)}m, proMin=${proStats.minMeters.toFixed(0)}m)`
    );
    assert.ok(
      proStats.avgMeters > amaStats.avgMeters + 15,
      `Profi AI should be clearly faster than Amateur AI on ${biome}: pro=${proStats.avgMeters.toFixed(0)}m vs ama=${amaStats.avgMeters.toFixed(0)}m`
    );
    console.log(
      `PASS [5-AI Race ${biome.padEnd(10)}]: 14s avg dist Profi=${proStats.avgMeters.toFixed(0)}m > Amateur=${amaStats.avgMeters.toFixed(0)}m (min=${proStats.minMeters.toFixed(0)}m)`
    );
  }
}

// 4. Verify Car-to-Car soft collision separation
{
  const carA = new RallyCarPhysics();
  const carB = new RallyCarPhysics();
  carA.reset(0, 0, 0, 0);
  carB.reset(1.0, 0, 0, 0); // Overlapping horizontally (radius sum = 2.96m)
  carA.state.vx = 10;
  carB.state.vx = -10;

  const contacts = resolveCarToCarCollisions([carA.state, carB.state]);
  assert.equal(contacts, 1, 'Expected 1 car-to-car contact resolved');
  const distAfter = Math.hypot(carB.state.x - carA.state.x, carB.state.z - carA.state.z);
  assert.ok(distAfter >= 2.9, `Expected cars pushed apart cleanly, got dist=${distAfter.toFixed(2)}m`);
  assert.ok(carA.state.vx < 0 && carB.state.vx > 0, 'Expected elastic velocity exchange on collision');
  console.log(`PASS [Car-to-Car Collision]: separated 1.00m -> ${distAfter.toFixed(2)}m cleanly`);
}

// 5. Verify full 3-Stage Championship, 10-6-4-3-2-1 scoring, Podium & localStorage roundtrip
{
  const backend = createMockStorage();
  const storage = new StorageService(backend);
  const champ = new ChampionshipManager(storage);

  champ.startNewChampionship('profi');
  assert.equal(champ.hasActiveChampionship(), true);
  assert.equal(champ.getCurrentBiome(), 'winter');

  // Simulate completing Stage 1 (Winter), Stage 2 (Desert), Stage 3 (Mud Forest)
  const stageOrders = [
    ['player', 'ai-lindqvist', 'ai-moreau', 'ai-takahashi', 'ai-rossi', 'ai-lindholm'],
    ['ai-lindqvist', 'player', 'ai-moreau', 'ai-takahashi', 'ai-rossi', 'ai-lindholm'],
    ['player', 'ai-moreau', 'ai-lindqvist', 'ai-takahashi', 'ai-lindholm', 'ai-rossi'],
  ];

  let finalStandings = champ.getSortedStandings();
  for (let s = 0; s < 3; s++) {
    const order = stageOrders[s]!;
    const results = order.map((driverId, idx) => {
      const profile = ALL_RACER_PROFILES.find((p) => p.id === driverId)!;
      return {
        driverId,
        name: profile.name,
        numberText: profile.livery.numberText,
        isPlayer: profile.isPlayer,
        position: idx + 1,
        totalTimeSec: 110 + idx * 2.5,
        bestLapSec: 35 + idx * 0.8,
        pointsEarned: POINTS_BY_POSITION[idx]!,
      };
    });

    const outcome = champ.recordStageFinish(results);
    finalStandings = outcome.standings;

    if (s < 2) {
      assert.equal(outcome.isChampionshipComplete, false);
      assert.equal(outcome.nextBiome, CHAMPIONSHIP_STAGES[s + 1]);
    } else {
      assert.equal(outcome.isChampionshipComplete, true);
      assert.equal(outcome.nextBiome, null);
    }
  }

  // Player finished 1st (+10), 2nd (+6), 1st (+10) = 26 points!
  // Lindqvist finished 2nd (+6), 1st (+10), 3rd (+4) = 20 points!
  assert.equal(finalStandings[0]!.driverId, 'player', 'Player should be overall Champion');
  assert.equal(finalStandings[0]!.points, 26, 'Player should have 26 total points');
  assert.equal(finalStandings[1]!.driverId, 'ai-lindqvist', 'Lindqvist should be 2nd overall');
  assert.equal(finalStandings[1]!.points, 20, 'Lindqvist should have 20 total points');

  // Verify localStorage persistence reload in a brand-new StorageService instance
  storage.recordBestLap('winter', 34.82);
  const reloadedStorage = new StorageService(backend);
  assert.equal(reloadedStorage.getDifficulty(), 'profi', 'Persisted difficulty must survive reload');
  assert.equal(reloadedStorage.getBestLap('winter'), 34.82, 'Persisted best lap must survive reload');
  assert.equal(
    reloadedStorage.getActiveChampionship()?.stageResults.length,
    3,
    'Persisted championship stage results must survive reload'
  );

  console.log(
    `PASS [3-Stage Championship & Persistence]: Champion=${finalStandings[0]!.name} (${finalStandings[0]!.points} pts), 2nd=${finalStandings[1]!.name} (${finalStandings[1]!.points} pts), localStorage OK`
  );
}

console.log('\nAll Step 4 AI, Difficulty & Championship tests passed!');
