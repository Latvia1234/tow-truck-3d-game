import * as THREE from 'three';

let maxTextureAnisotropy = 8;

/** Call once after creating WebGLRenderer so all procedural PBR maps use max hardware anisotropy. */
export function setMaxTextureAnisotropy(anisotropy: number): void {
  maxTextureAnisotropy = Math.max(1, Math.min(16, anisotropy));
}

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
  tex.anisotropy = maxTextureAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function seededHash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

/**
 * 1024x1024 seamless asphalt PBR set:
 * Fine mineral aggregate, darker wheel tracks along u = 0.25 / 0.75, subtle tar crack lines,
 * and damp/oil sheen patches in roughnessMap (range 0.38–0.88) for crisp low-angle sunlight glints.
 */
export function createAsphaltPbrSet(repeatX = 1, repeatY = 3): PbrTextureSet {
  const size = 1024;
  const [albedoCanvas, actx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [bumpCanvas, bctx] = makeCanvas(size, size);

  actx.fillStyle = '#323740';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#dedede'; // ~0.87 dry asphalt roughness
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  // Fine aggregate speckle
  for (let i = 0; i < 18000; i++) {
    const x = Math.floor(seededHash(i * 1.13 + 3) * size);
    const y = Math.floor(seededHash(i * 2.71 + 17) * size);
    const v = seededHash(i * 3.91);
    actx.fillStyle = v > 0.68 ? '#424954' : v > 0.34 ? '#282c34' : '#4d5561';
    actx.fillRect(x, y, 2, 2);
    bctx.fillStyle = v > 0.5 ? '#9c9c9c' : '#646464';
    bctx.fillRect(x, y, 2, 2);
  }

  // Parallel darker tire-wear tracks centered along u = 0.25 (256px) and u = 0.75 (768px)
  for (const laneCenter of [256, 768]) {
    for (const trackOff of [-68, 68]) {
      const cx = laneCenter + trackOff;
      const grad = actx.createLinearGradient(cx - 46, 0, cx + 46, 0);
      grad.addColorStop(0, 'rgba(14, 18, 24, 0)');
      grad.addColorStop(0.5, 'rgba(14, 18, 24, 0.26)');
      grad.addColorStop(1, 'rgba(14, 18, 24, 0)');
      actx.fillStyle = grad;
      actx.fillRect(cx - 46, 0, 92, size);

      const rGrad = rctx.createLinearGradient(cx - 38, 0, cx + 38, 0);
      rGrad.addColorStop(0, 'rgba(160, 160, 160, 0)');
      rGrad.addColorStop(0.5, 'rgba(160, 160, 160, 0.42)');
      rGrad.addColorStop(1, 'rgba(160, 160, 160, 0)');
      rctx.fillStyle = rGrad;
      rctx.fillRect(cx - 38, 0, 76, size);
    }
  }

  // Subtle damp/oil sheen patches in roughnessMap (drops to ~0.38 = #616161)
  const patches: Array<[number, number, number, number]> = [
    [260, 210, 110, 150],
    [760, 620, 125, 165],
    [510, 860, 95, 110],
    [235, 760, 85, 115],
  ];
  for (const [px, py, rx, ry] of patches) {
    const aGrad = actx.createRadialGradient(px, py, 10, px, py, Math.max(rx, ry));
    aGrad.addColorStop(0, 'rgba(14, 18, 24, 0.28)');
    aGrad.addColorStop(1, 'rgba(14, 18, 24, 0)');
    actx.fillStyle = aGrad;
    actx.beginPath();
    actx.ellipse(px, py, rx, ry, 0.18, 0, Math.PI * 2);
    actx.fill();

    const rGrad = rctx.createRadialGradient(px, py, 10, px, py, Math.max(rx, ry));
    rGrad.addColorStop(0, 'rgba(96, 96, 96, 0.85)');
    rGrad.addColorStop(0.65, 'rgba(140, 140, 140, 0.4)');
    rGrad.addColorStop(1, 'rgba(222, 222, 222, 0)');
    rctx.fillStyle = rGrad;
    rctx.beginPath();
    rctx.ellipse(px, py, rx, ry, 0.18, 0, Math.PI * 2);
    rctx.fill();
  }

  // Faint sealed tar crack lines
  actx.strokeStyle = 'rgba(16, 20, 24, 0.45)';
  actx.lineWidth = 2;
  bctx.strokeStyle = '#3c3c3c';
  bctx.lineWidth = 3;
  for (let c = 0; c < 6; c++) {
    let cx = seededHash(c * 13 + 2) * size;
    let cy = seededHash(c * 29 + 7) * size;
    actx.beginPath();
    bctx.beginPath();
    actx.moveTo(cx, cy);
    bctx.moveTo(cx, cy);
    for (let s = 0; s < 7; s++) {
      cx += (seededHash(c * 51 + s * 7) - 0.5) * 65;
      cy += 22 + seededHash(c * 19 + s * 11) * 42;
      actx.lineTo(cx, cy);
      bctx.lineTo(cx, cy);
    }
    actx.stroke();
    bctx.stroke();
  }

  return {
    map: configureTexture(albedoCanvas, repeatX, repeatY, true),
    roughnessMap: configureTexture(roughCanvas, repeatX, repeatY, false),
    bumpMap: configureTexture(bumpCanvas, repeatX, repeatY, false),
  };
}

/**
 * 512x512 concrete sidewalk PBR set: 2x2 expansion joint grid, micro-pitting noise,
 * and subtly weathered slab edges.
 */
export function createSidewalkPbrSet(repeatX = 1, repeatY = 1): PbrTextureSet {
  const size = 512;
  const [albedoCanvas, actx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [bumpCanvas, bctx] = makeCanvas(size, size);

  actx.fillStyle = '#cdc6b9';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#d4d4d4';
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#888888';
  bctx.fillRect(0, 0, size, size);

  const tile = 256; // 2x2 crisp slabs per texture repeat
  for (let y = 0; y < size; y += tile) {
    for (let x = 0; x < size; x += tile) {
      const idx = (x / tile) * 7 + (y / tile) * 13;
      const tint = Math.round((seededHash(idx) - 0.5) * 12);
      actx.fillStyle = `rgb(${205 + tint}, ${198 + tint}, ${185 + tint})`;
      actx.fillRect(x + 4, y + 4, tile - 8, tile - 8);

      // Subtle darkened weathering along slab border
      actx.strokeStyle = 'rgba(92, 86, 76, 0.16)';
      actx.lineWidth = 10;
      actx.strokeRect(x + 8, y + 8, tile - 16, tile - 16);

      const rShade = 205 + Math.round((seededHash(idx + 31) - 0.5) * 20);
      rctx.fillStyle = `rgb(${rShade},${rShade},${rShade})`;
      rctx.fillRect(x + 4, y + 4, tile - 8, tile - 8);
    }
  }

  // Micro-pitting concrete grain
  for (let i = 0; i < 6000; i++) {
    const x = Math.floor(seededHash(i * 1.9 + 5) * size);
    const y = Math.floor(seededHash(i * 3.1 + 9) * size);
    actx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(65,60,52,0.07)';
    actx.fillRect(x, y, 2, 2);
    bctx.fillStyle = i % 2 === 0 ? '#969696' : '#707070';
    bctx.fillRect(x, y, 2, 2);
  }

  // Crisp expansion joints
  actx.strokeStyle = 'rgba(72, 68, 60, 0.48)';
  actx.lineWidth = 4;
  bctx.strokeStyle = '#303030';
  bctx.lineWidth = 6;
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
 * 512x512 Glass Curtain Wall PBR set:
 * Anodized metallic mullions + low-roughness reflective blue-charcoal glass panes (0.05-0.12)
 * with subtle interior office blinds, floor slabs, and warm lit silhouettes underneath.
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

  actx.fillStyle = mullionHex;
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#787878'; // satin anodized aluminum mullions
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#dadada';
  bctx.fillRect(0, 0, size, size);

  const cols = 4;
  const rows = 4;
  const cw = size / cols;
  const rh = size / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * 17 + c * 31;
      const x = c * cw + 9;
      const y = r * rh + 14;
      const w = cw - 18;
      const h = rh - 24;

      actx.fillStyle = glassTintHex;
      actx.fillRect(x, y, w, h);

      // Subtle interior room / blind / warm lamp silhouette beneath glass reflection
      const roomRand = seededHash(idx + 3);
      if (roomRand > 0.62) {
        const blindH = h * (0.28 + seededHash(idx + 9) * 0.36);
        actx.fillStyle = 'rgba(220, 224, 228, 0.2)';
        actx.fillRect(x + 2, y + 2, w - 4, blindH);
      } else if (roomRand < 0.26) {
        const warmGrad = actx.createLinearGradient(x, y, x, y + h);
        warmGrad.addColorStop(0, 'rgba(255, 214, 144, 0.36)');
        warmGrad.addColorStop(1, 'rgba(255, 190, 102, 0.14)');
        actx.fillStyle = warmGrad;
        actx.fillRect(x + 2, y + 2, w - 4, h - 4);
      } else {
        // Subtle interior ceiling slab & desk silhouette
        actx.fillStyle = 'rgba(12, 22, 32, 0.28)';
        actx.fillRect(x + 2, y + h * 0.66, w - 4, h * 0.32);
      }

      // Very low roughness glass panes (0.06–0.11 -> #101010–#1c1c1c)
      const rVal = 14 + Math.floor(seededHash(idx + 19) * 14);
      rctx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
      rctx.fillRect(x, y, w, h);

      bctx.fillStyle = '#383838';
      bctx.fillRect(x, y, w, h);
    }

    // Spandrel floor slab strip
    const sy = r * rh;
    actx.fillStyle = 'rgba(18, 28, 38, 0.38)';
    actx.fillRect(0, sy, size, 12);
  }

  return {
    map: configureTexture(albedoCanvas, repeatX, repeatY, true),
    roughnessMap: configureTexture(roughCanvas, repeatX, repeatY, false),
    bumpMap: configureTexture(bumpCanvas, repeatX, repeatY, false),
  };
}

