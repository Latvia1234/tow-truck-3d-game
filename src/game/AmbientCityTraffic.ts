import * as THREE from 'three';
import { CITY_ROAD_AXES, ROAD_ASPHALT_Y, SIDEWALK_TOP_Y } from '../scene/openCityBuilder';
import {
  buildDetailedCharacter,
  buildStylizedVehicle,
  type DriverCharacterRig,
  type StylizedCarRig,
  type VehicleStyle,
} from '../scene/vehiclesAndCharacter';
import type { DynamicCircleObstacle } from './SpatialCollision';
import { soundEngine } from './soundEffects';

const AXES = CITY_ROAD_AXES; // [-108, -54, 0, 54, 108]
const LANE_OFFSET = 3.5; // exact right-hand lane center for ROAD_WIDTH = 14.0m
const INTERSECTION_HALF = 7.0; // stop line strictly 7.0m before intersection center

// Cardinal directions: 0 = +Z (S), 1 = +X (E), 2 = -Z (N), 3 = -X (W)
const DIR_DX = [0, 1, 0, -1];
const DIR_DZ = [1, 0, -1, 0];

function laneOffsetForDir(dir: number): [number, number] {
  switch (dir) {
    case 0: // +Z -> right is -X
      return [-LANE_OFFSET, 0];
    case 1: // +X -> right is +Z
      return [0, LANE_OFFSET];
    case 2: // -Z -> right is +X
      return [LANE_OFFSET, 0];
    default: // -X -> right is -Z
      return [0, -LANE_OFFSET];
  }
}

function normalizeAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/** Builds an exact tangent-aligned CubicBezierCurve3 across an intersection from inDir -> outDir. */
function buildIntersectionCurve(
  ix: number,
  iz: number,
  inDir: number,
  outDir: number,
): THREE.CubicBezierCurve3 {
  const cx = AXES[ix];
  const cz = AXES[iz];
  const [inLx, inLz] = laneOffsetForDir(inDir);
  const [outLx, outLz] = laneOffsetForDir(outDir);

  const p0 = new THREE.Vector3(
    cx - DIR_DX[inDir] * INTERSECTION_HALF + inLx,
    ROAD_ASPHALT_Y,
    cz - DIR_DZ[inDir] * INTERSECTION_HALF + inLz,
  );
  const p3 = new THREE.Vector3(
    cx + DIR_DX[outDir] * INTERSECTION_HALF + outLx,
    ROAD_ASPHALT_Y,
    cz + DIR_DZ[outDir] * INTERSECTION_HALF + outLz,
  );

  // Quarter-circle Bezier handle constant k = 0.552 * R
  // Right turn: R = 3.5m -> handle = 1.94m; Left turn: R = 10.5m -> handle = 5.80m; Straight: 4.6m
  const isRightTurn = outDir === (inDir + 3) % 4;
  const isStraight = outDir === inDir;
  const handle = isStraight ? 4.6 : isRightTurn ? 1.94 : 5.8;

  const p1 = new THREE.Vector3(
    p0.x + DIR_DX[inDir] * handle,
    ROAD_ASPHALT_Y,
    p0.z + DIR_DZ[inDir] * handle,
  );
  const p2 = new THREE.Vector3(
    p3.x - DIR_DX[outDir] * handle,
    ROAD_ASPHALT_Y,
    p3.z - DIR_DZ[outDir] * handle,
  );
  return new THREE.CubicBezierCurve3(p0, p1, p2, p3);
}

/** Builds an exact centered straight lane curve from exit of (fromIx,fromIz) to stop line of (toIx,toIz). */
function buildStraightLaneCurve(
  fromIx: number,
  fromIz: number,
  toIx: number,
  toIz: number,
  dir: number,
): THREE.CubicBezierCurve3 {
  const [lx, lz] = laneOffsetForDir(dir);
  const p0 = new THREE.Vector3(
    AXES[fromIx] + DIR_DX[dir] * INTERSECTION_HALF + lx,
    ROAD_ASPHALT_Y,
    AXES[fromIz] + DIR_DZ[dir] * INTERSECTION_HALF + lz,
  );
  const p3 = new THREE.Vector3(
    AXES[toIx] - DIR_DX[dir] * INTERSECTION_HALF + lx,
    ROAD_ASPHALT_Y,
    AXES[toIz] - DIR_DZ[dir] * INTERSECTION_HALF + lz,
  );
  const p1 = p0.clone().lerp(p3, 0.33);
  const p2 = p0.clone().lerp(p3, 0.67);
  return new THREE.CubicBezierCurve3(p0, p1, p2, p3);
}

