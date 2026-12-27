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
}

export interface ParallaxTerrainMaterialHandle {
  readonly material: THREE.MeshStandardMaterial;
  readonly uniforms: PomUniforms;
  applySurface(surface: SurfaceParams, textures: PbrTextureSet, repeatX: number, repeatY: number): void;
  setPomEnabled(enabled: boolean): void;
  dispose(): void;
}

/**
 * Creates a PBR MeshStandardMaterial extended via onBeforeCompile with true
 * WebGL2 / iOS-Safari-compatible Steep Parallax Occlusion Mapping (POM),
 * linear height refinement, distance-based raymarch fadeout, and rut cavity occlusion.
 *
 * Because it builds on MeshStandardMaterial, it natively receives PCFSoftShadowMap
 * shadows, HemisphereLight bounce, SpotLight car headlights, FogExp2, and ACESFilmicToneMapping.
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
    uCavityStrength: { value: 0.34 },
  };

  const material = new THREE.MeshStandardMaterial({
    map: textures.albedoMap,
    normalMap: textures.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: textures.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: surface.id === 'mud' ? 1.15 : surface.id === 'snow' ? 0.9 : 0.55,
  });

  material.customProgramCacheKey = () => 'apex-rally-pom-pbr-v2';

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

    // 2. Fragment shader: compute screen-space cotangent TBN & Steep Parallax Occlusion Mapping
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

        varying vec3 vPomWorldPos;
        varying vec3 vPomWorldNormal;
        varying vec2 vPomUv;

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
        #ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, pomUv );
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
          roughnessFactor *= texelRoughness.g;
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
        nextSurface.id === 'mud' ? 1.15 : nextSurface.id === 'snow' ? 0.9 : 0.55;
      uniforms.uHeightMap.value = nextTextures.heightMap;
      uniforms.uHeightScale.value = nextSurface.pomHeightScale;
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
