import * as THREE from 'three';
import { CITY_ROAD_AXES } from '../scene/openCityBuilder';
import {
  buildDetailedCharacter,
  buildStylizedVehicle,
  type DriverCharacterRig,
  type StylizedCarRig,
  type VehicleStyle,
} from '../scene/vehiclesAndCharacter';
import type { DynamicCircleObstacle } from './SpatialCollision';
import { soundEngine } from './soundEffects';

const AXES = CITY_ROAD_AXES; // [-112, -56, 0, 56, 112]
const LANE_OFFSET = 3.5;

// Cardinal directions: 0 = +Z (S), 1 = +X (E), 2 = -Z (N), 3 = -X (W)
const DIR_DX = [0, 1, 0, -1];
const DIR_DZ = [1, 0, -1, 0];

/** Right-hand traffic lane lateral offset vector for each heading direction */
function laneOffsetForDir(dir: number): [number, number] {
  // Moving +Z (S) -> right is -X; +X (E) -> right is +Z; -Z (N) -> right is +X; -X (W) -> right is -Z
  switch (dir) {
    case 0:
      return [-LANE_OFFSET, 0];
    case 1:
      return [0, LANE_OFFSET];
    case 2:
      return [LANE_OFFSET, 0];
    default:
      return [0, -LANE_OFFSET];
  }
}

function normalizeAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

interface TrafficAgent {
  car: StylizedCarRig;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  cruiseSpeed: number;
  /** Current grid intersection target indices in AXES (0..4) */
  ix: number;
  iz: number;
  dir: number; // 0..3
  blockedTimer: number;
  hornCooldown: number;
}

interface PedestrianAgent {
  rig: DriverCharacterRig;
  name: string;
  x: number;
  z: number;
  yaw: number;
  walkPhase: number;
  speed: number;
  waypoints: Array<{ x: number; z: number }>;
  wpIdx: number;
  callingTimer: number;
  lookTargetX: number;
  lookTargetZ: number;
}

export interface WitnessableViolator {
  slotId: string;
  x: number;
  z: number;
  isReported: boolean;
}

export interface AmbientCityRig {
  group: THREE.Group;
  getTrafficObstacles: () => DynamicCircleObstacle[];
  update: (
    dt: number,
    playerX: number,
    playerZ: number,
    truckX: number,
    truckZ: number,
    towedPos: { x: number; z: number } | null,
    violators: WitnessableViolator[],
    canTriggerWitnessCall: boolean,
    onWitnessReport: (violatorId: string, witnessName: string) => void,
  ) => void;
}

const TRAFFIC_COLORS = [
  0x2c5c8a, 0xc74034, 0xd8dce0, 0x26323d, 0x3b7a5a, 0xc98a2c, 0x5c4b7a, 0x388296, 0x8f3848, 0x546878,
];
const TRAFFIC_STYLES: VehicleStyle[] = ['sedan', 'coupe', 'suv', 'hatchback', 'van'];

const PED_NAMES = [
  'Elena Vance', 'Marcus Cho', 'Sofia Morales', 'Devon Brooks', 'Clara Lindqvist',
  'Tariq Hassan', 'Naomi Tanaka', 'Leo Santoro', 'Hannah Meyer', 'Victor Okafor',
  'Maya Patel', 'Owen Gallagher', 'Chloe Dubois', 'Mateo Silva', 'Grace Kim',
  'Noah Bennett', 'Aria Rossi', 'Lucas Weber', 'Zoe Carter', 'Daniel Novak',
];

const PED_SKIN_TONES = [0xf2c8a4, 0xe3b18a, 0xc78e66, 0x996545, 0xf6d4b6, 0xd49c74];
const PED_TOPS = [0x356488, 0xc4483a, 0x3d8258, 0xd89028, 0x5c4a78, 0x2d4050, 0x2c8c99, 0x8c4458, 0x5e7048];
const PED_PANTS = [0x1e2c3a, 0x2c343d, 0x3c4854, 0x293b4d, 0x453e38];
const PED_HAIR = [0x1c1714, 0x4a3222, 0x8a5a32, 0x2c2420, 0xa87c4a, 0x623626];
const PED_EYES = [0x2a5c78, 0x3b2a1c, 0x3d6e4c, 0x263848];

