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

/** Deterministic pseudo-random helper so procedural textures look organic and repeatable. */
function seededHash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Injects warm sunlit Fresnel rim lighting into MeshStandardMaterial / MeshPhysicalMaterial
 * to add sunlit atmospheric edge glow while preserving PBR reflections.
 */
export function applyStylizedRim<T extends THREE.MeshStandardMaterial>(
  material: T,
  rimColorHex = 0xfff0c8,
  rimStrength = 0.24,
  rimPower = 2.9,
): T {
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

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

/**
 * Realistic urban asphalt PBR set: fine mineral aggregate, dual tire-wear tracks,
 * and subtle damp reflective patches (low roughness regions that glint in sunlight).
 */
export function createAsphaltPbrSet(repeatX = 1, repeatY = 12): PbrTextureSet {
  const size = 512;
  const [albedoCanvas, actx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [bumpCanvas, bctx] = makeCanvas(size, size);

  // Base dark slate asphalt
  actx.fillStyle = '#333942';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#d4d4d4'; // ~0.83 roughness dry asphalt
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  // Fine mineral aggregate noise
  for (let i = 0; i < 6500; i++) {
    const x = Math.floor(seededHash(i * 1.13) * size);
    const y = Math.floor(seededHash(i * 2.71 + 17) * size);
    const v = seededHash(i * 3.91);
    actx.fillStyle = v > 0.66 ? '#434b56' : v > 0.33 ? '#292e36' : '#4e5662';
    actx.fillRect(x, y, 2, 2);

    const bShade = v > 0.5 ? '#9c9c9c' : '#646464';
    bctx.fillStyle = bShade;
    bctx.fillRect(x, y, 2, 2);
  }

  // Dual wheel-wear darker tracks in both lanes
  for (const laneCenter of [128, 384]) {
    for (const trackOff of [-34, 34]) {
      const grad = actx.createLinearGradient(laneCenter + trackOff - 26, 0, laneCenter + trackOff + 26, 0);
      grad.addColorStop(0, 'rgba(18, 22, 28, 0)');
      grad.addColorStop(0.5, 'rgba(18, 22, 28, 0.24)');
      grad.addColorStop(1, 'rgba(18, 22, 28, 0)');
      actx.fillStyle = grad;
      actx.fillRect(laneCenter + trackOff - 26, 0, 52, size);

      // Slightly smoother rubber-polished tracks
      rctx.fillStyle = 'rgba(175, 175, 175, 0.28)';
      rctx.fillRect(laneCenter + trackOff - 16, 0, 32, size);
    }
  }

  // Occasional subtle damp reflective asphalt patches (darkened albedo + low roughness)
  const patches: Array<[number, number, number, number]> = [
    [135, 120, 66, 95],
    [365, 340, 74, 110],
    [255, 455, 58, 70],
  ];
  for (const [px, py, rx, ry] of patches) {
    const aGrad = actx.createRadialGradient(px, py, 8, px, py, Math.max(rx, ry));
    aGrad.addColorStop(0, 'rgba(16, 20, 26, 0.34)');
    aGrad.addColorStop(1, 'rgba(16, 20, 26, 0)');
    actx.fillStyle = aGrad;
    actx.beginPath();
    actx.ellipse(px, py, rx, ry, 0.2, 0, Math.PI * 2);
    actx.fill();

    // Damp patch roughness drops to ~0.24 (#3d3d3d) so sky/sun reflects crisply!
    const rGrad = rctx.createRadialGradient(px, py, 6, px, py, Math.max(rx, ry));
    rGrad.addColorStop(0, 'rgba(54, 54, 54, 0.88)');
    rGrad.addColorStop(0.65, 'rgba(90, 90, 90, 0.45)');
    rGrad.addColorStop(1, 'rgba(212, 212, 212, 0)');
    rctx.fillStyle = rGrad;
    rctx.beginPath();
    rctx.ellipse(px, py, rx, ry, 0.2, 0, Math.PI * 2);
    rctx.fill();
  }

  // Subtle hair-line asphalt seams
  actx.strokeStyle = 'rgba(20, 24, 30, 0.28)';
  actx.lineWidth = 1.5;
  bctx.strokeStyle = '#404040';
  bctx.lineWidth = 2;
  for (const sx of [256]) {
    actx.beginPath();
    actx.moveTo(sx, 0);
    actx.lineTo(sx, size);
    actx.stroke();
    bctx.beginPath();
    bctx.moveTo(sx, 0);
    bctx.lineTo(sx, size);
    bctx.stroke();
  }

  return {
    map: configureTexture(albedoCanvas, repeatX, repeatY, true),
    roughnessMap: configureTexture(roughCanvas, repeatX, repeatY, false),
    bumpMap: configureTexture(bumpCanvas, repeatX, repeatY, false),
  };
}

/**
 * Concrete sidewalk PBR set: crisp expansion joints, subtle warm slab tinting, micro-grain bump.
 */
export function createSidewalkPbrSet(repeatX = 10, repeatY = 10): PbrTextureSet {
  const size = 256;
  const [albedoCanvas, actx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [bumpCanvas, bctx] = makeCanvas(size, size);

  actx.fillStyle = '#cfc7b8';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#cfcfcf';
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#8a8a8a';
  bctx.fillRect(0, 0, size, size);

  const tile = 64;
  for (let y = 0; y < size; y += tile) {
    for (let x = 0; x < size; x += tile) {
      const idx = (x / tile) * 7 + (y / tile) * 13;
      const tint = Math.round((seededHash(idx) - 0.5) * 14);
      actx.fillStyle = `rgb(${207 + tint}, ${199 + tint}, ${184 + tint})`;
      actx.fillRect(x + 2, y + 2, tile - 4, tile - 4);

      const rShade = 196 + Math.round((seededHash(idx + 41) - 0.5) * 26);
      rctx.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
      rctx.fillRect(x + 2, y + 2, tile - 4, tile - 4);
    }
  }

  // Micro-grain concrete speckles
  for (let i = 0; i < 1600; i++) {
    const x = Math.floor(seededHash(i * 1.9 + 5) * size);
    const y = Math.floor(seededHash(i * 3.1 + 9) * size);
    actx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(65,60,52,0.07)';
    actx.fillRect(x, y, 2, 2);
    bctx.fillStyle = i % 2 === 0 ? '#989898' : '#747474';
    bctx.fillRect(x, y, 2, 2);
  }

  // Crisp expansion joint grooves
  actx.strokeStyle = 'rgba(92, 84, 72, 0.42)';
  actx.lineWidth = 3;
  bctx.strokeStyle = '#363636';
  bctx.lineWidth = 4;
  for (let i = 0; i <= size; i += tile) {
    actx.beginPath();
    actx.moveTo(i, 0);
    actx.lineTo(i, size);
    actx.stroke();
    actx.beginPath();
    actx.moveTo(0, i);
    actx.lineTo(size, i);
    actx.stroke();

    bctx.beginPath();
    bctx.moveTo(i, 0);
    bctx.lineTo(i, size);
    bctx.stroke();
    bctx.beginPath();
    bctx.moveTo(0, i);
    bctx.lineTo(size, i);
    bctx.stroke();
  }

  return {
    map: configureTexture(albedoCanvas, repeatX, repeatY, true),
    roughnessMap: configureTexture(roughCanvas, repeatX, repeatY, false),
    bumpMap: configureTexture(bumpCanvas, repeatX, repeatY, false),
  };
}

/**
 * Downtown skyscraper reflective curtain-wall facade:
 * Recessed tinted glass panes with varied interior blinds/warm office glow + crisp aluminum mullions.
 */
export function createSkyscraperFacadePbrSet(
  glassTintHex: string,
  mullionHex: string,
  repeatX = 2,
  repeatY = 4,
): PbrTextureSet {
  const size = 512;
  const [albedoCanvas, actx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [bumpCanvas, bctx] = makeCanvas(size, size);

  // Structural aluminum cladding background
  actx.fillStyle = mullionHex;
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#888888'; // satin metallic frames
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#d4d4d4'; // raised mullions
  bctx.fillRect(0, 0, size, size);

  const cols = 4;
  const rows = 4;
  const cw = size / cols;
  const rh = size / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * 17 + c * 31;
      const x = c * cw + 10;
      const y = r * rh + 14;
      const w = cw - 20;
      const h = rh - 24;

      // Recessed glass pane
      actx.fillStyle = glassTintHex;
      actx.fillRect(x, y, w, h);

      // Subtle interior floor slab / blind / warm lamp variation
      const blindRand = seededHash(idx + 3);
      if (blindRand > 0.62) {
        const blindH = h * (0.28 + seededHash(idx + 9) * 0.35);
        actx.fillStyle = 'rgba(232, 224, 210, 0.22)';
        actx.fillRect(x + 2, y + 2, w - 4, blindH);
      } else if (blindRand < 0.24) {
        const warmGrad = actx.createLinearGradient(x, y, x, y + h);
        warmGrad.addColorStop(0, 'rgba(255, 212, 138, 0.36)');
        warmGrad.addColorStop(1, 'rgba(255, 190, 96, 0.14)');
        actx.fillStyle = warmGrad;
        actx.fillRect(x + 2, y + 2, w - 4, h - 4);
      }

      // Diagonal subtle specular sky reflection streak baked gently
      actx.fillStyle = 'rgba(220, 244, 255, 0.08)';
      actx.beginPath();
      actx.moveTo(x, y);
      actx.lineTo(x + w * 0.55, y);
      actx.lineTo(x + w * 0.2, y + h);
      actx.lineTo(x, y + h);
      actx.closePath();
      actx.fill();

      // Mirror-smooth glass roughness (~0.07)
      rctx.fillStyle = '#141414';
      rctx.fillRect(x, y, w, h);

      // Recessed depth in bump map
      bctx.fillStyle = '#404040';
      bctx.fillRect(x, y, w, h);
    }
    // Horizontal spandrel band between floors
    const sy = r * rh;
    actx.fillStyle = 'rgba(18, 28, 38, 0.32)';
    actx.fillRect(0, sy, size, 12);
  }

  return {
    map: configureTexture(albedoCanvas, repeatX, repeatY, true),
    roughnessMap: configureTexture(roughCanvas, repeatX, repeatY, false),
    bumpMap: configureTexture(bumpCanvas, repeatX, repeatY, false),
  };
}

/**
 * Architectural brick or warm stucco cladding with subtle bump depth.
 */
export function createBuildingCladdingPbrSet(
  baseHex: string,
  accentHex: string,
  isBrick: boolean,
): PbrTextureSet {
  const size = 256;
  const [albedoCanvas, actx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [bumpCanvas, bctx] = makeCanvas(size, size);

  actx.fillStyle = baseHex;
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#c8c8c8';
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#888888';
  bctx.fillRect(0, 0, size, size);

  if (isBrick) {
    const bw = 32;
    const bh = 16;
    for (let row = 0; row < size / bh; row++) {
      const offset = (row % 2) * (bw / 2);
      for (let col = -1; col <= size / bw; col++) {
        const bx = col * bw + offset;
        const by = row * bh;
        const h = seededHash(row * 29 + col * 11);
        actx.fillStyle = h > 0.65 ? accentHex : baseHex;
        actx.globalAlpha = h > 0.65 ? 0.35 : 0.14;
        actx.fillRect(bx + 2, by + 2, bw - 3, bh - 3);
        actx.globalAlpha = 1;

        bctx.fillStyle = '#a4a4a4';
        bctx.fillRect(bx + 2, by + 2, bw - 3, bh - 3);
      }
      // Mortar lines
      actx.fillStyle = 'rgba(220, 212, 198, 0.24)';
      actx.fillRect(0, row * bh, size, 2);
      bctx.fillStyle = '#484848';
      bctx.fillRect(0, row * bh, size, 2);
    }
  } else {
    for (let i = 0; i < 240; i++) {
      const x = seededHash(i * 1.7) * size;
      const y = seededHash(i * 2.9) * size;
      const w = 14 + seededHash(i * 4.1) * 28;
      const h = 8 + seededHash(i * 5.3) * 18;
      actx.fillStyle = i % 2 === 0 ? 'rgba(255, 250, 238, 0.1)' : accentHex;
      actx.globalAlpha = i % 2 === 0 ? 0.14 : 0.1;
      actx.fillRect(x, y, w, h);
      bctx.fillStyle = i % 2 === 0 ? '#969696' : '#787878';
      bctx.fillRect(x, y, w * 0.5, h * 0.5);
    }
    actx.globalAlpha = 1;
  }

  return {
    map: configureTexture(albedoCanvas, 2, 2, true),
    roughnessMap: configureTexture(roughCanvas, 2, 2, false),
    bumpMap: configureTexture(bumpCanvas, 2, 2, false),
  };
}

export function createHazardStripeTexture(repeatX = 2): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 64);
  ctx.fillStyle = '#f2a905';
  ctx.fillRect(0, 0, 256, 64);

  ctx.fillStyle = '#182028';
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

/**
 * Impound Yard concrete surface with 6–8 numbered yellow parking bays and lane markings.
 */
export function createImpoundYardSurfaceTexture(bayCount = 6): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 1024);
  ctx.fillStyle = '#6f757a';
  ctx.fillRect(0, 0, 1024, 1024);

  for (let i = 0; i < 4200; i++) {
    const x = Math.floor(seededHash(i * 1.37) * 1024);
    const y = Math.floor(seededHash(i * 2.93) * 1024);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(18,22,28,0.05)';
    ctx.fillRect(x, y, 4, 4);
  }

  // Concrete expansion grid
  ctx.strokeStyle = 'rgba(38, 44, 50, 0.36)';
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

  // Numbered storage bays along north wall
  ctx.strokeStyle = '#f5be35';
  ctx.lineWidth = 9;
  const marginX = 56;
  const usableW = 1024 - marginX * 2;
  const slotStep = usableW / bayCount;
  for (let i = 0; i < bayCount; i++) {
    const bx = marginX + i * slotStep + 8;
    const bw = slotStep - 16;
    ctx.strokeRect(bx, 62, bw, 226);
    ctx.fillStyle = 'rgba(245, 190, 53, 0.88)';
    ctx.font = '800 38px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`0${i + 1}`, bx + bw / 2, 138);
  }

  // Painted pedestrian safety walkway leading to the walkable Impound Office door
  ctx.fillStyle = 'rgba(45, 168, 184, 0.16)';
  ctx.fillRect(620, 440, 120, 390);
  ctx.strokeStyle = 'rgba(245, 190, 53, 0.72)';
  ctx.setLineDash([18, 12]);
  ctx.lineWidth = 5;
  ctx.strokeRect(624, 444, 112, 382);
  ctx.setLineDash([]);

  ctx.fillStyle = 'rgba(245, 190, 53, 0.75)';
  ctx.font = '800 42px Outfit, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('HOOKLINE IMPOUND · CAR DUMP', 440, 378);

  return configureTexture(canvas, 1, 1, true);
}

