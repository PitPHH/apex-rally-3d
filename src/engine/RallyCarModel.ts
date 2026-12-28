import * as THREE from 'three';
import { PLAYER_PROFILE, type CarLiverySpec } from '../ai/RacerProfiles.ts';
import type { CarPhysicsState } from '../physics/RallyCarPhysics.ts';
import { RALLY_CAR_CONFIG, type VehicleConfig } from '../physics/VehicleConfig.ts';
import {
  createCarLiveryPbrMaps,
  createNumberPlateTexture,
  getAutomotiveTexturePack,
  type CarLiveryPbrMaps,
} from '../shaders/CarTextureFactory.ts';

export interface RallyCarModelOptions {
  readonly config?: VehicleConfig;
  readonly livery?: CarLiverySpec;
  /** Disable dynamic SpotLights on AI cars to keep 6-car grids locked at 60 FPS on iPhone Safari */
  readonly enableSpotLights?: boolean;
  /** Optional preloaded high-poly 3D WRC car scene cloned from public/assets/models/rally_car.glb */
  readonly carTemplate?: THREE.Group;
}

let cachedContactShadowTex: THREE.CanvasTexture | null = null;

function getContactShadowTexture(): THREE.CanvasTexture | null {
  if (cachedContactShadowTex) return cachedContactShadowTex;
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 256, 512);
  // Soft multi-layered ambient occlusion shadow footprint beneath chassis & 4 tires
  ctx.save();
  ctx.scale(1, 2);
  const grad = ctx.createRadialGradient(128, 128, 22, 128, 128, 118);
  grad.addColorStop(0.0, 'rgba(6, 10, 16, 0.78)');
  grad.addColorStop(0.55, 'rgba(6, 10, 16, 0.56)');
  grad.addColorStop(0.82, 'rgba(6, 10, 16, 0.22)');
  grad.addColorStop(1.0, 'rgba(6, 10, 16, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  ctx.restore();

  // Extra dark contact patches directly under all 4 rally tires
  const wheelCoords: readonly [number, number][] = [
    [62, 118],
    [194, 118],
    [62, 394],
    [194, 394],
  ];
  for (const [wx, wy] of wheelCoords) {
    const wGrad = ctx.createRadialGradient(wx, wy, 4, wx, wy, 36);
    wGrad.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
    wGrad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = wGrad;
    ctx.beginPath();
    ctx.arc(wx, wy, 36, 0, Math.PI * 2);
    ctx.fill();
  }

  cachedContactShadowTex = new THREE.CanvasTexture(canvas);
  cachedContactShadowTex.needsUpdate = true;
  return cachedContactShadowTex;
}

interface WheelAssembly {
  mount: THREE.Group;
  steerPivot: THREE.Group;
  spinGroup: THREE.Group;
  isFront: boolean;
  isLeft: boolean;
  restY: number;
  localX: number;
  localZ: number;
}

/**
 * Photorealistic Sculpted WRC Rally1 3D Vehicle built from beveled ExtrudeGeometry
 * bodywork, 1024px UV-mapped WRC livery/panel-seam/dirt PBR skins, woven carbon-fiber aero,
 * mirror Clearcoat paint with live PMREM reflections, internal roll cage, glowing brake rotors,
 * 10-spoke rally alloys, soft optical headlight beams, and dynamic brake/reverse lights.
 */
export class RallyCarModel {
  public readonly root: THREE.Group;
  public readonly chassisPivot: THREE.Group;
  public readonly hoodCamAnchor: THREE.Object3D;

  private readonly config: VehicleConfig;
  private readonly livery: CarLiverySpec;
  private readonly wheels: WheelAssembly[] = [];

  private readonly reflectiveMaterials: (THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial)[] = [];
  private readonly headlightLensMat: THREE.MeshStandardMaterial;
  private readonly drlMat: THREE.MeshStandardMaterial;
  private readonly brakeLightMat: THREE.MeshStandardMaterial;
  private readonly reverseLightMat: THREE.MeshStandardMaterial;
  private readonly rotorMat: THREE.MeshStandardMaterial;
  private readonly brakeGlowLight: THREE.PointLight | null;
  private readonly headSpotLeft: THREE.SpotLight | null;
  private readonly headSpotRight: THREE.SpotLight | null;
  private readonly beamCones: THREE.Mesh[] = [];
  private readonly numberPlateMat: THREE.MeshStandardMaterial;
  private readonly wheelWorldPos = new THREE.Vector3();

  private brakeIntensity = 0.5;
  private brakeHeat = 0.0;
  private reverseIntensity = 0.0;
  private headlightsEnabled = true;
  private headlightMultiplier = 1.0;