/**
 * 512x512 Architectural Running-Bond Brick OR Textured Stucco PBR set
 * with per-brick hue/value variation and recessed matte mortar grooves.
 */
export function createBuildingCladdingPbrSet(
  baseRgb: [number, number, number],
  isBrick: boolean,
  repeatX = 2,
  repeatY = 2,
): PbrTextureSet {
  const size = 512;
  const [albedoCanvas, actx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [bumpCanvas, bctx] = makeCanvas(size, size);

  if (isBrick) {
    // Matte recessed mortar background
    actx.fillStyle = '#bfb6a8';
    actx.fillRect(0, 0, size, size);
    rctx.fillStyle = '#f0f0f0';
    rctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#383838';
    bctx.fillRect(0, 0, size, size);

    const bw = 64;
    const bh = 28;
    const rows = Math.ceil(size / bh);
    const cols = Math.ceil(size / bw) + 1;

    for (let row = 0; row < rows; row++) {
      const offset = (row % 2) * (bw / 2);
      for (let col = -1; col < cols; col++) {
        const bx = col * bw + offset;
        const by = row * bh;
        const h1 = seededHash(row * 37 + col * 13 + 5);
        const h2 = seededHash(row * 19 + col * 41 + 11);
        const delta = Math.round((h1 - 0.5) * 32);
        const r = Math.max(0, Math.min(255, baseRgb[0] + delta));
        const g = Math.max(0, Math.min(255, baseRgb[1] + Math.round(delta * 0.8)));
        const b = Math.max(0, Math.min(255, baseRgb[2] + Math.round(delta * 0.7)));

        actx.fillStyle = `rgb(${r},${g},${b})`;
        actx.fillRect(bx + 3, by + 3, bw - 6, bh - 6);

        const rv = 185 + Math.round(h2 * 35);
        rctx.fillStyle = `rgb(${rv},${rv},${rv})`;
        rctx.fillRect(bx + 3, by + 3, bw - 6, bh - 6);

        const bv = 165 + Math.round(h1 * 45);
        bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
        bctx.fillRect(bx + 3, by + 3, bw - 6, bh - 6);
      }
    }
  } else {
    actx.fillStyle = `rgb(${baseRgb[0]},${baseRgb[1]},${baseRgb[2]})`;
    actx.fillRect(0, 0, size, size);
    rctx.fillStyle = '#d4d4d4';
    rctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#848484';
    bctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 4200; i++) {
      const x = Math.floor(seededHash(i * 1.7 + 1) * size);
      const y = Math.floor(seededHash(i * 2.9 + 3) * size);
      const w = 3 + Math.floor(seededHash(i * 4.3) * 14);
      const h = 3 + Math.floor(seededHash(i * 5.7) * 10);
      const d = seededHash(i * 6.1) > 0.5 ? 10 : -10;
      actx.fillStyle = `rgba(${Math.max(0, Math.min(255, baseRgb[0] + d))},${Math.max(
        0,
        Math.min(255, baseRgb[1] + d),
      )},${Math.max(0, Math.min(255, baseRgb[2] + d))},0.22)`;
      actx.fillRect(x, y, w, h);
      bctx.fillStyle = d > 0 ? '#989898' : '#707070';
      bctx.fillRect(x, y, Math.max(2, w * 0.5), Math.max(2, h * 0.5));
    }
  }

  return {
    map: configureTexture(albedoCanvas, repeatX, repeatY, true),
    roughnessMap: configureTexture(roughCanvas, repeatX, repeatY, false),
    bumpMap: configureTexture(bumpCanvas, repeatX, repeatY, false),
  };
}

