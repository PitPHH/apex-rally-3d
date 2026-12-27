import * as THREE from 'three';
import type { SurfaceParams } from '../physics/SurfaceConfig.ts';
import type { PbrTextureSet } from './PbrMaterialLibrary.ts';

export interface PomUniforms {
  uHeightMap: { value: THREE.Texture };
  uHeightScale: { value: number };
  uTileRepeat: { value: THREE.Vector2 };
  uPomEnabled: { value: number };
  uMinLayers: { value: number };
  uMaxLayers: { value: number };
  uPomFadeStart: { value: number };
  uPomFadeEnd: { value: number };
  uCavityStrength: { value: number };
  uSparkleStrength: { value: number };
  uMacroVariation: { value: number };
}

export interface ParallaxTerrainMaterialHandle {
  readonly material: THREE.MeshStandardMaterial;
  readonly uniforms: PomUniforms;
  applySurface(surface: SurfaceParams, textures: PbrTextureSet, repeatX: number, repeatY: number): void;
  setPomEnabled(enabled: boolean): void;
  dispose(): void;
}

function getSparkleForSurface(surfaceId: SurfaceParams['id']): number {
  if (surfaceId === 'snow' || surfaceId === 'ice') return 0.58;
  if (surfaceId === 'sand') return 0.22;
  return 0.0;
}

function getMacroVariationForSurface(surfaceId: SurfaceParams['id']): number {
  if (surfaceId === 'mud') return 0.24;
  if (surfaceId === 'sand') return 0.18;
  return 0.14;
}

/**
 * Creates a photorealistic PBR MeshStandardMaterial extended via onBeforeCompile with:
 * - True WebGL2 / iOS-Safari-compatible Steep Parallax Occlusion Mapping (POM) & linear refinement
 * - Dual-scale world-space anti-tiling macro detail mixing (breaks up repetition on long straights)
 * - Rut cavity self-shadowing & roughness modulation
 * - View-dependent micro-crystal snow & desert quartz sparkle glints
 *
 * Because it builds on MeshStandardMaterial, it natively receives PCFSoftShadowMap
 * shadows, PMREM IBL reflections, HemisphereLight bounce, SpotLight headlights, and FogExp2.
 */
