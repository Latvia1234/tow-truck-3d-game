import * as THREE from 'three';
import { createDashboardGaugeTexture, createHazardStripeTexture } from './texturesAndMaterials';

export interface TowTruckRig {
  root: THREE.Group;
  chassisGroup: THREE.Group;
  frontLeftPivot: THREE.Group;
  frontRightPivot: THREE.Group;
  wheelMeshes: THREE.Object3D[];
  headlightMat: THREE.MeshStandardMaterial;
  brakeLightMat: THREE.MeshStandardMaterial;
  reverseLightMat: THREE.MeshStandardMaterial;
  beaconLeftMat: THREE.MeshStandardMaterial;
  beaconRightMat: THREE.MeshStandardMaterial;
  beaconRotor: THREE.Group;
  beaconLight: THREE.PointLight;
  boomPivot: THREE.Group;
  winchDrum: THREE.Mesh;
  boomTipLocal: THREE.Vector3;
  hangingHookGroup: THREE.Group;
  hitchPointLocal: THREE.Vector3;
  alignmentGuide: THREE.Group;
  alignmentGuideMat: THREE.MeshBasicMaterial;
}

export interface StylizedCarRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  wheelMeshes: THREE.Object3D[];
  hazardMats: THREE.MeshStandardMaterial[];
  brakeLightMat: THREE.MeshStandardMaterial;
  frontTowPointLocal: THREE.Vector3;
  halfLength: number;
  label: string;
}

export interface DriverCharacterRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  eyelids: THREE.Mesh[];
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
}

export type VehicleStyle = 'hatchback' | 'coupe' | 'sedan' | 'suv' | 'van';

export interface CharacterAppearance {
  skinColor?: number;
  hairColor?: number;
  eyeColor?: number;
  topColor?: number;
  shirtColor?: number;
  pantsColor?: number;
  shoeColor?: number;
  hatStyle?: 'none' | 'cap' | 'beanie';
  hatColor?: number;
  hasSafetyVest?: boolean;
  hasBackpack?: boolean;
  backpackColor?: number;
  hairStyle?: 'short' | 'bob' | 'ponytail' | 'curly';
}

function enableShadows(obj: THREE.Object3D, cast = true, receive = true) {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

/** Shared reusable 6-spoke machined alloy wheel + chamfered tire + brake rotor + lug ring cache. */
const wheelGeoCache = new Map<
  string,
  {
    tireGeo: THREE.BufferGeometry;
    rimBarrelGeo: THREE.BufferGeometry;
    rotorGeo: THREE.BufferGeometry;
    hubGeo: THREE.BufferGeometry;
    lugRingGeo: THREE.BufferGeometry;
    spokeGeo: THREE.BufferGeometry;
    caliperGeo: THREE.BufferGeometry;
  }
>();

function getWheelGeos(radius: number, width: number) {
  const key = `${radius.toFixed(2)}_${width.toFixed(2)}`;
  const cached = wheelGeoCache.get(key);
  if (cached) return cached;

  const hw = width * 0.5;
  const rInner = radius * 0.62;
  const rOuter = radius;
  const pts = [
    new THREE.Vector2(rInner, -hw * 0.9),
    new THREE.Vector2(rOuter * 0.92, -hw),
    new THREE.Vector2(rOuter, -hw * 0.7),
    new THREE.Vector2(rOuter, hw * 0.7),
    new THREE.Vector2(rOuter * 0.92, hw),
    new THREE.Vector2(rInner, hw * 0.9),
    new THREE.Vector2(rInner, -hw * 0.9),
  ];
  const tireGeo = new THREE.LatheGeometry(pts, 22);
  tireGeo.rotateZ(Math.PI / 2);

  const rimBarrelGeo = new THREE.CylinderGeometry(rInner * 1.03, rInner * 1.03, width * 0.82, 18);
  rimBarrelGeo.rotateZ(Math.PI / 2);

  const rotorGeo = new THREE.CylinderGeometry(rInner * 0.74, rInner * 0.74, width * 0.36, 16);
  rotorGeo.rotateZ(Math.PI / 2);

  const hubGeo = new THREE.CylinderGeometry(rInner * 0.32, rInner * 0.32, width * 0.94, 12);
  hubGeo.rotateZ(Math.PI / 2);

  const lugRingGeo = new THREE.TorusGeometry(rInner * 0.42, radius * 0.028, 6, 12);
  lugRingGeo.rotateY(Math.PI / 2);

  const spokeGeo = new THREE.BoxGeometry(width * 0.9, rInner * 1.88, radius * 0.125);
  const caliperGeo = new THREE.BoxGeometry(width * 0.42, rInner * 0.46, rInner * 0.32);

  const entry = { tireGeo, rimBarrelGeo, rotorGeo, hubGeo, lugRingGeo, spokeGeo, caliperGeo };
  wheelGeoCache.set(key, entry);
  return entry;
}

function buildMachinedAlloyWheel(
  radius: number,
  width: number,
  tireMat: THREE.Material,
  alloyMat: THREE.Material,
  darkBarrelMat: THREE.Material,
  rotorMat: THREE.Material,
  caliperMat?: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const geos = getWheelGeos(radius, width);

  g.add(new THREE.Mesh(geos.tireGeo, tireMat));
  g.add(new THREE.Mesh(geos.rimBarrelGeo, darkBarrelMat));
  g.add(new THREE.Mesh(geos.rotorGeo, rotorMat));
  g.add(new THREE.Mesh(geos.hubGeo, alloyMat));

  for (const side of [-1, 1]) {
    const lug = new THREE.Mesh(geos.lugRingGeo, darkBarrelMat);
    lug.position.x = side * width * 0.44;
    g.add(lug);
  }

  for (let i = 0; i < 3; i++) {
    const spoke = new THREE.Mesh(geos.spokeGeo, alloyMat);
    spoke.rotation.x = (i * Math.PI) / 3;
    g.add(spoke);
  }

  if (caliperMat) {
    const cal = new THREE.Mesh(geos.caliperGeo, caliperMat);
    cal.position.set(0, radius * 0.15, radius * 0.24);
    g.add(cal);
  }
  return g;
}

function extrudeSideProfile(
  shape: THREE.Shape,
  width: number,
  bevelThickness = 0.12,
  bevelSize = 0.1,
  bevelSegments = 4,
): THREE.BufferGeometry {
  const depth = Math.max(0.18, width - bevelThickness * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments: 12,
  });
  geo.translate(0, 0, -depth / 2);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createAutomotivePaint(color: number, metalness = 0.55, roughness = 0.16): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color,
    metalness,
    roughness,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    reflectivity: 0.95,
    envMapIntensity: 1.45,
  });
}

/** Crystal-clear reflective automotive glass material showing detailed interiors clearly behind it. */
function createAutomotiveGlass(): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: 0x101d29,
    metalness: 0.12,
    roughness: 0.04,
    transparent: true,
    opacity: 0.62,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    reflectivity: 1.0,
    envMapIntensity: 1.8,
    depthWrite: false,
  });
}