/** Corrugated industrial steel cladding with vertical ribs for the Impound Yard & warehouses. */
export function createCorrugatedSteelPbrSet(baseHex = '#52616e'): PbrTextureSet {
  const size = 256;
  const [albedoCanvas, actx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [bumpCanvas, bctx] = makeCanvas(size, size);

  actx.fillStyle = baseHex;
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#909090';
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  for (let x = 0; x < size; x += 16) {
    const grad = actx.createLinearGradient(x, 0, x + 16, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0.22)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.14)');
    grad.addColorStop(1, 'rgba(0,0,0,0.22)');
    actx.fillStyle = grad;
    actx.fillRect(x, 0, 16, size);

    const bGrad = bctx.createLinearGradient(x, 0, x + 16, 0);
    bGrad.addColorStop(0, '#363636');
    bGrad.addColorStop(0.5, '#d8d8d8');
    bGrad.addColorStop(1, '#363636');
    bctx.fillStyle = bGrad;
    bctx.fillRect(x, 0, 16, size);
  }

  return {
    map: configureTexture(albedoCanvas, 3, 2, true),
    roughnessMap: configureTexture(roughCanvas, 3, 2, false),
    bumpMap: configureTexture(bumpCanvas, 3, 2, false),
  };
}

/** Organic furrowed tree bark PBR texture. */
export function createTreeBarkPbrSet(): PbrTextureSet {
  const size = 256;
  const [albedoCanvas, actx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [bumpCanvas, bctx] = makeCanvas(size, size);

  actx.fillStyle = '#5c4330';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#e8e8e8';
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 180; i++) {
    const x = Math.floor(seededHash(i * 2.1) * size);
    const y = Math.floor(seededHash(i * 3.7) * size);
    const w = 3 + Math.floor(seededHash(i * 5.3) * 7);
    const h = 24 + Math.floor(seededHash(i * 7.1) * 60);
    actx.fillStyle = i % 2 === 0 ? '#473222' : '#71543d';
    actx.fillRect(x, y, w, h);
    bctx.fillStyle = i % 2 === 0 ? '#3e3e3e' : '#b8b8b8';
    bctx.fillRect(x, y, w, h);
  }

  return {
    map: configureTexture(albedoCanvas, 1, 2, true),
    roughnessMap: configureTexture(roughCanvas, 1, 2, false),
    bumpMap: configureTexture(bumpCanvas, 1, 2, false),
  };
}

