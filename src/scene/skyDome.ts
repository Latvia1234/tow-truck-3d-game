import * as THREE from 'three';

export interface StylizedSkyRig {
  mesh: THREE.Mesh;
  sunDirection: THREE.Vector3;
  horizonColor: THREE.Color;
  update: (elapsed: number) => void;
  createEnvironmentMap: (renderer: THREE.WebGLRenderer) => THREE.WebGLRenderTarget;
}

/**
 * Rich golden-hour sunlit sky dome + HDR-style PMREM environment generator.
 * Includes sunlit drifting cloud layers, crisp sun specular disc, and an
 * environment reflection ring with city skyline highlights so glossy clearcoat
 * car paint, chrome rims, glass skyscrapers, and damp asphalt reflect vividly.
 */
export function createStylizedSkyDome(): StylizedSkyRig {
  const sunDirection = new THREE.Vector3(0.56, 0.52, 0.64).normalize();
  const horizonColor = new THREE.Color('#dfe8ef');

  const uniforms = {
    uSunDirection: { value: sunDirection.clone() },
    uZenithColor: { value: new THREE.Color('#1c6ec4') },
    uMidSkyColor: { value: new THREE.Color('#5cb4ea') },
    uHorizonColor: { value: new THREE.Color('#f7e4c8') },
    uGroundColor: { value: new THREE.Color('#7ca39a') },
    uSunColor: { value: new THREE.Color('#fff5d6') },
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
          p *= 2.04;
          amp *= 0.5;
        }
        return value;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = dir.y;

        // Atmospheric sky gradient with warm sunlit horizon scatter
        vec3 col = mix(uHorizonColor, uMidSkyColor, smoothstep(-0.02, 0.28, h));
        col = mix(col, uZenithColor, smoothstep(0.20, 0.84, h));
        col = mix(uGroundColor, col, smoothstep(-0.20, 0.02, h));

        // Sun halo & intense HDR solar specular disc
        float sunDot = max(dot(dir, normalize(uSunDirection)), 0.0);
        float sunHalo = pow(sunDot, 8.0) * 0.45 + pow(sunDot, 88.0) * 0.72;
        float sunDisc = smoothstep(0.9965, 0.9986, sunDot);
        col += uSunColor * sunHalo;
        col = mix(col, vec3(1.0, 0.98, 0.92) * 2.4, sunDisc);

        // Soft drifting sunlit cloud deck
        if (h > 0.02) {
          vec2 cloudUv = dir.xz / (h + 0.24) * 1.45 + vec2(uTime * 0.01, uTime * 0.004);
          float c = fbm(cloudUv);
          float cloudMask = smoothstep(0.49, 0.73, c) * smoothstep(0.02, 0.18, h) * (1.0 - smoothstep(0.74, 0.98, h));
          vec3 cloudShadow = vec3(0.72, 0.83, 0.94);
          vec3 cloudLit = vec3(1.04, 1.0, 0.95);
          vec3 cloudCol = mix(cloudShadow, cloudLit, clamp(0.42 + sunDot * 0.68, 0.0, 1.0));
          col = mix(col, cloudCol, cloudMask * 0.82);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  // 460m dome comfortably inside camera far=900
  const geometry = new THREE.SphereGeometry(460, 32, 20);
  const mesh = new THREE.Mesh(geometry, skyMaterial);
  mesh.frustumCulled = false;

  const createEnvironmentMap = (renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget => {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();

    // 1. Sky shell with strong solar highlight
    const envSkyGeo = new THREE.SphereGeometry(28, 32, 20);
    const envSkyMat = skyMaterial.clone();
    const envSky = new THREE.Mesh(envSkyGeo, envSkyMat);
    envScene.add(envSky);

    // 2. HDR bright sun panel & warm city-horizon reflection strips so car paint & glass gleam!
    const disposables: Array<THREE.BufferGeometry | THREE.Material> = [envSkyGeo, envSkyMat];

    const sunCardGeo = new THREE.PlaneGeometry(7, 7);
    const sunCardMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 3.2, 2.5) });
    const sunCard = new THREE.Mesh(sunCardGeo, sunCardMat);
    sunCard.position.copy(sunDirection).multiplyScalar(18);
    sunCard.lookAt(0, 0, 0);
    envScene.add(sunCard);
    disposables.push(sunCardGeo, sunCardMat);

    // Stylized city reflection ring around the horizon (alternating bright glass & warm neon accents)
    const blockGeo = new THREE.BoxGeometry(2.6, 4.2, 1.2);
    const glassReflectMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 1.65, 1.95) });
    const warmReflectMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.1, 1.45, 0.72) });
    const tealReflectMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 1.6, 1.75) });
    disposables.push(blockGeo, glassReflectMat, warmReflectMat, tealReflectMat);

    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const mat = i % 5 === 0 ? warmReflectMat : i % 7 === 0 ? tealReflectMat : glassReflectMat;
      const panel = new THREE.Mesh(blockGeo, mat);
      const hScale = 0.65 + ((i * 37) % 10) * 0.14;
      panel.scale.set(1, hScale, 1);
      panel.position.set(Math.cos(a) * 19, -0.8 + hScale * 1.1, Math.sin(a) * 19);
      panel.lookAt(0, 0, 0);
      envScene.add(panel);
    }

    // Ground asphalt + warm bounce floor
    const bounceGeo = new THREE.PlaneGeometry(56, 56);
    const bounceMat = new THREE.MeshBasicMaterial({ color: 0x525d68 });
    const bounce = new THREE.Mesh(bounceGeo, bounceMat);
    bounce.rotation.x = -Math.PI / 2;
    bounce.position.y = -6.5;
    envScene.add(bounce);
    disposables.push(bounceGeo, bounceMat);

    const renderTarget = pmrem.fromScene(envScene, 0.032);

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