/**
 * Hero Commercial Tow Truck (~6.2m long x 2.35m wide x 2.65m tall):
 * - Hollow sculpted cab shell with crystal-clear front windshield (with gasket & twin wipers),
 *   left/right side door windows, and rear cab window
 * - Full visible cab interior behind the glass: dashboard with glowing gauge cluster, steering wheel,
 *   bucket seats with headrests, center console, interior rear-view mirror
 * - Explicit recessed cab doors with dark seams, chrome door handles, hinge plates, dual-arm mirrors
 * - Glossy amber/charcoal clearcoat livery, rotating amber LED lightbar, 6-spoke machined alloy wheels,
 *   and articulated hydraulic wrecker boom with cable drum & work lights.
 */
export function buildDrivableTowTruck(): TowTruckRig {
  const root = new THREE.Group();
  const chassisGroup = new THREE.Group();
  root.add(chassisGroup);

  const amberPaint = createAutomotivePaint(0xf2a20a, 0.35, 0.16);
  const charcoalTrim = new THREE.MeshPhysicalMaterial({
    color: 0x1d2732,
    roughness: 0.38,
    metalness: 0.56,
    clearcoat: 0.4,
    clearcoatRoughness: 0.22,
    envMapIntensity: 1.15,
  });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.88, metalness: 0.04 });
  const interiorMat = new THREE.MeshStandardMaterial({ color: 0x262c34, roughness: 0.82, metalness: 0.06 });
  const seatFabricMat = new THREE.MeshStandardMaterial({ color: 0x38414c, roughness: 0.88, metalness: 0.02 });
  const chromeMat = new THREE.MeshPhysicalMaterial({
    color: 0xf0f6fc,
    roughness: 0.07,
    metalness: 0.98,
    clearcoat: 0.7,
    envMapIntensity: 1.8,
  });
  const mirrorGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0xdcebf7,
    roughness: 0.03,
    metalness: 1.0,
    envMapIntensity: 2.0,
  });
  const rotorMat = new THREE.MeshStandardMaterial({ color: 0x7e8a96, roughness: 0.36, metalness: 0.85 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xd93629, roughness: 0.32, metalness: 0.42 });
  const glassMat = createAutomotiveGlass();
  const hazardMat = new THREE.MeshStandardMaterial({
    map: createHazardStripeTexture(2),
    roughness: 0.42,
    metalness: 0.18,
  });

  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfffce8,
    emissive: 0xffe8a6,
    emissiveIntensity: 2.2,
    roughness: 0.1,
  });
  const turnSignalMat = new THREE.MeshStandardMaterial({
    color: 0xff9d00,
    emissive: 0xff8800,
    emissiveIntensity: 1.4,
    roughness: 0.16,
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xd4221a,
    emissive: 0xff261b,
    emissiveIntensity: 0.65,
    roughness: 0.14,
  });
  const reverseLightMat = new THREE.MeshStandardMaterial({
    color: 0xe6eff7,
    emissive: 0xffffff,
    emissiveIntensity: 0.14,
    roughness: 0.16,
  });
  const beaconLeftMat = new THREE.MeshStandardMaterial({
    color: 0xffb300,
    emissive: 0xffa000,
    emissiveIntensity: 3.1,
    roughness: 0.1,
  });
  const beaconRightMat = new THREE.MeshStandardMaterial({
    color: 0xffb300,
    emissive: 0xffa000,
    emissiveIntensity: 0.5,
    roughness: 0.1,
  });

  // 1. Heavy steel chassis rails (length ~6.2m: z from -3.15 to +3.05)
  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.34, 6.05), charcoalTrim);
  frame.position.set(0, 0.6, -0.05);
  chassisGroup.add(frame);

  // 2. SCULPTED HOLLOW CAB & AERODYNAMIC HOOD
  // 2a. Sculpted Hood & Lower Front Cowl (z: 1.75 .. 3.02, y: 0.72 .. 1.66)
  const hoodShape = new THREE.Shape();
  hoodShape.moveTo(1.72, 0.72);
  hoodShape.lineTo(2.94, 0.72);
  hoodShape.quadraticCurveTo(3.08, 0.92, 3.02, 1.38);
  hoodShape.quadraticCurveTo(2.96, 1.6, 2.66, 1.64);
  hoodShape.lineTo(1.72, 1.72);
  hoodShape.closePath();
  const hoodMesh = new THREE.Mesh(extrudeSideProfile(hoodShape, 2.18, 0.12, 0.1, 4), amberPaint);
  chassisGroup.add(hoodMesh);

  // 2b. Hollow Cab Floor, Lower Door Walls & Rear Bulkhead (ONLY up to beltline y = 1.72!)
  const cabFloor = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.18, 1.62), charcoalTrim);
  cabFloor.position.set(0, 0.78, 1.04);
  chassisGroup.add(cabFloor);

  // Lower left & right side door shells (with interior depth so cab is genuinely hollow!)
  for (const sx of [-1, 1]) {
    const doorLower = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.92, 1.54), amberPaint);
    doorLower.position.set(sx * 1.08, 1.28, 1.04);
    chassisGroup.add(doorLower);

    // Charcoal lower livery stripe along doors & hood
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.18, 2.48), charcoalTrim);
    stripe.position.set(sx * 1.15, 1.24, 1.52);
    chassisGroup.add(stripe);

    // Explicit recessed door seam lines (front, rear, bottom)
    const seamF = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.86, 0.025), rubberMat);
    seamF.position.set(sx * 1.155, 1.28, 1.68);
    chassisGroup.add(seamF);
    const seamR = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.86, 0.025), rubberMat);
    seamR.position.set(sx * 1.155, 1.28, 0.44);
    chassisGroup.add(seamR);
    const seamB = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.025, 1.24), rubberMat);
    seamB.position.set(sx * 1.155, 0.86, 1.06);
    chassisGroup.add(seamB);

    // Contoured chrome door handle + recessed finger cup
    const handleCup = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.09, 0.22), rubberMat);
    handleCup.position.set(sx * 1.152, 1.52, 0.68);
    chassisGroup.add(handleCup);
    const handleBar = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.045, 0.2), chromeMat);
    handleBar.position.set(sx * 1.185, 1.53, 0.68);
    chassisGroup.add(handleBar);

    // Lower door hinge plates
    for (const hy of [1.02, 1.48]) {
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.07, 0.09), charcoalTrim);
      hinge.position.set(sx * 1.16, hy, 1.65);
      chassisGroup.add(hinge);
    }

    // Front raked A-pillar (connects cowl at z=1.82, y=1.70 to roof brow at z=1.52, y=2.48)
    const aPillar = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.86, 0.13), amberPaint);
    aPillar.position.set(sx * 1.08, 2.09, 1.67);
    aPillar.rotation.x = -0.36;
    chassisGroup.add(aPillar);

    // Rear B-pillar (z=0.32, y=1.70..2.48)
    const bPillar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.82, 0.2), amberPaint);
    bPillar.position.set(sx * 1.08, 2.1, 0.34);
    chassisGroup.add(bPillar);

    // Upper side door window frame rail
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.1, 1.24), amberPaint);
    topRail.position.set(sx * 1.08, 2.48, 0.94);
    chassisGroup.add(topRail);

    // Dual-arm chrome side mirror with genuine reflective mirror glass!
    for (const my of [1.82, 2.24]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.3, 6), chromeMat);
      arm.rotation.z = Math.PI / 2;
      arm.position.set(sx * 1.22, my, 1.56);
      chassisGroup.add(arm);
    }
    const mirrorHousing = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.46, 0.18), charcoalTrim);
    mirrorHousing.position.set(sx * 1.36, 2.03, 1.54);
    chassisGroup.add(mirrorHousing);
    const mirrorGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.4), mirrorGlassMat);
    mirrorGlass.position.set(sx * 1.36, 2.03, 1.445);
    mirrorGlass.rotation.y = Math.PI;
    chassisGroup.add(mirrorGlass);

    // Side running-board cab step & mud flap
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, 1.28), chromeMat);
    step.position.set(sx * 1.16, 0.56, 1.06);
    chassisGroup.add(step);
    const mudFlap = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.42, 0.05), rubberMat);
    mudFlap.position.set(sx * 1.02, 0.44, -2.72);
    chassisGroup.add(mudFlap);

    // Twin vertical chrome exhaust stacks with perforated heat shields
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 2.42, 12), chromeMat);
    stack.position.set(sx * 1.08, 1.98, 0.16);
    chassisGroup.add(stack);
    const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 1.05, 12), charcoalTrim);
    shield.position.set(sx * 1.08, 1.62, 0.16);
    chassisGroup.add(shield);
  }

  // Rear cab wall lower section + upper header leaving genuine rear window opening!
  const rearCabLower = new THREE.Mesh(new THREE.BoxGeometry(2.22, 1.02, 0.14), amberPaint);
  rearCabLower.position.set(0, 1.26, 0.3);
  chassisGroup.add(rearCabLower);
  const rearCabHeader = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.18, 0.16), amberPaint);
  rearCabHeader.position.set(0, 2.46, 0.3);
  chassisGroup.add(rearCabHeader);

  // Sculpted beveled Cab Roof Cap (y = 2.48 .. 2.66)
  const roofShape = new THREE.Shape();
  roofShape.moveTo(0.28, 2.48);
  roofShape.lineTo(1.56, 2.48);
  roofShape.quadraticCurveTo(1.48, 2.64, 1.28, 2.65);
  roofShape.lineTo(0.46, 2.65);
  roofShape.quadraticCurveTo(0.28, 2.62, 0.28, 2.48);
  roofShape.closePath();
  const roofCap = new THREE.Mesh(extrudeSideProfile(roofShape, 2.26, 0.08, 0.06, 3), amberPaint);
  chassisGroup.add(roofCap);

  // 3. VISIBLE DETAILED CAB INTERIOR BEHIND THE GLASS!
  // Molded dashboard + glowing gauge cluster
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.38, 0.44), interiorMat);
  dash.position.set(0, 1.56, 1.58);
  chassisGroup.add(dash);

  const gaugeTex = createDashboardGaugeTexture();
  const gaugePanel = new THREE.Mesh(
    new THREE.PlaneGeometry(0.92, 0.22),
    new THREE.MeshStandardMaterial({
      map: gaugeTex,
      emissiveMap: gaugeTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.9,
      roughness: 0.25,
    }),
  );
  gaugePanel.position.set(0.24, 1.62, 1.355);
  gaugePanel.rotation.y = Math.PI;
  chassisGroup.add(gaugePanel);

  // Angled steering column + steering wheel with rim & 3 spokes (driver left side +X facing +Z)
  const steerGroup = new THREE.Group();
  steerGroup.position.set(0.54, 1.68, 1.26);
  steerGroup.rotation.x = 0.45;
  const steerRim = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.026, 8, 18), rubberMat);
  steerGroup.add(steerRim);
  const steerHub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.06, 10), interiorMat);
  steerHub.rotation.x = Math.PI / 2;
  steerGroup.add(steerHub);
  for (let i = 0; i < 3; i++) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.18, 0.022), chromeMat);
    sp.rotation.z = (i * Math.PI * 2) / 3;
    sp.position.set(-Math.sin(sp.rotation.z) * 0.09, Math.cos(sp.rotation.z) * 0.09, 0);
    steerGroup.add(sp);
  }
  chassisGroup.add(steerGroup);

  // Driver & Passenger Contoured Bucket Seats with Headrests + Center Console
  for (const sx of [-0.54, 0.54]) {
    const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.14, 0.52), seatFabricMat);
    cushion.position.set(sx, 1.18, 0.92);
    chassisGroup.add(cushion);
    const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.68, 0.14), seatFabricMat);
    backrest.position.set(sx, 1.56, 0.66);
    backrest.rotation.x = -0.14;
    chassisGroup.add(backrest);
    const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.2, 0.12), seatFabricMat);
    headrest.position.set(sx, 2.02, 0.62);
    chassisGroup.add(headrest);
  }
  const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 0.72), interiorMat);
  consoleBox.position.set(0, 1.18, 1.05);
  chassisGroup.add(consoleBox);

  // Interior rear-view mirror suspended from top windshield header
  const innerMirror = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.04), rubberMat);
  innerMirror.position.set(0, 2.34, 1.48);
  chassisGroup.add(innerMirror);

  // 4. CRYSTAL-CLEAR REFLECTIVE WINDSHIELD, SIDE DOOR WINDOWS & REAR WINDOW!
  // Front windshield pane + black rubber gasket frame
  const wsGroup = new THREE.Group();
  wsGroup.position.set(0, 2.09, 1.68);
  wsGroup.rotation.x = -0.36;
  const wsGlass = new THREE.Mesh(new THREE.PlaneGeometry(2.02, 0.82), glassMat);
  wsGroup.add(wsGlass);
  // Rubber gasket frame (top, bottom, left, right strips)
  const gTop = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.05, 0.04), rubberMat);
  gTop.position.y = 0.41;
  wsGroup.add(gTop);
  const gBot = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.05, 0.04), rubberMat);
  gBot.position.y = -0.41;
  wsGroup.add(gBot);
  chassisGroup.add(wsGroup);

  // Two detailed windshield wipers seated cleanly on the front windshield base!
  for (const wx of [-0.46, 0.38]) {
    const wiperPivot = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.05, 8), rubberMat);
    wiperPivot.position.set(wx - 0.16, 1.75, 1.84);
    chassisGroup.add(wiperPivot);
    const wiperBlade = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.032, 0.032), rubberMat);
    wiperBlade.position.set(wx + 0.08, 1.83, 1.81);
    wiperBlade.rotation.z = 0.24;
    wiperBlade.rotation.x = -0.36;
    chassisGroup.add(wiperBlade);
  }

  // Left & Right side door windows (transparent reflective glass panes inside door cutouts!)
  const sideWinGeo = new THREE.PlaneGeometry(1.16, 0.7);
  for (const sx of [-1, 1]) {
    const sideWin = new THREE.Mesh(sideWinGeo, glassMat);
    sideWin.position.set(sx * 1.11, 2.09, 0.98);
    sideWin.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
    chassisGroup.add(sideWin);
  }

  // Rear cab window facing the wrecker boom & cable drum!
  const rearWin = new THREE.Mesh(new THREE.PlaneGeometry(1.66, 0.62), glassMat);
  rearWin.position.set(0, 2.08, 0.29);
  rearWin.rotation.y = Math.PI;
  chassisGroup.add(rearWin);

  // 5. FRONT CHROME GRILLE, HEAVY STEEL BUMPER, TOW SHACKLES & PROJECTOR HEADLIGHTS
  const grilleFrame = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.66, 0.12), chromeMat);
  grilleFrame.position.set(0, 1.18, 3.04);
  chassisGroup.add(grilleFrame);
  const grilleInner = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.54, 0.13), charcoalTrim);
  grilleInner.position.set(0, 1.18, 3.05);
  chassisGroup.add(grilleInner);
  for (let i = -2; i <= 2; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.036, 0.15), chromeMat);
    slat.position.set(0, 1.18 + i * 0.1, 3.06);
    chassisGroup.add(slat);
  }

  const pushBumper = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.34, 0.34), hazardMat);
  pushBumper.position.set(0, 0.68, 3.12);
  chassisGroup.add(pushBumper);
  for (const sx of [-0.62, 0.62]) {
    const shackle = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.028, 6, 12), chromeMat);
    shackle.position.set(sx, 0.68, 3.31);
    chassisGroup.add(shackle);
  }

  // Clear headlight housings with LED projectors & orange turn signals
  for (const sx of [-0.88, 0.88]) {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.12), chromeMat);
    housing.position.set(sx, 1.15, 3.01);
    chassisGroup.add(housing);
    const projector = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.14, 12), headlightMat);
    projector.rotation.x = Math.PI / 2;
    projector.position.set(sx - Math.sign(sx) * 0.06, 1.15, 3.02);
    chassisGroup.add(projector);
    const signal = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.16, 0.14), turnSignalMat);
    signal.position.set(sx + Math.sign(sx) * 0.13, 1.15, 3.02);
    chassisGroup.add(signal);
  }

  // 6. ROOF AMBER LED LIGHTBAR (Transparent outer dome + rotating/flashing modules)
  const lightbarBase = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.1, 0.34), charcoalTrim);
  lightbarBase.position.set(0, 2.7, 0.96);
  chassisGroup.add(lightbarBase);

  const amberDomeMat = new THREE.MeshPhysicalMaterial({
    color: 0xffb300,
    roughness: 0.08,
    metalness: 0.05,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const amberDome = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.22, 0.3), amberDomeMat);
  amberDome.position.set(0, 2.84, 0.96);
  chassisGroup.add(amberDome);

  const beaconLeft = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.2), beaconLeftMat);
  beaconLeft.position.set(-0.48, 2.84, 0.96);
  chassisGroup.add(beaconLeft);
  const beaconRight = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.2), beaconRightMat);
  beaconRight.position.set(0.48, 2.84, 0.96);
  chassisGroup.add(beaconRight);

  const beaconRotor = new THREE.Group();
  beaconRotor.position.set(0, 2.84, 0.96);
  beaconRotor.add(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.15, 0.08), headlightMat));
  chassisGroup.add(beaconRotor);

  const beaconLight = new THREE.PointLight(0xffaa1a, 1.8, 12, 2);
  beaconLight.position.set(0, 3.25, 0.96);
  chassisGroup.add(beaconLight);

  // 7. REAR WRECKER BODY, TOOL LOCKERS, HYDRAULIC BOOM CRANE & WORK LIGHTS
  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(2.32, 0.42, 3.35), charcoalTrim);
  rearDeck.position.set(0, 1.04, -1.48);
  chassisGroup.add(rearDeck);

  const podShape = new THREE.Shape();
  podShape.moveTo(-3.12, 0.82);
  podShape.lineTo(0.14, 0.82);
  podShape.lineTo(0.14, 1.76);
  podShape.quadraticCurveTo(0.06, 1.88, -0.14, 1.86);
  podShape.lineTo(-2.55, 1.68);
  podShape.quadraticCurveTo(-3.12, 1.56, -3.12, 1.18);
  podShape.closePath();
  const sidePodGeo = extrudeSideProfile(podShape, 0.42, 0.05, 0.04, 3);
  for (const sx of [-1.02, 1.02]) {
    const pod = new THREE.Mesh(sidePodGeo, amberPaint);
    pod.position.x = sx;
    chassisGroup.add(pod);
    const lockerHandle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.34), chromeMat);
    lockerHandle.position.set(sx + Math.sign(sx) * 0.22, 1.34, -0.82);
    chassisGroup.add(lockerHandle);
  }

  // Rear bumper + brake & reverse lights
  const rearBar = new THREE.Mesh(new THREE.BoxGeometry(2.34, 0.3, 0.22), hazardMat);
  rearBar.position.set(0, 0.84, -3.18);
  chassisGroup.add(rearBar);
  for (const sx of [-0.9, 0.9]) {
    const brake = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.1), brakeLightMat);
    brake.position.set(sx, 1.22, -3.14);
    chassisGroup.add(brake);
  }
  for (const sx of [-0.46, 0.46]) {
    const rev = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.1), reverseLightMat);
    rev.position.set(sx, 1.22, -3.14);
    chassisGroup.add(rev);
  }

  // A-frame hydraulic boom tower + dual rear work lights + wound steel cable drum
  for (const sx of [-0.56, 0.56]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.62, 0.3), charcoalTrim);
    leg.position.set(sx, 1.94, -0.52);
    leg.rotation.z = sx > 0 ? 0.16 : -0.16;
    chassisGroup.add(leg);

    // Boom work light facing rear
    const wl = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.12), headlightMat);
    wl.position.set(sx * 0.72, 2.74, -0.66);
    chassisGroup.add(wl);
  }
  const crossHeader = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.24, 0.36), charcoalTrim);
  crossHeader.position.set(0, 2.68, -0.52);
  chassisGroup.add(crossHeader);

  const winchDrum = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.74, 16),
    new THREE.MeshStandardMaterial({ color: 0x768290, roughness: 0.34, metalness: 0.88 }),
  );
  winchDrum.rotation.z = Math.PI / 2;
  winchDrum.position.set(0, 1.56, -0.76);
  chassisGroup.add(winchDrum);

  const boomPivot = new THREE.Group();
  boomPivot.position.set(0, 1.82, -0.66);
  chassisGroup.add(boomPivot);

  const boomArm = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.38, 3.25), amberPaint);
  boomArm.position.set(0, 0.64, -1.36);
  boomArm.rotation.x = 0.34;
  boomPivot.add(boomArm);

  const boomInner = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.26, 1.05), charcoalTrim);
  boomInner.position.set(0, 1.08, -2.62);
  boomInner.rotation.x = 0.34;
  boomPivot.add(boomInner);

  const pulleyWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.12, 14), chromeMat);
  pulleyWheel.rotation.z = Math.PI / 2;
  pulleyWheel.position.set(0, 1.2, -2.92);
  boomPivot.add(pulleyWheel);

  for (const sx of [-0.34, 0.34]) {
    const cylBase = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.9, 10), charcoalTrim);
    cylBase.position.set(sx, -0.05, -0.52);
    cylBase.rotation.x = -0.52;
    boomPivot.add(cylBase);
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 1.42, 10), chromeMat);
    piston.position.set(sx, 0.16, -0.74);
    piston.rotation.x = -0.52;
    boomPivot.add(piston);
  }

  const hangingHookGroup = new THREE.Group();
  hangingHookGroup.position.set(0, 1.18, -2.92);
  boomPivot.add(hangingHookGroup);

  const idleCable = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.32, 8), chromeMat);
  idleCable.position.set(0, -0.66, 0);
  hangingHookGroup.add(idleCable);

  const jHook = new THREE.Mesh(
    new THREE.TorusGeometry(0.19, 0.055, 10, 18, Math.PI * 1.48),
    chromeMat,
  );
  jHook.position.set(0, -1.4, 0);
  jHook.rotation.z = Math.PI * 0.72;
  hangingHookGroup.add(jHook);

  const stinger = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.15, 0.92), charcoalTrim);
  stinger.position.set(0, 0.42, -3.5);
  chassisGroup.add(stinger);

  // 8. Diegetic Ground Alignment Arc behind rear winch
  const alignmentGuide = new THREE.Group();
  alignmentGuide.position.set(0, 0.04, -4.3);
  alignmentGuide.visible = false;
  const alignmentGuideMat = new THREE.MeshBasicMaterial({
    color: 0xffbe3b,
    transparent: true,
    opacity: 0.6,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const arcMesh = new THREE.Mesh(
    new THREE.RingGeometry(1.4, 1.78, 28, 1, 0, Math.PI),
    alignmentGuideMat,
  );
  arcMesh.rotation.x = -Math.PI / 2;
  arcMesh.rotation.z = Math.PI;
  alignmentGuide.add(arcMesh);
  const centerTick = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 1.4), alignmentGuideMat);
  centerTick.rotation.x = -Math.PI / 2;
  centerTick.position.set(0, 0, -0.9);
  alignmentGuide.add(centerTick);
  root.add(alignmentGuide);

  // 9. 6-Spoke Machined Alloy Wheels (2 steerable front + 4 heavy rear)
  const wheelMeshes: THREE.Object3D[] = [];

  const frontLeftPivot = new THREE.Group();
  frontLeftPivot.position.set(-1.14, 0.48, 2.08);
  const flWheel = buildMachinedAlloyWheel(0.48, 0.38, rubberMat, chromeMat, charcoalTrim, rotorMat, caliperMat);
  frontLeftPivot.add(flWheel);
  root.add(frontLeftPivot);
  wheelMeshes.push(flWheel);

  const frontRightPivot = new THREE.Group();
  frontRightPivot.position.set(1.14, 0.48, 2.08);
  const frWheel = buildMachinedAlloyWheel(0.48, 0.38, rubberMat, chromeMat, charcoalTrim, rotorMat, caliperMat);
  frontRightPivot.add(frWheel);
  root.add(frontRightPivot);
  wheelMeshes.push(frWheel);

  for (const [wx, wz] of [
    [-1.14, -1.38],
    [1.14, -1.38],
    [-1.14, -2.42],
    [1.14, -2.42],
  ]) {
    const rw = buildMachinedAlloyWheel(0.48, 0.42, rubberMat, chromeMat, charcoalTrim, rotorMat);
    rw.position.set(wx, 0.48, wz);
    root.add(rw);
    wheelMeshes.push(rw);
  }

  enableShadows(root, true, true);
  // Keep glass & alignment guide non-shadow-casting so interior stays warmly lit!
  wsGlass.castShadow = false;
  rearWin.castShadow = false;
  amberDome.castShadow = false;
  alignmentGuide.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });

  return {
    root,
    chassisGroup,
    frontLeftPivot,
    frontRightPivot,
    wheelMeshes,
    headlightMat,
    brakeLightMat,
    reverseLightMat,
    beaconLeftMat,
    beaconRightMat,
    beaconRotor,
    beaconLight,
    boomPivot,
    winchDrum,
    boomTipLocal: new THREE.Vector3(0, 3.0, -3.58),
    hangingHookGroup,
    hitchPointLocal: new THREE.Vector3(0, 0.48, -3.85),
    alignmentGuide,
    alignmentGuideMat,
  };
}