/** Scuffed ceramic tile floor PBR set for the walk-in Impound Office interior. */
export function createOfficeTilePbrSet(repeatX = 5, repeatY = 5): PbrTextureSet {
  const size = 512;
  const [albedoCanvas, actx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [bumpCanvas, bctx] = makeCanvas(size, size);

  actx.fillStyle = '#d4cec2';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#8c8c8c'; // softly satin ceramic tile
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#909090';
  bctx.fillRect(0, 0, size, size);

  const s = 128;
  for (let y = 0; y < size; y += s) {
    for (let x = 0; x < size; x += s) {
      const alt = (x / s + y / s) % 2 === 0;
      actx.fillStyle = alt ? '#e0dad0' : '#cac4b8';
      actx.fillRect(x + 3, y + 3, s - 6, s - 6);
    }
  }

  // Subtle boot scuffs
  for (let i = 0; i < 650; i++) {
    const x = seededHash(i * 1.3 + 4) * size;
    const y = seededHash(i * 2.7 + 9) * size;
    actx.fillStyle = 'rgba(72, 68, 60, 0.06)';
    actx.fillRect(x, y, 6, 3);
    rctx.fillStyle = 'rgba(180, 180, 180, 0.25)';
    rctx.fillRect(x, y, 6, 3);
  }

  actx.strokeStyle = 'rgba(65, 68, 72, 0.32)';
  actx.lineWidth = 4;
  bctx.strokeStyle = '#363636';
  bctx.lineWidth = 5;
  rctx.strokeStyle = '#ececec';
  rctx.lineWidth = 5;
  for (let i = 0; i <= size; i += s) {
    for (const ctx of [actx, bctx, rctx]) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
  }

  return {
    map: configureTexture(albedoCanvas, repeatX, repeatY, true),
    roughnessMap: configureTexture(roughCanvas, repeatX, repeatY, false),
    bumpMap: configureTexture(bumpCanvas, repeatX, repeatY, false),
  };
}

/** Warm oak wood grain PBR set for the Impound Office counter & hinged staff door. */
export function createWoodPbrSet(baseHex = '#7c5536'): PbrTextureSet {
  const size = 256;
  const [albedoCanvas, actx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [bumpCanvas, bctx] = makeCanvas(size, size);

  actx.fillStyle = baseHex;
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#9a9a9a';
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 3) {
    const v = seededHash(y * 1.37);
    actx.fillStyle = v > 0.5 ? 'rgba(255, 224, 185, 0.08)' : 'rgba(35, 20, 10, 0.14)';
    actx.fillRect(0, y, size, 2);
    bctx.fillStyle = v > 0.5 ? '#949494' : '#6a6a6a';
    bctx.fillRect(0, y, size, 2);
  }

  return {
    map: configureTexture(albedoCanvas, 1, 1, true),
    roughnessMap: configureTexture(roughCanvas, 1, 1, false),
    bumpMap: configureTexture(bumpCanvas, 1, 1, false),
  };
}

/** Illuminated Tow Truck dashboard gauge cluster visible through the front windshield. */
export function createDashboardGaugeTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 64);
  ctx.fillStyle = '#141a21';
  ctx.fillRect(0, 0, 256, 64);

  // Speedometer & tachometer dials
  for (const cx of [64, 132]) {
    ctx.strokeStyle = '#38d9e8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, 34, 21, Math.PI * 0.75, Math.PI * 2.25);
    ctx.stroke();

    ctx.strokeStyle = '#ff6b3d';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, 34);
    ctx.lineTo(cx + 12, 22);
    ctx.stroke();
  }

  // Digital dispatch telemetry mini screen on center console
  ctx.fillStyle = '#0f2836';
  ctx.fillRect(174, 12, 68, 40);
  ctx.strokeStyle = '#f29f05';
  ctx.lineWidth = 2;
  ctx.strokeRect(174, 12, 68, 40);
  ctx.fillStyle = '#48e08a';
  ctx.fillRect(182, 22, 42, 6);
  ctx.fillStyle = '#ffbe3b';
  ctx.fillRect(182, 34, 30, 6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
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

/** Impound lot concrete surface texture (clean asphalt/concrete base — bay stripes rendered separately at y=0.055). */
export function createImpoundLotPbrSet(): PbrTextureSet {
  const size = 512;
  const [albedoCanvas, actx] = makeCanvas(size, size);
  const [roughCanvas, rctx] = makeCanvas(size, size);
  const [bumpCanvas, bctx] = makeCanvas(size, size);

  actx.fillStyle = '#62686e';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#d2d2d2';
  rctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 6000; i++) {
    const x = Math.floor(seededHash(i * 1.37) * size);
    const y = Math.floor(seededHash(i * 2.93) * size);
    actx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(18,22,28,0.06)';
    actx.fillRect(x, y, 3, 3);
    bctx.fillStyle = i % 2 === 0 ? '#969696' : '#686868';
    bctx.fillRect(x, y, 2, 2);
  }

  actx.strokeStyle = 'rgba(34, 40, 46, 0.36)';
  actx.lineWidth = 3;
  bctx.strokeStyle = '#3c3c3c';
  bctx.lineWidth = 4;
  for (let i = 128; i < size; i += 128) {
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
    map: configureTexture(albedoCanvas, 4, 4, true),
    roughnessMap: configureTexture(roughCanvas, 4, 4, false),
    bumpMap: configureTexture(bumpCanvas, 4, 4, false),
  };
}

