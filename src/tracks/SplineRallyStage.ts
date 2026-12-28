import * as THREE from 'three';
import type { BiomeAssetPack } from '../engine/AssetManager.ts';
import { SURFACES } from '../physics/SurfaceConfig.ts';
import {
  createParallaxTerrainMaterial,
  type ParallaxTerrainMaterialHandle,
} from '../shaders/ParallaxTerrainMaterial.ts';
import type { PbrMaterialLibrary } from '../shaders/PbrMaterialLibrary.ts';
import type { TextureResolution } from '../shaders/PbrTextureGenerator.ts';
import {
  buildDesertScrubGeometry,
  buildMountainHorizonRing,
  buildOrganicConiferCanopyGeometry,
  buildOrganicSandstoneRockGeometry,
  buildOrganicTrunkGeometry,
  createBarkPbrTextures,
  createBiomeBankPbrTextures,
  createChevronBoardTexture,
  createPineFoliagePbrTextures,
  createSandstonePbrTextures,
  createStartBannerTexture,
} from './BiomePropFactory.ts';
import { TRACK_DEFINITIONS } from './TrackDefinitions.ts';
import { TrackSpatialIndex } from './TrackSpatialIndex.ts';
import type { BiomeId, TrackDefinition, TrackFrame, Vec3Tuple } from './TrackTypes.ts';

const SPLINE_SAMPLES = 360;

function seededRandom(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 1000000) / 1000000;
  };
}

/**
 * Full 3D closed-spline rally stage built with THREE.CatmullRomCurve3,
 * photographic WebP PBR + Parallax Occlusion Mapping road/shoulder meshes,
 * reflective ice/water hazards, rally steel guardrails, alpha-card conifer trees (GLB),
 * and a photographic 360-degree displaced mountain range horizon.
 */
export class SplineRallyStage {
  public readonly definition: TrackDefinition;
  public readonly spatial: TrackSpatialIndex;
  public readonly group: THREE.Group;

