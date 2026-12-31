import * as THREE from 'three';

export interface StylizedSkyRig {
  mesh: THREE.Mesh;
  sunDirection: THREE.Vector3;
  horizonColor: THREE.Color;
  update: (elapsed: number) => void;
  createEnvironmentMap: (renderer: THREE.WebGLRenderer) => THREE.WebGLRenderTarget;
}

/**
 * Production-grade bright afternoon / golden-hour Rayleigh + Mie sky dome shader
 * (deep zenith #1b4fa0 -> warm horizon #cfe6f7) with layered drifting clouds and
 * PMREMGenerator environment reflections from sky + horizon city bounce panels.
 */
export function createStylizedSkyDome(): StylizedSkyRig {
  const sunDirection = new THREE.Vector3(0.54, 0.52, 0.66).normalize();
  const horizonColor = new THREE.Color('#cde2f2');

  const uniforms = {
    uSunDirection: { value: sunDirection.clone() },
    uZenithColor: { value: new THREE.Color('#1b4fa0') },
    uMidSkyColor: { value: new THREE.Color('#5fa2dd') },
    uHorizonColor: { value: new THREE.Color('#cfe6f7') },
    uGroundColor: { value: new THREE.Color('#6f746d') },
    uSunColor: { value: new THREE.Color('#fff2cf') },
    uTime: { value: 0 },
  };

  const skyMaterial = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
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

        // Vertical Rayleigh sky gradient
        vec3 col = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.28, h));
        col = mix(col, uZenithColor, smoothstep(0.22, 0.86, h));
        col = mix(uGroundColor, col, smoothstep(-0.16, 0.015, h));

        // Mie forward scattering sun halo + crisp solar disc
        float sunDot = max(dot(dir, normalize(uSunDirection)), 0.0);
        float mieGlow = pow(sunDot, 6.0) * 0.28 + pow(sunDot, 64.0) * 0.65;
        float sunDisc = smoothstep(0.9972, 0.9989, sunDot);
        col += uSunColor * mieGlow;
        col = mix(col, vec3(1.0, 0.98, 0.92) * 2.5, sunDisc);

        // Layered drifting procedural cumulus clouds
        if (h > 0.025) {
          vec2 uv1 = dir.xz / (h + 0.24) * 1.4 + vec2(uTime * 0.009, uTime * 0.003);
          vec2 uv2 = dir.xz / (h + 0.34) * 2.6 + vec2(-uTime * 0.005, uTime * 0.006);
          float c1 = fbm(uv1);
          float c2 = fbm(uv2);
          float mask = smoothstep(0.50, 0.74, c1 * 0.72 + c2 * 0.28)
            * smoothstep(0.025, 0.16, h)
            * (1.0 - smoothstep(0.74, 0.98, h));
          vec3 cloudShadow = vec3(0.74, 0.83, 0.92);
          vec3 cloudLit = vec3(1.04, 1.02, 0.98);
          vec3 cloudCol = mix(cloudShadow, cloudLit, clamp(0.45 + sunDot * 0.62, 0.0, 1.0));
          col = mix(col, cloudCol, mask * 0.80);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  // 420m sky dome fits cleanly inside camera far = 650
  const geometry = new THREE.SphereGeometry(420, 32, 20);
  const mesh = new THREE.Mesh(geometry, skyMaterial);
  mesh.frustumCulled = false;

  const createEnvironmentMap = (renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget => {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    const disposables: Array<THREE.BufferGeometry | THREE.Material> = [];

    const envSkyGeo = new THREE.SphereGeometry(28, 32, 20);
    const envSkyMat = skyMaterial.clone();
    envScene.add(new THREE.Mesh(envSkyGeo, envSkyMat));
    disposables.push(envSkyGeo, envSkyMat);

    // High-energy solar specular card for crisp glints on car paint & windshields
    const sunCardGeo = new THREE.PlaneGeometry(7.5, 7.5);
    const sunCardMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.8, 3.4, 2.7) });
    const sunCard = new THREE.Mesh(sunCardGeo, sunCardMat);
    sunCard.position.copy(sunDirection).multiplyScalar(18);
    sunCard.lookAt(0, 0, 0);
    envScene.add(sunCard);
    disposables.push(sunCardGeo, sunCardMat);

    // Horizon city skyline bounce panels so clearcoat & windows reflect realistic urban depth
    const panelGeo = new THREE.BoxGeometry(2.6, 4.4, 1.2);
    const glassReflectMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.35, 1.6, 1.92) });
    const warmBrickMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.55, 1.22, 0.88) });
    const sunlitStoneMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 1.65, 1.52) });
    disposables.push(panelGeo, glassReflectMat, warmBrickMat, sunlitStoneMat);

    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const mat = i % 3 === 0 ? glassReflectMat : i % 3 === 1 ? sunlitStoneMat : warmBrickMat;
      const p = new THREE.Mesh(panelGeo, mat);
      const hScale = 0.65 + ((i * 37) % 10) * 0.14;
      p.scale.set(1, hScale, 1);
      p.position.set(Math.cos(a) * 19, -0.8 + hScale * 1.1, Math.sin(a) * 19);
      p.lookAt(0, 0, 0);
      envScene.add(p);
    }

    // Warm asphalt ground bounce
    const bounceGeo = new THREE.PlaneGeometry(56, 56);
    const bounceMat = new THREE.MeshBasicMaterial({ color: 0x4b463d });
    const bounce = new THREE.Mesh(bounceGeo, bounceMat);
    bounce.rotation.x = -Math.PI / 2;
    bounce.position.y = -6.5;
    envScene.add(bounce);
    disposables.push(bounceGeo, bounceMat);

    const renderTarget = pmrem.fromScene(envScene, 0.03);
    for (const item of disposables) item.dispose();
    pmrem.dispose();

    return renderTarget;
  };

  return {
    mesh,
    sunDirection,
    horizonColor,
    update: (elapsed: number) => {
      uniforms.uTime.value = elapsed;
    },
    createEnvironmentMap,
  };
}
