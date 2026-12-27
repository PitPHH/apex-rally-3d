import * as THREE from 'three';
import { PLAYER_PROFILE, type CarLiverySpec } from '../ai/RacerProfiles.ts';
import type { CarPhysicsState } from '../physics/RallyCarPhysics.ts';
import { RALLY_CAR_CONFIG, type VehicleConfig } from '../physics/VehicleConfig.ts';

export interface RallyCarModelOptions {
  readonly config?: VehicleConfig;
  readonly livery?: CarLiverySpec;
  /** Disable dynamic SpotLights on AI cars to keep 6-car grids locked at 60 FPS on iPhone Safari */
  readonly enableSpotLights?: boolean;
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
 * Creates a crisp 128x128 motorsport door/roof start-number plate texture procedurally.
 */
function createNumberPlateTexture(numberText: string, accentHex: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Clean white racing plate with bold motorsport top stripe
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 128, 128);

  const accentCss = `#${accentHex.toString(16).padStart(6, '0')}`;
  ctx.fillStyle = accentCss;
  ctx.fillRect(0, 0, 128, 22);

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 122, 122);

  ctx.fillStyle = '#0f172a';
  ctx.font = '900 72px "SF Pro Display", -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(numberText, 64, 78);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Procedural WRC-inspired 3D Rally Car with Clearcoat physical paint, customizable
 * liveries & start numbers, tubular roll cage, 4 Ackermann wheels, headlights, and brake lights.
 */
export class RallyCarModel {
  public readonly root: THREE.Group;
  public readonly chassisPivot: THREE.Group;
  public readonly hoodCamAnchor: THREE.Object3D;

  private readonly config: VehicleConfig;
  private readonly livery: CarLiverySpec;
  private readonly wheels: WheelAssembly[] = [];

  // Materials receiving live CubeCamera dynamic reflections
  private readonly reflectiveMaterials: (THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial)[] = [];

  // Dynamic light elements
  private readonly headlightLensMat: THREE.MeshStandardMaterial;
  private readonly drlMat: THREE.MeshStandardMaterial;
  private readonly brakeLightMat: THREE.MeshStandardMaterial;
  private readonly reverseLightMat: THREE.MeshStandardMaterial;
  private readonly brakeGlowLight: THREE.PointLight | null;
  private readonly headSpotLeft: THREE.SpotLight | null;
  private readonly headSpotRight: THREE.SpotLight | null;
  private readonly numberPlateMat: THREE.MeshStandardMaterial;
  private readonly wheelWorldPos = new THREE.Vector3();

  private brakeIntensity = 0.45;
  private reverseIntensity = 0.0;
  private headlightsEnabled = true;
  private headlightMultiplier = 1.0;

