import type { RoutePoint } from '../types/game';

const ROAD_AXES = [-46, 0, 46];

interface GraphNode {
  id: number;
  x: number;
  z: number;
}

// 9 canonical road intersections of the 3x3 Suncrest street grid
const INTERSECTIONS: GraphNode[] = [];
let nextId = 0;
for (const x of ROAD_AXES) {
  for (const z of ROAD_AXES) {
    INTERSECTIONS.push({ id: nextId++, x, z });
  }
}

function nearestAxis(val: number): number {
  let best = ROAD_AXES[0];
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

/** Projects any world position cleanly onto the closest point on the 3x3 road network. */
function projectOntoRoad(x: number, z: number): RoutePoint {
  const clampedX = Math.max(-46, Math.min(46, x));
  const clampedZ = Math.max(-46, Math.min(46, z));
  const ax = nearestAxis(clampedX);
  const az = nearestAxis(clampedZ);

  const distToNS = Math.abs(clampedX - ax);
  const distToEW = Math.abs(clampedZ - az);

  if (distToNS <= distToEW) {
    return { x: ax, z: clampedZ };
  }
  return { x: clampedX, z: az };
}

function sameAxis(a: RoutePoint, b: RoutePoint): boolean {
  const sameX = Math.abs(a.x - b.x) < 1.2 && ROAD_AXES.some((ax) => Math.abs(a.x - ax) < 1.2);
  const sameZ = Math.abs(a.z - b.z) < 1.2 && ROAD_AXES.some((az) => Math.abs(a.z - az) < 1.2);
  return sameX || sameZ;
}

/**
 * Computes a clean street-following GPS polyline along Suncrest's 3x3 avenues
 * from `(startX, startZ)` to `(goalX, goalZ)`. Uses exact Dijkstra over the
 * 9-intersection + projected start/goal graph (< 0.02 ms per query).
 */
export function computeCityRoute(
  startX: number,
  startZ: number,
  goalX: number,
  goalZ: number,
  isImpoundDestination = false,
): RoutePoint[] {
  const directDist = Math.hypot(goalX - startX, goalZ - startZ);
  if (directDist < 12) {
    return [
      { x: startX, z: startZ },
      { x: goalX, z: goalZ },
    ];
  }

  // If routing into the Car Dump Drop-Off Bay, guide cleanly through the South Gantry Entrance (17.5, 0)
  const routeGoalX = isImpoundDestination ? 17.5 : goalX;
  const routeGoalZ = isImpoundDestination ? 0 : goalZ;

  const startRoad = projectOntoRoad(startX, startZ);
  const goalRoad = projectOntoRoad(routeGoalX, routeGoalZ);

  if (sameAxis(startRoad, goalRoad)) {
    const pts: RoutePoint[] = [{ x: startX, z: startZ }, startRoad, goalRoad];
    if (isImpoundDestination) {
      pts.push({ x: 17.5, z: -7.5 }, { x: goalX, z: goalZ });
    } else {
      pts.push({ x: goalX, z: goalZ });
    }
    return compactRoute(pts);
  }

  // Build small 11-node adjacency graph (9 intersections + startRoad + goalRoad)
  const nodes: RoutePoint[] = [...INTERSECTIONS, startRoad, goalRoad];
  const startIdx = 9;
  const goalIdx = 10;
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
  if (isImpoundDestination) {
    full.push({ x: 17.5, z: -7.5 }, { x: goalX, z: goalZ });
  } else {
    full.push({ x: goalX, z: goalZ });
  }
  return compactRoute(full);
}

function compactRoute(points: RoutePoint[]): RoutePoint[] {
  const out: RoutePoint[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 1.2) {
      out.push(p);
    }
  }
  return out;
}