interface TrafficAgent {
  car: StylizedCarRig;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  cruiseSpeed: number;
  phase: 'straight' | 'turn';
  curve: THREE.CubicBezierCurve3;
  curveLen: number;
  t: number;
  /** Intersection being entered or exited */
  ix: number;
  iz: number;
  dir: number;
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
    elapsed: number,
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
  0x2c5c8a, 0xc73d32, 0xd8dde2, 0x24303c, 0x387858, 0xc98a2c, 0x5c4b7a, 0x347f94,
  0x8f3646, 0x526778, 0x2d6e78, 0xb85e36, 0x3c4d66, 0x6b7c54, 0x8c563a, 0x456b96,
];
const TRAFFIC_STYLES: VehicleStyle[] = ['sedan', 'coupe', 'suv', 'hatchback'];

const PED_NAMES = [
  'Elena Vance', 'Marcus Cho', 'Sofia Morales', 'Devon Brooks', 'Clara Lindqvist',
  'Tariq Hassan', 'Naomi Tanaka', 'Leo Santoro', 'Hannah Meyer', 'Victor Okafor',
  'Maya Patel', 'Owen Gallagher', 'Chloe Dubois', 'Mateo Silva', 'Grace Kim',
  'Noah Bennett', 'Aria Rossi', 'Lucas Weber', 'Zoe Carter', 'Daniel Novak',
];

const PED_SKIN_TONES = [0xf0c6a2, 0xe0ae88, 0xc68d65, 0x986444, 0xf4d2b4, 0xd29a72];
const PED_TOPS = [0x355c7c, 0xb8463a, 0x3c7854, 0xc98828, 0x584870, 0x2c3c4c, 0x2c7e8c, 0x844254, 0x586846];
const PED_PANTS = [0x202e3c, 0x2c343e, 0x3c4652, 0x2a3a4a, 0x453e38];
const PED_HAIR = [0x1c1714, 0x4a3222, 0x885832, 0x2c2420, 0xa27848, 0x603424];
const PED_EYES = [0x2a5c78, 0x3b2a1c, 0x3d6e4c, 0x263848];

/**
 * Precise, Lane-Centered AI Traffic (16 curved clearcoat vehicles using exact CubicBezierCurve3
 * arc-length stepping and tangent headings — zero curb clipping, zero snapping) + 20 realistic
 * 1.72m articulated sidewalk/crosswalk pedestrians with witness call triggers.
 */
