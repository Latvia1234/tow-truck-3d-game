import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ViolationReason } from '../types/game';
import { SpatialCollisionWorld } from '../game/SpatialCollision';
import {
  applyStylizedRim,
  createAsphaltPbrSet,
  createAwningStripeTexture,
  createBuildingCladdingPbrSet,
  createCorkboardTexture,
  createDispatchMonitorTexture,
  createDropOffPadTexture,
  createImpoundYardSurfaceTexture,
  createOfficeTileTexture,
  createSidewalkPbrSet,
  createSignTexture,
  createSkyscraperFacadePbrSet,
} from './texturesAndMaterials';
import {
  buildDetailedCharacter,
  buildStylizedVehicle,
  type DriverCharacterRig,
  type VehicleStyle,
} from './vehiclesAndCharacter';

/** 5x5 Expanded Living City road axes (over 5x larger area than original 3x3 map). */
export const CITY_ROAD_AXES = [-112, -56, 0, 56, 112] as const;
export const CITY_ROAD_WIDTH = 14;
export const CITY_BLOCK_SIZE = 42;
export const CITY_WORLD_HALF = 123;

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
}

export interface ImpoundBaySlot {
  x: number;
  z: number;
  rotY: number;
}

export interface OpenCityWorldRig {
  group: THREE.Group;
  collision: SpatialCollisionWorld;
  worldHalfExtent: number;
  dropOffCenter: THREE.Vector3;
  dropOffRadius: number;
  /** Behind the service counter inside the walkable Impound Office */
  serviceDeskPos: THREE.Vector3;
  serviceDeskRadius: number;
  /** Physical Cash Box / Register on the Impound Office counter */
  cashBoxPos: THREE.Vector3;
  cashBoxRadius: number;
  /** Center of Impound Office interior for lighting / camera framing */
  officeInteriorBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  impoundBays: ImpoundBaySlot[];
  violationSpawnSlots: ViolationSpawnSlot[];
  /** Trigger an arriving customer NPC to walk in from outside the yard to the counter */
  triggerCustomerArrival: () => void;
  /** Send the current customer NPC walking back out after cash collection */
  triggerCustomerDeparture: () => void;
  /** Returns true when a customer has physically reached the counter window */
  isCustomerAtCounter: () => boolean;
  /** Triggers the physical 3D Cash Register drawer opening animation */
  openCashBoxDrawer: () => void;
  update: (
    elapsed: number,
    dt: number,
    isTowingCar: boolean,
    hasWaitingClaimant: boolean,
    hasPendingCashBox: boolean,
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

function mergeNormalized(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = geos.map((g) => {
    const nonIdx = g.index ? g.toNonIndexed() : g.clone();
    if (!nonIdx.getAttribute('normal')) nonIdx.computeVertexNormals();
    // Strip uv if inconsistent across primitives so mergeGeometries never fails
    if (nonIdx.getAttribute('uv')) nonIdx.deleteAttribute('uv');
    return nonIdx;
  });
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge procedural city geometry.');
  }
  merged.computeVertexNormals();
  return merged;
}

/** Multi-branch tapered tree trunk geometry (no lollipop cylinders!). */
function createOrganicTreeTrunkGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const mainTrunk = new THREE.CylinderGeometry(0.16, 0.34, 3.0, 8);
  mainTrunk.translate(0, 1.5, 0);
  parts.push(mainTrunk);

  const branchSpecs: Array<[number, number, number, number, number]> = [
    [0.12, 2.55, 0.22, 0.52, 0.35],
    [-0.14, 2.45, -0.18, -0.58, -0.28],
    [0.08, 2.7, -0.24, -0.42, 0.48],
    [-0.18, 2.65, 0.2, 0.48, -0.42],
  ];
  for (const [bx, by, bz, rx, rz] of branchSpecs) {
    const b = new THREE.CylinderGeometry(0.06, 0.14, 1.45, 6);
    b.rotateX(rx);
    b.rotateZ(rz);
    b.translate(bx, by, bz);
    parts.push(b);
  }

  return mergeNormalized(parts);
}

/** Clustered organic tree foliage canopy geometry (6 offset sculpted sub-crowns). */
function createOrganicCanopyGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const clusters: Array<[number, number, number, number]> = [
    [0, 3.9, 0, 1.45],
    [0.95, 3.55, 0.55, 1.08],
    [-0.95, 3.45, 0.45, 1.04],
    [0.55, 3.65, -0.88, 1.06],
    [-0.75, 3.5, -0.78, 0.98],
    [0.1, 4.65, 0.15, 1.02],
  ];
  for (const [cx, cy, cz, r] of clusters) {
    const g = new THREE.IcosahedronGeometry(r, 1);
    g.scale(1.06, 0.84, 1.04);
    g.translate(cx, cy, cz);
    parts.push(g);
  }
  return mergeNormalized(parts);
}