/**
 * Curved Clearcoat PBR Passenger Vehicle Generator (Sedan, Hatchback, Compact SUV, Sport Coupe, Van):
 * - Sculpted lower body up to the beltline (beveled ExtrudeGeometry) + open hollow greenhouse pillars
 * - Crystal-clear reflective front windshield, rear window & side door windows with visible seats/dash inside!
 * - Door seam lines, chrome door handles, side mirrors, 6-spoke machined alloy wheels, headlights & brake lights.
 */
export function buildStylizedVehicle(options: {
  style: VehicleStyle;
  color: number;
  label: string;
  hazardLights?: boolean;
}): StylizedCarRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const hazardMats: THREE.MeshStandardMaterial[] = [];

  const paintMat = createAutomotivePaint(
    options.color,
    options.style === 'coupe' ? 0.72 : 0.56,
    options.style === 'coupe' ? 0.13 : 0.17,
  );
  const glassMat = createAutomotiveGlass();
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x1a1f26, roughness: 0.72, metalness: 0.16 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x16191e, roughness: 0.86, metalness: 0.04 });
  const interiorMat = new THREE.MeshStandardMaterial({ color: 0x222830, roughness: 0.86 });
  const chromeMat = new THREE.MeshPhysicalMaterial({
    color: 0xe8f0f8,
    roughness: 0.09,
    metalness: 0.96,
    envMapIntensity: 1.65,
  });
  const rotorMat = new THREE.MeshStandardMaterial({ color: 0x7b8794, roughness: 0.38, metalness: 0.84 });
  const caliperMat = new THREE.MeshStandardMaterial({
    color: options.style === 'coupe' ? 0xe6392e : 0x4b5c6e,
    roughness: 0.34,
    metalness: 0.45,
  });
  const hlMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e2,
    emissive: 0xffe8a8,
    emissiveIntensity: 1.4,
    roughness: 0.12,
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xd1261e,
    emissive: 0xff2b1f,
    emissiveIntensity: options.hazardLights ? 1.85 : 0.55,
    roughness: 0.14,
  });
  if (options.hazardLights) hazardMats.push(brakeLightMat);

  const spec = (() => {
    switch (options.style) {
      case 'coupe':
        return { w: 1.92, halfL: 2.16, wheelR: 0.35, wheelZ: 1.34, beltY: 0.94, roofY: 1.38, gFront: 0.95, gRear: -1.18, spoiler: true };
      case 'suv':
        return { w: 2.02, halfL: 2.22, wheelR: 0.4, wheelZ: 1.38, beltY: 1.12, roofY: 1.78, gFront: 1.02, gRear: -1.78, spoiler: false };
      case 'van':
        return { w: 2.04, halfL: 2.3, wheelR: 0.38, wheelZ: 1.42, beltY: 1.14, roofY: 1.92, gFront: 1.32, gRear: -1.92, spoiler: false };
      case 'hatchback':
        return { w: 1.84, halfL: 1.94, wheelR: 0.34, wheelZ: 1.22, beltY: 0.96, roofY: 1.5, gFront: 0.92, gRear: -1.48, spoiler: false };
      default: // sedan
        return { w: 1.92, halfL: 2.18, wheelR: 0.35, wheelZ: 1.36, beltY: 0.96, roofY: 1.48, gFront: 0.98, gRear: -1.32, spoiler: false };
    }
  })();

  const L = spec.halfL;

  // 1. Sculpted Lower Body Shell strictly up to beltline (leaves greenhouse OPEN for clear glass & interior!)
  const lowerShape = new THREE.Shape();
  lowerShape.moveTo(-L, 0.34);
  lowerShape.lineTo(L - 0.14, 0.34);
  lowerShape.quadraticCurveTo(L + 0.05, 0.42, L, 0.72);
  lowerShape.quadraticCurveTo(L - 0.08, spec.beltY, L - 0.38, spec.beltY);
  lowerShape.lineTo(-L + 0.2, spec.beltY);
  lowerShape.quadraticCurveTo(-L, spec.beltY - 0.04, -L, 0.62);
  lowerShape.closePath();
  const lowerBody = new THREE.Mesh(extrudeSideProfile(lowerShape, spec.w, 0.14, 0.1, 4), paintMat);
  bodyGroup.add(lowerBody);

  // 2. Sculpted Roof Panel + Structural A/B/C Pillars (hollow greenhouse!)
  const roofFront = spec.gFront - 0.42;
  const roofRear = spec.gRear + (options.style === 'van' || options.style === 'suv' ? 0.18 : 0.44);
  const roofShape = new THREE.Shape();
  roofShape.moveTo(roofRear, spec.roofY - 0.06);
  roofShape.lineTo(roofFront, spec.roofY - 0.06);
  roofShape.quadraticCurveTo(roofFront - 0.12, spec.roofY + 0.03, roofFront - 0.28, spec.roofY + 0.03);
  roofShape.lineTo(roofRear + 0.22, spec.roofY + 0.03);
  roofShape.quadraticCurveTo(roofRear + 0.05, spec.roofY + 0.01, roofRear, spec.roofY - 0.06);
  roofShape.closePath();
  const roofMesh = new THREE.Mesh(extrudeSideProfile(roofShape, spec.w - 0.26, 0.06, 0.05, 3), paintMat);
  bodyGroup.add(roofMesh);

  const greenH = spec.roofY - spec.beltY;
  const halfCabinW = (spec.w - 0.34) * 0.5;

  for (const sx of [-1, 1]) {
    // Raked A-pillar
    const aLen = Math.hypot(spec.gFront - roofFront, greenH);
    const aAngle = Math.atan2(spec.gFront - roofFront, greenH);
    const aPil = new THREE.Mesh(new THREE.BoxGeometry(0.08, aLen, 0.09), paintMat);
    aPil.position.set(sx * halfCabinW, spec.beltY + greenH * 0.5, (spec.gFront + roofFront) * 0.5);
    aPil.rotation.x = -aAngle;
    bodyGroup.add(aPil);

    // Center B-pillar (blackout trim)
    const bPil = new THREE.Mesh(new THREE.BoxGeometry(0.075, greenH, 0.1), trimMat);
    bPil.position.set(sx * halfCabinW, spec.beltY + greenH * 0.5, (roofFront + roofRear) * 0.5);
    bodyGroup.add(bPil);

    // Rear C-pillar
    const cLen = Math.hypot(roofRear - spec.gRear, greenH);
    const cAngle = Math.atan2(roofRear - spec.gRear, greenH);
    const cPil = new THREE.Mesh(new THREE.BoxGeometry(0.09, cLen, 0.11), paintMat);
    cPil.position.set(sx * halfCabinW, spec.beltY + greenH * 0.5, (roofRear + spec.gRear) * 0.5);
    cPil.rotation.x = cAngle;
    bodyGroup.add(cPil);

    // Visible Side Window Glass Pane
    const sideWinLen = Math.abs(spec.gFront - spec.gRear) * 0.72;
    const sideWin = new THREE.Mesh(new THREE.PlaneGeometry(sideWinLen, greenH * 0.86), glassMat);
    sideWin.position.set(sx * (halfCabinW + 0.01), spec.beltY + greenH * 0.48, (roofFront + roofRear) * 0.5);
    sideWin.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
    sideWin.castShadow = false;
    bodyGroup.add(sideWin);

    // Crisp Door Seam Lines & Chrome Door Handle
    const doorZ = (roofFront + roofRear) * 0.5;
    const seam = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.54, 0.02), trimMat);
    seam.position.set(sx * (spec.w * 0.5 + 0.005), spec.beltY - 0.28, doorZ);
    bodyGroup.add(seam);

    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.036, 0.16), chromeMat);
    handle.position.set(sx * (spec.w * 0.5 + 0.018), spec.beltY - 0.14, doorZ - 0.18);
    bodyGroup.add(handle);

    // Side Mirror
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.14), paintMat);
    mirror.position.set(sx * (spec.w * 0.52), spec.beltY + 0.08, spec.gFront - 0.12);
    bodyGroup.add(mirror);
  }

  // 3. Crystal-Clear Front Windshield & Rear Window Panes!
  const wsLen = Math.hypot(spec.gFront - roofFront, greenH);
  const wsAngle = Math.atan2(spec.gFront - roofFront, greenH);
  const frontWs = new THREE.Mesh(new THREE.PlaneGeometry(spec.w - 0.36, wsLen * 0.94), glassMat);
  frontWs.position.set(0, spec.beltY + greenH * 0.5, (spec.gFront + roofFront) * 0.5 + 0.02);
  frontWs.rotation.x = -wsAngle;
  frontWs.castShadow = false;
  bodyGroup.add(frontWs);

  const rwLen = Math.hypot(roofRear - spec.gRear, greenH);
  const rwAngle = Math.atan2(roofRear - spec.gRear, greenH);
  const rearWs = new THREE.Mesh(new THREE.PlaneGeometry(spec.w - 0.38, rwLen * 0.92), glassMat);
  rearWs.position.set(0, spec.beltY + greenH * 0.5, (roofRear + spec.gRear) * 0.5 - 0.02);
  rearWs.rotation.y = Math.PI;
  rearWs.rotation.x = -rwAngle;
  rearWs.castShadow = false;
  bodyGroup.add(rearWs);

  // 4. Visible Interior Silhouette (Dashboard, Steering Wheel, Front/Rear Headrests)
  const carDash = new THREE.Mesh(new THREE.BoxGeometry(spec.w - 0.44, 0.24, 0.38), interiorMat);
  carDash.position.set(0, spec.beltY + 0.04, spec.gFront - 0.26);
  bodyGroup.add(carDash);

  for (const sx of [-0.42, 0.42]) {
    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.12), interiorMat);
    seatBack.position.set(sx, spec.beltY + 0.1, (roofFront + roofRear) * 0.5 + 0.05);
    bodyGroup.add(seatBack);
    const headRest = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.1), interiorMat);
    headRest.position.set(sx, spec.beltY + 0.34, (roofFront + roofRear) * 0.5 + 0.02);
    bodyGroup.add(headRest);
  }

  // 5. Bumpers, Grille, Spoiler, Twin Exhausts & Emissive Lights
  const frontTrim = new THREE.Mesh(new THREE.BoxGeometry(spec.w - 0.12, 0.19, 0.24), trimMat);
  frontTrim.position.set(0, 0.41, L - 0.02);
  bodyGroup.add(frontTrim);

  const rearTrim = new THREE.Mesh(new THREE.BoxGeometry(spec.w - 0.12, 0.2, 0.22), trimMat);
  rearTrim.position.set(0, 0.42, -L + 0.02);
  bodyGroup.add(rearTrim);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.52, 0.22, 0.1), trimMat);
  grille.position.set(0, 0.62, L + 0.04);
  bodyGroup.add(grille);
  const grilleBar = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.48, 0.04, 0.12), chromeMat);
  grilleBar.position.set(0, 0.64, L + 0.05);
  bodyGroup.add(grilleBar);

  if (spec.spoiler) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.84, 0.055, 0.26), trimMat);
    wing.position.set(0, spec.beltY + 0.18, -L + 0.16);
    wing.rotation.x = 0.12;
    bodyGroup.add(wing);
    for (const sx of [-0.54, 0.54]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.16, 0.14), trimMat);
      strut.position.set(sx, spec.beltY + 0.09, -L + 0.18);
      bodyGroup.add(strut);
    }
  }

  for (const sx of [-0.46, 0.46]) {
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.2, 10), chromeMat);
    tip.rotation.x = Math.PI / 2;
    tip.position.set(sx, 0.36, -L - 0.05);
    bodyGroup.add(tip);
  }

  const hazardAmberMat = options.hazardLights
    ? new THREE.MeshStandardMaterial({
        color: 0xffa600,
        emissive: 0xff9d00,
        emissiveIntensity: 2.3,
        roughness: 0.18,
      })
    : null;
  if (hazardAmberMat) hazardMats.push(hazardAmberMat);

  for (const sx of [-spec.w * 0.33, spec.w * 0.33]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.1), hlMat);
    hl.position.set(sx, spec.beltY - 0.16, L + 0.02);
    bodyGroup.add(hl);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.15, 0.1), brakeLightMat);
    tl.position.set(sx, spec.beltY - 0.12, -L - 0.02);
    bodyGroup.add(tl);

    if (hazardAmberMat) {
      const blink = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.12), hazardAmberMat);
      blink.position.set(sx * 1.32, spec.beltY - 0.16, L + 0.01);
      bodyGroup.add(blink);
    }
  }

  // 6. 4 Machined 6-Spoke Alloy Wheels with Brake Rotors
  const wheelMeshes: THREE.Object3D[] = [];
  const wxOff = spec.w * 0.48;
  for (const [wx, wz] of [
    [-wxOff, spec.wheelZ],
    [wxOff, spec.wheelZ],
    [-wxOff, -spec.wheelZ],
    [wxOff, -spec.wheelZ],
  ]) {
    const w = buildMachinedAlloyWheel(spec.wheelR, 0.27, tireMat, chromeMat, trimMat, rotorMat, caliperMat);
    w.position.set(wx, spec.wheelR, wz);
    bodyGroup.add(w);
    wheelMeshes.push(w);
  }

  enableShadows(root, true, true);
  frontWs.castShadow = false;
  rearWs.castShadow = false;

  return {
    root,
    bodyGroup,
    wheelMeshes,
    hazardMats,
    brakeLightMat,
    frontTowPointLocal: new THREE.Vector3(0, 0.46, L + 0.12),
    halfLength: L,
    label: options.label,
  };
}