/**
 * Spawns and simulates 14 curved glossy AI traffic vehicles (right-hand road graph,
 * smooth turning, dynamic obstacle avoidance, brake lights, polite horn) and
 * 20 detailed-face articulated sidewalk pedestrians that witness unreported
 * illegally parked cars to trigger authentic citizen dispatch calls.
 */
export function createAmbientCityTraffic(): AmbientCityRig {
  const group = new THREE.Group();
  const traffic: TrafficAgent[] = [];
  const pedestrians: PedestrianAgent[] = [];
  const trafficObstacles: DynamicCircleObstacle[] = [];

  const isValidGrid = (ix: number, iz: number) => ix >= 0 && ix < AXES.length && iz >= 0 && iz < AXES.length;

  const chooseNextDir = (ix: number, iz: number, curDir: number): number => {
    const opposite = (curDir + 2) % 4;
    const candidates: number[] = [];
    for (let d = 0; d < 4; d++) {
      if (d === opposite) continue;
      const nix = ix + DIR_DX[d];
      const niz = iz + DIR_DZ[d];
      if (isValidGrid(nix, niz)) candidates.push(d);
    }
    if (candidates.length === 0) return opposite;
    // Prefer going straight ~55% of the time for smooth realistic traffic flow
    if (candidates.includes(curDir) && Math.random() < 0.55) return curDir;
    return candidates[Math.floor(Math.random() * candidates.length)];
  };

  // --- 1. SPAWN 14 AI TRAFFIC CARS ACROSS THE 5x5 ROAD GRID ---
  const trafficSeeds: Array<[number, number, number]> = [
    [0, 1, 0], [0, 3, 1], [1, 0, 1], [1, 2, 0], [1, 4, 2],
    [2, 1, 3], [2, 3, 0], [3, 0, 0], [3, 2, 1], [3, 4, 3],
    [4, 1, 2], [4, 3, 3], [2, 0, 1], [0, 4, 2],
  ];

  trafficSeeds.forEach(([ix, iz, dir], i) => {
    const style = TRAFFIC_STYLES[i % TRAFFIC_STYLES.length];
    const color = TRAFFIC_COLORS[i % TRAFFIC_COLORS.length];
    const car = buildStylizedVehicle({
      style,
      color,
      label: 'City Traffic',
      hazardLights: false,
    });

    const nextIx = isValidGrid(ix + DIR_DX[dir], iz + DIR_DZ[dir]) ? ix + DIR_DX[dir] : ix;
    const nextIz = isValidGrid(ix + DIR_DX[dir], iz + DIR_DZ[dir]) ? iz + DIR_DZ[dir] : iz;
    const [ox, oz] = laneOffsetForDir(dir);
    const startX = (AXES[ix] + AXES[nextIx]) * 0.5 + ox;
    const startZ = (AXES[iz] + AXES[nextIz]) * 0.5 + oz;
    const yaw = Math.atan2(DIR_DX[dir], DIR_DZ[dir]);

    car.root.position.set(startX, 0.0, startZ);
    car.root.rotation.y = yaw;
    group.add(car.root);

    traffic.push({
      car,
      x: startX,
      z: startZ,
      yaw,
      speed: 7.5 + (i % 4) * 1.1,
      cruiseSpeed: 9.2 + (i % 4) * 1.2,
      ix: nextIx,
      iz: nextIz,
      dir,
      blockedTimer: 0,
      hornCooldown: 0,
    });
    trafficObstacles.push({ x: startX, z: startZ, radius: 1.45 });
  });

  // --- 2. SPAWN 20 DETAILED-FACE SIDEWALK PEDESTRIANS (block perimeter loops!) ---
  const blockCenters: Array<[number, number]> = [
    [-84, -84], [-28, -84], [28, -84], [84, -84],
    [-84, -28], [-28, -28], [84, -28],
    [-84, 28], [-28, 28], [28, 28], [84, 28],
    [-84, 84], [-28, 84], [28, 84], [84, 84],
    [-56, 0], [0, 56], [-56, -56], [56, 56], [56, -56],
  ];

  blockCenters.forEach(([cx, cz], i) => {
    const hairStyles = ['short', 'bob', 'swept'] as const;
    const hatStyles = ['none', 'none', 'none', 'cap', 'beanie'] as const;
    const rig = buildDetailedCharacter({
      skinColor: PED_SKIN_TONES[i % PED_SKIN_TONES.length],
      topColor: PED_TOPS[i % PED_TOPS.length],
      pantsColor: PED_PANTS[i % PED_PANTS.length],
      hairColor: PED_HAIR[i % PED_HAIR.length],
      eyeColor: PED_EYES[i % PED_EYES.length],
      hairStyle: hairStyles[i % hairStyles.length],
      hatStyle: hatStyles[i % hatStyles.length],
      hatColor: PED_TOPS[(i + 3) % PED_TOPS.length],
      hasBackpack: i % 3 === 0,
      backpackColor: PED_PANTS[(i + 2) % PED_PANTS.length],
    });

    // Build clean sidewalk patrol loop strictly along sidewalk strip (offset 17.8m from block center,
    // staying cleanly inside the 21m curb & outside building footprints at ~15m!)
    // For the last 5 pedestrians (indices 15..19), walk across crosswalks around main intersections!
    let waypoints: Array<{ x: number; z: number }>;
    if (i < 15) {
      const r = 17.6;
      const cw = i % 2 === 0;
      waypoints = cw
        ? [
            { x: cx - r, z: cz - r },
            { x: cx + r, z: cz - r },
            { x: cx + r, z: cz + r },
            { x: cx - r, z: cz + r },
          ]
        : [
            { x: cx - r, z: cz - r },
            { x: cx - r, z: cz + r },
            { x: cx + r, z: cz + r },
            { x: cx + r, z: cz - r },
          ];
    } else {
      // Crosswalk patrol around intersection (cx, cz) — strictly aligned with crosswalks at ±8.6m!
      const s = 8.6;
      waypoints = [
        { x: cx - s, z: cz - s },
        { x: cx + s, z: cz - s },
        { x: cx + s, z: cz + s },
        { x: cx - s, z: cz + s },
      ];
    }

    const startIdx = i % waypoints.length;
    const p0 = waypoints[startIdx];
    rig.root.position.set(p0.x, 0.14, p0.z);
    group.add(rig.root);

    pedestrians.push({
      rig,
      name: PED_NAMES[i % PED_NAMES.length],
      x: p0.x,
      z: p0.z,
      yaw: 0,
      walkPhase: i * 1.1,
      speed: 1.85 + (i % 4) * 0.24,
      waypoints,
      wpIdx: (startIdx + 1) % waypoints.length,
      callingTimer: 0,
      lookTargetX: p0.x,
      lookTargetZ: p0.z,
    });
  });

  const update = (
    dt: number,
    playerX: number,
    playerZ: number,
    truckX: number,
    truckZ: number,
    towedPos: { x: number; z: number } | null,
    violators: WitnessableViolator[],
    canTriggerWitnessCall: boolean,
    onWitnessReport: (violatorId: string, witnessName: string) => void,
  ) => {
    let witnessTriggeredThisFrame = false;

    // --- UPDATE AI TRAFFIC CARS ---
    for (let i = 0; i < traffic.length; i++) {
      const a = traffic[i];
      if (a.hornCooldown > 0) a.hornCooldown -= dt;

      const [ox, oz] = laneOffsetForDir(a.dir);
      const targetX = AXES[a.ix] + ox;
      const targetZ = AXES[a.iz] + oz;
      const dx = targetX - a.x;
      const dz = targetZ - a.z;
      const distToNode = Math.hypot(dx, dz);

      if (distToNode < 2.8) {
        const nextDir = chooseNextDir(a.ix, a.iz, a.dir);
        a.dir = nextDir;
        a.ix += DIR_DX[nextDir];
        a.iz += DIR_DZ[nextDir];
      }

      const fx = Math.sin(a.yaw);
      const fz = Math.cos(a.yaw);

      // Forward obstacle detection (other traffic, player truck, towed car, violators, crossing pedestrians)
      let desiredSpeed = a.cruiseSpeed;
      let blockedByPlayer = false;

      const checkAhead = (oxPos: number, ozPos: number, stopDist: number, halfWidth: number, isPlayer: boolean) => {
        const rx = oxPos - a.x;
        const rz = ozPos - a.z;
        const forward = rx * fx + rz * fz;
        if (forward < 0.8 || forward > stopDist + 7.0) return;
        const lateral = Math.abs(rx * fz - rz * fx);
        if (lateral > halfWidth) return;

        if (forward <= stopDist) {
          desiredSpeed = 0;
          if (isPlayer) blockedByPlayer = true;
        } else {
          const factor = (forward - stopDist) / 7.0;
          desiredSpeed = Math.min(desiredSpeed, a.cruiseSpeed * factor);
        }
      };

      // Check player truck, on-foot player, towed car
      checkAhead(truckX, truckZ, 7.6, 2.7, true);
      checkAhead(playerX, playerZ, 5.2, 1.9, true);
      if (towedPos) checkAhead(towedPos.x, towedPos.z, 7.0, 2.6, true);

      // Check parked violators
      for (let v = 0; v < violators.length; v++) {
        checkAhead(violators[v].x, violators[v].z, 6.2, 2.2, false);
      }

      // Check other AI traffic cars
      for (let j = 0; j < traffic.length; j++) {
        if (i === j) continue;
        checkAhead(traffic[j].x, traffic[j].z, 7.2, 2.2, false);
      }

      // Check crossing pedestrians
      for (let p = 0; p < pedestrians.length; p++) {
        checkAhead(pedestrians[p].x, pedestrians[p].z, 5.5, 1.8, false);
      }

      // Smooth acceleration / braking & brake lights
      const accelRate = desiredSpeed < a.speed ? 14.0 : 5.5;
      const prevSpeed = a.speed;
      a.speed += (desiredSpeed - a.speed) * Math.min(1, dt * accelRate * 0.45);
      if (desiredSpeed === 0 && a.speed < 0.35) a.speed = 0;

      const isBraking = desiredSpeed < prevSpeed - 0.5 || a.speed < 0.6;
      a.car.brakeLightMat.emissiveIntensity = isBraking ? 2.9 : 0.45;

      // Polite horn if blocked by the player near camera!
      if (blockedByPlayer && a.speed < 0.5) {
        a.blockedTimer += dt;
        if (a.blockedTimer > 2.4 && a.hornCooldown <= 0) {
          const distToCamPlayer = Math.hypot(a.x - playerX, a.z - playerZ);
          if (distToCamPlayer < 26) {
            soundEngine.playTrafficHorn();
          }
          a.hornCooldown = 7.5;
          a.blockedTimer = 0;
        }
      } else {
        a.blockedTimer = Math.max(0, a.blockedTimer - dt);
      }

      // Smooth steering toward current lane target
      const [nox, noz] = laneOffsetForDir(a.dir);
      const tX = AXES[a.ix] + nox;
      const tZ = AXES[a.iz] + noz;
      const desiredYaw = Math.atan2(tX - a.x, tZ - a.z);
      const yawDiff = normalizeAngle(desiredYaw - a.yaw);
      if (a.speed > 0.15) {
        a.yaw = normalizeAngle(a.yaw + yawDiff * Math.min(1, dt * 4.8));
      }

      a.x += Math.sin(a.yaw) * a.speed * dt;
      a.z += Math.cos(a.yaw) * a.speed * dt;

      a.car.root.position.set(a.x, 0.0, a.z);
      a.car.root.rotation.y = a.yaw;

      const spin = (a.speed * dt) / 0.36;
      for (const w of a.car.wheelMeshes) w.rotation.x += spin;

      trafficObstacles[i].x = a.x;
      trafficObstacles[i].z = a.z;
    }

    // --- UPDATE DETAILED SIDEWALK PEDESTRIANS & WITNESS DETECTION ---
    for (let i = 0; i < pedestrians.length; i++) {
      const ped = pedestrians[i];

      if (ped.callingTimer > 0) {
        ped.callingTimer = Math.max(0, ped.callingTimer - dt);
        const lookYaw = Math.atan2(ped.lookTargetX - ped.x, ped.lookTargetZ - ped.z);
        ped.yaw = normalizeAngle(ped.yaw + normalizeAngle(lookYaw - ped.yaw) * Math.min(1, dt * 8));
        ped.rig.root.rotation.y = ped.yaw;
        // Phone-call idle pose: right arm raised to ear!
        ped.rig.leftLeg.rotation.x *= 0.85;
        ped.rig.rightLeg.rotation.x *= 0.85;
        ped.rig.leftArm.rotation.x *= 0.85;
        ped.rig.rightArm.rotation.x = -2.25;
        ped.rig.bodyGroup.position.y = 0;
        continue;
      }

      const wp = ped.waypoints[ped.wpIdx];
      const dx = wp.x - ped.x;
      const dz = wp.z - ped.z;
      const dist = Math.hypot(dx, dz);

      if (dist < 0.45) {
        ped.wpIdx = (ped.wpIdx + 1) % ped.waypoints.length;
      } else {
        const vx = (dx / dist) * ped.speed;
        const vz = (dz / dist) * ped.speed;

        // Yield gently if player's tow truck is right in front of the pedestrian
        const truckDist = Math.hypot(truckX - (ped.x + vx * 0.5), truckZ - (ped.z + vz * 0.5));
        if (truckDist > 3.2) {
          ped.x += vx * dt;
          ped.z += vz * dt;
          const targetYaw = Math.atan2(vx, vz);
          ped.yaw = normalizeAngle(ped.yaw + normalizeAngle(targetYaw - ped.yaw) * Math.min(1, dt * 9));

          ped.walkPhase += dt * (ped.speed * 4.4);
          const swing = Math.sin(ped.walkPhase) * 0.55;
          ped.rig.leftLeg.rotation.x = swing;
          ped.rig.rightLeg.rotation.x = -swing;
          ped.rig.leftArm.rotation.x = -swing * 0.72;
          ped.rig.rightArm.rotation.x = swing * 0.72;
          ped.rig.bodyGroup.position.y = Math.abs(Math.cos(ped.walkPhase)) * 0.045;
        } else {
          ped.rig.leftLeg.rotation.x *= 0.85;
          ped.rig.rightLeg.rotation.x *= 0.85;
          ped.rig.leftArm.rotation.x *= 0.85;
          ped.rig.rightArm.rotation.x *= 0.85;
          ped.rig.bodyGroup.position.y = 0;
        }
      }

      // Smooth height: 0.14 on sidewalk, 0.02 on road crosswalk
      const onRoadX = AXES.some((ax) => Math.abs(ped.x - ax) < 7.0);
      const onRoadZ = AXES.some((az) => Math.abs(ped.z - az) < 7.0);
      const footY = onRoadX || onRoadZ ? 0.02 : 0.14;
      ped.rig.root.position.set(ped.x, footY, ped.z);
      ped.rig.root.rotation.y = ped.yaw;

      // Witness check: did this pedestrian walk near an unreported illegally parked car?
      if (canTriggerWitnessCall && !witnessTriggeredThisFrame) {
        for (let v = 0; v < violators.length; v++) {
          const vio = violators[v];
          if (vio.isReported) continue;
          const vDist = Math.hypot(ped.x - vio.x, ped.z - vio.z);
          if (vDist <= 14.5) {
            ped.callingTimer = 3.2;
            ped.lookTargetX = vio.x;
            ped.lookTargetZ = vio.z;
            witnessTriggeredThisFrame = true;
            onWitnessReport(vio.slotId, ped.name);
            break;
          }
        }
      }
    }
  };

  return {
    group,
    getTrafficObstacles: () => trafficObstacles,
    update,
  };
}