export function createDropOffPadTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#1e2c38';
  ctx.fillRect(0, 0, 512, 512);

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
  tex.anisotropy = maxTextureAnisotropy;
  return tex;
}

/** Crisp glowing Dispatch OS texture for dual monitors inside the Impound Office. */
export function createDispatchMonitorTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 320);
  ctx.fillStyle = '#0b1824';
  ctx.fillRect(0, 0, 512, 320);

  ctx.fillStyle = '#152d42';
  ctx.fillRect(0, 0, 512, 48);
  ctx.fillStyle = '#ffbe3b';
  ctx.font = '800 22px Outfit, sans-serif';
  ctx.fillText('HOOKLINE DISPATCH OS · LIVE BAY MONITOR', 18, 32);

  // Grid preview
  ctx.fillStyle = '#102636';
  ctx.fillRect(18, 66, 232, 232);
  ctx.strokeStyle = '#38d9e8';
  ctx.lineWidth = 3;
  ctx.strokeRect(18, 66, 232, 232);
  ctx.strokeStyle = 'rgba(56, 217, 232, 0.38)';
  for (let i = 46; i < 230; i += 46) {
    ctx.beginPath();
    ctx.moveTo(18 + i, 66);
    ctx.lineTo(18 + i, 298);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(18, 66 + i);
    ctx.lineTo(250, 66 + i);
    ctx.stroke();
  }
  ctx.fillStyle = '#ff5a36';
  ctx.beginPath();
  ctx.arc(160, 148, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#48e08a';
  ctx.beginPath();
  ctx.arc(110, 216, 9, 0, Math.PI * 2);
  ctx.fill();

  const rows = [
    { label: 'IMPOUND BAYS OCCUPIED', val: 'ACTIVE', col: '#48e08a', w: 170 },
    { label: 'DISPATCH WITNESS NET', val: 'ONLINE', col: '#38d9e8', w: 204 },
    { label: 'TOW RIG TELEMETRY', val: 'READY', col: '#ffbe3b', w: 152 },
  ];
  rows.forEach((row, idx) => {
    const ry = 92 + idx * 72;
    ctx.fillStyle = '#9ec4da';
    ctx.font = '700 15px Plus Jakarta Sans, sans-serif';
    ctx.fillText(row.label, 272, ry);
    ctx.fillStyle = '#183246';
    ctx.fillRect(272, ry + 14, 218, 18);
    ctx.fillStyle = row.col;
    ctx.fillRect(272, ry + 14, row.w, 18);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxTextureAnisotropy;
  return tex;
}

/** Framed Wall Poster #1: "NO PARKING — TOW-AWAY ZONE" with clear rule icons. */
export function createNoParkingPosterTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 640);
  ctx.fillStyle = '#f6f2e8';
  ctx.fillRect(0, 0, 512, 640);

  // Red warning header
  ctx.fillStyle = '#cf2d24';
  ctx.fillRect(20, 20, 472, 124);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 44px Outfit, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('NO PARKING', 256, 76);
  ctx.font = '800 28px Outfit, sans-serif';
  ctx.fillStyle = '#ffe599';
  ctx.fillText('TOW-AWAY ZONE ENFORCED', 256, 120);

  // 4 violation rule badges
  const rules = [
    { title: 'FIRE HYDRANT', desc: 'Zero clearance within 4m', badge: '#d93829', sym: 'H' },
    { title: 'CROSSWALK', desc: 'Blocking pedestrian stripes', badge: '#f29f05', sym: 'X' },
    { title: 'DOUBLE-PARKED', desc: 'Obstructing live lane', badge: '#2b70b8', sym: 'II' },
    { title: 'SIDEWALK CURB', desc: 'Mounted over walkway', badge: '#2e8c68', sym: '!' },
  ];
  rules.forEach((rule, idx) => {
    const ry = 172 + idx * 106;
    ctx.fillStyle = '#e9e2d2';
    ctx.fillRect(28, ry, 456, 88);
    ctx.fillStyle = rule.badge;
    ctx.beginPath();
    ctx.arc(76, ry + 44, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 28px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(rule.sym, 76, ry + 54);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#182430';
    ctx.font = '800 25px Outfit, sans-serif';
    ctx.fillText(rule.title, 124, ry + 38);
    ctx.fillStyle = '#4a5866';
    ctx.font = '600 19px Plus Jakarta Sans, sans-serif';
    ctx.fillText(rule.desc, 124, ry + 68);
  });

  ctx.strokeStyle = '#1e2c38';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, 492, 620);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxTextureAnisotropy;
  return tex;
}

