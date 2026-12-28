import * as THREE from 'three';

export interface SkyPalette {
  readonly topColor: number;
  readonly horizonColor: number;
  readonly groundColor: number;
  readonly sunColor: number;
  readonly cloudColor: number;
  readonly sunDirection: readonly [number, number, number];
}

export interface SkyDomeHandle {
  readonly mesh: THREE.Mesh;
  applyPalette(palette: SkyPalette): void;
  update(elapsed: number, cameraPosition: THREE.Vector3): void;
  dispose(): void;
}

/**
 * High-contrast photorealistic atmospheric skybox dome with Rayleigh gradient,
 * bright horizon reflection band, crisp HDR solar corona, and multi-layered backlit clouds
 * so PMREM CubeCamera reflections gleam vividly across car paint, glass, ice, and puddles.
 */
export function createSkyDome(initialPalette: SkyPalette): SkyDomeHandle {
  const geometry = new THREE.SphereGeometry(520, 40, 24);

  const uniforms = {
    uTopColor: { value: new THREE.Color(initialPalette.topColor) },
    uHorizonColor: { value: new THREE.Color(initialPalette.horizonColor) },
    uGroundColor: { value: new THREE.Color(initialPalette.groundColor) },
    uSunColor: { value: new THREE.Color(initialPalette.sunColor) },
    uCloudColor: { value: new THREE.Color(initialPalette.cloudColor) },
    uSunDir: {
      value: new THREE.Vector3(...initialPalette.sunDirection).normalize(),
    },
    uTime: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize( position );
        vec4 worldPos = modelMatrix * vec4( position, 1.0 );
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundColor;
      uniform vec3 uSunColor;
      uniform vec3 uCloudColor;
      uniform vec3 uSunDir;
      uniform float uTime;

      varying vec3 vWorldDir;

      float hash21( vec2 p ) {
        p = fract( p * vec2( 123.34, 456.21 ) );
        p += dot( p, p + 45.32 );
        return fract( p.x * p.y );
      }

      float noise2D( vec2 p ) {
        vec2 i = floor( p );
        vec2 f = fract( p );
        f = f * f * ( 3.0 - 2.0 * f );
        float a = hash21( i );
        float b = hash21( i + vec2( 1.0, 0.0 ) );
        float c = hash21( i + vec2( 0.0, 1.0 ) );
        float d = hash21( i + vec2( 1.0, 1.0 ) );
        return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
      }

      float cloudFbm( vec2 p ) {
        float v = 0.0;
        float a = 0.54;
        for ( int i = 0; i < 5; i++ ) {
          v += a * noise2D( p );
          p = p * 2.06 + vec2( 11.7, 7.3 );
          a *= 0.48;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize( vWorldDir );
        float h = dir.y;

        // Crisp Rayleigh sky gradient + bright automotive-studio horizon reflection band
        vec3 sky = mix( uHorizonColor, uTopColor, pow( clamp( h, 0.0, 1.0 ), 0.48 ) );
        float horizonGlow = exp( -abs( h ) * 11.0 );
        sky += mix( uHorizonColor, uSunColor, 0.35 ) * horizonGlow * 0.28;
        sky = mix( uGroundColor, sky, smoothstep( -0.06, 0.025, h ) );

        // Rich Mie atmospheric scattering + brilliant solar disc for crisp clearcoat highlights
        float sunDot = max( dot( dir, uSunDir ), 0.0 );
        sky += uSunColor * pow( sunDot, 6.0 ) * 0.36;
        sky += uSunColor * pow( sunDot, 48.0 ) * 0.72;
        sky += uSunColor * smoothstep( 0.9962, 0.9991, sunDot ) * 2.4;

        // Dual-layer sculpted clouds with silver-lining sunlit edges & soft shadowed bases
        if ( h > 0.02 ) {
          vec2 cloudUv = dir.xz / ( h + 0.16 ) * 1.12 + vec2( uTime * 0.007, uTime * 0.0025 );
          float c1 = cloudFbm( cloudUv );
          float c2 = cloudFbm( cloudUv * 1.9 + vec2( 4.2, -2.8 ) );
          float density = c1 * 0.72 + c2 * 0.28;
          float cloudMask = smoothstep( 0.44, 0.76, density ) * smoothstep( 0.02, 0.22, h );

          // Directional cloud lighting (brighter toward sun, cooler undersides)
          float sunEdge = smoothstep( 0.44, 0.62, density ) * pow( sunDot, 3.0 );
          vec3 cloudShadow = uCloudColor * 0.72;
          vec3 cloudBright = mix( uCloudColor * 1.15, uSunColor * 1.3, 0.38 + sunEdge * 0.5 );
          vec3 litCloud = mix( cloudShadow, cloudBright, smoothstep( 0.46, 0.78, c1 ) );
          sky = mix( sky, litCloud, cloudMask * 0.72 );
        }

        gl_FragColor = vec4( sky, 1.0 );
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'SkyDome';
  mesh.frustumCulled = false;

  return {
    mesh,
    applyPalette(palette: SkyPalette) {
      uniforms.uTopColor.value.setHex(palette.topColor);
      uniforms.uHorizonColor.value.setHex(palette.horizonColor);
      uniforms.uGroundColor.value.setHex(palette.groundColor);
      uniforms.uSunColor.value.setHex(palette.sunColor);
      uniforms.uCloudColor.value.setHex(palette.cloudColor);
      uniforms.uSunDir.value.set(...palette.sunDirection).normalize();
    },
    update(elapsed: number, cameraPosition: THREE.Vector3) {
      uniforms.uTime.value = elapsed;
      mesh.position.copy(cameraPosition);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
