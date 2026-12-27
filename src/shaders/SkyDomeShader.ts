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
 * Procedural WebGL2 atmospheric skybox dome with Rayleigh horizon gradient,
 * Mie sun scattering, crisp solar disc, and soft procedural high-altitude clouds
 * so the CubeCamera captures rich sky reflections on the car clearcoat & glass.
 */
export function createSkyDome(initialPalette: SkyPalette): SkyDomeHandle {
  const geometry = new THREE.SphereGeometry(520, 32, 20);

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
        float a = 0.52;
        for ( int i = 0; i < 4; i++ ) {
          v += a * noise2D( p );
          p = p * 2.04 + vec2( 11.7, 7.3 );
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize( vWorldDir );
        float h = dir.y;

        // Atmospheric Rayleigh gradient + ground horizon blend
        vec3 sky = mix( uHorizonColor, uTopColor, pow( clamp( h, 0.0, 1.0 ), 0.52 ) );
        sky = mix( uGroundColor, sky, smoothstep( -0.09, 0.045, h ) );

        // Mie forward scattering around the sun + crisp solar disc
        float sunDot = max( dot( dir, uSunDir ), 0.0 );
        sky += uSunColor * pow( sunDot, 8.0 ) * 0.34;
        sky += uSunColor * pow( sunDot, 64.0 ) * 0.55;
        sky += uSunColor * smoothstep( 0.9968, 0.9993, sunDot ) * 1.45;

        // High-altitude procedural clouds (projected onto virtual sky plane)
        if ( h > 0.03 ) {
          vec2 cloudUv = dir.xz / ( h + 0.18 ) * 1.15 + vec2( uTime * 0.008, uTime * 0.003 );
          float c = cloudFbm( cloudUv );
          float cloudMask = smoothstep( 0.48, 0.78, c ) * smoothstep( 0.03, 0.24, h );
          vec3 litCloud = mix( uCloudColor, uSunColor, pow( sunDot, 4.0 ) * 0.42 );
          sky = mix( sky, litCloud, cloudMask * 0.58 );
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
