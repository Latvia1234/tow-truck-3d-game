import * as THREE from 'three';
import { applyStylizedRim, createHazardStripeTexture } from './texturesAndMaterials';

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
  beaconLight: THREE.PointLight;
  boomPivot: THREE.Group;
  hookGroup: THREE.Group;
  hitchPointLocal: THREE.Vector3;
}

export interface StylizedCarRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  wheelMeshes: THREE.Object3D[];
  hazardMats: THREE.MeshStandardMaterial[];
  label: string;
}

export interface DriverCharacterRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
}

export type VehicleStyle = 'hatchback' | 'coupe' | 'sedan' | 'suv' | 'van';

function enableShadows(obj: THREE.Object3D, cast = true, receive = true) {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

/**
 * Detailed drivable tow truck with steerable front wheels, spinning tires,
 * working headlights / brake lights / reverse lights, amber roof strobes,
 * and an animated hydraulic tow boom + wheel-lift hook.
 */
export function buildDrivableTowTruck(): TowTruckRig {
  const root = new THREE.Group();
  const chassisGroup = new THREE.Group();
  root.add(chassisGroup);

  const amberPaint = applyStylizedRim(
    new THREE.MeshStandardMaterial({
      color: 0xf29f05,
      roughness: 0.28,
      metalness: 0.24,
    }),
    0xfff3c9,
    0.42,
    2.4,
  );
  const slateDeck = applyStylizedRim(
    new THREE.MeshStandardMaterial({
      color: 0x243342,
      roughness: 0.5,
      metalness: 0.48,
    }),
    0xdff4ff,
    0.22,
    3.0,
  );
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe6eef4,
    roughness: 0.16,
    metalness: 0.92,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1d3b52,
    roughness: 0.1,
    metalness: 0.85,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x1d2128,
    roughness: 0.82,
    metalness: 0.08,
  });
  const hazardMat = new THREE.MeshStandardMaterial({
    map: createHazardStripeTexture(2),
    roughness: 0.46,
    metalness: 0.15,
  });

  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff8de,
    emissive: 0xffebb0,
    emissiveIntensity: 1.85,
    roughness: 0.15,
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xc92a22,
    emissive: 0xff2b1f,
    emissiveIntensity: 0.55,
    roughness: 0.2,
  });
  const reverseLightMat = new THREE.MeshStandardMaterial({
    color: 0xdfe8f0,
    emissive: 0xffffff,
    emissiveIntensity: 0.1,
    roughness: 0.2,
  });
  const beaconLeftMat = new THREE.MeshStandardMaterial({
    color: 0xffb300,
    emissive: 0xff9d00,
    emissiveIntensity: 2.8,
    roughness: 0.15,
  });
  const beaconRightMat = new THREE.MeshStandardMaterial({
    color: 0xffb300,
    emissive: 0xff9d00,
    emissiveIntensity: 0.5,
    roughness: 0.15,
  });

  // Heavy chassis frame
  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.44, 6.75), slateDeck);
  frame.position.set(0, 0.68, 0);
  chassisGroup.add(frame);

  // Sculpted cab + hood (truck faces +Z in local space)
  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.28, 1.58, 2.05), amberPaint);
  cab.position.set(0, 1.66, 1.48);
  chassisGroup.add(cab);

  const hood = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.94, 1.28), amberPaint);
  hood.position.set(0, 1.32, 2.96);
  chassisGroup.add(hood);

  // Windshield, side windows, mirrors
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.72, 0.12), glassMat);
  windshield.position.set(0, 1.9, 2.52);
  windshield.rotation.x = -0.14;
  chassisGroup.add(windshield);

  const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(2.32, 0.68, 1.52), glassMat);
  sideGlass.position.set(0, 1.9, 1.46);
  chassisGroup.add(sideGlass);

  for (const sx of [-1.26, 1.26]) {
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, 0.22), slateDeck);
    mirror.position.set(sx, 1.85, 2.18);
    chassisGroup.add(mirror);
  }

  // Front chrome grille, push bumper, and glowing headlights
  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.64, 0.12), chromeMat);
  grille.position.set(0, 1.28, 3.6);
  chassisGroup.add(grille);

  const pushBumper = new THREE.Mesh(new THREE.BoxGeometry(2.42, 0.38, 0.34), hazardMat);
  pushBumper.position.set(0, 0.76, 3.7);
  chassisGroup.add(pushBumper);

  for (const sx of [-0.88, 0.88]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.24, 0.12), headlightMat);
    hl.position.set(sx, 1.24, 3.6);
    chassisGroup.add(hl);
  }

  // Subtle translucent headlight beams on road ahead
  const beamGeo = new THREE.ConeGeometry(1.35, 5.2, 12, 1, true);
  beamGeo.rotateX(-Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff0be,
    transparent: true,
    opacity: 0.08,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  for (const sx of [-0.85, 0.85]) {
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(sx, 0.92, 6.2);
    beam.rotation.x = 0.09;
    chassisGroup.add(beam);
  }

  // Roof beacon bar + alternating strobes
  const lightbarBase = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.12, 0.36), slateDeck);
  lightbarBase.position.set(0, 2.5, 1.62);
  chassisGroup.add(lightbarBase);

  const beaconLeft = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.24, 0.28), beaconLeftMat);
  beaconLeft.position.set(-0.46, 2.66, 1.62);
  chassisGroup.add(beaconLeft);

  const beaconRight = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.24, 0.28), beaconRightMat);
  beaconRight.position.set(0.46, 2.66, 1.62);
  chassisGroup.add(beaconRight);

  const beaconLight = new THREE.PointLight(0xffaa1a, 2.2, 11, 2);
  beaconLight.position.set(0, 3.1, 1.62);
  chassisGroup.add(beaconLight);

  // Rear wrecker utility deck + toolboxes
  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.52, 3.88), slateDeck);
  rearDeck.position.set(0, 1.14, -1.52);
  chassisGroup.add(rearDeck);

  for (const sx of [-1.06, 1.06]) {
    const sidePod = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.78, 3.45), amberPaint);
    sidePod.position.set(sx, 1.44, -1.5);
    chassisGroup.add(sidePod);
  }

  // Rear bumper + working brake & reverse lights
  const rearBar = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.34, 0.24), hazardMat);
  rearBar.position.set(0, 0.92, -3.5);
  chassisGroup.add(rearBar);

  for (const sx of [-0.9, 0.9]) {
    const brake = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.1), brakeLightMat);
    brake.position.set(sx, 1.32, -3.44);
    chassisGroup.add(brake);
  }
  for (const sx of [-0.46, 0.46]) {
    const rev = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.1), reverseLightMat);
    rev.position.set(sx, 1.32, -3.44);
    chassisGroup.add(rev);
  }

  // Exhaust stacks
  for (const sx of [-1.06, 1.06]) {
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.25, 10), chromeMat);
    stack.position.set(sx, 1.92, 0.42);
    chassisGroup.add(stack);
  }

  // Fixed A-frame tower
  const boomTower = new THREE.Mesh(new THREE.BoxGeometry(1.16, 1.45, 0.62), slateDeck);
  boomTower.position.set(0, 1.98, -0.58);
  chassisGroup.add(boomTower);

  // Articulated Tow Boom Pivot (rotates smoothly up/down when hooking & towing!)
  const boomPivot = new THREE.Group();
  boomPivot.position.set(0, 1.85, -0.7);
  chassisGroup.add(boomPivot);

  const boomArm = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.44, 3.45), amberPaint);
  boomArm.position.set(0, 0.66, -1.45);
  boomArm.rotation.x = 0.34;
  boomPivot.add(boomArm);

  for (const sx of [-0.34, 0.34]) {
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.55, 8), chromeMat);
    piston.position.set(sx, 0.12, -0.75);
    piston.rotation.x = -0.5;
    boomPivot.add(piston);
  }

  // Hanging cable + hook anchored at tip of boom
  const hookGroup = new THREE.Group();
  hookGroup.position.set(0, 1.2, -3.0);
  boomPivot.add(hookGroup);

  const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.45, 8), chromeMat);
  cable.position.set(0, -0.72, 0);
  hookGroup.add(cable);

  const hookMesh = new THREE.Mesh(
    new THREE.TorusGeometry(0.2, 0.058, 10, 18, Math.PI * 1.45),
    chromeMat,
  );
  hookMesh.position.set(0, -1.52, 0);
  hookMesh.rotation.z = Math.PI * 0.72;
  hookGroup.add(hookMesh);

  // Rear wheel-lift stinger
  const stinger = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.16, 1.0), slateDeck);
  stinger.position.set(0, 0.48, -3.88);
  chassisGroup.add(stinger);

  // Wheels (2 steerable front + 4 rear dual-axle wheels)
  const wheelGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.38, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.27, 0.27, 0.41, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.43, 0.42, 0.08);

  const makeWheelAssembly = (): THREE.Group => {
    const wg = new THREE.Group();
    wg.add(new THREE.Mesh(wheelGeo, tireMat));
    wg.add(new THREE.Mesh(rimGeo, chromeMat));
    wg.add(new THREE.Mesh(spokeGeo, slateDeck));
    return wg;
  };

  const wheelMeshes: THREE.Object3D[] = [];

  const frontLeftPivot = new THREE.Group();
  frontLeftPivot.position.set(-1.18, 0.5, 2.25);
  const flWheel = makeWheelAssembly();
  frontLeftPivot.add(flWheel);
  root.add(frontLeftPivot);
  wheelMeshes.push(flWheel);

  const frontRightPivot = new THREE.Group();
  frontRightPivot.position.set(1.18, 0.5, 2.25);
  const frWheel = makeWheelAssembly();
  frontRightPivot.add(frWheel);
  root.add(frontRightPivot);
  wheelMeshes.push(frWheel);

  for (const [wx, wz] of [
    [-1.18, -1.65],
    [1.18, -1.65],
    [-1.18, -2.75],
    [1.18, -2.75],
  ]) {
    const rearWheel = makeWheelAssembly();
    rearWheel.position.set(wx, 0.5, wz);
    root.add(rearWheel);
    wheelMeshes.push(rearWheel);
  }

  enableShadows(root, true, true);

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
    beaconLight,
    boomPivot,
    hookGroup,
    hitchPointLocal: new THREE.Vector3(0, 0.52, -4.15),
  };
}

