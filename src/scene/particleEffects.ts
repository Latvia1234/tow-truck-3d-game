import * as THREE from 'three';

const PARTICLE_POOL_SIZE = 72;

interface ParticleSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  startScale: number;
  endScale: number;
  color: THREE.Color;
}

export interface ParticleEffectsRig {
  mesh: THREE.InstancedMesh;
  emitDust: (x: number, y: number, z: number, vx: number, vy: number, vz: number, scale?: number) => void;
  emitBurst: (x: number, y: number, z: number, colorHex: number, count?: number) => void;
  update: (dt: number) => void;
}

/**
 * Single-draw-call InstancedMesh particle pool for stylized Zelda-like tire dust,
 * walking puffs, tow-hook spark bursts, and Car Dump deposit celebrations.
 * Zero per-frame heap allocations.
 */
export function createParticleEffects(): ParticleEffectsRig {
  const geo = new THREE.IcosahedronGeometry(0.32, 1);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
    metalness: 0.0,
    transparent: true,
    opacity: 0.78,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, PARTICLE_POOL_SIZE);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;

  const dummy = new THREE.Object3D();
  const zeroColor = new THREE.Color(0xebe0c8);

  const pool: ParticleSlot[] = [];
  for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
    pool.push({
      active: false,
      age: 0,
      life: 0.5,
      x: 0,
      y: -100,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      startScale: 0.4,
      endScale: 1.2,
      color: zeroColor.clone(),
    });
    dummy.position.set(0, -100, 0);
    dummy.scale.setScalar(0.0001);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, zeroColor);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  let cursor = 0;
  let dirtyColors = false;

  const allocSlot = (): ParticleSlot => {
    const slot = pool[cursor];
    cursor = (cursor + 1) % PARTICLE_POOL_SIZE;
    return slot;
  };

  const emitDust = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    scale = 0.65,
  ) => {
    const p = allocSlot();
    p.active = true;
    p.age = 0;
    p.life = 0.45 + Math.random() * 0.28;
    p.x = x + (Math.random() - 0.5) * 0.35;
    p.y = y;
    p.z = z + (Math.random() - 0.5) * 0.35;
    p.vx = vx + (Math.random() - 0.5) * 1.1;
    p.vy = vy + 0.6 + Math.random() * 0.7;
    p.vz = vz + (Math.random() - 0.5) * 1.1;
    p.startScale = scale * 0.55;
    p.endScale = scale * 1.45;
    p.color.setHex(0xede2cc);
    dirtyColors = true;
  };

  const emitBurst = (x: number, y: number, z: number, colorHex: number, count = 14) => {
    for (let i = 0; i < count; i++) {
      const p = allocSlot();
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 2.4 + Math.random() * 3.6;
      p.active = true;
      p.age = 0;
      p.life = 0.42 + Math.random() * 0.32;
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = Math.cos(ang) * spd;
      p.vy = 2.2 + Math.random() * 3.0;
      p.vz = Math.sin(ang) * spd;
      p.startScale = 0.55;
      p.endScale = 0.08;
      p.color.setHex(colorHex);
    }
    dirtyColors = true;
  };

  const update = (dt: number) => {
    let anyDirty = false;
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const p = pool[i];
      if (!p.active) continue;
      anyDirty = true;

      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        dummy.position.set(0, -100, 0);
        dummy.scale.setScalar(0.0001);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        continue;
      }

      const t = p.age / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 1 - Math.min(1, dt * 3.2);
      p.vz *= 1 - Math.min(1, dt * 3.2);
      p.vy -= 3.2 * dt;

      const scale = p.startScale + (p.endScale - p.startScale) * t;
      const fade = Math.sin((1 - t) * Math.PI * 0.5);
      dummy.position.set(p.x, Math.max(0.08, p.y), p.z);
      dummy.rotation.set(p.age * 2.1, p.age * 1.7, 0);
      dummy.scale.setScalar(Math.max(0.01, scale * fade));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      if (dirtyColors) {
        mesh.setColorAt(i, p.color);
      }
    }

    if (anyDirty) {
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (dirtyColors && mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
      dirtyColors = false;
    }
  };

  return { mesh, emitDust, emitBurst, update };
}