export function createDropOffPadTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#1e2c38';
  ctx.fillRect(0, 0, 512, 512);

  // Yellow diagonal corner chevrons
  ctx.strokeStyle = '#f2a905';
  ctx.lineWidth = 22;
  ctx.strokeRect(18, 18, 476, 476);

  ctx.setLineDash([28, 18]);
  ctx.strokeStyle = '#48d688';
  ctx.lineWidth = 8;
  ctx.strokeRect(48, 48, 416, 416);
  ctx.setLineDash([]);

  ctx.fillStyle = '#ffbe3b';
  ctx.beginPath();
  ctx.moveTo(256, 110);
  ctx.lineTo(348, 202);
  ctx.lineTo(306, 202);
  ctx.lineTo(306, 276);
  ctx.lineTo(206, 276);
  ctx.lineTo(206, 202);
  ctx.lineTo(164, 202);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#f7f3e9';
  ctx.font = '800 50px Outfit, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('CAR DUMP', 256, 360);
  ctx.fillStyle = '#48d688';
  ctx.font = '700 30px Plus Jakarta Sans, sans-serif';
  ctx.fillText('DROP-OFF & UNHOOK', 256, 414);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Crisp tile floor for the walkable Impound Office interior. */
export function createOfficeTileTexture(repeatX = 5, repeatY = 5): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#d7d2c6';
  ctx.fillRect(0, 0, 256, 256);
  const s = 64;
  for (let y = 0; y < 256; y += s) {
    for (let x = 0; x < 256; x += s) {
      const alt = (x / s + y / s) % 2 === 0;
      ctx.fillStyle = alt ? '#e4dfd4' : '#cbc6ba';
      ctx.fillRect(x + 2, y + 2, s - 4, s - 4);
    }
  }
  ctx.strokeStyle = 'rgba(72, 78, 86, 0.25)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 256; i += s) {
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