/**
 * Builds vibrant stylized cars (violators and ambient parked vehicles)
 * with spinning wheels and optional blinking hazard flashers.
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

  const paintMat = applyStylizedRim(
    new THREE.MeshStandardMaterial({
      color: options.color,
      roughness: 0.28,
      metalness: 0.24,
    }),
    0xfff3d4,
    0.34,
    2.6,
  );
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x264459,
    roughness: 0.12,
    metalness: 0.85,
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x222831, roughness: 0.78 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xdce5ec, roughness: 0.2, metalness: 0.88 });
  const hlMat = new THREE.MeshStandardMaterial({
    color: 0xfff6d6,
    emissive: 0xffe49e,
    emissiveIntensity: 0.85,
    roughness: 0.2,
  });
  const tlMat = new THREE.MeshStandardMaterial({
    color: 0xd9382e,
    emissive: 0xff3b2f,
    emissiveIntensity: options.hazardLights ? 1.8 : 0.45,
    roughness: 0.25,
  });
  if (options.hazardLights) hazardMats.push(tlMat);

  const dims =
    options.style === 'van'
      ? { w: 2.02, h: 0.88, l: 4.5, cabH: 0.92, cabL: 3.1, cabZ: -0.35 }
      : options.style === 'suv'
        ? { w: 2.0, h: 0.82, l: 4.35, cabH: 0.74, cabL: 2.45, cabZ: -0.2 }
        : options.style === 'coupe'
          ? { w: 1.92, h: 0.64, l: 4.2, cabH: 0.54, cabL: 1.8, cabZ: -0.2 }
          : options.style === 'sedan'
            ? { w: 1.92, h: 0.7, l: 4.3, cabH: 0.62, cabL: 2.1, cabZ: -0.15 }
            : { w: 1.86, h: 0.7, l: 3.85, cabH: 0.66, cabL: 2.15, cabZ: -0.22 };

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(dims.w, dims.h, dims.l), paintMat);
  chassis.position.y = 0.36 + dims.h / 2;
  bodyGroup.add(chassis);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(dims.w - 0.22, dims.cabH, dims.cabL), paintMat);
  cabin.position.set(0, 0.36 + dims.h + dims.cabH / 2 - 0.04, dims.cabZ);
  bodyGroup.add(cabin);

  const windows = new THREE.Mesh(
    new THREE.BoxGeometry(dims.w - 0.19, dims.cabH * 0.72, dims.cabL - 0.22),
    glassMat,
  );
  windows.position.set(0, cabin.position.y + 0.02, dims.cabZ);
  bodyGroup.add(windows);

  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(dims.w + 0.06, 0.24, 0.22), trimMat);
  frontBumper.position.set(0, 0.42, dims.l / 2);
  bodyGroup.add(frontBumper);
  const rearBumper = frontBumper.clone();
  rearBumper.position.z = -dims.l / 2;
  bodyGroup.add(rearBumper);

  const hazardAmberMat = options.hazardLights
    ? new THREE.MeshStandardMaterial({
        color: 0xffa600,
        emissive: 0xff9d00,
        emissiveIntensity: 2.2,
        roughness: 0.2,
      })
    : null;
  if (hazardAmberMat) hazardMats.push(hazardAmberMat);

  for (const sx of [-dims.w * 0.34, dims.w * 0.34]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.18, 0.08), hlMat);
    hl.position.set(sx, 0.74, dims.l / 2 + 0.03);
    bodyGroup.add(hl);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.08), tlMat);
    tl.position.set(sx, 0.74, -dims.l / 2 - 0.03);
    bodyGroup.add(tl);

    if (hazardAmberMat) {
      const blink = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.1), hazardAmberMat);
      blink.position.set(sx * 1.32, 0.74, dims.l / 2 + 0.02);
      bodyGroup.add(blink);
    }
  }

  // Spinning wheels
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.28, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const wheelMeshes: THREE.Object3D[] = [];

  const wxOff = dims.w * 0.49;
  const wzOff = dims.l * 0.31;
  for (const [wx, wz] of [
    [-wxOff, wzOff],
    [wxOff, wzOff],
    [-wxOff, -wzOff],
    [wxOff, -wzOff],
  ]) {
    const wg = new THREE.Group();
    wg.position.set(wx, 0.36, wz);
    wg.add(new THREE.Mesh(wheelGeo, trimMat));
    wg.add(new THREE.Mesh(rimGeo, chromeMat));
    bodyGroup.add(wg);
    wheelMeshes.push(wg);
  }

  enableShadows(root, true, true);
  return { root, bodyGroup, wheelMeshes, hazardMats, label: options.label };
}

/**
 * Stylized Zelda-inspired tow truck driver character with articulated limbs
 * for smooth on-foot exploration and visiting the impound window.
 */