  constructor(options: RallyCarModelOptions | VehicleConfig = {}) {
    const isLegacyConfig = 'massKg' in options;
    this.config = isLegacyConfig ? options : (options.config ?? RALLY_CAR_CONFIG);
    this.livery = isLegacyConfig ? PLAYER_PROFILE.livery : (options.livery ?? PLAYER_PROFILE.livery);
    const enableSpotLights = isLegacyConfig ? true : (options.enableSpotLights ?? true);
    const carTemplate = isLegacyConfig ? undefined : options.carTemplate;

    const autoTex = getAutomotiveTexturePack();
    const liveryMaps = createCarLiveryPbrMaps(this.livery);

    this.root = new THREE.Group();
    this.root.name = `RallyCar_${this.livery.numberText}`;
    this.root.rotation.order = 'YXZ';

    // Soft grounded Ambient-Occlusion Contact Shadow beneath chassis & 4 tires (anchors car on snow/sand/mud!)
    const contactShadowTex = getContactShadowTexture();
    if (contactShadowTex) {
      const shadowGeo = new THREE.PlaneGeometry(2.75, 5.15);
      shadowGeo.rotateX(-Math.PI / 2);
      const shadowMat = new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
      contactShadow.position.set(0, 0.032, 0.0);
      contactShadow.renderOrder = 1;
      this.root.add(contactShadow);
    }

    this.chassisPivot = new THREE.Group();
    this.chassisPivot.position.y = 0.34;
    this.root.add(this.chassisPivot);

    // High-gloss Mirror Clearcoat Metallic Paint (reflects live photographic PMREM sky/sun/terrain!)
    const bodyPrimaryMat = new THREE.MeshPhysicalMaterial({
      color: this.livery.primaryColor,
      metalness: 0.52,
      roughness: 0.12,
      normalMap: autoTex.paintFlakeNormal,
      normalScale: new THREE.Vector2(0.03, 0.03),
      clearcoat: 1.0,
      clearcoatRoughness: 0.018,
      reflectivity: 1.0,
      envMapIntensity: 2.9,
    });
    const liveryAccentMat = new THREE.MeshPhysicalMaterial({
      color: this.livery.accentColor,
      metalness: 0.32,
      roughness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMapIntensity: 2.4,
    });
    const liveryStripeMat = new THREE.MeshPhysicalMaterial({
      color: this.livery.stripeColor,
      metalness: 0.18,
      roughness: 0.18,
      clearcoat: 0.95,
      clearcoatRoughness: 0.04,
      envMapIntensity: 2.2,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x06101c,
      metalness: 0.22,
      roughness: 0.018,
      clearcoat: 1.0,
      clearcoatRoughness: 0.012,
      reflectivity: 1.0,
      transparent: true,
      opacity: 0.76,
      envMapIntensity: 3.5,
    });
    // Real 2x2 Twill Woven Carbon Fiber for WRC aero kit
    const carbonMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: autoTex.carbonAlbedo,
      normalMap: autoTex.carbonNormal,
      normalScale: new THREE.Vector2(0.5, 0.5),
      metalness: 0.35,
      roughness: 0.28,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.75,
    });
    const mudflapRedMat = new THREE.MeshStandardMaterial({
      color: 0xc81e1e,
      metalness: 0.06,
      roughness: 0.68,
    });
    const rollCageMat = new THREE.MeshStandardMaterial({
      color: 0xe8eff7,
      metalness: 0.78,
      roughness: 0.18,
      envMapIntensity: 1.6,
    });
    const interiorDarkMat = new THREE.MeshStandardMaterial({
      color: 0x12161c,
      metalness: 0.08,
      roughness: 0.9,
    });

    this.rotorMat = new THREE.MeshStandardMaterial({
      color: 0xc2cbd4,
      map: autoTex.brakeRotorMap,
      emissive: 0xff3b00,
      emissiveIntensity: 0.0,
      metalness: 0.92,
      roughness: 0.2,
      envMapIntensity: 1.8,
    });

    const plateTex = createNumberPlateTexture(this.livery.numberText, this.livery.accentColor);
    this.numberPlateMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: plateTex ?? undefined,
      roughness: 0.22,
      metalness: 0.1,
      envMapIntensity: 1.5,
    });

    this.reflectiveMaterials.push(
      bodyPrimaryMat,
      liveryAccentMat,
      liveryStripeMat,
      glassMat,
      carbonMat,
      rollCageMat,
      this.rotorMat
    );

    this.headlightLensMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff4d6,
      emissiveIntensity: 3.6,
      roughness: 0.08,
    });
    this.drlMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0xbae6fd,
      emissiveIntensity: 2.8,
      roughness: 0.12,
    });
    this.brakeLightMat = new THREE.MeshStandardMaterial({
      color: 0x7f1111,
      emissive: 0xff1a1a,
      emissiveIntensity: 0.5,
      roughness: 0.16,
    });
    this.reverseLightMat = new THREE.MeshStandardMaterial({
      color: 0xd8e0ea,
      emissive: 0xffffff,
      emissiveIntensity: 0.0,
      roughness: 0.16,
    });

    if (carTemplate) {
      this.mountGlbRallyBody(
        carTemplate,
        bodyPrimaryMat,
        liveryAccentMat,
        glassMat,
        carbonMat,
        rollCageMat,
        interiorDarkMat,
        mudflapRedMat,
        liveryMaps,
        autoTex.grilleAlbedo
      );
      const spots = this.buildLightOpticsOnly(enableSpotLights, autoTex.softGlowTexture);
      this.headSpotLeft = spots.left;
      this.headSpotRight = spots.right;
    } else {
      this.buildSculptedBody(
        bodyPrimaryMat,
        liveryAccentMat,
        liveryStripeMat,
        carbonMat,
        mudflapRedMat,
        liveryMaps,
        autoTex.grilleAlbedo
      );
      this.buildCabinAndRollCage(
        bodyPrimaryMat,
        glassMat,
        rollCageMat,
        interiorDarkMat,
        liveryAccentMat,
        carbonMat
      );
      this.buildWrcSpoiler(bodyPrimaryMat, carbonMat, liveryAccentMat);

      const spots = this.buildLights(carbonMat, enableSpotLights, autoTex.softGlowTexture);
      this.headSpotLeft = spots.left;
      this.headSpotRight = spots.right;
    }

    if (enableSpotLights) {
      this.brakeGlowLight = new THREE.PointLight(0xff2222, 0.3, 6.8, 1.7);
      this.brakeGlowLight.position.set(0, 0.38, 2.34);
      this.chassisPivot.add(this.brakeGlowLight);
    } else {
      this.brakeGlowLight = null;
    }

    this.hoodCamAnchor = new THREE.Object3D();
    this.hoodCamAnchor.position.set(0, 0.96, -0.32);
    this.chassisPivot.add(this.hoodCamAnchor);

    this.buildWheels(this.livery.rimColor, autoTex.tireTreadBump);
    this.applyHeadlightState();
  }

  public setEnvironmentMap(envMap: THREE.Texture | null): void {
    for (const mat of this.reflectiveMaterials) {
      mat.envMap = envMap;
      mat.needsUpdate = true;
    }
  }

  public setHeadlightsEnabled(enabled: boolean): void {
    this.headlightsEnabled = enabled;
    this.applyHeadlightState();
  }

  public toggleHeadlights(): boolean {
    this.headlightsEnabled = !this.headlightsEnabled;
    this.applyHeadlightState();
    return this.headlightsEnabled;
  }

  public areHeadlightsEnabled(): boolean {
    return this.headlightsEnabled;
  }

  public setHeadlightMultiplier(multiplier: number): void {
    this.headlightMultiplier = multiplier;
    this.applyHeadlightState();
  }

  private applyHeadlightState(): void {
    const active = this.headlightsEnabled;
    const spotIntensity = active ? 26 * this.headlightMultiplier : 0;
    if (this.headSpotLeft) this.headSpotLeft.intensity = spotIntensity;
    if (this.headSpotRight) this.headSpotRight.intensity = spotIntensity;
    this.headlightLensMat.emissiveIntensity = active ? 3.2 + this.headlightMultiplier * 1.4 : 0.15;
    this.drlMat.emissiveIntensity = active ? 2.6 : 0.85;
    for (const cone of this.beamCones) {
      cone.visible = active && this.headlightMultiplier >= 0.8;
    }
  }

  /**
   * Clones the smoothly lofted 3D WRC Rally1 GLB model and binds per-racer
   * 1024px automotive PBR livery/panel-seam/dirt skins, mirror Clearcoat, and honeycomb grille.
   */
  private mountGlbRallyBody(
    template: THREE.Group,
    bodyMat: THREE.Material,
    accentMat: THREE.Material,
    glassMat: THREE.Material,
    carbonMat: THREE.Material,
    rollCageMat: THREE.Material,
    interiorMat: THREE.Material,
    mudflapMat: THREE.Material,
    liveryMaps: CarLiveryPbrMaps,
    grilleAlbedo: THREE.CanvasTexture | null
  ): void {
    const c = this.chassisPivot;

    const sideSkinMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: liveryMaps.sideAlbedo ?? undefined,
      normalMap: liveryMaps.sideNormal ?? undefined,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: liveryMaps.sideRoughness ?? undefined,
      roughness: 1.0,
      metalness: 0.48,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      reflectivity: 1.0,
      envMapIntensity: 2.85,
    });
    const hoodSkinMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: liveryMaps.hoodAlbedo ?? undefined,
      normalMap: liveryMaps.hoodNormal ?? undefined,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.12,
      metalness: 0.5,
      clearcoat: 1.0,
      clearcoatRoughness: 0.018,
      reflectivity: 1.0,
      envMapIntensity: 2.95,
    });
    const rearSkinMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: liveryMaps.rearAlbedo ?? undefined,
      roughness: 0.2,
      metalness: 0.44,
      clearcoat: 0.96,
      clearcoatRoughness: 0.035,
      envMapIntensity: 2.6,
    });
    const grilleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: grilleAlbedo ?? undefined,
      metalness: 0.72,
      roughness: 0.34,
      envMapIntensity: 1.6,
    });
    this.reflectiveMaterials.push(sideSkinMat, hoodSkinMat, rearSkinMat, grilleMat);

    const materialMap: Record<string, THREE.Material> = {
      BodyPaint: bodyMat,
      SideLivery: sideSkinMat,
      HoodLivery: hoodSkinMat,
      RearLivery: rearSkinMat,
      Glass: glassMat,
      CarbonAero: carbonMat,
      Grille: grilleMat,
      Headlight: this.headlightLensMat,
      DRL: this.drlMat,
      Taillight: this.brakeLightMat,
      ReverseLight: this.reverseLightMat,
      RollCage: rollCageMat,
      Interior: interiorMat,
      AccentPaint: accentMat,
      Mudflap: mudflapMat,
    };

    const clone = template.clone(true);
    clone.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      const slotName = origMat?.name ?? '';
      const mapped = materialMap[slotName];
      if (mapped) {
        obj.material = mapped;
      }
      const isGlassOrGlow =
        slotName === 'Glass' ||
        slotName === 'Headlight' ||
        slotName === 'DRL' ||
        slotName === 'Taillight' ||
        slotName === 'ReverseLight';
      obj.castShadow = !isGlassOrGlow;
      obj.receiveShadow = !isGlassOrGlow;
    });
    c.add(clone);

    // Roof race number plate, titanium exhaust & whip rally antenna
    const roofPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.52), this.numberPlateMat);
    roofPlate.rotation.x = -Math.PI / 2;
    roofPlate.position.set(0, 1.192, 0.5);
    c.add(roofPlate);

    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.011, 0.48, 6), carbonMat);
    antenna.position.set(0.26, 1.38, 0.82);
    antenna.rotation.x = -0.22;
    c.add(antenna);

    const exhaustMat = new THREE.MeshStandardMaterial({
      color: 0xd8e0e8,
      metalness: 0.96,
      roughness: 0.1,
      envMapIntensity: 2.5,
    });
    this.reflectiveMaterials.push(exhaustMat);
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.064, 0.28, 16), exhaustMat);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(0.46, 0.15, 2.08);
    c.add(exhaust);
  }

  /**
   * Adds real SpotLights, volumetric mist light cones, and optical headlight lens flares
   * onto the GLB rally car without duplicating GLB lamp housings.
   */
  private buildLightOpticsOnly(
    enableSpotLights: boolean,
    softGlowTex: THREE.CanvasTexture | null
  ): { left: THREE.SpotLight | null; right: THREE.SpotLight | null } {
    const c = this.chassisPivot;

    if (softGlowTex) {
      for (const side of [-1, 1]) {
        const spriteMat = new THREE.SpriteMaterial({
          map: softGlowTex,
          color: 0xfff3d4,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const flare = new THREE.Sprite(spriteMat);
        flare.position.set(side * 0.62, 0.41, -2.08);
        flare.scale.set(0.55, 0.55, 1);
        c.add(flare);
      }
    }

    let left: THREE.SpotLight | null = null;
    let right: THREE.SpotLight | null = null;
    if (enableSpotLights) {
      const beamMat = new THREE.MeshBasicMaterial({
        color: 0xfff1cc,
        transparent: true,
        opacity: 0.065,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const beamGeo = new THREE.ConeGeometry(2.1, 13.5, 14, 1, true);
      beamGeo.translate(0, -6.75, 0);
      beamGeo.rotateX(Math.PI / 2);

      const createSpot = (side: -1 | 1): THREE.SpotLight => {
        const spot = new THREE.SpotLight(0xfff4dc, 26, 66, Math.PI / 5.0, 0.6, 1.25);
        spot.position.set(side * 0.62, 0.46, -2.06);
        const target = new THREE.Object3D();
        target.position.set(side * 1.4, -0.6, -28);
        c.add(target);
        spot.target = target;
        c.add(spot);

        const cone = new THREE.Mesh(beamGeo, beamMat);
        cone.position.set(side * 0.62, 0.43, -2.08);
        cone.rotation.x = -0.04;
        cone.rotation.y = side * -0.03;
        c.add(cone);
        this.beamCones.push(cone);

        return spot;
      };
      left = createSpot(-1);
      right = createSpot(1);
    }

    return { left, right };
  }

  /**
   * Builds a smooth aerodynamic WRC rally bodywork silhouette via beveled ExtrudeGeometry
   * (curved hood, tapered nose, wide sculpted rally arches, carbon splitter/diffuser, livery).
   */
  private buildSculptedBody(
    bodyMat: THREE.Material,
    accentMat: THREE.Material,
    stripeMat: THREE.Material,
    carbonMat: THREE.Material,
    mudflapMat: THREE.Material,
    liveryMaps: CarLiveryPbrMaps,
    grilleAlbedo: THREE.CanvasTexture | null
  ): void {
    const c = this.chassisPivot;

    // High-res 1K Clearcoat Automotive Side, Hood & Rear Tailgate PBR materials
    const sideSkinMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: liveryMaps.sideAlbedo ?? undefined,
      normalMap: liveryMaps.sideNormal ?? undefined,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: liveryMaps.sideRoughness ?? undefined,
      roughness: 1.0,
      metalness: 0.46,
      clearcoat: 1.0,
      clearcoatRoughness: 0.025,
      reflectivity: 1.0,
      envMapIntensity: 2.7,
    });
    const hoodSkinMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: liveryMaps.hoodAlbedo ?? undefined,
      normalMap: liveryMaps.hoodNormal ?? undefined,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.13,
      metalness: 0.48,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      reflectivity: 1.0,
      envMapIntensity: 2.85,
    });
    const rearSkinMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: liveryMaps.rearAlbedo ?? undefined,
      roughness: 0.22,
      metalness: 0.42,
      clearcoat: 0.95,
      clearcoatRoughness: 0.04,
      envMapIntensity: 2.5,
    });
    this.reflectiveMaterials.push(sideSkinMat, hoodSkinMat, rearSkinMat);

    // 1. Sculpted beveled lower rally body silhouette extruded across width (1.58m + bevels -> 1.74m)
    const bodyProfile = new THREE.Shape();
    bodyProfile.moveTo(-2.0, 0.14);
    bodyProfile.quadraticCurveTo(-2.06, 0.34, -1.9, 0.45);
    bodyProfile.quadraticCurveTo(-1.35, 0.58, -0.68, 0.62);
    bodyProfile.lineTo(1.72, 0.65);
    bodyProfile.quadraticCurveTo(1.98, 0.62, 2.02, 0.44);
    bodyProfile.lineTo(1.98, 0.16);
    bodyProfile.lineTo(-2.0, 0.14);

    const bodyGeo = new THREE.ExtrudeGeometry(bodyProfile, {
      depth: 1.56,
      bevelEnabled: true,
      bevelThickness: 0.09,
      bevelSize: 0.065,
      bevelSegments: 4,
      curveSegments: 14,
    });
    bodyGeo.translate(0, 0, -0.78);
    bodyGeo.rotateY(-Math.PI / 2);
    const bodyShell = new THREE.Mesh(bodyGeo, bodyMat);
    bodyShell.castShadow = true;
    bodyShell.receiveShadow = true;
    c.add(bodyShell);

    // 2. Sculpted beveled widebody rally fender flares (front & rear) + 1K UV-mapped side door livery skins
    const archProfile = new THREE.Shape();
    archProfile.moveTo(-0.5, 0.08);
    archProfile.quadraticCurveTo(-0.46, 0.48, 0, 0.5);
    archProfile.quadraticCurveTo(0.46, 0.48, 0.5, 0.08);
    archProfile.lineTo(0.38, 0.08);
    archProfile.quadraticCurveTo(0.32, 0.37, 0, 0.39);
    archProfile.quadraticCurveTo(-0.32, 0.37, -0.38, 0.08);
    archProfile.closePath();

    const flareGeo = new THREE.ExtrudeGeometry(archProfile, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.025,
      bevelSegments: 3,
      curveSegments: 12,
    });
    flareGeo.translate(0, 0, -0.07);
    flareGeo.rotateY(-Math.PI / 2);

    const sideSkinGeo = new THREE.PlaneGeometry(1.72, 0.48);

    for (const side of [-1, 1]) {
      const fFlare = new THREE.Mesh(flareGeo, bodyMat);
      fFlare.position.set(side * 0.87, 0.08, -1.28);
      fFlare.castShadow = true;
      fFlare.receiveShadow = true;
      c.add(fFlare);

      const rFlare = new THREE.Mesh(flareGeo, bodyMat);
      rFlare.position.set(side * 0.89, 0.1, 1.28);
      rFlare.scale.set(1.06, 1.06, 1.08);
      rFlare.castShadow = true;
      rFlare.receiveShadow = true;
      c.add(rFlare);

      // Flush 1024x512 textured side door panel (panel seams, start number, WRC stripes, fender vents, road grime)
      const sideSkin = new THREE.Mesh(sideSkinGeo, sideSkinMat);
      sideSkin.position.set(side * 0.874, 0.39, 0.02);
      sideSkin.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      sideSkin.receiveShadow = true;
      c.add(sideSkin);

      // Woven carbon aero side skirts & red flexible rally mudflaps
      c.add(this.makeBox(0.14, 0.085, 1.56, carbonMat, side * 0.88, 0.07, 0.0));
      const fFlap = this.makeBox(0.28, 0.24, 0.022, mudflapMat, side * 0.82, 0.04, -0.82);
      fFlap.rotation.x = 0.12;
      c.add(fFlap);
      const rFlap = this.makeBox(0.3, 0.25, 0.022, mudflapMat, side * 0.83, 0.04, 1.74);
      rFlap.rotation.x = 0.14;
      c.add(rFlap);
    }

    // 3. Flush 1024x1024 UV-mapped Hood Skin (racing stripes, carbon heat louvers, hood pins, panel seams)
    const hoodSkin = new THREE.Mesh(new THREE.PlaneGeometry(1.52, 1.28), hoodSkinMat);
    hoodSkin.position.set(0, 0.608, -1.29);
    hoodSkin.rotation.x = -Math.PI / 2 + 0.12;
    hoodSkin.receiveShadow = true;
    c.add(hoodSkin);

    // Sculpted hood turbo intercooler scoop + rear stripe accent
    const scoopGeo = new THREE.BoxGeometry(0.54, 0.075, 0.44);
    const scoop = new THREE.Mesh(scoopGeo, bodyMat);
    scoop.position.set(0, 0.645, -1.22);
    scoop.rotation.x = 0.1;
    scoop.castShadow = true;
    c.add(scoop);
    c.add(this.makeBox(0.44, 0.048, 0.06, carbonMat, 0, 0.645, -1.43));
    c.add(this.makeBox(0.16, 0.012, 0.36, stripeMat, 0, 0.684, -1.22));

    // Flush 1024x512 Rear Tailgate & Rally License Plate Panel (prominently visible from Chase Camera!)
    const rearPanel = new THREE.Mesh(new THREE.PlaneGeometry(1.56, 0.42), rearSkinMat);
    rearPanel.position.set(0, 0.395, 2.026);
    rearPanel.receiveShadow = true;
    c.add(rearPanel);

    // 4. Protective carbon undertray, 512px Honeycomb Front Intercooler Grille, aero splitter & canards
    c.add(this.makeBox(1.56, 0.14, 3.84, carbonMat, 0, 0.07, 0.02));
    const grilleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: grilleAlbedo ?? undefined,
      metalness: 0.72,
      roughness: 0.34,
      envMapIntensity: 1.5,
    });
    this.reflectiveMaterials.push(grilleMat);
    const frontGrille = new THREE.Mesh(new THREE.PlaneGeometry(1.16, 0.22), grilleMat);
    frontGrille.position.set(0, 0.255, -2.092);
    frontGrille.rotation.y = Math.PI;
    c.add(frontGrille);
    c.add(this.makeBox(1.18, 0.22, 0.06, carbonMat, 0, 0.255, -2.06));

    const splitter = this.makeBox(1.9, 0.04, 0.34, carbonMat, 0, 0.09, -2.04);
    c.add(splitter);
    for (const side of [-1, 1]) {
      const canard = this.makeBox(0.13, 0.024, 0.24, carbonMat, side * 0.93, 0.19, -1.96);
      canard.rotation.z = side * 0.25;
      c.add(canard);
    }

    // 5. Rear carbon diffuser with vertical aero strakes + titanium exhaust
    c.add(this.makeBox(1.48, 0.16, 0.22, carbonMat, 0, 0.13, 2.04));
    for (let i = -1.5; i <= 1.5; i += 1) {
      c.add(this.makeBox(0.024, 0.14, 0.24, carbonMat, i * 0.34, 0.13, 2.08));
    }

    const exhaustMat = new THREE.MeshStandardMaterial({
      color: 0xd4dde6,
      metalness: 0.96,
      roughness: 0.1,
      envMapIntensity: 2.4,
    });
    this.reflectiveMaterials.push(exhaustMat);
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.064, 0.28, 16), exhaustMat);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(0.46, 0.15, 2.1);
    c.add(exhaust);

    // Aerodynamic WRC side mirrors
    for (const side of [-1, 1]) {
      c.add(this.makeBox(0.14, 0.032, 0.048, carbonMat, side * 0.84, 0.68, -0.56));
      const mirror = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 8), accentMat);
      mirror.scale.set(1.2, 0.72, 1.0);
      mirror.position.set(side * 0.94, 0.71, -0.55);
      mirror.castShadow = true;
      c.add(mirror);
    }
  }

  private buildCabinAndRollCage(
    bodyMat: THREE.Material,
    glassMat: THREE.Material,
    rollCageMat: THREE.Material,
    interiorMat: THREE.Material,
    accentMat: THREE.Material,
    carbonMat: THREE.Material
  ): void {
    const c = this.chassisPivot;

    // Cockpit tub, dashboard & steering wheel
    c.add(this.makeBox(1.36, 0.06, 1.85, interiorMat, 0, 0.5, 0.24));
    c.add(this.makeBox(1.32, 0.2, 0.34, interiorMat, 0, 0.7, -0.44));

    const steeringWheel = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.018, 8, 18), carbonMat);
    steeringWheel.position.set(-0.34, 0.8, -0.24);
    steeringWheel.rotation.x = -0.35;
    c.add(steeringWheel);

    for (const side of [-0.34, 0.34]) {
      c.add(this.makeBox(0.38, 0.08, 0.42, interiorMat, side, 0.58, 0.22));
      const seatBack = this.makeBox(0.36, 0.52, 0.085, interiorMat, side, 0.86, 0.42);
      seatBack.rotation.x = -0.16;
      c.add(seatBack);
      const harness = this.makeBox(0.17, 0.36, 0.03, accentMat, side, 0.88, 0.37);
      harness.rotation.x = -0.16;
      c.add(harness);
    }

    // Internal tubular ROLL CAGE (prominently visible through reflective curved glass)
    const tubeR = 0.025;
    for (const side of [-0.57, 0.57]) {
      c.add(this.makeTube(new THREE.Vector3(side, 0.52, 0.52), new THREE.Vector3(side, 1.09, 0.52), tubeR, rollCageMat));
      c.add(this.makeTube(new THREE.Vector3(side, 0.58, -0.58), new THREE.Vector3(side, 1.09, -0.1), tubeR, rollCageMat));
      c.add(this.makeTube(new THREE.Vector3(side, 1.09, -0.1), new THREE.Vector3(side, 1.09, 0.52), tubeR, rollCageMat));
      c.add(this.makeTube(new THREE.Vector3(side, 1.09, 0.52), new THREE.Vector3(side * 0.92, 0.62, 1.42), tubeR, rollCageMat));
      c.add(this.makeTube(new THREE.Vector3(side, 0.62, -0.44), new THREE.Vector3(side, 0.76, 0.48), tubeR * 0.85, rollCageMat));
    }
    c.add(this.makeTube(new THREE.Vector3(-0.57, 1.09, -0.1), new THREE.Vector3(0.57, 1.09, -0.1), tubeR, rollCageMat));
    c.add(this.makeTube(new THREE.Vector3(-0.57, 1.09, 0.52), new THREE.Vector3(0.57, 1.09, 0.52), tubeR, rollCageMat));
    c.add(this.makeTube(new THREE.Vector3(-0.55, 1.06, 0.52), new THREE.Vector3(0.55, 0.58, 0.52), tubeR * 0.9, rollCageMat));
    c.add(this.makeTube(new THREE.Vector3(0.55, 1.06, 0.52), new THREE.Vector3(-0.55, 0.58, 0.52), tubeR * 0.9, rollCageMat));
    c.add(this.makeTube(new THREE.Vector3(-0.55, 0.82, 0.52), new THREE.Vector3(0.55, 0.82, 0.52), tubeR * 0.85, rollCageMat));

    // Sculpted beveled roof canopy + WRC roof air scoop + roof race number plate + whip antenna
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-0.22, 1.13);
    roofShape.quadraticCurveTo(0.36, 1.22, 0.96, 1.13);
    roofShape.lineTo(0.96, 1.08);
    roofShape.lineTo(-0.22, 1.08);
    roofShape.closePath();
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
      depth: 1.22,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.03,
      bevelSegments: 3,
      curveSegments: 10,
    });
    roofGeo.translate(0, 0, -0.61);
    roofGeo.rotateY(-Math.PI / 2);
    const roofMesh = new THREE.Mesh(roofGeo, bodyMat);
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    c.add(roofMesh);

    const roofPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.54), this.numberPlateMat);
    roofPlate.rotation.x = -Math.PI / 2;
    roofPlate.position.set(0, 1.208, 0.52);
    c.add(roofPlate);

    c.add(this.makeBox(0.3, 0.09, 0.42, bodyMat, 0, 1.22, 0.02));
    c.add(this.makeBox(0.22, 0.052, 0.05, carbonMat, 0, 1.22, -0.19));

    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.011, 0.48, 6), carbonMat);
    antenna.position.set(0.28, 1.4, 0.82);
    antenna.rotation.x = -0.22;
    c.add(antenna);

    // Exterior raked pillars (A, B, C)
    for (const side of [-1, 1]) {
      const aPillar = this.makeBox(0.072, 0.62, 0.085, bodyMat, side * 0.66, 0.88, -0.42);
      aPillar.rotation.x = 0.64;
      aPillar.rotation.z = side * 0.16;
      c.add(aPillar);

      const bPillar = this.makeBox(0.06, 0.56, 0.11, carbonMat, side * 0.67, 0.87, 0.38);
      bPillar.rotation.z = side * 0.15;
      c.add(bPillar);

      const cPillar = this.makeBox(0.09, 0.64, 0.24, bodyMat, side * 0.67, 0.88, 1.24);
      cPillar.rotation.x = -0.62;
      cPillar.rotation.z = side * 0.16;
      c.add(cPillar);
    }

    // Physical reflective automotive glass panes
    const windshield = this.makeBox(1.28, 0.6, 0.028, glassMat, 0, 0.88, -0.45);
    windshield.rotation.x = -0.84;
    windshield.castShadow = false;
    c.add(windshield);

    const rearGlass = this.makeBox(1.24, 0.64, 0.028, glassMat, 0, 0.88, 1.3);
    rearGlass.rotation.x = 0.74;
    rearGlass.castShadow = false;
    c.add(rearGlass);

    for (const side of [-1, 1]) {
      const sideGlass = this.makeBox(0.024, 0.46, 1.48, glassMat, side * 0.68, 0.86, 0.4);
      sideGlass.rotation.z = side * 0.16;
      sideGlass.castShadow = false;
      c.add(sideGlass);
    }
  }

  private buildWrcSpoiler(
    bodyMat: THREE.Material,
    carbonMat: THREE.Material,
    accentMat: THREE.Material
  ): void {
    const c = this.chassisPivot;

    for (const side of [-0.52, 0.52]) {
      const strut = this.makeBox(0.052, 0.44, 0.24, carbonMat, side, 0.98, 1.84);
      strut.rotation.x = -0.18;
      c.add(strut);
    }

    // Sculpted airfoil main blade
    const airfoil = new THREE.Shape();
    airfoil.moveTo(-0.18, 0.02);
    airfoil.quadraticCurveTo(0, 0.06, 0.18, 0.01);
    airfoil.quadraticCurveTo(0, -0.01, -0.18, 0.02);
    const wingGeo = new THREE.ExtrudeGeometry(airfoil, {
      depth: 1.66,
      bevelEnabled: false,
      curveSegments: 10,
    });
    wingGeo.translate(0, 0, -0.83);
    wingGeo.rotateY(-Math.PI / 2);
    const mainWing = new THREE.Mesh(wingGeo, bodyMat);
    mainWing.position.set(0, 1.18, 1.9);
    mainWing.rotation.x = 0.08;
    mainWing.castShadow = true;
    c.add(mainWing);

    const upperWing = this.makeBox(1.64, 0.028, 0.15, carbonMat, 0, 1.27, 1.98);
    upperWing.rotation.x = 0.18;
    c.add(upperWing);

    for (const side of [-0.84, 0.84]) {
      c.add(this.makeBox(0.03, 0.3, 0.44, bodyMat, side, 1.18, 1.92));
      c.add(this.makeBox(0.036, 0.048, 0.4, accentMat, side, 1.29, 1.92));
    }
  }

  private buildLights(
    carbonMat: THREE.Material,
    enableSpotLights: boolean,
    softGlowTex: THREE.CanvasTexture | null
  ): { left: THREE.SpotLight | null; right: THREE.SpotLight | null } {
    const c = this.chassisPivot;

    for (const side of [-1, 1]) {
      const housing = this.makeBox(0.38, 0.13, 0.09, carbonMat, side * 0.62, 0.42, -2.01);
      housing.rotation.y = side * -0.16;
      c.add(housing);

      const lens = this.makeBox(0.31, 0.082, 0.05, this.headlightLensMat, side * 0.62, 0.42, -2.04);
      lens.rotation.y = side * -0.16;
      lens.castShadow = false;
      c.add(lens);

      const drl = this.makeBox(0.36, 0.022, 0.04, this.drlMat, side * 0.62, 0.475, -2.04);
      drl.rotation.y = side * -0.16;
      drl.castShadow = false;
      c.add(drl);

      // Subtle optical headlight flare sprite
      if (softGlowTex) {
        const spriteMat = new THREE.SpriteMaterial({
          map: softGlowTex,
          color: 0xfff3d4,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const flare = new THREE.Sprite(spriteMat);
        flare.position.set(side * 0.62, 0.42, -2.1);
        flare.scale.set(0.55, 0.55, 1);
        c.add(flare);
      }
    }

    // 4-lamp WRC auxiliary carbon rally light pod on the hood lip
    c.add(this.makeBox(0.94, 0.085, 0.18, carbonMat, 0, 0.51, -1.96));
    const lampGeo = new THREE.CylinderGeometry(0.072, 0.082, 0.12, 16);
    const lensGeo = new THREE.CircleGeometry(0.068, 16);
    for (const xPos of [-0.34, -0.115, 0.115, 0.34]) {
      const lamp = new THREE.Mesh(lampGeo, carbonMat);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(xPos, 0.52, -2.0);
      c.add(lamp);

      const lampLens = new THREE.Mesh(lensGeo, this.headlightLensMat);
      lampLens.rotation.y = Math.PI;
      lampLens.position.set(xPos, 0.52, -2.062);
      c.add(lampLens);
    }

    let left: THREE.SpotLight | null = null;
    let right: THREE.SpotLight | null = null;
    if (enableSpotLights) {
      const beamMat = new THREE.MeshBasicMaterial({
        color: 0xfff1cc,
        transparent: true,
        opacity: 0.065,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const beamGeo = new THREE.ConeGeometry(2.1, 13.5, 14, 1, true);
      beamGeo.translate(0, -6.75, 0);
      beamGeo.rotateX(Math.PI / 2);

      const createSpot = (side: -1 | 1): THREE.SpotLight => {
        const spot = new THREE.SpotLight(0xfff4dc, 26, 66, Math.PI / 5.0, 0.6, 1.25);
        spot.position.set(side * 0.62, 0.46, -2.08);
        const target = new THREE.Object3D();
        target.position.set(side * 1.4, -0.6, -28);
        c.add(target);
        spot.target = target;
        c.add(spot);

        // Soft volumetric-style light cone in mist/rain/winter fog
        const cone = new THREE.Mesh(beamGeo, beamMat);
        cone.position.set(side * 0.62, 0.44, -2.1);
        cone.rotation.x = -0.04;
        cone.rotation.y = side * -0.03;
        c.add(cone);
        this.beamCones.push(cone);

        return spot;
      };
      left = createSpot(-1);
      right = createSpot(1);
    }

    // Rear full-width LED tail/brake bar & sculpted housings
    const rearStrip = this.makeBox(1.52, 0.042, 0.04, this.brakeLightMat, 0, 0.46, 2.04);
    rearStrip.castShadow = false;
    c.add(rearStrip);

    for (const side of [-1, 1]) {
      c.add(this.makeBox(0.4, 0.14, 0.07, carbonMat, side * 0.64, 0.43, 2.02));
      const brakeCluster = this.makeBox(0.33, 0.1, 0.04, this.brakeLightMat, side * 0.64, 0.43, 2.048);
      brakeCluster.castShadow = false;
      c.add(brakeCluster);

      const revLamp = this.makeBox(0.14, 0.042, 0.04, this.reverseLightMat, side * 0.36, 0.39, 2.048);
      revLamp.castShadow = false;
      c.add(revLamp);
    }

    return { left, right };
  }

  private buildWheels(rimColorHex: number, treadBump: THREE.DataTexture): void {
    const halfTrack = this.config.trackWidthM * 0.5;
    const halfWB = this.config.wheelbaseM * 0.5;
    const radius = this.config.wheelRadiusM;
    const width = 0.28;

    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x16191e,
      bumpMap: treadBump,
      bumpScale: 0.018,
      roughness: 0.88,
      metalness: 0.04,
    });
    const sidewallMat = new THREE.MeshStandardMaterial({
      color: 0x1e2228,
      roughness: 0.78,
      metalness: 0.06,
    });
    const rimAlloyMat = new THREE.MeshStandardMaterial({
      color: rimColorHex,
      metalness: 0.84,
      roughness: 0.19,
      envMapIntensity: 1.5,
    });
    const caliperRedMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      metalness: 0.45,
      roughness: 0.26,
      envMapIntensity: 1.1,
    });

    this.reflectiveMaterials.push(rimAlloyMat, caliperRedMat);

    const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 28);
    tireGeo.rotateZ(Math.PI / 2);

    // Rounded tire shoulder rings for photorealistic profile (not flat cylinder edges)
    const shoulderGeo = new THREE.TorusGeometry(radius - 0.032, 0.034, 10, 28);
    shoulderGeo.rotateY(Math.PI / 2);

    const rimBarrelGeo = new THREE.CylinderGeometry(radius * 0.65, radius * 0.65, width + 0.01, 22);
    rimBarrelGeo.rotateZ(Math.PI / 2);

    const rimLipGeo = new THREE.TorusGeometry(radius * 0.64, 0.016, 8, 24);
    rimLipGeo.rotateY(Math.PI / 2);

    const rotorGeo = new THREE.CylinderGeometry(radius * 0.52, radius * 0.52, 0.028, 22);
    rotorGeo.rotateZ(Math.PI / 2);

    const hubGeo = new THREE.CylinderGeometry(0.064, 0.064, width + 0.028, 12);
    hubGeo.rotateZ(Math.PI / 2);

    const spokeGeo = new THREE.BoxGeometry(0.026, radius * 1.24, 0.032);

    const specs = [
      { x: -halfTrack, z: -halfWB, isFront: true, isLeft: true },
      { x: halfTrack, z: -halfWB, isFront: true, isLeft: false },
      { x: -halfTrack, z: halfWB, isFront: false, isLeft: true },
      { x: halfTrack, z: halfWB, isFront: false, isLeft: false },
    ];

    for (const spec of specs) {
      const mount = new THREE.Group();
      mount.position.set(spec.x, radius, spec.z);
      this.root.add(mount);

      const steerPivot = new THREE.Group();
      mount.add(steerPivot);

      // Fixed Brembo-style red brake caliper on the upright knuckle
      const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.145, 0.09), caliperRedMat);
      caliper.position.set(spec.isLeft ? 0.02 : -0.02, 0.04, spec.isFront ? 0.13 : -0.13);
      steerPivot.add(caliper);

      const spinGroup = new THREE.Group();
      steerPivot.add(spinGroup);

      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      tire.receiveShadow = true;
      spinGroup.add(tire);

      for (const sideOff of [-width * 0.44, width * 0.44]) {
        const shoulder = new THREE.Mesh(shoulderGeo, sidewallMat);
        shoulder.position.x = sideOff;
        spinGroup.add(shoulder);
      }

      spinGroup.add(new THREE.Mesh(rimBarrelGeo, rimAlloyMat));

      const outerFaceX = spec.isLeft ? -(width * 0.5 + 0.004) : width * 0.5 + 0.004;
      const lip = new THREE.Mesh(rimLipGeo, rimAlloyMat);
      lip.position.x = outerFaceX;
      spinGroup.add(lip);

      const rotor = new THREE.Mesh(rotorGeo, this.rotorMat);
      rotor.position.x = spec.isLeft ? 0.02 : -0.02;
      spinGroup.add(rotor);

      spinGroup.add(new THREE.Mesh(hubGeo, caliperRedMat));

      // 10-spoke OZ-Racing style rally alloy spokes
      for (let s = 0; s < 5; s++) {
        const spoke = new THREE.Mesh(spokeGeo, rimAlloyMat);
        spoke.position.x = outerFaceX;
        spoke.rotation.x = (s * Math.PI) / 5;
        spinGroup.add(spoke);
      }

      this.wheels.push({
        mount,
        steerPivot,
        spinGroup,
        isFront: spec.isFront,
        isLeft: spec.isLeft,
        restY: radius,
        localX: spec.x,
        localZ: spec.z,
      });
    }
  }

  public syncFromPhysics(state: CarPhysicsState, dt: number): void {
    this.root.position.set(state.x, state.y, state.z);
    this.root.rotation.set(state.terrainPitch, state.heading, state.terrainRoll, 'YXZ');

    this.chassisPivot.position.y = 0.34 + state.bodyHeave;
    this.chassisPivot.rotation.x = state.bodyPitch;
    this.chassisPivot.rotation.z = state.bodyRoll;

    const baseSteer = state.frontWheelSteerAngle;
    const wb = this.config.wheelbaseM;
    const tw = this.config.trackWidthM;

    for (let i = 0; i < this.wheels.length; i++) {
      const wheel = this.wheels[i]!;
      wheel.mount.position.y = wheel.restY + Math.max(-0.025, state.wheelCompression[i]! * 0.14);

      if (wheel.isFront) {
        let ackermannSteer = baseSteer;
        if (Math.abs(baseSteer) > 0.005) {
          const turnRadius = wb / Math.tan(Math.abs(baseSteer));
          const isInner = (baseSteer > 0 && wheel.isLeft) || (baseSteer < 0 && !wheel.isLeft);
          const adjRadius = Math.max(0.6, isInner ? turnRadius - tw * 0.5 : turnRadius + tw * 0.5);
          ackermannSteer = Math.sign(baseSteer) * Math.atan(wb / adjRadius);
        }
        wheel.steerPivot.rotation.y = ackermannSteer;
      }

      wheel.spinGroup.rotation.x = state.wheelSpin[i]!;
    }

    // Dynamic brake light bloom + brake disc heat glow under hard high-speed braking!
    const targetBrake = state.isBraking ? 4.8 : 0.5;
    const blend = Math.min(1, dt * 18);
    this.brakeIntensity += (targetBrake - this.brakeIntensity) * blend;
    this.brakeLightMat.emissiveIntensity = this.brakeIntensity;
    if (this.brakeGlowLight) {
      this.brakeGlowLight.intensity = state.isBraking ? 4.6 : 0.3;
    }

    const heating = state.isBraking && state.speedKmh > 35 ? 1.8 * dt : -0.65 * dt;
    this.brakeHeat = Math.max(0, Math.min(1, this.brakeHeat + heating));
    this.rotorMat.emissiveIntensity = this.brakeHeat * 2.2;

    const targetReverse = state.isReversing ? 3.6 : 0.0;
    this.reverseIntensity += (targetReverse - this.reverseIntensity) * blend;
    this.reverseLightMat.emissiveIntensity = this.reverseIntensity;
  }

  public getWheelContactWorldPosition(index: number, target: THREE.Vector3): THREE.Vector3 {
    const wheel = this.wheels[index];
    if (!wheel) return target.set(0, 0, 0);
    this.wheelWorldPos.set(0, -this.config.wheelRadiusM + 0.04, 0);
    wheel.mount.localToWorld(this.wheelWorldPos);
    return target.copy(this.wheelWorldPos);
  }

  private makeBox(
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  private makeTube(
    start: THREE.Vector3,
    end: THREE.Vector3,
    radius: number,
    mat: THREE.Material
  ): THREE.Mesh {
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 8), mat);
    mesh.position.copy(start).addScaledVector(dir, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    return mesh;
  }
}