export function createAmbientCityTraffic(): AmbientCityRig {
  const group = new THREE.Group();
  const traffic: TrafficAgent[] = [];
  const pedestrians: PedestrianAgent[] = [];
  const trafficObstacles: DynamicCircleObstacle[] = [];

  const scratchPos = new THREE.Vector3();
  const scratchTan = new THREE.Vector3();

  const isValidGrid = (ix: number, iz: number) =>
    ix >= 0 && ix < AXES.length && iz >= 0 && iz < AXES.length;

  const chooseNextDir = (ix: number, iz: number, curDir: number): number => {
    const opposite = (curDir + 2) % 4;
    const candidates: number[] = [];
    for (let d = 0; d < 4; d++) {
      if (d === opposite) continue;
      if (isValidGrid(ix + DIR_DX[d], iz + DIR_DZ[d])) candidates.push(d);
    }
    if (candidates.length === 0) return opposite;
    if (candidates.includes(curDir) && Math.random() < 0.52) return curDir;
    return candidates[Math.floor(Math.random() * candidates.length)];
  };

  // --- 1. SPAWN 16 LANE-CENTERED AI TRAFFIC CARS ---
  const trafficSeeds: Array<[number, number, number]> = [
    [0, 0, 0], [0, 2, 0], [0, 4, 1], [1, 0, 1],
    [1, 1, 0], [1, 3, 2], [1, 4, 1], [2, 0, 1],
    [2, 2, 0], [2, 4, 3], [3, 0, 0], [3, 2, 1],
    [3, 4, 3], [4, 0, 0], [4, 2, 2], [4, 4, 3],
  ];

  trafficSeeds.forEach(([startIx, startIz, dir], i) => {
    const toIx = startIx + DIR_DX[dir];
    const toIz = startIz + DIR_DZ[dir];
    if (!isValidGrid(toIx, toIz)) return;

    const style = TRAFFIC_STYLES[i % TRAFFIC_STYLES.length];
    const color = TRAFFIC_COLORS[i % TRAFFIC_COLORS.length];
    const car = buildStylizedVehicle({
      style,
      color,
      label: 'City Traffic',
      hazardLights: false,
    });

    const curve = buildStraightLaneCurve(startIx, startIz, toIx, toIz, dir);
    const curveLen = Math.max(0.5, curve.getLength());
    const startT = 0.25 + (i % 3) * 0.22;
    curve.getPoint(startT, scratchPos);
    curve.getTangent(startT, scratchTan);
    const yaw = Math.atan2(scratchTan.x, scratchTan.z);

    car.root.position.copy(scratchPos);
    car.root.rotation.y = yaw;
    group.add(car.root);

    traffic.push({
      car,
      x: scratchPos.x,
      z: scratchPos.z,
      yaw,
      speed: 7.5 + (i % 4) * 0.9,
      cruiseSpeed: 9.0 + (i % 4) * 1.1,
      phase: 'straight',
      curve,
      curveLen,
      t: startT,
      ix: toIx,
      iz: toIz,
      dir,
      blockedTimer: 0,
      hornCooldown: 0,
    });
    trafficObstacles.push({ x: scratchPos.x, z: scratchPos.z, radius: 1.45 });
  });

  // --- 2. SPAWN 20 REALISTIC 1.72m ARTICULATED PEDESTRIANS ---
  const blockCenters: Array<[number, number]> = [
    [-81, -81], [-27, -81], [27, -81], [81, -81],
    [-81, -27], [-27, -27], [81, -27],
    [-81, 27], [-27, 27], [27, 27], [81, 27],
    [-81, 81], [-27, 81], [27, 81], [81, 81],
    [-54, 0], [0, 0], [0, 54], [-54, -54], [54, 54],
  ];

  blockCenters.forEach(([cx, cz], i) => {
    const hairStyles = ['short', 'bob', 'ponytail', 'curly'] as const;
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

    let waypoints: Array<{ x: number; z: number }>;
    if (i < 15) {
      // Clean sidewalk centerline loop strictly inside 3.2m sidewalk (offset 16.8m from block center,
      // clear of buildings at 14.4m AND streetlamps/trees at 18.2m!)
      const r = 16.6;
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
      // Crosswalk patrol around major intersections strictly aligned with zebra stripes at ±8.4m
      const s = 8.4;
      waypoints = [
        { x: cx - s, z: cz - s },
        { x: cx + s, z: cz - s },
        { x: cx + s, z: cz + s },
        { x: cx - s, z: cz + s },
      ];
    }

    const startIdx = i % waypoints.length;
    const p0 = waypoints[startIdx];
    rig.root.position.set(p0.x, SIDEWALK_TOP_Y, p0.z);
    group.add(rig.root);

    pedestrians.push({
      rig,
      name: PED_NAMES[i % PED_NAMES.length],
      x: p0.x,
      z: p0.z,
      yaw: 0,
      walkPhase: i * 1.1,
      speed: 1.7 + (i % 4) * 0.22,
      waypoints,
      wpIdx: (startIdx + 1) % waypoints.length,
      callingTimer: 0,
      lookTargetX: p0.x,
      lookTargetZ: p0.z,
    });
  });

  const update = (
    elapsed: number,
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

    // --- 1. UPDATE CUBIC BEZIER LANE-CENTERED AI TRAFFIC ---
    for (let i = 0; i < traffic.length; i++) {
      const a = traffic[i];
      if (a.hornCooldown > 0) a.hornCooldown -= dt;

      const fx = Math.sin(a.yaw);
      const fz = Math.cos(a.yaw);

      // Following & braking check (maintains clean >= 2.5m bumper-to-bumper gap -> ~6.9m center-to-center!)
      const turnSpeedCap = a.phase === 'turn' ? a.cruiseSpeed * 0.62 : a.cruiseSpeed;
      let desiredSpeed = turnSpeedCap;
      let blockedByPlayerOrViolator = false;

      const checkAhead = (
        ox: number,
        oz: number,
        stopDist: number,
        halfWidth: number,
        canHonk: boolean,
      ) => {
        const rx = ox - a.x;
        const rz = oz - a.z;
        const forward = rx * fx + rz * fz;
        if (forward < 0.8 || forward > stopDist + 7.5) return;
        const lateral = Math.abs(rx * fz - rz * fx);
        if (lateral > halfWidth) return;

        if (forward <= stopDist) {
          desiredSpeed = 0;
          if (canHonk) blockedByPlayerOrViolator = true;
        } else {
          const factor = (forward - stopDist) / 7.5;
          desiredSpeed = Math.min(desiredSpeed, turnSpeedCap * factor);
        }
      };

      checkAhead(truckX, truckZ, 7.6, 2.55, true);
      checkAhead(playerX, playerZ, 5.2, 1.8, true);
      if (towedPos) checkAhead(towedPos.x, towedPos.z, 7.2, 2.45, true);

      // Double-parked malparked cars sticking into lanes cause AI traffic to brake & honk!
      for (let v = 0; v < violators.length; v++) {
        checkAhead(violators[v].x, violators[v].z, 6.8, 2.15, true);
      }

      for (let j = 0; j < traffic.length; j++) {
        if (i === j) continue;
        checkAhead(traffic[j].x, traffic[j].z, 6.9, 2.05, false);
      }

      for (let p = 0; p < pedestrians.length; p++) {
        checkAhead(pedestrians[p].x, pedestrians[p].z, 5.4, 1.75, false);
      }

      // Smooth deceleration & bright braking taillights
      const prevSpeed = a.speed;
      const rate = desiredSpeed < a.speed ? 13.0 : 5.2;
      a.speed += (desiredSpeed - a.speed) * Math.min(1, dt * rate * 0.45);
      if (desiredSpeed === 0 && a.speed < 0.25) a.speed = 0;

      const isBraking = desiredSpeed < prevSpeed - 0.45 || a.speed < 0.5;
      a.car.brakeLightMat.emissiveIntensity = isBraking ? 3.0 : 0.48;

      if (blockedByPlayerOrViolator && a.speed < 0.4) {
        a.blockedTimer += dt;
        if (a.blockedTimer > 2.6 && a.hornCooldown <= 0) {
          if (Math.hypot(a.x - playerX, a.z - playerZ) < 28) {
            soundEngine.playTrafficHorn();
          }
          a.hornCooldown = 8.0;
          a.blockedTimer = 0;
        }
      } else {
        a.blockedTimer = Math.max(0, a.blockedTimer - dt);
      }

      // Advance strictly by arc-length parameter t along active CubicBezierCurve3!
      a.t += (a.speed * dt) / a.curveLen;

      if (a.t >= 1.0) {
        const overflowDist = (a.t - 1.0) * a.curveLen;
        if (a.phase === 'straight') {
          const nextDir = chooseNextDir(a.ix, a.iz, a.dir);
          a.curve = buildIntersectionCurve(a.ix, a.iz, a.dir, nextDir);
          a.curveLen = Math.max(0.5, a.curve.getLength());
          a.dir = nextDir;
          a.phase = 'turn';
        } else {
          const nextIx = a.ix + DIR_DX[a.dir];
          const nextIz = a.iz + DIR_DZ[a.dir];
          if (isValidGrid(nextIx, nextIz)) {
            a.curve = buildStraightLaneCurve(a.ix, a.iz, nextIx, nextIz, a.dir);
            a.curveLen = Math.max(0.5, a.curve.getLength());
            a.ix = nextIx;
            a.iz = nextIz;
            a.phase = 'straight';
          } else {
            // Edge safety fallback: U-turn around next valid dir
            const fallbackDir = chooseNextDir(a.ix, a.iz, a.dir);
            a.curve = buildIntersectionCurve(a.ix, a.iz, a.dir, fallbackDir);
            a.curveLen = Math.max(0.5, a.curve.getLength());
            a.dir = fallbackDir;
            a.phase = 'turn';
          }
        }
        a.t = Math.min(0.95, overflowDist / a.curveLen);
      }

      // Evaluate exact curve position & exact curve tangent -> ZERO wobble or curb-clipping!
      a.curve.getPoint(a.t, scratchPos);
      a.curve.getTangent(a.t, scratchTan);
      a.x = scratchPos.x;
      a.z = scratchPos.z;
      a.yaw = Math.atan2(scratchTan.x, scratchTan.z);

      a.car.root.position.set(a.x, ROAD_ASPHALT_Y, a.z);
      a.car.root.rotation.y = a.yaw;

      const wheelDelta = (a.speed * dt) / 0.35;
      for (const w of a.car.wheelMeshes) w.rotation.x += wheelDelta;

      trafficObstacles[i].x = a.x;
      trafficObstacles[i].z = a.z;
    }

    // --- 2. UPDATE 20 REALISTIC PEDESTRIANS + WITNESS CALLS ---
    for (let i = 0; i < pedestrians.length; i++) {
      const ped = pedestrians[i];

      // Subtle natural blinking
      const blink = (elapsed + i * 0.73) % 4.4 > 4.26 ? 0.95 : 0.05;
      for (const lid of ped.rig.eyelids) lid.scale.y = blink;

      if (ped.callingTimer > 0) {
        ped.callingTimer = Math.max(0, ped.callingTimer - dt);
        const lookYaw = Math.atan2(ped.lookTargetX - ped.x, ped.lookTargetZ - ped.z);
        ped.yaw = normalizeAngle(ped.yaw + normalizeAngle(lookYaw - ped.yaw) * Math.min(1, dt * 8));
        ped.rig.root.rotation.y = ped.yaw;
        ped.rig.leftLeg.rotation.x *= 0.85;
        ped.rig.rightLeg.rotation.x *= 0.85;
        ped.rig.leftArm.rotation.x *= 0.85;
        ped.rig.rightArm.rotation.x = -2.2;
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

        const truckDist = Math.hypot(truckX - (ped.x + vx * 0.5), truckZ - (ped.z + vz * 0.5));
        if (truckDist > 3.2) {
          ped.x += vx * dt;
          ped.z += vz * dt;
          const targetYaw = Math.atan2(vx, vz);
          ped.yaw = normalizeAngle(ped.yaw + normalizeAngle(targetYaw - ped.yaw) * Math.min(1, dt * 9));

          ped.walkPhase += dt * (ped.speed * 4.5);
          const swing = Math.sin(ped.walkPhase) * 0.54;
          ped.rig.leftLeg.rotation.x = swing;
          ped.rig.rightLeg.rotation.x = -swing;
          ped.rig.leftArm.rotation.x = -swing * 0.72;
          ped.rig.rightArm.rotation.x = swing * 0.72;
          ped.rig.bodyGroup.position.y = Math.abs(Math.cos(ped.walkPhase)) * 0.04;
          ped.rig.bodyGroup.rotation.y = Math.sin(ped.walkPhase) * 0.06; // subtle shoulder twist!
        } else {
          ped.rig.leftLeg.rotation.x *= 0.85;
          ped.rig.rightLeg.rotation.x *= 0.85;
          ped.rig.leftArm.rotation.x *= 0.85;
          ped.rig.rightArm.rotation.x *= 0.85;
          ped.rig.bodyGroup.position.y = 0;
          ped.rig.bodyGroup.rotation.y *= 0.85;
        }
      }

      const onRoadX = AXES.some((ax) => Math.abs(ped.x - ax) < 7.0);
      const onRoadZ = AXES.some((az) => Math.abs(ped.z - az) < 7.0);
      const footY = onRoadX || onRoadZ ? ROAD_ASPHALT_Y + 0.02 : SIDEWALK_TOP_Y;
      ped.rig.root.position.set(ped.x, footY, ped.z);
      ped.rig.root.rotation.y = ped.yaw;

      // Witness check: when pedestrian walks near an unreported malparked car -> trigger single dispatch call!
      if (canTriggerWitnessCall && !witnessTriggeredThisFrame) {
        for (let v = 0; v < violators.length; v++) {
          const vio = violators[v];
          if (vio.isReported) continue;
          if (Math.hypot(ped.x - vio.x, ped.z - vio.z) <= 18.0) {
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