export function buildDriverCharacter(): DriverCharacterRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const vestMat = applyStylizedRim(
    new THREE.MeshStandardMaterial({ color: 0xf29f05, roughness: 0.48 }),
    0xfff3c6,
    0.4,
    2.4,
  );
  const stripeMat = new THREE.MeshStandardMaterial({
    color: 0xe6f6ff,
    emissive: 0xd0eeff,
    emissiveIntensity: 0.25,
    roughness: 0.3,
  });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x243647, roughness: 0.78 });
  const skinMat = applyStylizedRim(
    new THREE.MeshStandardMaterial({ color: 0xf2c6a0, roughness: 0.62 }),
    0xffe9d0,
    0.26,
    2.8,
  );
  const capMat = new THREE.MeshStandardMaterial({ color: 0x1d2d3c, roughness: 0.65 });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x3b2c22, roughness: 0.8 });

  // Torso + safety vest reflective bands
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.66, 0.32), vestMat);
  torso.position.y = 1.08;
  bodyGroup.add(torso);

  const band = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.1, 0.34), stripeMat);
  band.position.y = 0.96;
  bodyGroup.add(band);

  // Head + trucker cap
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 12), skinMat);
  head.position.y = 1.64;
  bodyGroup.add(head);

  const capCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.25, 0.14, 12), capMat);
  capCrown.position.y = 1.79;
  bodyGroup.add(capCrown);

  const capVisor = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 0.24), vestMat);
  capVisor.position.set(0, 1.73, 0.2);
  bodyGroup.add(capVisor);

  // Articulated arms
  const makeArm = (x: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 1.32, 0);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.52, 0.16), pantsMat);
    sleeve.position.y = -0.22;
    pivot.add(sleeve);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), skinMat);
    hand.position.y = -0.5;
    pivot.add(hand);
    bodyGroup.add(pivot);
    return pivot;
  };
  const leftArm = makeArm(-0.37);
  const rightArm = makeArm(0.37);

  // Articulated legs + boots
  const makeLeg = (x: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.74, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.62, 0.22), pantsMat);
    leg.position.y = -0.3;
    pivot.add(leg);
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.3), bootMat);
    boot.position.set(0, -0.66, 0.04);
    pivot.add(boot);
    bodyGroup.add(pivot);
    return pivot;
  };
  const leftLeg = makeLeg(-0.15);
  const rightLeg = makeLeg(0.15);

  enableShadows(root, true, true);
  return { root, bodyGroup, leftLeg, rightLeg, leftArm, rightArm };
}

/**
 * Subtle floating stylized warning marker rendered above badly parked cars.
 */
export function buildViolationMarker(): THREE.Group {
  const group = new THREE.Group();

  const diamondMat = new THREE.MeshStandardMaterial({
    color: 0xff6b3d,
    emissive: 0xff5a2b,
    emissiveIntensity: 1.5,
    roughness: 0.25,
  });
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffbe3b,
    transparent: true,
    opacity: 0.75,
    side: THREE.DoubleSide,
  });

  const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), diamondMat);
  diamond.position.y = 0.65;
  group.add(diamond);

  const chevron = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.38, 4), diamondMat);
  chevron.rotation.x = Math.PI;
  chevron.position.y = 0.05;
  group.add(chevron);

  const halo = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.58, 20), ringMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = -0.15;
  group.add(halo);

  return group;
}
