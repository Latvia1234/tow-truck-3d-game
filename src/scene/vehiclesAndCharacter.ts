import * as THREE from 'three';
import { createHazardStripeTexture } from './texturesAndMaterials';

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
  pantsColor?: number;
  shoeColor?: number;
  hatStyle?: 'none' | 'cap' | 'beanie';
  hatColor?: number;
  hasSafetyVest?: boolean;
  hasBackpack?: boolean;
  backpackColor?: number;
  hairStyle?: 'short' | 'bob' | 'swept';
}

function enableShadows(obj: THREE.Object3D, cast = true, receive = true) {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

/** Shared reusable multi-spoke alloy wheel geometry builder (cached per radius/width). */
const wheelGeoCache = new Map<
  string,
  {
    tireGeo: THREE.BufferGeometry;
    rimOuterGeo: THREE.BufferGeometry;
    hubGeo: THREE.BufferGeometry;
    spokeGeo: THREE.BufferGeometry;
    caliperGeo: THREE.BufferGeometry;
  }
>();

function getWheelGeos(radius: number, width: number) {
  const key = `${radius.toFixed(2)}_${width.toFixed(2)}`;
  const cached = wheelGeoCache.get(key);
  if (cached) return cached;

  // Rounded tire profile using LatheGeometry so sidewalls are smooth instead of flat cylinders
  const hw = width * 0.5;
  const rInner = radius * 0.62;
  const rOuter = radius;
  const pts = [
    new THREE.Vector2(rInner, -hw * 0.92),
    new THREE.Vector2(rOuter * 0.93, -hw),
    new THREE.Vector2(rOuter, -hw * 0.72),
    new THREE.Vector2(rOuter, hw * 0.72),
    new THREE.Vector2(rOuter * 0.93, hw),
    new THREE.Vector2(rInner, hw * 0.92),
    new THREE.Vector2(rInner, -hw * 0.92),
  ];
  const tireGeo = new THREE.LatheGeometry(pts, 20);
  tireGeo.rotateZ(Math.PI / 2);

  const rimOuterGeo = new THREE.CylinderGeometry(rInner * 1.03, rInner * 1.03, width * 0.86, 16);
  rimOuterGeo.rotateZ(Math.PI / 2);

  const hubGeo = new THREE.CylinderGeometry(rInner * 0.34, rInner * 0.34, width * 0.94, 12);
  hubGeo.rotateZ(Math.PI / 2);

  const spokeGeo = new THREE.BoxGeometry(width * 0.91, rInner * 1.88, radius * 0.13);
  const caliperGeo = new THREE.BoxGeometry(width * 0.42, rInner * 0.5, rInner * 0.34);

  const entry = { tireGeo, rimOuterGeo, hubGeo, spokeGeo, caliperGeo };
  wheelGeoCache.set(key, entry);
  return entry;
}

function buildAlloyWheel(
  radius: number,
  width: number,
  tireMat: THREE.Material,
  chromeMat: THREE.Material,
  darkRimMat: THREE.Material,
  caliperMat?: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const geos = getWheelGeos(radius, width);

  g.add(new THREE.Mesh(geos.tireGeo, tireMat));
  g.add(new THREE.Mesh(geos.rimOuterGeo, darkRimMat));
  g.add(new THREE.Mesh(geos.hubGeo, chromeMat));

  // 6-spoke alloy pattern (3 crossed bars)
  for (let i = 0; i < 3; i++) {
    const spoke = new THREE.Mesh(geos.spokeGeo, chromeMat);
    spoke.rotation.x = (i * Math.PI) / 3;
    g.add(spoke);
  }

  if (caliperMat) {
    const cal = new THREE.Mesh(geos.caliperGeo, caliperMat);
    cal.position.set(0, radius * 0.15, radius * 0.25);
    g.add(cal);
  }

  return g;
}

/**
 * Helper to create a curved extruded body from a 2D side silhouette (x = +Z forward, y = +Y up).
 * Automatically rotates & centers so the resulting mesh faces +Z symmetrically across X=0.
 */
function extrudeSideProfile(
  shape: THREE.Shape,
  width: number,
  bevelThickness = 0.14,
  bevelSize = 0.12,
  bevelSegments = 4,
): THREE.BufferGeometry {
  const depth = Math.max(0.2, width - bevelThickness * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments: 12,
  });
  // ExtrudeGeometry builds in XY plane extruded along +Z.
  // Map Shape.x -> World +Z, Shape.y -> World +Y, Extrusion Z -> World X centered around 0.
  geo.translate(0, 0, -depth / 2);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Creates glossy automotive clearcoat MeshPhysicalMaterial. */
function createCarPaintMaterial(color: number, metalness = 0.62, roughness = 0.16): THREE.MeshPhysicalMaterial {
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

/** Creates dark tinted reflective automotive glass without costly transmission pass. */
function createCarGlassMaterial(): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: 0x0e1d2b,
    metalness: 0.18,
    roughness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    reflectivity: 1.0,
    envMapIntensity: 1.85,
    transparent: true,
    opacity: 0.88,
  });
}

/**
 * Builds the hero curved, glossy PBR Tow Truck with aerodynamic extruded cab & hood,
 * wrap-around curved windshield + wipers, chrome exhaust stacks, 6-spoke alloy rims,
 * rotating LED amber lightbar, hydraulic wrecker boom, pulley drum, and diegetic
 * rear alignment arc for manual hook-up.
 */
