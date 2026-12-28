import './style.css';
import * as THREE from 'three';
import { ALL_RACER_PROFILES } from './ai/RacerProfiles.ts';
import { AssetManager, type BiomeAssetPack, type CoreAssetPack } from './engine/AssetManager.ts';
import { AudioEngine } from './engine/AudioEngine.ts';
import {
  CHAMPIONSHIP_STAGES,
  ChampionshipManager,
  LAPS_PER_RACE,
} from './engine/ChampionshipManager.ts';
import { ChaseCamera } from './engine/ChaseCamera.ts';
import { GameEngine } from './engine/GameEngine.ts';
import { GRAPHICS_PRESETS, type GraphicsQualityId } from './engine/GraphicsConfig.ts';
import { InputManager } from './engine/InputManager.ts';
import { LightingSystem } from './engine/LightingSystem.ts';
import { ParticleSystem } from './engine/ParticleSystem.ts';
import { PostProcessingPipeline } from './engine/PostProcessing.ts';
import { RaceSession } from './engine/RaceSession.ts';
import { RallyCarModel } from './engine/RallyCarModel.ts';
import { ReflectionProbe } from './engine/ReflectionProbe.ts';
import { SkidmarkSystem } from './engine/SkidmarkSystem.ts';
import { StorageService, type StageDriverResult } from './engine/StorageService.ts';
import { WeatherSystem } from './engine/WeatherSystem.ts';
import { DIFFICULTY_PRESETS, type DifficultyId } from './physics/DifficultyConfig.ts';
import { PbrMaterialLibrary } from './shaders/PbrMaterialLibrary.ts';
import { SplineRallyStage } from './tracks/SplineRallyStage.ts';
import type { BiomeId } from './tracks/TrackTypes.ts';
import { HudController } from './ui/HudController.ts';
import { LoadingOverlay } from './ui/LoadingOverlay.ts';
import { MenuOverlay } from './ui/MenuOverlay.ts';
import { TouchControls } from './ui/TouchControls.ts';

type GameMode = 'championship' | 'single';
type OverlayMode = 'none' | 'menu' | 'pause' | 'results' | 'podium';