export function createParallaxTerrainMaterial(
  surface: SurfaceParams,
  textures: PbrTextureSet,
  repeatX: number,
  repeatY: number,
  isMobileCoarse = false
): ParallaxTerrainMaterialHandle {
  const uniforms: PomUniforms = {
    uHeightMap: { value: textures.heightMap },
    uHeightScale: { value: surface.pomHeightScale },
    uTileRepeat: { value: new THREE.Vector2(repeatX, repeatY) },
    uPomEnabled: { value: 1.0 },
    uMinLayers: { value: isMobileCoarse ? 6.0 : 10.0 },
    uMaxLayers: { value: isMobileCoarse ? 14.0 : 22.0 },
    uPomFadeStart: { value: 22.0 },
    uPomFadeEnd: { value: 56.0 },
    uCavityStrength: { value: 0.36 },
    uSparkleStrength: { value: getSparkleForSurface(surface.id) },
    uMacroVariation: { value: getMacroVariationForSurface(surface.id) },
  };

  const material = new THREE.MeshStandardMaterial({
    map: textures.albedoMap,
    normalMap: textures.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughnessMap: textures.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: surface.id === 'mud' ? 1.35 : surface.id === 'snow' ? 1.0 : 0.65,
  });

  material.customProgramCacheKey = () => 'apex-rally-pom-pbr-photoreal-v3';

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHeightMap = uniforms.uHeightMap;
    shader.uniforms.uHeightScale = uniforms.uHeightScale;
    shader.uniforms.uTileRepeat = uniforms.uTileRepeat;
    shader.uniforms.uPomEnabled = uniforms.uPomEnabled;
    shader.uniforms.uMinLayers = uniforms.uMinLayers;
    shader.uniforms.uMaxLayers = uniforms.uMaxLayers;
    shader.uniforms.uPomFadeStart = uniforms.uPomFadeStart;
    shader.uniforms.uPomFadeEnd = uniforms.uPomFadeEnd;
    shader.uniforms.uCavityStrength = uniforms.uCavityStrength;
    shader.uniforms.uSparkleStrength = uniforms.uSparkleStrength;
    shader.uniforms.uMacroVariation = uniforms.uMacroVariation;

    // 1. Vertex shader: pass world-space position, world-space normal, and tiled UV
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform vec2 uTileRepeat;
        varying vec3 vPomWorldPos;
        varying vec3 vPomWorldNormal;
        varying vec2 vPomUv;
        `
      )
      .replace(
        '#include <uv_vertex>',
        /* glsl */ `
        #include <uv_vertex>
        vPomUv = uv * uTileRepeat;
        `
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `
        #include <project_vertex>
        vec4 pomWorldPosition = modelMatrix * vec4( transformed, 1.0 );
        vPomWorldPos = pomWorldPosition.xyz;
        vPomWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );
        `
      );

    // 2. Fragment shader: Steep POM + Dual-Scale Anti-Tiling + Micro-Sparkle Glints
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform sampler2D uHeightMap;
        uniform float uHeightScale;
        uniform float uPomEnabled;
        uniform float uMinLayers;
        uniform float uMaxLayers;
        uniform float uPomFadeStart;
        uniform float uPomFadeEnd;
        uniform float uCavityStrength;
        uniform float uSparkleStrength;
        uniform float uMacroVariation;

        varying vec3 vPomWorldPos;
        varying vec3 vPomWorldNormal;
        varying vec2 vPomUv;

        float pomHash21( vec2 p ) {
          p = fract( p * vec2( 234.34, 435.345 ) );
          p += dot( p, p + 34.23 );
          return fract( p.x * p.y );
        }

        float pomNoise2D( vec2 p ) {
          vec2 i = floor( p );
          vec2 f = fract( p );
          f = f * f * ( 3.0 - 2.0 * f );
          float a = pomHash21( i );
          float b = pomHash21( i + vec2( 1.0, 0.0 ) );
          float c = pomHash21( i + vec2( 0.0, 1.0 ) );
          float d = pomHash21( i + vec2( 1.0, 1.0 ) );
          return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
        }

        // World-space cotangent frame (MikkTSpace-equivalent without requiring vertex tangents)
        mat3 computePomTBN( vec3 N, vec3 pos, vec2 uv ) {
          vec3 dp1 = dFdx( pos );
          vec3 dp2 = dFdy( pos );
          vec2 duv1 = dFdx( uv );
          vec2 duv2 = dFdy( uv );

          vec3 dp2perp = cross( dp2, N );
          vec3 dp1perp = cross( N, dp1 );
          vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
          vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;

          float invmax = inversesqrt( max( dot( T, T ), max( dot( B, B ), 1e-6 ) ) );
          return mat3( T * invmax, B * invmax, N );
        }

        vec2 computeParallaxUv( vec2 baseUv, vec3 worldPos, vec3 worldNormal, out float cavityAO ) {
          cavityAO = 1.0;
          if ( uPomEnabled < 0.5 || uHeightScale <= 0.0005 ) {
            return baseUv;
          }

          vec3 toCam = cameraPosition - worldPos;
          float camDist = length( toCam );
          float distFade = 1.0 - smoothstep( uPomFadeStart, uPomFadeEnd, camDist );
          if ( distFade <= 0.005 ) {
            return baseUv;
          }

          vec3 viewDirWorld = toCam / max( camDist, 0.0001 );
          mat3 tbn = computePomTBN( worldNormal, worldPos, baseUv );
          vec3 viewDirTS = normalize( transpose( tbn ) * viewDirWorld );

          float numLayers = floor( mix( uMaxLayers, uMinLayers, abs( viewDirTS.z ) ) );
          float layerDepth = 1.0 / max( numLayers, 1.0 );

          // Clamp grazing Z so flat terrain never stretches UVs near horizon
          float safeZ = max( abs( viewDirTS.z ), 0.24 );
          vec2 maxOffset = ( viewDirTS.xy / safeZ ) * ( uHeightScale * distFade );
          vec2 deltaUv = maxOffset * layerDepth;

          vec2 currentUv = baseUv;
          float currentLayerDepth = 0.0;
          float currentMapDepth = 1.0 - texture2D( uHeightMap, currentUv ).r;

          // Constant upper loop bound for strict iOS Safari / Metal ANGLE compatibility
          for ( int i = 0; i < 24; i++ ) {
            if ( float( i ) >= numLayers || currentLayerDepth >= currentMapDepth ) {
              break;
            }
            currentUv -= deltaUv;
            currentMapDepth = 1.0 - texture2D( uHeightMap, currentUv ).r;
            currentLayerDepth += layerDepth;
          }

          // Linear interpolation refinement between current and previous raymarch step
          vec2 prevUv = currentUv + deltaUv;
          float afterDepth = currentMapDepth - currentLayerDepth;
          float beforeDepth = ( 1.0 - texture2D( uHeightMap, prevUv ).r ) - ( currentLayerDepth - layerDepth );
          float denom = afterDepth - beforeDepth;
          float weight = abs( denom ) > 1e-5 ? clamp( afterDepth / denom, 0.0, 1.0 ) : 0.0;

          vec2 finalUv = mix( currentUv, prevUv, weight );

          // Subtle cavity self-shadowing inside deep tire ruts, sand ripples, snow tracks & mud grooves
          float finalHeight = texture2D( uHeightMap, finalUv ).r;
          float rutOcclusion = smoothstep( 0.05, 0.62, finalHeight );
          cavityAO = mix( 1.0 - uCavityStrength * distFade, 1.0, rutOcclusion );

          return finalUv;
        }
        `
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        float pomCavity = 1.0;
        vec2 pomUv = computeParallaxUv( vPomUv, vPomWorldPos, normalize( vPomWorldNormal ), pomCavity );
        // Low-frequency world-space macro noise breaks up visible texture tiling on long straights
        float macroA = pomNoise2D( vPomWorldPos.xz * 0.045 );
        float macroB = pomNoise2D( vPomWorldPos.xz * 0.13 + vec2( 7.3, 19.1 ) );
        float macroField = macroA * 0.65 + macroB * 0.35;
        #ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, pomUv );
          // Rotated secondary macro-scale octave blended softly at distance to eliminate tiling grid
          vec2 macroUv = vec2(
            pomUv.x * 0.27 - pomUv.y * 0.16,
            pomUv.x * 0.16 + pomUv.y * 0.27
          ) + vec2( 0.37, 0.71 );
          vec4 macroDiffuse = texture2D( map, macroUv );
          float pomCamDist = length( cameraPosition - vPomWorldPos );
          float distMacroMix = mix( 0.14, 0.36, smoothstep( 12.0, 72.0, pomCamDist ) );
          sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb, macroDiffuse.rgb, distMacroMix );
          // Organic tonal patches across the terrain (compacted snow, wind-swept sand, damp mud)
          float tonalMod = 1.0 + ( macroField - 0.5 ) * uMacroVariation;
          sampledDiffuseColor.rgb *= tonalMod;
          diffuseColor *= sampledDiffuseColor;
        #endif
        diffuseColor.rgb *= pomCavity;
        `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          vec4 texelRoughness = texture2D( roughnessMap, pomUv );
          // Vary dampness/glaze naturally across world-space macro patches
          float macroRoughShift = ( macroField - 0.5 ) * 0.18;
          roughnessFactor *= clamp( texelRoughness.g + macroRoughShift, 0.04, 1.0 );
        #endif
        `
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #ifdef USE_NORMALMAP_OBJECTSPACE
          normal = texture2D( normalMap, pomUv ).xyz * 2.0 - 1.0;
          #ifdef FLIP_SIDED
            normal = - normal;
          #endif
          #ifdef DOUBLE_SIDED
            normal = normal * faceDirection;
          #endif
          normal = normalize( normalMatrix * normal );
        #elif defined( USE_NORMALMAP_TANGENTSPACE )
          vec3 mapN = texture2D( normalMap, pomUv ).xyz * 2.0 - 1.0;
          mapN.xy *= normalScale;
          normal = perturbNormal2Arb( - vViewPosition, normal, mapN, faceDirection );
        #endif
        `
      )
      .replace(
        '#include <tonemapping_fragment>',
        /* glsl */ `
        // View-dependent snow crystal & desert quartz micro-sparkle glints in linear HDR space
        if ( uSparkleStrength > 0.01 ) {
          vec3 toCamSpark = cameraPosition - vPomWorldPos;
          float sparkDist = length( toCamSpark );
          float sparkFade = 1.0 - smoothstep( 6.0, 38.0, sparkDist );
          if ( sparkFade > 0.01 ) {
            vec3 viewDirSpark = toCamSpark / max( sparkDist, 0.001 );
            vec2 grainCell = floor( vPomWorldPos.xz * 26.0 );
            float h1 = pomHash21( grainCell );
            float h2 = pomHash21( grainCell + vec2( 17.3, 41.9 ) );
            vec3 microFacet = normalize( vec3( h1 - 0.5, 0.9, h2 - 0.5 ) );
            float glint = pow( max( dot( microFacet, normalize( viewDirSpark + vec3( 0.35, 0.78, 0.3 ) ) ), 0.0 ), 42.0 );
            float sparkleMask = step( 0.88, h1 ) * glint * sparkFade * uSparkleStrength;
            gl_FragColor.rgb += vec3( 1.0, 0.99, 0.97 ) * sparkleMask * 1.15;
          }
        }
        #include <tonemapping_fragment>
        `
      );
  };

  return {
    material,
    uniforms,
    applySurface(nextSurface, nextTextures, rx, ry) {
      uniforms.uTileRepeat.value.set(rx, ry);
      material.map = nextTextures.albedoMap;
      material.normalMap = nextTextures.normalMap;
      material.roughnessMap = nextTextures.roughnessMap;
      // Wet mud & glossy ice respond strongly to specular environment reflection
      material.envMapIntensity =
        nextSurface.id === 'mud' ? 1.35 : nextSurface.id === 'snow' ? 1.0 : 0.65;
      uniforms.uHeightMap.value = nextTextures.heightMap;
      uniforms.uHeightScale.value = nextSurface.pomHeightScale;
      uniforms.uSparkleStrength.value = getSparkleForSurface(nextSurface.id);
      uniforms.uMacroVariation.value = getMacroVariationForSurface(nextSurface.id);
      material.needsUpdate = true;
    },
    setPomEnabled(enabled) {
      uniforms.uPomEnabled.value = enabled ? 1.0 : 0.0;
    },
    dispose() {
      material.dispose();
    },
  };
}