/**
 * Realistic Articulated ~1.72m Humanoid Character with Matte Fabric Clothing
 * (roughness 0.88–0.94, zero shiny plastic) and Close-Up Ready Sculpted Face:
 * sculpted ovoid/jawline head, ears, nose bridge, recessed eye sockets with sclera + iris + pupil,
 * eyelids for natural blinking, angled eyebrows, subtle lips, and varied sculpted hairstyles/hats.
 */
export function buildDetailedCharacter(appearance: CharacterAppearance = {}): DriverCharacterRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const skinMat = new THREE.MeshStandardMaterial({
    color: appearance.skinColor ?? 0xe8bc98,
    roughness: 0.52,
    metalness: 0.01,
  });
  const topMat = new THREE.MeshStandardMaterial({
    color: appearance.topColor ?? 0x2c4a66,
    roughness: 0.9,
    metalness: 0.0,
  });
  const shirtMat = new THREE.MeshStandardMaterial({
    color: appearance.shirtColor ?? 0xe8e4dc,
    roughness: 0.92,
    metalness: 0.0,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: appearance.pantsColor ?? 0x253545,
    roughness: 0.92,
    metalness: 0.0,
  });
  const shoeMat = new THREE.MeshStandardMaterial({
    color: appearance.shoeColor ?? 0x2c2520,
    roughness: 0.85,
    metalness: 0.04,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: appearance.hairColor ?? 0x281e18,
    roughness: 0.82,
    metalness: 0.02,
  });
  const scleraMat = new THREE.MeshStandardMaterial({ color: 0xf6f6f2, roughness: 0.22 });
  const irisMat = new THREE.MeshStandardMaterial({
    color: appearance.eyeColor ?? 0x2e5c78,
    roughness: 0.18,
  });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x0d1014, roughness: 0.12 });
  const lipMat = new THREE.MeshStandardMaterial({ color: 0xa6625a, roughness: 0.56 });

  // Pelvis & Belt
  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.15, 0.22), pantsMat);
  pelvis.position.y = 0.84;
  bodyGroup.add(pelvis);

  // Tapered Layered Jacket/Torso + Inner Shirt Collar (~1.72m human proportions!)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.175, 0.5, 12), topMat);
  torso.scale.set(1.16, 1.0, 0.68);
  torso.position.y = 1.15;
  bodyGroup.add(torso);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.08, 10), shirtMat);
  collar.position.set(0, 1.4, 0.02);
  bodyGroup.add(collar);

  if (appearance.hasSafetyVest) {
    const vestMat = new THREE.MeshStandardMaterial({ color: 0xf29f05, roughness: 0.72 });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xe6f7ff,
      emissive: 0xcdeeff,
      emissiveIntensity: 0.28,
      roughness: 0.3,
    });
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.48, 0.28), vestMat);
    vest.position.y = 1.15;
    bodyGroup.add(vest);
    for (const sy of [1.01, 1.24]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.475, 0.055, 0.295), stripeMat);
      band.position.y = sy;
      bodyGroup.add(band);
    }
  }

  if (appearance.hasBackpack) {
    const packMat = new THREE.MeshStandardMaterial({
      color: appearance.backpackColor ?? 0x3b5870,
      roughness: 0.88,
    });
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.4, 0.15), packMat);
    pack.position.set(0, 1.16, -0.19);
    bodyGroup.add(pack);
  }

  // Neck
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.078, 0.12, 10), skinMat);
  neck.position.y = 1.45;
  bodyGroup.add(neck);

  // Detailed Sculpted Head Group (top of head ~1.72m!)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.59, 0);
  bodyGroup.add(headGroup);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.132, 16, 14), skinMat);
  cranium.scale.set(0.92, 1.08, 0.98);
  headGroup.add(cranium);

  // Sculpted jawline & chin
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 10), skinMat);
  jaw.scale.set(0.88, 0.82, 0.9);
  jaw.position.set(0, -0.072, 0.028);
  headGroup.add(jaw);

  // Ears (left & right)
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), skinMat);
    ear.scale.set(0.42, 0.96, 0.7);
    ear.position.set(sx * 0.124, -0.008, -0.006);
    headGroup.add(ear);
  }

  // Sculpted nose bridge
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.056, 8), skinMat);
  nose.rotation.x = Math.PI * 0.44;
  nose.position.set(0, -0.012, 0.128);
  headGroup.add(nose);

  // Recessed Eye Sockets + Sclera + Iris + Pupil + Blinking Eyelids + Angled Eyebrows
  const eyelids: THREE.Mesh[] = [];
  for (const sx of [-1, 1]) {
    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), scleraMat);
    sclera.scale.set(1.12, 0.82, 0.55);
    sclera.position.set(sx * 0.046, 0.022, 0.112);
    headGroup.add(sclera);

    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), irisMat);
    iris.scale.set(1.0, 1.0, 0.45);
    iris.position.set(sx * 0.046, 0.022, 0.124);
    headGroup.add(iris);

    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.0075, 8, 8), pupilMat);
    pupil.scale.set(1.0, 1.0, 0.4);
    pupil.position.set(sx * 0.046, 0.022, 0.129);
    headGroup.add(pupil);

    // Upper eyelid mesh (scaled vertically during blink!)
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.036, 0.022), skinMat);
    lid.position.set(sx * 0.046, 0.024, 0.124);
    lid.scale.y = 0.05;
    headGroup.add(lid);
    eyelids.push(lid);

    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.012, 0.014), hairMat);
    brow.position.set(sx * 0.048, 0.055, 0.118);
    brow.rotation.z = sx * -0.08;
    headGroup.add(brow);
  }

  // Subtle Upper/Lower Lips
  const upperLip = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.011, 0.014), lipMat);
  upperLip.position.set(0, -0.055, 0.115);
  headGroup.add(upperLip);
  const lowerLip = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.01, 0.012), lipMat);
  lowerLip.position.set(0, -0.064, 0.113);
  headGroup.add(lowerLip);

  // Sculpted Hairstyles (short fade, bob, ponytail, curly) + Optional Hat
  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
    hairMat,
  );
  hairCap.scale.set(0.95, 1.06, 1.0);
  hairCap.position.set(0, 0.014, -0.008);
  headGroup.add(hairCap);

  if (appearance.hairStyle === 'bob') {
    const backBob = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.16), hairMat);
    backBob.position.set(0, -0.03, -0.06);
    headGroup.add(backBob);
  } else if (appearance.hairStyle === 'ponytail') {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), hairMat);
    bun.position.set(0, 0.02, -0.155);
    headGroup.add(bun);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.052, 0.18, 8), hairMat);
    tail.rotation.x = Math.PI * 0.86;
    tail.position.set(0, -0.06, -0.175);
    headGroup.add(tail);
  } else if (appearance.hairStyle === 'curly') {
    for (let c = 0; c < 6; c++) {
      const a = (c / 6) * Math.PI * 2;
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), hairMat);
      puff.position.set(Math.cos(a) * 0.095, 0.095, Math.sin(a) * 0.095 - 0.01);
      headGroup.add(puff);
    }
  }

  const hatStyle = appearance.hatStyle ?? 'none';
  if (hatStyle === 'cap') {
    const capMat = new THREE.MeshStandardMaterial({
      color: appearance.hatColor ?? 0x1c2c3c,
      roughness: 0.88,
    });
    const visorMat = new THREE.MeshStandardMaterial({
      color: appearance.hasSafetyVest ? 0xf29f05 : appearance.hatColor ?? 0x263b4e,
      roughness: 0.84,
    });
    const crown = new THREE.Mesh(
      new THREE.SphereGeometry(0.145, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      capMat,
    );
    crown.position.set(0, 0.045, -0.004);
    headGroup.add(crown);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.024, 0.15), visorMat);
    visor.position.set(0, 0.065, 0.13);
    visor.rotation.x = 0.08;
    headGroup.add(visor);
  } else if (hatStyle === 'beanie') {
    const beanieMat = new THREE.MeshStandardMaterial({
      color: appearance.hatColor ?? 0xb84a3c,
      roughness: 0.94,
    });
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.146, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
      beanieMat,
    );
    dome.position.set(0, 0.04, -0.004);
    headGroup.add(dome);
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.136, 0.028, 8, 16), beanieMat);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, 0.052, 0);
    headGroup.add(cuff);
  }

  // Articulated Upper/Lower Arms + Hands
  const makeArm = (x: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 1.34, 0);
    const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), topMat);
    pivot.add(shoulder);
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.054, 0.2, 5, 8), topMat);
    upper.position.y = -0.14;
    pivot.add(upper);
    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.2, 5, 8), topMat);
    forearm.position.set(0, -0.37, 0.015);
    pivot.add(forearm);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), skinMat);
    hand.position.set(0, -0.52, 0.025);
    pivot.add(hand);
    bodyGroup.add(pivot);
    return pivot;
  };
  const leftArm = makeArm(-0.28);
  const rightArm = makeArm(0.28);

  // Articulated Thighs, Calves & Detailed Sneakers/Shoes
  const makeLeg = (x: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.8, 0);
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.28, 5, 8), pantsMat);
    thigh.position.y = -0.19;
    pivot.add(thigh);
    const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.28, 5, 8), pantsMat);
    calf.position.y = -0.5;
    pivot.add(calf);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.1, 0.24), shoeMat);
    shoe.position.set(0, -0.74, 0.045);
    pivot.add(shoe);
    const sole = new THREE.Mesh(
      new THREE.BoxGeometry(0.136, 0.028, 0.25),
      new THREE.MeshStandardMaterial({ color: 0xe6e4de, roughness: 0.9 }),
    );
    sole.position.set(0, -0.785, 0.045);
    pivot.add(sole);
    bodyGroup.add(pivot);
    return pivot;
  };
  const leftLeg = makeLeg(-0.11);
  const rightLeg = makeLeg(0.11);

  enableShadows(root, true, true);
  return { root, bodyGroup, headGroup, eyelids, leftLeg, rightLeg, leftArm, rightArm };
}

