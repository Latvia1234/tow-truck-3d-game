/**
 * Unified lightweight 2D spatial-hash collision system for Hookline 3D.
 * Supports static AABBs (buildings, split office walls, fences, counters),
 * static cylinder/circle obstacles (lamp posts, trees, hydrants, bollards,
 * benches, trash cans, signs, parked cars), and dynamic obstacles (traffic,
 * violators, tow truck). Provides smooth sliding collision response with zero
 * wall-snagging or pass-through.
 */

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  tag?: string;
  enabled: boolean;
}

export interface CircleCollider {
  x: number;
  z: number;
  radius: number;
}

export interface DynamicCircleObstacle {
  x: number;
  z: number;
  radius: number;
}

export interface CollisionResult {
  x: number;
  z: number;
  collided: boolean;
  normalX: number;
  normalZ: number;
  maxPenetration: number;
}

const CELL_SIZE = 16;

export class SpatialCollisionWorld {
  private readonly boxes: BoxCollider[] = [];
  private readonly circles: CircleCollider[] = [];
  private readonly boxGrid = new Map<number, number[]>();
  private readonly circleGrid = new Map<number, number[]>();
  private readonly seenBoxMarks: Uint32Array[] = [];
  private stamp = 1;
  private boxStamp = new Uint32Array(256);
  private circleStamp = new Uint32Array(512);

  private hashCell(cx: number, cz: number): number {
    return ((cx + 512) << 11) ^ (cz + 512);
  }

  public addBox(
    cx: number,
    cz: number,
    width: number,
    depth: number,
    pad = 0.08,
    tag?: string,
  ): void {
    const minX = cx - width * 0.5 - pad;
    const maxX = cx + width * 0.5 + pad;
    const minZ = cz - depth * 0.5 - pad;
    const maxZ = cz + depth * 0.5 + pad;
    const idx = this.boxes.length;
    this.boxes.push({ minX, maxX, minZ, maxZ, tag, enabled: true });

    if (idx >= this.boxStamp.length) {
      this.boxStamp = new Uint32Array(this.boxStamp.length * 2);
    }

    const cMinX = Math.floor(minX / CELL_SIZE);
    const cMaxX = Math.floor(maxX / CELL_SIZE);
    const cMinZ = Math.floor(minZ / CELL_SIZE);
    const cMaxZ = Math.floor(maxZ / CELL_SIZE);
    for (let x = cMinX; x <= cMaxX; x++) {
      for (let z = cMinZ; z <= cMaxZ; z++) {
        const key = this.hashCell(x, z);
        let bucket = this.boxGrid.get(key);
        if (!bucket) {
          bucket = [];
          this.boxGrid.set(key, bucket);
        }
        bucket.push(idx);
      }
    }
  }

  public setBoxEnabled(tag: string, enabled: boolean): void {
    for (let i = 0; i < this.boxes.length; i++) {
      if (this.boxes[i].tag === tag) {
        this.boxes[i].enabled = enabled;
      }
    }
  }