async function bootstrap(): Promise<void> {
  const appRoot = document.getElementById('app');
  const canvas = document.getElementById('rally-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root');

  if (!appRoot || !canvas || !hudRoot) {
    throw new Error('Required DOM containers (#app, #rally-canvas, #hud-root) not found.');
  }

  const loadingOverlay = new LoadingOverlay(appRoot);
  loadingOverlay.show('Initialisiere WebGL2 & Studio-Assets…', 0.04);

  const storage = new StorageService();
  const championship = new ChampionshipManager(storage);
  const raceSession = new RaceSession(LAPS_PER_RACE);
  raceSession.setDifficulty(storage.getDifficulty());

  const initialSettings = storage.getSettings();
  const audio = new AudioEngine(initialSettings.soundEnabled);
  const touchControls = new TouchControls(appRoot, () => audio.unlock());

  let lighting!: LightingSystem;
  let pbrLibrary!: PbrMaterialLibrary;
  let assetManager!: AssetManager;
  let coreAssets: CoreAssetPack | null = null;
  let stage!: SplineRallyStage;
  let reflectionProbe!: ReflectionProbe;
  let postProcessing!: PostProcessingPipeline;
  let weather!: WeatherSystem;
  let chaseCamera!: ChaseCamera;
  let hud!: HudController;
  let menu!: MenuOverlay;

  const carModels: RallyCarModel[] = [];
  const particles = new ParticleSystem();
  const skidmarks = new SkidmarkSystem();
  const wheelContactPos = new THREE.Vector3();
  const carUpNormal = new THREE.Vector3();

  let currentMode: GameMode = 'single';
  let currentBiome: BiomeId = 'winter';
  let currentModeTag = '';
  let overlayMode: OverlayMode = 'menu';
  let resultsHandledForRace = false;
  let dustAccumulator = 0;

  // 1. Initialize WebGL2 engine
  const engine = new GameEngine(canvas, {
    onFixedUpdate: (fixedDt) => {
      if (overlayMode !== 'none') return;

      // Sync live Multi-Touch / Gyroscope steering into InputManager before reading combined input
      input.setTouchOverride(touchControls.getControlOverride());
      const ctrl = input.getCarInput();
      raceSession.stepFixed(ctrl, stage.spatial, fixedDt);

      // Trigger procedural Web Audio collision impact on wall or car-to-car bumps
      const impact = raceSession.consumePlayerCollisionIntensity();
      if (impact > 0) {
        audio.triggerCollision(impact);
      }

      const snap = raceSession.getLiveSnapshot(stage.definition.checkpointCount);
      stage.highlightCheckpoint(snap.playerCheckpoint + 1);

      if (snap.phase === 'finished' && snap.results && !resultsHandledForRace) {
        resultsHandledForRace = true;
        handleStageFinished(snap.results);
      }
    },

    onRenderUpdate: (dt, elapsed) => {
      const player = raceSession.getPlayer();
      const playerState = player.physics.state;

      // Sync all 6 3D rally car models (Player + 5 AI rivals)
      for (let i = 0; i < raceSession.entrants.length; i++) {
        carModels[i]!.syncFromPhysics(raceSession.entrants[i]!.physics.state, dt);
      }

      // Dynamic sun shadow frustum follows player car + surface-adaptive HemisphereLight
      lighting.setSurfaceBounceColor(playerState.surface.groundBounceHex, dt);
      lighting.update(
        playerState.x,
        playerState.y,
        playerState.z,
        engine.camera.position,
        elapsed
      );

      // Biome snowfall / rain streaks around active camera
      weather.update(dt, elapsed, engine.camera.position);

      // Staggered CubeCamera update (256px every 4 frames in High, 512px every 2 frames in Ultra)
      reflectionProbe.update(
        engine.renderer,
        engine.scene,
        carModels[0]!.root,
        playerState.x,
        playerState.y,
        playerState.z
      );

      // Emit surface-matched snow / desert dust / mud spray & persistent 3D tire ruts
      if (overlayMode === 'none') {
        const playerSpeedMs = Math.hypot(playerState.vx, playerState.vz);
        carUpNormal.set(0, 1, 0).applyQuaternion(carModels[0]!.root.quaternion).normalize();
        const isLooseTerrain =
          playerState.surface.id === 'snow' ||
          playerState.surface.id === 'sand' ||
          playerState.surface.id === 'deep_sand' ||
          playerState.surface.id === 'mud';
        for (let w = 0; w < 4; w++) {
          const slip = playerState.wheelSlip[w]!;
          const shouldStamp =
            playerSpeedMs > 2.2 &&
            (slip > 0.28 ||
              playerState.isDrifting ||
              playerState.handbrakeActive ||
              (isLooseTerrain && playerSpeedMs > 8.5));
          carModels[0]!.getWheelContactWorldPosition(w, wheelContactPos);
          skidmarks.recordWheel(
            w,
            wheelContactPos.x,
            wheelContactPos.y,
            wheelContactPos.z,
            carUpNormal.x,
            carUpNormal.y,
            carUpNormal.z,
            shouldStamp,
            playerState.surface.id
          );
        }

        dustAccumulator += dt;
        if (dustAccumulator >= 0.032) {
          dustAccumulator = 0;
          const isMudBiome = stage.definition.id === 'mud_forest';

          for (let cIdx = 0; cIdx < raceSession.entrants.length; cIdx++) {
            const entrant = raceSession.entrants[cIdx]!;
            const s = entrant.physics.state;
            const speedMs = Math.hypot(s.vx, s.vz);
            if (speedMs < 3.0) continue;

            const distToPlayerSq =
              cIdx === 0
                ? 0
                : (s.x - playerState.x) ** 2 + (s.z - playerState.z) ** 2;
            if (distToPlayerSq > 95 * 95) continue;

            const startWheel = cIdx === 0 ? 0 : 2;
            for (let w = startWheel; w < 4; w++) {
              const isRear = w >= 2;
              const slip = s.wheelSlip[w]!;
              const rearBoost = isRear ? (isMudBiome ? 0.72 : 0.48) : 0.14;
              const baselineSpray =
                s.surface.dustIntensity * Math.min(1, speedMs / 24) * rearBoost;
              const intensity = Math.max(slip * s.surface.dustIntensity, baselineSpray);
              if (intensity > 0.24) {
                carModels[cIdx]!.getWheelContactWorldPosition(w, wheelContactPos);
                const liftVy =
                  isMudBiome && isRear ? 1.35 + intensity * 1.4 : 0.65 + intensity * 0.95;
                particles.emit(
                  wheelContactPos.x,
                  wheelContactPos.y,
                  wheelContactPos.z,
                  -s.vx * (isMudBiome ? 0.22 : 0.14),
                  liftVy,
                  -s.vz * (isMudBiome ? 0.22 : 0.14),
                  s.surface.dustColor,
                  intensity
                );
              }
            }
          }
        }
      }

      particles.update(dt);

      // Camera: gentle showcase orbit on Main Menu, Chase/Hood cam during racing
      if (overlayMode === 'menu' && raceSession.getPhase() === 'idle') {
        const orbitAngle = elapsed * 0.22;
        const r = 13.5;
        engine.camera.position.set(
          playerState.x + Math.sin(orbitAngle) * r,
          playerState.y + 4.4,
          playerState.z + Math.cos(orbitAngle) * r
        );
        engine.camera.lookAt(playerState.x, playerState.y + 1.1, playerState.z - 6);
      } else {
        chaseCamera.update(playerState, carModels[0]!, dt, elapsed);
      }

      // Live HUD, 2D Minimap & Procedural Web Audio updates
      const snap = raceSession.getLiveSnapshot(stage.definition.checkpointCount);
      const countdownCue = hud.updateRaceSnapshot(snap, dt);
      if (countdownCue === 'tick') audio.playCountdownTone(false);
      else if (countdownCue === 'go') audio.playCountdownTone(true);

      hud.updateTelemetry(playerState);
      if (overlayMode === 'none') {
        hud.renderMinimap(raceSession.entrants, snap.playerCheckpoint + 1);
        const ctrl = input.getCarInput();
        audio.update(playerState, ctrl.throttle);
      }
    },

    onFpsUpdate: (fps) => {
      hud.setFps(fps);
    },
  });

  // 2. Initialize Photorealistic Graphics, HDR Post-Processing & Car Models
  lighting = new LightingSystem(engine.scene, engine.renderer);
  weather = new WeatherSystem();

  const initialPreset = GRAPHICS_PRESETS[initialSettings.graphicsQuality];
  pbrLibrary = new PbrMaterialLibrary(initialPreset.textureResolution, engine.maxAnisotropy);
  assetManager = new AssetManager(engine.maxAnisotropy);
  reflectionProbe = new ReflectionProbe(
    engine.renderer,
    initialPreset.reflectionUpdateInterval,
    initialPreset.reflectionResolution
  );
  const vp = engine.getViewportSize();
  postProcessing = new PostProcessingPipeline(
    engine.renderer,
    engine.scene,
    engine.camera,
    vp.width,
    vp.height,
    engine.isMobileCoarse
  );
  postProcessing.applyQuality({
    enabled: initialPreset.postProcessingEnabled,
    bloomStrength: initialPreset.bloomStrength,
    sharpenStrength: initialPreset.sharpenStrength,
  });
  engine.setRenderPipeline(
    () => postProcessing.render(),
    (w, h, dpr) => postProcessing.setSize(w, h, dpr)
  );
  chaseCamera = new ChaseCamera(engine.camera);

  // Preload high-poly 3D GLB models (rally_car.glb & pine_tree.glb) before building grid
  try {
    coreAssets = await assetManager.loadCoreAssets((frac, label) => {
      loadingOverlay.setProgress(0.08 + frac * 0.34, label);
    });
  } catch (err) {
    console.warn('GLB core asset fallback activated:', err);
    coreAssets = null;
  }

  for (const profile of ALL_RACER_PROFILES) {
    const model = new RallyCarModel({
      livery: profile.livery,
      enableSpotLights: profile.isPlayer,
      carTemplate: coreAssets?.rallyCarScene,
    });
    carModels.push(model);
    engine.scene.add(model.root);
  }

  engine.scene.add(particles.mesh);
  engine.scene.add(skidmarks.mesh);
  engine.scene.add(weather.group);

  let isStageLoading = false;

  // 3. Graphics, Stage & Overlay Lifecycle Helpers
  const applyGraphicsQuality = (quality: GraphicsQualityId) => {
    const preset = GRAPHICS_PRESETS[quality];
    storage.updateSettings({ graphicsQuality: quality });
    reflectionProbe.setUpdateInterval(preset.reflectionUpdateInterval);
    reflectionProbe.setResolution(preset.reflectionResolution);
    postProcessing.applyQuality({
      enabled: preset.postProcessingEnabled,
      bloomStrength: preset.bloomStrength,
      sharpenStrength: preset.sharpenStrength,
    });
    if (stage) {
      stage.applyGraphicsPreset(preset);
      const ps = raceSession.getPlayer().physics.state;
      reflectionProbe.update(
        engine.renderer,
        engine.scene,
        carModels[0]!.root,
        ps.x,
        ps.y,
        ps.z,
        true
      );
    }
  };

  const refreshActiveOverlay = () => {
    if (overlayMode === 'menu') {
      const data = storage.getData();
      menu.showMainMenu({
        difficulty: data.difficulty,
        settings: data.settings,
        activeChampionship: championship.getState(),
        bestLapByBiome: data.bestLapByBiome,
      });
    } else if (overlayMode === 'pause') {
      const snap = raceSession.getLiveSnapshot(stage.definition.checkpointCount);
      menu.showPauseDialog({
        stageName: stage.definition.name,
        modeTag: currentModeTag,
        lap: snap.playerLap,
        totalLaps: snap.totalLaps,
        position: snap.playerPosition,
        settings: storage.getSettings(),
      });
    }
  };

  const loadBiomeStage = async (
    biome: BiomeId,
    progressOffset = 0,
    progressScale = 1
  ): Promise<SplineRallyStage> => {
    currentBiome = biome;

    let biomeAssets: BiomeAssetPack | null = assetManager.getCachedBiomeAssets(biome);
    const needsFetch = !biomeAssets;
    if (needsFetch) {
      loadingOverlay.show('Lade fotorealistische Strecken-Texturen…', progressOffset);
      try {
        biomeAssets = await assetManager.loadBiomeAssets(biome, (frac, label) => {
          loadingOverlay.setProgress(progressOffset + frac * progressScale, label);
        });
      } catch (err) {
        console.warn(`Biome asset fallback activated for ${biome}:`, err);
        biomeAssets = null;
      }
    }

    if (stage) {
      engine.scene.remove(stage.group);
      stage.dispose();
    }
    skidmarks.clear();
    particles.clear();

    const preset = GRAPHICS_PRESETS[storage.getSettings().graphicsQuality];
    const nextStage = new SplineRallyStage(
      biome,
      pbrLibrary,
      engine.isMobileCoarse,
      biomeAssets,
      coreAssets?.pineTreeScene ?? null
    );
    stage = nextStage;
    nextStage.applyGraphicsPreset(preset);
    engine.scene.add(nextStage.group);

    lighting.applyBiomeLighting(biome, biomeAssets?.skyEquirect ?? null);
    const hlMult = lighting.getHeadlightMultiplier();
    for (const m of carModels) m.setHeadlightMultiplier(hlMult);
    weather.setMode(nextStage.definition.weather);
    hud.setTrackMinimap(nextStage.spatial.frames, nextStage.definition.checkpointCount);

    if (needsFetch) {
      loadingOverlay.hide();
    }
    return nextStage;
  };

  const launchRace = (mode: GameMode, biome: BiomeId, gridOrderIds?: readonly string[]) => {
    if (isStageLoading) return;
    isStageLoading = true;
    audio.unlock();
    currentMode = mode;
    resultsHandledForRace = false;

    void loadBiomeStage(biome)
      .then((loadedStage) => {
        raceSession.setDifficulty(storage.getDifficulty());
        raceSession.setupGrid(loadedStage.spatial, 'countdown', gridOrderIds);

        for (let i = 0; i < raceSession.entrants.length; i++) {
          carModels[i]!.syncFromPhysics(raceSession.entrants[i]!.physics.state, 1 / 60);
        }

        const playerState = raceSession.getPlayer().physics.state;
        chaseCamera.snapToCar(playerState, carModels[0]!);
        loadedStage.highlightCheckpoint(1);
        hud.renderMinimap(raceSession.entrants, 1, true);
        reflectionProbe.update(
          engine.renderer,
          engine.scene,
          carModels[0]!.root,
          playerState.x,
          playerState.y,
          playerState.z,
          true
        );

        const diffLabel = DIFFICULTY_PRESETS[storage.getDifficulty()].label;
        currentModeTag =
          mode === 'championship'
            ? `WM ${(championship.getState()?.stageIndex ?? 0) + 1}/3 · ${diffLabel}`
            : `Einzel · ${diffLabel}`;
        hud.setStageHeader(loadedStage.definition.name, currentModeTag);

        overlayMode = 'none';
        menu.hide();
        hud.setVisible(true);
        touchControls.setVisible(true);
        audio.setPaused(false);
      })
      .finally(() => {
        isStageLoading = false;
      });
  };

  const openMainMenu = () => {
    overlayMode = 'menu';
    hud.setVisible(false);
    touchControls.setVisible(false);
    audio.setPaused(true);
    refreshActiveOverlay();
  };

  const openPauseDialog = () => {
    if (overlayMode !== 'none') return;
    if (raceSession.getPhase() !== 'racing' && raceSession.getPhase() !== 'countdown') return;

    overlayMode = 'pause';
    touchControls.setVisible(false);
    audio.setPaused(true);
    refreshActiveOverlay();
  };

  const resumePausedRace = () => {
    if (overlayMode !== 'pause') return;
    overlayMode = 'none';
    menu.hide();
    hud.setVisible(true);
    touchControls.setVisible(true);
    audio.setPaused(false);
  };

  const handleStageFinished = (results: readonly StageDriverResult[]) => {
    const playerResult = results.find((r) => r.isPlayer);
    const newBestLap =
      playerResult?.bestLapSec != null
        ? storage.recordBestLap(currentBiome, playerResult.bestLapSec)
        : false;
    if (playerResult) {
      storage.recordBestRace(currentBiome, playerResult.totalTimeSec);
    }

    overlayMode = 'results';
    hud.setVisible(false);
    touchControls.setVisible(false);
    audio.setPaused(true);

    if (currentMode === 'championship') {
      const outcome = championship.recordStageFinish(results);
      menu.showStageResults({
        mode: 'championship',
        biome: currentBiome,
        stageNumber: outcome.completedStageIndex + 1,
        results,
        standings: outcome.standings,
        isChampionshipComplete: outcome.isChampionshipComplete,
        newBestLap,
      });
    } else {
      menu.showStageResults({
        mode: 'single',
        biome: currentBiome,
        stageNumber: CHAMPIONSHIP_STAGES.indexOf(currentBiome) + 1,
        results,
        standings: null,
        isChampionshipComplete: false,
        newBestLap,
      });
    }
  };

  // 4. Wire Menu, Settings, Pause, HUD & Input
  menu = new MenuOverlay(appRoot, {
    onChangeDifficulty: (diff: DifficultyId) => {
      storage.setDifficulty(diff);
      raceSession.setDifficulty(diff);
      refreshActiveOverlay();
    },
    onChangeGraphics: (quality: GraphicsQualityId) => {
      applyGraphicsQuality(quality);
      refreshActiveOverlay();
    },
    onToggleTiltSteering: () => {
      const next = !storage.getSettings().tiltSteering;
      void touchControls.setTiltSteeringEnabled(next).then((res) => {
        if (next && res === 'denied') {
          storage.updateSettings({ tiltSteering: false });
          refreshActiveOverlay();
          menu.setStatusNotice('Gyroskop-Zugriff in iOS Safari abgelehnt — Touch-Tasten bleiben aktiv.');
        } else if (next && res === 'unsupported') {
          storage.updateSettings({ tiltSteering: false });
          refreshActiveOverlay();
          menu.setStatusNotice('Kein Neigungssensor verfügbar — nutze Touch-Tasten oder Tastatur.');
        } else {
          storage.updateSettings({ tiltSteering: next });
          menu.setStatusNotice('');
          refreshActiveOverlay();
        }
      });
    },
    onToggleSound: () => {
      audio.unlock();
      const next = !storage.getSettings().soundEnabled;
      storage.updateSettings({ soundEnabled: next });
      audio.setEnabled(next);
      refreshActiveOverlay();
    },
    onToggleFps: () => {
      const next = !storage.getSettings().showFps;
      storage.updateSettings({ showFps: next });
      hud.setShowFps(next);
      refreshActiveOverlay();
    },
    onStartChampionship: () => {
      championship.startNewChampionship(storage.getDifficulty());
      launchRace('championship', CHAMPIONSHIP_STAGES[0]!);
    },
    onResumeChampionship: () => {
      const state = championship.getState();
      const nextBiome = championship.getCurrentBiome();
      if (!state || !nextBiome) {
        championship.startNewChampionship(storage.getDifficulty());
        launchRace('championship', CHAMPIONSHIP_STAGES[0]!);
        return;
      }
      storage.setDifficulty(state.difficulty);
      const gridOrder = championship.getSortedStandings().map((s) => s.driverId);
      launchRace('championship', nextBiome, gridOrder);
    },
    onStartSingleRace: (biome: BiomeId) => {
      launchRace('single', biome);
    },
    onResumePausedRace: resumePausedRace,
    onContinueNextStage: () => {
      const nextBiome = championship.getCurrentBiome();
      if (!nextBiome) {
        openMainMenu();
        return;
      }
      const gridOrder = championship.getSortedStandings().map((s) => s.driverId);
      launchRace('championship', nextBiome, gridOrder);
    },
    onShowPodium: () => {
      const standings = championship.getSortedStandings();
      const diff = championship.getState()?.difficulty ?? storage.getDifficulty();
      championship.clearChampionship();
      overlayMode = 'podium';
      menu.showChampionshipPodium(standings, diff);
    },
    onRestartCurrentRace: () => {
      launchRace(currentMode, currentBiome);
    },
    onReturnToMenu: () => {
      raceSession.setupGrid(stage.spatial, 'idle');
      for (let i = 0; i < raceSession.entrants.length; i++) {
        carModels[i]!.syncFromPhysics(raceSession.entrants[i]!.physics.state, 1 / 60);
      }
      openMainMenu();
    },
  });

  const toggleCamera = () => {
    const nextMode = chaseCamera.toggleMode();
    hud.setCameraMode(nextMode);
  };

  const resetPlayerOnTrack = () => {
    if (overlayMode !== 'none') return;
    const player = raceSession.getPlayer();
    const q = stage.spatial.queryPosition(player.physics.state.x, player.physics.state.z);
    const f = stage.spatial.frames[q.segmentIndex]!;
    const heading = Math.atan2(-f.tx, -f.tz);
    player.physics.reset(f.x, f.z, heading, f.y);
    carModels[0]!.syncFromPhysics(player.physics.state, 1 / 60);
    chaseCamera.snapToCar(player.physics.state, carModels[0]!);
  };

  const input = new InputManager({
    onToggleCamera: toggleCamera,
    onResetCar: resetPlayerOnTrack,
    onToggleHeadlights: () => {
      const enabled = carModels[0]!.toggleHeadlights();
      for (let i = 1; i < carModels.length; i++) {
        carModels[i]!.setHeadlightsEnabled(enabled);
      }
    },
    onCycleLighting: () => {
      lighting.cyclePreset();
      const hlMult = lighting.getHeadlightMultiplier();
      for (const m of carModels) m.setHeadlightMultiplier(hlMult);
      const s = raceSession.getPlayer().physics.state;
      reflectionProbe.update(engine.renderer, engine.scene, carModels[0]!.root, s.x, s.y, s.z, true);
    },
    onToggleMenu: () => {
      if (overlayMode === 'none') {
        openPauseDialog();
      } else if (overlayMode === 'pause') {
        resumePausedRace();
      }
    },
  });

  const returnToMainMenuFromRace = () => {
    raceSession.setupGrid(stage.spatial, 'idle');
    for (let i = 0; i < raceSession.entrants.length; i++) {
      carModels[i]!.syncFromPhysics(raceSession.entrants[i]!.physics.state, 1 / 60);
    }
    openMainMenu();
  };

  hud = new HudController(hudRoot, {
    onPause: openPauseDialog,
    onReturnToMenu: returnToMainMenuFromRace,
    onToggleCamera: toggleCamera,
    onResetCar: resetPlayerOnTrack,
  });
  hud.setShowFps(initialSettings.showFps);
  hud.setCameraMode('chase');

  // 5. Load photorealistic Winter Alpine showcase & boot onto live 3D Main Menu
  const initialStage = await loadBiomeStage('winter', 0.42, 0.58);
  raceSession.setupGrid(initialStage.spatial, 'idle');
  for (let i = 0; i < raceSession.entrants.length; i++) {
    carModels[i]!.syncFromPhysics(raceSession.entrants[i]!.physics.state, 1 / 60);
  }
  const initPlayer = raceSession.getPlayer().physics.state;
  reflectionProbe.update(
    engine.renderer,
    engine.scene,
    carModels[0]!.root,
    initPlayer.x,
    initPlayer.y,
    initPlayer.z,
    true
  );
  loadingOverlay.hide();
  openMainMenu();
  engine.start();

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      engine.dispose();
      audio.dispose();
      touchControls.dispose();
      loadingOverlay.dispose();
      lighting.dispose();
      weather.dispose();
      reflectionProbe.dispose();
      postProcessing.dispose();
      stage?.dispose();
      assetManager.dispose();
      pbrLibrary.dispose();
      input.dispose();
      particles.dispose();
      skidmarks.dispose();
    });
  }
}

void bootstrap();
