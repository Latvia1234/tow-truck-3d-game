import * as THREE from 'three';
import type { ViolationReason } from '../types/game';
import {
  applyStylizedRim,
  createAsphaltTexture,
  createAwningStripeTexture,
  createDropOffPadTexture,
  createImpoundYardSurfaceTexture,
  createSidewalkTexture,
  createSignTexture,
  createStuccoTexture,
} from './texturesAndMaterials';
import { buildStylizedVehicle, type VehicleStyle } from './vehiclesAndCharacter';

export interface WorldBoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ViolationSpawnSlot {
  id: string;
  x: number;
  z: number;
  rotY: number;
  reason: ViolationReason;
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
  colliders: WorldBoxCollider[];
  worldHalfExtent: number;
  dropOffCenter: THREE.Vector3;
  dropOffRadius: number;
  serviceWindowPos: THREE.Vector3;
  serviceWindowRadius: number;
  impoundBays: ImpoundBaySlot[];
  violationSpawnSlots: ViolationSpawnSlot[];
  update: (elapsed: number, isTowingCar: boolean, hasWaitingClaimant: boolean) => void;
}

function setShadow(obj: THREE.Object3D, cast = true, receive = true) {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

function buildBuilding(config: {
  width: number;
  depth: number;
  height: number;
  wallColor: string;
  wallAccent: string;
  roofColor: number;
  trimColor: number;
  awningColors?: [string, string];
  signTitle?: string;
  signSub?: string;
}): THREE.Group {
  const group = new THREE.Group();
  const wallMat = applyStylizedRim(
    new THREE.MeshStandardMaterial({
      map: createStuccoTexture(config.wallColor, config.wallAccent),
      roughness: 0.78,
      metalness: 0.04,
    }),
    0xffefcb,
    0.22,
    3.2,
  );
  const roofMat = applyStylizedRim(
    new THREE.MeshStandardMaterial({
      color: config.roofColor,
      roughness: 0.65,
      metalness: 0.08,
    }),
    0xffe9be,
    0.26,
    2.9,
  );
  const trimMat = new THREE.MeshStandardMaterial({ color: config.trimColor, roughness: 0.6 });
  const warmWinMat = new THREE.MeshStandardMaterial({
    color: 0xffd78a,
    emissive: 0xffb94a,
    emissiveIntensity: 0.55,
    roughness: 0.18,
    metalness: 0.35,
  });
  const dayWinMat = new THREE.MeshStandardMaterial({
    color: 0x3b6c88,
    roughness: 0.16,
    metalness: 0.75,
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(config.width, config.height, config.depth), wallMat);
  body.position.y = config.height / 2;
  group.add(body);

  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(config.width + 0.28, 0.9, config.depth + 0.28),
    trimMat,
  );
  plinth.position.y = 0.45;
  group.add(plinth);

  const cornice = new THREE.Mesh(
    new THREE.BoxGeometry(config.width + 0.45, 0.44, config.depth + 0.45),
    trimMat,
  );
  cornice.position.y = config.height + 0.16;
  group.add(cornice);

  const roofCap = new THREE.Mesh(
    new THREE.BoxGeometry(config.width - 0.35, 0.6, config.depth - 0.35),
    roofMat,
  );
  roofCap.position.y = config.height + 0.58;
  group.add(roofCap);

  const chimney = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.4, 1.15), trimMat);
  chimney.position.set(config.width * 0.24, config.height + 1.3, -config.depth * 0.2);
  group.add(chimney);

  // Windows on front and back faces
  const floors = Math.max(2, Math.floor(config.height / 3.1));
  const cols = Math.max(2, Math.floor(config.width / 2.8));
  const winGeo = new THREE.BoxGeometry(1.12, 1.42, 0.14);
  const sillGeo = new THREE.BoxGeometry(1.36, 0.16, 0.26);

  for (let f = 1; f < floors; f++) {
    const wy = 1.65 + f * 2.95;
    if (wy > config.height - 1.1) continue;
    for (let c = 0; c < cols; c++) {
      const wx = -((cols - 1) * 2.4) / 2 + c * 2.4;
      const mat = (f + c) % 3 === 0 ? warmWinMat : dayWinMat;

      const wf = new THREE.Mesh(winGeo, mat);
      wf.position.set(wx, wy, config.depth / 2 + 0.04);
      group.add(wf);

      const sill = new THREE.Mesh(sillGeo, trimMat);
      sill.position.set(wx, wy - 0.76, config.depth / 2 + 0.11);
      group.add(sill);

      const wb = wf.clone();
      wb.position.z = -config.depth / 2 - 0.04;
      group.add(wb);
    }
  }

  const shopGlass = new THREE.Mesh(
    new THREE.BoxGeometry(config.width * 0.68, 2.25, 0.18),
    warmWinMat,
  );
  shopGlass.position.set(0, 1.65, config.depth / 2 + 0.04);
  group.add(shopGlass);

  if (config.awningColors) {
    const awningMat = new THREE.MeshStandardMaterial({
      map: createAwningStripeTexture(config.awningColors[0], config.awningColors[1]),
      roughness: 0.75,
    });
    const awning = new THREE.Mesh(new THREE.BoxGeometry(config.width * 0.78, 0.16, 1.6), awningMat);
    awning.position.set(0, 2.95, config.depth / 2 + 0.74);
    awning.rotation.x = 0.28;
    group.add(awning);
  }

  if (config.signTitle && config.signSub) {
    const signTex = createSignTexture(config.signTitle, config.signSub, '#16222e', '#f29f05');
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 1.25, 0.24),
      new THREE.MeshStandardMaterial({
        map: signTex,
        emissiveMap: signTex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.18,
        roughness: 0.35,
      }),
    );
    sign.position.set(0, 3.85, config.depth / 2 + 0.18);
    group.add(sign);
  }

  setShadow(group, true, true);
  return group;
}