/** Hero Tow Truck Driver Character with safety vest, trucker cap, and sculpted face. */
export function buildDriverCharacter(): DriverCharacterRig {
  return buildDetailedCharacter({
    skinColor: 0xebbda0,
    hairColor: 0x35251a,
    eyeColor: 0x2a6684,
    topColor: 0x24384c,
    pantsColor: 0x1e2f40,
    shoeColor: 0x3d2a1e,
    hatStyle: 'cap',
    hatColor: 0x1b2b3a,
    hasSafetyVest: true,
    hairStyle: 'short',
  });
}

/** Subtle floating warning marker rendered above the active malparked car. */
export function buildViolationMarker(): THREE.Group {
  const group = new THREE.Group();

  const diamondMat = new THREE.MeshStandardMaterial({
    color: 0xff6b3d,
    emissive: 0xff5a2b,
    emissiveIntensity: 1.5,
    roughness: 0.22,
  });
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffbe3b,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.36, 0), diamondMat);
  diamond.position.y = 0.62;
  group.add(diamond);

  const chevron = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.32, 4), diamondMat);
  chevron.rotation.x = Math.PI;
  chevron.position.y = 0.08;
  group.add(chevron);

  const halo = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.52, 20), ringMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = -0.14;
  group.add(halo);

  return group;
}