/** Injects GPU wind-sway vertex displacement on instanced foliage canopies. */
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
      float phase = uWindTime * 1.65 + instOrigin.x * 0.11 + instOrigin.z * 0.09;
      transformed.x += sin(phase) * 0.11 * swayMask;
      transformed.z += cos(phase * 0.85) * 0.08 * swayMask;`,
    );
  };
  mat.customProgramCacheKey = () => 'foliage-wind-sway-v1';
  return mat;
}

/** Curved cobra-head streetlamp pole geometry. */
function createCobraStreetlampGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const base = new THREE.CylinderGeometry(0.18, 0.24, 0.65, 8);
  base.translate(0, 0.32, 0);
  parts.push(base);

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.5, 0),
    new THREE.Vector3(0, 5.2, 0),
    new THREE.Vector3(0.25, 6.2, 0),
    new THREE.Vector3(1.1, 6.55, 0),
    new THREE.Vector3(2.15, 6.45, 0),
  ]);
  parts.push(new THREE.TubeGeometry(curve, 12, 0.085, 7, false));

  const hood = new THREE.BoxGeometry(0.75, 0.16, 0.38);
  hood.translate(2.35, 6.42, 0);
  parts.push(hood);

  return mergeNormalized(parts);
}

/** Raised sidewalk block with angled concrete bevel curb so tires never see sharp paper edges. */
function createBeveledSidewalkBlock(width: number, depth: number, height = 0.14): THREE.BufferGeometry {
  const bevel = 0.16;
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
  // ExtrudeGeometry spans z in [-0.04, height-0.04+0.04]; rotate to XZ plane with top strictly at y = height
  geo.rotateX(-Math.PI / 2);
  geo.computeBoundingBox();
  if (geo.boundingBox) {
    const dy = height - geo.boundingBox.max.y;
    geo.translate(0, dy, 0);
  }
  // Planar world-scale UVs so sidewalk tile texture never stretches!
  const pos = geo.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getX(i) / 4.2;
    uv[i * 2 + 1] = pos.getZ(i) / 4.2;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}

/** Downtown glass skyscraper with reflective curtain wall, podium, rooftop HVAC & crown trim. */
function buildSkyscraper(config: {
  width: number;
  depth: number;
  height: number;
  facadeMat: THREE.Material;
  trimMat: THREE.Material;
  accentColor: number;
  signTitle?: string;
  signSub?: string;
}): THREE.Group {
  const g = new THREE.Group();

  // Lobby podium base
  const podiumH = 4.2;
  const podium = new THREE.Mesh(
    new THREE.BoxGeometry(config.width + 0.6, podiumH, config.depth + 0.6),
    config.trimMat,
  );
  podium.position.y = podiumH / 2;
  g.add(podium);

  // Main reflective glass tower shaft
  const tower = new THREE.Mesh(
    new THREE.BoxGeometry(config.width, config.height, config.depth),
    config.facadeMat,
  );
  tower.position.y = config.height / 2;
  g.add(tower);

  // Step-back upper crown + glowing accent band
  const crownH = 2.6;
  const crown = new THREE.Mesh(
    new THREE.BoxGeometry(config.width * 0.78, crownH, config.depth * 0.78),
    config.facadeMat,
  );
  crown.position.y = config.height + crownH / 2;
  g.add(crown);

  const glowBand = new THREE.Mesh(
    new THREE.BoxGeometry(config.width + 0.25, 0.34, config.depth + 0.25),
    new THREE.MeshStandardMaterial({
      color: config.accentColor,
      emissive: config.accentColor,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    }),
  );
  glowBand.position.y = config.height - 0.35;
  g.add(glowBand);

  // Rooftop HVAC units & antenna spire
  const hvac = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.5, 2.4), config.trimMat);
  hvac.position.set(config.width * 0.16, config.height + crownH + 0.75, -config.depth * 0.14);
  g.add(hvac);

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.18, 5.2, 8), config.trimMat);
  spire.position.set(0, config.height + crownH + 2.6, 0);
  g.add(spire);

  if (config.signTitle && config.signSub) {
    const tex = createSignTexture(config.signTitle, config.signSub, '#0f1c28', '#38d9e8');
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(Math.min(config.width * 0.72, 6.4), 1.4, 0.26),
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.28,
        roughness: 0.3,
      }),
    );
    sign.position.set(0, 4.6, config.depth / 2 + 0.42);
    g.add(sign);
  }

  setShadow(g, true, true);
  return g;
}

/** Commercial & Residential multi-story building with brick/stucco cladding, recessed windows & awnings. */
function buildDistrictBuilding(config: {
  width: number;
  depth: number;
  height: number;
  wallMat: THREE.Material;
  roofColor: number;
  trimMat: THREE.Material;
  glassMat: THREE.Material;
  warmWinMat: THREE.Material;
  awningColors?: [string, string];
  signTitle?: string;
  signSub?: string;
  hasWaterTower?: boolean;
}): THREE.Group {
  const g = new THREE.Group();

  const body = new THREE.Mesh(new THREE.BoxGeometry(config.width, config.height, config.depth), config.wallMat);
  body.position.y = config.height / 2;
  g.add(body);

  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(config.width + 0.26, 0.85, config.depth + 0.26),
    config.trimMat,
  );
  plinth.position.y = 0.425;
  g.add(plinth);

  const cornice = new THREE.Mesh(
    new THREE.BoxGeometry(config.width + 0.42, 0.42, config.depth + 0.42),
    config.trimMat,
  );
  cornice.position.y = config.height + 0.18;
  g.add(cornice);

  const roofMat = new THREE.MeshStandardMaterial({ color: config.roofColor, roughness: 0.65 });
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(config.width - 0.32, 0.52, config.depth - 0.32),
    roofMat,
  );
  roof.position.y = config.height + 0.56;
  g.add(roof);

  // Rooftop HVAC or wooden water tower
  if (config.hasWaterTower) {
    const tank = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.15, 2.1, 12),
      new THREE.MeshStandardMaterial({ color: 0x8f6b47, roughness: 0.82 }),
    );
    tank.position.set(config.width * 0.22, config.height + 2.5, -config.depth * 0.2);
    g.add(tank);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.32, 0.9, 12), config.trimMat);
    cap.position.set(config.width * 0.22, config.height + 3.95, -config.depth * 0.2);
    g.add(cap);
  } else {
    const hvac = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.95, 1.4), config.trimMat);
    hvac.position.set(-config.width * 0.2, config.height + 1.22, config.depth * 0.16);
    g.add(hvac);
  }

  // Recessed reflective window bays on front & back
  const floors = Math.max(2, Math.floor(config.height / 3.1));
  const cols = Math.max(2, Math.min(5, Math.floor(config.width / 2.9)));
  const winGeo = new THREE.BoxGeometry(1.22, 1.5, 0.12);
  const sillGeo = new THREE.BoxGeometry(1.42, 0.15, 0.24);

  for (let f = 1; f < floors; f++) {
    const wy = 1.65 + f * 2.95;
    if (wy > config.height - 1.1) continue;
    for (let c = 0; c < cols; c++) {
      const wx = -((cols - 1) * 2.5) / 2 + c * 2.5;
      const mat = (f + c) % 3 === 0 ? config.warmWinMat : config.glassMat;
      const wf = new THREE.Mesh(winGeo, mat);
      wf.position.set(wx, wy, config.depth / 2 + 0.04);
      g.add(wf);

      const sill = new THREE.Mesh(sillGeo, config.trimMat);
      sill.position.set(wx, wy - 0.8, config.depth / 2 + 0.1);
      g.add(sill);

      const wb = wf.clone();
      wb.position.z = -config.depth / 2 - 0.04;
      g.add(wb);
    }
  }

  // Storefront glass bay
  const shopGlass = new THREE.Mesh(
    new THREE.BoxGeometry(config.width * 0.68, 2.35, 0.16),
    config.warmWinMat,
  );
  shopGlass.position.set(0, 1.65, config.depth / 2 + 0.05);
  g.add(shopGlass);

  if (config.awningColors) {
    const awningMat = new THREE.MeshStandardMaterial({
      map: createAwningStripeTexture(config.awningColors[0], config.awningColors[1]),
      roughness: 0.72,
    });
    const awning = new THREE.Mesh(new THREE.BoxGeometry(config.width * 0.78, 0.14, 1.75), awningMat);
    awning.position.set(0, 3.05, config.depth / 2 + 0.82);
    awning.rotation.x = 0.28;
    g.add(awning);
  }

  if (config.signTitle && config.signSub) {
    const tex = createSignTexture(config.signTitle, config.signSub, '#16222e', '#f29f05');
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(Math.min(config.width * 0.62, 4.8), 1.28, 0.22),
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.22,
        roughness: 0.34,
      }),
    );
    sign.position.set(0, 3.92, config.depth / 2 + 0.18);
    g.add(sign);
  }

  setShadow(g, true, true);
  return g;
}

/**
 * Builds the 3x+ expanded, living 4-district city (5x5 road network, 16 blocks),
 * strict zero-z-fighting Y-separated surfaces, instanced organic wind-swaying trees
 * & street furniture, walkable fully decorated Impound Office with Cash Box & staff,
 * arriving customer NPC, and complete solid spatial colliders.
 */
export function buildOpenCityNeighborhood(): OpenCityWorldRig {
  const group = new THREE.Group();
  const collision = new SpatialCollisionWorld();
  const dummy = new THREE.Object3D();
  const windTimeUniform = { value: 0 };

  const roadAxes = CITY_ROAD_AXES;
  const roadW = CITY_ROAD_WIDTH; // 14m

  // =========================================================================
  // 1. GROUND TERRAIN BASE (y = -0.15 strictly below asphalt y = 0.0!)
  // =========================================================================
  const terrain = new THREE.Mesh(
    new THREE.CircleGeometry(420, 64),
    new THREE.MeshStandardMaterial({ color: 0x558e5e, roughness: 0.94, metalness: 0.02 }),
  );
  terrain.rotation.x = -Math.PI / 2;
  terrain.position.y = -0.15;
  terrain.receiveShadow = true;
  group.add(terrain);

  // Stylized scenic horizon hills around outer city perimeter
  const hillMat = new THREE.MeshStandardMaterial({ color: 0x457d5a, roughness: 0.92 });
  const hillSpecs: Array<[number, number, number, number]> = [
    [-215, -195, 78, 36],
    [210, -205, 86, 42],
    [-220, 185, 76, 34],
    [218, 195, 82, 38],
    [0, -238, 105, 44],
    [0, 238, 98, 36],
    [-242, 0, 86, 34],
    [242, 0, 86, 38],
  ];
  for (const [hx, hz, hr, hh] of hillSpecs) {
    const hill = new THREE.Mesh(new THREE.ConeGeometry(hr, hh, 8), hillMat);
    hill.position.set(hx, hh * 0.42 - 0.15, hz);
    group.add(hill);
  }

  // =========================================================================
  // 2. NON-OVERLAPPING ASPHALT ROAD NETWORK (strictly y = 0.0 — zero coplanar overlap!)
  // =========================================================================
  const asphaltNS = createAsphaltPbrSet(1, 3.2);
  const asphaltEW = createAsphaltPbrSet(3.2, 1);
  const asphaltInter = createAsphaltPbrSet(1, 1);

  const roadNSMat = new THREE.MeshStandardMaterial({
    map: asphaltNS.map,
    roughnessMap: asphaltNS.roughnessMap,
    bumpMap: asphaltNS.bumpMap,
    bumpScale: 0.025,
    roughness: 1.0,
    metalness: 0.06,
    envMapIntensity: 0.95,
  });
  const roadEWMat = new THREE.MeshStandardMaterial({
    map: asphaltEW.map,
    roughnessMap: asphaltEW.roughnessMap,
    bumpMap: asphaltEW.bumpMap,
    bumpScale: 0.025,
    roughness: 1.0,
    metalness: 0.06,
    envMapIntensity: 0.95,
  });
  const roadInterMat = new THREE.MeshStandardMaterial({
    map: asphaltInter.map,
    roughnessMap: asphaltInter.roughnessMap,
    bumpMap: asphaltInter.bumpMap,
    bumpScale: 0.02,
    roughness: 1.0,
    metalness: 0.06,
    envMapIntensity: 0.95,
  });

  // 25 intersection squares (14m x 14m) — PlaneGeometry at y = 0.0
  const interGeo = new THREE.PlaneGeometry(roadW, roadW);
  interGeo.rotateX(-Math.PI / 2);
  for (const ix of roadAxes) {
    for (const iz of roadAxes) {
      const m = new THREE.Mesh(interGeo, roadInterMat);
      m.position.set(ix, 0.0, iz);
      m.receiveShadow = true;
      group.add(m);
    }
  }

  // 20 NS road segments + 20 EW road segments between intersections (42m long x 14m wide, zero overlap!)
  const nsSegGeo = new THREE.PlaneGeometry(roadW, CITY_BLOCK_SIZE);
  nsSegGeo.rotateX(-Math.PI / 2);
  const ewSegGeo = new THREE.PlaneGeometry(CITY_BLOCK_SIZE, roadW);
  ewSegGeo.rotateX(-Math.PI / 2);

  const blockCenters1D = [-84, -28, 28, 84];
  for (const rx of roadAxes) {
    for (const bz of blockCenters1D) {
      const seg = new THREE.Mesh(nsSegGeo, roadNSMat);
      seg.position.set(rx, 0.0, bz);
      seg.receiveShadow = true;
      group.add(seg);
    }
  }
  for (const rz of roadAxes) {
    for (const bx of blockCenters1D) {
      const seg = new THREE.Mesh(ewSegGeo, roadEWMat);
      seg.position.set(bx, 0.0, rz);
      seg.receiveShadow = true;
      group.add(seg);
    }
  }

  // =========================================================================
  // 3. ZERO-Z-FIGHTING ROAD MARKINGS (y = 0.025 + polygonOffset + depthWrite: false)
  // =========================================================================
  const yellowMarkingMat = new THREE.MeshStandardMaterial({
    color: 0xf4be37,
    roughness: 0.62,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    depthWrite: false,
  });
  const whiteMarkingMat = new THREE.MeshStandardMaterial({
    color: 0xf0ece2,
    roughness: 0.64,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    depthWrite: false,
  });

  // Yellow center lane dashes
  const dashCoords: Array<[number, number, number]> = [];
  for (const axis of roadAxes) {
    for (const segCenter of blockCenters1D) {
      for (const offset of [-14, -7, 0, 7, 14]) {
        dashCoords.push([axis, segCenter + offset, 0]);
        dashCoords.push([segCenter + offset, axis, Math.PI / 2]);
      }
    }
  }
  const dashGeo = new THREE.PlaneGeometry(0.24, 2.8);
  dashGeo.rotateX(-Math.PI / 2);
  const dashInst = new THREE.InstancedMesh(dashGeo, yellowMarkingMat, dashCoords.length);
  dashCoords.forEach(([x, z, rotY], i) => {
    dummy.position.set(x, 0.025, z);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    dashInst.setMatrixAt(i, dummy.matrix);
  });
  dashInst.receiveShadow = true;
  group.add(dashInst);

  // White crosswalk stripes + stop bars across all 25 intersections
  const crosswalkCoords: Array<[number, number, number]> = [];
  const stopBarCoords: Array<[number, number, number]> = [];
  for (const ix of roadAxes) {
    for (const iz of roadAxes) {
      for (let s = -4.8; s <= 4.9; s += 1.6) {
        if (iz > roadAxes[0]) crosswalkCoords.push([ix + s, iz - 8.6, 0]);
        if (iz < roadAxes[roadAxes.length - 1]) crosswalkCoords.push([ix + s, iz + 8.6, 0]);
        if (ix > roadAxes[0]) crosswalkCoords.push([ix - 8.6, iz + s, Math.PI / 2]);
        if (ix < roadAxes[roadAxes.length - 1]) crosswalkCoords.push([ix + 8.6, iz + s, Math.PI / 2]);
      }
      if (iz > roadAxes[0]) stopBarCoords.push([ix - 3.4, iz - 10.7, 0]);
      if (iz < roadAxes[roadAxes.length - 1]) stopBarCoords.push([ix + 3.4, iz + 10.7, 0]);
      if (ix > roadAxes[0]) stopBarCoords.push([ix - 10.7, iz + 3.4, Math.PI / 2]);
      if (ix < roadAxes[roadAxes.length - 1]) stopBarCoords.push([ix + 10.7, iz - 3.4, Math.PI / 2]);
    }
  }
  const cwGeo = new THREE.PlaneGeometry(0.66, 2.7);
  cwGeo.rotateX(-Math.PI / 2);
  const cwInst = new THREE.InstancedMesh(cwGeo, whiteMarkingMat, crosswalkCoords.length);
  crosswalkCoords.forEach(([x, z, rotY], i) => {
    dummy.position.set(x, 0.025, z);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    cwInst.setMatrixAt(i, dummy.matrix);
  });
  cwInst.receiveShadow = true;
  group.add(cwInst);

  const stopGeo = new THREE.PlaneGeometry(5.6, 0.45);
  stopGeo.rotateX(-Math.PI / 2);
  const stopInst = new THREE.InstancedMesh(stopGeo, whiteMarkingMat, stopBarCoords.length);
  stopBarCoords.forEach(([x, z, rotY], i) => {
    dummy.position.set(x, 0.025, z);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    stopInst.setMatrixAt(i, dummy.matrix);
  });
  stopInst.receiveShadow = true;
  group.add(stopInst);

  // =========================================================================
  // 4. BEVELED RAISED SIDEWALK BLOCKS (top strictly at y = 0.14)
  // =========================================================================
  const sidewalkPbr = createSidewalkPbrSet(1, 1);
  const sidewalkMat = new THREE.MeshStandardMaterial({
    map: sidewalkPbr.map,
    roughnessMap: sidewalkPbr.roughnessMap,
    bumpMap: sidewalkPbr.bumpMap,
    bumpScale: 0.022,
    roughness: 1.0,
    metalness: 0.03,
  });

  const blockSidewalkGeo = createBeveledSidewalkBlock(CITY_BLOCK_SIZE, CITY_BLOCK_SIZE, 0.14);

  // Impound Yard occupies block (28, -28) — skip generic sidewalk there so yard concrete sits cleanly at y = 0.14!
  for (const bx of blockCenters1D) {
    for (const bz of blockCenters1D) {
      if (bx === 28 && bz === -28) continue;
      const pad = new THREE.Mesh(blockSidewalkGeo, sidewalkMat);
      pad.position.set(bx, 0, bz);
      pad.receiveShadow = true;
      group.add(pad);
    }
  }

  // Outer perimeter promenade sidewalks (y = 0.14)
  const outerNSGeo = createBeveledSidewalkBlock(8, 254, 0.14);
  const outerEWGeo = createBeveledSidewalkBlock(238, 8, 0.14);
  for (const sign of [-1, 1]) {
    const nsWalk = new THREE.Mesh(outerNSGeo, sidewalkMat);
    nsWalk.position.set(sign * 123, 0, 0);
    nsWalk.receiveShadow = true;
    group.add(nsWalk);

    const ewWalk = new THREE.Mesh(outerEWGeo, sidewalkMat);
    ewWalk.position.set(0, 0, sign * 123);
    ewWalk.receiveShadow = true;
    group.add(ewWalk);
  }

  // =========================================================================
  // 5. CAR DUMP / IMPOUND YARD DISTRICT — BLOCK (28, -28) (x: +7..+49, z: -49..-7)
  // =========================================================================
  const yardSlabGeo = createBeveledSidewalkBlock(CITY_BLOCK_SIZE, CITY_BLOCK_SIZE, 0.14);
  // Map UVs [0..1] cleanly across the 42x42 impound yard surface texture!
  const yPos = yardSlabGeo.getAttribute('position');
  const yUv = new Float32Array(yPos.count * 2);
  for (let i = 0; i < yPos.count; i++) {
    yUv[i * 2] = (yPos.getX(i) + CITY_BLOCK_SIZE / 2) / CITY_BLOCK_SIZE;
    yUv[i * 2 + 1] = 1 - (yPos.getZ(i) + CITY_BLOCK_SIZE / 2) / CITY_BLOCK_SIZE;
  }
  yardSlabGeo.setAttribute('uv', new THREE.BufferAttribute(yUv, 2));

  const yardPad = new THREE.Mesh(
    yardSlabGeo,
    new THREE.MeshStandardMaterial({
      map: createImpoundYardSurfaceTexture(6),
      roughness: 0.84,
      metalness: 0.05,
    }),
  );
  yardPad.position.set(28, 0, -28);
  yardPad.receiveShadow = true;
  group.add(yardPad);

  // Glowing Drop-Off Bay inside south-west entrance (strictly y = 0.165 with polygonOffset!)
  const dropOffCenter = new THREE.Vector3(19.5, 0.165, -19.0);
  const dropOffPad = new THREE.Mesh(
    new THREE.PlaneGeometry(9.2, 10.6),
    new THREE.MeshStandardMaterial({
      map: createDropOffPadTexture(),
      emissive: new THREE.Color(0x3ad67a),
      emissiveIntensity: 0.18,
      roughness: 0.48,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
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
    opacity: 0.68,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const dropRing = new THREE.Mesh(new THREE.RingGeometry(4.8, 5.25, 36), dropRingMat);
  dropRing.rotation.x = -Math.PI / 2;
  dropRing.position.set(dropOffCenter.x, 0.19, dropOffCenter.z);
  group.add(dropRing);

  const dropBeamMat = new THREE.MeshBasicMaterial({
    color: 0x48e08a,
    transparent: true,
    opacity: 0.12,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const dropBeam = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.7, 9.0, 24, 1, true), dropBeamMat);
  dropBeam.position.set(dropOffCenter.x, 4.65, dropOffCenter.z);
  group.add(dropBeam);

  // Overhead Steel Gantry & Sliding Chain-Link Gate at South Entrance (x = 12..27, z = -7.8)
  const gantryMat = new THREE.MeshStandardMaterial({ color: 0x223242, roughness: 0.42, metalness: 0.68 });
  for (const gx of [12.5, 26.5]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.7, 6.4, 0.7), gantryMat);
    pillar.position.set(gx, 3.3, -7.8);
    pillar.castShadow = true;
    group.add(pillar);
    collision.addBox(gx, -7.8, 0.75, 0.75, 0.12);
  }
  const gantryBeam = new THREE.Mesh(new THREE.BoxGeometry(14.8, 0.62, 0.72), gantryMat);
  gantryBeam.position.set(19.5, 6.25, -7.8);
  gantryBeam.castShadow = true;
  group.add(gantryBeam);

  // Sliding steel gate parked slightly retracted to the left side of the wide opening
  const slidingGate = new THREE.Mesh(
    new THREE.BoxGeometry(4.2, 2.3, 0.16),
    new THREE.MeshStandardMaterial({ color: 0x3b4d5e, roughness: 0.48, metalness: 0.72 }),
  );
  slidingGate.position.set(10.0, 1.32, -7.8);
  slidingGate.castShadow = true;
  group.add(slidingGate);
  collision.addBox(10.0, -7.8, 4.2, 0.35, 0.1);

  const yardSignTex = createSignTexture('HOOKLINE CAR DUMP', 'IMPOUND & DROP-OFF BAY', '#14202c', '#f29f05');
  const yardSign = new THREE.Mesh(
    new THREE.BoxGeometry(9.0, 2.35, 0.3),
    new THREE.MeshStandardMaterial({
      map: yardSignTex,
      emissiveMap: yardSignTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.28,
      roughness: 0.28,
    }),
  );
  yardSign.position.set(19.5, 7.75, -7.65);
  group.add(yardSign);

  // 2 Yard Floodlight Towers (NW & NE corners of yard)
  const floodLampMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e2,
    emissive: 0xffe6a3,
    emissiveIntensity: 2.2,
    roughness: 0.15,
  });
  for (const [fx, fz] of [
    [9.0, -46.5],
    [47.0, -46.5],
  ]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 10.5, 8), gantryMat);
    pole.position.set(fx, 5.4, fz);
    pole.castShadow = true;
    group.add(pole);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.38, 0.45), floodLampMat);
    bar.position.set(fx, 10.6, fz + 0.3);
    group.add(bar);
    collision.addCircle(fx, fz, 0.35);
  }

  // Impound Yard Chain-Link Perimeter Fence (leaving wide South & West drive-in openings!)
  const fencePostMat = new THREE.MeshStandardMaterial({ color: 0x354656, roughness: 0.45, metalness: 0.72 });
  const fenceMeshMat = new THREE.MeshStandardMaterial({
    color: 0x8ea4b5,
    roughness: 0.48,
    metalness: 0.68,
    transparent: true,
    opacity: 0.3,
    side: THREE.DoubleSide,
  });

  const fencePosts: Array<[number, number]> = [];
  for (let fx = 8.0; fx <= 48.2; fx += 4.0) fencePosts.push([fx, -48.0]); // North
  for (let fz = -44.0; fz <= -7.8; fz += 4.0) fencePosts.push([48.0, fz]); // East
  for (let fz = -44.0; fz <= -28.0; fz += 4.0) fencePosts.push([8.0, fz]); // West-North
  fencePosts.push([8.0, -11.5], [8.0, -7.8]); // West-South
  for (let fx = 28.5; fx <= 48.0; fx += 4.0) fencePosts.push([fx, -7.8]); // South-East

  const fencePostInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.085, 0.085, 2.6, 8),
    fencePostMat,
    fencePosts.length,
  );
  fencePosts.forEach(([fx, fz], i) => {
    dummy.position.set(fx, 1.44, fz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    fencePostInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(fx, fz, 0.16);
  });
  fencePostInst.castShadow = true;
  group.add(fencePostInst);

  // Fence mesh panels + solid colliders
  const addFenceRun = (cx: number, cz: number, len: number, rotY: number) => {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(len, 2.4), fenceMeshMat);
    panel.position.set(cx, 1.38, cz);
    panel.rotation.y = rotY;
    group.add(panel);
    if (Math.abs(rotY) < 0.1) {
      collision.addBox(cx, cz, len, 0.4, 0.1);
    } else {
      collision.addBox(cx, cz, 0.4, len, 0.1);
    }
  };
  addFenceRun(28.0, -48.0, 40.0, 0); // North fence
  addFenceRun(48.0, -28.0, 40.2, Math.PI / 2); // East fence
  addFenceRun(8.0, -38.0, 20.0, Math.PI / 2); // West-North fence (leaves z = -28..-11.5 open!)
  addFenceRun(38.0, -7.8, 20.0, 0); // South-East fence (leaves x = 12.5..26.5 wide open!)

  // 6 Numbered Impound Storage Bays along north fence
  const impoundBays: ImpoundBaySlot[] = [0, 1, 2, 3, 4, 5].map((i) => ({
    x: 12.4 + i * 6.2,
    z: -42.2,
    rotY: 0,
  }));

  // =========================================================================
  // 6. WALKABLE, FULLY DECORATED IMPOUND OFFICE + CASH BOX + STAFF + ARRIVING CUSTOMER
  // =========================================================================
  // Footprint: x in [33.5 .. 45.5] (12m wide), z in [-26.5 .. -13.5] (13m deep)
  // Wide open entrance doorway on WEST wall (x = 33.5) from z = -22.2 to z = -18.8 (3.4m wide!)
  const officeMinX = 33.5;
  const officeMaxX = 45.5;
  const officeMinZ = -26.5;
  const officeMaxZ = -13.5;
  const wallH = 4.2;
  const wallT = 0.36;

  const officeGroup = new THREE.Group();
  group.add(officeGroup);

  const officeExtWallMat = applyStylizedRim(
    new THREE.MeshStandardMaterial({ color: 0xeee4d2, roughness: 0.72 }),
    0xfff1c8,
    0.2,
  );
  const officeTrimMat = new THREE.MeshStandardMaterial({ color: 0x223446, roughness: 0.48, metalness: 0.45 });
  const woodCounterMat = new THREE.MeshStandardMaterial({ color: 0x7c5434, roughness: 0.56, metalness: 0.08 });
  const metalDeskMat = new THREE.MeshStandardMaterial({ color: 0x3b4a58, roughness: 0.38, metalness: 0.62 });
  const securityGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0xbce6f5,
    roughness: 0.06,
    metalness: 0.08,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.34,
  });

  // Interior tiled concrete floor (y = 0.165 with polygonOffset so zero flicker against yardPad y = 0.14)
  const officeFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(officeMaxX - officeMinX - 0.1, officeMaxZ - officeMinZ - 0.1),
    new THREE.MeshStandardMaterial({
      map: createOfficeTileTexture(6, 6),
      roughness: 0.62,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  officeFloor.rotation.x = -Math.PI / 2;
  officeFloor.position.set((officeMinX + officeMaxX) / 2, 0.165, (officeMinZ + officeMaxZ) / 2);
  officeFloor.receiveShadow = true;
  officeGroup.add(officeFloor);

  // Helper to build a solid office wall segment + register exact AABB collider
  const addOfficeWall = (cx: number, cz: number, w: number, d: number, h = wallH, yBase = 0.14) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), officeExtWallMat);
    mesh.position.set(cx, yBase + h / 2, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    officeGroup.add(mesh);
    if (yBase < 1.2) {
      collision.addBox(cx, cz, w, d, 0.06);
    }
  };

  // North, East, South solid walls
  addOfficeWall(39.5, officeMinZ, 12.0, wallT); // North
  addOfficeWall(officeMaxX, -20.0, wallT, 13.0); // East
  addOfficeWall(39.5, officeMaxZ, 12.0, wallT); // South

  // West wall split cleanly around the 3.4m wide open doorway (z = -22.2 .. -18.8)
  addOfficeWall(officeMinX, -24.35, wallT, 4.3); // West-North segment (z: -26.5 .. -22.2)
  addOfficeWall(officeMinX, -16.15, wallT, 5.3); // West-South segment (z: -18.8 .. -13.5)
  // Doorway header transom overhead (yBase = 3.1 so NO floor collider blocks entry!)
  addOfficeWall(officeMinX, -20.5, wallT, 3.4, 1.24, 3.1);

  // Door frame posts & striped entrance awning + glowing "IMPOUND OFFICE" sign
  for (const dz of [-22.2, -18.8]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.46, 3.1, 0.16), officeTrimMat);
    jamb.position.set(officeMinX, 1.68, dz);
    officeGroup.add(jamb);
  }
  const officeAwning = new THREE.Mesh(
    new THREE.BoxGeometry(2.1, 0.14, 5.0),
    new THREE.MeshStandardMaterial({
      map: createAwningStripeTexture('#f29f05', '#1d2b38'),
      roughness: 0.7,
    }),
  );
  officeAwning.position.set(officeMinX - 1.0, 3.42, -20.5);
  officeAwning.rotation.z = 0.24;
  officeAwning.castShadow = true;
  officeGroup.add(officeAwning);

  const officeSignTex = createSignTexture('IMPOUND OFFICE', 'WALK-IN COUNTER & PAYOUTS', '#14202c', '#38d9e8');
  const officeSign = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 1.15, 5.2),
    new THREE.MeshStandardMaterial({
      map: officeSignTex,
      emissiveMap: officeSignTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.28,
      roughness: 0.3,
    }),
  );
  officeSign.position.set(officeMinX - 0.2, 4.95, -20.5);
  officeGroup.add(officeSign);

  // Large South & West exterior windows (glass inserts mounted cleanly on exterior)
  const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.65, 3.1), securityGlassMat);
  frontGlass.position.set(officeMinX, 2.2, -16.1);
  officeGroup.add(frontGlass);

  // Roof overhang + ceiling fluorescent light fixtures + warm interior point light
  const officeRoof = new THREE.Mesh(new THREE.BoxGeometry(13.2, 0.42, 14.2), officeTrimMat);
  officeRoof.position.set(39.5, 4.55, -20.0);
  officeRoof.castShadow = true;
  officeRoof.receiveShadow = true;
  officeGroup.add(officeRoof);

  const fluorMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e6,
    emissive: 0xffe8b5,
    emissiveIntensity: 2.2,
    roughness: 0.2,
  });
  for (const [lx, lz] of [
    [36.5, -20.0],
    [42.2, -20.0],
  ]) {
    const fixture = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 3.2), fluorMat);
    fixture.position.set(lx, 4.28, lz);
    officeGroup.add(fixture);
  }
  const interiorLight = new THREE.PointLight(0xffebc2, 2.4, 16, 1.6);
  interiorLight.position.set(39.6, 3.65, -20.0);
  officeGroup.add(interiorLight);

  // --- DECORATED INTERIOR FURNISHINGS ---
  // 1. Main Wood & Steel Service Counter dividing Lobby (west x < 38.8) and Staff Zone (east x > 39.8)
  // Runs z = -25.8 .. -17.2 (leaves clean 3.4m walk-through staff gap at z = -17.2 .. -13.8!)
  const counterBase = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.05, 8.6), woodCounterMat);
  counterBase.position.set(39.3, 0.69, -21.5);
  counterBase.castShadow = true;
  counterBase.receiveShadow = true;
  officeGroup.add(counterBase);
  collision.addBox(39.3, -21.5, 0.95, 8.6, 0.06);

  const counterTop = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.1, 8.8), metalDeskMat);
  counterTop.position.set(39.3, 1.24, -21.5);
  counterTop.receiveShadow = true;
  officeGroup.add(counterTop);

  // Glass security screen atop the counter with circular voice grille & pass-through tray
  const secGlass = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.45, 5.2), securityGlassMat);
  secGlass.position.set(39.05, 2.02, -21.8);
  officeGroup.add(secGlass);
  for (const pz of [-24.4, -21.8, -19.2]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.5, 8), metalDeskMat);
    post.position.set(39.05, 2.02, pz);
    officeGroup.add(post);
  }
  const speakerRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.16, 0.11, 14),
    new THREE.MeshStandardMaterial({ color: 0xc8d2dc, roughness: 0.25, metalness: 0.85 }),
  );
  speakerRing.rotation.z = Math.PI / 2;
  speakerRing.position.set(39.05, 1.88, -20.5);
  officeGroup.add(speakerRing);

  // 2. Dual Computer Monitors with glowing Dispatch OS screen + keyboard + coffee mug + clipboard
  const monitorTex = createDispatchMonitorTexture();
  const monitorScreenMat = new THREE.MeshStandardMaterial({
    map: monitorTex,
    emissiveMap: monitorTex,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.72,
    roughness: 0.2,
  });
  for (const mz of [-22.6, -21.75]) {
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.22, 0.18), metalDeskMat);
    stand.position.set(39.55, 1.38, mz);
    officeGroup.add(stand);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.48, 0.74), metalDeskMat);
    frame.position.set(39.55, 1.66, mz);
    frame.rotation.y = mz < -22 ? -0.18 : 0.18;
    officeGroup.add(frame);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.4), monitorScreenMat);
    screen.position.set(39.6, 1.66, mz);
    screen.rotation.y = Math.PI / 2 + (mz < -22 ? -0.18 : 0.18);
    officeGroup.add(screen);
  }
  const keyboard = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.56), metalDeskMat);
  keyboard.position.set(39.72, 1.31, -22.15);
  officeGroup.add(keyboard);

  // Coffee mug + yellow clipboard on counter
  const mug = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.05, 0.13, 10),
    new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.35 }),
  );
  mug.position.set(39.68, 1.35, -20.85);
  officeGroup.add(mug);
  const clipboard = new THREE.Mesh(
    new THREE.BoxGeometry(0.26, 0.025, 0.34),
    new THREE.MeshStandardMaterial({ color: 0xb8804a, roughness: 0.65 }),
  );
  clipboard.position.set(39.5, 1.31, -20.3);
  clipboard.rotation.y = 0.2;
  officeGroup.add(clipboard);

  // 3. PHYSICAL DETAILED CASH BOX / REGISTER sitting on south end of counter (x = 39.42, z = -18.5)
  const cashBoxPos = new THREE.Vector3(39.42, 1.29, -18.5);
  const cashBoxGroup = new THREE.Group();
  cashBoxGroup.position.copy(cashBoxPos);
  officeGroup.add(cashBoxGroup);

  const registerBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.58, 0.18, 0.56),
    new THREE.MeshStandardMaterial({ color: 0x1e2b36, roughness: 0.35, metalness: 0.72 }),
  );
  registerBase.position.y = 0.09;
  cashBoxGroup.add(registerBase);

  const registerUpper = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.24, 0.48),
    new THREE.MeshStandardMaterial({ color: 0x2a3b4a, roughness: 0.32, metalness: 0.68 }),
  );
  registerUpper.position.set(-0.04, 0.28, 0);
  cashBoxGroup.add(registerUpper);

  // Glowing green price readout screen on top of register
  const registerDisplayMat = new THREE.MeshStandardMaterial({
    color: 0x48e08a,
    emissive: 0x3ad67a,
    emissiveIntensity: 1.5,
    roughness: 0.2,
  });
  const registerDisplay = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.34), registerDisplayMat);
  registerDisplay.position.set(-0.18, 0.46, 0);
  cashBoxGroup.add(registerDisplay);

  // Animated Sliding Cash Drawer with green stacks of bills inside!
  const cashDrawerGroup = new THREE.Group();
  cashDrawerGroup.position.set(0.06, 0.08, 0);
  cashBoxGroup.add(cashDrawerGroup);

  const drawerTray = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.11, 0.46),
    new THREE.MeshStandardMaterial({ color: 0x364452, roughness: 0.42, metalness: 0.6 }),
  );
  cashDrawerGroup.add(drawerTray);

  const billMat = new THREE.MeshStandardMaterial({
    color: 0x45b868,
    emissive: 0x2d8a4e,
    emissiveIntensity: 0.35,
    roughness: 0.6,
  });
  for (const bz of [-0.12, 0, 0.12]) {
    const bills = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.1), billMat);
    bills.position.set(0.05, 0.05, bz);
    cashDrawerGroup.add(bills);
  }

  // Subtle floating emerald indicator above Cash Box (visible ONLY when cash is ready to collect!)
  const cashBeacon = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.2, 0),
    new THREE.MeshStandardMaterial({
      color: 0x48e08a,
      emissive: 0x3ad67a,
      emissiveIntensity: 2.0,
      roughness: 0.2,
    }),
  );
  cashBeacon.position.set(0, 0.88, 0);
  cashBeacon.visible = false;
  cashBoxGroup.add(cashBeacon);

  // 4. Swivel chair, filing cabinets, wall corkboard, key rack & potted plant
  const chairSeat = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.1, 0.56), officeTrimMat);
  chairSeat.position.set(41.2, 0.66, -21.8);
  officeGroup.add(chairSeat);
  const chairBack = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.62, 0.52), officeTrimMat);
  chairBack.position.set(41.48, 1.0, -21.8);
  officeGroup.add(chairBack);
  const chairStem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.22, 0.52, 8), metalDeskMat);
  chairStem.position.set(41.2, 0.38, -21.8);
  officeGroup.add(chairStem);

  // Filing cabinets along back East wall
  for (const fz of [-24.6, -23.6, -22.6]) {
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.55, 0.82), metalDeskMat);
    cab.position.set(44.7, 0.94, fz);
    cab.castShadow = true;
    officeGroup.add(cab);
  }
  collision.addBox(44.7, -23.6, 0.85, 2.9, 0.06);

  // Wall corkboard with pinned violation notices on North interior wall
  const corkboard = new THREE.Mesh(
    new THREE.BoxGeometry(2.4, 1.45, 0.08),
    new THREE.MeshStandardMaterial({ map: createCorkboardTexture(), roughness: 0.78 }),
  );
  corkboard.position.set(41.8, 2.25, officeMinZ + 0.24);
  officeGroup.add(corkboard);

  // Wall key rack on East interior wall
  const keyRack = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 1.5), woodCounterMat);
  keyRack.position.set(officeMaxX - 0.24, 2.1, -18.5);
  officeGroup.add(keyRack);

  // Potted office plant in lobby corner
  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.2, 0.45, 10),
    new THREE.MeshStandardMaterial({ color: 0xb85e3c, roughness: 0.78 }),
  );
  pot.position.set(34.7, 0.39, -14.7);
  officeGroup.add(pot);
  const plantLeaf = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.42, 1),
    new THREE.MeshStandardMaterial({ color: 0x3b8c52, roughness: 0.7 }),
  );
  plantLeaf.position.set(34.7, 0.88, -14.7);
  officeGroup.add(plantLeaf);
  collision.addCircle(34.7, -14.7, 0.42);

  // Floor highlight rings: Staff Desk spot behind counter + Lobby welcome mat
  const serviceDeskPos = new THREE.Vector3(41.2, 0.19, -19.8);
  const deskRingMat = new THREE.MeshBasicMaterial({
    color: 0x38d9e8,
    transparent: true,
    opacity: 0.62,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const deskRing = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.08, 28), deskRingMat);
  deskRing.rotation.x = -Math.PI / 2;
  deskRing.position.copy(serviceDeskPos);
  officeGroup.add(deskRing);

  // 5. PERMANENT YARD ATTENDANT / COWORKER NPC ("Sam") — always present inside office!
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
  attendantNpc.root.position.set(42.5, 0.165, -23.4);
  attendantNpc.root.rotation.y = -Math.PI * 0.65;
  officeGroup.add(attendantNpc.root);
  collision.addCircle(42.5, -23.4, 0.46);

  // 6. VISIBLE ARRIVING CUSTOMER NPC (physically walks from yard gate -> doorway -> front of counter!)
  const customerWaypoints: THREE.Vector3[] = [
    new THREE.Vector3(23.5, 0.14, -5.5), // Outside south gantry gate
    new THREE.Vector3(23.8, 0.14, -12.8), // Straight through open gantry clearance
    new THREE.Vector3(31.2, 0.14, -20.5), // Just outside open office doorway
    new THREE.Vector3(36.4, 0.165, -20.5), // Inside office lobby
    new THREE.Vector3(37.9, 0.165, -20.5), // Standing right at glass service counter!
  ];

  const customerPalettes = [
    { topColor: 0xd44b38, pantsColor: 0x25384a, skinColor: 0xf0c29e, hairColor: 0x2e2118, hairStyle: 'bob' as const },
    { topColor: 0x2d7f9c, pantsColor: 0x2d3238, skinColor: 0xc98f68, hairColor: 0x1a1715, hairStyle: 'swept' as const },
    { topColor: 0x4b8a58, pantsColor: 0x2a3644, skinColor: 0xf3cca8, hairColor: 0x8a522b, hairStyle: 'short' as const },
  ];
  let customerPaletteIdx = 0;

  let arrivingCustomer: DriverCharacterRig = buildDetailedCharacter(customerPalettes[0]);
  arrivingCustomer.root.visible = false;
  officeGroup.add(arrivingCustomer.root);

  const customerBeacon = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.24, 0),
    new THREE.MeshStandardMaterial({
      color: 0xffbe3b,
      emissive: 0xffa600,
      emissiveIntensity: 1.9,
      roughness: 0.18,
    }),
  );
  customerBeacon.position.y = 2.28;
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
  // 7. SHARED ARCHITECTURAL PBR MATERIALS & 4-DISTRICT CITY BUILDINGS (15 BLOCKS!)
  // =========================================================================
  const skyscraperBluePbr = createSkyscraperFacadePbrSet('#1c3c56', '#334656', 2, 5);
  const skyscraperTealPbr = createSkyscraperFacadePbrSet('#1b454d', '#2d3f4a', 2, 5);
  const skyscraperGoldPbr = createSkyscraperFacadePbrSet('#2d3e4f', '#524b42', 2, 4);

  const skyMatBlue = new THREE.MeshPhysicalMaterial({
    map: skyscraperBluePbr.map,
    roughnessMap: skyscraperBluePbr.roughnessMap,
    bumpMap: skyscraperBluePbr.bumpMap,
    bumpScale: 0.05,
    roughness: 1.0,
    metalness: 0.72,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.65,
  });
  const skyMatTeal = new THREE.MeshPhysicalMaterial({
    map: skyscraperTealPbr.map,
    roughnessMap: skyscraperTealPbr.roughnessMap,
    bumpMap: skyscraperTealPbr.bumpMap,
    bumpScale: 0.05,
    roughness: 1.0,
    metalness: 0.68,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.65,
  });
  const skyMatGold = new THREE.MeshPhysicalMaterial({
    map: skyscraperGoldPbr.map,
    roughnessMap: skyscraperGoldPbr.roughnessMap,
    bumpMap: skyscraperGoldPbr.bumpMap,
    bumpScale: 0.05,
    roughness: 1.0,
    metalness: 0.65,
    clearcoat: 0.75,
    clearcoatRoughness: 0.1,
    envMapIntensity: 1.5,
  });

  const claddingPalette = [
    createBuildingCladdingPbrSet('#e8c9a0', '#c79f70', false),
    createBuildingCladdingPbrSet('#c96f52', '#a14b34', true),
    createBuildingCladdingPbrSet('#dde0d8', '#b8beb3', false),
    createBuildingCladdingPbrSet('#8eb2b0', '#698e8c', false),
    createBuildingCladdingPbrSet('#d89c6a', '#b07446', true),
    createBuildingCladdingPbrSet('#ebe0c8', '#ccb998', false),
  ].map((pbr) =>
    new THREE.MeshStandardMaterial({
      map: pbr.map,
      roughnessMap: pbr.roughnessMap,
      bumpMap: pbr.bumpMap,
      bumpScale: 0.035,
      roughness: 1.0,
      metalness: 0.04,
    }),
  );

  const sharedTrimMat = new THREE.MeshStandardMaterial({ color: 0x354452, roughness: 0.48, metalness: 0.35 });
  const lightTrimMat = new THREE.MeshStandardMaterial({ color: 0xe8e0d0, roughness: 0.62 });
  const dayGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x1e445e,
    roughness: 0.06,
    metalness: 0.35,
    clearcoat: 1.0,
    envMapIntensity: 1.65,
  });
  const warmWinMat = new THREE.MeshStandardMaterial({
    color: 0xffd98e,
    emissive: 0xffbc52,
    emissiveIntensity: 0.55,
    roughness: 0.18,
    metalness: 0.25,
  });

  const placeSolidBuilding = (
    mesh: THREE.Group,
    x: number,
    z: number,
    rotY: number,
    w: number,
    d: number,
  ) => {
    mesh.position.set(x, 0.14, z);
    mesh.rotation.y = rotY;
    group.add(mesh);
    const rotated = Math.abs(Math.sin(rotY)) > 0.7;
    collision.addBox(x, z, rotated ? d : w, rotated ? w : d, 0.22);
  };

  // --- DISTRICT 1: DOWNTOWN CORE (NW 4 blocks: (-84,-84), (-28,-84), (-84,-28), (-28,-28)) ---
  const downtownBlocks: Array<{
    bx: number;
    bz: number;
    sign1: [string, string];
    sign2?: [string, string];
  }> = [
    { bx: -28, bz: -28, sign1: ['SUNCREST BANK', 'DOWNTOWN PLAZA'], sign2: ['NEXUS TOWER', 'MEDIA & TECH'] },
    { bx: -84, bz: -28, sign1: ['METRO PLAZA', 'CORPORATE HQ'] },
    { bx: -28, bz: -84, sign1: ['APEX TOWER', 'FINANCIAL CENTER'] },
    { bx: -84, bz: -84, sign1: ['SKYLINE SUITES', 'EXECUTIVE OFFICES'] },
  ];
  downtownBlocks.forEach((blk, idx) => {
    const skyMats = [skyMatBlue, skyMatTeal, skyMatGold];
    const accents = [0x38d9e8, 0xffbe3b, 0x48e08a, 0xff6b4a];

    // Primary tall skyscraper
    const t1 = buildSkyscraper({
      width: 15.5,
      depth: 14.5,
      height: 28 + (idx % 3) * 6,
      facadeMat: skyMats[idx % skyMats.length],
      trimMat: sharedTrimMat,
      accentColor: accents[idx % accents.length],
      signTitle: blk.sign1[0],
      signSub: blk.sign1[1],
    });
    placeSolidBuilding(t1, blk.bx - 8.0, blk.bz - 7.5, 0, 15.5, 14.5);

    // Secondary companion glass tower
    const t2 = buildSkyscraper({
      width: 13.5,
      depth: 13.0,
      height: 21 + ((idx + 1) % 3) * 5,
      facadeMat: skyMats[(idx + 1) % skyMats.length],
      trimMat: sharedTrimMat,
      accentColor: accents[(idx + 2) % accents.length],
      signTitle: blk.sign2?.[0],
      signSub: blk.sign2?.[1],
    });
    placeSolidBuilding(t2, blk.bx + 9.0, blk.bz + 8.5, Math.PI / 2, 13.5, 13.0);

    // Mid-rise accent building
    const t3 = buildDistrictBuilding({
      width: 12.0,
      depth: 10.5,
      height: 12.5,
      wallMat: claddingPalette[2],
      roofColor: 0x35485a,
      trimMat: sharedTrimMat,
      glassMat: dayGlassMat,
      warmWinMat,
      awningColors: ['#2da8b8', '#f7f3e9'],
    });
    placeSolidBuilding(t3, blk.bx + 9.0, blk.bz - 9.5, Math.PI, 12.0, 10.5);
  });

  // --- DISTRICT 2: COMMERCIAL STRIP (SW 4 blocks: (-84,28), (-28,28), (-84,84), (-28,84)) ---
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
      roof: number;
      awning?: [string, string];
      sign?: [string, string];
    }>;
  }> = [
    {
      bx: -28,
      bz: 28,
      shops: [
        { dx: -9.5, dz: -9.5, rotY: Math.PI, w: 12.5, d: 10.0, h: 9.2, matIdx: 3, roof: 0xd97d3a, awning: ['#f29f05', '#1d2b38'], sign: ['APEX AUTO', 'TIRES & HYDRAULICS'] },
        { dx: 9.5, dz: -9.5, rotY: Math.PI / 2, w: 11.5, d: 10.0, h: 11.0, matIdx: 0, roof: 0xc45638, awning: ['#2da8b8', '#f7f3e9'], sign: ['SUNCREST CAFE', 'ROASTERS & BAKERY'] },
        { dx: -9.5, dz: 10.0, rotY: -Math.PI / 2, w: 12.0, d: 9.8, h: 10.2, matIdx: 1, roof: 0x3b6070, awning: ['#e0523c', '#f7f3e9'], sign: ['HARBOR MARKET', 'FRESH GOODS'] },
        { dx: 9.5, dz: 10.0, rotY: 0, w: 12.5, d: 9.5, h: 12.4, matIdx: 5, roof: 0xba5536 },
      ],
    },
    {
      bx: -84,
      bz: 28,
      shops: [
        { dx: -9.0, dz: -9.0, rotY: Math.PI, w: 13.0, d: 10.2, h: 8.6, matIdx: 4, roof: 0x355c6e, awning: ['#e0523c', '#fff3e0'], sign: ['NEON DINER', '24HR GRILL'] },
        { dx: 9.5, dz: -9.0, rotY: Math.PI / 2, w: 12.0, d: 9.6, h: 13.0, matIdx: 2, roof: 0xc9603c, sign: ['MIDTOWN GEAR', 'PARTS & SERVICE'] },
        { dx: 0, dz: 10.2, rotY: 0, w: 24.0, d: 10.5, h: 10.5, matIdx: 0, roof: 0x3b5f72, awning: ['#48a868', '#f7f3e9'], sign: ['WESTSIDE MALL', 'SHOPS & CINEMA'] },
      ],
    },
    {
      bx: -28,
      bz: 84,
      shops: [
        { dx: -9.5, dz: -9.5, rotY: Math.PI, w: 12.5, d: 9.5, h: 10.5, matIdx: 1, roof: 0x2f5364, awning: ['#f29f05', '#f7f3e9'], sign: ['BREEZE BISTRO', 'COASTAL KITCHEN'] },
        { dx: 9.5, dz: -9.5, rotY: Math.PI, w: 12.0, d: 9.8, h: 12.0, matIdx: 5, roof: 0xc25436, sign: ['BAYVIEW PHARM', 'OPEN LATE'] },
        { dx: 0, dz: 9.8, rotY: 0, w: 22.0, d: 10.0, h: 14.2, matIdx: 3, roof: 0x395869 },
      ],
    },
    {
      bx: -84,
      bz: 84,
      shops: [
        { dx: -9.5, dz: -9.0, rotY: -Math.PI / 2, w: 12.0, d: 10.0, h: 9.8, matIdx: 0, roof: 0xc75c3a, awning: ['#2da8b8', '#f7f3e9'], sign: ['CORNER MART', 'EXPRESS'] },
        { dx: 9.5, dz: -9.0, rotY: Math.PI, w: 12.0, d: 10.0, h: 11.4, matIdx: 4, roof: 0x3b6575 },
        { dx: 0, dz: 10.0, rotY: 0, w: 23.0, d: 10.0, h: 12.6, matIdx: 1, roof: 0x2e4a5c },
      ],
    },
  ];
  for (const blk of commercialSpecs) {
    blk.shops.forEach((s, idx) => {
      const b = buildDistrictBuilding({
        width: s.w,
        depth: s.d,
        height: s.h,
        wallMat: claddingPalette[s.matIdx],
        roofColor: s.roof,
        trimMat: lightTrimMat,
        glassMat: dayGlassMat,
        warmWinMat,
        awningColors: s.awning,
        signTitle: s.sign?.[0],
        signSub: s.sign?.[1],
        hasWaterTower: idx === 1,
      });
      placeSolidBuilding(b, blk.bx + s.dx, blk.bz + s.dz, s.rotY, s.w, s.d);
    });
  }

  // --- DISTRICT 3: RESIDENTIAL NEIGHBORHOOD + NORTH INDUSTRIAL BLOCK (7 blocks on East/SE) ---
  const residentialBlocks: Array<[number, number, boolean]> = [
    [28, 28, false],
    [84, 28, false],
    [28, 84, false],
    [84, 84, false],
    [84, -28, false],
    [84, -84, false],
    [28, -84, true], // Industrial warehouse annex north of Impound Yard!
  ];
  residentialBlocks.forEach(([bx, bz, isIndustrial], bIdx) => {
    if (isIndustrial) {
      const wh1 = buildDistrictBuilding({
        width: 24.0,
        depth: 11.5,
        height: 8.6,
        wallMat: claddingPalette[2],
        roofColor: 0x314352,
        trimMat: sharedTrimMat,
        glassMat: dayGlassMat,
        warmWinMat,
        signTitle: 'HARBOR FREIGHT',
        signSub: 'IMPOUND ANNEX',
      });
      placeSolidBuilding(wh1, bx, bz - 9.2, 0, 24.0, 11.5);
      const wh2 = buildDistrictBuilding({
        width: 18.0,
        depth: 11.0,
        height: 7.4,
        wallMat: claddingPalette[3],
        roofColor: 0x3a4d5c,
        trimMat: sharedTrimMat,
        glassMat: dayGlassMat,
        warmWinMat,
        hasWaterTower: true,
      });
      placeSolidBuilding(wh2, bx - 4.0, bz + 9.5, Math.PI, 18.0, 11.0);
    } else {
      // Cozy townhouses & apartments framing a leafy inner courtyard
      const layouts: Array<[number, number, number, number, number, number]> = [
        [-10.5, -10.0, Math.PI, 11.0, 9.2, 7.6 + (bIdx % 2) * 2.4],
        [10.5, -10.0, Math.PI, 10.5, 9.2, 9.4 + (bIdx % 3) * 1.8],
        [-10.5, 10.5, 0, 11.2, 9.4, 8.2 + ((bIdx + 1) % 2) * 2.8],
        [10.5, 10.5, 0, 10.8, 9.0, 7.2 + (bIdx % 2) * 2.2],
      ];
      layouts.forEach(([dx, dz, rotY, w, d, h], i) => {
        const b = buildDistrictBuilding({
          width: w,
          depth: d,
          height: h,
          wallMat: claddingPalette[(bIdx + i) % claddingPalette.length],
          roofColor: i % 2 === 0 ? 0xc25838 : 0x3c6678,
          trimMat: lightTrimMat,
          glassMat: dayGlassMat,
          warmWinMat,
          awningColors: i === 0 && bIdx === 0 ? ['#48a868', '#f7f3e9'] : undefined,
        });
        placeSolidBuilding(b, bx + dx, bz + dz, rotY, w, d);
      });

      // Green courtyard grass lawn in center of residential block (strictly y = 0.165 with polygonOffset)
      const lawn = new THREE.Mesh(
        new THREE.PlaneGeometry(14.5, 8.5),
        new THREE.MeshStandardMaterial({
          color: 0x57995e,
          roughness: 0.9,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
      );
      lawn.rotation.x = -Math.PI / 2;
      lawn.position.set(bx, 0.165, bz);
      lawn.receiveShadow = true;
      group.add(lawn);
    }
  });

  // =========================================================================
  // 8. INSTANCED ORGANIC TREES (WIND SWAY) & STREET FURNITURE (ALL SOLID!)
  // =========================================================================
  const treeCoords: Array<[number, number, number]> = [];
  const lampCoords: Array<[number, number, number]> = [];
  const trafficLightCoords: Array<[number, number, number]> = [];
  const hydrantCoords: Array<[number, number]> = [];
  const benchCoords: Array<[number, number, number]> = [];
  const trashCoords: Array<[number, number]> = [];
  const bollardCoords: Array<[number, number]> = [];

  for (const bx of blockCenters1D) {
    for (const bz of blockCenters1D) {
      const isYard = bx === 28 && bz === -28;
      // Corner curved cobra-head streetlamps on each block's sidewalks
      const corners: Array<[number, number, number]> = [
        [bx - 19.2, bz - 19.2, Math.PI],
        [bx + 19.2, bz - 19.2, 0],
        [bx - 19.2, bz + 19.2, Math.PI],
        [bx + 19.2, bz + 19.2, 0],
      ];
      corners.forEach(([lx, lz, rot], cIdx) => {
        if (isYard && (cIdx === 2 || cIdx === 3)) return; // keep yard entrance clean
        if ((Math.abs(bx) + Math.abs(bz) + cIdx) % 2 === 0) {
          lampCoords.push([lx, lz, rot]);
        }
      });

      if (isYard) continue;

      // Lush trees along sidewalks & residential courtyards
      const isRes = bx > 0 && bz > -56;
      const sideTrees: Array<[number, number, number]> = [
        [bx - 19.3, bz - 2.0, 0.92 + ((Math.abs(bx + bz) % 5) * 0.05)],
        [bx + 19.3, bz + 2.0, 0.95 + ((Math.abs(bx - bz) % 4) * 0.06)],
        [bx + 1.5, bz - 19.3, 0.9 + ((Math.abs(bx) % 3) * 0.07)],
        [bx - 1.5, bz + 19.3, 0.96],
      ];
      for (const tc of sideTrees) treeCoords.push(tc);
      if (isRes) {
        treeCoords.push([bx - 3.8, bz, 1.08], [bx + 3.8, bz, 1.02]);
        benchCoords.push([bx, bz + 3.2, 0]);
      }

      // Hydrants, benches, trash cans & corner bollards
      hydrantCoords.push([bx - 19.4, bz + 12.0]);
      trashCoords.push([bx + 19.2, bz - 11.5]);
      benchCoords.push([bx - 18.8, bz - 10.0, Math.PI / 2]);
      bollardCoords.push([bx - 19.5, bz - 16.5], [bx + 19.5, bz + 16.5]);
    }
  }

  // Traffic light poles at central 9 main intersections
  for (const ix of [-56, 0, 56]) {
    for (const iz of [-56, 0, 56]) {
      trafficLightCoords.push([ix - 8.4, iz - 8.4, 0]);
      trafficLightCoords.push([ix + 8.4, iz + 8.4, Math.PI]);
    }
  }

  // Instanced Multi-Branch Trunks + Wind-Swaying Organic Canopies
  const trunkGeo = createOrganicTreeTrunkGeometry();
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4b32, roughness: 0.9 });
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCoords.length);

  const canopyGeo = createOrganicCanopyGeometry();
  const canopyMat = applyFoliageWindSway(
    applyStylizedRim(
      new THREE.MeshStandardMaterial({ color: 0x4ca154, roughness: 0.72, metalness: 0.02 }),
      0xdfffa8,
      0.26,
      2.6,
    ),
    windTimeUniform,
  );
  const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCoords.length);
  const foliagePalette = [
    new THREE.Color(0x479c4f),
    new THREE.Color(0x57ad56),
    new THREE.Color(0x3e8d52),
    new THREE.Color(0x6bb558),
  ];

  treeCoords.forEach(([tx, tz, sc], i) => {
    dummy.position.set(tx, 0.14, tz);
    dummy.rotation.set(0, (i * 1.7) % (Math.PI * 2), 0);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);
    canopyInst.setMatrixAt(i, dummy.matrix);
    canopyInst.setColorAt(i, foliagePalette[i % foliagePalette.length]);
    collision.addCircle(tx, tz, 0.42 * sc);
  });
  trunkInst.castShadow = true;
  canopyInst.castShadow = true;
  canopyInst.receiveShadow = true;
  if (canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;
  group.add(trunkInst, canopyInst);

  // Instanced Curved Cobra-Head Streetlamps + Glowing Lamp Heads
  const lampGeo = createCobraStreetlampGeometry();
  const lampMetalMat = new THREE.MeshStandardMaterial({ color: 0x263442, roughness: 0.36, metalness: 0.76 });
  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xffe096,
    emissiveIntensity: 1.9,
    roughness: 0.15,
  });
  const lampInst = new THREE.InstancedMesh(lampGeo, lampMetalMat, lampCoords.length);
  const lampBulbInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.54, 0.09, 0.28), lampBulbMat, lampCoords.length);

  lampCoords.forEach(([lx, lz, rotY], i) => {
    dummy.position.set(lx, 0.14, lz);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    lampInst.setMatrixAt(i, dummy.matrix);

    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    dummy.position.set(lx + cos * 2.35, 6.46, lz - sin * 2.35);
    dummy.updateMatrix();
    lampBulbInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(lx, lz, 0.28);
  });
  lampInst.castShadow = true;
  group.add(lampInst, lampBulbInst);

  // Instanced Traffic Lights (pole + arm + signal head + glowing lenses)
  const tlParts: THREE.BufferGeometry[] = [];
  const tlPole = new THREE.CylinderGeometry(0.11, 0.16, 5.6, 8);
  tlPole.translate(0, 2.8, 0);
  tlParts.push(tlPole);
  const tlArm = new THREE.CylinderGeometry(0.08, 0.1, 3.6, 8);
  tlArm.rotateZ(Math.PI / 2);
  tlArm.translate(1.8, 5.45, 0);
  tlParts.push(tlArm);
  const tlHousing = new THREE.BoxGeometry(0.36, 1.05, 0.34);
  tlHousing.translate(3.1, 5.1, 0);
  tlParts.push(tlHousing);
  const tlGeo = mergeNormalized(tlParts);
  const tlInst = new THREE.InstancedMesh(tlGeo, lampMetalMat, trafficLightCoords.length);
  const tlGreenInst = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.1, 8, 8),
    new THREE.MeshStandardMaterial({ color: 0x42e884, emissive: 0x36dc78, emissiveIntensity: 2.2 }),
    trafficLightCoords.length,
  );
  trafficLightCoords.forEach(([tx, tz, rotY], i) => {
    dummy.position.set(tx, 0.14, tz);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    tlInst.setMatrixAt(i, dummy.matrix);

    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    dummy.position.set(tx + cos * 3.1, 4.92, tz - sin * 3.1);
    dummy.updateMatrix();
    tlGreenInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(tx, tz, 0.28);
  });
  tlInst.castShadow = true;
  group.add(tlInst, tlGreenInst);

  // Instanced Fire Hydrants (solid!)
  const hydrantInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.16, 0.2, 0.84, 10),
    new THREE.MeshStandardMaterial({ color: 0xd9382c, roughness: 0.38, metalness: 0.35 }),
    hydrantCoords.length,
  );
  hydrantCoords.forEach(([hx, hz], i) => {
    dummy.position.set(hx, 0.56, hz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    hydrantInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(hx, hz, 0.3);
  });
  hydrantInst.castShadow = true;
  group.add(hydrantInst);

  // Instanced Park Benches (solid!)
  const benchParts = [
    (() => {
      const s = new THREE.BoxGeometry(1.7, 0.12, 0.52);
      s.translate(0, 0.46, 0);
      return s;
    })(),
    (() => {
      const b = new THREE.BoxGeometry(1.7, 0.44, 0.1);
      b.translate(0, 0.72, -0.22);
      return b;
    })(),
    (() => {
      const l1 = new THREE.BoxGeometry(0.12, 0.46, 0.48);
      l1.translate(-0.72, 0.23, 0);
      return l1;
    })(),
    (() => {
      const l2 = new THREE.BoxGeometry(0.12, 0.46, 0.48);
      l2.translate(0.72, 0.23, 0);
      return l2;
    })(),
  ];
  const benchInst = new THREE.InstancedMesh(
    mergeNormalized(benchParts),
    new THREE.MeshStandardMaterial({ color: 0x7d5536, roughness: 0.75 }),
    benchCoords.length,
  );
  benchCoords.forEach(([bx, bz, rotY], i) => {
    dummy.position.set(bx, 0.14, bz);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    benchInst.setMatrixAt(i, dummy.matrix);
    if (Math.abs(Math.sin(rotY)) > 0.7) {
      collision.addBox(bx, bz, 0.65, 1.75, 0.08);
    } else {
      collision.addBox(bx, bz, 1.75, 0.65, 0.08);
    }
  });
  benchInst.castShadow = true;
  group.add(benchInst);

  // Instanced Trash Cans & Steel Bollards (solid!)
  const trashInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.26, 0.23, 0.92, 10),
    new THREE.MeshStandardMaterial({ color: 0x304252, roughness: 0.55, metalness: 0.45 }),
    trashCoords.length,
  );
  trashCoords.forEach(([tx, tz], i) => {
    dummy.position.set(tx, 0.6, tz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    trashInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(tx, tz, 0.34);
  });
  trashInst.castShadow = true;
  group.add(trashInst);

  const bollardInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.11, 0.12, 0.9, 8),
    new THREE.MeshStandardMaterial({ color: 0xf2a905, roughness: 0.42, metalness: 0.45 }),
    bollardCoords.length,
  );
  bollardCoords.forEach(([bx, bz], i) => {
    dummy.position.set(bx, 0.59, bz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    bollardInst.setMatrixAt(i, dummy.matrix);
    collision.addCircle(bx, bz, 0.22);
  });
  bollardInst.castShadow = true;
  group.add(bollardInst);

  // =========================================================================
  // 9. LEGALLY PARKED AMBIENT CARS (Curved glossy PBR cars + solid colliders!)
  // =========================================================================
  const legalParkedSpecs: Array<{
    x: number;
    z: number;
    rotY: number;
    style: VehicleStyle;
    color: number;
  }> = [
    { x: -34, z: 6.1, rotY: Math.PI / 2, style: 'sedan', color: 0x456b8c },
    { x: -78, z: -6.1, rotY: -Math.PI / 2, style: 'coupe', color: 0xb8463c },
    { x: 32, z: 50.1, rotY: Math.PI / 2, style: 'suv', color: 0x3b6e58 },
    { x: 78, z: 6.1, rotY: -Math.PI / 2, style: 'hatchback', color: 0xd99a32 },
    { x: -6.1, z: 34, rotY: 0, style: 'van', color: 0xdcd7cc },
    { x: 62.1, z: -32, rotY: Math.PI, style: 'sedan', color: 0x2e4c66 },
    { x: -62.1, z: 78, rotY: 0, style: 'suv', color: 0x6c4b7a },
    { x: 22, z: -105.9, rotY: Math.PI / 2, style: 'hatchback', color: 0x4f7c8a },
  ];
  for (const p of legalParkedSpecs) {
    const car = buildStylizedVehicle({
      style: p.style,
      color: p.color,
      label: 'Legally Parked',
      hazardLights: false,
    });
    car.root.position.set(p.x, 0.0, p.z);
    car.root.rotation.y = p.rotY;
    group.add(car.root);
    const rot = Math.abs(Math.sin(p.rotY)) > 0.7;
    collision.addBox(p.x, p.z, rot ? 4.4 : 2.1, rot ? 2.1 : 4.4, 0.14);
  }

  // =========================================================================
  // 10. REALISTIC VIOLATION SPAWN SLOTS ACROSS ALL 4 DISTRICTS (14 varied slots)
  // =========================================================================
  const violationSpawnSlots: ViolationSpawnSlot[] = [
    {
      id: 'v-dt-bank',
      x: -5.4,
      z: -24.0,
      rotY: 0.08,
      reason: 'Double-Parked',
      district: 'Downtown Core',
      streetDesc: 'Main Ave outside Suncrest Bank',
      style: 'coupe',
      color: 0xd93829,
      label: 'Crimson GT Coupe',
    },
    {
      id: 'v-dt-metro',
      x: -64.0,
      z: -5.4,
      rotY: Math.PI / 2 - 0.1,
      reason: 'No-Parking Red Curb',
      district: 'Downtown Core',
      streetDesc: 'Harbor Blvd by Metro Plaza',
      style: 'sedan',
      color: 0x2674b8,
      label: 'Sapphire Executive Sedan',
    },
    {
      id: 'v-dt-apex',
      x: -54.8,
      z: -74.0,
      rotY: Math.PI - 0.06,
      reason: 'Blocking Crosswalk',
      district: 'Downtown Core',
      streetDesc: 'West Ave & 2nd North Crosswalk',
      style: 'suv',
      color: 0x1d252e,
      label: 'Obsidian Luxe SUV',
    },
    {
      id: 'v-dt-skyline',
      x: -76.0,
      z: -57.2,
      rotY: -Math.PI / 2,
      reason: 'Fire Hydrant Zone',
      district: 'Downtown Core',
      streetDesc: '2nd North by Skyline Suites',
      style: 'coupe',
      color: 0xe68b1c,
      label: 'Solaris Sport Coupe',
    },
    {
      id: 'v-cm-apexauto',
      x: -22.0,
      z: 6.4,
      rotY: Math.PI / 2 + 0.14,
      reason: 'No-Parking Red Curb',
      district: 'Commercial Strip',
      streetDesc: 'Harbor Blvd outside Apex Auto',
      style: 'hatchback',
      color: 0x299c8c,
      label: 'Mint Turbo Hatch',
    },
    {
      id: 'v-cm-diner',
      x: -65.5,
      z: 18.0,
      rotY: 0.18,
      reason: 'Parked on Sidewalk',
      district: 'Commercial Strip',
      streetDesc: 'West Ave sidewalk by Neon Diner',
      style: 'van',
      color: 0xefe9db,
      label: 'Express Delivery Van',
    },
    {
      id: 'v-cm-bistro',
      x: -18.0,
      z: 61.5,
      rotY: -Math.PI / 2,
      reason: 'Fire Hydrant Zone',
      district: 'Commercial Strip',
      streetDesc: 'South Blvd by Breeze Bistro',
      style: 'sedan',
      color: 0x8e44ad,
      label: 'Violet City Sedan',
    },
    {
      id: 'v-cm-mall',
      x: -55.2,
      z: 46.5,
      rotY: Math.PI,
      reason: 'Blocking Crosswalk',
      district: 'Commercial Strip',
      streetDesc: 'West Ave & South Blvd Crosswalk',
      style: 'suv',
      color: 0xd9483b,
      label: 'Scarlet Trail SUV',
    },
    {
      id: 'v-cm-corner',
      x: -105.5,
      z: 74.0,
      rotY: 0.05,
      reason: 'Double-Parked',
      district: 'Commercial Strip',
      streetDesc: 'Harbor West outside Corner Mart',
      style: 'hatchback',
      color: 0xf2b705,
      label: 'Sunburst Compact',
    },
    {
      id: 'v-rs-east1',
      x: 55.2,
      z: 22.0,
      rotY: Math.PI + 0.06,
      reason: 'Fire Hydrant Zone',
      district: 'Residential District',
      streetDesc: 'East Parkway South',
      style: 'sedan',
      color: 0x3b8c58,
      label: 'Emerald Touring Sedan',
    },
    {
      id: 'v-rs-east2',
      x: 74.0,
      z: 55.2,
      rotY: Math.PI / 2,
      reason: 'Double-Parked',
      district: 'Residential District',
      streetDesc: 'Oak Terrace & South Blvd',
      style: 'suv',
      color: 0x456e96,
      label: 'Harbor Blue Crossover',
    },
    {
      id: 'v-rs-south',
      x: 24.0,
      z: 62.6,
      rotY: -Math.PI / 2 - 0.12,
      reason: 'Parked on Sidewalk',
      district: 'Residential District',
      streetDesc: 'Maple Row Sidewalk',
      style: 'coupe',
      color: 0xc94268,
      label: 'Magenta GT',
    },
    {
      id: 'v-rs-north',
      x: 78.0,
      z: -54.8,
      rotY: Math.PI / 2,
      reason: 'Blocking Crosswalk',
      district: 'Residential District',
      streetDesc: '2nd North Residential Crossing',
      style: 'van',
      color: 0x4f687a,
      label: 'Slate Cargo Van',
    },
    {
      id: 'v-ind-freight',
      x: 18.0,
      z: -62.2,
      rotY: Math.PI / 2 + 0.08,
      reason: 'No-Parking Red Curb',
      district: 'Impound District',
      streetDesc: '2nd North outside Harbor Freight',
      style: 'suv',
      color: 0xc77d2e,
      label: 'Copper Utility 4x4',
    },
  ];

  // =========================================================================
  // 11. ANIMATION UPDATE (wind sway, yard drop-off beacon, office staff & arriving customer!)
  // =========================================================================
  const update = (
    elapsed: number,
    dt: number,
    isTowingCar: boolean,
    hasWaitingClaimant: boolean,
    hasPendingCashBox: boolean,
  ) => {
    windTimeUniform.value = elapsed;

    // Glowing drop-off bay pulse
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3.8);
    dropRingMat.color.setHex(isTowingCar ? 0x48e08a : 0xffbe3b);
    dropRingMat.opacity = isTowingCar ? 0.55 + pulse * 0.4 : 0.35 + pulse * 0.25;
    dropBeam.visible = isTowingCar;
    if (isTowingCar) {
      dropBeamMat.opacity = 0.1 + pulse * 0.12;
      dropBeam.rotation.y = elapsed * 0.6;
    }

    // Service Desk indicator pulse
    deskRingMat.color.setHex(
      hasPendingCashBox ? 0x48e08a : hasWaitingClaimant ? 0xffbe3b : 0x38d9e8,
    );
    deskRingMat.opacity = hasWaitingClaimant || hasPendingCashBox ? 0.55 + pulse * 0.4 : 0.38;

    // Physical Cash Box beacon + sliding cash drawer animation
    cashBeacon.visible = hasPendingCashBox;
    if (hasPendingCashBox) {
      cashBeacon.position.y = 0.88 + Math.sin(elapsed * 4.5) * 0.1;
      cashBeacon.rotation.y = elapsed * 2.6;
    }
    if (cashDrawerOpenTimer > 0) {
      cashDrawerOpenTimer = Math.max(0, cashDrawerOpenTimer - dt);
    }
    const targetDrawerX = cashDrawerOpenTimer > 0 ? 0.26 : 0.06;
    cashDrawerGroup.position.x += (targetDrawerX - cashDrawerGroup.position.x) * (1 - Math.exp(-dt * 12));

    // Permanent Yard Attendant ("Sam") subtle living idle breathing & head glance
    attendantNpc.bodyGroup.position.y = Math.sin(elapsed * 2.2) * 0.015;
    attendantNpc.headGroup.rotation.y = Math.sin(elapsed * 0.85) * 0.24;
    attendantNpc.rightArm.rotation.x = -0.35 + Math.sin(elapsed * 1.4) * 0.06;

    // Arriving / Waiting / Leaving Customer NPC walk animation
    if (customerState === 'arriving' || customerState === 'leaving') {
      const target = customerWaypoints[customerWpIdx];
      const pos = arrivingCustomer.root.position;
      const dx = target.x - pos.x;
      const dz = target.z - pos.z;
      const dist = Math.hypot(dx, dz);
      const speed = 3.6;

      if (dist <= speed * dt + 0.12) {
        pos.copy(target);
        if (customerState === 'arriving') {
          if (customerWpIdx < customerWaypoints.length - 1) {
            customerWpIdx += 1;
          } else {
            customerState = 'waiting';
            arrivingCustomer.root.rotation.y = Math.PI / 2; // face East toward counter!
          }
        } else {
          if (customerWpIdx > 0) {
            customerWpIdx -= 1;
          } else {
            customerState = 'hidden';
            arrivingCustomer.root.visible = false;
          }
        }
      } else {
        const vx = (dx / dist) * speed;
        const vz = (dz / dist) * speed;
        pos.x += vx * dt;
        pos.z += vz * dt;
        pos.y = pos.x > officeMinX ? 0.165 : 0.14;
        arrivingCustomer.root.rotation.y = Math.atan2(vx, vz);

        customerWalkPhase += dt * 9.5;
        const swing = Math.sin(customerWalkPhase) * 0.58;
        arrivingCustomer.leftLeg.rotation.x = swing;
        arrivingCustomer.rightLeg.rotation.x = -swing;
        arrivingCustomer.leftArm.rotation.x = -swing * 0.7;
        arrivingCustomer.rightArm.rotation.x = swing * 0.7;
        arrivingCustomer.bodyGroup.position.y = Math.abs(Math.cos(customerWalkPhase)) * 0.05;
      }
      customerBeacon.visible = customerState === 'arriving';
    } else if (customerState === 'waiting') {
      const damp = 1 - Math.exp(-dt * 10);
      arrivingCustomer.leftLeg.rotation.x *= 1 - damp;
      arrivingCustomer.rightLeg.rotation.x *= 1 - damp;
      arrivingCustomer.leftArm.rotation.x *= 1 - damp;
      arrivingCustomer.bodyGroup.position.y = Math.sin(elapsed * 2.6) * 0.015;
      // Gentle impatient counter wave / tap
      arrivingCustomer.rightArm.rotation.x = -0.5 + Math.sin(elapsed * 4.2) * 0.25;
      arrivingCustomer.headGroup.rotation.y = Math.sin(elapsed * 1.6) * 0.14;
      customerBeacon.visible = hasWaitingClaimant;
      customerBeacon.position.y = 2.28 + Math.sin(elapsed * 4.0) * 0.1;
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
    dropOffRadius: 6.8,
    serviceDeskPos,
    serviceDeskRadius: 3.1,
    cashBoxPos,
    cashBoxRadius: 2.8,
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
