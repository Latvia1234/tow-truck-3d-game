import * as THREE from 'three';
import type { GpsTarget, RoutePoint } from '../types/game';

const ARROW_POOL_SIZE = 32;
const ARROW_SPACING = 6.8;

export interface GpsRouteGuideRig {
  group: THREE.Group;
  update: (elapsed: number, route: RoutePoint[], target: GpsTarget | null) => void;
}

function createChevronGeometry(): THREE.ShapeGeometry {
  // Forward-pointing (+Z after rotateX) sleek GPS chevron
  const shape = new THREE.Shape();
  shape.moveTo(0, 1.05);
  shape.lineTo(1.02, -0.38);
  shape.lineTo(0.56, -0.68);
  shape.lineTo(0, 0.18);
  shape.lineTo(-0.56, -0.68);
  shape.lineTo(-1.02, -0.38);
  shape.closePath();

  const geo = new THREE.ShapeGeometry(shape);
  // Lay flat on XZ plane with nose pointing along +Z
  geo.rotateX(Math.PI / 2);
  return geo;
}

/**
 * Pooled 3D world GPS navigation overlay:
 * - 32 pre-allocated glowing chevron arrows flowing sequentially along the street route
 * - Tall translucent destination light beacon pillar + ground ring visible above skyscrapers
 * Zero per-frame heap allocations for locked 60 FPS on iPad Pro.
 */
export function createGpsRouteGuide(): GpsRouteGuideRig {
  const group = new THREE.Group();

  const chevronGeo = createChevronGeometry();
  const arrowMeshes: THREE.Mesh[] = [];
  const arrowMats: THREE.MeshBasicMaterial[] = [];

  for (let i = 0; i < ARROW_POOL_SIZE; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x38e4e8,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(chevronGeo, mat);
    mesh.visible = false;
    mesh.renderOrder = 4;
    group.add(mesh);
    arrowMeshes.push(mesh);
    arrowMats.push(mat);
  }

  // Destination 3D Light Beacon Pillar + Halo Ring
  const beaconGroup = new THREE.Group();
  beaconGroup.visible = false;

  const pillarMat = new THREE.MeshBasicMaterial({
    color: 0xffbe3b,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 1.45, 38, 18, 1, true), pillarMat);
  pillar.position.y = 19.2;
  beaconGroup.add(pillar);

  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xfff5d4,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.36, 22, 12, 1, true), coreMat);
  core.position.y = 11.2;
  beaconGroup.add(core);

  const haloMat = new THREE.MeshBasicMaterial({
    color: 0xffbe3b,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const halo = new THREE.Mesh(new THREE.RingGeometry(2.1, 2.55, 28), haloMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.28;
  beaconGroup.add(halo);

  group.add(beaconGroup);

  const update = (elapsed: number, route: RoutePoint[], target: GpsTarget | null) => {
    if (!target || route.length < 2) {
      beaconGroup.visible = false;
      for (let i = 0; i < ARROW_POOL_SIZE; i++) {
        arrowMeshes[i].visible = false;
      }
      return;
    }

    const isImpound = target.kind === 'impound';
    const primaryHex = isImpound ? 0x48e08a : 0x38d9e8;
    const beaconHex = isImpound ? 0x48e08a : 0xffa826;

    // Position & pulse destination 3D light beacon
    beaconGroup.visible = true;
    beaconGroup.position.set(target.x, 0, target.z);
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 4.4);
    pillarMat.color.setHex(beaconHex);
    pillarMat.opacity = 0.14 + pulse * 0.14;
    haloMat.color.setHex(beaconHex);
    haloMat.opacity = 0.55 + pulse * 0.35;
    halo.scale.setScalar(1 + pulse * 0.14);

    // Place pooled 3D chevrons evenly along the street route starting 5m ahead of player
    let arrowIdx = 0;
    let distCarry = 5.0; // start first arrow ahead of bumper
    const waveSpeed = 4.2;

    for (let seg = 0; seg < route.length - 1 && arrowIdx < ARROW_POOL_SIZE; seg++) {
      const a = route[seg];
      const b = route[seg + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.05) continue;

      const yaw = Math.atan2(dx, dz);
      let cursor = distCarry;

      while (cursor <= segLen && arrowIdx < ARROW_POOL_SIZE) {
        const t = cursor / segLen;
        const px = a.x + dx * t;
        const pz = a.z + dz * t;

        // Skip chevron right inside destination halo
        if (Math.hypot(px - target.x, pz - target.z) > 3.6) {
          const mesh = arrowMeshes[arrowIdx];
          const mat = arrowMats[arrowIdx];
          mesh.visible = true;
          const wave = 0.5 + 0.5 * Math.sin(elapsed * waveSpeed - arrowIdx * 0.65);
          mesh.position.set(px, 0.42 + wave * 0.16, pz);
          mesh.rotation.set(0, yaw, 0);
          mesh.scale.setScalar(0.86 + wave * 0.24);
          mat.color.setHex(primaryHex);
          mat.opacity = 0.42 + wave * 0.52;
          arrowIdx += 1;
        }
        cursor += ARROW_SPACING;
      }

      distCarry = cursor - segLen;
    }

    for (let i = arrowIdx; i < ARROW_POOL_SIZE; i++) {
      arrowMeshes[i].visible = false;
    }
  };

  return { group, update };
}