  public addCircle(x: number, z: number, radius: number): void {
    const idx = this.circles.length;
    this.circles.push({ x, z, radius });

    if (idx >= this.circleStamp.length) {
      this.circleStamp = new Uint32Array(this.circleStamp.length * 2);
    }

    const cMinX = Math.floor((x - radius) / CELL_SIZE);
    const cMaxX = Math.floor((x + radius) / CELL_SIZE);
    const cMinZ = Math.floor((z - radius) / CELL_SIZE);
    const cMaxZ = Math.floor((z + radius) / CELL_SIZE);
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const key = this.hashCell(cx, cz);
        let bucket = this.circleGrid.get(key);
        if (!bucket) {
          bucket = [];
          this.circleGrid.set(key, bucket);
        }
        bucket.push(idx);
      }
    }
  }

  public getStats(): { boxes: number; circles: number } {
    return { boxes: this.boxes.length, circles: this.circles.length };
  }

  /**
   * Resolves a moving circle (player, tow truck, towed car, or pedestrian) against
   * all nearby static boxes, static cylinders, optional dynamic circles, and world bounds.
   * Performs 2 solver passes so corners and tight doorways resolve smoothly with sliding.
   */
  public resolveCircle(
    x: number,
    z: number,
    radius: number,
    worldLimit: number,
    dynamicObstacles?: DynamicCircleObstacle[],
  ): CollisionResult {
    let nx = Math.max(-worldLimit, Math.min(worldLimit, x));
    let nz = Math.max(-worldLimit, Math.min(worldLimit, z));
    let collided = nx !== x || nz !== z;
    let accumNormalX = nx !== x ? Math.sign(nx - x) : 0;
    let accumNormalZ = nz !== z ? Math.sign(nz - z) : 0;
    let maxPenetration = collided ? Math.hypot(nx - x, nz - z) : 0;

    for (let pass = 0; pass < 2; pass++) {
      const s = ++this.stamp;
      if (s > 0x7ffffff0) {
        this.boxStamp.fill(0);
        this.circleStamp.fill(0);
        this.stamp = 1;
      }

      const cMinX = Math.floor((nx - radius - 0.5) / CELL_SIZE);
      const cMaxX = Math.floor((nx + radius + 0.5) / CELL_SIZE);
      const cMinZ = Math.floor((nz - radius - 0.5) / CELL_SIZE);
      const cMaxZ = Math.floor((nz + radius + 0.5) / CELL_SIZE);

      // 1. Static AABB boxes
      for (let cx = cMinX; cx <= cMaxX; cx++) {
        for (let cz = cMinZ; cz <= cMaxZ; cz++) {
          const bucket = this.boxGrid.get(this.hashCell(cx, cz));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const bi = bucket[i];
            if (this.boxStamp[bi] === s) continue;
            this.boxStamp[bi] = s;

            const b = this.boxes[bi];
            if (!b.enabled) continue;
            const closestX = Math.max(b.minX, Math.min(nx, b.maxX));
            const closestZ = Math.max(b.minZ, Math.min(nz, b.maxZ));
            const dx = nx - closestX;
            const dz = nz - closestZ;
            const distSq = dx * dx + dz * dz;

            if (distSq < radius * radius) {
              collided = true;
              if (distSq > 1e-6) {
                const dist = Math.sqrt(distSq);
                const push = radius - dist;
                const px = dx / dist;
                const pz = dz / dist;
                nx += px * push;
                nz += pz * push;
                accumNormalX += px;
                accumNormalZ += pz;
                if (push > maxPenetration) maxPenetration = push;
              } else {
                const penLeft = Math.abs(nx - b.minX);
                const penRight = Math.abs(b.maxX - nx);
                const penTop = Math.abs(nz - b.minZ);
                const penBottom = Math.abs(b.maxZ - nz);
                const minPen = Math.min(penLeft, penRight, penTop, penBottom);
                if (minPen === penLeft) {
                  nx = b.minX - radius;
                  accumNormalX -= 1;
                } else if (minPen === penRight) {
                  nx = b.maxX + radius;
                  accumNormalX += 1;
                } else if (minPen === penTop) {
                  nz = b.minZ - radius;
                  accumNormalZ -= 1;
                } else {
                  nz = b.maxZ + radius;
                  accumNormalZ += 1;
                }
                if (minPen + radius > maxPenetration) maxPenetration = minPen + radius;
              }
            }
          }
        }
      }

      // 2. Static Cylinder / Circle props (lamp posts, trees, hydrants, bollards, parked cars)
      for (let cx = cMinX; cx <= cMaxX; cx++) {
        for (let cz = cMinZ; cz <= cMaxZ; cz++) {
          const bucket = this.circleGrid.get(this.hashCell(cx, cz));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const ci = bucket[i];
            if (this.circleStamp[ci] === s) continue;
            this.circleStamp[ci] = s;

            const c = this.circles[ci];
            const dx = nx - c.x;
            const dz = nz - c.z;
            const minDist = radius + c.radius;
            const distSq = dx * dx + dz * dz;
            if (distSq < minDist * minDist && distSq > 1e-6) {
              collided = true;
              const dist = Math.sqrt(distSq);
              const push = minDist - dist;
              const px = dx / dist;
              const pz = dz / dist;
              nx += px * push;
              nz += pz * push;
              accumNormalX += px;
              accumNormalZ += pz;
              if (push > maxPenetration) maxPenetration = push;
            }
          }
        }
      }

      // 3. Optional dynamic obstacles (AI traffic, parked violators, tow truck)
      if (dynamicObstacles) {
        for (let i = 0; i < dynamicObstacles.length; i++) {
          const d = dynamicObstacles[i];
          const dx = nx - d.x;
          const dz = nz - d.z;
          const minDist = radius + d.radius;
          const distSq = dx * dx + dz * dz;
          if (distSq < minDist * minDist && distSq > 1e-6) {
            collided = true;
            const dist = Math.sqrt(distSq);
            const push = minDist - dist;
            const px = dx / dist;
            const pz = dz / dist;
            nx += px * push;
            nz += pz * push;
            accumNormalX += px;
            accumNormalZ += pz;
            if (push > maxPenetration) maxPenetration = push;
          }
        }
      }

      nx = Math.max(-worldLimit, Math.min(worldLimit, nx));
      nz = Math.max(-worldLimit, Math.min(worldLimit, nz));
    }

    const nLen = Math.hypot(accumNormalX, accumNormalZ);
    if (nLen > 1e-5) {
      accumNormalX /= nLen;
      accumNormalZ /= nLen;
    }

    // Keep unused array reference silent
    void this.seenBoxMarks;

    return {
      x: nx,
      z: nz,
      collided,
      normalX: accumNormalX,
      normalZ: accumNormalZ,
      maxPenetration,
    };
  }
}