/** Framed Wall Poster #2: "IMPOUND FEE SCHEDULE & RULES" explaining fees & bonuses. */
export function createFeeSchedulePosterTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 640);
  ctx.fillStyle = '#13202c';
  ctx.fillRect(0, 0, 512, 640);

  ctx.strokeStyle = '#f29f05';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 484, 612);

  ctx.fillStyle = '#ffbe3b';
  ctx.font = '900 34px Outfit, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('IMPOUND FEE SCHEDULE', 256, 74);
  ctx.fillStyle = '#9ec6da';
  ctx.font = '700 20px Plus Jakarta Sans, sans-serif';
  ctx.fillText('MUNICIPAL TOW & CLAIM RULES', 256, 110);

  ctx.fillStyle = '#2da8b8';
  ctx.fillRect(38, 134, 436, 4);

  const items: Array<[string, string, string]> = [
    ['Base Impound Tow', '$135+', 'Paid upon Car Dump bay deposit'],
    ['Witness Dispatch Call', '+$40', 'Verified citizen street report'],
    ['Hydrant / Crosswalk', '+$30', 'High-priority safety hazard'],
    ['Counter Claim Fee', '$150–$320', 'Collected at physical Cash Box'],
    ['Evidence / Calm Bonus', '+$35–$75', 'Call out liars or calm hotheads'],
  ];

  items.forEach(([title, price, sub], idx) => {
    const ry = 178 + idx * 82;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f7f3e9';
    ctx.font = '800 23px Outfit, sans-serif';
    ctx.fillText(title, 42, ry);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#48e08a';
    ctx.font = '900 24px Outfit, sans-serif';
    ctx.fillText(price, 470, ry);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#90a8ba';
    ctx.font = '500 17px Plus Jakarta Sans, sans-serif';
    ctx.fillText(sub, 42, ry + 26);
  });

  ctx.fillStyle = 'rgba(242, 159, 5, 0.16)';
  ctx.fillRect(36, 566, 440, 42);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffbe3b';
  ctx.font = '700 18px Outfit, sans-serif';
  ctx.fillText('LOCK STAFF DOOR WHEN BEHIND COUNTER', 256, 594);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxTextureAnisotropy;
  return tex;
}