/**
 * Builds the vibrant stylized-realistic open Suncrest neighborhood (3x3 road grid)
 * with heavily instanced props/foliage, clearly marked Car Dump / Impound Yard,
 * glowing drop-off bay, interactive service window, ambient parked cars, and AABB colliders.
 */
export function buildOpenCityNeighborhood(): OpenCityWorldRig {
  const group = new THREE.Group();
  const colliders: WorldBoxCollider[] = [];
  const dummy = new THREE.Object3D();

  const addBoxCollider = (cx: number, cz: number, w: number, d: number, pad = 0.2) => {
    colliders.push({
      minX: cx - w / 2 - pad,
      maxX: cx + w / 2 + pad,
      minZ: cz - d / 2 - pad,
      maxZ: cz + d / 2 + pad,
    });
  };

  // 1. Coastal Meadow Ground + Stylized Horizon Hills
  const meadow = new THREE.Mesh(
    new THREE.CircleGeometry(210, 48),
    new THREE.MeshStandardMaterial({ color: 0x5ca364, roughness: 0.92 }),
  );
  meadow.rotation.x = -Math.PI / 2;
  meadow.position.y = -0.14;
  meadow.receiveShadow = true;
  group.add(meadow);

  const hillMat = new THREE.MeshStandardMaterial({ color: 0x4c9164, roughness: 0.9 });
  const hillSpecs: Array<[number, number, number, number]> = [
    [-112, -98, 46, 22],
    [108, -104, 54, 26],
    [-118, 92, 48, 20],
    [114, 96, 52, 24],
    [0, -124, 64, 28],
    [0, 124, 60, 22],
    [-128, 0, 50, 20],
    [128, 0, 50, 22],
  ];
  for (const [hx, hz, hr, hh] of hillSpecs) {
    const hill = new THREE.Mesh(new THREE.ConeGeometry(hr, hh, 7), hillMat);
    hill.position.set(hx, hh * 0.42, hz);
    group.add(hill);
  }

  // 2. 3x3 Open Road Network (roads at -46, 0, +46, each 12m wide)
  const roadAxes = [-46, 0, 46];
  const roadLength = 104;
  const roadNSMat = new THREE.MeshStandardMaterial({
    map: createAsphaltTexture(1, 9),
    roughness: 0.86,
    metalness: 0.04,
  });
  const roadEWMat = new THREE.MeshStandardMaterial({
    map: createAsphaltTexture(9, 1),
    roughness: 0.86,
    metalness: 0.04,
  });

  for (const rx of roadAxes) {
    const roadNS = new THREE.Mesh(new THREE.BoxGeometry(12, 0.16, roadLength), roadNSMat);
    roadNS.position.set(rx, -0.05, 0);
    roadNS.receiveShadow = true;
    group.add(roadNS);
  }
  for (const rz of roadAxes) {
    const roadEW = new THREE.Mesh(new THREE.BoxGeometry(roadLength, 0.16, 12), roadEWMat);
    roadEW.position.set(0, -0.045, rz);
    roadEW.receiveShadow = true;
    group.add(roadEW);
  }

  // Instanced Yellow Center Lane Dashes
  const dashCoords: Array<[number, number, number]> = [];
  for (const axis of roadAxes) {
    for (const segCenter of [-23, 23]) {
      for (const offset of [-12, -6, 0, 6, 12]) {
        dashCoords.push([axis, segCenter + offset, 0]);
        dashCoords.push([segCenter + offset, axis, Math.PI / 2]);
      }
    }
  }
  const dashInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.24, 0.02, 2.5),
    new THREE.MeshStandardMaterial({ color: 0xf4be37, roughness: 0.65 }),
    dashCoords.length,
  );
  dashCoords.forEach(([x, z, rotY], i) => {
    dummy.position.set(x, 0.045, z);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    dashInst.setMatrixAt(i, dummy.matrix);
  });
  dashInst.receiveShadow = true;
  group.add(dashInst);

  // Instanced White Crosswalk Stripes across all 9 intersections
  const crosswalkCoords: Array<[number, number, number]> = [];
  for (const ix of roadAxes) {
    for (const iz of roadAxes) {
      for (let s = -4.2; s <= 4.3; s += 1.68) {
        if (iz > -46) crosswalkCoords.push([ix + s, iz - 7.3, 0]);
        if (iz < 46) crosswalkCoords.push([ix + s, iz + 7.3, 0]);
        if (ix > -46) crosswalkCoords.push([ix - 7.3, iz + s, Math.PI / 2]);
        if (ix < 46) crosswalkCoords.push([ix + 7.3, iz + s, Math.PI / 2]);
      }
    }
  }
  const crosswalkInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.7, 0.02, 2.6),
    new THREE.MeshStandardMaterial({ color: 0xf2ede2, roughness: 0.65 }),
    crosswalkCoords.length,
  );
  crosswalkCoords.forEach(([x, z, rotY], i) => {
    dummy.position.set(x, 0.048, z);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    crosswalkInst.setMatrixAt(i, dummy.matrix);
  });
  crosswalkInst.receiveShadow = true;
  group.add(crosswalkInst);

  // 3. Four Main 34m x 34m City Block Sidewalk Pads + Outer Promenade Curbs
  const sidewalkMat = new THREE.MeshStandardMaterial({
    map: createSidewalkTexture(7, 7),
    roughness: 0.82,
    metalness: 0.03,
  });

  const blockCenters: Array<[number, number]> = [
    [23, -23], // NE: Car Dump & Impound Yard
    [-23, -23], // NW: Suncrest Bakery & Town Square
    [-23, 23], // SW: Apex Auto & Harbor Market
    [23, 23], // SE: Civic Plaza & Breeze Bistro
  ];
  for (const [bx, bz] of blockCenters) {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(34, 0.24, 34), sidewalkMat);
    pad.position.set(bx, 0.06, bz);
    pad.receiveShadow = true;
    group.add(pad);
  }

  // Outer perimeter promenade sidewalks
  const outerWalkMat = new THREE.MeshStandardMaterial({
    map: createSidewalkTexture(18, 2),
    roughness: 0.82,
  });
  for (const sign of [-1, 1]) {
    const nsWalk = new THREE.Mesh(new THREE.BoxGeometry(6, 0.24, 116), outerWalkMat);
    nsWalk.position.set(sign * 55, 0.06, 0);
    nsWalk.receiveShadow = true;
    group.add(nsWalk);

    const ewWalk = new THREE.Mesh(new THREE.BoxGeometry(116, 0.24, 6), outerWalkMat);
    ewWalk.position.set(0, 0.06, sign * 55);
    ewWalk.receiveShadow = true;
    group.add(ewWalk);
  }

  // Red No-Parking Curb Stripes at key violation zones
  const redCurbMat = new THREE.MeshStandardMaterial({ color: 0xd94336, roughness: 0.56 });
  const redCurbs: Array<[number, number, number, number]> = [
    [-6.2, -18, 0.34, 7.5],
    [-22, 6.2, 7.5, 0.34],
    [6.2, 20, 0.34, 7.5],
    [26, 40.2, 7.5, 0.34],
  ];
  for (const [rx, rz, rw, rd] of redCurbs) {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.28, rd), redCurbMat);
    curb.position.set(rx, 0.08, rz);
    group.add(curb);
  }

  // =========================================================================
  // 4. NE BLOCK: CAR DUMP / IMPOUND YARD (x: +6..+40, z: -40..-6)
  // =========================================================================
  const yardPad = new THREE.Mesh(
    new THREE.BoxGeometry(31.6, 0.08, 31.6),
    new THREE.MeshStandardMaterial({ map: createImpoundYardSurfaceTexture(), roughness: 0.85 }),
  );
  yardPad.position.set(23, 0.2, -23);
  yardPad.receiveShadow = true;
  group.add(yardPad);

  // Glowing Car Dump Drop-Off Bay (center-south inside yard entrance)
  const dropOffCenter = new THREE.Vector3(17.5, 0.26, -15.0);
  const dropOffPad = new THREE.Mesh(
    new THREE.PlaneGeometry(8.2, 9.4),
    new THREE.MeshStandardMaterial({
      map: createDropOffPadTexture(),
      emissive: new THREE.Color(0x3ad67a),
      emissiveIntensity: 0.16,
      roughness: 0.5,
    }),
  );
  dropOffPad.rotation.x = -Math.PI / 2;
  dropOffPad.position.copy(dropOffCenter);
  dropOffPad.receiveShadow = true;
  group.add(dropOffPad);

  // Animated glowing Drop-Off Beacon Ring & Corner Pylons
  const dropRingMat = new THREE.MeshBasicMaterial({
    color: 0xffbe3b,
    transparent: true,
    opacity: 0.65,
    side: THREE.DoubleSide,
  });
  const dropRing = new THREE.Mesh(new THREE.RingGeometry(4.3, 4.75, 36), dropRingMat);
  dropRing.rotation.x = -Math.PI / 2;
  dropRing.position.set(dropOffCenter.x, 0.3, dropOffCenter.z);
  group.add(dropRing);

  const dropBeamMat = new THREE.MeshBasicMaterial({
    color: 0x48e08a,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const dropBeam = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.3, 8.5, 24, 1, true), dropBeamMat);
  dropBeam.position.set(dropOffCenter.x, 4.5, dropOffCenter.z);
  group.add(dropBeam);

  // Overhead Car Dump Gantry Arch over south entrance (wide 11m clearance so truck drives right under)
  const gantryMat = new THREE.MeshStandardMaterial({ color: 0x223242, roughness: 0.45, metalness: 0.6 });
  for (const gx of [11.6, 23.4]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.65, 6.2, 0.65), gantryMat);
    pillar.position.set(gx, 3.2, -7.6);
    pillar.castShadow = true;
    group.add(pillar);
    addBoxCollider(gx, -7.6, 0.65, 0.65, 0.15);
  }
  const gantryBeam = new THREE.Mesh(new THREE.BoxGeometry(12.6, 0.6, 0.7), gantryMat);
  gantryBeam.position.set(17.5, 6.1, -7.6);
  gantryBeam.castShadow = true;
  group.add(gantryBeam);

  const yardSignTex = createSignTexture('HOOKLINE CAR DUMP', 'IMPOUND DROP-OFF BAY', '#16222e', '#f29f05');
  const yardSign = new THREE.Mesh(
    new THREE.BoxGeometry(8.2, 2.2, 0.3),
    new THREE.MeshStandardMaterial({
      map: yardSignTex,
      emissiveMap: yardSignTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.25,
      roughness: 0.3,
    }),
  );
  yardSign.position.set(17.5, 6.8, -7.45);
  group.add(yardSign);

  // Impound Office Building with Interactive Service Window (SE corner of the yard)
  const officeGroup = new THREE.Group();
  officeGroup.position.set(33.2, 0.2, -13.5);
  const officeWallMat = applyStylizedRim(
    new THREE.MeshStandardMaterial({ color: 0xf1e5cf, roughness: 0.72 }),
    0xfff1c8,
    0.25,
  );
  const officeBody = new THREE.Mesh(new THREE.BoxGeometry(7.2, 4.4, 8.6), officeWallMat);
  officeBody.position.y = 2.2;
  officeGroup.add(officeBody);

  const officeRoof = new THREE.Mesh(
    new THREE.BoxGeometry(8.4, 0.45, 9.8),
    new THREE.MeshStandardMaterial({ color: 0x26394a, roughness: 0.48, metalness: 0.35 }),
  );
  officeRoof.position.y = 4.6;
  officeGroup.add(officeRoof);

  // Interactive Service Window facing west (-X) toward yard walkway
  const serviceWindowGlass = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 1.55, 3.4),
    new THREE.MeshStandardMaterial({
      color: 0xffe4a8,
      emissive: 0xffc65c,
      emissiveIntensity: 0.9,
      roughness: 0.16,
    }),
  );
  serviceWindowGlass.position.set(-3.62, 2.15, 0);
  officeGroup.add(serviceWindowGlass);

  // Walk-up service counter ledge + awning over the service window
  const counterLedge = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 0.14, 3.7),
    new THREE.MeshStandardMaterial({ color: 0x3b4d5e, roughness: 0.4, metalness: 0.5 }),
  );
  counterLedge.position.set(-3.95, 1.32, 0);
  officeGroup.add(counterLedge);

  const officeAwning = new THREE.Mesh(
    new THREE.BoxGeometry(1.7, 0.14, 4.4),
    new THREE.MeshStandardMaterial({
      map: createAwningStripeTexture('#f29f05', '#1d2b38'),
      roughness: 0.72,
    }),
  );
  officeAwning.position.set(-4.35, 3.25, 0);
  officeAwning.rotation.z = 0.25;
  officeGroup.add(officeAwning);

  const windowSignTex = createSignTexture('SERVICE WINDOW', 'DISPATCH & PAYOUTS', '#16222e', '#2da8b8');
  const windowSign = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 1.1, 4.0),
    new THREE.MeshStandardMaterial({
      map: windowSignTex,
      emissiveMap: windowSignTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.24,
      roughness: 0.3,
    }),
  );
  windowSign.position.set(-3.7, 5.2, 0);
  officeGroup.add(windowSign);

  setShadow(officeGroup, true, true);
  group.add(officeGroup);
  addBoxCollider(33.2, -13.5, 7.2, 8.6, 0.25);

  // Glowing walk-up indicator circle in front of the Service Window
  const serviceWindowPos = new THREE.Vector3(27.8, 0.28, -13.5);
  const windowRingMat = new THREE.MeshBasicMaterial({
    color: 0x2da8b8,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
  });
  const windowRing = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.48, 28), windowRingMat);
  windowRing.rotation.x = -Math.PI / 2;
  windowRing.position.copy(serviceWindowPos);
  group.add(windowRing);

  // Stylized 3D Waiting Citizen NPC beside the Service Window (appears when claims are queued)
  const waitingNpc = new THREE.Group();
  waitingNpc.position.set(28.35, 0.22, -12.1);
  waitingNpc.rotation.y = Math.PI * 0.65;
  waitingNpc.visible = false;

  const npcJacket = applyStylizedRim(
    new THREE.MeshStandardMaterial({ color: 0xe0523c, roughness: 0.55 }),
    0xfff1c8,
    0.35,
  );
  const npcPants = new THREE.MeshStandardMaterial({ color: 0x2b3e50, roughness: 0.8 });
  const npcSkin = new THREE.MeshStandardMaterial({ color: 0xf0c29e, roughness: 0.62 });

  const npcLegs = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.72, 0.26), npcPants);
  npcLegs.position.y = 0.36;
  waitingNpc.add(npcLegs);
  const npcTorso = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.64, 0.3), npcJacket);
  npcTorso.position.y = 1.04;
  waitingNpc.add(npcTorso);
  const npcHead = new THREE.Mesh(new THREE.SphereGeometry(0.23, 12, 10), npcSkin);
  npcHead.position.y = 1.58;
  waitingNpc.add(npcHead);

  const npcWaveArm = new THREE.Group();
  npcWaveArm.position.set(0.35, 1.28, 0);
  const armMesh = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.52, 0.15), npcJacket);
  armMesh.position.y = 0.22;
  npcWaveArm.add(armMesh);
  waitingNpc.add(npcWaveArm);

  const npcBeacon = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.26, 0),
    new THREE.MeshStandardMaterial({
      color: 0xffbe3b,
      emissive: 0xffa600,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    }),
  );
  npcBeacon.position.y = 2.35;
  waitingNpc.add(npcBeacon);

  setShadow(waitingNpc, true, true);
  group.add(waitingNpc);

  // Perimeter Impound Fence (North, East, and partial West/South leaving wide open entrances!)
  const fencePostMat = new THREE.MeshStandardMaterial({ color: 0x354656, roughness: 0.48, metalness: 0.7 });
  const fenceRailMeshMat = new THREE.MeshStandardMaterial({
    color: 0x8fa6b8,
    roughness: 0.5,
    metalness: 0.65,
    transparent: true,
    opacity: 0.26,
    side: THREE.DoubleSide,
  });

  const fencePosts: Array<[number, number]> = [];
  // North fence (z = -38.8, x = 7.2..38.8)
  for (let fx = 7.2; fx <= 39.0; fx += 3.95) fencePosts.push([fx, -38.8]);
  // East fence (x = 38.8, z = -34.8..-7.6)
  for (let fz = -34.8; fz <= -7.4; fz += 3.9) fencePosts.push([38.8, fz]);
  // West fence north segment (x = 7.2, z = -34.8..-26.8) leaving wide west entry at z = -25..-12
  for (let fz = -34.8; fz <= -26.5; fz += 3.9) fencePosts.push([7.2, fz]);
  fencePosts.push([7.2, -10.5], [7.2, -7.6]);

  const fencePostInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.08, 0.08, 2.5, 8),
    fencePostMat,
    fencePosts.length,
  );
  fencePosts.forEach(([fx, fz], i) => {
    dummy.position.set(fx, 1.45, fz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    fencePostInst.setMatrixAt(i, dummy.matrix);
  });
  fencePostInst.castShadow = true;
  group.add(fencePostInst);

  // Fence rails + colliders
  const northFencePanel = new THREE.Mesh(new THREE.PlaneGeometry(31.6, 2.3), fenceRailMeshMat);
  northFencePanel.position.set(23, 1.4, -38.8);
  group.add(northFencePanel);
  addBoxCollider(23, -38.8, 32, 0.6, 0.15);

  const eastFencePanel = new THREE.Mesh(new THREE.PlaneGeometry(31.2, 2.3), fenceRailMeshMat);
  eastFencePanel.rotation.y = Math.PI / 2;
  eastFencePanel.position.set(38.8, 1.4, -23.2);
  group.add(eastFencePanel);
  addBoxCollider(38.8, -23.2, 0.6, 31.6, 0.15);

  addBoxCollider(7.2, -32.8, 0.6, 12.2, 0.15);

  // Hazard stripe wheel stops & cones inside yard
  const conePositions: Array<[number, number]> = [
    [10.2, -8.2],
    [10.2, -11.4],
    [24.6, -8.2],
    [24.6, -11.4],
    [8.2, -25.6],
    [8.2, -11.2],
  ];
  const coneInst = new THREE.InstancedMesh(
    new THREE.ConeGeometry(0.24, 0.68, 10),
    new THREE.MeshStandardMaterial({ color: 0xff5f24, roughness: 0.48 }),
    conePositions.length,
  );
  conePositions.forEach(([cx, cz], i) => {
    dummy.position.set(cx, 0.56, cz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    coneInst.setMatrixAt(i, dummy.matrix);
  });
  coneInst.castShadow = true;
  group.add(coneInst);

  // 6 Numbered Impound Storage Bays along north fence
  const impoundBays: ImpoundBaySlot[] = [0, 1, 2, 3, 4, 5].map((i) => ({
    x: 11.5 + i * 4.6,
    z: -33.2,
    rotY: 0,
  }));

  // =========================================================================
  // 5. DETAILED STYLIZED NEIGHBORHOOD BUILDINGS (NW, SW, SE BLOCKS)
  // =========================================================================
  const buildingSpecs: Array<{
    x: number;
    z: number;
    rotY: number;
    width: number;
    depth: number;
    height: number;
    wallColor: string;
    wallAccent: string;
    roofColor: number;
    trimColor: number;
    awningColors?: [string, string];
    signTitle?: string;
    signSub?: string;
  }> = [
    // NW Block — Suncrest Bakery & Mediterranean Townhouses
    {
      x: -14.5,
      z: -14.5,
      rotY: Math.PI / 2,
      width: 10.5,
      depth: 9.5,
      height: 10.2,
      wallColor: '#f4dab3',
      wallAccent: '#d9b584',
      roofColor: 0xc95f3c,
      trimColor: 0xe6dbc8,
      awningColors: ['#2da8b8', '#f7f3e9'],
      signTitle: 'SUNCREST',
      signSub: 'ROASTERS & BAKERY',
    },
    {
      x: -31.5,
      z: -15.5,
      rotY: 0,
      width: 10.0,
      depth: 9.2,
      height: 13.4,
      wallColor: '#e8a27c',
      wallAccent: '#c97c56',
      roofColor: 0x3b6978,
      trimColor: 0xf4ead8,
    },
    {
      x: -29.5,
      z: -31.0,
      rotY: -Math.PI / 2,
      width: 11.2,
      depth: 9.4,
      height: 11.2,
      wallColor: '#efe1c4',
      wallAccent: '#cfb992',
      roofColor: 0xc96c3c,
      trimColor: 0xe2d6c2,
    },
    {
      x: -14.5,
      z: -31.5,
      rotY: Math.PI,
      width: 9.6,
      depth: 8.8,
      height: 9.0,
      wallColor: '#a6c8bc',
      wallAccent: '#82a99c',
      roofColor: 0xb85939,
      trimColor: 0xefe7d6,
    },
    // SW Block — Apex Auto & Harbor Market
    {
      x: -15.5,
      z: 15.0,
      rotY: Math.PI,
      width: 11.2,
      depth: 9.2,
      height: 8.4,
      wallColor: '#8eb8b8',
      wallAccent: '#6c9898',
      roofColor: 0xd97d3a,
      trimColor: 0xebe3d3,
      awningColors: ['#f29f05', '#233140'],
      signTitle: 'APEX AUTO',
      signSub: 'TIRES & HYDRAULICS',
    },
    {
      x: -31.5,
      z: 16.0,
      rotY: -Math.PI / 2,
      width: 10.6,
      depth: 9.0,
      height: 9.8,
      wallColor: '#f5d2a4',
      wallAccent: '#d9ae78',
      roofColor: 0xc44f38,
      trimColor: 0xf4ede0,
      awningColors: ['#e0523c', '#f7f3e9'],
      signTitle: 'HARBOR MARKET',
      signSub: 'FRESH GOODS',
    },
    {
      x: -23.0,
      z: 31.8,
      rotY: 0,
      width: 18.0,
      depth: 9.4,
      height: 12.2,
      wallColor: '#e9c8a0',
      wallAccent: '#cca274',
      roofColor: 0x3b6575,
      trimColor: 0xf1e8d8,
    },
    // SE Block — Civic Plaza & Breeze Bistro
    {
      x: 15.5,
      z: 15.5,
      rotY: -Math.PI / 2,
      width: 10.8,
      depth: 9.2,
      height: 11.5,
      wallColor: '#efe2c6',
      wallAccent: '#d1be9a',
      roofColor: 0xba5536,
      trimColor: 0xdad0be,
      awningColors: ['#48a868', '#f7f3e9'],
      signTitle: 'BREEZE BISTRO',
      signSub: 'COASTAL KITCHEN',
    },
    {
      x: 31.5,
      z: 16.0,
      rotY: Math.PI / 2,
      width: 10.0,
      depth: 9.4,
      height: 14.0,
      wallColor: '#e3b38d',
      wallAccent: '#c4916a',
      roofColor: 0x2e5e6e,
      trimColor: 0xf2e9d8,
    },
    {
      x: 23.0,
      z: 31.8,
      rotY: 0,
      width: 19.0,
      depth: 9.4,
      height: 10.6,
      wallColor: '#f0dec0',
      wallAccent: '#d4be9a',
      roofColor: 0xc2613b,
      trimColor: 0xe6dcc8,
      signTitle: 'CIVIC PLAZA',
      signSub: 'MUNICIPAL HALL',
    },
  ];

  for (const b of buildingSpecs) {
    const bMesh = buildBuilding(b);
    bMesh.position.set(b.x, 0.18, b.z);
    bMesh.rotation.y = b.rotY;
    group.add(bMesh);

    const isRotated = Math.abs(Math.sin(b.rotY)) > 0.7;
    addBoxCollider(b.x, b.z, isRotated ? b.depth : b.width, isRotated ? b.width : b.depth, 0.25);
  }

  // =========================================================================
  // 6. HEAVILY INSTANCED STYLIZED TREES, STREETLAMPS & HYDRANTS (60 FPS!)
  // =========================================================================
  const treeCoords: Array<[number, number, number]> = [
    [-23, -23, 1.25],
    [-8.5, -24, 1.0],
    [-23, -8.5, 1.0],
    [-38, -24, 1.1],
    [-8.5, 24, 1.05],
    [-38, 25, 1.15],
    [8.5, 24, 1.05],
    [23, 23, 1.2],
    [38, 25, 1.1],
    // Outer coastal boulevard trees
    [-55, -32, 1.25],
    [-55, -14, 1.15],
    [-55, 14, 1.2],
    [-55, 32, 1.15],
    [55, -32, 1.2],
    [55, -14, 1.1],
    [55, 14, 1.25],
    [55, 32, 1.15],
    [-32, -55, 1.2],
    [-14, -55, 1.1],
    [14, -55, 1.25],
    [32, -55, 1.15],
    [-32, 55, 1.2],
    [-14, 55, 1.1],
    [14, 55, 1.15],
    [32, 55, 1.25],
  ];

  const trunkInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.18, 0.28, 2.35, 8),
    new THREE.MeshStandardMaterial({ color: 0x7b563c, roughness: 0.88 }),
    treeCoords.length,
  );
  const foliageMatA = applyStylizedRim(
    new THREE.MeshStandardMaterial({ color: 0x4ba856, roughness: 0.72 }),
    0xfff6be,
    0.36,
    2.2,
  );
  const foliageMatB = applyStylizedRim(
    new THREE.MeshStandardMaterial({ color: 0x67c460, roughness: 0.7 }),
    0xfff6be,
    0.4,
    2.2,
  );
  const puffGeo = new THREE.IcosahedronGeometry(1.28, 2);
  const canopyMainInst = new THREE.InstancedMesh(puffGeo, foliageMatA, treeCoords.length);
  const canopyCrownInst = new THREE.InstancedMesh(puffGeo, foliageMatB, treeCoords.length * 2);

  treeCoords.forEach(([tx, tz, sc], i) => {
    dummy.position.set(tx, 0.18 + 1.15 * sc, tz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx, 0.18 + 3.05 * sc, tz);
    dummy.scale.set(sc * 1.12, sc * 0.96, sc * 1.12);
    dummy.updateMatrix();
    canopyMainInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx - 0.7 * sc, 0.18 + 2.75 * sc, tz + 0.45 * sc);
    dummy.scale.set(sc * 0.78, sc * 0.74, sc * 0.78);
    dummy.updateMatrix();
    canopyCrownInst.setMatrixAt(i * 2, dummy.matrix);

    dummy.position.set(tx + 0.65 * sc, 0.18 + 3.45 * sc, tz - 0.35 * sc);
    dummy.scale.set(sc * 0.72, sc * 0.7, sc * 0.72);
    dummy.updateMatrix();
    canopyCrownInst.setMatrixAt(i * 2 + 1, dummy.matrix);

    addBoxCollider(tx, tz, 0.75 * sc, 0.75 * sc, 0.1);
  });
  trunkInst.castShadow = true;
  canopyMainInst.castShadow = true;
  canopyMainInst.receiveShadow = true;
  canopyCrownInst.castShadow = true;
  canopyCrownInst.receiveShadow = true;
  group.add(trunkInst, canopyMainInst, canopyCrownInst);

  // Instanced Streetlamps along avenues
  const lampCoords: Array<[number, number]> = [
    [-7.2, -7.2],
    [7.2, -7.2],
    [-7.2, 7.2],
    [7.2, 7.2],
    [-7.2, -38.8],
    [7.2, -38.8],
    [-7.2, 38.8],
    [7.2, 38.8],
    [-38.8, -7.2],
    [-38.8, 7.2],
    [38.8, -7.2],
    [38.8, 7.2],
    [-38.8, -38.8],
    [38.8, 38.8],
    [-38.8, 38.8],
    [38.8, -38.8],
  ];
  const lampPoleInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.09, 0.13, 4.8, 8),
    new THREE.MeshStandardMaterial({ color: 0x263542, roughness: 0.45, metalness: 0.72 }),
    lampCoords.length,
  );
  const lampBulbInst = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.28, 10, 8),
    new THREE.MeshStandardMaterial({
      color: 0xfff3c8,
      emissive: 0xffc864,
      emissiveIntensity: 1.65,
      roughness: 0.15,
    }),
    lampCoords.length,
  );
  lampCoords.forEach(([lx, lz], i) => {
    dummy.position.set(lx, 2.55, lz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    lampPoleInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(lx, 5.05, lz);
    dummy.updateMatrix();
    lampBulbInst.setMatrixAt(i, dummy.matrix);
  });
  lampPoleInst.castShadow = true;
  group.add(lampPoleInst, lampBulbInst);

  // Instanced Fire Hydrants
  const hydrantCoords: Array<[number, number]> = [
    [-7.4, -18],
    [-22, 7.4],
    [7.4, 20],
    [26, 39.2],
  ];
  const hydrantInst = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.16, 0.2, 0.82, 10),
    new THREE.MeshStandardMaterial({ color: 0xd93829, roughness: 0.38, metalness: 0.25 }),
    hydrantCoords.length,
  );
  hydrantCoords.forEach(([hx, hz], i) => {
    dummy.position.set(hx, 0.58, hz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    hydrantInst.setMatrixAt(i, dummy.matrix);
  });
  hydrantInst.castShadow = true;
  group.add(hydrantInst);

  // 7. Ambient Legally Parked Cars (give the neighborhood life!)
  const ambientCars: Array<{ x: number; z: number; rotY: number; style: VehicleStyle; color: number }> = [
    { x: -34, z: -41.6, rotY: Math.PI / 2, style: 'sedan', color: 0x3b72a8 },
    { x: -16, z: 41.6, rotY: -Math.PI / 2, style: 'suv', color: 0x628070 },
    { x: 32, z: 41.6, rotY: Math.PI / 2, style: 'hatchback', color: 0xe6d6b8 },
    { x: -41.6, z: -20, rotY: 0, style: 'van', color: 0xf4eee0 },
    { x: 41.6, z: 18, rotY: Math.PI, style: 'coupe', color: 0xd46a4e },
    { x: -41.6, z: 24, rotY: Math.PI, style: 'sedan', color: 0x4b949e },
  ];
  for (const ac of ambientCars) {
    const car = buildStylizedVehicle({
      style: ac.style,
      color: ac.color,
      label: 'Parked Car',
      hazardLights: false,
    });
    car.root.position.set(ac.x, 0.04, ac.z);
    car.root.rotation.y = ac.rotY;
    group.add(car.root);
    const isEW = Math.abs(Math.sin(ac.rotY)) > 0.7;
    addBoxCollider(ac.x, ac.z, isEW ? 4.4 : 2.1, isEW ? 2.1 : 4.4, 0.15);
  }

  // 8. Floating Sunlit Dust Motes
  const moteCount = 110;
  const motePos = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    motePos[i * 3] = Math.sin(i * 12.7) * 52;
    motePos[i * 3 + 1] = 1.4 + ((i * 7.3) % 12);
    motePos[i * 3 + 2] = Math.cos(i * 19.3) * 52;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const motes = new THREE.Points(
    moteGeo,
    new THREE.PointsMaterial({
      color: 0xfff6d2,
      size: 0.2,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    }),
  );
  group.add(motes);

  // 9. Curated Badly Parked Violation Spawn Slots across the neighborhood
  const violationSpawnSlots: ViolationSpawnSlot[] = [
    {
      id: 'v-hydrant-bakery',
      x: -4.2,
      z: -18.0,
      rotY: 0.08,
      reason: 'Fire Hydrant Zone',
      streetDesc: 'Central Ave — Outside Suncrest Bakery',
      style: 'hatchback',
      color: 0x3bc2b3,
      label: 'Mint Hatchback',
    },
    {
      id: 'v-crosswalk-center',
      x: -7.5,
      z: 2.2,
      rotY: Math.PI / 2 - 0.12,
      reason: 'Blocking Crosswalk',
      streetDesc: 'Main St & Central Ave Crosswalk',
      style: 'coupe',
      color: 0xe04f3d,
      label: 'Coral Sport Coupe',
    },
    {
      id: 'v-sidewalk-bistro',
      x: 7.4,
      z: 19.5,
      rotY: -0.22,
      reason: 'Parked on Sidewalk',
      streetDesc: 'Central Ave — Breeze Bistro Patio',
      style: 'suv',
      color: 0x3e89c9,
      label: 'Coastal Blue SUV',
    },
    {
      id: 'v-doublepark-market',
      x: -22.5,
      z: 3.4,
      rotY: Math.PI / 2 + 0.06,
      reason: 'Double-Parked',
      streetDesc: 'Main St — Harbor Market Lane',
      style: 'van',
      color: 0xf4c542,
      label: 'Delivery Van',
    },
    {
      id: 'v-crosswalk-south',
      x: 2.5,
      z: 39.2,
      rotY: 0.14,
      reason: 'Blocking Crosswalk',
      streetDesc: 'South Blvd & Central Ave Crosswalk',
      style: 'sedan',
      color: 0xc9527c,
      label: 'Berry Compact Sedan',
    },
    {
      id: 'v-sidewalk-northwest',
      x: -38.4,
      z: -32.0,
      rotY: 0.35,
      reason: 'Parked on Sidewalk',
      streetDesc: 'West Ave — Townhouse Corner',
      style: 'coupe',
      color: 0x52c47d,
      label: 'Emerald GT Coupe',
    },
    {
      id: 'v-doublepark-east',
      x: 43.2,
      z: 6.5,
      rotY: Math.PI - 0.1,
      reason: 'Double-Parked',
      streetDesc: 'East Ave — Southbound Live Lane',
      style: 'hatchback',
      color: 0xf27f3d,
      label: 'Tangerine Hatch',
    },
    {
      id: 'v-redcurb-civic',
      x: 26.0,
      z: 42.2,
      rotY: -Math.PI / 2 + 0.08,
      reason: 'No-Parking Red Curb',
      streetDesc: 'South Blvd — Civic Plaza Red Curb',
      style: 'suv',
      color: 0x8f6ed5,
      label: 'Lavender Cruiser',
    },
    {
      id: 'v-hydrant-auto',
      x: -22.0,
      z: 4.6,
      rotY: -Math.PI / 2 - 0.09,
      reason: 'Fire Hydrant Zone',
      streetDesc: 'Main St — Apex Auto Hydrant',
      style: 'sedan',
      color: 0x45b8ac,
      label: 'Teal City Sedan',
    },
    {
      id: 'v-crosswalk-north',
      x: -10.5,
      z: -43.5,
      rotY: Math.PI / 2 + 0.15,
      reason: 'Blocking Crosswalk',
      streetDesc: 'North Blvd & Central Ave Crosswalk',
      style: 'van',
      color: 0xe8e1cf,
      label: 'Suncrest Camper Van',
    },
  ];

  // Lightweight per-frame animated beacons, waiting claimant NPC & breeze particles
  const update = (elapsed: number, isTowingCar: boolean, hasWaitingClaimant: boolean) => {
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * (isTowingCar ? 5.2 : 2.2));
    dropRing.scale.setScalar(1 + pulse * (isTowingCar ? 0.09 : 0.04));
    dropRingMat.color.setHex(isTowingCar ? 0x48e08a : 0xffbe3b);
    dropRingMat.opacity = isTowingCar ? 0.65 + pulse * 0.3 : 0.45 + pulse * 0.2;
    dropBeam.visible = isTowingCar;
    dropBeamMat.opacity = 0.1 + pulse * 0.14;

    const winPulse = 0.5 + 0.5 * Math.sin(elapsed * (hasWaitingClaimant ? 4.8 : 2.8));
    windowRing.scale.setScalar(1 + winPulse * (hasWaitingClaimant ? 0.13 : 0.07));
    windowRingMat.color.setHex(hasWaitingClaimant ? 0xffbe3b : 0x2da8b8);
    windowRingMat.opacity = 0.55 + winPulse * 0.35;

    waitingNpc.visible = hasWaitingClaimant;
    if (hasWaitingClaimant) {
      npcWaveArm.rotation.z = -0.35 + Math.sin(elapsed * 6.0) * 0.32;
      npcBeacon.position.y = 2.35 + Math.sin(elapsed * 3.8) * 0.18;
      npcBeacon.rotation.y = elapsed * 2.4;
    }

    motes.position.y = Math.sin(elapsed * 0.6) * 0.45;
    motes.rotation.y = elapsed * 0.015;
  };

  return {
    group,
    colliders,
    worldHalfExtent: 56,
    dropOffCenter,
    dropOffRadius: 6.8,
    serviceWindowPos,
    serviceWindowRadius: 4.2,
    impoundBays,
    violationSpawnSlots,
    update,
  };
}