/** Glowing Hookline Dispatch UI texture for dual office monitors. */
export function createDispatchMonitorTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 160);
  ctx.fillStyle = '#0c1926';
  ctx.fillRect(0, 0, 256, 160);

  ctx.fillStyle = '#173047';
  ctx.fillRect(0, 0, 256, 26);
  ctx.fillStyle = '#ffbe3b';
  ctx.font = '700 13px Outfit, sans-serif';
  ctx.fillText('HOOKLINE DISPATCH OS', 10, 17);

  // Mini map preview box
  ctx.fillStyle = '#112938';
  ctx.fillRect(10, 34, 118, 112);
  ctx.strokeStyle = '#2da8b8';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 34, 118, 112);
  ctx.strokeStyle = 'rgba(56, 217, 232, 0.45)';
  for (let i = 32; i < 120; i += 26) {
    ctx.beginPath();
    ctx.moveTo(10 + i - 18, 34);
    ctx.lineTo(10 + i - 18, 146);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(10, 34 + i - 14);
    ctx.lineTo(128, 34 + i - 14);
    ctx.stroke();
  }
  ctx.fillStyle = '#ff5a36';
  ctx.beginPath();
  ctx.arc(82, 78, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#48e08a';
  ctx.beginPath();
  ctx.arc(54, 112, 5, 0, Math.PI * 2);
  ctx.fill();

  // Status bars on right
  const rows = [
    { label: 'BAYS ACTIVE', col: '#48e08a', w: 86 },
    { label: 'DISPATCH NET', col: '#38d9e8', w: 98 },
    { label: 'WINCH TELEM', col: '#ffbe3b', w: 72 },
  ];
  rows.forEach((row, idx) => {
    const ry = 46 + idx * 34;
    ctx.fillStyle = '#9ec2d8';
    ctx.font = '600 10px Plus Jakarta Sans, sans-serif';
    ctx.fillText(row.label, 138, ry);
    ctx.fillStyle = '#183246';
    ctx.fillRect(138, ry + 6, 106, 10);
    ctx.fillStyle = row.col;
    ctx.fillRect(138, ry + 6, row.w, 10);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Corkboard with pinned violation notices & tow rate sheet inside the office. */
export function createCorkboardTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 160);
  ctx.fillStyle = '#a87849';
  ctx.fillRect(0, 0, 256, 160);

  // Frame
  ctx.strokeStyle = '#4a3525';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 246, 150);

  // Pinned notices
  const notes = [
    { x: 22, y: 22, w: 66, h: 82, bg: '#fff4d6', header: '#d94336', txt: 'NO PARK' },
    { x: 98, y: 18, w: 72, h: 58, bg: '#e8f5ff', header: '#2da8b8', txt: 'RATES' },
    { x: 178, y: 26, w: 56, h: 74, bg: '#fff9e6', header: '#f29f05', txt: 'TOW LOG' },
    { x: 102, y: 86, w: 64, h: 52, bg: '#f4f0e8', header: '#334656', txt: 'SHIFT' },
  ];
  for (const n of notes) {
    ctx.fillStyle = n.bg;
    ctx.fillRect(n.x, n.y, n.w, n.h);
    ctx.fillStyle = n.header;
    ctx.fillRect(n.x, n.y, n.w, 14);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 9px Outfit, sans-serif';
    ctx.fillText(n.txt, n.x + 6, n.y + 10);
    ctx.fillStyle = 'rgba(30,40,50,0.35)';
    for (let ly = n.y + 22; ly < n.y + n.h - 8; ly += 10) {
      ctx.fillRect(n.x + 6, ly, n.w - 14, 3);
    }
    // Red thumbtack
    ctx.fillStyle = '#e04030';
    ctx.beginPath();
    ctx.arc(n.x + n.w / 2, n.y + 4, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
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
