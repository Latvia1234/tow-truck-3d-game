import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ViolationReason } from '../types/game';
import { SpatialCollisionWorld } from '../game/SpatialCollision';
import {
  createAsphaltPbrSet,
  createAwningStripeTexture,
  createBuildingCladdingPbrSet,
  createCityDistrictMapPosterTexture,
  createCorrugatedSteelPbrSet,
  createDispatchMonitorTexture,
  createDropOffPadTexture,
  createFeeSchedulePosterTexture,
  createImpoundLotPbrSet,
  createNoParkingPosterTexture,
  createOfficeTilePbrSet,
  createSidewalkPbrSet,
  createSignTexture,
  createSkyscraperFacadePbrSet,
  createTreeBarkPbrSet,
  createWoodPbrSet,
} from './texturesAndMaterials';
import {
  buildDetailedCharacter,
  buildStylizedVehicle,
  type DriverCharacterRig,
  type VehicleStyle,
} from './vehiclesAndCharacter';

/**
 * Strict Non-Overlapping Mathematical City Grid Constants:
 * - ROAD_WIDTH = 14.0m (right-hand lane centers strictly at ±3.5m from road center)
 * - BLOCK_SIZE = 40.0m (outer edge to outer edge of sidewalks; SIDEWALK_WIDTH = 3.2m)
 * - GRID_PITCH = 54.0m -> 4x4 city blocks (~216m x 216m drivable core)
 */
export const CITY_ROAD_WIDTH = 14.0;
export const CITY_SIDEWALK_WIDTH = 3.2;
export const CITY_BLOCK_SIZE = 40.0;
export const CITY_GRID_PITCH = 54.0;
export const CITY_ROAD_AXES = [-108, -54, 0, 54, 108] as const;
export const CITY_WORLD_HALF = 119;

/** Hard Mathematical Y-Layer Separation (zero coplanar surfaces!) */
export const WORLD_GROUND_Y = -0.25;
export const ROAD_ASPHALT_Y = 0.0;
export const ROAD_MARKINGS_Y = 0.038;
export const SIDEWALK_TOP_Y = 0.16;
export const IMPOUND_LOT_Y = 0.02;
export const IMPOUND_MARKINGS_Y = 0.055;
export const OFFICE_FLOOR_Y = 0.04;
export const BUILDING_BASE_Y = 0.16;

export interface ViolationSpawnSlot {
  id: string;
  x: number;
  z: number;
  rotY: number;
  reason: ViolationReason;
  district: string;
  streetDesc: string;
  style: VehicleStyle;
  color: number;
  label: string;
  /** Subtle tilt if two wheels are visibly mounted up on the curb/sidewalk */
  curbTiltZ?: number;
}

export interface ImpoundBaySlot {
  x: number;
  z: number;
  rotY: number;
  preOccupied?: { style: VehicleStyle; color: number; label: string };
}

export interface OpenCityWorldRig {
  group: THREE.Group;
  collision: SpatialCollisionWorld;
  worldHalfExtent: number;
  dropOffCenter: THREE.Vector3;
  dropOffRadius: number;
  serviceDeskPos: THREE.Vector3;
  serviceDeskRadius: number;
  cashBoxPos: THREE.Vector3;
  cashBoxRadius: number;
  /** Hinged locked Staff Door separating Lobby & Behind-the-Counter Desk */
  staffDoorPos: THREE.Vector3;
  staffDoorLockPos: THREE.Vector3;
  staffDoorRadius: number;
  isStaffDoorLocked: () => boolean;
  setStaffDoorLocked: (locked: boolean) => void;
  setStaffKeyVisual: (inserted: boolean, turnAngleRad: number, fromStaffSide: boolean) => void;
  officeInteriorBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  impoundBays: ImpoundBaySlot[];
  violationSpawnSlots: ViolationSpawnSlot[];
  triggerCustomerArrival: () => void;
  triggerCustomerDeparture: () => void;
  isCustomerAtCounter: () => boolean;
  openCashBoxDrawer: () => void;
  update: (
    elapsed: number,
    dt: number,
    isTowingCar: boolean,
    hasWaitingClaimant: boolean,
    hasPendingCashBox: boolean,
    playerX: number,
    playerZ: number,
  ) => void;
}

function setShadow(obj: THREE.Object3D, cast = true, receive = true) {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

function mergeNormalized(geos: THREE.BufferGeometry[], keepUv = false): THREE.BufferGeometry {
  const normalized = geos.map((g) => {
    const nonIdx = g.index ? g.toNonIndexed() : g.clone();
    if (!nonIdx.getAttribute('normal')) nonIdx.computeVertexNormals();
    if (!keepUv && nonIdx.getAttribute('uv')) nonIdx.deleteAttribute('uv');
    return nonIdx;
  });
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) throw new Error('Failed to merge procedural city geometry.');
  merged.computeVertexNormals();
  return merged;
}

/** Tapered multi-branch tree trunk geometry with UVs preserved for bark PBR mapping. */
function createOrganicTreeTrunkGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mainTrunk = new THREE.CylinderGeometry(0.14, 0.32, 3.1, 9);
  mainTrunk.translate(0, 1.55, 0);
  parts.push(mainTrunk);

  const branches: Array<[number, number, number, number, number]> = [
    [0.14, 2.55, 0.24, 0.56, 0.38],
    [-0.16, 2.45, -0.2, -0.6, -0.32],
    [0.1, 2.72, -0.24, -0.44, 0.52],
    [-0.2, 2.66, 0.22, 0.5, -0.46],
    [0.02, 2.9, 0.04, 0.14, -0.18],
  ];
  for (const [bx, by, bz, rx, rz] of branches) {
    const b = new THREE.CylinderGeometry(0.05, 0.13, 1.5, 6);
    b.rotateX(rx);
    b.rotateZ(rz);
    b.translate(bx, by, bz);
    parts.push(b);
  }
  return mergeNormalized(parts, true);
}

/**
 * Clustered layered organic canopy with vertex-color shading (darker shaded core,
 * sunlit yellow-green tips) so trees look rich and volumetric instead of flat blobs.
 */
function createOrganicCanopyGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const clusters: Array<[number, number, number, number]> = [
    [0, 3.95, 0, 1.48],
    [1.02, 3.55, 0.58, 1.08],
    [-0.98, 3.48, 0.48, 1.05],
    [0.62, 3.68, -0.9, 1.06],
    [-0.78, 3.52, -0.82, 0.98],
    [0.12, 4.78, 0.14, 1.04],
    [-0.35, 4.45, -0.32, 0.92],
  ];
  for (const [cx, cy, cz, r] of clusters) {
    const g = new THREE.IcosahedronGeometry(r, 1);
    g.scale(1.06, 0.84, 1.04);
    g.translate(cx, cy, cz);
    parts.push(g);
  }
  const merged = mergeNormalized(parts, false);

  // Bake ambient-occlusion & sunlit-tip vertex colors!
  const pos = merged.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const coreCol = new THREE.Color(0x285a32);
  const midCol = new THREE.Color(0x4b9449);
  const tipCol = new THREE.Color(0x88c456);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const distFromCenter = Math.hypot(px, py - 3.7, pz);
    const heightNorm = Math.max(0, Math.min(1, (py - 2.7) / 2.6));
    const radialNorm = Math.max(0, Math.min(1, (distFromCenter - 0.65) / 1.45));
    const sunMix = heightNorm * 0.68 + radialNorm * 0.32;
    if (sunMix < 0.5) {
      tmp.lerpColors(coreCol, midCol, sunMix * 2);
    } else {
      tmp.lerpColors(midCol, tipCol, (sunMix - 0.5) * 2);
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return merged;
}

function applyFoliageWindSway(
  mat: THREE.MeshStandardMaterial,
  timeUniform: { value: number },
): THREE.MeshStandardMaterial {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = timeUniform;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uWindTime;`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      float swayMask = clamp((position.y - 2.4) * 0.45, 0.0, 1.0);
      vec3 instOrigin = vec3(0.0);
      #ifdef USE_INSTANCING
        instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
      #endif
      float phase = uWindTime * 1.55 + instOrigin.x * 0.11 + instOrigin.z * 0.09;
      transformed.x += sin(phase) * 0.10 * swayMask;
      transformed.z += cos(phase * 0.85) * 0.075 * swayMask;`,
    );
  };
  mat.customProgramCacheKey = () => 'foliage-wind-sway-v2';
  return mat;
}

/** Curved cobra-head streetlamp with cast base collar. */
function createCobraStreetlampGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const collar = new THREE.CylinderGeometry(0.18, 0.28, 0.72, 10);
  collar.translate(0, 0.36, 0);
  parts.push(collar);

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.6, 0),
    new THREE.Vector3(0, 5.2, 0),
    new THREE.Vector3(0.28, 6.25, 0),
    new THREE.Vector3(1.15, 6.58, 0),
    new THREE.Vector3(2.2, 6.46, 0),
  ]);
  parts.push(new THREE.TubeGeometry(curve, 12, 0.082, 7, false));

  const hood = new THREE.BoxGeometry(0.76, 0.15, 0.38);
  hood.translate(2.38, 6.42, 0);
  parts.push(hood);
  return mergeNormalized(parts);
}

/** Solid concrete sidewalk block sitting strictly from y = 0.00 to y = SIDEWALK_TOP_Y (0.16) with beveled curb lip. */
function createBeveledSidewalkBlock(width: number, depth: number, height = SIDEWALK_TOP_Y): THREE.BufferGeometry {
  const bevel = 0.15;
  const shape = new THREE.Shape();
  const hw = width / 2 - bevel;
  const hd = depth / 2 - bevel;
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, height - 0.04),
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI / 2);
  geo.computeBoundingBox();
  if (geo.boundingBox) {
    const dy = height - geo.boundingBox.max.y;
    geo.translate(0, dy, 0);
  }
  const pos = geo.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getX(i) / 4.0;
    uv[i * 2 + 1] = pos.getZ(i) / 4.0;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}

/** Downtown 4-10 story reflective glass curtain-wall skyscraper with stone lobby podium & rooftop HVAC. */
function buildSkyscraper(config: {
  width: number;
  depth: number;
  height: number;
  facadeMat: THREE.Material;
  podiumMat: THREE.Material;
  trimMat: THREE.Material;
  accentColor: number;
  signTitle?: string;
  signSub?: string;
}): THREE.Group {
  const g = new THREE.Group();

  const podiumH = 4.4;
  const podium = new THREE.Mesh(
    new THREE.BoxGeometry(config.width + 0.5, podiumH, config.depth + 0.5),
    config.podiumMat,
  );
  podium.position.y = podiumH / 2;
  g.add(podium);

  const tower = new THREE.Mesh(
    new THREE.BoxGeometry(config.width, config.height, config.depth),
    config.facadeMat,
  );
  tower.position.y = config.height / 2;
  g.add(tower);

  const crownH = 2.4;
  const crown = new THREE.Mesh(
    new THREE.BoxGeometry(config.width * 0.78, crownH, config.depth * 0.78),
    config.facadeMat,
  );
  crown.position.y = config.height + crownH / 2;
  g.add(crown);

  const glowBand = new THREE.Mesh(
    new THREE.BoxGeometry(config.width + 0.2, 0.3, config.depth + 0.2),
    new THREE.MeshStandardMaterial({
      color: config.accentColor,
      emissive: config.accentColor,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    }),
  );
  glowBand.position.y = config.height - 0.35;
  g.add(glowBand);

  const hvac = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.4, 2.2), config.trimMat);
  hvac.position.set(config.width * 0.16, config.height + crownH + 0.7, -config.depth * 0.14);
  g.add(hvac);

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.16, 4.8, 8), config.trimMat);
  spire.position.set(0, config.height + crownH + 2.4, 0);
  g.add(spire);

  if (config.signTitle && config.signSub) {
    const tex = createSignTexture(config.signTitle, config.signSub, '#0f1c28', '#38d9e8');
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(Math.min(config.width * 0.72, 6.2), 1.35, 0.24),
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.3,
        roughness: 0.28,
      }),
    );
    sign.position.set(0, 4.65, config.depth / 2 + 0.38);
    g.add(sign);
  }

  setShadow(g, true, true);
  return g;
}