export function buildDrivableTowTruck(): TowTruckRig {
  const root = new THREE.Group();
  const chassisGroup = new THREE.Group();
  root.add(chassisGroup);

  const amberPaint = createCarPaintMaterial(0xf29f05, 0.48, 0.17);
  const slateDeck = new THREE.MeshPhysicalMaterial({
    color: 0x1e2b38,
    roughness: 0.38,
    metalness: 0.62,
    clearcoat: 0.35,
    clearcoatRoughness: 0.25,
    envMapIntensity: 1.15,
  });
  const chromeMat = new THREE.MeshPhysicalMaterial({
    color: 0xeef4fa,
    roughness: 0.08,
    metalness: 0.98,
    clearcoat: 0.6,
    envMapIntensity: 1.7,
  });
  const darkAlloyMat = new THREE.MeshStandardMaterial({
    color: 0x26313d,
    roughness: 0.34,
    metalness: 0.78,
  });
  const glassMat = createCarGlassMaterial();
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x191d23,
    roughness: 0.82,
    metalness: 0.06,
  });
  const caliperMat = new THREE.MeshStandardMaterial({
    color: 0xd93829,
    roughness: 0.32,
    metalness: 0.45,
  });
  const hazardMat = new THREE.MeshStandardMaterial({
    map: createHazardStripeTexture(2),
    roughness: 0.44,
    metalness: 0.18,
  });

  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfffbe8,
    emissive: 0xffe8a6,
    emissiveIntensity: 2.0,
    roughness: 0.12,
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xd1261e,
    emissive: 0xff281c,
    emissiveIntensity: 0.6,
    roughness: 0.16,
  });
  const reverseLightMat = new THREE.MeshStandardMaterial({
    color: 0xe6eff7,
    emissive: 0xffffff,
    emissiveIntensity: 0.12,
    roughness: 0.18,
  });
  const beaconLeftMat = new THREE.MeshStandardMaterial({
    color: 0xffb300,
    emissive: 0xff9d00,
    emissiveIntensity: 3.0,
    roughness: 0.12,
  });
  const beaconRightMat = new THREE.MeshStandardMaterial({
    color: 0xffb300,
    emissive: 0xff9d00,
    emissiveIntensity: 0.55,
    roughness: 0.12,
  });

  // 1. Heavy steel ladder chassis
  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.38, 6.85), slateDeck);
  frame.position.set(0, 0.64, 0.05);
  chassisGroup.add(frame);

  // 2. Sculpted Aerodynamic Cab + Curved Hood (ExtrudeGeometry side silhouette)
  const cabShape = new THREE.Shape();
  cabShape.moveTo(0.45, 0.72);
  cabShape.lineTo(3.52, 0.72); // front lower nose
  cabShape.quadraticCurveTo(3.68, 0.92, 3.62, 1.38); // rounded grille nose
  cabShape.quadraticCurveTo(3.56, 1.62, 3.22, 1.68); // sculpted hood lip
  cabShape.lineTo(2.44, 1.76); // hood cowl
  cabShape.lineTo(2.12, 2.52); // raked windshield pillar
  cabShape.quadraticCurveTo(2.02, 2.66, 1.75, 2.68); // rounded roof front brow
  cabShape.lineTo(0.72, 2.68); // cab roof
  cabShape.quadraticCurveTo(0.48, 2.66, 0.45, 2.42); // rear cab crown
  cabShape.closePath();

  const cabMesh = new THREE.Mesh(extrudeSideProfile(cabShape, 2.26, 0.16, 0.12, 4), amberPaint);
  chassisGroup.add(cabMesh);

  // Racing navy accent stripe along hood & doors
  const stripeShape = new THREE.Shape();
  stripeShape.moveTo(0.5, 1.15);
  stripeShape.lineTo(3.55, 1.15);
  stripeShape.lineTo(3.5, 1.36);
  stripeShape.lineTo(0.5, 1.36);
  stripeShape.closePath();
  const stripeMesh = new THREE.Mesh(extrudeSideProfile(stripeShape, 2.31, 0.02, 0.02, 2), slateDeck);
  chassisGroup.add(stripeMesh);

  // Sculpted wrap-around curved tinted windshield & side cab windows
  const glassShape = new THREE.Shape();
  glassShape.moveTo(0.66, 1.76);
  glassShape.lineTo(2.38, 1.76);
  glassShape.lineTo(2.09, 2.48);
  glassShape.quadraticCurveTo(2.02, 2.54, 1.84, 2.54);
  glassShape.lineTo(0.78, 2.54);
  glassShape.quadraticCurveTo(0.66, 2.52, 0.66, 2.38);
  glassShape.closePath();
  const cabGlass = new THREE.Mesh(extrudeSideProfile(glassShape, 2.16, 0.08, 0.06, 3), glassMat);
  chassisGroup.add(cabGlass);

  // Twin windshield wipers
  for (const wx of [-0.46, 0.36]) {
    const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.035, 0.035), tireMat);
    wiper.position.set(wx, 1.84, 2.42);
    wiper.rotation.z = 0.22;
    wiper.rotation.x = -0.38;
    chassisGroup.add(wiper);
  }

  // Chrome side mirrors & cab entry side steps + fuel tanks
  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.04, 0.04), chromeMat);
    arm.position.set(sx * 1.2, 2.02, 2.05);
    chassisGroup.add(arm);
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.42, 0.2), chromeMat);
    mirror.position.set(sx * 1.32, 2.0, 2.02);
    chassisGroup.add(mirror);

    // Side running board step & chrome diesel tank
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 1.35), chromeMat);
    step.position.set(sx * 1.15, 0.56, 1.25);
    chassisGroup.add(step);

    const fuelTank = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 1.15, 14), chromeMat);
    fuelTank.rotation.x = Math.PI / 2;
    fuelTank.position.set(sx * 1.02, 0.68, 0.65);
    chassisGroup.add(fuelTank);

    // Vertical twin chrome exhaust stacks with perforated heat shields
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 2.48, 12), chromeMat);
    stack.position.set(sx * 1.08, 2.04, 0.36);
    chassisGroup.add(stack);
    const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 1.12, 12), darkAlloyMat);
    shield.position.set(sx * 1.08, 1.66, 0.36);
    chassisGroup.add(shield);
  }

  // Sculpted front chrome radiator grille with horizontal slats
  const grilleFrame = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.72, 0.14), chromeMat);
  grilleFrame.position.set(0, 1.22, 3.64);
  chassisGroup.add(grilleFrame);
  const grilleInner = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.58, 0.15), darkAlloyMat);
  grilleInner.position.set(0, 1.22, 3.65);
  chassisGroup.add(grilleInner);
  for (let i = -2; i <= 2; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.035, 0.17), chromeMat);
    slat.position.set(0, 1.22 + i * 0.11, 3.66);
    chassisGroup.add(slat);
  }

  // Heavy front push bumper + chrome bullbar + glowing headlights
  const pushBumper = new THREE.Mesh(new THREE.BoxGeometry(2.44, 0.34, 0.36), hazardMat);
  pushBumper.position.set(0, 0.72, 3.74);
  chassisGroup.add(pushBumper);
  const bullBar = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.055, 8, 16, Math.PI), chromeMat);
  bullBar.position.set(0, 0.88, 3.84);
  chassisGroup.add(bullBar);

  for (const sx of [-0.94, 0.94]) {
    const hlBezel = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.12), chromeMat);
    hlBezel.position.set(sx, 1.18, 3.62);
    chassisGroup.add(hlBezel);
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.14), headlightMat);
    hl.position.set(sx, 1.18, 3.63);
    chassisGroup.add(hl);
  }

  // Subtle translucent volumetric-style headlight beams
  const beamGeo = new THREE.ConeGeometry(1.4, 5.6, 12, 1, true);
  beamGeo.rotateX(-Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff2c2,
    transparent: true,
    opacity: 0.065,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  for (const sx of [-0.88, 0.88]) {
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(sx, 0.88, 6.4);
    beam.rotation.x = 0.09;
    chassisGroup.add(beam);
  }

  // 3. Detailed LED Amber Roof Lightbar with rotating inner beacon module
  const lightbarBase = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.12, 0.36), darkAlloyMat);
  lightbarBase.position.set(0, 2.74, 1.48);
  chassisGroup.add(lightbarBase);

  const lightbarLensMat = new THREE.MeshPhysicalMaterial({
    color: 0xffb300,
    roughness: 0.1,
    metalness: 0.05,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.55,
  });
  const lightbarCover = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.24, 0.32), lightbarLensMat);
  lightbarCover.position.set(0, 2.88, 1.48);
  chassisGroup.add(lightbarCover);

  const beaconLeft = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.18, 0.22), beaconLeftMat);
  beaconLeft.position.set(-0.5, 2.88, 1.48);
  chassisGroup.add(beaconLeft);
  const beaconRight = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.18, 0.22), beaconRightMat);
  beaconRight.position.set(0.5, 2.88, 1.48);
  chassisGroup.add(beaconRight);

  const beaconRotor = new THREE.Group();
  beaconRotor.position.set(0, 2.88, 1.48);
  const rotorBar = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.08), headlightMat);
  beaconRotor.add(rotorBar);
  chassisGroup.add(beaconRotor);

  const beaconLight = new THREE.PointLight(0xffaa1a, 2.0, 12, 2);
  beaconLight.position.set(0, 3.3, 1.48);
  chassisGroup.add(beaconLight);

  // 4. Sculpted Rear Wrecker Bed & Tool Lockers (curved extruded side pods)
  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.44, 3.92), slateDeck);
  rearDeck.position.set(0, 1.08, -1.56);
  chassisGroup.add(rearDeck);

  const podShape = new THREE.Shape();
  podShape.moveTo(-3.48, 0.85);
  podShape.lineTo(0.26, 0.85);
  podShape.lineTo(0.26, 1.82);
  podShape.quadraticCurveTo(0.18, 1.94, -0.05, 1.92);
  podShape.lineTo(-2.85, 1.72);
  podShape.quadraticCurveTo(-3.48, 1.62, -3.48, 1.2);
  podShape.closePath();
  const sidePodGeo = extrudeSideProfile(podShape, 0.42, 0.05, 0.04, 3);
  for (const sx of [-1.04, 1.04]) {
    const pod = new THREE.Mesh(sidePodGeo, amberPaint);
    pod.position.x = sx;
    chassisGroup.add(pod);

    // Chrome toolbox locker handle
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 0.36), chromeMat);
    handle.position.set(sx + Math.sign(sx) * 0.22, 1.38, -0.75);
    chassisGroup.add(handle);
  }

  // Rear bumper + brake & reverse LED arrays
  const rearBar = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.32, 0.24), hazardMat);
  rearBar.position.set(0, 0.88, -3.54);
  chassisGroup.add(rearBar);
  for (const sx of [-0.92, 0.92]) {
    const brake = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.2, 0.12), brakeLightMat);
    brake.position.set(sx, 1.28, -3.48);
    chassisGroup.add(brake);
  }
  for (const sx of [-0.46, 0.46]) {
    const rev = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.12), reverseLightMat);
    rev.position.set(sx, 1.28, -3.48);
    chassisGroup.add(rev);
  }

  // 5. Heavy A-frame Hydraulic Boom Tower, Winch Pulley Drum, Boom Arm & J-Hook
  for (const sx of [-0.56, 0.56]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.65, 0.34), slateDeck);
    leg.position.set(sx, 1.98, -0.58);
    leg.rotation.z = sx > 0 ? 0.16 : -0.16;
    chassisGroup.add(leg);
  }
  const crossHeader = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.28, 0.42), slateDeck);
  crossHeader.position.set(0, 2.74, -0.58);
  chassisGroup.add(crossHeader);

  // Rotating steel winch drum wrapped in braided cable
  const winchDrum = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.24, 0.78, 16),
    new THREE.MeshStandardMaterial({ color: 0x6f7c8a, roughness: 0.35, metalness: 0.88 }),
  );
  winchDrum.rotation.z = Math.PI / 2;
  winchDrum.position.set(0, 1.62, -0.82);
  chassisGroup.add(winchDrum);

  const boomPivot = new THREE.Group();
  boomPivot.position.set(0, 1.88, -0.72);
  chassisGroup.add(boomPivot);

  const boomArm = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.42, 3.52), amberPaint);
  boomArm.position.set(0, 0.68, -1.48);
  boomArm.rotation.x = 0.34;
  boomPivot.add(boomArm);

  const boomInner = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 1.15), slateDeck);
  boomInner.position.set(0, 1.16, -2.84);
  boomInner.rotation.x = 0.34;
  boomPivot.add(boomInner);

  // Pulley sheave at tip of boom
  const pulleyWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 14), chromeMat);
  pulleyWheel.rotation.z = Math.PI / 2;
  pulleyWheel.position.set(0, 1.28, -3.16);
  boomPivot.add(pulleyWheel);

  // Twin chrome hydraulic lift cylinders
  for (const sx of [-0.36, 0.36]) {
    const cylBase = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.95, 10), slateDeck);
    cylBase.position.set(sx, -0.05, -0.58);
    cylBase.rotation.x = -0.52;
    boomPivot.add(cylBase);
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1.5, 10), chromeMat);
    piston.position.set(sx, 0.18, -0.82);
    piston.rotation.x = -0.52;
    boomPivot.add(piston);
  }

  // Idle hanging cable + forged J-hook (hidden when dynamic stretched tow cable is active)
  const hangingHookGroup = new THREE.Group();
  hangingHookGroup.position.set(0, 1.25, -3.16);
  boomPivot.add(hangingHookGroup);

  const idleCable = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.38, 8), chromeMat);
  idleCable.position.set(0, -0.68, 0);
  hangingHookGroup.add(idleCable);

  const jHook = new THREE.Mesh(
    new THREE.TorusGeometry(0.2, 0.058, 10, 18, Math.PI * 1.48),
    chromeMat,
  );
  jHook.position.set(0, -1.46, 0);
  jHook.rotation.z = Math.PI * 0.72;
  hangingHookGroup.add(jHook);

  // Rear wheel-lift stinger crossbar
  const stinger = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.16, 0.96), slateDeck);
  stinger.position.set(0, 0.44, -3.86);
  chassisGroup.add(stinger);

  // 6. Diegetic Ground Alignment Guide Arc behind rear winch (visible when backing up near a violator)
  const alignmentGuide = new THREE.Group();
  alignmentGuide.position.set(0, 0.04, -4.6);
  alignmentGuide.visible = false;
  const alignmentGuideMat = new THREE.MeshBasicMaterial({
    color: 0xffbe3b,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const arcMesh = new THREE.Mesh(new THREE.RingGeometry(1.4, 1.78, 28, 1, 0, Math.PI), alignmentGuideMat);
  arcMesh.rotation.x = -Math.PI / 2;
  arcMesh.rotation.z = Math.PI; // opens rearward
  alignmentGuide.add(arcMesh);
  const centerTick = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 1.4), alignmentGuideMat);
  centerTick.rotation.x = -Math.PI / 2;
  centerTick.position.set(0, 0, -0.9);
  alignmentGuide.add(centerTick);
  root.add(alignmentGuide);

  // 7. 6-Spoke Alloy Wheels (2 steerable front + 4 heavy rear)
  const wheelMeshes: THREE.Object3D[] = [];

  const frontLeftPivot = new THREE.Group();
  frontLeftPivot.position.set(-1.18, 0.5, 2.34);
  const flWheel = buildAlloyWheel(0.5, 0.4, tireMat, chromeMat, darkAlloyMat, caliperMat);
  frontLeftPivot.add(flWheel);
  root.add(frontLeftPivot);
  wheelMeshes.push(flWheel);

  const frontRightPivot = new THREE.Group();
  frontRightPivot.position.set(1.18, 0.5, 2.34);
  const frWheel = buildAlloyWheel(0.5, 0.4, tireMat, chromeMat, darkAlloyMat, caliperMat);
  frontRightPivot.add(frWheel);
  root.add(frontRightPivot);
  wheelMeshes.push(frWheel);

  for (const [wx, wz] of [
    [-1.18, -1.58],
    [1.18, -1.58],
    [-1.18, -2.72],
    [1.18, -2.72],
  ]) {
    const rw = buildAlloyWheel(0.5, 0.42, tireMat, chromeMat, darkAlloyMat);
    rw.position.set(wx, 0.5, wz);
    root.add(rw);
    wheelMeshes.push(rw);
  }

  enableShadows(root, true, true);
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
    boomTipLocal: new THREE.Vector3(0, 3.12, -3.88),
    hangingHookGroup,
    hitchPointLocal: new THREE.Vector3(0, 0.52, -4.15),
    alignmentGuide,
    alignmentGuideMat,
  };
}