/** Framed Wall Poster #3: "CITY DISTRICT MAP" wall poster. */
export function createCityDistrictMapPosterTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 420);
  ctx.fillStyle = '#182834';
  ctx.fillRect(0, 0, 512, 420);

  ctx.fillStyle = '#f7f3e9';
  ctx.font = '900 28px Outfit, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SUNCREST CITY DISTRICTS', 256, 44);

  // 4 district quadrants
  const quads = [
    { x: 46, y: 70, w: 200, h: 146, bg: '#264b6b', label: 'DOWNTOWN CORE' },
    { x: 266, y: 70, w: 200, h: 146, bg: '#455436', label: 'IMPOUND DISTRICT' },
    { x: 46, y: 236, w: 200, h: 146, bg: '#5a4332', label: 'COMMERCIAL STRIP' },
    { x: 266, y: 236, w: 200, h: 146, bg: '#2f594a', label: 'RESIDENTIAL' },
  ];
  for (const q of quads) {
    ctx.fillStyle = q.bg;
    ctx.fillRect(q.x, q.y, q.w, q.h);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(q.x, q.y, q.w, q.h);
    ctx.fillStyle = '#f7f3e9';
    ctx.font = '800 18px Outfit, sans-serif';
    ctx.fillText(q.label, q.x + q.w / 2, q.y + q.h / 2 + 6);
  }

  // Major avenues
  ctx.strokeStyle = '#ffbe3b';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(256, 66);
  ctx.lineTo(256, 388);
  ctx.moveTo(42, 226);
  ctx.lineTo(470, 226);
  ctx.stroke();

  ctx.strokeStyle = '#c8d6e0';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 496, 404);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxTextureAnisotropy;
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
  tex.anisotropy = maxTextureAnisotropy;
  return tex;
}