/** Commercial & Residential PBR brick/stucco building with recessed windows, awnings, balconies & iron railings. */
function buildDistrictBuilding(config: {
  width: number;
  depth: number;
  height: number;
  wallMat: THREE.Material;
  roofMat: THREE.Material;
  trimMat: THREE.Material;
  glassMat: THREE.Material;
  warmWinMat: THREE.Material;
  awningColors?: [string, string];
  signTitle?: string;
  signSub?: string;
  hasBalconies?: boolean;
}): THREE.Group {
  const g = new THREE.Group();

  const body = new THREE.Mesh(new THREE.BoxGeometry(config.width, config.height, config.depth), config.wallMat);
  body.position.y = config.height / 2;
  g.add(body);

  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(config.width + 0.22, 0.8, config.depth + 0.22),
    config.trimMat,
  );
  plinth.position.y = 0.4;
  g.add(plinth);

  const cornice = new THREE.Mesh(
    new THREE.BoxGeometry(config.width + 0.36, 0.38, config.depth + 0.36),
    config.trimMat,
  );
  cornice.position.y = config.height + 0.16;
  g.add(cornice);

  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(config.width - 0.3, 0.48, config.depth - 0.3),
    config.roofMat,
  );
  roof.position.y = config.height + 0.52;
  g.add(roof);

  // Rooftop HVAC box
  const hvac = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.85, 1.3), config.trimMat);
  hvac.position.set(-config.width * 0.18, config.height + 1.15, config.depth * 0.14);
  g.add(hvac);

  const floors = Math.max(2, Math.floor(config.height / 3.1));
  const cols = Math.max(2, Math.min(4, Math.floor(config.width / 2.9)));
  const winGeo = new THREE.BoxGeometry(1.18, 1.48, 0.12);
  const sillGeo = new THREE.BoxGeometry(1.38, 0.14, 0.22);

  for (let f = 1; f < floors; f++) {
    const wy = 1.65 + f * 2.95;
    if (wy > config.height - 1.1) continue;
    for (let c = 0; c < cols; c++) {
      const wx = -((cols - 1) * 2.45) / 2 + c * 2.45;
      const mat = (f + c) % 3 === 0 ? config.warmWinMat : config.glassMat;
      const wf = new THREE.Mesh(winGeo, mat);
      wf.position.set(wx, wy, config.depth / 2 + 0.04);
      g.add(wf);

      const sill = new THREE.Mesh(sillGeo, config.trimMat);
      sill.position.set(wx, wy - 0.78, config.depth / 2 + 0.09);
      g.add(sill);

      // Residential townhouse iron balcony railing
      if (config.hasBalconies && c % 2 === 0) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.45, 0.42), config.trimMat);
        rail.position.set(wx, wy - 0.56, config.depth / 2 + 0.28);
        g.add(rail);
      }

      const wb = wf.clone();
      wb.position.z = -config.depth / 2 - 0.04;
      g.add(wb);
    }
  }

  // Ground-floor recessed storefront glass
  const shopGlass = new THREE.Mesh(
    new THREE.BoxGeometry(config.width * 0.66, 2.3, 0.14),
    config.warmWinMat,
  );
  shopGlass.position.set(0, 1.6, config.depth / 2 + 0.04);
  g.add(shopGlass);

  if (config.awningColors) {
    const awningMat = new THREE.MeshStandardMaterial({
      map: createAwningStripeTexture(config.awningColors[0], config.awningColors[1]),
      roughness: 0.78,
    });
    const awning = new THREE.Mesh(new THREE.BoxGeometry(config.width * 0.76, 0.13, 1.6), awningMat);
    awning.position.set(0, 3.0, config.depth / 2 + 0.76);
    awning.rotation.x = 0.26;
    g.add(awning);
  }

  if (config.signTitle && config.signSub) {
    const tex = createSignTexture(config.signTitle, config.signSub, '#16222e', '#f29f05');
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(Math.min(config.width * 0.62, 4.6), 1.22, 0.2),
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.24,
        roughness: 0.34,
      }),
    );
    sign.position.set(0, 3.85, config.depth / 2 + 0.16);
    g.add(sign);
  }

  setShadow(g, true, true);
  return g;
}

/**
 * Builds the non-overlapping 4x4 city grid (54m pitch, zero building overlap, zero z-fighting),
 * paired PBR materials, organic vertex-colored wind-swaying trees, detailed street furniture,
 * 8-bay Impound Yard (4 pre-occupied!), and Walkable Impound Office with framed wall posters,
 * permanent staff NPC, arriving customer NPC, physical Cash Box, and Hinged Brass-Lock Staff Door!
 */
