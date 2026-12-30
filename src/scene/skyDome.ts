import * as THREE from 'three';

export interface StylizedSkyRig {
  mesh: THREE.Mesh;
  sunDirection: THREE.Vector3;
  update: (elapsed: number) => void;
  createEnvironmentMap: (renderer: THREE.WebGLRenderer) => THREE.WebGLRenderTarget;
}

/**
 * Vibrant stylized-realistic Zelda-inspired sky dome with golden horizon haze,
 * glowing sun disc, and drifting painterly clouds.
 */
export function createStylizedSkyDome(): StylizedSkyRig {
  const sunDirection = new THREE.Vector3(0.58, 0.56, 0.59).normalize();

  const uniforms = {
    uSunDirection: { value: sunDirection.clone() },
    uZenithColor: { value: new THREE.Color('#2276c9') },
    uMidSkyColor: { value: new THREE.Color('#5fb8ec') },
    uHorizonColor: { value: new THREE.Color('#ffe4b8') },
    uGroundColor: { value: new THREE.Color('#8ec3b0') },
    uSunColor: { value: new THREE.Color('#fff5d4') },
    uTime: { value: 0 },
  };

  const skyMaterial = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDirection;
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundColor;
      uniform vec3 uSunColor;
      uniform float uTime;

      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float value = 0.0;
        float amp = 0.52;
        for (int i = 0; i < 4; i++) {
          value += amp * noise(p);
          p *= 2.05;
          amp *= 0.5;
        }
        return value;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = dir.y;

        // Multi-band Zelda-inspired daytime sky gradient
        vec3 col = mix(uHorizonColor, uMidSkyColor, smoothstep(-0.02, 0.30, h));
        col = mix(col, uZenithColor, smoothstep(0.22, 0.85, h));
        col = mix(uGroundColor, col, smoothstep(-0.18, 0.02, h));

        // Sun glow & crisp stylized solar disc
        float sunDot = max(dot(dir, normalize(uSunDirection)), 0.0);
        float sunHalo = pow(sunDot, 10.0) * 0.42 + pow(sunDot, 96.0) * 0.55;
        float sunDisc = smoothstep(0.9965, 0.9985, sunDot);
        col += uSunColor * sunHalo;
        col = mix(col, vec3(1.0, 0.99, 0.92) * 1.4, sunDisc);

        // Stylized soft painterly cloud layer
        if (h > 0.03) {
          vec2 cloudUv = dir.xz / (h + 0.22) * 1.35 + vec2(uTime * 0.012, uTime * 0.004);
          float c = fbm(cloudUv);
          float cloudMask = smoothstep(0.50, 0.72, c) * smoothstep(0.03, 0.20, h) * (1.0 - smoothstep(0.75, 0.98, h));
          vec3 cloudShadow = vec3(0.76, 0.86, 0.95);
          vec3 cloudLit = vec3(1.0, 0.98, 0.93);
          vec3 cloudCol = mix(cloudShadow, cloudLit, clamp(0.45 + sunDot * 0.65, 0.0, 1.0));
          col = mix(col, cloudCol, cloudMask * 0.78);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const geometry = new THREE.SphereGeometry(220, 32, 20);
  const mesh = new THREE.Mesh(geometry, skyMaterial);
  mesh.frustumCulled = false;

  const createEnvironmentMap = (renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget => {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    const envSkyGeo = new THREE.SphereGeometry(20, 24, 16);
    const envSkyMat = skyMaterial.clone();
    const envSky = new THREE.Mesh(envSkyGeo, envSkyMat);
    envScene.add(envSky);

    // Warm sunlit bounce panel so vehicle chrome/glass catches golden reflections
    const bounceGeo = new THREE.PlaneGeometry(40, 40);
    const bounceMat = new THREE.MeshBasicMaterial({ color: 0xe6d4b5 });
    const bounce = new THREE.Mesh(bounceGeo, bounceMat);
    bounce.rotation.x = -Math.PI / 2;
    bounce.position.y = -6;
    envScene.add(bounce);

    const renderTarget = pmrem.fromScene(envScene, 0.035);

    envSkyGeo.dispose();
    envSkyMat.dispose();
    bounceGeo.dispose();
    bounceMat.dispose();
    pmrem.dispose();

    return renderTarget;
  };

  return {
    mesh,
    sunDirection,
    update: (elapsed: number) => {
      uniforms.uTime.value = elapsed;
    },
    createEnvironmentMap,
  };
}