  private readonly pbrLibrary: PbrMaterialLibrary;
  private readonly biomeAssets: BiomeAssetPack | null;
  private readonly pineTreeTemplate: THREE.Group | null;
  private readonly isMobileCoarse: boolean;
  private readonly pomMaterials: ParallaxTerrainMaterialHandle[] = [];
  private readonly reflectiveMaterials: THREE.MeshPhysicalMaterial[] = [];
  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];
  private readonly disposableTextures: THREE.Texture[] = [];
  private readonly checkpointBeacons: THREE.MeshStandardMaterial[] = [];

  private activeCheckpointHighlight = 1;

  constructor(
    biome: BiomeId,
    pbrLibrary: PbrMaterialLibrary,
    isMobileCoarse: boolean,
    biomeAssets: BiomeAssetPack | null = null,
    pineTreeTemplate: THREE.Group | null = null
  ) {
    this.definition = TRACK_DEFINITIONS[biome];
    this.pbrLibrary = pbrLibrary;
    this.biomeAssets = biomeAssets;
    this.pineTreeTemplate = pineTreeTemplate;
    this.isMobileCoarse = isMobileCoarse;
    this.group = new THREE.Group();
    this.group.name = `SplineRallyStage_${biome}`;

    // 1. Build true closed THREE.CatmullRomCurve3 & sample evenly spaced 3D points
    const ctrlVectors = this.definition.controlPoints.map(
      (p) => new THREE.Vector3(p.x, p.y, p.z)
    );
    const curve = new THREE.CatmullRomCurve3(ctrlVectors, true, 'centripetal');
    const rawSpaced = curve.getSpacedPoints(SPLINE_SAMPLES);
    const spacedPoints: Vec3Tuple[] = rawSpaced
      .slice(0, SPLINE_SAMPLES)
      .map((v) => ({ x: v.x, y: v.y, z: v.z }));

    this.spatial = new TrackSpatialIndex(this.definition, spacedPoints);

    // 2. Construct photographic PBR + POM road surface, banked walls, guardrails & landscape
    this.buildRoadAndShoulders();
    this.buildSurroundingLandscape();
    this.buildSpecialHazardOverlays();
    this.buildStartGantryAndCheckpoints();
    this.buildCornerChevronSigns();
    this.buildBiomeScenery();
  }

  public setPomEnabled(enabled: boolean): void {
    for (const handle of this.pomMaterials) {
      handle.setPomEnabled(enabled);
    }
  }

  public setTextureResolution(resolution: TextureResolution): void {
    this.pbrLibrary.setResolution(resolution);
    if (this.biomeAssets) {
      // Keep photographic WebP PBR maps bound when studio asset pack is loaded
      return;
    }
    const primaryParams = SURFACES[this.definition.primarySurface];
    const texSet = this.pbrLibrary.getTextureSet(primaryParams.textureSet);
    for (const handle of this.pomMaterials) {
      const rx = handle.uniforms.uTileRepeat.value.x;
      const ry = handle.uniforms.uTileRepeat.value.y;
      handle.applySurface(primaryParams, texSet, rx, ry);
    }
  }

  public applyGraphicsPreset(preset: {
    readonly textureResolution: TextureResolution;
    readonly pomEnabled: boolean;
    readonly pomMinLayers: number;
    readonly pomMaxLayers: number;
    readonly pomFadeEnd: number;
  }): void {
    if (!this.biomeAssets && this.pbrLibrary.getResolution() !== preset.textureResolution) {
      this.setTextureResolution(preset.textureResolution);
    }
    for (let i = 0; i < this.pomMaterials.length; i++) {
      const handle = this.pomMaterials[i]!;
      handle.setPomEnabled(preset.pomEnabled);
      handle.uniforms.uMinLayers.value = preset.pomMinLayers;
      handle.uniforms.uMaxLayers.value = preset.pomMaxLayers;
      handle.uniforms.uPomFadeEnd.value = i === 0 ? preset.pomFadeEnd : Math.min(34, preset.pomFadeEnd);
    }
  }

  public setEnvironmentMap(envMap: THREE.Texture | null): void {
    for (const handle of this.pomMaterials) {
      handle.material.envMap = envMap;
      handle.material.needsUpdate = true;
    }
    for (const mat of this.reflectiveMaterials) {
      mat.envMap = envMap;
      mat.needsUpdate = true;
    }
  }

  /**
   * Highlights the next checkpoint beacon in bright rally amber while dimmed beacons stay cool slate.
   */
  public highlightCheckpoint(nextCheckpointIdx: number): void {
    const target = nextCheckpointIdx % this.definition.checkpointCount;
    if (target === this.activeCheckpointHighlight) return;
    this.activeCheckpointHighlight = target;

    for (let i = 0; i < this.checkpointBeacons.length; i++) {
      const mat = this.checkpointBeacons[i]!;
      const isNext = i === target;
      mat.emissive.setHex(isNext ? 0x10b981 : 0xf59e0b);
      mat.emissiveIntensity = isNext ? 3.2 : 0.45;
    }
  }

  public dispose(): void {
    for (const h of this.pomMaterials) h.dispose();
    for (const g of this.disposableGeometries) g.dispose();
    for (const m of this.disposableMaterials) m.dispose();
    for (const t of this.disposableTextures) t.dispose();
  }

  /**
   * Builds the banked 3D road ribbon (using PBR + Parallax Occlusion Mapping)
   * plus sculpted side walls (snow walls / desert dune verges / mossy mud embankments).
   */
  private buildRoadAndShoulders(): void {
    const def = this.definition;
    const frames = this.spatial.frames;
    const n = frames.length;

    const primarySurface = SURFACES[def.primarySurface];
    const texSet = this.biomeAssets
      ? this.biomeAssets.roadPbr
      : this.pbrLibrary.getTextureSet(primarySurface.textureSet);

    // Cross-section profile offsets (lateral meters, extra Y height above banked plane)
    const rw = def.roadHalfWidthM;
    const ww = def.wallHalfWidthM;
    const wallTopY = def.id === 'winter' ? 2.1 : def.id === 'mud_forest' ? 1.65 : 0.95;
    const shoulderRise = def.id === 'desert' ? 0.35 : 0.72;
    const outerSkirtLat = ww + (def.id === 'desert' ? 18 : 14);
    const outerSkirtDrop = def.id === 'winter' ? -4.5 : -3.8;

    const profile: readonly [number, number][] = [
      [-outerSkirtLat, outerSkirtDrop],
      [-(ww + 2.2), wallTopY],
      [-ww, shoulderRise],
      [-rw, 0],
      [0, 0.04], // Subtle road crown in center
      [rw, 0],
      [ww, shoulderRise],
      [ww + 2.2, wallTopY],
      [outerSkirtLat, outerSkirtDrop],
    ];

    // 1. Main Photographic PBR + Steep POM Road & Shoulder Mesh
    const roadHandle = createParallaxTerrainMaterial(
      primarySurface,
      texSet,
      1.0,
      1.0,
      this.isMobileCoarse
    );
    this.pomMaterials.push(roadHandle);

    const roadGeo = this.extrudeProfileStrip(
      frames,
      profile.slice(2, 7),
      primarySurface.tileSizeM
    );
    this.disposableGeometries.push(roadGeo);

    const roadMesh = new THREE.Mesh(roadGeo, roadHandle.material);
    roadMesh.receiveShadow = true;
    roadMesh.castShadow = false;
    this.group.add(roadMesh);

    // 2. Sculpted outer walls & embankments with untouched photographic biome bank PBR textures
    let wallAlbedo: THREE.Texture;
    let wallNormal: THREE.Texture;
    if (this.biomeAssets) {
      wallAlbedo = this.biomeAssets.bankAlbedo;
      wallNormal = this.biomeAssets.bankNormal;
    } else {
      const bankPbr = createBiomeBankPbrTextures(def.id);
      this.disposableTextures.push(bankPbr.albedoMap, bankPbr.normalMap);
      wallAlbedo = bankPbr.albedoMap;
      wallNormal = bankPbr.normalMap;
    }

    const wallRough = def.id === 'winter' ? 0.72 : def.id === 'desert' ? 0.88 : 0.76;
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: wallAlbedo,
      normalMap: wallNormal,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughness: wallRough,
      metalness: 0.02,
      envMapIntensity: def.id === 'winter' ? 1.15 : def.id === 'mud_forest' ? 1.05 : 0.65,
    });
    this.disposableMaterials.push(wallMat);

    const leftWallGeo = this.extrudeProfileStrip(frames, profile.slice(0, 3), primarySurface.tileSizeM);
    const rightWallGeo = this.extrudeProfileStrip(frames, profile.slice(6, 9), primarySurface.tileSizeM);
    this.disposableGeometries.push(leftWallGeo, rightWallGeo);

    const leftWallMesh = new THREE.Mesh(leftWallGeo, wallMat);
    leftWallMesh.receiveShadow = true;
    leftWallMesh.castShadow = true;
    const rightWallMesh = new THREE.Mesh(rightWallGeo, wallMat);
    rightWallMesh.receiveShadow = true;
    rightWallMesh.castShadow = true;
    this.group.add(leftWallMesh, rightWallMesh);

    // 3. Road edge guide poles (snow markers in Winter, Dakar stakes in Desert, timber logs in Mud Forest)
    const stakeCount = Math.floor(n / 6);
    const stakeGeo = new THREE.CylinderGeometry(0.07, 0.08, 1.15, 6);
    const stakeColor =
      def.id === 'winter' ? 0xf97316 : def.id === 'desert' ? 0xef4444 : 0x5c4028;
    const stakeMat = new THREE.MeshStandardMaterial({ color: stakeColor, roughness: 0.65 });
    this.disposableGeometries.push(stakeGeo);
    this.disposableMaterials.push(stakeMat);

    const stakes = new THREE.InstancedMesh(stakeGeo, stakeMat, stakeCount * 2);
    stakes.castShadow = true;
    const dummy = new THREE.Object3D();
    let idx = 0;

    for (let i = 0; i < n; i += 6) {
      if (idx >= stakeCount * 2 - 1) break;
      const f = frames[i]!;
      for (const side of [-1, 1]) {
        const lat = side * (rw + 0.85);
        dummy.position.set(
          f.x + f.rx * lat,
          f.y + f.ry * lat + 0.52,
          f.z + f.rz * lat
        );
        dummy.rotation.set(0, 0, side * -0.08);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        stakes.setMatrixAt(idx++, dummy.matrix);
      }
    }
    stakes.count = idx;
    stakes.instanceMatrix.needsUpdate = true;
    this.group.add(stakes);
  }

  /**
   * Extrudes a closed ribbon BufferGeometry along all TrackFrames with continuous arc-length UVs.
   */
  private extrudeProfileStrip(
    frames: readonly TrackFrame[],
    profile: readonly [number, number][],
    tileSizeM: number
  ): THREE.BufferGeometry {
    const n = frames.length;
    const cols = profile.length;
    const rowCount = n + 1; // +1 to seamlessly close UV & vertices back to frame 0

    const positions = new Float32Array(rowCount * cols * 3);
    const normals = new Float32Array(rowCount * cols * 3);
    const uvs = new Float32Array(rowCount * cols * 2);
    const indices: number[] = [];

    for (let r = 0; r < rowCount; r++) {
      const f = frames[r % n]!;
      const distV = r === n ? this.spatial.totalLengthM : f.distanceM;
      const vCoord = distV / tileSizeM;

      for (let c = 0; c < cols; c++) {
        const [lat, liftY] = profile[c]!;
        const vIdx = r * cols + c;

        positions[vIdx * 3] = f.x + f.rx * lat + f.nx * liftY;
        positions[vIdx * 3 + 1] = f.y + f.ry * lat + f.ny * liftY;
        positions[vIdx * 3 + 2] = f.z + f.rz * lat + f.nz * liftY;

        normals[vIdx * 3] = f.nx;
        normals[vIdx * 3 + 1] = f.ny;
        normals[vIdx * 3 + 2] = f.nz;

        uvs[vIdx * 2] = lat / tileSizeM + 0.5;
        uvs[vIdx * 2 + 1] = vCoord;
      }
    }

    for (let r = 0; r < n; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = (r + 1) * cols + c;
        const e = d + 1;
        // Counter-clockwise upward-facing triangles (+Y up when advancing along forward tangent)
        indices.push(a, b, d);
        indices.push(b, e, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Builds a large undulating biome terrain floor below the elevated spline + distant peaks/dunes
   * so elevated mountain passes and desert hills sit inside a cohesive 3D world.
   */
  private buildSurroundingLandscape(): void {
    const def = this.definition;
    const primarySurface = SURFACES[def.primarySurface];
    const texSet = this.pbrLibrary.getTextureSet(primarySurface.textureSet);

    const floorSize = 900;
    const floorGeo = new THREE.PlaneGeometry(floorSize, floorSize, 72, 72);
    floorGeo.rotateX(-Math.PI / 2);

    // Sculpt gentle hills outside the track corridor while keeping the track footprint clear below road height
    const pos = floorGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i) + 85;
      const vz = pos.getZ(i) - 35;

      let minDist = Infinity;
      let nearestY = 0;
      for (let k = 0; k < this.spatial.frames.length; k += 4) {
        const f = this.spatial.frames[k]!;
        const d = Math.hypot(vx - f.x, vz - f.z);
        if (d < minDist) {
          minDist = d;
          nearestY = f.y;
        }
      }

      const blend = Math.min(1, Math.max(0, (minDist - (def.wallHalfWidthM + 10)) / 32));
      const undulation =
        Math.sin(vx * 0.022) * Math.cos(vz * 0.02) * (def.id === 'desert' ? 11 : 14) +
        Math.sin((vx + vz) * 0.045) * 4.5;
      const baseFloorY = nearestY - 3.6;
      const hillY = baseFloorY + blend * (undulation + (def.id === 'winter' ? 10 : 6));
      pos.setXYZ(i, vx, hillY, vz);
    }
    floorGeo.computeVertexNormals();
    this.disposableGeometries.push(floorGeo);

    if (this.biomeAssets) {
      // Scale UVs directly on the floor geometry so shared bankAlbedo/bankNormal keep 1:1 repeat on walls
      const uvAttr = floorGeo.attributes.uv as THREE.BufferAttribute;
      const tiles = floorSize / 18;
      for (let i = 0; i < uvAttr.count; i++) {
        uvAttr.setXY(i, uvAttr.getX(i) * tiles, uvAttr.getY(i) * tiles);
      }
      const floorMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: this.biomeAssets.bankAlbedo,
        normalMap: this.biomeAssets.bankNormal,
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughness: def.id === 'winter' ? 0.78 : def.id === 'desert' ? 0.9 : 0.82,
        metalness: 0.02,
      });
      this.disposableMaterials.push(floorMat);
      const floorMesh = new THREE.Mesh(floorGeo, floorMat);
      floorMesh.receiveShadow = true;
      this.group.add(floorMesh);
    } else {
      const floorHandle = createParallaxTerrainMaterial(
        primarySurface,
        texSet,
        floorSize / (primarySurface.tileSizeM * 2.2),
        floorSize / (primarySurface.tileSizeM * 2.2),
        this.isMobileCoarse
      );
      floorHandle.uniforms.uPomFadeEnd.value = 32.0;
      this.pomMaterials.push(floorHandle);

      const floorMesh = new THREE.Mesh(floorGeo, floorHandle.material);
      floorMesh.receiveShadow = true;
      this.group.add(floorMesh);
    }
  }

  /**
   * Builds glossy physical overlays for Winter Ice Patches & Mud Forest Reflecting Water Puddles.
   */
  private buildSpecialHazardOverlays(): void {
    const def = this.definition;
    if (def.specialZones.length === 0) return;

    const frames = this.spatial.frames;
    const n = frames.length;

    const isIce = def.id === 'winter';
    const overlayMat = new THREE.MeshPhysicalMaterial(
      isIce
        ? {
            color: 0xbbe2ff,
            roughness: 0.04,
            metalness: 0.16,
            clearcoat: 1.0,
            clearcoatRoughness: 0.02,
            reflectivity: 1.0,
            envMapIntensity: 2.8,
            transparent: true,
            opacity: 0.62,
            polygonOffset: true,
            polygonOffsetFactor: -2,
          }
        : {
            // Mirror-smooth reflecting water puddles on Mud Forest stage
            color: 0x162022,
            roughness: 0.02,
            metalness: 0.28,
            clearcoat: 1.0,
            clearcoatRoughness: 0.015,
            reflectivity: 1.0,
            envMapIntensity: 3.4,
            transparent: true,
            opacity: 0.88,
            polygonOffset: true,
            polygonOffsetFactor: -2,
          }
    );
    this.reflectiveMaterials.push(overlayMat);
    this.disposableMaterials.push(overlayMat);

    for (const zone of def.specialZones) {
      const startIdx = Math.floor(zone.uStart * n);
      const endIdx = Math.ceil(zone.uEnd * n);
      const segCount = Math.max(2, endIdx - startIdx);

      const positions: number[] = [];
      const normals: number[] = [];
      const indices: number[] = [];

      for (let s = 0; s <= segCount; s++) {
        const f = frames[(startIdx + s) % n]!;
        const progress = s / segCount;
        // Taper puddle/ice patch ends organically into an oval pool shape
        const taper = Math.sin(progress * Math.PI);
        const hw = Math.max(0.45, zone.halfWidthM * (0.28 + 0.72 * Math.pow(taper, 0.55)));
        const lift = 0.045;

        const leftLat = zone.lateralOffsetM - hw;
        const rightLat = zone.lateralOffsetM + hw;

        positions.push(
          f.x + f.rx * leftLat + f.nx * lift,
          f.y + f.ry * leftLat + f.ny * lift,
          f.z + f.rz * leftLat + f.nz * lift,
          f.x + f.rx * rightLat + f.nx * lift,
          f.y + f.ry * rightLat + f.ny * lift,
          f.z + f.rz * rightLat + f.nz * lift
        );
        normals.push(f.nx, f.ny, f.nz, f.nx, f.ny, f.nz);

        if (s < segCount) {
          const base = s * 2;
          indices.push(base, base + 1, base + 2);
          indices.push(base + 1, base + 3, base + 2);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geo.setIndex(indices);
      this.disposableGeometries.push(geo);

      const mesh = new THREE.Mesh(geo, overlayMat);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  private buildStartGantryAndCheckpoints(): void {
    const def = this.definition;
    const frames = this.spatial.frames;
    const n = frames.length;

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.78,
      roughness: 0.28,
    });
    const bannerTex = createStartBannerTexture(def.name, def.id);
    this.disposableTextures.push(bannerTex);

    const bannerMat = new THREE.MeshStandardMaterial({
      map: bannerTex,
      roughness: 0.38,
      metalness: 0.1,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.32,
      metalness: 0.25,
    });
    const floodlightMat = new THREE.MeshStandardMaterial({
      color: 0xfff8e7,
      emissive: 0xfff3cc,
      emissiveIntensity: 2.2,
      roughness: 0.15,
    });
    this.disposableMaterials.push(steelMat, bannerMat, accentMat, floodlightMat);

    // 1. Start/Finish Gantry at frame 0 with WRC Banner & Floodlights
    const f0 = frames[0]!;
    const gantry = new THREE.Group();
    gantry.position.set(f0.x, f0.y, f0.z);
    gantry.rotation.y = Math.atan2(-f0.tx, -f0.tz);

    const span = def.roadHalfWidthM + 1.1;
    const pillarGeo = new THREE.BoxGeometry(0.45, 5.9, 0.45);
    const footGeo = new THREE.BoxGeometry(0.85, 0.4, 0.85);
    const headerGeo = new THREE.BoxGeometry(span * 2 + 0.85, 1.35, 0.56);
    const trimGeo = new THREE.BoxGeometry(span * 2 + 0.92, 0.16, 0.6);
    const lampGeo = new THREE.BoxGeometry(0.55, 0.18, 0.22);
    this.disposableGeometries.push(pillarGeo, footGeo, headerGeo, trimGeo, lampGeo);

    for (const side of [-span, span]) {
      const pillar = new THREE.Mesh(pillarGeo, steelMat);
      pillar.position.set(side, 2.95, 0);
      pillar.castShadow = true;
      gantry.add(pillar);

      const foot = new THREE.Mesh(footGeo, steelMat);
      foot.position.set(side, 0.2, 0);
      gantry.add(foot);
    }

    const header = new THREE.Mesh(headerGeo, bannerMat);
    header.position.set(0, 5.3, 0);
    header.castShadow = true;
    gantry.add(header);

    const trim = new THREE.Mesh(trimGeo, accentMat);
    trim.position.set(0, 4.58, 0);
    gantry.add(trim);

    // Overhead rally gantry floodlights (glow softly under HDR Bloom)
    for (let lx = -span + 2.0; lx <= span - 2.0; lx += 3.2) {
      const lamp = new THREE.Mesh(lampGeo, floodlightMat);
      lamp.position.set(lx, 6.02, 0.26);
      lamp.rotation.x = 0.28;
      gantry.add(lamp);
    }
    this.group.add(gantry);

    // 2. Checkpoint Beacons around the loop (index 0 = start, 1..N-1 = intermediate gates)
    const pylonGeo = new THREE.CylinderGeometry(0.13, 0.22, 3.2, 10);
    const bulbGeo = new THREE.SphereGeometry(0.26, 12, 10);
    this.disposableGeometries.push(pylonGeo, bulbGeo);

    for (let cp = 0; cp < def.checkpointCount; cp++) {
      const f = frames[Math.floor((cp / def.checkpointCount) * n)]!;
      const isNext = cp === 1;
      const bulbMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: isNext ? 0x10b981 : 0xf59e0b,
        emissiveIntensity: isNext ? 2.6 : 0.45,
        roughness: 0.2,
      });
      this.checkpointBeacons.push(bulbMat);
      this.disposableMaterials.push(bulbMat);

      if (cp === 0) continue; // Start/Finish already has the grand gantry

      for (const side of [-1, 1]) {
        const lat = side * (def.roadHalfWidthM + 1.2);
        const px = f.x + f.rx * lat;
        const py = f.y + f.ry * lat;
        const pz = f.z + f.rz * lat;

        const pylon = new THREE.Mesh(pylonGeo, steelMat);
        pylon.position.set(px, py + 1.6, pz);
        pylon.castShadow = true;
        this.group.add(pylon);

        const bulb = new THREE.Mesh(bulbGeo, bulbMat);
        bulb.position.set(px, py + 3.3, pz);
        this.group.add(bulb);
      }
    }
  }

  private buildCornerChevronSigns(): void {
    const frames = this.spatial.frames;
    const def = this.definition;

    const postGeo = new THREE.CylinderGeometry(0.05, 0.055, 1.45, 8);
    const boardGeo = new THREE.BoxGeometry(1.55, 0.82, 0.09);
    const postMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.65,
      roughness: 0.38,
    });
    const guardrailMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      metalness: 0.82,
      roughness: 0.32,
      envMapIntensity: 1.5,
    });
    const chevronTex = createChevronBoardTexture(def.id === 'desert');
    this.disposableTextures.push(chevronTex);

    const signMat = new THREE.MeshStandardMaterial({
      map: chevronTex,
      roughness: 0.34,
      metalness: 0.08,
    });
    const railPostGeo = new THREE.BoxGeometry(0.11, 0.92, 0.11);
    const railBeamGeo = new THREE.BoxGeometry(0.14, 0.28, 3.1);
    this.disposableGeometries.push(postGeo, boardGeo, railPostGeo, railBeamGeo);
    this.disposableMaterials.push(postMat, guardrailMat, signMat);

    // 1. Galvanized steel WRC rally guardrails along tight banked curves (Winter & Mud Forest)
    const guardrailIndices: number[] = [];
    if (def.id !== 'desert') {
      for (let i = 0; i < frames.length; i += 2) {
        if (Math.abs(frames[i]!.bankAngle) >= 0.065) {
          guardrailIndices.push(i);
        }
      }
    }

    if (guardrailIndices.length > 0) {
      const railPosts = new THREE.InstancedMesh(railPostGeo, postMat, guardrailIndices.length);
      const railBeams = new THREE.InstancedMesh(railBeamGeo, guardrailMat, guardrailIndices.length);
      railPosts.castShadow = true;
      railBeams.castShadow = true;
      railBeams.receiveShadow = true;

      const dummy = new THREE.Object3D();
      for (let k = 0; k < guardrailIndices.length; k++) {
        const f = frames[guardrailIndices[k]!]!;
        const outsideSide = f.bankAngle > 0 ? 1 : -1;
        const lat = outsideSide * (def.roadHalfWidthM + 1.35);
        const rx = f.x + f.rx * lat;
        const ry = f.y + f.ry * lat;
        const rz = f.z + f.rz * lat;
        const yaw = Math.atan2(-f.tx, -f.tz);

        dummy.position.set(rx, ry + 0.44, rz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        railPosts.setMatrixAt(k, dummy.matrix);

        dummy.position.set(rx, ry + 0.68, rz);
        dummy.updateMatrix();
        railBeams.setMatrixAt(k, dummy.matrix);
      }
      railPosts.instanceMatrix.needsUpdate = true;
      railBeams.instanceMatrix.needsUpdate = true;
      this.group.add(railPosts, railBeams);
    }

    // 2. Reflective Rally Corner Chevron Signs
    for (let i = 0; i < frames.length; i += 8) {
      const f = frames[i]!;
      if (Math.abs(f.bankAngle) < 0.07) continue;

      const outsideSide = f.bankAngle > 0 ? 1 : -1;
      const lat = outsideSide * (def.roadHalfWidthM + 1.95);
      const sign = new THREE.Group();
      sign.position.set(f.x + f.rx * lat, f.y + f.ry * lat, f.z + f.rz * lat);
      sign.lookAt(f.x - f.tx * 12, f.y + 1.0, f.z - f.tz * 12);

      const post = new THREE.Mesh(postGeo, postMat);
      post.position.y = 0.72;
      sign.add(post);

      const board = new THREE.Mesh(boardGeo, signMat);
      board.position.y = 1.4;
      board.castShadow = true;
      sign.add(board);

      this.group.add(sign);
    }
  }

  /**
   * Populates each biome with photographic alpha-card GLB conifer trees,
   * photographic sandstone boulders & desert scrub, and a 360-degree photographic cliff horizon ring.
   */
  private buildBiomeScenery(): void {
    const def = this.definition;
    const frames = this.spatial.frames;
    const rand = seededRandom(def.id === 'winter' ? 101 : def.id === 'desert' ? 202 : 303);

    const isClearOfTrack = (x: number, z: number, minClearance: number): boolean => {
      for (let i = 0; i < frames.length; i += 3) {
        const f = frames[i]!;
        const dx = x - f.x;
        const dz = z - f.z;
        if (dx * dx + dz * dz < minClearance * minClearance) return false;
      }
      return true;
    };

    const dummy = new THREE.Object3D();
    const tintColor = new THREE.Color();

    if (def.id === 'winter' || def.id === 'mud_forest') {
      const isWinter = def.id === 'winter';
      const count = isWinter ? 235 : 270;

      // Extract GLB trunk & arched alpha-card foliage geometries synchronously (strict TS-safe)
      const trunkMeshObj = this.pineTreeTemplate?.getObjectByName('PineTrunk');
      const boughsMeshObj = this.pineTreeTemplate?.getObjectByName('PineBoughs');
      const glbTrunkGeo = trunkMeshObj instanceof THREE.Mesh ? trunkMeshObj.geometry : null;
      const glbBoughsGeo = boughsMeshObj instanceof THREE.Mesh ? boughsMeshObj.geometry : null;

      let trunkGeo: THREE.BufferGeometry;
      let canopyGeo: THREE.BufferGeometry;
      let trunkMat: THREE.MeshStandardMaterial;
      let canopyMat: THREE.MeshStandardMaterial;

      if (glbTrunkGeo && glbBoughsGeo && this.biomeAssets?.foliageAlphaMap) {
        trunkGeo = glbTrunkGeo;
        canopyGeo = glbBoughsGeo;
        trunkMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: this.biomeAssets.barkAlbedo ?? undefined,
          normalMap: this.biomeAssets.barkNormal ?? undefined,
          normalScale: new THREE.Vector2(1.4, 1.4),
          roughness: isWinter ? 0.86 : 0.74,
          metalness: 0.02,
        });
        canopyMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: this.biomeAssets.foliageAlphaMap,
          alphaTest: 0.38,
          side: THREE.DoubleSide,
          roughness: isWinter ? 0.68 : 0.62,
          metalness: 0.02,
        });
      } else {
        trunkGeo = buildOrganicTrunkGeometry();
        canopyGeo = buildOrganicConiferCanopyGeometry(isWinter);
        this.disposableGeometries.push(trunkGeo, canopyGeo);
        const barkPbr = createBarkPbrTextures();
        const foliagePbr = createPineFoliagePbrTextures(isWinter);
        this.disposableTextures.push(
          barkPbr.albedoMap,
          barkPbr.normalMap,
          foliagePbr.albedoMap,
          foliagePbr.normalMap
        );
        trunkMat = new THREE.MeshStandardMaterial({
          map: barkPbr.albedoMap,
          normalMap: barkPbr.normalMap,
          normalScale: new THREE.Vector2(1.3, 1.3),
          roughness: isWinter ? 0.86 : 0.72,
          metalness: 0.02,
        });
        canopyMat = new THREE.MeshStandardMaterial({
          map: foliagePbr.albedoMap,
          normalMap: foliagePbr.normalMap,
          normalScale: new THREE.Vector2(1.25, 1.25),
          vertexColors: true,
          roughness: isWinter ? 0.72 : 0.64,
          metalness: 0.02,
        });
      }

      this.disposableMaterials.push(trunkMat, canopyMat);

      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
      const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, count);
      trunks.castShadow = true;
      trunks.receiveShadow = true;
      canopies.castShadow = true;
      canopies.receiveShadow = true;

      let placed = 0;
      const clearance = def.wallHalfWidthM + 3.2;

      for (let attempt = 0; attempt < count * 5 && placed < count; attempt++) {
        const f = frames[Math.floor(rand() * frames.length)]!;
        const side = rand() < 0.5 ? -1 : 1;
        const dist = clearance + rand() * (isWinter ? 42 : 30);
        const px = f.x + f.rx * side * dist + (rand() - 0.5) * 6;
        const pz = f.z + f.rz * side * dist + (rand() - 0.5) * 6;

        if (!isClearOfTrack(px, pz, clearance)) continue;

        const scaleH = 0.85 + rand() * 1.15;
        const scaleW = scaleH * (0.88 + rand() * 0.28);
        const baseY = f.y - 0.45 - Math.min(2.4, (dist - clearance) * 0.05);
        const rotY = rand() * Math.PI * 2;
        const leanX = (rand() - 0.5) * 0.06;
        const leanZ = (rand() - 0.5) * 0.06;

        dummy.position.set(px, baseY, pz);
        dummy.rotation.set(leanX, rotY, leanZ);
        dummy.scale.set(scaleW, scaleH, scaleW);
        dummy.updateMatrix();
        trunks.setMatrixAt(placed, dummy.matrix);
        canopies.setMatrixAt(placed, dummy.matrix);

        const shade = 0.85 + rand() * 0.24;
        tintColor.setRGB(shade, shade * (0.98 + rand() * 0.04), shade);
        canopies.setColorAt(placed, tintColor);

        placed++;
      }

      trunks.count = placed;
      canopies.count = placed;
      trunks.instanceMatrix.needsUpdate = true;
      canopies.instanceMatrix.needsUpdate = true;
      if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
      this.group.add(trunks, canopies);
    } else {
      // Desert Biome: photographic stratified sandstone monolith boulders & desert scrub
      const rockCount = 165;
      const rockGeo = buildOrganicSandstoneRockGeometry();

      let rockAlbedo: THREE.Texture;
      let rockNormal: THREE.Texture;
      if (this.biomeAssets) {
        rockAlbedo = this.biomeAssets.cliffAlbedo;
        rockNormal = this.biomeAssets.cliffNormal;
      } else {
        const rockPbr = createSandstonePbrTextures();
        this.disposableTextures.push(rockPbr.albedoMap, rockPbr.normalMap);
        rockAlbedo = rockPbr.albedoMap;
        rockNormal = rockPbr.normalMap;
      }

      const rockMat = new THREE.MeshStandardMaterial({
        map: rockAlbedo,
        normalMap: rockNormal,
        normalScale: new THREE.Vector2(1.5, 1.5),
        vertexColors: true,
        roughness: 0.84,
        metalness: 0.04,
      });
      const scrubGeo = buildDesertScrubGeometry();
      const scrubMat = new THREE.MeshStandardMaterial({
        color: 0x626b36,
        roughness: 0.92,
      });
      this.disposableGeometries.push(rockGeo, scrubGeo);
      this.disposableMaterials.push(rockMat, scrubMat);

      const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
      const scrubs = new THREE.InstancedMesh(scrubGeo, scrubMat, rockCount);
      rocks.castShadow = true;
      rocks.receiveShadow = true;
      scrubs.castShadow = true;

      let placedRocks = 0;
      let placedScrubs = 0;
      const clearance = def.wallHalfWidthM + 3.0;

      for (let attempt = 0; attempt < rockCount * 6 && placedRocks < rockCount; attempt++) {
        const f = frames[Math.floor(rand() * frames.length)]!;
        const side = rand() < 0.5 ? -1 : 1;
        const dist = clearance + rand() * 48;
        const px = f.x + f.rx * side * dist + (rand() - 0.5) * 8;
        const pz = f.z + f.rz * side * dist + (rand() - 0.5) * 8;

        if (!isClearOfTrack(px, pz, clearance)) continue;

        const baseY = f.y - 0.7;
        const sx = 0.75 + rand() * 2.5;
        const sy = 0.55 + rand() * 2.6;
        const sz = 0.75 + rand() * 2.3;
        dummy.position.set(px, baseY + sy * 0.72, pz);
        dummy.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        rocks.setMatrixAt(placedRocks, dummy.matrix);

        const rockShade = 0.84 + rand() * 0.28;
        tintColor.setRGB(rockShade, rockShade * 0.96, rockShade * 0.92);
        rocks.setColorAt(placedRocks, tintColor);
        placedRocks++;

        if (placedScrubs < rockCount) {
          const sDist = def.wallHalfWidthM + 1.3 + rand() * 16;
          const bx = f.x + f.rx * -side * sDist;
          const bz = f.z + f.rz * -side * sDist;
          if (isClearOfTrack(bx, bz, def.wallHalfWidthM + 0.9)) {
            const sc = 0.65 + rand() * 0.95;
            dummy.position.set(bx, f.y - 0.05, bz);
            dummy.rotation.set(0, rand() * Math.PI * 2, 0);
            dummy.scale.set(sc * 1.15, sc * 0.85, sc * 1.15);
            dummy.updateMatrix();
            scrubs.setMatrixAt(placedScrubs++, dummy.matrix);
          }
        }
      }

      rocks.count = placedRocks;
      scrubs.count = placedScrubs;
      rocks.instanceMatrix.needsUpdate = true;
      scrubs.instanceMatrix.needsUpdate = true;
      if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
      this.group.add(rocks, scrubs);
    }

    // Continuous 360-degree photographic cliff/snow/canyon mountain horizon ring
    const cliffOverride = this.biomeAssets
      ? {
          albedoMap: this.biomeAssets.cliffAlbedo,
          normalMap: this.biomeAssets.cliffNormal,
        }
      : undefined;
    const horizon = buildMountainHorizonRing(def.id, 85, -35, cliffOverride);
    this.disposableGeometries.push(horizon.geometry);
    this.disposableMaterials.push(horizon.material);
    this.disposableTextures.push(...horizon.textures);
    this.group.add(horizon.mesh);
  }
}