export function buildOpenCityNeighborhood(): OpenCityWorldRig {
  const group = new THREE.Group();
  const collision = new SpatialCollisionWorld();
  const dummy = new THREE.Object3D();
  const windTimeUniform = { value: 0 };

  const roadAxes = CITY_ROAD_AXES;
  const roadW = CITY_ROAD_WIDTH;
  const blockCenters1D = [-81, -27, 27, 81];

  // =========================================================================
  // 1. WORLD GROUND APRON (strictly WORLD_GROUND_Y = -0.25)
  // =========================================================================
  const terrain = new THREE.Mesh(
    new THREE.CircleGeometry(380, 64),
    new THREE.MeshStandardMaterial({ color: 0x56895a, roughness: 0.94, metalness: 0.02 }),
  );
  terrain.rotation.x = -Math.PI / 2;
  terrain.position.y = WORLD_GROUND_Y;
  terrain.receiveShadow = true;
  group.add(terrain);

  // Scenic horizon hills beyond outer avenues
  const hillMat = new THREE.MeshStandardMaterial({ color: 0x457554, roughness: 0.92 });
  const hillSpecs: Array<[number, number, number, number]> = [
    [-205, -190, 74, 34],
    [205, -195, 82, 38],
    [-210, 185, 72, 32],
    [208, 190, 78, 36],
    [0, -225, 96, 40],
    [0, 225, 92, 34],
    [-228, 0, 82, 32],
    [228, 0, 82, 36],
  ];
  for (const [hx, hz, hr, hh] of hillSpecs) {
    const hill = new THREE.Mesh(new THREE.ConeGeometry(hr, hh, 8), hillMat);
    hill.position.set(hx, hh * 0.42 + WORLD_GROUND_Y, hz);
    group.add(hill);
  }

  // =========================================================================
  // 2. NON-OVERLAPPING ASPHALT ROAD QUADS (strictly ROAD_ASPHALT_Y = 0.00!)
  // =========================================================================
  const asphaltNS = createAsphaltPbrSet(1, 3);
  const asphaltEW = createAsphaltPbrSet(3, 1);
  const asphaltInter = createAsphaltPbrSet(1, 1);

  const roadNSMat = new THREE.MeshStandardMaterial({
    map: asphaltNS.map,
    roughnessMap: asphaltNS.roughnessMap,
    bumpMap: asphaltNS.bumpMap,
    bumpScale: 0.022,
    roughness: 1.0,
    metalness: 0.06,
    envMapIntensity: 0.95,
  });
  const roadEWMat = new THREE.MeshStandardMaterial({
    map: asphaltEW.map,
    roughnessMap: asphaltEW.roughnessMap,
    bumpMap: asphaltEW.bumpMap,
    bumpScale: 0.022,
    roughness: 1.0,
    metalness: 0.06,
    envMapIntensity: 0.95,
  });
  const roadInterMat = new THREE.MeshStandardMaterial({
    map: asphaltInter.map,
    roughnessMap: asphaltInter.roughnessMap,
    bumpMap: asphaltInter.bumpMap,
    bumpScale: 0.018,
    roughness: 1.0,
    metalness: 0.06,
    envMapIntensity: 0.95,
  });

  // 25 separate 14m x 14m intersection squares
  const interGeo = new THREE.PlaneGeometry(roadW, roadW);
  interGeo.rotateX(-Math.PI / 2);
  for (const ix of roadAxes) {
    for (const iz of roadAxes) {
      const m = new THREE.Mesh(interGeo, roadInterMat);
      m.position.set(ix, ROAD_ASPHALT_Y, iz);
      m.receiveShadow = true;
      group.add(m);
    }
  }

  // 20 NS & 20 EW straight 40m x 14m road segments (zero overlap with intersections!)
  const nsSegGeo = new THREE.PlaneGeometry(roadW, CITY_BLOCK_SIZE);
  nsSegGeo.rotateX(-Math.PI / 2);
  const ewSegGeo = new THREE.PlaneGeometry(CITY_BLOCK_SIZE, roadW);
  ewSegGeo.rotateX(-Math.PI / 2);

  for (const rx of roadAxes) {
    for (const bz of blockCenters1D) {
      const seg = new THREE.Mesh(nsSegGeo, roadNSMat);
      seg.position.set(rx, ROAD_ASPHALT_Y, bz);
      seg.receiveShadow = true;
      group.add(seg);
    }
  }
  for (const rz of roadAxes) {
    for (const bx of blockCenters1D) {
      const seg = new THREE.Mesh(ewSegGeo, roadEWMat);
      seg.position.set(bx, ROAD_ASPHALT_Y, rz);
      seg.receiveShadow = true;
      group.add(seg);
    }
  }

  // =========================================================================
  // 3. ZERO-FLICKER ROAD MARKINGS (ROAD_MARKINGS_Y = 0.038 + polygonOffset -4)
  // =========================================================================
  const yellowMarkingMat = new THREE.MeshStandardMaterial({
    color: 0xf4be37,
    roughness: 0.62,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    depthWrite: false,
  });
  const whiteMarkingMat = new THREE.MeshStandardMaterial({
    color: 0xf2eee4,
    roughness: 0.64,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    depthWrite: false,
  });

  // Double-yellow centerlines along all 40 straight segments (leaves intersection boxes crisp!)
  const doubleLineCoords: Array<[number, number, number]> = [];
  for (const axis of roadAxes) {
    for (const segCenter of blockCenters1D) {
      doubleLineCoords.push([axis - 0.18, segCenter, 0]);
      doubleLineCoords.push([axis + 0.18, segCenter, 0]);
      doubleLineCoords.push([segCenter, axis - 0.18, Math.PI / 2]);
      doubleLineCoords.push([segCenter, axis + 0.18, Math.PI / 2]);
    }
  }
  const centerLineGeo = new THREE.PlaneGeometry(0.14, CITY_BLOCK_SIZE - 8.2);
  centerLineGeo.rotateX(-Math.PI / 2);
  const centerLineInst = new THREE.InstancedMesh(centerLineGeo, yellowMarkingMat, doubleLineCoords.length);
  doubleLineCoords.forEach(([x, z, rotY], i) => {
    dummy.position.set(x, ROAD_MARKINGS_Y, z);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    centerLineInst.setMatrixAt(i, dummy.matrix);
  });
  centerLineInst.receiveShadow = true;
  group.add(centerLineInst);

  // Zebra crosswalk bars + stop bars at all 25 intersections
  const crosswalkCoords: Array<[number, number, number]> = [];
  const stopBarCoords: Array<[number, number, number]> = [];
  for (const ix of roadAxes) {
    for (const iz of roadAxes) {
      for (let s = -4.8; s <= 4.9; s += 1.6) {
        if (iz > roadAxes[0]) crosswalkCoords.push([ix + s, iz - 8.4, 0]);
        if (iz < roadAxes[roadAxes.length - 1]) crosswalkCoords.push([ix + s, iz + 8.4, 0]);
        if (ix > roadAxes[0]) crosswalkCoords.push([ix - 8.4, iz + s, Math.PI / 2]);
        if (ix < roadAxes[roadAxes.length - 1]) crosswalkCoords.push([ix + 8.4, iz + s, Math.PI / 2]);
      }
      if (iz > roadAxes[0]) stopBarCoords.push([ix - 3.5, iz - 10.4, 0]);
      if (iz < roadAxes[roadAxes.length - 1]) stopBarCoords.push([ix + 3.5, iz + 10.4, 0]);
      if (ix > roadAxes[0]) stopBarCoords.push([ix - 10.4, iz + 3.5, Math.PI / 2]);
      if (ix < roadAxes[roadAxes.length - 1]) stopBarCoords.push([ix + 10.4, iz - 3.5, Math.PI / 2]);
    }
  }
  const cwGeo = new THREE.PlaneGeometry(0.66, 2.5);
  cwGeo.rotateX(-Math.PI / 2);
  const cwInst = new THREE.InstancedMesh(cwGeo, whiteMarkingMat, crosswalkCoords.length);
  crosswalkCoords.forEach(([x, z, rotY], i) => {
    dummy.position.set(x, ROAD_MARKINGS_Y, z);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    cwInst.setMatrixAt(i, dummy.matrix);
  });
  cwInst.receiveShadow = true;
  group.add(cwInst);

  const stopGeo = new THREE.PlaneGeometry(5.8, 0.45);
  stopGeo.rotateX(-Math.PI / 2);
  const stopInst = new THREE.InstancedMesh(stopGeo, whiteMarkingMat, stopBarCoords.length);
  stopBarCoords.forEach(([x, z, rotY], i) => {
    dummy.position.set(x, ROAD_MARKINGS_Y, z);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    stopInst.setMatrixAt(i, dummy.matrix);
  });
  stopInst.receiveShadow = true;
  group.add(stopInst);

  // =========================================================================
  // 4. RAISED CONCRETE SIDEWALKS (strictly 0.00 -> SIDEWALK_TOP_Y = 0.16!)
  // =========================================================================
  const sidewalkPbr = createSidewalkPbrSet(1, 1);
  const sidewalkMat = new THREE.MeshStandardMaterial({
    map: sidewalkPbr.map,
    roughnessMap: sidewalkPbr.roughnessMap,
    bumpMap: sidewalkPbr.bumpMap,
    bumpScale: 0.025,
    roughness: 1.0,
    metalness: 0.02,
  });

  const blockSidewalkGeo = createBeveledSidewalkBlock(CITY_BLOCK_SIZE, CITY_BLOCK_SIZE, SIDEWALK_TOP_Y);

  // Impound Yard occupies full block (+27, -27) at IMPOUND_LOT_Y = 0.02 (zero overlap with sidewalk!)
  for (const bx of blockCenters1D) {
    for (const bz of blockCenters1D) {
      if (bx === 27 && bz === -27) continue;
      const pad = new THREE.Mesh(blockSidewalkGeo, sidewalkMat);
      pad.position.set(bx, 0, bz);
      pad.receiveShadow = true;
      group.add(pad);
    }
  }

  // Outer perimeter promenade sidewalks
  const outerNSGeo = createBeveledSidewalkBlock(8, 246, SIDEWALK_TOP_Y);
  const outerEWGeo = createBeveledSidewalkBlock(230, 8, SIDEWALK_TOP_Y);
  for (const sign of [-1, 1]) {
    const nsWalk = new THREE.Mesh(outerNSGeo, sidewalkMat);
    nsWalk.position.set(sign * 119, 0, 0);
    nsWalk.receiveShadow = true;
    group.add(nsWalk);

    const ewWalk = new THREE.Mesh(outerEWGeo, sidewalkMat);
    ewWalk.position.set(0, 0, sign * 119);
    ewWalk.receiveShadow = true;
    group.add(ewWalk);
  }

  // =========================================================================
  // 5. IMPOUND / CAR DUMP DISTRICT — FULL BLOCK (+27, -27) (x: +7..+47, z: -47..-7)
  // =========================================================================
  const lotPbr = createImpoundLotPbrSet();
  const lotPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(CITY_BLOCK_SIZE, CITY_BLOCK_SIZE),
    new THREE.MeshStandardMaterial({
      map: lotPbr.map,
      roughnessMap: lotPbr.roughnessMap,
      bumpMap: lotPbr.bumpMap,
      bumpScale: 0.024,
      roughness: 1.0,
      metalness: 0.04,
    }),
  );
  lotPlane.rotation.x = -Math.PI / 2;
  lotPlane.position.set(27, IMPOUND_LOT_Y, -27);
  lotPlane.receiveShadow = true;
  group.add(lotPlane);

  // 8 Pre-Painted Angled Impound Storage Bays (6 along North wall + 2 along West-North wall)
  // 4 bays start ALREADY OCCUPIED with glossy realistic cars so the yard feels immediately alive!
  const impoundBays: ImpoundBaySlot[] = [
    { x: 11.8, z: -41.6, rotY: 0.22, preOccupied: { style: 'sedan', color: 0x355c82, label: 'Impounded Sedan' } },
    { x: 17.4, z: -41.6, rotY: 0.22, preOccupied: { style: 'coupe', color: 0xc2382c, label: 'Impounded Coupe' } },
    { x: 23.0, z: -41.6, rotY: 0.22, preOccupied: { style: 'suv', color: 0x366e54, label: 'Impounded SUV' } },
    { x: 28.6, z: -41.6, rotY: 0.22, preOccupied: { style: 'hatchback', color: 0xd99626, label: 'Impounded Hatch' } },
    { x: 34.2, z: -41.6, rotY: 0.22 },
    { x: 39.8, z: -41.6, rotY: 0.22 },
    { x: 11.4, z: -34.2, rotY: Math.PI / 2 - 0.22 },
    { x: 11.4, z: -28.6, rotY: Math.PI / 2 - 0.22 },
  ];

  // Painted yellow bay stripes at IMPOUND_MARKINGS_Y = 0.055 (polygonOffset -4!)
  const bayLineGeo = new THREE.PlaneGeometry(0.18, 5.2);
  bayLineGeo.rotateX(-Math.PI / 2);
  const bayLinePositions: Array<[number, number, number]> = [];
  for (const b of impoundBays) {
    const cos = Math.cos(b.rotY);
    const sin = Math.sin(b.rotY);
    bayLinePositions.push([b.x - cos * 1.95, b.z + sin * 1.95, b.rotY]);
    bayLinePositions.push([b.x + cos * 1.95, b.z - sin * 1.95, b.rotY]);
  }
  const bayLineInst = new THREE.InstancedMesh(bayLineGeo, yellowMarkingMat, bayLinePositions.length);
  bayLinePositions.forEach(([x, z, rotY], i) => {
    dummy.position.set(x, IMPOUND_MARKINGS_Y, z);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    bayLineInst.setMatrixAt(i, dummy.matrix);
  });
  group.add(bayLineInst);

  // Place the 4 pre-occupied impounded cars solidly inside bays 0..3!
  for (const bay of impoundBays) {
    if (!bay.preOccupied) continue;
    const car = buildStylizedVehicle({
      style: bay.preOccupied.style,
      color: bay.preOccupied.color,
      label: bay.preOccupied.label,
      hazardLights: false,
    });
    car.root.position.set(bay.x, IMPOUND_LOT_Y, bay.z);
    car.root.rotation.y = bay.rotY;
    group.add(car.root);
    collision.addCircle(bay.x, bay.z, 1.55);
  }

  // Glowing Car Dump Drop-Off Bay at (19.0, IMPOUND_MARKINGS_Y, -18.5)
  const dropOffCenter = new THREE.Vector3(19.0, IMPOUND_MARKINGS_Y, -18.5);
  const dropOffPad = new THREE.Mesh(
    new THREE.PlaneGeometry(8.8, 10.2),
    new THREE.MeshStandardMaterial({
      map: createDropOffPadTexture(),
      emissive: new THREE.Color(0x3ad67a),
      emissiveIntensity: 0.16,
      roughness: 0.48,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      depthWrite: false,
    }),
  );
  dropOffPad.rotation.x = -Math.PI / 2;
  dropOffPad.position.copy(dropOffCenter);
  dropOffPad.receiveShadow = true;
  group.add(dropOffPad);

  const dropRingMat = new THREE.MeshBasicMaterial({
    color: 0xffbe3b,
    transparent: true,
    opacity: 0.65,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const dropRing = new THREE.Mesh(new THREE.RingGeometry(4.6, 5.05, 36), dropRingMat);
  dropRing.rotation.x = -Math.PI / 2;
  dropRing.position.set(dropOffCenter.x, IMPOUND_MARKINGS_Y + 0.015, dropOffCenter.z);
  group.add(dropRing);

  const dropBeamMat = new THREE.MeshBasicMaterial({
    color: 0x48e08a,
    transparent: true,
    opacity: 0.11,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const dropBeam = new THREE.Mesh(new THREE.CylinderGeometry(4.0, 4.5, 8.8, 24, 1, true), dropBeamMat);
  dropBeam.position.set(dropOffCenter.x, 4.45, dropOffCenter.z);
  group.add(dropBeam);

  // Overhead Steel Gantry & Sliding Gate over South Entrance (x: 12.2 .. 25.8, z = -7.8)
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x223242, roughness: 0.42, metalness: 0.7 });
  for (const gx of [12.2, 25.8]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.66, 6.2, 0.66), steelMat);
    pillar.position.set(gx, 3.12, -7.8);
    pillar.castShadow = true;
    group.add(pillar);
    collision.addBox(gx, -7.8, 0.7, 0.7, 0.12);
  }
  const gantryBeam = new THREE.Mesh(new THREE.BoxGeometry(14.3, 0.58, 0.68), steelMat);
  gantryBeam.position.set(19.0, 6.08, -7.8);
  gantryBeam.castShadow = true;
  group.add(gantryBeam);

  const yardSignTex = createSignTexture('HOOKLINE CAR DUMP', 'IMPOUND & DROP-OFF BAY', '#14202c', '#f29f05');
  const yardSign = new THREE.Mesh(
    new THREE.BoxGeometry(8.8, 2.2, 0.28),
    new THREE.MeshStandardMaterial({
      map: yardSignTex,
      emissiveMap: yardSignTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.26,
      roughness: 0.28,
    }),
  );
  yardSign.position.set(19.0, 7.62, -7.66);
  group.add(yardSign);

  // Retracted sliding gate leaf on west side of entrance
  const slidingGate = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.2, 0.16), steelMat);
  slidingGate.position.set(9.8, 1.14, -7.8);
  slidingGate.castShadow = true;
  group.add(slidingGate);
  collision.addBox(9.8, -7.8, 3.8, 0.36, 0.1);

  // Overhead Floodlight Towers
  const floodLampMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e2,
    emissive: 0xffe6a3,
    emissiveIntensity: 2.4,
    roughness: 0.14,
  });
  for (const [fx, fz] of [
    [8.8, -45.5],
    [45.5, -45.5],
  ]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.21, 10.2, 8), steelMat);
    pole.position.set(fx, 5.12, fz);
    pole.castShadow = true;
    group.add(pole);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.34, 0.42), floodLampMat);
    bar.position.set(fx, 10.25, fz + 0.28);
    group.add(bar);
    collision.addCircle(fx, fz, 0.34);
  }

  // Chain-link Perimeter Fence (solid colliders leaving South & West drive-in openings wide open!)
  const fenceMeshMat = new THREE.MeshStandardMaterial({
    color: 0x8ea4b5,
    roughness: 0.48,
    metalness: 0.68,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
  });
  const fencePosts: Array<[number, number]> = [];
  for (let fx = 7.8; fx <= 46.2; fx += 3.84) fencePosts.push([fx, -46.2]); // North
  for (let fz = -42.4; fz <= -7.8; fz += 3.84) fencePosts.push([46.2, fz]); // East
  for (let fz = -42.4; fz <= -26.0; fz += 3.84) fencePosts.push([7.8, fz]); // West-North
  fencePosts.push([7.8, -10.8], [7.8, -7.8]);
  for (let fx = 27.2; fx <= 46.2; fx += 3.8) fencePosts.push([fx, -7.8]); // South-East

  const fencePostInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.08, 0.08, 2.55, 8),
    steelMat,
    fencePosts.length,
  );
  fencePosts.forEach(([fx, fz], i) => {
    dummy.position.set(fx, 1.3, fz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    fencePostInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(fx, fz, 0.16);
  });
  fencePostInst.castShadow = true;
  group.add(fencePostInst);

  const addFenceRun = (cx: number, cz: number, len: number, rotY: number) => {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(len, 2.35), fenceMeshMat);
    panel.position.set(cx, 1.25, cz);
    panel.rotation.y = rotY;
    group.add(panel);
    if (Math.abs(rotY) < 0.1) collision.addBox(cx, cz, len, 0.36, 0.1);
    else collision.addBox(cx, cz, 0.36, len, 0.1);
  };
  addFenceRun(27.0, -46.2, 38.4, 0);
  addFenceRun(46.2, -27.0, 38.4, Math.PI / 2);
  addFenceRun(7.8, -36.1, 20.2, Math.PI / 2);
  addFenceRun(36.7, -7.8, 19.0, 0);

  // =========================================================================
  // 6. WALK-IN DECORATED IMPOUND OFFICE + WALL POSTERS + LOCKED BRASS-KEY STAFF DOOR
  // =========================================================================
  const officeMinX = 33.4;
  const officeMaxX = 44.8;
  const officeMinZ = -26.4;
  const officeMaxZ = -13.6;
  const wallH = 4.2;
  const wallT = 0.34;

  const officeGroup = new THREE.Group();
  group.add(officeGroup);

  const officeCladPbr = createCorrugatedSteelPbrSet('#d9d2c4');
  const officeExtMat = new THREE.MeshStandardMaterial({
    map: officeCladPbr.map,
    roughnessMap: officeCladPbr.roughnessMap,
    bumpMap: officeCladPbr.bumpMap,
    bumpScale: 0.025,
    roughness: 1.0,
    metalness: 0.08,
  });
  const officeTilePbr = createOfficeTilePbrSet(6, 6);
  const woodPbr = createWoodPbrSet('#7b5233');
  const woodMat = new THREE.MeshStandardMaterial({
    map: woodPbr.map,
    roughnessMap: woodPbr.roughnessMap,
    bumpMap: woodPbr.bumpMap,
    bumpScale: 0.02,
    roughness: 1.0,
    metalness: 0.04,
  });
  const metalDeskMat = new THREE.MeshStandardMaterial({ color: 0x354452, roughness: 0.36, metalness: 0.66 });
  const brassMat = new THREE.MeshPhysicalMaterial({
    color: 0xe3b448,
    roughness: 0.22,
    metalness: 0.94,
    clearcoat: 0.4,
    envMapIntensity: 1.6,
  });
  const securityGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0xc2e6f5,
    roughness: 0.05,
    metalness: 0.08,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  });

  // Scuffed ceramic tile floor sitting cleanly at OFFICE_FLOOR_Y = 0.04
  const officeFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(officeMaxX - officeMinX - 0.1, officeMaxZ - officeMinZ - 0.1),
    new THREE.MeshStandardMaterial({
      map: officeTilePbr.map,
      roughnessMap: officeTilePbr.roughnessMap,
      bumpMap: officeTilePbr.bumpMap,
      bumpScale: 0.022,
      roughness: 1.0,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    }),
  );
  officeFloor.rotation.x = -Math.PI / 2;
  officeFloor.position.set((officeMinX + officeMaxX) / 2, OFFICE_FLOOR_Y, (officeMinZ + officeMaxZ) / 2);
  officeFloor.receiveShadow = true;
  officeGroup.add(officeFloor);

  const addOfficeWall = (cx: number, cz: number, w: number, d: number, h = wallH, yBase = IMPOUND_LOT_Y) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), officeExtMat);
    mesh.position.set(cx, yBase + h / 2, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    officeGroup.add(mesh);
    if (yBase < 1.2) collision.addBox(cx, cz, w, d, 0.05);
  };

  // North, East, South solid walls
  addOfficeWall(39.1, officeMinZ, 11.4, wallT);
  addOfficeWall(officeMaxX, -20.0, wallT, 12.8);
  addOfficeWall(39.1, officeMaxZ, 11.4, wallT);

  // West wall split cleanly around the 2.2m open glass-and-frame front entrance (z = -21.6 .. -19.4)
  addOfficeWall(officeMinX, -24.0, wallT, 4.8);
  addOfficeWall(officeMinX, -16.5, wallT, 5.8);
  addOfficeWall(officeMinX, -20.5, wallT, 2.2, 1.4, 2.82); // overhead transom

  // Aluminum glass-and-frame front entrance door swung open cleanly against interior north jamb!
  for (const dz of [-21.6, -19.4]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.82, 0.14), steelMat);
    jamb.position.set(officeMinX, 1.43, dz);
    officeGroup.add(jamb);
  }
  const openFrontDoor = new THREE.Group();
  openFrontDoor.position.set(officeMinX + 0.18, 0.04, -21.52);
  openFrontDoor.rotation.y = Math.PI * 0.42; // propped invitingly open!
  const fdFrame = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.45, 1.55), steelMat);
  fdFrame.position.set(0, 1.22, 0.78);
  openFrontDoor.add(fdFrame);
  const fdGlass = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.05, 1.25), securityGlassMat);
  fdGlass.position.set(0, 1.28, 0.78);
  openFrontDoor.add(fdGlass);
  officeGroup.add(openFrontDoor);

  // Striped entrance awning & glowing IMPOUND OFFICE sign
  const officeAwning = new THREE.Mesh(
    new THREE.BoxGeometry(2.0, 0.13, 4.6),
    new THREE.MeshStandardMaterial({
      map: createAwningStripeTexture('#f29f05', '#1d2b38'),
      roughness: 0.74,
    }),
  );
  officeAwning.position.set(officeMinX - 0.95, 3.25, -20.5);
  officeAwning.rotation.z = 0.24;
  officeAwning.castShadow = true;
  officeGroup.add(officeAwning);

  const officeSignTex = createSignTexture('IMPOUND OFFICE', 'WALK-IN COUNTER & PAYOUTS', '#14202c', '#38d9e8');
  const officeSign = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 1.12, 5.0),
    new THREE.MeshStandardMaterial({
      map: officeSignTex,
      emissiveMap: officeSignTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.28,
      roughness: 0.3,
    }),
  );
  officeSign.position.set(officeMinX - 0.2, 4.82, -20.5);
  officeGroup.add(officeSign);

  // Roof + Warm Pendant Ceiling Lights + Interior PointLight
  const officeRoof = new THREE.Mesh(new THREE.BoxGeometry(12.6, 0.4, 13.8), steelMat);
  officeRoof.position.set(39.1, 4.4, -20.0);
  officeRoof.castShadow = true;
  officeRoof.receiveShadow = true;
  officeGroup.add(officeRoof);

  const pendantLampMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e6,
    emissive: 0xffe4aa,
    emissiveIntensity: 2.2,
    roughness: 0.18,
  });
  for (const [lx, lz] of [
    [36.4, -20.0],
    [41.8, -20.0],
  ]) {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.65, 6), steelMat);
    stem.position.set(lx, 3.9, lz);
    officeGroup.add(stem);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.28, 12), steelMat);
    shade.position.set(lx, 3.55, lz);
    officeGroup.add(shade);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), pendantLampMat);
    bulb.position.set(lx, 3.4, lz);
    officeGroup.add(bulb);
  }
  const interiorLight = new THREE.PointLight(0xffebc4, 2.8, 17, 1.5);
  interiorLight.position.set(39.2, 3.3, -20.0);
  officeGroup.add(interiorLight);

  // --- WOOD & STEEL SERVICE COUNTER + GLASS SECURITY PARTITION ---
  // Runs z = -26.2 .. -17.0 along x = 39.2
  const counterBase = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.04, 9.2), woodMat);
  counterBase.position.set(39.2, 0.56, -21.6);
  counterBase.castShadow = true;
  counterBase.receiveShadow = true;
  officeGroup.add(counterBase);
  collision.addBox(39.2, -21.6, 0.92, 9.2, 0.05);

  const counterTop = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.09, 9.4), metalDeskMat);
  counterTop.position.set(39.2, 1.12, -21.6);
  counterTop.receiveShadow = true;
  officeGroup.add(counterTop);

  // Glass partition atop counter (z = -25.4 .. -17.6) with speaking grille
  const secGlass = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.48, 7.6), securityGlassMat);
  secGlass.position.set(38.95, 1.9, -21.5);
  officeGroup.add(secGlass);
  for (const pz of [-25.3, -21.5, -17.7]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 1.52, 8), metalDeskMat);
    post.position.set(38.95, 1.9, pz);
    officeGroup.add(post);
  }
  const speakerRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.16, 0.1, 14),
    new THREE.MeshStandardMaterial({ color: 0xd0dae4, roughness: 0.22, metalness: 0.88 }),
  );
  speakerRing.rotation.z = Math.PI / 2;
  speakerRing.position.set(38.95, 1.76, -20.5);
  officeGroup.add(speakerRing);

  // --- INTERACTIVE HINGED STAFF DOOR WITH BRASS LOCK CYLINDER & KEY-TURN MECHANIC ---
  // Partition wall stub between Staff Door (z = -17.0 .. -15.2) and South Wall (z = -13.6)
  addOfficeWall(39.2, -14.4, 0.34, 1.6, 2.8, IMPOUND_LOT_Y);
  // Overhead transom above the staff door so the separation feels real and architectural!
  addOfficeWall(39.2, -16.1, 0.34, 1.8, 1.4, 2.82);

  // Hinged Door Pivot anchored at south counter end (x = 39.2, z = -17.0)
  const staffDoorPivot = new THREE.Group();
  staffDoorPivot.position.set(39.2, OFFICE_FLOOR_Y, -17.0);
  officeGroup.add(staffDoorPivot);

  const doorWidth = 1.72;
  const doorHeight = 2.48;
  const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(0.11, doorHeight, doorWidth), woodMat);
  doorLeaf.position.set(0, doorHeight / 2, doorWidth / 2);
  doorLeaf.castShadow = true;
  doorLeaf.receiveShadow = true;
  staffDoorPivot.add(doorLeaf);

  // "STAFF ONLY" metallic plaque on lobby side of door
  const staffSignTex = createSignTexture('STAFF ONLY', 'KEY REQUIRED', '#182430', '#f29f05');
  const staffPlaque = new THREE.Mesh(
    new THREE.PlaneGeometry(0.76, 0.28),
    new THREE.MeshStandardMaterial({ map: staffSignTex, roughness: 0.38 }),
  );
  staffPlaque.position.set(-0.062, 1.62, doorWidth * 0.5);
  staffPlaque.rotation.y = -Math.PI / 2;
  staffDoorPivot.add(staffPlaque);

  // Detailed Brass Lock Escutcheon, Keyhole Cylinder, Lever Handle & Deadbolt on BOTH sides of door!
  const lockLocalZ = doorWidth - 0.24; // z = -15.52 in world when closed
  const lockLocalY = 1.08;

  for (const side of [-1, 1]) {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.24, 0.085), brassMat);
    plate.position.set(side * 0.062, lockLocalY, lockLocalZ);
    staffDoorPivot.add(plate);

    // Brass keyhole cylinder
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.036, 14), brassMat);
    cyl.rotation.z = Math.PI / 2;
    cyl.position.set(side * 0.074, lockLocalY + 0.045, lockLocalZ);
    staffDoorPivot.add(cyl);

    // Vertical dark keyhole slot
    const slot = new THREE.Mesh(
      new THREE.BoxGeometry(0.01, 0.026, 0.008),
      new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.9 }),
    );
    slot.position.set(side * 0.094, lockLocalY + 0.045, lockLocalZ);
    staffDoorPivot.add(slot);

    // Brass door lever handle
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.026, 0.14), brassMat);
    lever.position.set(side * 0.085, lockLocalY - 0.05, lockLocalZ - 0.04);
    staffDoorPivot.add(lever);
  }

  // Sliding Brass Deadbolt protruding from door latch edge
  const deadboltMesh = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.042, 0.12), brassMat);
  deadboltMesh.position.set(0, lockLocalY + 0.045, doorWidth + 0.02);
  staffDoorPivot.add(deadboltMesh);

  // Interactive 3D Brass Office Key (inserted & rotated cleanly during Close-Up Key-Turn Mechanic!)
  const staffKeyPivot = new THREE.Group();
  staffKeyPivot.position.set(-0.09, lockLocalY + 0.045, lockLocalZ);
  staffKeyPivot.visible = false;
  staffDoorPivot.add(staffKeyPivot);

  const keyShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.09, 8), brassMat);
  keyShaft.rotation.z = Math.PI / 2;
  keyShaft.position.x = -0.045;
  staffKeyPivot.add(keyShaft);

  const keyBow = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.008, 8, 16), brassMat);
  keyBow.rotation.y = Math.PI / 2;
  keyBow.position.x = -0.105;
  staffKeyPivot.add(keyBow);

  // Register solid toggleable collider for the Staff Door (starts LOCKED & CLOSED!)
  collision.addBox(39.2, -16.14, 0.28, 1.72, 0.06, 'staff_door');
  let staffDoorLocked = true;
  let staffDoorCurrentYaw = 0;

  const staffDoorPos = new THREE.Vector3(39.2, 0.04, -16.1);
  const staffDoorLockPos = new THREE.Vector3(39.2, OFFICE_FLOOR_Y + lockLocalY + 0.045, -17.0 + lockLocalZ);

  const setStaffDoorLocked = (locked: boolean) => {
    staffDoorLocked = locked;
    collision.setBoxEnabled('staff_door', locked);
  };

  const setStaffKeyVisual = (inserted: boolean, turnAngleRad: number, fromStaffSide: boolean) => {
    staffKeyPivot.visible = inserted;
    staffKeyPivot.position.x = fromStaffSide ? 0.09 : -0.09;
    staffKeyPivot.scale.x = fromStaffSide ? -1 : 1;
    staffKeyPivot.rotation.x = turnAngleRad;
  };

  // --- 3 CRISP FRAMED WALL POSTERS (CanvasTexture!) ---
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e2832, roughness: 0.48, metalness: 0.35 });
  const addFramedPoster = (
    tex: THREE.CanvasTexture,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    rotY: number,
  ) => {
    const pg = new THREE.Group();
    pg.position.set(x, y, z);
    pg.rotation.y = rotY;
    pg.add(new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, h + 0.14, 0.06), frameMat));
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 }),
    );
    face.position.z = 0.036;
    pg.add(face);
    officeGroup.add(pg);
  };

  // Poster 1: "NO PARKING — TOW-AWAY ZONE" on South lobby wall
  addFramedPoster(createNoParkingPosterTexture(), 36.4, 2.05, officeMaxZ - 0.22, 1.35, 1.68, Math.PI);
  // Poster 2: "IMPOUND FEE SCHEDULE & RULES" on North lobby wall
  addFramedPoster(createFeeSchedulePosterTexture(), 36.4, 2.05, officeMinZ + 0.22, 1.35, 1.68, 0);
  // Poster 3: "CITY DISTRICT MAP" on East staff wall behind desk
  addFramedPoster(createCityDistrictMapPosterTexture(), officeMaxX - 0.22, 2.15, -20.0, 2.05, 1.65, -Math.PI / 2);

  // --- DUAL MONITORS, CASH BOX, CHAIR, CABINETS, KEY PEGBOARD, MUG, PLANT ---
  const monitorTex = createDispatchMonitorTexture();
  const monitorMat = new THREE.MeshStandardMaterial({
    map: monitorTex,
    emissiveMap: monitorTex,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.72,
    roughness: 0.2,
  });
  for (const mz of [-22.6, -21.72]) {
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.22, 0.18), metalDeskMat);
    stand.position.set(39.42, 1.26, mz);
    officeGroup.add(stand);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.46, 0.74), metalDeskMat);
    frame.position.set(39.42, 1.54, mz);
    frame.rotation.y = mz < -22 ? -0.18 : 0.18;
    officeGroup.add(frame);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.39), monitorMat);
    screen.position.set(39.46, 1.54, mz);
    screen.rotation.y = Math.PI / 2 + (mz < -22 ? -0.18 : 0.18);
    officeGroup.add(screen);
  }

  const mug = new THREE.Mesh(
    new THREE.CylinderGeometry(0.052, 0.048, 0.12, 10),
    new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.35 }),
  );
  mug.position.set(39.52, 1.22, -20.8);
  officeGroup.add(mug);

  const clipboard = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.024, 0.34), woodMat);
  clipboard.position.set(39.4, 1.18, -20.2);
  clipboard.rotation.y = 0.22;
  officeGroup.add(clipboard);

  // Physical Detailed Cash Box / Register on the counter (x = 39.32, z = -18.4)
  const cashBoxPos = new THREE.Vector3(39.32, 1.17, -18.4);
  const cashBoxGroup = new THREE.Group();
  cashBoxGroup.position.copy(cashBoxPos);
  officeGroup.add(cashBoxGroup);

  const registerBase = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.17, 0.54), steelMat);
  registerBase.position.y = 0.085;
  cashBoxGroup.add(registerBase);

  const registerUpper = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.22, 0.46), metalDeskMat);
  registerUpper.position.set(-0.04, 0.26, 0);
  cashBoxGroup.add(registerUpper);

  const registerDisplay = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.12, 0.32),
    new THREE.MeshStandardMaterial({
      color: 0x48e08a,
      emissive: 0x3ad67a,
      emissiveIntensity: 1.6,
      roughness: 0.2,
    }),
  );
  registerDisplay.position.set(-0.18, 0.44, 0);
  cashBoxGroup.add(registerDisplay);

  const cashDrawerGroup = new THREE.Group();
  cashDrawerGroup.position.set(0.06, 0.08, 0);
  cashBoxGroup.add(cashDrawerGroup);
  cashDrawerGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.1, 0.44), metalDeskMat));
  const billMat = new THREE.MeshStandardMaterial({ color: 0x45b868, emissive: 0x2a7a42, emissiveIntensity: 0.3 });
  for (const bz of [-0.11, 0, 0.11]) {
    const bills = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.048, 0.095), billMat);
    bills.position.set(0.04, 0.048, bz);
    cashDrawerGroup.add(bills);
  }

  const cashBeacon = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.18, 0),
    new THREE.MeshStandardMaterial({ color: 0x48e08a, emissive: 0x3ad67a, emissiveIntensity: 2.0 }),
  );
  cashBeacon.position.set(0, 0.85, 0);
  cashBeacon.visible = false;
  cashBoxGroup.add(cashBeacon);

  // Swivel chair, filing cabinets, key pegboard, trash bin & potted plant
  const chairSeat = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.09, 0.54), steelMat);
  chairSeat.position.set(41.1, 0.54, -21.8);
  officeGroup.add(chairSeat);
  const chairBack = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.58, 0.5), steelMat);
  chairBack.position.set(41.36, 0.86, -21.8);
  officeGroup.add(chairBack);
  const chairStem = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.2, 0.48, 8), metalDeskMat);
  chairStem.position.set(41.1, 0.28, -21.8);
  officeGroup.add(chairStem);

  for (const fz of [-24.8, -23.8, -22.8]) {
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.74, 1.52, 0.8), metalDeskMat);
    cab.position.set(44.1, 0.8, fz);
    cab.castShadow = true;
    officeGroup.add(cab);
  }
  collision.addBox(44.1, -23.8, 0.8, 2.85, 0.05);

  const keyBoard = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.9, 1.25), woodMat);
  keyBoard.position.set(officeMaxX - 0.22, 1.9, -16.8);
  officeGroup.add(keyBoard);

  const officeTrash = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.17, 0.5, 10), metalDeskMat);
  officeTrash.position.set(40.2, 0.29, -25.4);
  officeGroup.add(officeTrash);

  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.26, 0.19, 0.42, 10),
    new THREE.MeshStandardMaterial({ color: 0xb65e3b, roughness: 0.8 }),
  );
  pot.position.set(34.5, 0.25, -14.7);
  officeGroup.add(pot);
  const plantLeaf = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.38, 1),
    new THREE.MeshStandardMaterial({ color: 0x3b8c52, roughness: 0.72 }),
  );
  plantLeaf.position.set(34.5, 0.72, -14.7);
  officeGroup.add(plantLeaf);
  collision.addCircle(34.5, -14.7, 0.38);

  // Subtle floor ring at Staff Desk behind the counter
  const serviceDeskPos = new THREE.Vector3(41.1, OFFICE_FLOOR_Y + 0.02, -20.2);
  const deskRingMat = new THREE.MeshBasicMaterial({
    color: 0x38d9e8,
    transparent: true,
    opacity: 0.58,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const deskRing = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.96, 28), deskRingMat);
  deskRing.rotation.x = -Math.PI / 2;
  deskRing.position.copy(serviceDeskPos);
  officeGroup.add(deskRing);

  // Permanent Yard Attendant NPC ("Sam") standing behind north end of desk
  const attendantNpc = buildDetailedCharacter({
    skinColor: 0xdba682,
    hairColor: 0x1e1a18,
    eyeColor: 0x3b2a1e,
    topColor: 0x264862,
    pantsColor: 0x20303e,
    shoeColor: 0x2a221d,
    hatStyle: 'cap',
    hatColor: 0x22384c,
    hasSafetyVest: true,
    hairStyle: 'short',
  });
  attendantNpc.root.position.set(42.2, OFFICE_FLOOR_Y, -23.4);
  attendantNpc.root.rotation.y = -Math.PI * 0.65;
  officeGroup.add(attendantNpc.root);
  collision.addCircle(42.2, -23.4, 0.42);

  // Visible Arriving Customer NPC (walks in from outside the yard gate -> front door -> glass counter!)
  const customerWaypoints: THREE.Vector3[] = [
    new THREE.Vector3(23.5, IMPOUND_LOT_Y, -5.5),
    new THREE.Vector3(23.8, IMPOUND_LOT_Y, -13.2),
    new THREE.Vector3(31.2, IMPOUND_LOT_Y, -20.5),
    new THREE.Vector3(36.2, OFFICE_FLOOR_Y, -20.5),
    new THREE.Vector3(37.75, OFFICE_FLOOR_Y, -20.5),
  ];

  const customerPalettes = [
    { topColor: 0xc24838, pantsColor: 0x283848, skinColor: 0xefc29e, hairColor: 0x2e2118, hairStyle: 'bob' as const },
    { topColor: 0x2b7692, pantsColor: 0x2d3238, skinColor: 0xc98f68, hairColor: 0x1a1715, hairStyle: 'ponytail' as const },
    { topColor: 0x467e52, pantsColor: 0x2a3644, skinColor: 0xf2caa8, hairColor: 0x824e2a, hairStyle: 'curly' as const },
  ];
  let customerPaletteIdx = 0;

  let arrivingCustomer: DriverCharacterRig = buildDetailedCharacter(customerPalettes[0]);
  arrivingCustomer.root.visible = false;
  officeGroup.add(arrivingCustomer.root);

  const customerBeacon = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.2, 0),
    new THREE.MeshStandardMaterial({ color: 0xffbe3b, emissive: 0xffa600, emissiveIntensity: 1.8 }),
  );
  customerBeacon.position.y = 2.02;
  arrivingCustomer.root.add(customerBeacon);

  type CustomerState = 'hidden' | 'arriving' | 'waiting' | 'leaving';
  let customerState: CustomerState = 'hidden';
  let customerWpIdx = 0;
  let customerWalkPhase = 0;
  let cashDrawerOpenTimer = 0;

  const rebuildCustomerAppearance = () => {
    const pos = arrivingCustomer.root.position.clone();
    const rotY = arrivingCustomer.root.rotation.y;
    const vis = arrivingCustomer.root.visible;
    officeGroup.remove(arrivingCustomer.root);
    customerPaletteIdx = (customerPaletteIdx + 1) % customerPalettes.length;
    arrivingCustomer = buildDetailedCharacter(customerPalettes[customerPaletteIdx]);
    arrivingCustomer.root.position.copy(pos);
    arrivingCustomer.root.rotation.y = rotY;
    arrivingCustomer.root.visible = vis;
    arrivingCustomer.root.add(customerBeacon);
    officeGroup.add(arrivingCustomer.root);
  };

  const triggerCustomerArrival = () => {
    if (customerState === 'arriving' || customerState === 'waiting') return;
    rebuildCustomerAppearance();
    arrivingCustomer.root.position.copy(customerWaypoints[0]);
    arrivingCustomer.root.visible = true;
    customerState = 'arriving';
    customerWpIdx = 1;
    customerWalkPhase = 0;
  };

  const triggerCustomerDeparture = () => {
    if (customerState === 'hidden') return;
    customerState = 'leaving';
    customerWpIdx = customerWaypoints.length - 2;
  };

  // =========================================================================
  // 7. ZERO-OVERLAP 4-DISTRICT BUILDINGS (STRICTLY INSIDE 30.6m x 30.6m LOT!)
  // =========================================================================
  const skyBlue = createSkyscraperFacadePbrSet('#1c3c56', '#334656', 2, 5);
  const skyTeal = createSkyscraperFacadePbrSet('#1b454d', '#2d3f4a', 2, 5);
  const skySlate = createSkyscraperFacadePbrSet('#293b4d', '#484a4e', 2, 4);

  const makeSkyMat = (pbr: ReturnType<typeof createSkyscraperFacadePbrSet>, env = 1.55) =>
    new THREE.MeshPhysicalMaterial({
      map: pbr.map,
      roughnessMap: pbr.roughnessMap,
      bumpMap: pbr.bumpMap,
      bumpScale: 0.05,
      roughness: 1.0,
      metalness: 0.42,
      clearcoat: 0.85,
      clearcoatRoughness: 0.08,
      envMapIntensity: env,
    });
  const skyMats = [makeSkyMat(skyBlue), makeSkyMat(skyTeal), makeSkyMat(skySlate)];

  const claddingMats = [
    createBuildingCladdingPbrSet([186, 102, 74], true), // warm terracotta brick
    createBuildingCladdingPbrSet([148, 86, 72], true), // heritage red-brown brick
    createBuildingCladdingPbrSet([222, 206, 180], false), // sandstone stucco
    createBuildingCladdingPbrSet([154, 178, 174], false), // coastal sage stucco
    createBuildingCladdingPbrSet([210, 180, 146], false), // warm ochre stucco
    createBuildingCladdingPbrSet([208, 212, 206], false), // modern limestone
  ].map(
    (pbr) =>
      new THREE.MeshStandardMaterial({
        map: pbr.map,
        roughnessMap: pbr.roughnessMap,
        bumpMap: pbr.bumpMap,
        bumpScale: 0.036,
        roughness: 1.0,
        metalness: 0.03,
      }),
  );

  const stonePodiumPbr = createBuildingCladdingPbrSet([188, 184, 176], false, 2, 1);
  const stonePodiumMat = new THREE.MeshStandardMaterial({
    map: stonePodiumPbr.map,
    roughnessMap: stonePodiumPbr.roughnessMap,
    bumpMap: stonePodiumPbr.bumpMap,
    bumpScale: 0.03,
    roughness: 1.0,
  });

  const roofTerraMat = new THREE.MeshStandardMaterial({ color: 0xb65436, roughness: 0.78 });
  const roofSlateMat = new THREE.MeshStandardMaterial({ color: 0x364f60, roughness: 0.72 });
  const sharedTrimMat = new THREE.MeshStandardMaterial({ color: 0x33424e, roughness: 0.52, metalness: 0.34 });
  const lightTrimMat = new THREE.MeshStandardMaterial({ color: 0xe6dfd0, roughness: 0.68 });
  const dayGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x1a3f58,
    roughness: 0.06,
    metalness: 0.32,
    clearcoat: 1.0,
    envMapIntensity: 1.6,
  });
  const warmWinMat = new THREE.MeshStandardMaterial({
    color: 0xffd98e,
    emissive: 0xffbc52,
    emissiveIntensity: 0.45,
    roughness: 0.18,
    metalness: 0.2,
  });

  /** Places a building strictly on BUILDING_BASE_Y = 0.16 and registers exact solid AABB collider. */
  const placeBuilding = (
    mesh: THREE.Group,
    x: number,
    z: number,
    rotY: number,
    w: number,
    d: number,
  ) => {
    mesh.position.set(x, BUILDING_BASE_Y, z);
    mesh.rotation.y = rotY;
    group.add(mesh);
    const rot = Math.abs(Math.sin(rotY)) > 0.7;
    collision.addBox(x, z, rot ? d : w, rot ? w : d, 0.18);
  };

  // DISTRICT 1: DOWNTOWN CORE (NW 4 blocks: (-81,-81), (-27,-81), (-81,-27), (-27,-27))
  // Mathematical clearance check: quadrant offsets (±8.1, ±8.1), max width/depth 12.6m ->
  // outer edge = 8.1 + 6.3 = 14.4 <= 15.3 (2.4m setback from sidewalk!), alley gap = (8.1-6.3)*2 = 3.6m >= 2.2m!
  const downtownBlocks: Array<{ bx: number; bz: number; sign1: [string, string]; sign2?: [string, string] }> = [
    { bx: -27, bz: -27, sign1: ['SUNCREST BANK', 'DOWNTOWN PLAZA'], sign2: ['NEXUS TOWER', 'MEDIA & TECH'] },
    { bx: -81, bz: -27, sign1: ['METRO PLAZA', 'CORPORATE HQ'] },
    { bx: -27, bz: -81, sign1: ['APEX TOWER', 'FINANCIAL CENTER'] },
    { bx: -81, bz: -81, sign1: ['SKYLINE SUITES', 'EXECUTIVE OFFICES'] },
  ];
  downtownBlocks.forEach((blk, idx) => {
    const accents = [0x38d9e8, 0xffbe3b, 0x48e08a, 0xff6b4a];

    placeBuilding(
      buildSkyscraper({
        width: 12.4,
        depth: 12.2,
        height: 26 + (idx % 3) * 6,
        facadeMat: skyMats[idx % skyMats.length],
        podiumMat: stonePodiumMat,
        trimMat: sharedTrimMat,
        accentColor: accents[idx % accents.length],
        signTitle: blk.sign1[0],
        signSub: blk.sign1[1],
      }),
      blk.bx - 8.0,
      blk.bz - 8.0,
      0,
      12.4,
      12.2,
    );

    placeBuilding(
      buildSkyscraper({
        width: 12.0,
        depth: 11.8,
        height: 19 + ((idx + 1) % 3) * 5,
        facadeMat: skyMats[(idx + 1) % skyMats.length],
        podiumMat: stonePodiumMat,
        trimMat: sharedTrimMat,
        accentColor: accents[(idx + 2) % accents.length],
        signTitle: blk.sign2?.[0],
        signSub: blk.sign2?.[1],
      }),
      blk.bx + 8.0,
      blk.bz + 8.0,
      Math.PI / 2,
      12.0,
      11.8,
    );

    placeBuilding(
      buildDistrictBuilding({
        width: 11.8,
        depth: 11.4,
        height: 11.5,
        wallMat: claddingMats[5],
        roofMat: roofSlateMat,
        trimMat: sharedTrimMat,
        glassMat: dayGlassMat,
        warmWinMat,
        awningColors: ['#2da8b8', '#f7f3e9'],
      }),
      blk.bx + 8.0,
      blk.bz - 8.0,
      Math.PI,
      11.8,
      11.4,
    );
  });

  // DISTRICT 2: COMMERCIAL STRIP (SW 4 blocks: (-81,27), (-27,27), (-81,81), (-27,81))
  const commercialSpecs: Array<{
    bx: number;
    bz: number;
    shops: Array<{
      dx: number;
      dz: number;
      rotY: number;
      w: number;
      d: number;
      h: number;
      matIdx: number;
      awning?: [string, string];
      sign?: [string, string];
    }>;
  }> = [
    {
      bx: -27,
      bz: 27,
      shops: [
        { dx: -8.2, dz: -8.2, rotY: Math.PI, w: 12.0, d: 10.6, h: 8.6, matIdx: 0, awning: ['#f29f05', '#1d2b38'], sign: ['APEX AUTO', 'TIRES & HYDRAULICS'] },
        { dx: 8.2, dz: -8.2, rotY: Math.PI / 2, w: 11.2, d: 10.6, h: 9.8, matIdx: 2, awning: ['#2da8b8', '#f7f3e9'], sign: ['SUNCREST CAFE', 'BAKERY & ROASTERS'] },
        { dx: -8.2, dz: 8.2, rotY: -Math.PI / 2, w: 11.4, d: 10.6, h: 9.4, matIdx: 1, awning: ['#e0523c', '#f7f3e9'], sign: ['HARBOR MARKET', 'FRESH GOODS'] },
        { dx: 8.2, dz: 8.2, rotY: 0, w: 11.8, d: 10.4, h: 11.2, matIdx: 4 },
      ],
    },
    {
      bx: -81,
      bz: 27,
      shops: [
        { dx: -8.2, dz: -8.2, rotY: Math.PI, w: 12.2, d: 10.6, h: 8.2, matIdx: 1, awning: ['#e0523c', '#fff3e0'], sign: ['NEON DINER', '24HR GRILL'] },
        { dx: 8.2, dz: -8.2, rotY: Math.PI / 2, w: 11.4, d: 10.4, h: 10.8, matIdx: 5, sign: ['MIDTOWN GEAR', 'HARDWARE & PARTS'] },
        { dx: 0, dz: 8.4, rotY: 0, w: 24.0, d: 10.6, h: 9.6, matIdx: 2, awning: ['#48a868', '#f7f3e9'], sign: ['WESTSIDE MART', 'SHOPS & CINEMA'] },
      ],
    },
    {
      bx: -27,
      bz: 81,
      shops: [
        { dx: -8.2, dz: -8.2, rotY: Math.PI, w: 12.0, d: 10.4, h: 9.6, matIdx: 0, awning: ['#f29f05', '#f7f3e9'], sign: ['BREEZE BISTRO', 'COASTAL KITCHEN'] },
        { dx: 8.2, dz: -8.2, rotY: Math.PI, w: 11.6, d: 10.4, h: 10.4, matIdx: 4, sign: ['BAYVIEW PHARM', 'OPEN LATE'] },
        { dx: 0, dz: 8.4, rotY: 0, w: 22.4, d: 10.4, h: 11.8, matIdx: 3 },
      ],
    },
    {
      bx: -81,
      bz: 81,
      shops: [
        { dx: -8.2, dz: -8.2, rotY: -Math.PI / 2, w: 11.6, d: 10.6, h: 9.0, matIdx: 2, awning: ['#2da8b8', '#f7f3e9'], sign: ['CORNER MART', 'EXPRESS'] },
        { dx: 8.2, dz: -8.2, rotY: Math.PI, w: 11.6, d: 10.6, h: 10.4, matIdx: 1 },
        { dx: 0, dz: 8.4, rotY: 0, w: 23.0, d: 10.4, h: 11.2, matIdx: 0 },
      ],
    },
  ];
  for (const blk of commercialSpecs) {
    for (const s of blk.shops) {
      placeBuilding(
        buildDistrictBuilding({
          width: s.w,
          depth: s.d,
          height: s.h,
          wallMat: claddingMats[s.matIdx],
          roofMat: s.matIdx % 2 === 0 ? roofTerraMat : roofSlateMat,
          trimMat: lightTrimMat,
          glassMat: dayGlassMat,
          warmWinMat,
          awningColors: s.awning,
          signTitle: s.sign?.[0],
          signSub: s.sign?.[1],
        }),
        blk.bx + s.dx,
        blk.bz + s.dz,
        s.rotY,
        s.w,
        s.d,
      );
    }
  }

  // DISTRICT 3: RESIDENTIAL TOWNHOUSES & INDUSTRIAL ANNEX (7 East/SE/North blocks)
  const eastBlocks: Array<[number, number, boolean]> = [
    [27, 27, false],
    [81, 27, false],
    [27, 81, false],
    [81, 81, false],
    [81, -27, false],
    [81, -81, false],
    [27, -81, true],
  ];
  eastBlocks.forEach(([bx, bz, isIndustrial], bIdx) => {
    if (isIndustrial) {
      placeBuilding(
        buildDistrictBuilding({
          width: 24.0,
          depth: 11.0,
          height: 8.4,
          wallMat: claddingMats[5],
          roofMat: roofSlateMat,
          trimMat: sharedTrimMat,
          glassMat: dayGlassMat,
          warmWinMat,
          signTitle: 'HARBOR FREIGHT',
          signSub: 'IMPOUND ANNEX',
        }),
        bx,
        bz - 8.2,
        0,
        24.0,
        11.0,
      );
      placeBuilding(
        buildDistrictBuilding({
          width: 18.0,
          depth: 10.6,
          height: 7.2,
          wallMat: claddingMats[3],
          roofMat: roofSlateMat,
          trimMat: sharedTrimMat,
          glassMat: dayGlassMat,
          warmWinMat,
        }),
        bx - 2.5,
        bz + 8.4,
        Math.PI,
        18.0,
        10.6,
      );
    } else {
      const townhouses: Array<[number, number, number, number, number, number]> = [
        [-8.4, -8.4, Math.PI, 11.2, 9.4, 7.6 + (bIdx % 2) * 2.2],
        [8.4, -8.4, Math.PI, 11.0, 9.4, 9.2 + (bIdx % 3) * 1.6],
        [-8.4, 8.4, 0, 11.2, 9.4, 8.0 + ((bIdx + 1) % 2) * 2.4],
        [8.4, 8.4, 0, 11.0, 9.2, 7.4 + (bIdx % 2) * 2.0],
      ];
      townhouses.forEach(([dx, dz, rotY, w, d, h], i) => {
        placeBuilding(
          buildDistrictBuilding({
            width: w,
            depth: d,
            height: h,
            wallMat: claddingMats[(bIdx + i) % claddingMats.length],
            roofMat: i % 2 === 0 ? roofTerraMat : roofSlateMat,
            trimMat: lightTrimMat,
            glassMat: dayGlassMat,
            warmWinMat,
            hasBalconies: true,
          }),
          bx + dx,
          bz + dz,
          rotY,
          w,
          d,
        );
      });

      // Green courtyard grass strip + trimmed hedge (y = 0.19 with polygonOffset!)
      const lawn = new THREE.Mesh(
        new THREE.PlaneGeometry(13.5, 6.2),
        new THREE.MeshStandardMaterial({
          color: 0x529258,
          roughness: 0.92,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        }),
      );
      lawn.rotation.x = -Math.PI / 2;
      lawn.position.set(bx, SIDEWALK_TOP_Y + 0.025, bz);
      lawn.receiveShadow = true;
      group.add(lawn);
    }
  });

  // =========================================================================
  // 8. ORGANIC MULTI-BRANCH TREES & STREET FURNITURE (ALL INSTANCED & SOLID!)
  // =========================================================================
  const treeCoords: Array<[number, number, number]> = [];
  const lampCoords: Array<[number, number, number]> = [];
  const trafficLightCoords: Array<[number, number, number]> = [];
  const hydrantCoords: Array<[number, number]> = [];
  const benchCoords: Array<[number, number, number]> = [];
  const trashCoords: Array<[number, number]> = [];
  const bollardCoords: Array<[number, number]> = [];
  const meterCoords: Array<[number, number]> = [];

  for (const bx of blockCenters1D) {
    for (const bz of blockCenters1D) {
      const isYard = bx === 27 && bz === -27;
      // Corner cobra-head streetlamps (inside sidewalk at ±18.2m from block center)
      const corners: Array<[number, number, number]> = [
        [bx - 18.2, bz - 18.2, Math.PI],
        [bx + 18.2, bz - 18.2, 0],
        [bx - 18.2, bz + 18.2, Math.PI],
        [bx + 18.2, bz + 18.2, 0],
      ];
      corners.forEach(([lx, lz, rot], cIdx) => {
        if (isYard && (cIdx === 2 || cIdx === 3)) return;
        if ((Math.abs(bx) + Math.abs(bz) + cIdx) % 2 === 0) {
          lampCoords.push([lx, lz, rot]);
        }
      });

      if (isYard) continue;

      const isRes = bx > 0 && bz > -54;
      treeCoords.push(
        [bx - 18.3, bz - 1.8, 0.9 + ((Math.abs(bx + bz) % 5) * 0.05)],
        [bx + 18.3, bz + 1.8, 0.94 + ((Math.abs(bx - bz) % 4) * 0.05)],
        [bx + 1.6, bz - 18.3, 0.88 + ((Math.abs(bx) % 3) * 0.06)],
        [bx - 1.6, bz + 18.3, 0.95],
      );
      if (isRes) {
        treeCoords.push([bx - 3.6, bz, 1.06], [bx + 3.6, bz, 1.02]);
        benchCoords.push([bx, bz + 2.4, 0]);
      }

      hydrantCoords.push([bx - 18.5, bz + 11.4]);
      trashCoords.push([bx + 18.2, bz - 11.2]);
      benchCoords.push([bx - 17.8, bz - 9.8, Math.PI / 2]);
      bollardCoords.push([bx - 18.6, bz - 15.6], [bx + 18.6, bz + 15.6]);
      meterCoords.push([bx - 6.0, bz + 18.6], [bx + 6.0, bz - 18.6]);
    }
  }

  for (const ix of [-54, 0, 54]) {
    for (const iz of [-54, 0, 54]) {
      trafficLightCoords.push([ix - 8.2, iz - 8.2, 0]);
      trafficLightCoords.push([ix + 8.2, iz + 8.2, Math.PI]);
    }
  }

  // Bark-textured multi-branch trunks + Vertex-colored wind-swaying organic canopies
  const barkPbr = createTreeBarkPbrSet();
  const trunkMat = new THREE.MeshStandardMaterial({
    map: barkPbr.map,
    roughnessMap: barkPbr.roughnessMap,
    bumpMap: barkPbr.bumpMap,
    bumpScale: 0.04,
    roughness: 1.0,
  });
  const trunkInst = new THREE.InstancedMesh(createOrganicTreeTrunkGeometry(), trunkMat, treeCoords.length);

  const canopyMat = applyFoliageWindSway(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.02,
    }),
    windTimeUniform,
  );
  const canopyInst = new THREE.InstancedMesh(createOrganicCanopyGeometry(), canopyMat, treeCoords.length);

  treeCoords.forEach(([tx, tz, sc], i) => {
    dummy.position.set(tx, SIDEWALK_TOP_Y, tz);
    dummy.rotation.set(0, (i * 1.7) % (Math.PI * 2), 0);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);
    canopyInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(tx, tz, 0.38 * sc);
  });
  trunkInst.castShadow = true;
  canopyInst.castShadow = true;
  canopyInst.receiveShadow = true;
  group.add(trunkInst, canopyInst);

  // Curved Cobra-Head Streetlamps
  const lampInst = new THREE.InstancedMesh(createCobraStreetlampGeometry(), steelMat, lampCoords.length);
  const lampBulbInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.52, 0.09, 0.26),
    new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: 0xffe096,
      emissiveIntensity: 2.1,
      roughness: 0.14,
    }),
    lampCoords.length,
  );
  lampCoords.forEach(([lx, lz, rotY], i) => {
    dummy.position.set(lx, SIDEWALK_TOP_Y, lz);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    lampInst.setMatrixAt(i, dummy.matrix);

    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    dummy.position.set(lx + cos * 2.38, 6.46, lz - sin * 2.38);
    dummy.updateMatrix();
    lampBulbInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(lx, lz, 0.26);
  });
  lampInst.castShadow = true;
  group.add(lampInst, lampBulbInst);

  // Traffic Signal Gantries
  const tlParts = [
    (() => {
      const p = new THREE.CylinderGeometry(0.11, 0.16, 5.6, 8);
      p.translate(0, 2.8, 0);
      return p;
    })(),
    (() => {
      const a = new THREE.CylinderGeometry(0.08, 0.1, 3.6, 8);
      a.rotateZ(Math.PI / 2);
      a.translate(1.8, 5.45, 0);
      return a;
    })(),
    (() => {
      const h = new THREE.BoxGeometry(0.36, 1.05, 0.34);
      h.translate(3.1, 5.1, 0);
      return h;
    })(),
  ];
  const tlInst = new THREE.InstancedMesh(mergeNormalized(tlParts), steelMat, trafficLightCoords.length);
  const tlGreenInst = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.1, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0x42e884, emissive: 0x36dc78, emissiveIntensity: 2.3 }),
    trafficLightCoords.length,
  );
  trafficLightCoords.forEach(([tx, tz, rotY], i) => {
    dummy.position.set(tx, SIDEWALK_TOP_Y, tz);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    tlInst.setMatrixAt(i, dummy.matrix);
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    dummy.position.set(tx + cos * 3.1, 4.95, tz - sin * 3.1);
    dummy.updateMatrix();
    tlGreenInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(tx, tz, 0.26);
  });
  tlInst.castShadow = true;
  group.add(tlInst, tlGreenInst);

  // Red Fire Hydrants, Wooden Park Benches, Recycling Bins, Steel Bollards & Parking Meters (ALL SOLID!)
  const hydrantInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.16, 0.2, 0.84, 10),
    new THREE.MeshStandardMaterial({ color: 0xd43428, roughness: 0.4, metalness: 0.32 }),
    hydrantCoords.length,
  );
  hydrantCoords.forEach(([hx, hz], i) => {
    dummy.position.set(hx, SIDEWALK_TOP_Y + 0.42, hz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    hydrantInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(hx, hz, 0.28);
  });
  hydrantInst.castShadow = true;
  group.add(hydrantInst);

  const benchInst = new THREE.InstancedMesh(
    mergeNormalized([
      (() => {
        const s = new THREE.BoxGeometry(1.65, 0.12, 0.5);
        s.translate(0, 0.45, 0);
        return s;
      })(),
      (() => {
        const b = new THREE.BoxGeometry(1.65, 0.42, 0.1);
        b.translate(0, 0.7, -0.21);
        return b;
      })(),
      (() => {
        const l1 = new THREE.BoxGeometry(0.12, 0.45, 0.46);
        l1.translate(-0.7, 0.225, 0);
        return l1;
      })(),
      (() => {
        const l2 = new THREE.BoxGeometry(0.12, 0.45, 0.46);
        l2.translate(0.7, 0.225, 0);
        return l2;
      })(),
    ]),
    woodMat,
    benchCoords.length,
  );
  benchCoords.forEach(([bx, bz, rotY], i) => {
    dummy.position.set(bx, SIDEWALK_TOP_Y, bz);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    benchInst.setMatrixAt(i, dummy.matrix);
    if (Math.abs(Math.sin(rotY)) > 0.7) collision.addBox(bx, bz, 0.62, 1.7, 0.06);
    else collision.addBox(bx, bz, 1.7, 0.62, 0.06);
  });
  benchInst.castShadow = true;
  group.add(benchInst);

  const trashInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.25, 0.22, 0.9, 10),
    new THREE.MeshStandardMaterial({ color: 0x2d5a76, roughness: 0.56, metalness: 0.35 }),
    trashCoords.length,
  );
  trashCoords.forEach(([tx, tz], i) => {
    dummy.position.set(tx, SIDEWALK_TOP_Y + 0.45, tz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    trashInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(tx, tz, 0.32);
  });
  trashInst.castShadow = true;
  group.add(trashInst);

  const bollardInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.11, 0.12, 0.88, 8),
    new THREE.MeshStandardMaterial({ color: 0xf2a905, roughness: 0.42, metalness: 0.45 }),
    bollardCoords.length,
  );
  bollardCoords.forEach(([bx, bz], i) => {
    dummy.position.set(bx, SIDEWALK_TOP_Y + 0.44, bz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    bollardInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(bx, bz, 0.2);
  });
  bollardInst.castShadow = true;
  group.add(bollardInst);

  const meterInst = new THREE.InstancedMesh(
    mergeNormalized([
      (() => {
        const p = new THREE.CylinderGeometry(0.045, 0.05, 1.12, 6);
        p.translate(0, 0.56, 0);
        return p;
      })(),
      (() => {
        const h = new THREE.BoxGeometry(0.18, 0.26, 0.14);
        h.translate(0, 1.2, 0);
        return h;
      })(),
    ]),
    steelMat,
    meterCoords.length,
  );
  meterCoords.forEach(([mx, mz], i) => {
    dummy.position.set(mx, SIDEWALK_TOP_Y, mz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    meterInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(mx, mz, 0.2);
  });
  meterInst.castShadow = true;
  group.add(meterInst);

  // =========================================================================
  // 9. VISIBLY MALPARKED VIOLATION SPAWN SLOTS (every single one visibly breaks a real rule!)
  // =========================================================================
  const violationSpawnSlots: ViolationSpawnSlot[] = [
    {
      id: 'v-dt-crosswalk',
      x: -2.2,
      z: -8.3,
      rotY: 0.48, // diagonally straddling the zebra crosswalk at Main & Harbor!
      reason: 'Blocking Crosswalk',
      district: 'Downtown Core',
      streetDesc: 'Main Ave & Harbor Blvd Crosswalk',
      style: 'coupe',
      color: 0xd93628,
      label: 'Crimson GT Coupe',
    },
    {
      id: 'v-dt-double',
      x: -3.5,
      z: -28.0,
      rotY: 0.05, // double-parked right in the active southbound lane so AI traffic brakes behind it!
      reason: 'Double-Parked',
      district: 'Downtown Core',
      streetDesc: 'Main Ave outside Suncrest Bank',
      style: 'sedan',
      color: 0x2674b8,
      label: 'Sapphire Executive Sedan',
    },
    {
      id: 'v-cm-sidewalk',
      x: -7.5,
      z: 24.0,
      rotY: 0.12, // two wheels visibly mounted up onto the sidewalk blocking pedestrians!
      curbTiltZ: -0.07,
      reason: 'Parked on Sidewalk',
      district: 'Commercial Strip',
      streetDesc: 'Main Ave sidewalk outside Suncrest Cafe',
      style: 'suv',
      color: 0x1d252e,
      label: 'Obsidian Luxe SUV',
    },
    {
      id: 'v-cm-hydrant',
      x: -45.5,
      z: 38.4,
      rotY: 0.0, // parked flush right beside the red fire hydrant at (-45.5, 38.4)!
      reason: 'Fire Hydrant Zone',
      district: 'Commercial Strip',
      streetDesc: 'West Ave hydrant by Harbor Market',
      style: 'hatchback',
      color: 0x299c8c,
      label: 'Mint Turbo Hatch',
    },
    {
      id: 'v-cm-double',
      x: -24.0,
      z: 3.5,
      rotY: Math.PI / 2, // double-parked in eastbound Harbor Blvd lane outside Apex Auto!
      reason: 'Double-Parked',
      district: 'Commercial Strip',
      streetDesc: 'Harbor Blvd lane outside Apex Auto',
      style: 'van',
      color: 0xefe9db,
      label: 'Express Delivery Van',
    },
    {
      id: 'v-dt-hydrant',
      x: -47.2,
      z: -15.6,
      rotY: Math.PI, // flush against Downtown hydrant!
      reason: 'Fire Hydrant Zone',
      district: 'Downtown Core',
      streetDesc: 'West Ave hydrant by Metro Plaza',
      style: 'coupe',
      color: 0xe68b1c,
      label: 'Solaris Sport Coupe',
    },
    {
      id: 'v-rs-crosswalk',
      x: 54.0,
      z: 8.4,
      rotY: -0.52, // diagonally straddling residential zebra crosswalk!
      reason: 'Blocking Crosswalk',
      district: 'Residential District',
      streetDesc: 'East Parkway & Harbor Blvd Crosswalk',
      style: 'sedan',
      color: 0x3b8c58,
      label: 'Emerald Touring Sedan',
    },
    {
      id: 'v-rs-sidewalk',
      x: 24.0,
      z: 7.5,
      rotY: Math.PI / 2 + 0.14,
      curbTiltZ: 0.07,
      reason: 'Parked on Sidewalk',
      district: 'Residential District',
      streetDesc: 'Harbor Blvd residential curb',
      style: 'suv',
      color: 0x456e96,
      label: 'Harbor Blue Crossover',
    },
    {
      id: 'v-rs-double',
      x: 57.5,
      z: 26.0,
      rotY: Math.PI, // blocking northbound East Parkway lane!
      reason: 'Double-Parked',
      district: 'Residential District',
      streetDesc: 'East Parkway residential lane',
      style: 'coupe',
      color: 0xc94268,
      label: 'Magenta GT',
    },
  ];

  // =========================================================================
  // 10. ANIMATION UPDATE (wind sway, hinged staff door swing, Cash Box drawer, NPC blink/look-at)
  // =========================================================================
  const update = (
    elapsed: number,
    dt: number,
    isTowingCar: boolean,
    hasWaitingClaimant: boolean,
    hasPendingCashBox: boolean,
    playerX: number,
    playerZ: number,
  ) => {
    windTimeUniform.value = elapsed;

    // Smooth Hinged Staff Door swing & Brass Deadbolt retraction!
    const targetDoorYaw = staffDoorLocked ? 0 : -Math.PI * 0.56; // swings inward into staff area!
    staffDoorCurrentYaw += (targetDoorYaw - staffDoorCurrentYaw) * (1 - Math.exp(-dt * 8.5));
    staffDoorPivot.rotation.y = staffDoorCurrentYaw;
    const targetBoltZ = staffDoorLocked ? doorWidth + 0.03 : doorWidth - 0.05;
    deadboltMesh.position.z += (targetBoltZ - deadboltMesh.position.z) * (1 - Math.exp(-dt * 14));

    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3.8);
    dropRingMat.color.setHex(isTowingCar ? 0x48e08a : 0xffbe3b);
    dropRingMat.opacity = isTowingCar ? 0.55 + pulse * 0.4 : 0.35 + pulse * 0.25;
    dropBeam.visible = isTowingCar;
    if (isTowingCar) {
      dropBeamMat.opacity = 0.1 + pulse * 0.11;
      dropBeam.rotation.y = elapsed * 0.6;
    }

    deskRingMat.color.setHex(
      hasPendingCashBox ? 0x48e08a : hasWaitingClaimant ? 0xffbe3b : 0x38d9e8,
    );
    deskRingMat.opacity = hasWaitingClaimant || hasPendingCashBox ? 0.58 + pulse * 0.38 : 0.34;

    cashBeacon.visible = hasPendingCashBox;
    if (hasPendingCashBox) {
      cashBeacon.position.y = 0.85 + Math.sin(elapsed * 4.5) * 0.1;
      cashBeacon.rotation.y = elapsed * 2.6;
    }
    if (cashDrawerOpenTimer > 0) cashDrawerOpenTimer = Math.max(0, cashDrawerOpenTimer - dt);
    const targetDrawerX = cashDrawerOpenTimer > 0 ? 0.26 : 0.06;
    cashDrawerGroup.position.x += (targetDrawerX - cashDrawerGroup.position.x) * (1 - Math.exp(-dt * 12));

    // Natural blinking helper (~every 4.2s)
    const blinkCycle = elapsed % 4.3;
    const blinkScale = blinkCycle > 4.14 ? 0.95 : 0.05;

    // Permanent Yard Attendant ("Sam") idle breathing, head glance & blinking
    attendantNpc.bodyGroup.position.y = Math.sin(elapsed * 2.2) * 0.014;
    attendantNpc.headGroup.rotation.y = Math.sin(elapsed * 0.85) * 0.24;
    attendantNpc.rightArm.rotation.x = -0.32 + Math.sin(elapsed * 1.4) * 0.06;
    for (const lid of attendantNpc.eyelids) lid.scale.y = blinkScale;

    // Arriving / Waiting / Leaving Customer NPC
    if (customerState === 'arriving' || customerState === 'leaving') {
      const target = customerWaypoints[customerWpIdx];
      const pos = arrivingCustomer.root.position;
      const dx = target.x - pos.x;
      const dz = target.z - pos.z;
      const dist = Math.hypot(dx, dz);
      const speed = 3.2;

      if (dist <= speed * dt + 0.12) {
        pos.copy(target);
        if (customerState === 'arriving') {
          if (customerWpIdx < customerWaypoints.length - 1) customerWpIdx += 1;
          else {
            customerState = 'waiting';
            arrivingCustomer.root.rotation.y = Math.PI / 2;
          }
        } else {
          if (customerWpIdx > 0) customerWpIdx -= 1;
          else {
            customerState = 'hidden';
            arrivingCustomer.root.visible = false;
          }
        }
      } else {
        const vx = (dx / dist) * speed;
        const vz = (dz / dist) * speed;
        pos.x += vx * dt;
        pos.z += vz * dt;
        pos.y = pos.x > officeMinX ? OFFICE_FLOOR_Y : IMPOUND_LOT_Y;
        arrivingCustomer.root.rotation.y = Math.atan2(vx, vz);

        customerWalkPhase += dt * 9.0;
        const swing = Math.sin(customerWalkPhase) * 0.56;
        arrivingCustomer.leftLeg.rotation.x = swing;
        arrivingCustomer.rightLeg.rotation.x = -swing;
        arrivingCustomer.leftArm.rotation.x = -swing * 0.72;
        arrivingCustomer.rightArm.rotation.x = swing * 0.72;
        arrivingCustomer.bodyGroup.position.y = Math.abs(Math.cos(customerWalkPhase)) * 0.04;
      }
      customerBeacon.visible = customerState === 'arriving';
    } else if (customerState === 'waiting') {
      const damp = 1 - Math.exp(-dt * 10);
      arrivingCustomer.leftLeg.rotation.x *= 1 - damp;
      arrivingCustomer.rightLeg.rotation.x *= 1 - damp;
      arrivingCustomer.leftArm.rotation.x *= 1 - damp;
      arrivingCustomer.bodyGroup.position.y = Math.sin(elapsed * 2.5) * 0.014;
      arrivingCustomer.rightArm.rotation.x = -0.45 + Math.sin(elapsed * 3.8) * 0.22;

      // Natural head look-at toward the player across the glass counter + blinking!
      const pos = arrivingCustomer.root.position;
      const toPlayerYaw = Math.atan2(playerX - pos.x, playerZ - pos.z);
      let headRel = toPlayerYaw - arrivingCustomer.root.rotation.y;
      while (headRel > Math.PI) headRel -= Math.PI * 2;
      while (headRel < -Math.PI) headRel += Math.PI * 2;
      arrivingCustomer.headGroup.rotation.y = Math.max(-0.55, Math.min(0.55, headRel));
      const custBlink = (elapsed + 1.7) % 3.9 > 3.75 ? 0.95 : 0.05;
      for (const lid of arrivingCustomer.eyelids) lid.scale.y = custBlink;

      customerBeacon.visible = hasWaitingClaimant;
      customerBeacon.position.y = 2.02 + Math.sin(elapsed * 4.0) * 0.09;
      customerBeacon.rotation.y = elapsed * 2.4;
    } else {
      arrivingCustomer.root.visible = false;
    }
  };

  return {
    group,
    collision,
    worldHalfExtent: CITY_WORLD_HALF,
    dropOffCenter,
    dropOffRadius: 6.6,
    serviceDeskPos,
    serviceDeskRadius: 3.1,
    cashBoxPos,
    cashBoxRadius: 2.8,
    staffDoorPos,
    staffDoorLockPos,
    staffDoorRadius: 2.4,
    isStaffDoorLocked: () => staffDoorLocked,
    setStaffDoorLocked,
    setStaffKeyVisual,
    officeInteriorBounds: {
      minX: officeMinX,
      maxX: officeMaxX,
      minZ: officeMinZ,
      maxZ: officeMaxZ,
    },
    impoundBays,
    violationSpawnSlots,
    triggerCustomerArrival,
    triggerCustomerDeparture,
    isCustomerAtCounter: () => customerState === 'waiting',
    openCashBoxDrawer: () => {
      cashDrawerOpenTimer = 2.8;
    },
    update,
  };
}