/**
 * Reusable Curved PBR Procedural Vehicle Generator (Coupe, Sedan, Hatchback, SUV, Van).
 * Uses smooth Bezier ExtrudeGeometry silhouettes with glossy clearcoat paint,
 * reflective tinted windshields, sculpted bumpers, spoilers, mirrors, exhausts,
 * and 6-spoke alloy wheels.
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

  const paintMat = createCarPaintMaterial(
    options.color,
    options.style === 'coupe' ? 0.72 : 0.56,
    options.style === 'coupe' ? 0.13 : 0.17,
  );
  const glassMat = createCarGlassMaterial();
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x1b2028,
    roughness: 0.68,
    metalness: 0.18,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x191d23,
    roughness: 0.84,
    metalness: 0.05,
  });
  const chromeMat = new THREE.MeshPhysicalMaterial({
    color: 0xe6eef6,
    roughness: 0.1,
    metalness: 0.96,
    envMapIntensity: 1.6,
  });
  const darkAlloyMat = new THREE.MeshStandardMaterial({
    color: 0x262e38,
    roughness: 0.34,
    metalness: 0.76,
  });
  const caliperMat = new THREE.MeshStandardMaterial({
    color: options.style === 'coupe' ? 0xe6392e : 0x4b5c6e,
    roughness: 0.35,
    metalness: 0.45,
  });
  const hlMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e2,
    emissive: 0xffe8a8,
    emissiveIntensity: 1.15,
    roughness: 0.12,
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xcf2920,
    emissive: 0xff2b1f,
    emissiveIntensity: options.hazardLights ? 1.8 : 0.5,
    roughness: 0.16,
  });
  if (options.hazardLights) hazardMats.push(brakeLightMat);

  // Per-style sculpted dimensions & smooth Bezier silhouette profile
  const spec = (() => {
    switch (options.style) {
      case 'coupe':
        return { w: 1.94, halfL: 2.18, wheelR: 0.36, wheelZ: 1.36, roofH: 1.36, hoodH: 0.88, spoiler: true };
      case 'suv':
        return { w: 2.04, halfL: 2.24, wheelR: 0.41, wheelZ: 1.4, roofH: 1.78, hoodH: 1.12, spoiler: false };
      case 'van':
        return { w: 2.06, halfL: 2.34, wheelR: 0.39, wheelZ: 1.46, roofH: 1.96, hoodH: 1.14, spoiler: false };
      case 'hatchback':
        return { w: 1.86, halfL: 1.96, wheelR: 0.35, wheelZ: 1.24, roofH: 1.48, hoodH: 0.94, spoiler: false };
      default: // sedan
        return { w: 1.94, halfL: 2.2, wheelR: 0.36, wheelZ: 1.38, roofH: 1.48, hoodH: 0.95, spoiler: false };
    }
  })();

  const L = spec.halfL;
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-L, 0.36);
  bodyShape.lineTo(L - 0.14, 0.36); // lower rocker panel
  bodyShape.quadraticCurveTo(L + 0.06, 0.42, L, 0.72); // rounded front bumper nose
  bodyShape.quadraticCurveTo(L - 0.08, spec.hoodH, L - 0.35, spec.hoodH); // aerodynamic hood nose
  if (options.style === 'van') {
    bodyShape.lineTo(L - 0.78, spec.hoodH + 0.08);
    bodyShape.lineTo(L - 1.22, spec.roofH - 0.05);
    bodyShape.quadraticCurveTo(L - 1.35, spec.roofH, L - 1.6, spec.roofH);
    bodyShape.lineTo(-L + 0.25, spec.roofH);
    bodyShape.quadraticCurveTo(-L, spec.roofH, -L, spec.roofH - 0.24);
  } else if (options.style === 'suv') {
    bodyShape.lineTo(L - 1.08, spec.hoodH + 0.04);
    bodyShape.lineTo(L - 1.62, spec.roofH - 0.04);
    bodyShape.quadraticCurveTo(L - 1.75, spec.roofH, L - 2.0, spec.roofH);
    bodyShape.lineTo(-L + 0.42, spec.roofH);
    bodyShape.quadraticCurveTo(-L + 0.15, spec.roofH - 0.05, -L + 0.08, spec.hoodH + 0.02);
    bodyShape.lineTo(-L, 0.65);
  } else if (options.style === 'coupe') {
    bodyShape.lineTo(L - 1.15, spec.hoodH + 0.05);
    bodyShape.quadraticCurveTo(L - 1.55, spec.roofH, L - 2.05, spec.roofH);
    bodyShape.quadraticCurveTo(-L + 0.95, spec.roofH, -L + 0.36, spec.hoodH + 0.08);
    bodyShape.quadraticCurveTo(-L, spec.hoodH + 0.02, -L, 0.62);
  } else if (options.style === 'hatchback') {
    bodyShape.lineTo(L - 0.92, spec.hoodH + 0.04);
    bodyShape.lineTo(L - 1.45, spec.roofH - 0.03);
    bodyShape.quadraticCurveTo(L - 1.6, spec.roofH, -L + 0.65, spec.roofH);
    bodyShape.quadraticCurveTo(-L + 0.18, spec.roofH - 0.12, -L + 0.04, spec.hoodH);
    bodyShape.lineTo(-L, 0.58);
  } else {
    // Sleek modern sedan
    bodyShape.lineTo(L - 1.05, spec.hoodH + 0.04);
    bodyShape.lineTo(L - 1.62, spec.roofH - 0.03);
    bodyShape.quadraticCurveTo(L - 1.76, spec.roofH, -L + 1.25, spec.roofH);
    bodyShape.quadraticCurveTo(-L + 0.88, spec.roofH - 0.05, -L + 0.56, spec.hoodH + 0.08);
    bodyShape.lineTo(-L + 0.12, spec.hoodH + 0.02);
    bodyShape.quadraticCurveTo(-L, spec.hoodH - 0.04, -L, 0.6);
  }
  bodyShape.closePath();

  const bodyMesh = new THREE.Mesh(extrudeSideProfile(bodyShape, spec.w, 0.15, 0.11, 4), paintMat);
  bodyGroup.add(bodyMesh);

  // Curved tinted greenhouse glass (slightly inset vertically, protruding slightly on sides for flush glass look)
  const glassShape = new THREE.Shape();
  const gFront = options.style === 'van' ? L - 0.82 : L - 1.06;
  const gRear = options.style === 'van' || options.style === 'suv' ? -L + 0.28 : -L + 0.68;
  const gBot = spec.hoodH + 0.06;
  const gTop = spec.roofH - 0.08;
  glassShape.moveTo(gRear, gBot);
  glassShape.lineTo(gFront, gBot);
  glassShape.lineTo(gFront - 0.48, gTop);
  glassShape.lineTo(gRear + (options.style === 'van' ? 0.12 : 0.42), gTop);
  glassShape.closePath();

  const glassMesh = new THREE.Mesh(extrudeSideProfile(glassShape, spec.w - 0.14, 0.09, 0.06, 3), glassMat);
  bodyGroup.add(glassMesh);

  // Lower dark aerodynamic front splitter, rear diffuser & wheel well trim
  const frontTrim = new THREE.Mesh(new THREE.BoxGeometry(spec.w - 0.12, 0.2, 0.26), trimMat);
  frontTrim.position.set(0, 0.42, L - 0.02);
  bodyGroup.add(frontTrim);

  const rearTrim = new THREE.Mesh(new THREE.BoxGeometry(spec.w - 0.12, 0.22, 0.24), trimMat);
  rearTrim.position.set(0, 0.44, -L + 0.02);
  bodyGroup.add(rearTrim);

  // Front grille + chrome accent strip
  const grille = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.54, 0.24, 0.1), trimMat);
  grille.position.set(0, 0.62, L + 0.05);
  bodyGroup.add(grille);
  const grilleBar = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.5, 0.04, 0.12), chromeMat);
  grilleBar.position.set(0, 0.64, L + 0.06);
  bodyGroup.add(grilleBar);

  // Sculpted side mirrors
  for (const sx of [-1, 1]) {
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.11, 0.16), paintMat);
    mirror.position.set(sx * (spec.w * 0.54), spec.hoodH + 0.12, gFront - 0.36);
    bodyGroup.add(mirror);
  }

  // Sport rear spoiler on coupes
  if (spec.spoiler) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(spec.w * 0.86, 0.06, 0.28), trimMat);
    wing.position.set(0, spec.hoodH + 0.22, -L + 0.16);
    wing.rotation.x = 0.12;
    bodyGroup.add(wing);
    for (const sx of [-0.55, 0.55]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.16), trimMat);
      strut.position.set(sx, spec.hoodH + 0.12, -L + 0.18);
      bodyGroup.add(strut);
    }
  }

  // Twin chrome exhaust tips
  for (const sx of [-0.46, 0.46]) {
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.22, 10), chromeMat);
    tip.rotation.x = Math.PI / 2;
    tip.position.set(sx, 0.36, -L - 0.06);
    bodyGroup.add(tip);
  }

  // Emissive wrap-around LED headlights & taillights + hazard amber blinkers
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
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.12), hlMat);
    hl.position.set(sx, spec.hoodH - 0.16, L + 0.02);
    bodyGroup.add(hl);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.15, 0.1), brakeLightMat);
    tl.position.set(sx, spec.hoodH - 0.12, -L - 0.02);
    bodyGroup.add(tl);

    if (hazardAmberMat) {
      const blink = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.12), hazardAmberMat);
      blink.position.set(sx * 1.32, spec.hoodH - 0.16, L + 0.01);
      bodyGroup.add(blink);
    }
  }

  // 4 Multi-spoke Alloy Wheels
  const wheelMeshes: THREE.Object3D[] = [];
  const wxOff = spec.w * 0.48;
  for (const [wx, wz] of [
    [-wxOff, spec.wheelZ],
    [wxOff, spec.wheelZ],
    [-wxOff, -spec.wheelZ],
    [wxOff, -spec.wheelZ],
  ]) {
    const w = buildAlloyWheel(spec.wheelR, 0.27, tireMat, chromeMat, darkAlloyMat, caliperMat);
    w.position.set(wx, spec.wheelR, wz);
    bodyGroup.add(w);
    wheelMeshes.push(w);
  }

  enableShadows(root, true, true);
  return {
    root,
    bodyGroup,
    wheelMeshes,
    hazardMats,
    brakeLightMat,
    frontTowPointLocal: new THREE.Vector3(0, 0.48, L + 0.12),
    halfLength: L,
    label: options.label,
  };
}

/**
 * Detailed articulated humanoid character with sculpted head, skin-tone PBR shading,
 * eyes (sclera + iris + pupil), eyebrows, sculpted nose, ears, mouth, distinct hair/hat,
 * and multi-part upper/lower limbs. Shared across Player Driver, Yard Attendant,
 * Arriving Impound Customers, and Ambient Pedestrians.
 */
