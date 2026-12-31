import { CITY_ROAD_AXES } from '../scene/openCityBuilder';
import type { RoutePoint } from '../types/game';

const ROAD_AXES = CITY_ROAD_AXES; // [-108, -54, 0, 54, 108]

interface GraphNode {
  id: number;
  x: number;
  z: number;
}

const INTERSECTIONS: GraphNode[] = [];
let nextId = 0;
for (const x of ROAD_AXES) {
  for (const z of ROAD_AXES) {
    INTERSECTIONS.push({ id: nextId++, x, z });
  }
}

function nearestAxis(val: number): number {
  let best: number = ROAD_AXES[0];
  let bestDist = Math.abs(val - best);
  for (let i = 1; i < ROAD_AXES.length; i++) {
    const d = Math.abs(val - ROAD_AXES[i]);
    if (d < bestDist) {
      bestDist = d;
      best = ROAD_AXES[i];
    }
  }
  return best;
}

function projectOntoRoad(x: number, z: number): RoutePoint {
  const minAx = ROAD_AXES[0];
  const maxAx = ROAD_AXES[ROAD_AXES.length - 1];
  const clampedX = Math.max(minAx, Math.min(maxAx, x));
  const clampedZ = Math.max(minAx, Math.min(maxAx, z));
  const ax = nearestAxis(clampedX);
  const az = nearestAxis(clampedZ);

  return Math.abs(clampedX - ax) <= Math.abs(clampedZ - az)
    ? { x: ax, z: clampedZ }
    : { x: clampedX, z: az };
}

function sameAxis(a: RoutePoint, b: RoutePoint): boolean {
  const sameX = Math.abs(a.x - b.x) < 1.2 && ROAD_AXES.some((ax) => Math.abs(a.x - ax) < 1.2);
  const sameZ = Math.abs(a.z - b.z) < 1.2 && ROAD_AXES.some((az) => Math.abs(a.z - az) < 1.2);
  return sameX || sameZ;
}

export function computeCityRoute(
  startX: number,
  startZ: number,
  goalX: number,
  goalZ: number,
  isImpoundDestination = false,
): RoutePoint[] {
  const directDist = Math.hypot(goalX - startX, goalZ - startZ);
  if (directDist < 14) {
    return [
      { x: startX, z: startZ },
      { x: goalX, z: goalZ },
    ];
  }

  // Guide cleanly through Car Dump south gantry entrance (19.0, 0) -> (19.0, -8.0) -> Drop-Off Bay
  const routeGoalX = isImpoundDestination ? 19.0 : goalX;
  const routeGoalZ = isImpoundDestination ? 0 : goalZ;

  const startRoad = projectOntoRoad(startX, startZ);
  const goalRoad = projectOntoRoad(routeGoalX, routeGoalZ);

  if (sameAxis(startRoad, goalRoad)) {
    const pts: RoutePoint[] = [{ x: startX, z: startZ }, startRoad, goalRoad];
    if (isImpoundDestination) pts.push({ x: 19.0, z: -8.0 }, { x: goalX, z: goalZ });
    else pts.push({ x: goalX, z: goalZ });
    return compactRoute(pts);
  }

  const nodes: RoutePoint[] = [...INTERSECTIONS, startRoad, goalRoad];
  const startIdx = INTERSECTIONS.length;
  const goalIdx = INTERSECTIONS.length + 1;
  const count = nodes.length;

  const dist = new Float64Array(count).fill(Infinity);
  const prev = new Int32Array(count).fill(-1);
  const visited = new Uint8Array(count);
  dist[startIdx] = 0;

  for (let step = 0; step < count; step++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < count; i++) {
      if (!visited[i] && dist[i] < best) {
        best = dist[i];
        u = i;
      }
    }
    if (u === -1 || u === goalIdx) break;
    visited[u] = 1;

    for (let v = 0; v < count; v++) {
      if (visited[v] || u === v) continue;
      if (!sameAxis(nodes[u], nodes[v])) continue;
      const w = Math.hypot(nodes[v].x - nodes[u].x, nodes[v].z - nodes[u].z);
      if (dist[u] + w < dist[v]) {
        dist[v] = dist[u] + w;
        prev[v] = u;
      }
    }
  }

  const path: RoutePoint[] = [];
  let cur = goalIdx;
  while (cur !== -1) {
    path.push({ x: nodes[cur].x, z: nodes[cur].z });
    cur = prev[cur];
  }
  path.reverse();

  const full: RoutePoint[] = [{ x: startX, z: startZ }, ...path];
  if (isImpoundDestination) full.push({ x: 19.0, z: -8.0 }, { x: goalX, z: goalZ });
  else full.push({ x: goalX, z: goalZ });
  return compactRoute(full);
}

function compactRoute(points: RoutePoint[]): RoutePoint[] {
  const out: RoutePoint[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 1.4) out.push(p);
  }
  return out;
}
