import * as THREE from 'three';

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas context unavailable for procedural texture generation.');
  }
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  isColor = true,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Injects warm sunlit Fresnel rim lighting into MeshStandardMaterial
 * to evoke modern stylized-realistic Zelda surface luminosity.
 */
export function applyStylizedRim(
  material: THREE.MeshStandardMaterial,
  rimColorHex = 0xfff0c8,
  rimStrength = 0.28,
  rimPower = 2.8,
): THREE.MeshStandardMaterial {
  const rimColor = new THREE.Color(rimColorHex);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: rimColor };
    shader.uniforms.uRimStrength = { value: rimStrength };
    shader.uniforms.uRimPower = { value: rimPower };

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      uniform vec3 uRimColor;
      uniform float uRimStrength;
      uniform float uRimPower;`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `vec3 rimViewDir = normalize(vViewPosition);
      float rimFresnel = pow(1.0 - clamp(dot(normal, rimViewDir), 0.0, 1.0), uRimPower);
      float upwardBias = clamp(normal.y * 0.5 + 0.65, 0.25, 1.0);
      gl_FragColor.rgb += uRimColor * rimFresnel * upwardBias * uRimStrength;
      #include <dithering_fragment>`,
    );
  };
  material.customProgramCacheKey = () => `stylized-rim-${rimColorHex}-${rimStrength}-${rimPower}`;
  return material;
}

export function createAsphaltTexture(repeatX = 1, repeatY = 10): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#3b424c';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 4200; i++) {
    const x = (i * 73) % 512;
    const y = (i * 197 + Math.floor(i / 7) * 13) % 512;
    ctx.fillStyle = i % 3 === 0 ? '#49525e' : i % 3 === 1 ? '#313740' : '#565f6c';
    ctx.fillRect(x, y, 2, 2);
  }

  ctx.fillStyle = 'rgba(235, 224, 200, 0.035)';
  ctx.fillRect(96, 0, 74, 512);
  ctx.fillRect(342, 0, 74, 512);

  return configureTexture(canvas, repeatX, repeatY, true);
}

export function createSidewalkTexture(repeatX = 8, repeatY = 8): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#d6cbb8';
  ctx.fillRect(0, 0, 256, 256);

  const tile = 64;
  for (let y = 0; y < 256; y += tile) {
    for (let x = 0; x < 256; x += tile) {
      const tint = (x / tile + y / tile) % 2 === 0 ? 6 : -5;
      ctx.fillStyle = `rgb(${214 + tint}, ${202 + tint}, ${182 + tint})`;
      ctx.fillRect(x + 2, y + 2, tile - 4, tile - 4);
    }
  }

  ctx.strokeStyle = 'rgba(110, 98, 82, 0.32)';
  ctx.lineWidth = 3;
  for (let i = 0; i <= 256; i += tile) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }

  return configureTexture(canvas, repeatX, repeatY, true);
}

export function createStuccoTexture(baseHex: string, accentHex: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 180; i++) {
    const x = (i * 53) % 256;
    const y = (i * 97) % 256;
    const w = 18 + (i % 24);
    const h = 10 + (i % 16);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 248, 232, 0.09)' : accentHex;
    ctx.globalAlpha = i % 2 === 0 ? 0.12 : 0.08;
    ctx.fillRect(x, y, w, h);
  }
  ctx.globalAlpha = 1;

  return configureTexture(canvas, 2, 2, true);
}

export function createHazardStripeTexture(repeatX = 2): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 64);
  ctx.fillStyle = '#f2a905';
  ctx.fillRect(0, 0, 256, 64);

  ctx.fillStyle = '#1d2630';
  for (let x = -64; x < 320; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 24, 0);
    ctx.lineTo(x + 56, 64);
    ctx.lineTo(x + 32, 64);
    ctx.closePath();
    ctx.fill();
  }
  return configureTexture(canvas, repeatX, 1, true);
}

export function createImpoundYardSurfaceTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 1024);
  ctx.fillStyle = '#7e8382';
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle concrete grain
  for (let i = 0; i < 3200; i++) {
    const x = (i * 137) % 1024;
    const y = (i * 293 + Math.floor(i / 5) * 19) % 1024;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(20,25,30,0.045)';
    ctx.fillRect(x, y, 4, 4);
  }

  // Expansion joints
  ctx.strokeStyle = 'rgba(48, 52, 56, 0.35)';
  ctx.lineWidth = 4;
  for (let i = 128; i < 1024; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 1024);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(1024, i);
    ctx.stroke();
  }

  // 6 numbered storage bays along north wall (top of texture)
  ctx.strokeStyle = '#f5be35';
  ctx.lineWidth = 10;
  for (let i = 0; i < 6; i++) {
    const bx = 76 + i * 148;
    ctx.strokeRect(bx, 68, 128, 224);
    ctx.fillStyle = 'rgba(245, 190, 53, 0.85)';
    ctx.font = '800 44px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`0${i + 1}`, bx + 64, 146);
  }

  // Yard directional lane lettering
  ctx.fillStyle = 'rgba(245, 190, 53, 0.72)';
  ctx.font = '800 46px Outfit, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('IMPOUND LOT · CAR DUMP', 512, 412);

  return configureTexture(canvas, 1, 1, true);
}

export function createDropOffPadTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#243440';
  ctx.fillRect(0, 0, 512, 512);

  // Diagonal hazard border
  ctx.strokeStyle = '#f2a905';
  ctx.lineWidth = 22;
  ctx.strokeRect(18, 18, 476, 476);

  ctx.setLineDash([28, 18]);
  ctx.strokeStyle = '#48d688';
  ctx.lineWidth = 8;
  ctx.strokeRect(48, 48, 416, 416);
  ctx.setLineDash([]);

  // Center chevron arrow + label
  ctx.fillStyle = '#ffbe3b';
  ctx.beginPath();
  ctx.moveTo(256, 118);
  ctx.lineTo(346, 206);
  ctx.lineTo(306, 206);
  ctx.lineTo(306, 280);
  ctx.lineTo(206, 280);
  ctx.lineTo(206, 206);
  ctx.lineTo(166, 206);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#f7f3e9';
  ctx.font = '800 50px Outfit, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('CAR DUMP', 256, 366);
  ctx.fillStyle = '#48d688';
  ctx.font = '700 32px Plus Jakarta Sans, sans-serif';
  ctx.fillText('DROP-OFF BAY', 256, 418);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createAwningStripeTexture(colorA: string, colorB: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 128);
  const stripeW = 32;
  for (let x = 0; x < 256; x += stripeW) {
    ctx.fillStyle = (x / stripeW) % 2 === 0 ? colorA : colorB;
    ctx.fillRect(x, 0, stripeW, 128);
  }
  return configureTexture(canvas, 2, 1, true);
}

export function createSignTexture(
  title: string,
  subtitle: string,
  bgColor: string,
  accentColor: string,
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 160);
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, 512, 160);

  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, 492, 140);

  ctx.fillStyle = accentColor;
  ctx.font = '800 44px Outfit, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 256, 66, 456);

  ctx.fillStyle = '#f7f3e9';
  ctx.font = '600 24px Plus Jakarta Sans, sans-serif';
  ctx.fillText(subtitle, 256, 118, 456);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
