import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type {
  ContextualAction,
  DispatchCall,
  GameplayHudState,
  GpsTarget,
  GraphicsSettings,
  ImpoundDepositPayload,
  ImpoundRecord,
  MinimapBlip,
  PerformanceMetrics,
  PlayerMode,
  RoutePoint,
  ShadowQuality,
  ViolationReason,
  ViolatorMapItem,
} from '../types/game';
import { createStylizedSkyDome, type StylizedSkyRig } from '../scene/skyDome';
import {
  buildOpenCityNeighborhood,
  type OpenCityWorldRig,
  type ViolationSpawnSlot,
  type WorldBoxCollider,
} from '../scene/openCityBuilder';
import {
  buildDriverCharacter,
  buildDrivableTowTruck,
  buildStylizedVehicle,
  buildViolationMarker,
  type DriverCharacterRig,
  type StylizedCarRig,
  type TowTruckRig,
} from '../scene/vehiclesAndCharacter';
import { createGpsRouteGuide, type GpsRouteGuideRig } from '../scene/gpsRouteGuide';
import { createParticleEffects, type ParticleEffectsRig } from '../scene/particleEffects';
import { ResourceTracker } from '../scene/ResourceTracker';
import { InputManager } from './InputManager';
import { computeCityRoute } from './cityRouter';
import { createCitizenDispatchCall } from './dispatchCalls';
import { soundEngine } from './soundEffects';

const SHADOW_MAP_SIZES: Record<ShadowQuality, number> = {
  off: 0,
  low: 512,
  medium: 1024,
  high: 2048,
  ultra: 4096,
};

const MAX_ACTIVE_VIOLATORS = 6;
const MAX_QUEUED_CALLS = 4;
const TRUCK_RADIUS = 1.65;
const DRIVER_RADIUS = 0.45;
const CAR_COLLIDER_RADIUS = 1.35;

const VignetteGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignetteOffset: { value: 1.05 },
    uVignetteDarkness: { value: 0.34 },
    uSaturation: { value: 1.09 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uVignetteOffset;
    uniform float uVignetteDarkness;
    uniform float uSaturation;
    varying vec2 vUv;

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = texel.rgb;
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      vec2 centered = (vUv - 0.5) * uVignetteOffset;
      float vig = smoothstep(0.96, 0.28, dot(centered, centered));
      col *= mix(1.0 - uVignetteDarkness, 1.0, vig);
      gl_FragColor = vec4(col, texel.a);
    }
  `,
};

interface ActiveViolator {
  slotId: string;
  car: StylizedCarRig;
  marker: THREE.Group;
  reason: ViolationReason;
  streetDesc: string;
  x: number;
  z: number;
  yaw: number;
  state: 'parked' | 'towed';
}

export interface GameWorldCallbacks {
  onMetrics?: (metrics: PerformanceMetrics) => void;
  onHudUpdate?: (hud: GameplayHudState) => void;
  onImpoundDeposit?: (payload: ImpoundDepositPayload) => void;
  onOpenServiceWindow?: () => void;
  onTogglePhone?: () => void;
  onToast?: (message: string) => void;
}

function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function resolveCircleVsBoxes(
  x: number,
  z: number,
  radius: number,
  colliders: WorldBoxCollider[],
  worldLimit: number,
): { x: number; z: number; collided: boolean } {
  let nx = Math.max(-worldLimit, Math.min(worldLimit, x));
  let nz = Math.max(-worldLimit, Math.min(worldLimit, z));
  let collided = nx !== x || nz !== z;

  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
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
        nx += (dx / dist) * push;
        nz += (dz / dist) * push;
      } else {
        const penLeft = Math.abs(nx - b.minX);
        const penRight = Math.abs(b.maxX - nx);
        const penTop = Math.abs(nz - b.minZ);
        const penBottom = Math.abs(b.maxZ - nz);
        const minPen = Math.min(penLeft, penRight, penTop, penBottom);
        if (minPen === penLeft) nx = b.minX - radius;
        else if (minPen === penRight) nx = b.maxX + radius;
        else if (minPen === penTop) nz = b.minZ - radius;
        else nz = b.maxZ + radius;
      }
    }
  }

  return { x: nx, z: nz, collided };
}

/**
 * Unified Phase 3 Three.js 3D Engine:
 * - Drives Title Screen orbit, open-city towing & walking, periodic citizen dispatch calls,
 *   interactive Smartphone GPS waypoints, and pooled 3D glowing street route arrows + light beacons.
 */
export class GameWorldEngine {
  private readonly container: HTMLElement;
  private readonly tracker = new ResourceTracker();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly skyRig: StylizedSkyRig;
  private readonly worldRig: OpenCityWorldRig;
  private readonly gpsGuide: GpsRouteGuideRig;
  private readonly particles: ParticleEffectsRig;
  private readonly towTruck: TowTruckRig;
  private readonly driver: DriverCharacterRig;
  private readonly input: InputManager;
  private readonly resizeObserver: ResizeObserver;

  private settings: GraphicsSettings;
  private callbacks: GameWorldCallbacks;
  private disposed = false;
  private rafId = 0;

  // Game mode & progression multipliers
  private playing = false;
  private serviceWindowFocus = false;
  private playerMode: PlayerMode = 'driving';
  private payoutLevel = 1;
  private truckLevel = 1;
  private winchLevel = 1;
  private pendingClaimsCount = 0;
  private impoundRecordSeq = 1;

  // Tow truck physics state
  private truckX = 3.2;
  private truckZ = -11.5;
  private truckYaw = 0;
  private truckSpeed = 0;
  private truckSteerAngle = 0;
  private truckWheelSpin = 0;
  private truckPitch = 0;
  private truckRoll = 0;
  private truckBraking = false;
  private boomElevation = 0;
  private dustEmitTimer = 0;

  // On-foot driver physics state
  private driverX = 0.2;
  private driverZ = -11.5;
  private driverYaw = 0;
  private driverWalkPhase = 0;
  private lastFootstepStep = 0;

  // Violators, impound bays, dispatch calls & GPS routing
  private readonly activeViolators: ActiveViolator[] = [];
  private readonly impoundedBayCars: Array<{ car: StylizedCarRig; tracker: ResourceTracker } | null> = [];
  private nextBayIndex = 0;
  private towedViolator: ActiveViolator | null = null;
  private nextSlotCursor = 0;

  private dispatchCalls: DispatchCall[] = [];
  private incomingCall: DispatchCall | null = null;
  private incomingCallTimer = 0;
  private nextCallCountdown = 5.5;
  private unreadCallCount = 0;
  private activeGpsTarget: GpsTarget | null = null;
  private activeGpsRoute: RoutePoint[] = [];
  private routeRecalcAccumulator = 0;

  // Camera state (with smooth focus transitions & trauma shake)
  private titleOrbitTheta = 0.42;
  private camYaw = Math.PI;
  private camPitch = 0.34;
  private camDistance = 14.5;
  private camCurrentDistance = 14.5;
  private camCurrentPitch = 0.34;
  private camShakeTrauma = 0;
  private camManualTimer = 0;
  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Pre-allocated scratch vectors
  private readonly scratchTarget = new THREE.Vector3();
  private readonly camFocusCurrent = new THREE.Vector3(3.2, 2.15, -11.5);
  private readonly scratchCamDesired = new THREE.Vector3();

  // Telemetry & dynamic resolution scaling
  private lastTimestamp = 0;
  private elapsedSeconds = 0;
  private metricsAccumulatorMs = 0;
  private metricsFrameCount = 0;
  private hudAccumulatorMs = 0;
  private rollingFrameMs = 16.67;
  private dynamicScaleOffset = 0;
  private effectiveDpr = 1;
  private viewportWidth = 1;
  private viewportHeight = 1;
  private currentAction: ContextualAction = { type: 'none', label: '' };

  constructor(
    container: HTMLElement,
    initialSettings: GraphicsSettings,
    callbacks: GameWorldCallbacks = {},
  ) {
    this.container = container;
    this.settings = { ...initialSettings };
    this.callbacks = callbacks;

    this.viewportWidth = Math.max(container.clientWidth, 1);
    this.viewportHeight = Math.max(container.clientHeight, 1);

    // 1. WebGL2 Renderer with ACES Filmic Tone Mapping
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    const canvas = this.renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Hookline 3D open city neighborhood and tow truck viewport');
    this.container.appendChild(canvas);

    // 2. Scene & Atmospheric Haze
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xd8e8ec, 0.0038);

    // 3. Camera
    this.camera = new THREE.PerspectiveCamera(
      50,
      this.viewportWidth / this.viewportHeight,
      0.35,
      400,
    );

    // 4. Stylized Sky Dome + PMREM Environment Map
    this.skyRig = createStylizedSkyDome();
    this.scene.add(this.skyRig.mesh);
    this.tracker.track(this.skyRig.mesh);

    const envTarget = this.skyRig.createEnvironmentMap(this.renderer);
    this.tracker.track(envTarget);
    this.scene.environment = envTarget.texture;
    this.scene.environmentIntensity = 0.74;

    // 5. Warm Directional Sunlight + Hemisphere Bounce
    const hemi = new THREE.HemisphereLight(0x9cd8ff, 0x769468, 0.8);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff1d4, 2.75);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 165;
    const shadowHalf = 42;
    this.sunLight.shadow.camera.left = -shadowHalf;
    this.sunLight.shadow.camera.right = shadowHalf;
    this.sunLight.shadow.camera.top = shadowHalf;
    this.sunLight.shadow.camera.bottom = -shadowHalf;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.032;
    this.sunLight.shadow.radius = 2.4;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.updateShadowFrustumCenter(0, 0);

    // 6. Open City Neighborhood & Impound Yard
    this.worldRig = buildOpenCityNeighborhood();
    this.scene.add(this.worldRig.group);
    this.tracker.track(this.worldRig.group);

    for (let i = 0; i < this.worldRig.impoundBays.length; i++) {
      this.impoundedBayCars.push(null);
    }

    // 7. Pooled 3D Glowing GPS Route Chevrons & Light Beacon
    this.gpsGuide = createGpsRouteGuide();
    this.scene.add(this.gpsGuide.group);
    this.tracker.track(this.gpsGuide.group);

    // 7b. Single-draw-call pooled 3D Tire Dust & Hook Spark Particles
    this.particles = createParticleEffects();
    this.scene.add(this.particles.mesh);
    this.tracker.track(this.particles.mesh);

    // 8. Hero Drivable Tow Truck
    this.towTruck = buildDrivableTowTruck();
    this.towTruck.root.position.set(this.truckX, 0.04, this.truckZ);
    this.towTruck.root.rotation.y = this.truckYaw;
    this.scene.add(this.towTruck.root);
    this.tracker.track(this.towTruck.root);

    // 9. Playable On-Foot Driver Character
    this.driver = buildDriverCharacter();
    this.driver.root.visible = false;
    this.scene.add(this.driver.root);
    this.tracker.track(this.driver.root);

    // 10. Spawn Initial Badly Parked Violator Cars
    this.replenishViolators();

    // 11. Post-Processing Pipeline
    const renderTarget = new THREE.WebGLRenderTarget(this.viewportWidth, this.viewportHeight, {
      samples: 4,
      type: THREE.HalfFloatType,
    });
    this.tracker.track(renderTarget);

    this.composer = new EffectComposer(this.renderer, renderTarget);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, this.viewportWidth / 2), Math.max(1, this.viewportHeight / 2)),
      0.3,
      0.52,
      1.08,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new ShaderPass(VignetteGradeShader));
    this.composer.addPass(new OutputPass());

    // 12. Unified Input Manager
    this.input = new InputManager({
      onPrimaryAction: () => this.triggerPrimaryAction(),
      onEnterExitTruck: () => this.toggleEnterExitTruck(),
      onTogglePhone: () => this.callbacks.onTogglePhone?.(),
    });

    this.applyGraphicsSettings(this.settings);
    this.bindCanvasPointerListeners(canvas);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.handleResize();

    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public setProfileLevels(truckLevel: number, winchLevel: number, payoutLevel: number): void {
    this.truckLevel = Math.max(1, truckLevel);
    this.winchLevel = Math.max(1, winchLevel);
    this.payoutLevel = Math.max(1, payoutLevel);
  }

  public setPendingClaimsCount(count: number): void {
    this.pendingClaimsCount = Math.max(0, count);
    if (this.playing) this.emitHudState();
  }

  public releaseImpoundBays(bayIndices: number[]): void {
    for (const bayIdx of bayIndices) {
      if (bayIdx < 0 || bayIdx >= this.impoundedBayCars.length) continue;
      const existing = this.impoundedBayCars[bayIdx];
      if (existing) {
        this.scene.remove(existing.car.root);
        existing.tracker.dispose();
        this.impoundedBayCars[bayIdx] = null;
      }
    }
    if (this.playing) this.emitHudState();
  }

  public triggerCameraShake(trauma = 0.45): void {
    this.camShakeTrauma = Math.min(1.0, Math.max(this.camShakeTrauma, trauma));
  }

  public setServiceWindowFocus(active: boolean): void {
    this.serviceWindowFocus = active;
    if (active) {
      soundEngine.silenceContinuous();
    }
  }

  public setPlaying(playing: boolean): void {
    this.playing = playing;
    this.input.setEnabled(playing);
    if (playing) {
      this.camYaw = normalizeAngle(this.truckYaw + Math.PI);
      this.camPitch = this.playerMode === 'driving' ? 0.34 : 0.38;
      this.camDistance = this.playerMode === 'driving' ? 14.5 : 8.2;
      this.camManualTimer = 0;
      this.recomputeGpsRoute();
      this.emitHudState();
    } else {
      soundEngine.silenceContinuous();
    }
  }

  public setTouchMove(x: number, y: number): void {
    this.input.setTouchMove(x, y);
  }

  public setTouchLook(x: number, y: number): void {
    this.input.setTouchLook(x, y);
  }

  public setTouchBrake(active: boolean): void {
    this.input.setTouchBrake(active);
  }

  /**
   * Sets or clears the active GPS waypoint (either a reported/violator car or the Car Dump).
   */
  public setGpsWaypoint(kind: 'violator' | 'impound' | null, violatorId?: string): void {
    if (kind === null) {
      this.activeGpsTarget = null;
      this.activeGpsRoute = [];
      this.emitHudState();
      return;
    }

    if (kind === 'impound') {
      this.activeGpsTarget = {
        kind: 'impound',
        id: 'car-dump',
        label: 'Car Dump Drop-Off Bay',
        sublabel: 'Hookline Impound Yard',
        x: this.worldRig.dropOffCenter.x,
        z: this.worldRig.dropOffCenter.z,
      };
      this.recomputeGpsRoute();
      soundEngine.playGpsLocked();
      this.emitHudState();
      return;
    }

    const violator = this.activeViolators.find(
      (v) => v.slotId === violatorId && v.state === 'parked',
    );
    if (!violator) return;

    // Mark matching call accepted if one exists
    for (const call of this.dispatchCalls) {
      if (call.violatorId === violator.slotId) {
        call.isAccepted = true;
      }
    }
    if (this.incomingCall?.violatorId === violator.slotId) {
      this.incomingCall = null;
    }

    this.activeGpsTarget = {
      kind: 'violator',
      id: violator.slotId,
      label: violator.car.label,
      sublabel: `${violator.reason} · ${violator.streetDesc}`,
      x: violator.x,
      z: violator.z,
    };
    this.recomputeGpsRoute();
    soundEngine.playGpsLocked();
    this.callbacks.onToast?.(`GPS locked: ${violator.car.label} (${violator.streetDesc})`);
    this.emitHudState();
  }

  public acceptDispatchCall(callId: string): void {
    const call = this.dispatchCalls.find((c) => c.id === callId);
    if (!call) return;
    call.isAccepted = true;
    if (this.incomingCall?.id === callId) {
      this.incomingCall = null;
    }
    this.unreadCallCount = Math.max(0, this.unreadCallCount - 1);
    this.setGpsWaypoint('violator', call.violatorId);
  }

  public dismissIncomingCall(): void {
    this.incomingCall = null;
    this.emitHudState();
  }

  public markCallsRead(): void {
    if (this.unreadCallCount !== 0) {
      this.unreadCallCount = 0;
      this.emitHudState();
    }
  }

  private computeViolatorReward(reason: ViolationReason, isReported: boolean): number {
    const mult = 1 + (this.payoutLevel - 1) * 0.25;
    const base = 125;
    const severityBonus =
      reason === 'Fire Hydrant Zone' || reason === 'Blocking Crosswalk' ? 25 : 0;
    const callBonus = isReported ? 35 : 0;
    return Math.round((base + severityBonus + callBonus) * mult);
  }

  private triggerPeriodicDispatchCall(): void {
    if (this.dispatchCalls.length >= MAX_QUEUED_CALLS) return;

    const alreadyCalled = new Set(this.dispatchCalls.map((c) => c.violatorId));
    const candidates = this.activeViolators.filter(
      (v) => v.state === 'parked' && !alreadyCalled.has(v.slotId),
    );
    if (candidates.length === 0) return;

    // Pick a candidate reasonably close or varied across town
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    const rewardCash = this.computeViolatorReward(pick.reason, true);

    const call = createCitizenDispatchCall({
      violatorId: pick.slotId,
      carLabel: pick.car.label,
      reason: pick.reason,
      streetDesc: pick.streetDesc,
      x: pick.x,
      z: pick.z,
      rewardCash,
    });

    this.dispatchCalls = [call, ...this.dispatchCalls];
    this.incomingCall = call;
    this.incomingCallTimer = 14.0;
    this.unreadCallCount += 1;

    soundEngine.playPhoneRing();
    this.emitHudState();
  }

  private recomputeGpsRoute(): void {
    if (!this.activeGpsTarget) {
      this.activeGpsRoute = [];
      return;
    }
    const px = this.playerMode === 'driving' ? this.truckX : this.driverX;
    const pz = this.playerMode === 'driving' ? this.truckZ : this.driverZ;

    this.activeGpsRoute = computeCityRoute(
      px,
      pz,
      this.activeGpsTarget.x,
      this.activeGpsTarget.z,
      this.activeGpsTarget.kind === 'impound',
    );
  }

  public toggleEnterExitTruck(): void {
    if (!this.playing) return;

    if (this.playerMode === 'driving') {
      this.truckSpeed = 0;
      this.truckBraking = false;

      const sinY = Math.sin(this.truckYaw);
      const cosY = Math.cos(this.truckYaw);
      const candidates: Array<[number, number]> = [
        [this.truckX + cosY * 2.45 + sinY * 1.1, this.truckZ - sinY * 2.45 + cosY * 1.1],
        [this.truckX - cosY * 2.45 + sinY * 1.1, this.truckZ + sinY * 2.45 + cosY * 1.1],
        [this.truckX + sinY * 4.5, this.truckZ + cosY * 4.5],
      ];

      let chosenX = candidates[0][0];
      let chosenZ = candidates[0][1];
      for (const [cx, cz] of candidates) {
        const res = resolveCircleVsBoxes(
          cx,
          cz,
          DRIVER_RADIUS,
          this.worldRig.colliders,
          this.worldRig.worldHalfExtent,
        );
        if (!res.collided) {
          chosenX = res.x;
          chosenZ = res.z;
          break;
        }
      }

      this.driverX = chosenX;
      this.driverZ = chosenZ;
      this.driverYaw = this.truckYaw;
      this.driver.root.position.set(this.driverX, 0.04, this.driverZ);
      this.driver.root.rotation.y = this.driverYaw;
      this.driver.root.visible = true;
      this.playerMode = 'walking';
      this.camDistance = 8.0;
      this.camPitch = 0.36;
      soundEngine.silenceContinuous();
      soundEngine.playDoorOpen();
      this.particles.emitDust(this.driverX, 0.25, this.driverZ, 0, 0.3, 0, 0.65);
      this.recomputeGpsRoute();
      this.emitHudState();
      return;
    }

    const dist = Math.hypot(this.driverX - this.truckX, this.driverZ - this.truckZ);
    if (dist <= 6.0) {
      this.playerMode = 'driving';
      this.driver.root.visible = false;
      this.camDistance = 14.5;
      this.camPitch = 0.34;
      this.camManualTimer = 0;
      soundEngine.playDoorClose();
      this.recomputeGpsRoute();
      this.emitHudState();
    } else {
      this.callbacks.onToast?.('Walk closer to your tow truck to climb in.');
    }
  }

  public triggerPrimaryAction(): void {
    if (!this.playing) return;
    const action = this.currentAction;
    if (action.type === 'none') return;

    if (action.type === 'service_window') {
      this.callbacks.onOpenServiceWindow?.();
      return;
    }

    if (action.type === 'hook_car' && action.targetId) {
      const target = this.activeViolators.find(
        (v) => v.slotId === action.targetId && v.state === 'parked',
      );
      if (!target || this.towedViolator) return;

      target.state = 'towed';
      target.marker.visible = false;
      this.towedViolator = target;
      soundEngine.playHookLatch();
      this.triggerCameraShake(0.42);
      this.particles.emitBurst(target.x, 1.0, target.z, 0xffbe3b, 14);

      // Automatically switch GPS route to the Car Dump Drop-Off Bay!
      this.activeGpsTarget = {
        kind: 'impound',
        id: 'car-dump',
        label: 'Car Dump Drop-Off Bay',
        sublabel: `Hauling ${target.car.label}`,
        x: this.worldRig.dropOffCenter.x,
        z: this.worldRig.dropOffCenter.z,
      };
      this.recomputeGpsRoute();

      this.callbacks.onToast?.(`Hooked ${target.car.label}! GPS auto-routed to the Car Dump.`);
      this.emitHudState();
      return;
    }

    if (action.type === 'tag_violation' && action.targetId) {
      this.setGpsWaypoint('violator', action.targetId);
      this.callbacks.onToast?.('Violation tracked on GPS — bring your tow truck closer to hook!');
      return;
    }

    if (action.type === 'deposit_car' && this.towedViolator) {
      this.depositTowedCar();
      return;
    }

    if (action.type === 'release_car' && this.towedViolator) {
      const released = this.towedViolator;
      released.state = 'parked';
      released.car.bodyGroup.position.y = 0;
      released.car.bodyGroup.rotation.x = 0;
      released.marker.visible = true;
      released.marker.position.set(released.x, 2.55, released.z);
      this.towedViolator = null;
      soundEngine.playUnhookClank();
      this.particles.emitDust(released.x, 0.4, released.z, 0, 0.6, 0, 0.9);
      if (this.activeGpsTarget?.kind === 'impound') {
        this.activeGpsTarget = null;
        this.activeGpsRoute = [];
      }
      this.callbacks.onToast?.(`Unhooked ${released.car.label}.`);
      this.emitHudState();
    }
  }

  private depositTowedCar(): void {
    const deposited = this.towedViolator;
    if (!deposited) return;

    this.towedViolator = null;
    soundEngine.playCashRegister();
    this.triggerCameraShake(0.32);
    this.particles.emitBurst(
      this.worldRig.dropOffCenter.x,
      1.1,
      this.worldRig.dropOffCenter.z,
      0x48e08a,
      18,
    );

    const matchedCall = this.dispatchCalls.find((c) => c.violatorId === deposited.slotId);
    const wasDispatchCall = Boolean(matchedCall);
    if (matchedCall) {
      this.dispatchCalls = this.dispatchCalls.filter((c) => c.violatorId !== deposited.slotId);
      if (this.incomingCall?.violatorId === deposited.slotId) {
        this.incomingCall = null;
      }
    }

    // Clear Car Dump GPS waypoint now that drop-off succeeded
    if (
      this.activeGpsTarget?.kind === 'impound' ||
      this.activeGpsTarget?.id === deposited.slotId
    ) {
      this.activeGpsTarget = null;
      this.activeGpsRoute = [];
    }

    const idx = this.activeViolators.indexOf(deposited);
    if (idx !== -1) this.activeViolators.splice(idx, 1);

    this.scene.remove(deposited.marker);
    this.scene.remove(deposited.car.root);
    const cleanupTracker = new ResourceTracker();
    cleanupTracker.track(deposited.marker);
    cleanupTracker.track(deposited.car.root);
    cleanupTracker.dispose();

    const bayIdx = this.nextBayIndex % this.worldRig.impoundBays.length;
    this.nextBayIndex += 1;

    const existing = this.impoundedBayCars[bayIdx];
    if (existing) {
      this.scene.remove(existing.car.root);
      existing.tracker.dispose();
    }

    const slot = this.worldRig.violationSpawnSlots.find((s) => s.id === deposited.slotId);
    const bay = this.worldRig.impoundBays[bayIdx];
    const parkedCar = buildStylizedVehicle({
      style: slot?.style ?? 'hatchback',
      color: slot?.color ?? 0xe04f3d,
      label: deposited.car.label,
      hazardLights: false,
    });
    parkedCar.root.position.set(bay.x, 0.24, bay.z);
    parkedCar.root.rotation.y = bay.rotY;
    this.scene.add(parkedCar.root);
    const bayTracker = new ResourceTracker();
    bayTracker.track(parkedCar.root);
    this.impoundedBayCars[bayIdx] = { car: parkedCar, tracker: bayTracker };

    const cashEarned = this.computeViolatorReward(deposited.reason, wasDispatchCall);
    const reputationEarned = wasDispatchCall ? 8 : 5;
    const record: ImpoundRecord = {
      id: `imp-${this.impoundRecordSeq++}`,
      carLabel: deposited.car.label,
      violation: deposited.reason,
      streetDesc: deposited.streetDesc,
      bayIndex: bayIdx,
      depositedAt: Date.now(),
    };

    this.callbacks.onImpoundDeposit?.({
      record,
      cashEarned,
      reputationEarned,
      wasDispatchCall,
    });

    this.replenishViolators();
    this.emitHudState();
  }

  private replenishViolators(): void {
    const slots = this.worldRig.violationSpawnSlots;
    const usedIds = new Set(this.activeViolators.map((v) => v.slotId));

    let attempts = 0;
    while (this.activeViolators.length < MAX_ACTIVE_VIOLATORS && attempts < slots.length * 2) {
      const slot: ViolationSpawnSlot = slots[this.nextSlotCursor % slots.length];
      this.nextSlotCursor = (this.nextSlotCursor + 1) % slots.length;
      attempts += 1;

      if (usedIds.has(slot.id)) continue;
      if (Math.hypot(slot.x - this.truckX, slot.z - this.truckZ) < 10) continue;

      const car = buildStylizedVehicle({
        style: slot.style,
        color: slot.color,
        label: slot.label,
        hazardLights: true,
      });
      car.root.position.set(slot.x, 0.04, slot.z);
      car.root.rotation.y = slot.rotY;
      this.scene.add(car.root);

      const marker = buildViolationMarker();
      marker.position.set(slot.x, 2.55, slot.z);
      this.scene.add(marker);

      this.activeViolators.push({
        slotId: slot.id,
        car,
        marker,
        reason: slot.reason,
        streetDesc: slot.streetDesc,
        x: slot.x,
        z: slot.z,
        yaw: slot.rotY,
        state: 'parked',
      });
      usedIds.add(slot.id);
    }
  }

  public applyGraphicsSettings(next: GraphicsSettings): void {
    const prevShadows = this.settings.shadows;
    this.settings = { ...next };
    this.dynamicScaleOffset = 0;

    const mapSize = SHADOW_MAP_SIZES[next.shadows];
    const shadowsEnabled = mapSize > 0;
    this.renderer.shadowMap.enabled = shadowsEnabled;
    this.sunLight.castShadow = shadowsEnabled;

    if (shadowsEnabled && (prevShadows !== next.shadows || !this.sunLight.shadow.map)) {
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
      this.sunLight.shadow.mapSize.set(mapSize, mapSize);
      this.sunLight.shadow.radius =
        next.shadows === 'ultra' ? 3.2 : next.shadows === 'high' ? 2.4 : 1.5;
      this.sunLight.shadow.needsUpdate = true;
    }

    if ((prevShadows === 'off') !== (next.shadows === 'off')) {
      this.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) mat.needsUpdate = true;
        }
      });
    }

    this.bloomPass.strength = next.preset === 'ultra' ? 0.35 : 0.28;
    this.applyEffectivePixelRatio();
  }

  private getTargetPixelRatio(): number {
    const deviceDpr = Math.min(window.devicePixelRatio || 1, 2.0);
    const raw = this.settings.resolutionScale * Math.max(deviceDpr, 1.0);
    return Math.min(2.4, Math.max(0.5, raw));
  }

  private applyEffectivePixelRatio(): void {
    const target = this.getTargetPixelRatio();
    const clamped = Math.min(target, Math.max(0.55, +(target - this.dynamicScaleOffset).toFixed(2)));
    if (Math.abs(clamped - this.effectiveDpr) > 0.01) {
      this.effectiveDpr = clamped;
      this.renderer.setPixelRatio(this.effectiveDpr);
      this.composer.setPixelRatio(this.effectiveDpr);
      this.renderer.setSize(this.viewportWidth, this.viewportHeight, false);
      this.composer.setSize(this.viewportWidth, this.viewportHeight);
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.viewportWidth = width;
    this.viewportHeight = height;

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.effectiveDpr = this.getTargetPixelRatio();
    this.renderer.setPixelRatio(this.effectiveDpr);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(this.effectiveDpr);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(Math.max(1, width * 0.5), Math.max(1, height * 0.5));
  }

  private bindCanvasPointerListeners(canvas: HTMLCanvasElement): void {
    const onPointerDown = (e: PointerEvent) => {
      if (this.activePointerId !== null) return;
      this.activePointerId = e.pointerId;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerId !== this.activePointerId) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;

      if (this.playing) {
        this.camYaw = normalizeAngle(this.camYaw - dx * 0.0065);
        this.camPitch = Math.min(0.95, Math.max(0.16, this.camPitch + dy * 0.005));
        this.camManualTimer = 2.6;
      } else {
        this.titleOrbitTheta -= dx * 0.005;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerId !== this.activePointerId) return;
      this.activePointerId = null;
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!this.playing) return;
      e.preventDefault();
      const minD = this.playerMode === 'driving' ? 9.5 : 5.2;
      const maxD = this.playerMode === 'driving' ? 22.0 : 13.0;
      this.camDistance = Math.min(maxD, Math.max(minD, this.camDistance + e.deltaY * 0.01));
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(this.rafId);
    };

    const onContextRestored = () => {
      if (!this.disposed) {
        this.lastTimestamp = performance.now();
        this.rafId = requestAnimationFrame(this.loop);
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    this.tracker.track({
      dispose: () => {
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('pointercancel', onPointerUp);
        canvas.removeEventListener('wheel', onWheel);
        canvas.removeEventListener('webglcontextlost', onContextLost);
        canvas.removeEventListener('webglcontextrestored', onContextRestored);
      },
    });
  }

  private updateShadowFrustumCenter(x: number, z: number): void {
    const sx = Math.round(x);
    const sz = Math.round(z);
    this.sunLight.target.position.set(sx, 0, sz);
    this.sunLight.position
      .copy(this.skyRig.sunDirection)
      .multiplyScalar(68)
      .add(this.sunLight.target.position);
  }

  private stepSimulation(dt: number): void {
    const input = this.input.sample();

    if (Math.abs(input.lookX) > 0.02 || Math.abs(input.lookY) > 0.02) {
      this.camYaw = normalizeAngle(this.camYaw - input.lookX * dt * 2.2);
      this.camPitch = Math.min(0.95, Math.max(0.16, this.camPitch + input.lookY * dt * 1.4));
      this.camManualTimer = 2.4;
    }

    if (this.playerMode === 'driving') {
      this.stepTruckDriving(dt, input.moveX, input.moveY, input.brake);
    } else {
      this.stepDriverWalking(dt, input.moveX, input.moveY);
      this.truckSpeed *= Math.max(0, 1 - dt * 5.0);
    }

    const targetBoom = this.towedViolator ? 1 : 0;
    const winchSpeed = 6.0 * (1 + (this.winchLevel - 1) * 0.25);
    this.boomElevation += (targetBoom - this.boomElevation) * (1 - Math.exp(-dt * winchSpeed));
    this.towTruck.boomPivot.rotation.x = this.boomElevation * 0.22;
    this.towTruck.hookGroup.position.y = 1.2 + this.boomElevation * 0.35;

    if (this.towedViolator) {
      this.stepTowedCar(dt, this.towedViolator);
    }

    // Periodic incoming citizen dispatch call scheduler
    this.nextCallCountdown -= dt;
    if (this.nextCallCountdown <= 0) {
      this.triggerPeriodicDispatchCall();
      this.nextCallCountdown = 25 + Math.random() * 9;
    }
    if (this.incomingCall) {
      this.incomingCallTimer -= dt;
      if (this.incomingCallTimer <= 0) {
        this.incomingCall = null;
      }
    }

    // Refresh GPS street route dynamically every 250ms while active
    if (this.activeGpsTarget) {
      this.routeRecalcAccumulator += dt;
      if (this.routeRecalcAccumulator >= 0.25) {
        this.recomputeGpsRoute();
        this.routeRecalcAccumulator = 0;
      }
    }

    this.currentAction = this.computeContextualAction();
  }

  private stepTruckDriving(dt: number, steerInput: number, throttleInput: number, handbrake: boolean): void {
    const truckMult = 1 + (this.truckLevel - 1) * 0.14;
    const maxForward = 19.5 * truckMult;
    const maxReverse = -7.5 * (1 + (this.truckLevel - 1) * 0.08);
    const towPenalty = this.towedViolator ? Math.min(0.98, 0.86 + (this.winchLevel - 1) * 0.03) : 1.0;

    let accel = 0;
    let isBraking = false;

    if (handbrake) {
      isBraking = true;
      const decel = 26.0 * dt;
      if (Math.abs(this.truckSpeed) <= decel) this.truckSpeed = 0;
      else this.truckSpeed -= Math.sign(this.truckSpeed) * decel;
    } else if (throttleInput > 0.05) {
      if (this.truckSpeed < -0.5) {
        isBraking = true;
        accel = 26.0 * throttleInput;
      } else {
        accel = 13.8 * truckMult * towPenalty * throttleInput;
      }
    } else if (throttleInput < -0.05) {
      if (this.truckSpeed > 0.5) {
        isBraking = true;
        accel = 26.0 * throttleInput;
      } else {
        accel = 9.5 * throttleInput;
      }
    } else {
      const drag = 6.2 * dt;
      if (Math.abs(this.truckSpeed) <= drag) this.truckSpeed = 0;
      else this.truckSpeed -= Math.sign(this.truckSpeed) * drag;
    }

    this.truckSpeed = Math.max(maxReverse, Math.min(maxForward * towPenalty, this.truckSpeed + accel * dt));
    this.truckBraking = isBraking;

    const targetSteer = -steerInput * 0.48;
    const steerResponsiveness = 11 + (this.truckLevel - 1) * 1.8;
    this.truckSteerAngle += (targetSteer - this.truckSteerAngle) * (1 - Math.exp(-dt * steerResponsiveness));

    const absSpeed = Math.abs(this.truckSpeed);
    if (absSpeed > 0.12) {
      const speedFactor = Math.min(1, absSpeed / 4.2);
      const highSpeedDamp = 1 / (1 + absSpeed * 0.045);
      const directionSign = this.truckSpeed >= 0 ? 1 : -1;
      const handlingBoost = 1 + (this.truckLevel - 1) * 0.06;
      const yawRate = this.truckSteerAngle * 2.65 * handlingBoost * speedFactor * highSpeedDamp * directionSign;
      this.truckYaw = normalizeAngle(this.truckYaw + yawRate * dt);
    }

    const nextX = this.truckX + Math.sin(this.truckYaw) * this.truckSpeed * dt;
    const nextZ = this.truckZ + Math.cos(this.truckYaw) * this.truckSpeed * dt;

    const resolved = resolveCircleVsBoxes(
      nextX,
      nextZ,
      TRUCK_RADIUS,
      this.worldRig.colliders,
      this.worldRig.worldHalfExtent,
    );
    let finalX = resolved.x;
    let finalZ = resolved.z;
    let hit = resolved.collided;

    for (const v of this.activeViolators) {
      if (v.state !== 'parked') continue;
      const dx = finalX - v.x;
      const dz = finalZ - v.z;
      const minDist = TRUCK_RADIUS + CAR_COLLIDER_RADIUS;
      const dSq = dx * dx + dz * dz;
      if (dSq < minDist * minDist && dSq > 1e-5) {
        const d = Math.sqrt(dSq);
        finalX += (dx / d) * (minDist - d);
        finalZ += (dz / d) * (minDist - d);
        hit = true;
      }
    }

    if (hit) {
      if (Math.abs(this.truckSpeed) > 6.5) {
        this.triggerCameraShake(0.28);
      }
      this.truckSpeed *= 0.52;
    }

    this.truckX = finalX;
    this.truckZ = finalZ;

    this.towTruck.root.position.set(this.truckX, 0.04, this.truckZ);
    this.towTruck.root.rotation.y = this.truckYaw;
    this.towTruck.frontLeftPivot.rotation.y = this.truckSteerAngle;
    this.towTruck.frontRightPivot.rotation.y = this.truckSteerAngle;

    this.truckWheelSpin += (this.truckSpeed * dt) / 0.5;
    for (const wheel of this.towTruck.wheelMeshes) {
      wheel.rotation.x = this.truckWheelSpin;
    }

    const targetPitch = isBraking ? 0.04 : -accel * 0.0022;
    const targetRoll = -this.truckSteerAngle * Math.min(absSpeed / 14, 1) * 0.07;
    const suspDamp = 1 - Math.exp(-dt * 8);
    this.truckPitch += (targetPitch - this.truckPitch) * suspDamp;
    this.truckRoll += (targetRoll - this.truckRoll) * suspDamp;
    this.towTruck.chassisGroup.rotation.x = this.truckPitch;
    this.towTruck.chassisGroup.rotation.z = this.truckRoll;

    this.towTruck.brakeLightMat.emissiveIntensity = isBraking ? 3.2 : 0.55;
    this.towTruck.reverseLightMat.emissiveIntensity = this.truckSpeed < -0.35 ? 2.6 : 0.1;

    // Continuous engine hum & tire screech audio
    const speedNorm = absSpeed / Math.max(1, maxForward);
    const hardCorner = absSpeed > 9.5 && Math.abs(this.truckSteerAngle) > 0.34 ? 0.65 : 0;
    const hardBrake = isBraking && absSpeed > 5.5 ? 0.9 : 0;
    const screech = Math.max(hardCorner, hardBrake);
    soundEngine.updateVehicleAudio(
      this.playing && !this.serviceWindowFocus,
      speedNorm,
      Math.abs(throttleInput),
      screech,
    );

    // Tire dust particles behind dual rear axles when moving briskly or braking/turning
    this.dustEmitTimer -= dt;
    if (absSpeed > 3.2 && this.dustEmitTimer <= 0) {
      const sinY = Math.sin(this.truckYaw);
      const cosY = Math.cos(this.truckYaw);
      const rearX = this.truckX - sinY * 2.75;
      const rearZ = this.truckZ - cosY * 2.75;
      const dustScale = screech > 0.3 ? 0.92 : 0.52;
      this.particles.emitDust(rearX + cosY * 1.1, 0.2, rearZ - sinY * 1.1, -sinY * 1.2, 0.25, -cosY * 1.2, dustScale);
      this.particles.emitDust(rearX - cosY * 1.1, 0.2, rearZ + sinY * 1.1, -sinY * 1.2, 0.25, -cosY * 1.2, dustScale);
      this.dustEmitTimer = screech > 0.3 ? 0.045 : 0.11;
    }
  }

  private stepTowedCar(dt: number, towed: ActiveViolator): void {
    const hitchDist = 4.25;
    const hitchX = this.truckX - Math.sin(this.truckYaw) * hitchDist;
    const hitchZ = this.truckZ - Math.cos(this.truckYaw) * hitchDist;

    const carHalfLen = 2.05;
    const dx = hitchX - towed.x;
    const dz = hitchZ - towed.z;
    const dist = Math.hypot(dx, dz);

    if (dist > 0.01) {
      const desiredYaw = Math.atan2(dx, dz);
      const yawDiff = normalizeAngle(desiredYaw - towed.yaw);
      towed.yaw = normalizeAngle(towed.yaw + yawDiff * Math.min(1, dt * 8.5));

      const targetX = hitchX - Math.sin(towed.yaw) * carHalfLen;
      const targetZ = hitchZ - Math.cos(towed.yaw) * carHalfLen;

      const resolved = resolveCircleVsBoxes(
        targetX,
        targetZ,
        CAR_COLLIDER_RADIUS,
        this.worldRig.colliders,
        this.worldRig.worldHalfExtent,
      );
      towed.x = resolved.x;
      towed.z = resolved.z;
    }

    towed.car.root.position.set(towed.x, 0.04, towed.z);
    towed.car.root.rotation.y = towed.yaw;
    towed.car.bodyGroup.position.y = this.boomElevation * 0.28;
    towed.car.bodyGroup.rotation.x = -this.boomElevation * 0.085;

    const wheelDelta = (this.truckSpeed * dt) / 0.36;
    for (const w of towed.car.wheelMeshes) {
      w.rotation.x += wheelDelta;
    }
  }

  private stepDriverWalking(dt: number, moveX: number, moveY: number): void {
    soundEngine.updateVehicleAudio(false, 0, 0, 0);

    const inputMag = Math.min(1, Math.hypot(moveX, moveY));
    if (inputMag > 0.08) {
      const forwardX = -Math.sin(this.camYaw);
      const forwardZ = -Math.cos(this.camYaw);
      const rightX = Math.cos(this.camYaw);
      const rightZ = -Math.sin(this.camYaw);

      const dirX = forwardX * moveY + rightX * moveX;
      const dirZ = forwardZ * moveY + rightZ * moveX;
      const len = Math.hypot(dirX, dirZ) || 1;
      const nx = dirX / len;
      const nz = dirZ / len;

      const speed = 7.4 * inputMag;
      const nextX = this.driverX + nx * speed * dt;
      const nextZ = this.driverZ + nz * speed * dt;

      const resolved = resolveCircleVsBoxes(
        nextX,
        nextZ,
        DRIVER_RADIUS,
        this.worldRig.colliders,
        this.worldRig.worldHalfExtent,
      );
      let finalX = resolved.x;
      let finalZ = resolved.z;

      const tdx = finalX - this.truckX;
      const tdz = finalZ - this.truckZ;
      const tMin = DRIVER_RADIUS + TRUCK_RADIUS * 0.92;
      const tDistSq = tdx * tdx + tdz * tdz;
      if (tDistSq < tMin * tMin && tDistSq > 1e-5) {
        const td = Math.sqrt(tDistSq);
        finalX += (tdx / td) * (tMin - td);
        finalZ += (tdz / td) * (tMin - td);
      }

      this.driverX = finalX;
      this.driverZ = finalZ;

      const targetYaw = Math.atan2(nx, nz);
      const yawDiff = normalizeAngle(targetYaw - this.driverYaw);
      this.driverYaw = normalizeAngle(this.driverYaw + yawDiff * (1 - Math.exp(-dt * 14)));

      this.driverWalkPhase += dt * 11.5 * inputMag;
      const stepIdx = Math.floor(this.driverWalkPhase / Math.PI);
      if (stepIdx !== this.lastFootstepStep) {
        this.lastFootstepStep = stepIdx;
        soundEngine.playFootstep(stepIdx % 2 === 0);
        this.particles.emitDust(this.driverX, 0.12, this.driverZ, -nx * 0.8, 0.2, -nz * 0.8, 0.34);
      }

      const swing = Math.sin(this.driverWalkPhase) * 0.65;
      this.driver.leftLeg.rotation.x = swing;
      this.driver.rightLeg.rotation.x = -swing;
      this.driver.leftArm.rotation.x = -swing * 0.8;
      this.driver.rightArm.rotation.x = swing * 0.8;
      this.driver.bodyGroup.position.y = Math.abs(Math.cos(this.driverWalkPhase)) * 0.08;
    } else {
      const idleDamp = 1 - Math.exp(-dt * 10);
      this.driver.leftLeg.rotation.x *= 1 - idleDamp;
      this.driver.rightLeg.rotation.x *= 1 - idleDamp;
      this.driver.leftArm.rotation.x *= 1 - idleDamp;
      this.driver.rightArm.rotation.x *= 1 - idleDamp;
      this.driver.bodyGroup.position.y *= 1 - idleDamp;
    }

    this.driver.root.position.set(this.driverX, 0.04, this.driverZ);
    this.driver.root.rotation.y = this.driverYaw;
  }

  private computeContextualAction(): ContextualAction {
    const px = this.playerMode === 'driving' ? this.truckX : this.driverX;
    const pz = this.playerMode === 'driving' ? this.truckZ : this.driverZ;

    if (this.playerMode === 'walking') {
      const winDist = Math.hypot(
        px - this.worldRig.serviceWindowPos.x,
        pz - this.worldRig.serviceWindowPos.z,
      );
      if (winDist <= this.worldRig.serviceWindowRadius) {
        return {
          type: 'service_window',
          label: this.pendingClaimsCount > 0 ? 'Talk to Citizen' : 'Service Window',
          sublabel:
            this.pendingClaimsCount > 0
              ? `${this.pendingClaimsCount} claimant${this.pendingClaimsCount > 1 ? 's' : ''} waiting at window`
              : 'Open Impound Dispatch Desk',
        };
      }
    }

    if (this.towedViolator) {
      const dropDist = Math.hypot(
        this.truckX - this.worldRig.dropOffCenter.x,
        this.truckZ - this.worldRig.dropOffCenter.z,
      );
      if (dropDist <= this.worldRig.dropOffRadius) {
        return {
          type: 'deposit_car',
          label: 'Unhook & Deposit',
          sublabel: `Drop off ${this.towedViolator.car.label}`,
          targetId: this.towedViolator.slotId,
        };
      }
      return {
        type: 'release_car',
        label: 'Unhook Car',
        sublabel: 'Drive to Car Dump Bay for payout',
        targetId: this.towedViolator.slotId,
      };
    }

    let nearest: ActiveViolator | null = null;
    let nearestDist = Infinity;
    for (const v of this.activeViolators) {
      if (v.state !== 'parked') continue;
      const d = Math.hypot(px - v.x, pz - v.z);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = v;
      }
    }

    if (nearest) {
      const winchReach = 9.5 + (this.winchLevel - 1) * 1.6;
      if (this.playerMode === 'driving' && nearestDist <= winchReach) {
        return {
          type: 'hook_car',
          label: 'Hook / Tow',
          sublabel: `${nearest.car.label} · ${nearest.reason}`,
          targetId: nearest.slotId,
        };
      }
      if (this.playerMode === 'walking' && nearestDist <= 5.2) {
        const truckToCar = Math.hypot(this.truckX - nearest.x, this.truckZ - nearest.z);
        if (truckToCar <= 15.0 + (this.winchLevel - 1) * 1.6) {
          return {
            type: 'hook_car',
            label: 'Hook to Truck',
            sublabel: `${nearest.car.label} · ${nearest.reason}`,
            targetId: nearest.slotId,
          };
        }
        return {
          type: 'tag_violation',
          label: 'Set GPS Pin',
          sublabel: 'Bring tow truck closer to hook',
          targetId: nearest.slotId,
        };
      }
    }

    return { type: 'none', label: '' };
  }

  private updateCamera(dt: number): void {
    // Decay camera shake trauma smoothly
    if (this.camShakeTrauma > 0) {
      this.camShakeTrauma = Math.max(0, this.camShakeTrauma - dt * 1.85);
    }

    // Cinematic Service Window close-up framing while talking to citizens
    if (this.serviceWindowFocus) {
      this.scratchTarget.set(29.2, 2.0, -13.1);
      this.scratchCamDesired.set(23.2, 3.6, -10.8);
      const damp = 1 - Math.exp(-dt * 6.5);
      this.camFocusCurrent.lerp(this.scratchTarget, damp);
      this.camera.position.lerp(this.scratchCamDesired, damp);
      this.applyCameraShakeOffset();
      this.camera.lookAt(this.camFocusCurrent);
      this.updateShadowFrustumCenter(28, -13);
      return;
    }

    if (!this.playing) {
      if (this.activePointerId === null) {
        this.titleOrbitTheta += dt * 0.11;
      }
      const radius = 38.0;
      const phi = 1.1;
      const focusX = 11.5;
      const focusY = 3.2;
      const focusZ = -13.0;
      const sinPhi = Math.sin(phi);
      this.camera.position.set(
        focusX + radius * sinPhi * Math.sin(this.titleOrbitTheta),
        focusY + radius * Math.cos(phi),
        focusZ + radius * sinPhi * Math.cos(this.titleOrbitTheta),
      );
      this.camFocusCurrent.set(focusX, focusY, focusZ);
      this.camera.lookAt(focusX, focusY, focusZ);
      this.updateShadowFrustumCenter(focusX, focusZ);
      return;
    }

    if (this.camManualTimer > 0) {
      this.camManualTimer = Math.max(0, this.camManualTimer - dt);
    } else if (this.playerMode === 'driving' && this.truckSpeed > 1.2) {
      const behindTruckYaw = normalizeAngle(this.truckYaw + Math.PI);
      const diff = normalizeAngle(behindTruckYaw - this.camYaw);
      this.camYaw = normalizeAngle(this.camYaw + diff * (1 - Math.exp(-dt * 2.8)));
    }

    const focusX = this.playerMode === 'driving' ? this.truckX : this.driverX;
    const focusY = this.playerMode === 'driving' ? 2.15 : 1.55;
    const focusZ = this.playerMode === 'driving' ? this.truckZ : this.driverZ;

    // Smoothly interpolate focus, distance & pitch so entering/exiting the truck feels silky!
    const focusDamp = 1 - Math.exp(-dt * 9.5);
    this.scratchTarget.set(focusX, focusY, focusZ);
    this.camFocusCurrent.lerp(this.scratchTarget, focusDamp);
    this.camCurrentDistance += (this.camDistance - this.camCurrentDistance) * focusDamp;
    this.camCurrentPitch += (this.camPitch - this.camCurrentPitch) * focusDamp;

    const horiz = Math.cos(this.camCurrentPitch) * this.camCurrentDistance;
    const vert = Math.sin(this.camCurrentPitch) * this.camCurrentDistance;
    this.scratchCamDesired.set(
      this.camFocusCurrent.x + Math.sin(this.camYaw) * horiz,
      this.camFocusCurrent.y + vert,
      this.camFocusCurrent.z + Math.cos(this.camYaw) * horiz,
    );

    const camDamp = 1 - Math.exp(-dt * 9.0);
    this.camera.position.lerp(this.scratchCamDesired, camDamp);
    this.applyCameraShakeOffset();
    this.camera.lookAt(this.camFocusCurrent);

    this.updateShadowFrustumCenter(focusX, focusZ);
  }

  private applyCameraShakeOffset(): void {
    if (this.camShakeTrauma <= 0.005) return;
    const shake = this.camShakeTrauma * this.camShakeTrauma * 0.42;
    const t = this.elapsedSeconds * 52;
    this.camera.position.x += Math.sin(t * 1.1) * shake;
    this.camera.position.y += Math.cos(t * 1.7) * shake * 0.7;
    this.camera.position.z += Math.sin(t * 1.3 + 1.2) * shake;
  }

  private animateWorldDetails(elapsed: number, dt: number): void {
    this.skyRig.update(elapsed);
    this.worldRig.update(elapsed, Boolean(this.towedViolator), this.pendingClaimsCount > 0);
    this.particles.update(dt);
    this.gpsGuide.update(
      elapsed,
      this.playing ? this.activeGpsRoute : [],
      this.playing ? this.activeGpsTarget : null,
    );

    const strobe = Math.sin(elapsed * (this.towedViolator ? 11.5 : 8.0));
    this.towTruck.beaconLeftMat.emissiveIntensity = strobe > 0 ? 3.2 : 0.45;
    this.towTruck.beaconRightMat.emissiveIntensity = strobe <= 0 ? 3.2 : 0.45;
    this.towTruck.beaconLight.intensity = 1.6 + Math.abs(strobe) * 1.5;

    const hazardOn = Math.sin(elapsed * 6.4) > 0;
    for (let i = 0; i < this.activeViolators.length; i++) {
      const v = this.activeViolators[i];
      for (const mat of v.car.hazardMats) {
        mat.emissiveIntensity = hazardOn ? 2.4 : 0.25;
      }
      if (v.marker.visible) {
        const isTracked = this.activeGpsTarget?.kind === 'violator' && this.activeGpsTarget.id === v.slotId;
        v.marker.position.y = 2.55 + Math.sin(elapsed * 3.4 + i) * 0.24;
        v.marker.rotation.y = elapsed * (isTracked ? 3.4 : 1.6);
        v.marker.scale.setScalar(isTracked ? 1.32 : 1.0);
      }
    }
  }

  private emitHudState(): void {
    if (!this.callbacks.onHudUpdate) return;

    const px = this.playerMode === 'driving' ? this.truckX : this.driverX;
    const pz = this.playerMode === 'driving' ? this.truckZ : this.driverZ;
    const pHeading = this.playerMode === 'driving' ? this.truckYaw : this.driverYaw;

    const distToDrop = Math.hypot(
      this.truckX - this.worldRig.dropOffCenter.x,
      this.truckZ - this.worldRig.dropOffCenter.z,
    );
    const inDropOffZone = Boolean(this.towedViolator) && distToDrop <= this.worldRig.dropOffRadius;

    let objectiveText = 'Open Phone GPS or patrol Suncrest for violators';
    let objectiveDistance: number | null = null;
    let objectiveBearingRad: number | null = null;

    if (this.activeGpsTarget) {
      const d = Math.hypot(this.activeGpsTarget.x - px, this.activeGpsTarget.z - pz);
      objectiveDistance = Math.round(d);
      objectiveBearingRad = Math.atan2(this.activeGpsTarget.x - px, this.activeGpsTarget.z - pz);
      if (this.activeGpsTarget.kind === 'impound') {
        objectiveText = inDropOffZone
          ? 'In Drop-Off Bay — Unhook & Deposit!'
          : `GPS → Car Dump Drop-Off Bay`;
      } else {
        objectiveText = `GPS → ${this.activeGpsTarget.label}`;
      }
    } else {
      let nearest: ActiveViolator | null = null;
      let bestDist = Infinity;
      for (const v of this.activeViolators) {
        if (v.state !== 'parked') continue;
        const d = Math.hypot(v.x - px, v.z - pz);
        if (d < bestDist) {
          bestDist = d;
          nearest = v;
        }
      }
      if (nearest) {
        objectiveText = `Nearby: ${nearest.reason} · ${nearest.car.label}`;
        objectiveDistance = Math.round(bestDist);
        objectiveBearingRad = Math.atan2(nearest.x - px, nearest.z - pz);
      }
    }

    const reportedMap = new Map<string, DispatchCall>();
    for (const call of this.dispatchCalls) {
      reportedMap.set(call.violatorId, call);
    }

    const blips: MinimapBlip[] = [
      {
        id: 'impound-bay',
        x: this.worldRig.dropOffCenter.x,
        z: this.worldRig.dropOffCenter.z,
        kind: 'impound',
      },
      {
        id: 'service-window',
        x: this.worldRig.serviceWindowPos.x,
        z: this.worldRig.serviceWindowPos.z,
        kind: 'window',
      },
    ];
    if (this.playerMode === 'walking') {
      blips.push({ id: 'truck', x: this.truckX, z: this.truckZ, kind: 'truck' });
    }

    const violators: ViolatorMapItem[] = [];
    for (const v of this.activeViolators) {
      if (v.state !== 'parked') continue;
      const call = reportedMap.get(v.slotId);
      const isReported = Boolean(call);
      blips.push({
        id: v.slotId,
        x: v.x,
        z: v.z,
        kind: isReported ? 'reported' : 'violator',
      });
      violators.push({
        id: v.slotId,
        carLabel: v.car.label,
        reason: v.reason,
        streetDesc: v.streetDesc,
        x: v.x,
        z: v.z,
        rewardCash: this.computeViolatorReward(v.reason, isReported),
        isReported,
        callerName: call?.callerName,
      });
    }

    const canEnterExitTruck =
      this.playerMode === 'driving' ||
      Math.hypot(this.driverX - this.truckX, this.driverZ - this.truckZ) <= 6.0;

    let impoundedBayCount = 0;
    for (const slot of this.impoundedBayCars) {
      if (slot) impoundedBayCount += 1;
    }

    // Camera forward facing yaw for the top scrolling compass bar
    const cameraForwardYaw = normalizeAngle(this.camYaw + Math.PI);

    this.callbacks.onHudUpdate({
      mode: this.playerMode,
      speedKmh: Math.round(Math.abs(this.truckSpeed) * 3.6),
      isReversing: this.truckSpeed < -0.35,
      isBraking: this.truckBraking,
      canEnterExitTruck,
      towedCarLabel: this.towedViolator?.car.label ?? null,
      towedCarViolation: this.towedViolator?.reason ?? null,
      inDropOffZone,
      distanceToDropOff: Math.round(distToDrop),
      activeViolatorsCount: violators.length,
      impoundedBayCount,
      maxImpoundBays: this.worldRig.impoundBays.length,
      pendingClaimsCount: this.pendingClaimsCount,
      action: this.currentAction,
      objectiveText,
      objectiveDistance,
      objectiveBearingRad,
      playerX: px,
      playerZ: pz,
      playerHeading: pHeading,
      truckX: this.truckX,
      truckZ: this.truckZ,
      cameraYaw: cameraForwardYaw,
      dropOffX: this.worldRig.dropOffCenter.x,
      dropOffZ: this.worldRig.dropOffCenter.z,
      blips,
      violators,
      dispatchCalls: [...this.dispatchCalls],
      incomingCall: this.incomingCall,
      unreadCallCount: this.unreadCallCount,
      gpsTarget: this.activeGpsTarget,
      gpsRoute: this.activeGpsRoute,
    });
  }

  private readonly loop = (now: number) => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDeltaMs = now - this.lastTimestamp;
    this.lastTimestamp = now;
    const dtMs = Math.min(Math.max(rawDeltaMs, 1), 60);
    const dt = dtMs * 0.001;
    this.elapsedSeconds += dt;

    if (this.playing) {
      this.stepSimulation(dt);
    }

    this.updateCamera(dt);
    this.animateWorldDetails(this.elapsedSeconds, dt);

    if (this.settings.postProcessing) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    if (this.playing) {
      this.hudAccumulatorMs += dtMs;
      if (this.hudAccumulatorMs >= 100) {
        this.emitHudState();
        this.hudAccumulatorMs = 0;
      }
    }

    this.rollingFrameMs = this.rollingFrameMs * 0.92 + dtMs * 0.08;
    this.metricsAccumulatorMs += dtMs;
    this.metricsFrameCount += 1;

    if (this.metricsAccumulatorMs >= 320) {
      const avgMs = this.metricsAccumulatorMs / this.metricsFrameCount;
      const fps = Math.round(1000 / Math.max(avgMs, 1));

      if (this.rollingFrameMs > 19.2 && this.dynamicScaleOffset < 0.65) {
        this.dynamicScaleOffset = +(this.dynamicScaleOffset + 0.1).toFixed(2);
        this.applyEffectivePixelRatio();
      } else if (this.rollingFrameMs < 13.8 && this.dynamicScaleOffset > 0) {
        this.dynamicScaleOffset = Math.max(0, +(this.dynamicScaleOffset - 0.05).toFixed(2));
        this.applyEffectivePixelRatio();
      }

      this.callbacks.onMetrics?.({
        fps,
        frameTimeMs: +avgMs.toFixed(1),
        renderWidth: Math.round(this.viewportWidth * this.effectiveDpr),
        renderHeight: Math.round(this.viewportHeight * this.effectiveDpr),
        effectiveDpr: +this.effectiveDpr.toFixed(2),
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        dynamicScaleActive: this.dynamicScaleOffset > 0.01,
      });

      this.metricsAccumulatorMs = 0;
      this.metricsFrameCount = 0;
    }
  };

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    soundEngine.silenceContinuous();
    this.resizeObserver.disconnect();
    this.input.dispose();

    const dynamicCleanup = new ResourceTracker();
    for (const v of this.activeViolators) {
      dynamicCleanup.track(v.car.root);
      dynamicCleanup.track(v.marker);
    }
    this.activeViolators.length = 0;
    dynamicCleanup.dispose();

    for (const bay of this.impoundedBayCars) {
      bay?.tracker.dispose();
    }

    this.composer.dispose();
    this.tracker.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