export function buildDetailedCharacter(appearance: CharacterAppearance = {}): DriverCharacterRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const skinMat = new THREE.MeshStandardMaterial({
    color: appearance.skinColor ?? 0xebc09c,
    roughness: 0.55,
    metalness: 0.02,
  });
  const topMat = new THREE.MeshStandardMaterial({
    color: appearance.topColor ?? 0x2c4a66,
    roughness: 0.62,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: appearance.pantsColor ?? 0x233446,
    roughness: 0.78,
  });
  const shoeMat = new THREE.MeshStandardMaterial({
    color: appearance.shoeColor ?? 0x2b2420,
    roughness: 0.72,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: appearance.hairColor ?? 0x2b211a,
    roughness: 0.74,
  });
  const scleraMat = new THREE.MeshStandardMaterial({ color: 0xf7f7f5, roughness: 0.25 });
  const irisMat = new THREE.MeshStandardMaterial({
    color: appearance.eyeColor ?? 0x2e5c78,
    roughness: 0.2,
  });
  const pupilMat = new THREE.MeshStandardMaterial({ color: 0x0f1216, roughness: 0.15 });
  const mouthMat = new THREE.MeshStandardMaterial({ color: 0x9e5850, roughness: 0.55 });

  // Torso (rounded jacket/shirt + neck)
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.34, 6, 12), topMat);
  torso.scale.set(1.18, 1.0, 0.74);
  torso.position.y = 1.08;
  bodyGroup.add(torso);

  if (appearance.hasSafetyVest) {
    const vestMat = new THREE.MeshStandardMaterial({ color: 0xf29f05, roughness: 0.45 });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xe6f7ff,
      emissive: 0xd4f0ff,
      emissiveIntensity: 0.32,
      roughness: 0.25,
    });
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.56, 0.34), vestMat);
    vest.position.y = 1.08;
    bodyGroup.add(vest);
    const band1 = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.075, 0.355), stripeMat);
    band1.position.y = 0.94;
    bodyGroup.add(band1);
    const band2 = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.06, 0.355), stripeMat);
    band2.position.y = 1.18;
    bodyGroup.add(band2);
  }

  if (appearance.hasBackpack) {
    const packMat = new THREE.MeshStandardMaterial({
      color: appearance.backpackColor ?? 0x3b5870,
      roughness: 0.7,
    });
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.44, 0.18), packMat);
    pack.position.set(0, 1.1, -0.22);
    bodyGroup.add(pack);
  }

  // Neck
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.14, 10), skinMat);
  neck.position.y = 1.44;
  bodyGroup.add(neck);

  // Detailed Sculpted Head Group (faces +Z)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.64, 0);
  bodyGroup.add(headGroup);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.21, 16, 14), skinMat);
  cranium.scale.set(0.95, 1.08, 0.98);
  headGroup.add(cranium);

  // Subtle jaw / chin contour
  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 10), skinMat);
  jaw.scale.set(0.92, 0.78, 0.92);
  jaw.position.set(0, -0.11, 0.045);
  headGroup.add(jaw);

  // Ears (left & right)
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), skinMat);
    ear.scale.set(0.45, 0.95, 0.72);
    ear.position.set(sx * 0.195, -0.01, -0.01);
    headGroup.add(ear);
  }

  // Sculpted nose bridge
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.085, 8), skinMat);
  nose.rotation.x = Math.PI * 0.44;
  nose.position.set(0, -0.015, 0.205);
  headGroup.add(nose);

  // Eyes (sclera + colored iris + dark pupil) + expressive eyebrows
  for (const sx of [-1, 1]) {
    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 8), scleraMat);
    sclera.scale.set(1.1, 0.85, 0.55);
    sclera.position.set(sx * 0.072, 0.038, 0.178);
    headGroup.add(sclera);

    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.021, 8, 8), irisMat);
    iris.scale.set(1.0, 1.0, 0.45);
    iris.position.set(sx * 0.072, 0.038, 0.196);
    headGroup.add(iris);

    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8), pupilMat);
    pupil.scale.set(1.0, 1.0, 0.4);
    pupil.position.set(sx * 0.072, 0.038, 0.204);
    headGroup.add(pupil);

    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.018, 0.02), hairMat);
    brow.position.set(sx * 0.074, 0.088, 0.186);
    brow.rotation.z = sx * -0.06;
    headGroup.add(brow);
  }

  // Mouth
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.018, 0.018), mouthMat);
  mouth.position.set(0, -0.088, 0.182);
  headGroup.add(mouth);

  // Hair & optional Hat
  const hairTop = new THREE.Mesh(
    new THREE.SphereGeometry(0.222, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
    hairMat,
  );
  hairTop.scale.set(0.97, 1.05, 1.0);
  hairTop.position.set(0, 0.02, -0.01);
  headGroup.add(hairTop);

  if (appearance.hairStyle === 'bob') {
    const backHair = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.24), hairMat);
    backHair.position.set(0, -0.04, -0.09);
    headGroup.add(backHair);
  } else if (appearance.hairStyle === 'swept') {
    const tuft = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.09, 0.16), hairMat);
    tuft.position.set(0.03, 0.21, 0.09);
    tuft.rotation.x = -0.2;
    headGroup.add(tuft);
  }

  const hatStyle = appearance.hatStyle ?? 'none';
  if (hatStyle === 'cap') {
    const capMat = new THREE.MeshStandardMaterial({
      color: appearance.hatColor ?? 0x1c2c3c,
      roughness: 0.62,
    });
    const visorMat = new THREE.MeshStandardMaterial({
      color: appearance.hasSafetyVest ? 0xf29f05 : appearance.hatColor ?? 0x263b4e,
      roughness: 0.55,
    });
    const crown = new THREE.Mesh(
      new THREE.SphereGeometry(0.228, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      capMat,
    );
    crown.position.set(0, 0.07, -0.005);
    headGroup.add(crown);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.036, 0.22), visorMat);
    visor.position.set(0, 0.1, 0.2);
    visor.rotation.x = 0.08;
    headGroup.add(visor);
  } else if (hatStyle === 'beanie') {
    const beanieMat = new THREE.MeshStandardMaterial({
      color: appearance.hatColor ?? 0xc84e3c,
      roughness: 0.85,
    });
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.228, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
      beanieMat,
    );
    dome.position.set(0, 0.06, -0.005);
    headGroup.add(dome);
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.042, 8, 16), beanieMat);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, 0.08, 0);
    headGroup.add(cuff);
  }

  // Articulated Upper + Lower Arms & Hands
  const makeArm = (x: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 1.32, 0);
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.2, 5, 8), topMat);
    upper.position.y = -0.14;
    pivot.add(upper);
    const lower = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.2, 5, 8), topMat);
    lower.position.set(0, -0.36, 0.02);
    pivot.add(lower);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), skinMat);
    hand.position.set(0, -0.52, 0.03);
    pivot.add(hand);
    bodyGroup.add(pivot);
    return pivot;
  };
  const leftArm = makeArm(-0.33);
  const rightArm = makeArm(0.33);

  // Articulated Upper + Lower Legs & Shoes
  const makeLeg = (x: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.76, 0);
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.26, 5, 8), pantsMat);
    thigh.position.y = -0.18;
    pivot.add(thigh);
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.26, 5, 8), pantsMat);
    shin.position.y = -0.46;
    pivot.add(shin);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.13, 0.3), shoeMat);
    shoe.position.set(0, -0.68, 0.05);
    pivot.add(shoe);
    bodyGroup.add(pivot);
    return pivot;
  };
  const leftLeg = makeLeg(-0.13);
  const rightLeg = makeLeg(0.13);

  enableShadows(root, true, true);
  return { root, bodyGroup, headGroup, leftLeg, rightLeg, leftArm, rightArm };
}

/** Hero Tow Truck Driver Character with safety vest, trucker cap, and sculpted face. */
export function buildDriverCharacter(): DriverCharacterRig {
  return buildDetailedCharacter({
    skinColor: 0xefc29e,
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

/**
 * Subtle floating warning marker rendered above badly parked cars.
 */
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

  const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.38, 0), diamondMat);
  diamond.position.y = 0.62;
  group.add(diamond);

  const chevron = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.34, 4), diamondMat);
  chevron.rotation.x = Math.PI;
  chevron.position.y = 0.06;
  group.add(chevron);

  const halo = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.54, 20), ringMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = -0.14;
  group.add(halo);

  return group;
}