  constructor(options: RallyCarModelOptions | VehicleConfig = {}) {
    const isLegacyConfig = 'massKg' in options;
    this.config = isLegacyConfig ? options : (options.config ?? RALLY_CAR_CONFIG);
    this.livery = isLegacyConfig ? PLAYER_PROFILE.livery : (options.livery ?? PLAYER_PROFILE.livery);
    const enableSpotLights = isLegacyConfig ? true : (options.enableSpotLights ?? true);

    this.root = new THREE.Group();
    this.root.name = `RallyCar_${this.livery.numberText}`;
    this.root.rotation.order = 'YXZ';

    // Sprung chassis pivot (receives suspension heave, pitch, and roll)
    this.chassisPivot = new THREE.Group();
    this.chassisPivot.position.y = 0.36;
    this.root.add(this.chassisPivot);

    // Physical Clearcoat Rally Paint & Automotive Glass for CubeCamera reflections
    const bodyPrimaryMat = new THREE.MeshPhysicalMaterial({
      color: this.livery.primaryColor,
      metalness: 0.54,
      roughness: 0.24,
      clearcoat: 1.0,
      clearcoatRoughness: 0.07,
      reflectivity: 1.0,
      envMapIntensity: 1.45,
    });
    const liveryAccentMat = new THREE.MeshPhysicalMaterial({
      color: this.livery.accentColor,
      metalness: 0.22,
      roughness: 0.26,
      clearcoat: 0.9,
      clearcoatRoughness: 0.1,
      envMapIntensity: 1.2,
    });
    const liveryStripeMat = new THREE.MeshPhysicalMaterial({
      color: this.livery.stripeColor,
      metalness: 0.12,
      roughness: 0.28,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
      envMapIntensity: 1.15,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0c1622,
      metalness: 0.15,
      roughness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 1.0,
      transparent: true,
      opacity: 0.52,
      envMapIntensity: 1.85,
    });
    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x1b2028,
      metalness: 0.28,
      roughness: 0.58,
      envMapIntensity: 0.65,
    });
    const mudflapRedMat = new THREE.MeshStandardMaterial({
      color: 0xc81e1e,
      metalness: 0.05,
      roughness: 0.72,
    });
    const rollCageMat = new THREE.MeshStandardMaterial({
      color: 0xe6edf5,
      metalness: 0.62,
      roughness: 0.26,
      envMapIntensity: 0.9,
    });
    const interiorDarkMat = new THREE.MeshStandardMaterial({
      color: 0x161a20,
      metalness: 0.1,
      roughness: 0.88,
    });

    const plateTex = createNumberPlateTexture(this.livery.numberText, this.livery.accentColor);
    this.numberPlateMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: plateTex ?? undefined,
      roughness: 0.35,
      metalness: 0.08,
    });

    this.reflectiveMaterials.push(
      bodyPrimaryMat,
      liveryAccentMat,
      liveryStripeMat,
      glassMat,
      carbonMat,
      rollCageMat
    );

    this.headlightLensMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff4d6,
      emissiveIntensity: 3.0,
      roughness: 0.12,
    });
    this.drlMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0xbae6fd,
      emissiveIntensity: 2.2,
      roughness: 0.18,
    });
    this.brakeLightMat = new THREE.MeshStandardMaterial({
      color: 0x7f1111,
      emissive: 0xff1e1e,
      emissiveIntensity: 0.45,
      roughness: 0.2,
    });
    this.reverseLightMat = new THREE.MeshStandardMaterial({
      color: 0xd8e0ea,
      emissive: 0xffffff,
      emissiveIntensity: 0.0,
      roughness: 0.2,
    });

    this.buildBody(bodyPrimaryMat, liveryAccentMat, liveryStripeMat, carbonMat, mudflapRedMat);
    this.buildCabinAndRollCage(bodyPrimaryMat, glassMat, rollCageMat, interiorDarkMat, liveryAccentMat, carbonMat);
    this.buildSpoiler(bodyPrimaryMat, carbonMat, liveryAccentMat);

    const spots = this.buildLights(carbonMat, enableSpotLights);
    this.headSpotLeft = spots.left;
    this.headSpotRight = spots.right;

    if (enableSpotLights) {
      this.brakeGlowLight = new THREE.PointLight(0xff2222, 0.25, 6.2, 1.8);
      this.brakeGlowLight.position.set(0, 0.36, 2.3);
      this.chassisPivot.add(this.brakeGlowLight);
    } else {
      this.brakeGlowLight = null;
    }

    this.hoodCamAnchor = new THREE.Object3D();
    this.hoodCamAnchor.position.set(0, 0.94, -0.34);
    this.chassisPivot.add(this.hoodCamAnchor);

    this.buildWheels(this.livery.rimColor);
    this.applyHeadlightState();
  }

  /**
   * Connects the real-time CubeCamera environment texture to the car's Clearcoat paint,
   * windows, rims, and metallic trim.
   */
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
    const spotIntensity = active ? 22 * this.headlightMultiplier : 0;
    if (this.headSpotLeft) this.headSpotLeft.intensity = spotIntensity;
    if (this.headSpotRight) this.headSpotRight.intensity = spotIntensity;
    this.headlightLensMat.emissiveIntensity = active ? 2.6 + this.headlightMultiplier * 1.1 : 0.15;
    this.drlMat.emissiveIntensity = active ? 2.4 : 0.85;
  }

  private buildBody(
    bodyMat: THREE.Material,
    amberMat: THREE.Material,
    whiteMat: THREE.Material,
    carbonMat: THREE.Material,
    mudflapMat: THREE.Material
  ): void {
    const c = this.chassisPivot;

    // Lower protective skid-plate / chassis tub
    c.add(this.makeBox(1.56, 0.2, 3.88, carbonMat, 0, 0.02, 0.02));

    // Main lower body core
    c.add(this.makeBox(1.74, 0.44, 3.92, bodyMat, 0, 0.3, 0.02));

    // Tapered front nose / hood section
    const hood = this.makeBox(1.66, 0.14, 1.38, bodyMat, 0, 0.54, -1.24);
    hood.rotation.x = 0.07;
    c.add(hood);

    // Aggressive WRC hood turbo intercooler scoop (prominent in hood-cam!)
    const scoopBase = this.makeBox(0.58, 0.09, 0.46, bodyMat, 0, 0.62, -1.22);
    scoopBase.rotation.x = 0.06;
    c.add(scoopBase);
    c.add(this.makeBox(0.46, 0.055, 0.08, carbonMat, 0, 0.63, -1.44));

    // Racing stripes along hood
    const centerStripe = this.makeBox(0.24, 0.015, 1.32, whiteMat, 0, 0.618, -1.26);
    centerStripe.rotation.x = 0.07;
    c.add(centerStripe);
    const leftAccent = this.makeBox(0.055, 0.016, 1.32, amberMat, -0.17, 0.618, -1.26);
    leftAccent.rotation.x = 0.07;
    c.add(leftAccent);
    const rightAccent = this.makeBox(0.055, 0.016, 1.32, amberMat, 0.17, 0.618, -1.26);
    rightAccent.rotation.x = 0.07;
    c.add(rightAccent);

    // Side racing door livery with start-number plates, widebody flares, skirts, and mudflaps
    for (const side of [-1, 1]) {
      const doorPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.34), this.numberPlateMat);
      doorPlate.position.set(side * 0.884, 0.34, 0.06);
      doorPlate.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      c.add(doorPlate);

      c.add(this.makeBox(0.028, 0.09, 1.86, amberMat, side * 0.872, 0.24, 0.18));

      c.add(this.makeBox(0.14, 0.32, 0.94, bodyMat, side * 0.89, 0.28, -1.28));
      c.add(this.makeBox(0.15, 0.36, 1.02, bodyMat, side * 0.9, 0.3, 1.26));

      c.add(this.makeBox(0.16, 0.06, 0.84, carbonMat, side * 0.9, 0.44, -1.28));
      c.add(this.makeBox(0.17, 0.06, 0.92, carbonMat, side * 0.91, 0.48, 1.26));

      c.add(this.makeBox(0.12, 0.11, 1.62, carbonMat, side * 0.87, 0.06, 0.0));

      const frontMudflap = this.makeBox(0.28, 0.24, 0.025, mudflapMat, side * 0.82, 0.02, -0.82);
      frontMudflap.rotation.x = 0.12;
      c.add(frontMudflap);
      const rearMudflap = this.makeBox(0.3, 0.25, 0.025, mudflapMat, side * 0.83, 0.02, 1.72);
      rearMudflap.rotation.x = 0.14;
      c.add(rearMudflap);
    }

    // Front bumper, intercooler grille, splitter & aero canards
    c.add(this.makeBox(1.8, 0.28, 0.26, bodyMat, 0, 0.22, -1.96));
    c.add(this.makeBox(1.06, 0.2, 0.06, carbonMat, 0, 0.22, -2.08));
    c.add(this.makeBox(1.88, 0.045, 0.34, carbonMat, 0, 0.07, -2.02));
    for (const side of [-1, 1]) {
      const canard = this.makeBox(0.12, 0.028, 0.24, carbonMat, side * 0.92, 0.16, -1.96);
      canard.rotation.z = side * 0.22;
      c.add(canard);
    }

    // Rear bumper, aggressive diffuser strakes, and titanium exhaust
    c.add(this.makeBox(1.82, 0.32, 0.24, bodyMat, 0, 0.25, 1.96));
    c.add(this.makeBox(1.42, 0.14, 0.2, carbonMat, 0, 0.09, 2.02));
    for (let i = -1.5; i <= 1.5; i += 1) {
      c.add(this.makeBox(0.025, 0.13, 0.22, carbonMat, i * 0.32, 0.09, 2.05));
    }

    const exhaustMat = new THREE.MeshStandardMaterial({
      color: 0xc2ccd6,
      metalness: 0.92,
      roughness: 0.18,
      envMapIntensity: 1.4,
    });
    this.reflectiveMaterials.push(exhaustMat);

    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.062, 0.26, 12), exhaustMat);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(0.46, 0.12, 2.08);
    c.add(exhaust);

    // Side mirrors
    for (const side of [-1, 1]) {
      c.add(this.makeBox(0.12, 0.035, 0.05, carbonMat, side * 0.82, 0.62, -0.58));
      c.add(this.makeBox(0.15, 0.09, 0.12, amberMat, side * 0.92, 0.66, -0.56));
    }
  }

  private buildCabinAndRollCage(
    bodyMat: THREE.Material,
    glassMat: THREE.Material,
    rollCageMat: THREE.Material,
    interiorMat: THREE.Material,
    amberMat: THREE.Material,
    carbonMat: THREE.Material
  ): void {
    const c = this.chassisPivot;

    c.add(this.makeBox(1.36, 0.06, 1.85, interiorMat, 0, 0.45, 0.22));
    c.add(this.makeBox(1.32, 0.22, 0.34, interiorMat, 0, 0.66, -0.45));

    const steeringWheel = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.02, 8, 16), carbonMat);
    steeringWheel.position.set(-0.34, 0.76, -0.24);
    steeringWheel.rotation.x = -0.35;
    c.add(steeringWheel);

    for (const side of [-0.34, 0.34]) {
      c.add(this.makeBox(0.4, 0.08, 0.42, interiorMat, side, 0.54, 0.22));
      const seatBack = this.makeBox(0.38, 0.52, 0.09, interiorMat, side, 0.82, 0.42);
      seatBack.rotation.x = -0.16;
      c.add(seatBack);
      const harness = this.makeBox(0.18, 0.36, 0.03, amberMat, side, 0.84, 0.37);
      harness.rotation.x = -0.16;
      c.add(harness);
    }

    // Internal tubular ROLL CAGE
    const tubeR = 0.026;
    for (const side of [-0.58, 0.58]) {
      c.add(this.makeTube(new THREE.Vector3(side, 0.48, 0.52), new THREE.Vector3(side, 1.05, 0.52), tubeR, rollCageMat));
      c.add(this.makeTube(new THREE.Vector3(side, 0.52, -0.58), new THREE.Vector3(side, 1.05, -0.12), tubeR, rollCageMat));
      c.add(this.makeTube(new THREE.Vector3(side, 1.05, -0.12), new THREE.Vector3(side, 1.05, 0.52), tubeR, rollCageMat));
      c.add(this.makeTube(new THREE.Vector3(side, 1.05, 0.52), new THREE.Vector3(side * 0.92, 0.56, 1.38), tubeR, rollCageMat));
      c.add(this.makeTube(new THREE.Vector3(side, 0.58, -0.44), new THREE.Vector3(side, 0.72, 0.48), tubeR * 0.85, rollCageMat));
    }
    c.add(this.makeTube(new THREE.Vector3(-0.58, 1.05, -0.12), new THREE.Vector3(0.58, 1.05, -0.12), tubeR, rollCageMat));
    c.add(this.makeTube(new THREE.Vector3(-0.58, 1.05, 0.52), new THREE.Vector3(0.58, 1.05, 0.52), tubeR, rollCageMat));
    c.add(this.makeTube(new THREE.Vector3(-0.56, 1.02, 0.52), new THREE.Vector3(0.56, 0.54, 0.52), tubeR * 0.9, rollCageMat));
    c.add(this.makeTube(new THREE.Vector3(0.56, 1.02, 0.52), new THREE.Vector3(-0.56, 0.54, 0.52), tubeR * 0.9, rollCageMat));
    c.add(this.makeTube(new THREE.Vector3(-0.56, 0.78, 0.52), new THREE.Vector3(0.56, 0.78, 0.52), tubeR * 0.85, rollCageMat));

    // Roof panel + WRC roof air scoop + roof start number plate + rally whip antenna
    c.add(this.makeBox(1.34, 0.065, 1.36, bodyMat, 0, 1.12, 0.36));
    const roofPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.54), this.numberPlateMat);
    roofPlate.rotation.x = -Math.PI / 2;
    roofPlate.position.set(0, 1.158, 0.56);
    c.add(roofPlate);
    c.add(this.makeBox(0.32, 0.095, 0.42, bodyMat, 0, 1.18, 0.04));
    c.add(this.makeBox(0.24, 0.055, 0.06, carbonMat, 0, 1.18, -0.17));

    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.48, 6), carbonMat);
    antenna.position.set(0.28, 1.36, 0.82);
    antenna.rotation.x = -0.22;
    c.add(antenna);

    for (const side of [-1, 1]) {
      const aPillar = this.makeBox(0.075, 0.62, 0.09, bodyMat, side * 0.67, 0.82, -0.42);
      aPillar.rotation.x = 0.62;
      aPillar.rotation.z = side * 0.14;
      c.add(aPillar);

      const bPillar = this.makeBox(0.065, 0.58, 0.12, carbonMat, side * 0.68, 0.82, 0.38);
      bPillar.rotation.z = side * 0.13;
      c.add(bPillar);

      const cPillar = this.makeBox(0.09, 0.64, 0.24, bodyMat, side * 0.68, 0.82, 1.24);
      cPillar.rotation.x = -0.58;
      cPillar.rotation.z = side * 0.14;
      c.add(cPillar);
    }

    // Semi-transparent physical reflective glass panes
    const windshield = this.makeBox(1.3, 0.58, 0.03, glassMat, 0, 0.84, -0.44);
    windshield.rotation.x = -0.82;
    windshield.castShadow = false;
    c.add(windshield);

    const rearGlass = this.makeBox(1.26, 0.62, 0.03, glassMat, 0, 0.84, 1.28);
    rearGlass.rotation.x = 0.72;
    rearGlass.castShadow = false;
    c.add(rearGlass);

    for (const side of [-1, 1]) {
      const sideGlass = this.makeBox(0.025, 0.46, 1.48, glassMat, side * 0.69, 0.82, 0.4);
      sideGlass.rotation.z = side * 0.14;
      sideGlass.castShadow = false;
      c.add(sideGlass);
    }
  }

  private buildSpoiler(
    bodyMat: THREE.Material,
    carbonMat: THREE.Material,
    amberMat: THREE.Material
  ): void {
    const c = this.chassisPivot;

    for (const side of [-0.52, 0.52]) {
      const strut = this.makeBox(0.055, 0.42, 0.24, carbonMat, side, 0.94, 1.84);
      strut.rotation.x = -0.18;
      c.add(strut);
    }

    const mainWing = this.makeBox(1.66, 0.045, 0.3, bodyMat, 0, 1.14, 1.9);
    mainWing.rotation.x = 0.1;
    c.add(mainWing);

    const upperWing = this.makeBox(1.64, 0.032, 0.16, carbonMat, 0, 1.23, 1.96);
    upperWing.rotation.x = 0.16;
    c.add(upperWing);

    for (const side of [-0.83, 0.83]) {
      c.add(this.makeBox(0.032, 0.28, 0.42, bodyMat, side, 1.14, 1.92));
      c.add(this.makeBox(0.038, 0.05, 0.38, amberMat, side, 1.24, 1.92));
    }
  }

  private buildLights(
    carbonMat: THREE.Material,
    enableSpotLights: boolean
  ): { left: THREE.SpotLight | null; right: THREE.SpotLight | null } {
    const c = this.chassisPivot;

    for (const side of [-1, 1]) {
      const housing = this.makeBox(0.36, 0.13, 0.08, carbonMat, side * 0.62, 0.4, -1.98);
      housing.rotation.y = side * -0.14;
      c.add(housing);

      const lens = this.makeBox(0.3, 0.085, 0.05, this.headlightLensMat, side * 0.62, 0.4, -2.01);
      lens.rotation.y = side * -0.14;
      lens.castShadow = false;
      c.add(lens);

      const drl = this.makeBox(0.34, 0.022, 0.04, this.drlMat, side * 0.62, 0.455, -2.01);
      drl.rotation.y = side * -0.14;
      drl.castShadow = false;
      c.add(drl);
    }

    // 4-lamp WRC auxiliary rally light pod on the hood lip
    c.add(this.makeBox(0.92, 0.09, 0.16, carbonMat, 0, 0.49, -1.94));
    const lampGeo = new THREE.CylinderGeometry(0.072, 0.08, 0.11, 12);
    const lensGeo = new THREE.CircleGeometry(0.066, 12);
    for (const xPos of [-0.34, -0.12, 0.12, 0.34]) {
      const lamp = new THREE.Mesh(lampGeo, carbonMat);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(xPos, 0.51, -1.98);
      c.add(lamp);

      const lampLens = new THREE.Mesh(lensGeo, this.headlightLensMat);
      lampLens.rotation.y = Math.PI;
      lampLens.position.set(xPos, 0.51, -2.038);
      c.add(lampLens);
    }

    let left: THREE.SpotLight | null = null;
    let right: THREE.SpotLight | null = null;
    if (enableSpotLights) {
      const createSpot = (side: -1 | 1): THREE.SpotLight => {
        const spot = new THREE.SpotLight(0xfff4dc, 22, 58, Math.PI / 5.2, 0.58, 1.35);
        spot.position.set(side * 0.62, 0.46, -2.06);
        const target = new THREE.Object3D();
        target.position.set(side * 1.4, -0.55, -26);
        c.add(target);
        spot.target = target;
        c.add(spot);
        return spot;
      };
      left = createSpot(-1);
      right = createSpot(1);
    }

    // Rear tail/brake light clusters & central LED bar
    const rearStrip = this.makeBox(1.48, 0.042, 0.04, this.brakeLightMat, 0, 0.44, 2.02);
    rearStrip.castShadow = false;
    c.add(rearStrip);

    for (const side of [-1, 1]) {
      c.add(this.makeBox(0.38, 0.14, 0.06, carbonMat, side * 0.64, 0.41, 2.0));

      const brakeCluster = this.makeBox(0.32, 0.1, 0.04, this.brakeLightMat, side * 0.64, 0.41, 2.025);
      brakeCluster.castShadow = false;
      c.add(brakeCluster);

      const revLamp = this.makeBox(0.14, 0.042, 0.04, this.reverseLightMat, side * 0.36, 0.37, 2.025);
      revLamp.castShadow = false;
      c.add(revLamp);
    }

    return { left, right };
  }

  private buildWheels(rimColorHex: number): void {
    const halfTrack = this.config.trackWidthM * 0.5;
    const halfWB = this.config.wheelbaseM * 0.5;
    const radius = this.config.wheelRadiusM;
    const width = 0.27;

    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x16181c,
      roughness: 0.9,
      metalness: 0.05,
    });
    const sidewallAccentMat = new THREE.MeshStandardMaterial({
      color: 0x262a30,
      roughness: 0.82,
      metalness: 0.08,
    });
    const rimAlloyMat = new THREE.MeshStandardMaterial({
      color: rimColorHex,
      metalness: 0.78,
      roughness: 0.22,
      envMapIntensity: 1.25,
    });
    const rotorMat = new THREE.MeshStandardMaterial({
      color: 0x9aa4b2,
      metalness: 0.88,
      roughness: 0.28,
      envMapIntensity: 1.1,
    });
    const caliperRedMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      metalness: 0.35,
      roughness: 0.32,
    });

    this.reflectiveMaterials.push(rimAlloyMat, rotorMat);

    const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 22);
    tireGeo.rotateZ(Math.PI / 2);

    const rimBarrelGeo = new THREE.CylinderGeometry(radius * 0.63, radius * 0.63, width + 0.014, 18);
    rimBarrelGeo.rotateZ(Math.PI / 2);

    const rotorGeo = new THREE.CylinderGeometry(radius * 0.48, radius * 0.48, 0.032, 16);
    rotorGeo.rotateZ(Math.PI / 2);

    const hubGeo = new THREE.CylinderGeometry(0.065, 0.065, width + 0.03, 10);
    hubGeo.rotateZ(Math.PI / 2);

    const spokeGeo = new THREE.BoxGeometry(0.03, radius * 1.18, 0.042);
    const treadLugGeo = new THREE.BoxGeometry(width + 0.008, 0.024, 0.052);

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

      const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.13, 0.085), caliperRedMat);
      caliper.position.set(spec.isLeft ? 0.02 : -0.02, 0.04, spec.isFront ? 0.12 : -0.12);
      steerPivot.add(caliper);

      const spinGroup = new THREE.Group();
      steerPivot.add(spinGroup);

      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      tire.receiveShadow = true;
      spinGroup.add(tire);

      const lugCount = 10;
      for (let i = 0; i < lugCount; i++) {
        const angle = (i / lugCount) * Math.PI * 2;
        const lug = new THREE.Mesh(treadLugGeo, sidewallAccentMat);
        lug.position.set(0, Math.cos(angle) * (radius - 0.004), Math.sin(angle) * (radius - 0.004));
        lug.rotation.x = angle;
        spinGroup.add(lug);
      }

      spinGroup.add(new THREE.Mesh(rimBarrelGeo, rimAlloyMat));

      const rotor = new THREE.Mesh(rotorGeo, rotorMat);
      rotor.position.x = spec.isLeft ? 0.02 : -0.02;
      spinGroup.add(rotor);

      spinGroup.add(new THREE.Mesh(hubGeo, caliperRedMat));

      const outerFaceX = spec.isLeft ? -(width * 0.5 + 0.006) : width * 0.5 + 0.006;
      for (let s = 0; s < 3; s++) {
        const spoke = new THREE.Mesh(spokeGeo, rimAlloyMat);
        spoke.position.x = outerFaceX;
        spoke.rotation.x = (s * Math.PI) / 3;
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

    this.chassisPivot.position.y = 0.36 + state.bodyHeave;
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

    const targetBrake = state.isBraking ? 4.2 : 0.45;
    const blend = Math.min(1, dt * 18);
    this.brakeIntensity += (targetBrake - this.brakeIntensity) * blend;
    this.brakeLightMat.emissiveIntensity = this.brakeIntensity;
    if (this.brakeGlowLight) {
      this.brakeGlowLight.intensity = state.isBraking ? 4.2 : 0.3;
    }

    const targetReverse = state.isReversing ? 3.4 : 0.0;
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
