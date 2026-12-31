import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type {
  ContextualAction,
  DispatchCall,
  GameplayHudState,
  GpsTarget,
  GraphicsPreset,
  GraphicsSettings,
  ImpoundDepositPayload,
  ImpoundRecord,
  KeyTurnSession,
  MinimapBlip,
  PerformanceMetrics,
  PlayerMode,
  RoutePoint,
  ShadowQuality,
  ViolationReason,
  ViolatorMapItem,
} from '../types/game';
import { setMaxTextureAnisotropy } from '../scene/texturesAndMaterials';
import { createStylizedSkyDome, type StylizedSkyRig } from '../scene/skyDome';
import {
  buildOpenCityNeighborhood,
  CITY_ROAD_AXES,
  IMPOUND_LOT_Y,
  OFFICE_FLOOR_Y,
  ROAD_ASPHALT_Y,
  SIDEWALK_TOP_Y,
  type OpenCityWorldRig,
  type ViolationSpawnSlot,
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
import {
  createAmbientCityTraffic,
  type AmbientCityRig,
  type WitnessableViolator,
} from './AmbientCityTraffic';
import type { DynamicCircleObstacle } from './SpatialCollision';
import { InputManager } from './InputManager';
import { computeCityRoute } from './cityRouter';
import { createCitizenDispatchCall } from './dispatchCalls';
import { soundEngine } from './soundEffects';

/** Shadow map resolution by quality preset (Low 1024, Medium 2048, High 2048, Ultra 4096). */
const SHADOW_MAP_SIZES: Record<ShadowQuality, number> = {
  off: 0,
  low: 1024,
  medium: 2048,
  high: 2048,
  ultra: 4096,
};

/** Dynamic DPR caps by preset so iPad Pro M4 hits 1080p+ @ 60 FPS and phones scale cleanly. */
const PRESET_MAX_DPR: Record<GraphicsPreset, number> = {
  low: 1.0,
  medium: 1.25,
  high: 1.6,
  ultra: 2.0,
};

/** Strict 1-call-at-a-time & rare realistic 5–10 minute respawn pacing */
const MAX_ACTIVE_VIOLATORS = 1;
const MAX_QUEUED_CALLS = 1;
const VIOLATOR_SPAWN_MIN_SEC = 300;
const VIOLATOR_SPAWN_MAX_SEC = 600;

const TRUCK_RADIUS = 1.6;
const DRIVER_RADIUS = 0.35;
const CAR_COLLIDER_RADIUS = 1.38;

interface ActiveViolator {
  slotId: string;
  car: StylizedCarRig;
  marker: THREE.Group;
  reason: ViolationReason;
  streetDesc: string;
  x: number;
  z: number;
  yaw: number;
  state: 'parked' | 'hooking' | 'towed';
  suspensionDip: number;
}

export interface GameWorldCallbacks {
  onMetrics?: (metrics: PerformanceMetrics) => void;
  onHudUpdate?: (hud: GameplayHudState) => void;
  onImpoundDeposit?: (payload: ImpoundDepositPayload) => void;
  onOpenServiceWindow?: () => void;
  onCollectCashBox?: () => void;
  onStartKeyTurn?: (session: KeyTurnSession) => void;
  onTogglePhone?: () => void;
  onToast?: (message: string) => void;
}

function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class GameWorldEngine {
  private readonly container: HTMLElement;
  private readonly tracker = new ResourceTracker();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly shadowHalf = 58;
  private readonly lightRight = new THREE.Vector3();
  private readonly lightUp = new THREE.Vector3();
  private readonly lightForward = new THREE.Vector3();

  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly skyRig: StylizedSkyRig;
  private readonly worldRig: OpenCityWorldRig;
  private readonly ambientCity: AmbientCityRig;
  private readonly gpsGuide: GpsRouteGuideRig;
  private readonly particles: ParticleEffectsRig;
  private readonly towTruck: TowTruckRig;
  private readonly driver: DriverCharacterRig;
  private readonly input: InputManager;
  private readonly resizeObserver: ResizeObserver;

  private readonly dynamicCableMesh: THREE.Mesh;
  private readonly dynamicHookMesh: THREE.Mesh;

  private settings: GraphicsSettings;
  private callbacks: GameWorldCallbacks;
  private disposed = false;
  private rafId = 0;

  // Game mode, close-up cameras & progression levels
  private playing = false;
  private serviceWindowFocus = false;
  private keyTurnSession: KeyTurnSession | null = null;
  private playerMode: PlayerMode = 'driving';
  private payoutLevel = 1;
  private truckLevel = 1;
  private winchLevel = 1;
  private pendingClaimsCount = 0;
  private pendingCashBoxAmount = 0;
  private impoundRecordSeq = 1;

  // Tow truck physics state (parked cleanly in northbound lane outside Impound Yard!)
  private truckX = 3.5;
  private truckZ = -13.5;
  private truckYaw = 0;
  private truckSpeed = 0;
  private truckSteerAngle = 0;
  private truckWheelSpin = 0;
  private truckPitch = 0;
  private truckRoll = 0;
  private truckBraking = false;
  private boomElevation = 0;
  private dustEmitTimer = 0;
  private impactSoundCooldown = 0;

  // On-foot driver physics state
  private driverX = 0.8;
  private driverZ = -13.5;
  private driverYaw = 0;
  private driverWalkPhase = 0;
  private lastFootstepStep = 0;

  // 4-step manual towing state machine
  private hookingTarget: ActiveViolator | null = null;
  private hookingProgress = 0;
  private unhookingProgress = 0;
  private isUnhookingForDeposit = false;

  // Strict 1-active-violator / 1-active-call state
  private readonly activeViolators: ActiveViolator[] = [];
  private readonly impoundedBayCars: Array<{ car: StylizedCarRig; tracker: ResourceTracker } | null> = [];
  private nextBayIndex = 4; // Bays 0..3 pre-occupied with realistic impounded cars!
  private towedViolator: ActiveViolator | null = null;
  private nextViolatorSpawnTimer = 360;
  private witnessCallCooldown = 6.0; // quick initial witness call so player immediately sees how calls work!
  private slotRotationIdx = 0;

  private dispatchCalls: DispatchCall[] = [];
  private incomingCall: DispatchCall | null = null;
  private incomingCallTimer = 0;
  private unreadCallCount = 0;
  private activeGpsTarget: GpsTarget | null = null;
  private activeGpsRoute: RoutePoint[] = [];
  private routeRecalcAccumulator = 0;

  // Camera state
  private titleOrbitTheta = 0.45;
  private camYaw = Math.PI;
  private camPitch = 0.34;
  private camDistance = 14.0;
  private camCurrentDistance = 14.0;
  private camCurrentPitch = 0.34;
  private camShakeTrauma = 0;
  private camManualTimer = 0;
  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Scratch vectors (zero per-frame heap allocations)
  private readonly scratchTarget = new THREE.Vector3();
  private readonly camFocusCurrent = new THREE.Vector3(3.5, 2.0, -13.5);
  private readonly scratchCamDesired = new THREE.Vector3();
  private readonly scratchBoomWorld = new THREE.Vector3();
  private readonly scratchCarTowWorld = new THREE.Vector3();
  private readonly scratchCableMid = new THREE.Vector3();
  private readonly scratchCableDir = new THREE.Vector3();
  private readonly scratchUp = new THREE.Vector3(0, 1, 0);
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly dynamicObstaclesBuf: DynamicCircleObstacle[] = [];
  private readonly witnessBuf: WitnessableViolator[] = [];

  // Telemetry & DRS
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

    // 1. WebGL2 Renderer with strict production defaults
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    // Three.js r188+ uses PCFShadowMap (PCFSoftShadowMap was deprecated in r186 and logs a WebGL warning)
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    setMaxTextureAnisotropy(this.renderer.capabilities.getMaxAnisotropy());

    const canvas = this.renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Hookline 3D living city and tow truck viewport');
    this.container.appendChild(canvas);

    // 2. Scene & Horizon-Matched Atmospheric FogExp2
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xcde2f2, 0.0032);

    // 3. Camera strictly configured: fov 58, near 0.5, far 650 (anti-z-fighting!)
    this.camera = new THREE.PerspectiveCamera(
      58,
      this.viewportWidth / this.viewportHeight,
      0.5,
      650,
    );

    // 4. HDR Rayleigh/Mie Sky Dome + PMREM Environment Reflections
    this.skyRig = createStylizedSkyDome();
    this.scene.add(this.skyRig.mesh);
    this.tracker.track(this.skyRig.mesh);

    const envTarget = this.skyRig.createEnvironmentMap(this.renderer);
    this.tracker.track(envTarget);
    this.scene.environment = envTarget.texture;
    this.scene.environmentIntensity = 1.0;

    // 5. Cool Sky / Warm Asphalt HemisphereLight + Texel-Snapped Sun DirectionalLight
    const hemi = new THREE.HemisphereLight(0xaad4ff, 0x4b463d, 0.85);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff1d2, 2.75);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 220;
    this.sunLight.shadow.camera.left = -this.shadowHalf;
    this.sunLight.shadow.camera.right = this.shadowHalf;
    this.sunLight.shadow.camera.top = this.shadowHalf;
    this.sunLight.shadow.camera.bottom = -this.shadowHalf;
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.045;
    this.sunLight.shadow.radius = 2.6;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.lightForward.copy(this.skyRig.sunDirection).normalize();
    this.lightRight.crossVectors(new THREE.Vector3(0, 1, 0), this.lightForward).normalize();
    this.lightUp.crossVectors(this.lightForward, this.lightRight).normalize();
    this.updateShadowFrustumCenter(0, 0);

    // 6. Non-Overlapping 4x4 City, 8-Bay Impound Yard & Walkable Impound Office
    this.worldRig = buildOpenCityNeighborhood();
    this.scene.add(this.worldRig.group);
    this.tracker.track(this.worldRig.group);

    for (let i = 0; i < this.worldRig.impoundBays.length; i++) {
      this.impoundedBayCars.push(null);
    }

    // 7. Bezier Lane-Centered AI Traffic (16 cars) & Realistic Pedestrians (20 NPCs)
    this.ambientCity = createAmbientCityTraffic();
    this.scene.add(this.ambientCity.group);
    this.tracker.track(this.ambientCity.group);

    // 8. Pooled 3D Glowing GPS Route Chevrons & Light Beacon
    this.gpsGuide = createGpsRouteGuide();
    this.scene.add(this.gpsGuide.group);
    this.tracker.track(this.gpsGuide.group);

    // 9. Pooled 3D Tire Dust & Hook Spark Particles
    this.particles = createParticleEffects();
    this.scene.add(this.particles.mesh);
    this.tracker.track(this.particles.mesh);

    // 10. Hero Commercial Tow Truck (Hollow Cab, Clear Windows, Doors, Interior)
    this.towTruck = buildDrivableTowTruck();
    this.towTruck.root.position.set(this.truckX, ROAD_ASPHALT_Y, this.truckZ);
    this.towTruck.root.rotation.y = this.truckYaw;
    this.scene.add(this.towTruck.root);
    this.tracker.track(this.towTruck.root);

    // 10b. Dynamic Braided Steel Tow Cable & Forged J-Hook
    const cableMat = new THREE.MeshStandardMaterial({
      color: 0xc8d2dc,
      roughness: 0.28,
      metalness: 0.92,
    });
    this.dynamicCableMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.035, 1.0, 8),
      cableMat,
    );
    this.dynamicCableMesh.visible = false;
    this.dynamicCableMesh.castShadow = true;
    this.scene.add(this.dynamicCableMesh);
    this.tracker.track(this.dynamicCableMesh);

    this.dynamicHookMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.18, 0.052, 8, 16, Math.PI * 1.5),
      cableMat,
    );
    this.dynamicHookMesh.visible = false;
    this.scene.add(this.dynamicHookMesh);
    this.tracker.track(this.dynamicHookMesh);

    // 11. Playable 1.72m Detailed-Face Driver Character
    this.driver = buildDriverCharacter();
    this.driver.root.visible = false;
    this.scene.add(this.driver.root);
    this.tracker.track(this.driver.root);

    // 12. Spawn Initial Single Visibly Malparked Car (Strict 1-Call-at-a-Time!)
    this.spawnInitialViolator();
    this.nextViolatorSpawnTimer = this.randomSpawnInterval();

    // 13. Subtle Selective Post-Processing (High/Ultra only: threshold 0.94, strength 0.16!)
    const renderTarget = new THREE.WebGLRenderTarget(this.viewportWidth, this.viewportHeight, {
      samples: 4,
      type: THREE.HalfFloatType,
    });
    this.tracker.track(renderTarget);

    this.composer = new EffectComposer(this.renderer, renderTarget);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, this.viewportWidth / 2), Math.max(1, this.viewportHeight / 2)),
      0.16,
      0.35,
      0.94,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // 14. Input Manager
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

  private randomSpawnInterval(): number {
    return VIOLATOR_SPAWN_MIN_SEC + Math.random() * (VIOLATOR_SPAWN_MAX_SEC - VIOLATOR_SPAWN_MIN_SEC);
  }

  public setProfileLevels(truckLevel: number, winchLevel: number, payoutLevel: number): void {
    this.truckLevel = Math.max(1, truckLevel);
    this.winchLevel = Math.max(1, winchLevel);
    this.payoutLevel = Math.max(1, payoutLevel);
  }

  public setPendingClaimsCount(count: number): void {
    const prev = this.pendingClaimsCount;
    this.pendingClaimsCount = Math.max(0, count);
    if (this.pendingClaimsCount > prev) {
      this.worldRig.triggerCustomerArrival();
      soundEngine.playNpcBell();
    } else if (this.pendingClaimsCount === 0 && this.pendingCashBoxAmount === 0) {
      this.worldRig.triggerCustomerDeparture();
    }
    if (this.playing) this.emitHudState();
  }

  public setPendingCashBoxAmount(amount: number): void {
    this.pendingCashBoxAmount = Math.max(0, amount);
    if (this.playing) this.emitHudState();
  }

  public triggerCashBoxOpened(): void {
    this.worldRig.openCashBoxDrawer();
    this.particles.emitBurst(
      this.worldRig.cashBoxPos.x,
      this.worldRig.cashBoxPos.y + 0.35,
      this.worldRig.cashBoxPos.z,
      0x48e08a,
      14,
    );
    if (this.pendingClaimsCount === 0) {
      this.worldRig.triggerCustomerDeparture();
    } else {
      this.worldRig.triggerCustomerArrival();
    }
  }

  /** Interactive Close-Up Key-Turn Controls */
  public setKeyTurnFocus(session: KeyTurnSession | null): void {
    this.keyTurnSession = session;
    if (session) {
      soundEngine.silenceContinuous();
      this.worldRig.setStaffKeyVisual(true, 0, session.fromStaffSide);
    } else {
      this.worldRig.setStaffKeyVisual(false, 0, false);
    }
  }

  public setKeyTurnProgress(progress: number): void {
    if (!this.keyTurnSession) return;
    const clamped = Math.max(0, Math.min(1, progress));
    const dir = this.keyTurnSession.mode === 'unlock' ? 1 : -1;
    this.worldRig.setStaffKeyVisual(true, dir * clamped * (Math.PI * 0.55), this.keyTurnSession.fromStaffSide);
  }

  public completeKeyTurn(mode: 'unlock' | 'lock'): void {
    const locked = mode === 'lock';
    this.worldRig.setStaffDoorLocked(locked);
    this.worldRig.setStaffKeyVisual(false, 0, false);
    this.keyTurnSession = null;
    this.callbacks.onToast?.(
      locked
        ? 'Staff door locked securely behind you.'
        : 'Staff door unlocked — step behind the counter!',
    );
    this.emitHudState();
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
    if (active) soundEngine.silenceContinuous();
  }

  public setPlaying(playing: boolean): void {
    this.playing = playing;
    this.input.setEnabled(playing);
    if (playing) {
      this.camYaw = normalizeAngle(this.truckYaw + Math.PI);
      this.camPitch = this.playerMode === 'driving' ? 0.34 : 0.3;
      this.camDistance = this.playerMode === 'driving' ? 14.0 : 7.4;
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

    for (const call of this.dispatchCalls) {
      if (call.violatorId === violator.slotId) call.isAccepted = true;
    }
    if (this.incomingCall?.violatorId === violator.slotId) this.incomingCall = null;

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
    if (this.incomingCall?.id === callId) this.incomingCall = null;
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
    const base = 135;
    const severityBonus =
      reason === 'Fire Hydrant Zone' || reason === 'Blocking Crosswalk' ? 30 : 0;
    const callBonus = isReported ? 40 : 0;
    return Math.round((base + severityBonus + callBonus) * mult);
  }

  /** Strict 1-Call-at-a-Time Witness Dispatch Report */
  private handleWitnessReport(violatorId: string, witnessName: string): void {
    if (this.dispatchCalls.length >= MAX_QUEUED_CALLS) return;
    if (this.dispatchCalls.some((c) => c.violatorId === violatorId)) return;

    const violator = this.activeViolators.find(
      (v) => v.slotId === violatorId && v.state === 'parked',
    );
    if (!violator) return;

    const rewardCash = this.computeViolatorReward(violator.reason, true);
    const call = createCitizenDispatchCall({
      violatorId: violator.slotId,
      carLabel: violator.car.label,
      reason: violator.reason,
      streetDesc: violator.streetDesc,
      x: violator.x,
      z: violator.z,
      rewardCash,
      witnessName,
    });

    this.dispatchCalls = [call];
    this.incomingCall = call;
    this.incomingCallTimer = 15.0;
    this.unreadCallCount = 1;
    this.witnessCallCooldown = 45;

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

  private getGroundY(x: number, z: number): number {
    const b = this.worldRig.officeInteriorBounds;
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
      return OFFICE_FLOOR_Y;
    }
    // Impound lot block (+7..+47, -47..-7) sits cleanly at IMPOUND_LOT_Y = 0.02
    if (x >= 7 && x <= 47 && z >= -47 && z <= -7) {
      return IMPOUND_LOT_Y;
    }
    const onRoadX = CITY_ROAD_AXES.some((ax) => Math.abs(x - ax) < 7.0);
    const onRoadZ = CITY_ROAD_AXES.some((az) => Math.abs(z - az) < 7.0);
    return onRoadX || onRoadZ ? ROAD_ASPHALT_Y : SIDEWALK_TOP_Y;
  }

  private isInsideImpoundOffice(x: number, z: number): boolean {
    const b = this.worldRig.officeInteriorBounds;
    return x >= b.minX - 0.5 && x <= b.maxX + 0.5 && z >= b.minZ - 0.5 && z <= b.maxZ + 0.5;
  }

  private getTruckRearWinchWorld(): { x: number; z: number } {
    return {
      x: this.truckX - Math.sin(this.truckYaw) * 3.85,
      z: this.truckZ - Math.cos(this.truckYaw) * 3.85,
    };
  }

  private getViolatorFrontBumperWorld(v: ActiveViolator): { x: number; z: number } {
    const hl = v.car.halfLength + 0.16;
    return {
      x: v.x + Math.sin(v.yaw) * hl,
      z: v.z + Math.cos(v.yaw) * hl,
    };
  }

  public toggleEnterExitTruck(): void {
    if (!this.playing || this.hookingTarget || this.unhookingProgress > 0 || this.keyTurnSession) return;

    if (this.playerMode === 'driving') {
      this.truckSpeed = 0;
      this.truckBraking = false;

      const sinY = Math.sin(this.truckYaw);
      const cosY = Math.cos(this.truckYaw);
      const candidates: Array<[number, number]> = [
        [this.truckX + cosY * 2.4 + sinY * 1.0, this.truckZ - sinY * 2.4 + cosY * 1.0],
        [this.truckX - cosY * 2.4 + sinY * 1.0, this.truckZ + sinY * 2.4 + cosY * 1.0],
        [this.truckX + sinY * 4.4, this.truckZ + cosY * 4.4],
      ];

      let chosenX = candidates[0][0];
      let chosenZ = candidates[0][1];
      for (const [cx, cz] of candidates) {
        const res = this.worldRig.collision.resolveCircle(
          cx,
          cz,
          DRIVER_RADIUS,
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
      const gy = this.getGroundY(this.driverX, this.driverZ);
      this.driver.root.position.set(this.driverX, gy, this.driverZ);
      this.driver.root.rotation.y = this.driverYaw;
      this.driver.root.visible = true;
      this.playerMode = 'walking';
      this.camDistance = 7.2;
      this.camPitch = 0.3;
      soundEngine.silenceContinuous();
      soundEngine.playDoorOpen();
      this.particles.emitDust(this.driverX, gy + 0.18, this.driverZ, 0, 0.28, 0, 0.55);
      this.recomputeGpsRoute();
      this.emitHudState();
      return;
    }

    const dist = Math.hypot(this.driverX - this.truckX, this.driverZ - this.truckZ);
    if (dist <= 5.6) {
      this.playerMode = 'driving';
      this.driver.root.visible = false;
      this.camDistance = 14.0;
      this.camPitch = 0.34;
      this.camManualTimer = 0;
      soundEngine.playDoorClose();
      this.recomputeGpsRoute();
      this.emitHudState();
    } else {
      this.callbacks.onToast?.('Walk closer to your tow truck cab to climb in.');
    }
  }

  public triggerPrimaryAction(): void {
    if (!this.playing || this.hookingTarget || this.unhookingProgress > 0 || this.keyTurnSession) return;
    const action = this.currentAction;
    if (action.type === 'none') return;

    if (action.type === 'staff_door') {
      const locked = this.worldRig.isStaffDoorLocked();
      const fromStaffSide = this.driverX > this.worldRig.staffDoorPos.x;
      this.callbacks.onStartKeyTurn?.({
        mode: locked ? 'unlock' : 'lock',
        fromStaffSide,
      });
      return;
    }

    if (action.type === 'cash_box') {
      soundEngine.playCashRegister();
      this.callbacks.onCollectCashBox?.();
      return;
    }

    if (action.type === 'service_window') {
      this.callbacks.onOpenServiceWindow?.();
      return;
    }

    if (action.type === 'hook_car' && action.targetId && this.playerMode === 'walking') {
      const target = this.activeViolators.find(
        (v) => v.slotId === action.targetId && v.state === 'parked',
      );
      if (!target || this.towedViolator) return;

      target.state = 'hooking';
      this.hookingTarget = target;
      this.hookingProgress = 0.001;
      soundEngine.playHookLatch();
      this.callbacks.onToast?.(`Attaching steel tow cable to ${target.car.label}…`);
      this.emitHudState();
      return;
    }

    if (action.type === 'tag_violation' && action.targetId) {
      this.setGpsWaypoint('violator', action.targetId);
      this.callbacks.onToast?.('Back your tow truck rear winch within 6.5m, then exit to attach hook!');
      return;
    }

    if (action.type === 'deposit_car' && this.towedViolator && this.playerMode === 'walking') {
      this.isUnhookingForDeposit = true;
      this.unhookingProgress = 0.001;
      soundEngine.playUnhookClank();
      return;
    }

    if (action.type === 'release_car' && this.towedViolator && this.playerMode === 'walking') {
      this.isUnhookingForDeposit = false;
      this.unhookingProgress = 0.001;
      soundEngine.playUnhookClank();
    }
  }

  private finishManualHookUp(target: ActiveViolator): void {
    target.state = 'towed';
    target.marker.visible = false;
    target.car.bodyGroup.rotation.z = 0; // clear any curb tilt once lifted
    target.suspensionDip = 1.0;
    this.towedViolator = target;
    this.hookingTarget = null;
    this.hookingProgress = 0;

    this.triggerCameraShake(0.35);
    const bumper = this.getViolatorFrontBumperWorld(target);
    this.particles.emitBurst(bumper.x, 0.68, bumper.z, 0xffbe3b, 16);
    soundEngine.playHookLatch();

    this.activeGpsTarget = {
      kind: 'impound',
      id: 'car-dump',
      label: 'Car Dump Drop-Off Bay',
      sublabel: `Hauling ${target.car.label}`,
      x: this.worldRig.dropOffCenter.x,
      z: this.worldRig.dropOffCenter.z,
    };
    this.recomputeGpsRoute();
    this.callbacks.onToast?.('Hook latched! Climb into your truck and haul to the Car Dump.');
    this.emitHudState();
  }

  private finishManualUnhook(): void {
    const target = this.towedViolator;
    this.unhookingProgress = 0;
    if (!target) return;

    if (this.isUnhookingForDeposit) {
      this.depositTowedCar();
      return;
    }

    target.state = 'parked';
    target.car.bodyGroup.position.y = 0;
    target.car.bodyGroup.rotation.x = 0;
    target.marker.visible = true;
    target.marker.position.set(target.x, 2.5, target.z);
    this.towedViolator = null;
    this.particles.emitDust(target.x, 0.3, target.z, 0, 0.5, 0, 0.8);
    if (this.activeGpsTarget?.kind === 'impound') {
      this.activeGpsTarget = null;
      this.activeGpsRoute = [];
    }
    this.callbacks.onToast?.(`Unhooked ${target.car.label}.`);
    this.emitHudState();
  }

  private depositTowedCar(): void {
    const deposited = this.towedViolator;
    if (!deposited) return;

    this.towedViolator = null;
    soundEngine.playCashRegister();
    this.triggerCameraShake(0.3);
    this.particles.emitBurst(
      this.worldRig.dropOffCenter.x,
      0.95,
      this.worldRig.dropOffCenter.z,
      0x48e08a,
      18,
    );

    const matchedCall = this.dispatchCalls.find((c) => c.violatorId === deposited.slotId);
    const wasDispatchCall = Boolean(matchedCall);
    if (matchedCall) {
      this.dispatchCalls = [];
      this.incomingCall = null;
      this.unreadCallCount = 0;
    }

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

    // Park newly impounded vehicle in open bays 4..7 (preserving the 4 pre-occupied bays 0..3!)
    const dynamicBayCount = Math.max(1, this.worldRig.impoundBays.length - 4);
    const bayIdx = 4 + ((this.nextBayIndex - 4) % dynamicBayCount);
    this.nextBayIndex += 1;

    const existing = this.impoundedBayCars[bayIdx];
    if (existing) {
      this.scene.remove(existing.car.root);
      existing.tracker.dispose();
    }

    const slot = this.worldRig.violationSpawnSlots.find((s) => s.id === deposited.slotId);
    const bay = this.worldRig.impoundBays[bayIdx];
    const parkedCar = buildStylizedVehicle({
      style: slot?.style ?? 'sedan',
      color: slot?.color ?? 0xd93628,
      label: deposited.car.label,
      hazardLights: false,
    });
    parkedCar.root.position.set(bay.x, IMPOUND_LOT_Y, bay.z);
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

    // Physically spawn citizen walking into the Impound Office!
    this.worldRig.triggerCustomerArrival();

    this.callbacks.onImpoundDeposit?.({
      record,
      cashEarned,
      reputationEarned,
      wasDispatchCall,
    });

    // Realistic quiet cooldown (5–10 minutes) before the next malparked car appears!
    this.nextViolatorSpawnTimer = this.randomSpawnInterval();
    this.emitHudState();
  }

  /** Spawns 1 initial visibly malparked car near Downtown/Commercial so player has an immediate job. */
  private spawnInitialViolator(): void {
    const slots = this.worldRig.violationSpawnSlots;
    if (slots.length === 0) return;
    // Start with the first visibly dramatic malparked car (crosswalk straddler or double-parked lane blocker)
    this.spawnSingleViolator(slots[0]);
    this.slotRotationIdx = 1;
  }

  private trySpawnOneRareViolator(): void {
    if (this.activeViolators.length >= MAX_ACTIVE_VIOLATORS) return;
    const slots = this.worldRig.violationSpawnSlots;
    const px = this.playerMode === 'driving' ? this.truckX : this.driverX;
    const pz = this.playerMode === 'driving' ? this.truckZ : this.driverZ;

    for (let attempt = 0; attempt < slots.length; attempt++) {
      const slot = slots[(this.slotRotationIdx + attempt) % slots.length];
      if (Math.hypot(slot.x - px, slot.z - pz) >= 48) {
        this.slotRotationIdx = (this.slotRotationIdx + attempt + 1) % slots.length;
        this.spawnSingleViolator(slot);
        return;
      }
    }
  }

  private spawnSingleViolator(slot: ViolationSpawnSlot): void {
    const car = buildStylizedVehicle({
      style: slot.style,
      color: slot.color,
      label: slot.label,
      hazardLights: true,
    });
    const gy = slot.reason === 'Parked on Sidewalk' ? ROAD_ASPHALT_Y + 0.08 : ROAD_ASPHALT_Y;
    car.root.position.set(slot.x, gy, slot.z);
    car.root.rotation.y = slot.rotY;
    if (slot.curbTiltZ) car.bodyGroup.rotation.z = slot.curbTiltZ;
    this.scene.add(car.root);

    const marker = buildViolationMarker();
    marker.position.set(slot.x, 2.45, slot.z);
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
      suspensionDip: 0,
    });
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
        next.shadows === 'ultra' ? 3.2 : next.shadows === 'high' ? 2.5 : 1.8;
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

    // Selective subtle bloom (strength 0.16, radius 0.35, threshold 0.94)
    this.bloomPass.strength = next.preset === 'ultra' ? 0.18 : 0.16;
    this.bloomPass.radius = 0.35;
    this.bloomPass.threshold = 0.94;
    this.applyEffectivePixelRatio();
  }

  private getTargetPixelRatio(): number {
    const maxCap = PRESET_MAX_DPR[this.settings.preset];
    const deviceDpr = Math.min(window.devicePixelRatio || 1, 2.0);
    const desired = Math.min(maxCap, this.settings.resolutionScale * Math.max(deviceDpr * 0.85, 1.0));
    return Math.max(0.6, desired);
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
      if (this.activePointerId !== null || this.keyTurnSession) return;
      this.activePointerId = e.pointerId;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerId !== this.activePointerId || this.keyTurnSession) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;

      if (this.playing) {
        this.camYaw = normalizeAngle(this.camYaw - dx * 0.0065);
        this.camPitch = Math.min(0.95, Math.max(0.14, this.camPitch + dy * 0.005));
        this.camManualTimer = 2.6;
      } else {
        this.titleOrbitTheta -= dx * 0.005;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerId !== this.activePointerId) return;
      this.activePointerId = null;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    };

    const onWheel = (e: WheelEvent) => {
      if (!this.playing || this.keyTurnSession) return;
      e.preventDefault();
      const minD = this.playerMode === 'driving' ? 9.5 : 4.0;
      const maxD = this.playerMode === 'driving' ? 21.0 : 12.0;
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

  /**
   * Texel-snapped directional shadow stabilization:
   * Quantizes light target position to exact shadow-map texel multiples
   * (`texelWorldSize = (shadowHalf * 2) / mapSize`) and places sun at `target + sunDir * 95`.
   */
  private updateShadowFrustumCenter(x: number, z: number): void {
    const mapSize = Math.max(1024, SHADOW_MAP_SIZES[this.settings.shadows] || 2048);
    const texelSize = (this.shadowHalf * 2) / mapSize;

    const u = x * this.lightRight.x + z * this.lightRight.z;
    const v = x * this.lightUp.x + z * this.lightUp.z;
    const snappedU = Math.round(u / texelSize) * texelSize;
    const snappedV = Math.round(v / texelSize) * texelSize;
    const du = snappedU - u;
    const dv = snappedV - v;

    const tx = x + this.lightRight.x * du + this.lightUp.x * dv;
    const ty = this.lightRight.y * du + this.lightUp.y * dv;
    const tz = z + this.lightRight.z * du + this.lightUp.z * dv;

    this.sunLight.target.position.set(tx, ty, tz);
    this.sunLight.position
      .copy(this.lightForward)
      .multiplyScalar(95)
      .add(this.sunLight.target.position);
  }

  private buildDynamicObstacles(excludeTruck: boolean): DynamicCircleObstacle[] {
    this.dynamicObstaclesBuf.length = 0;

    const traffic = this.ambientCity.getTrafficObstacles();
    for (let i = 0; i < traffic.length; i++) this.dynamicObstaclesBuf.push(traffic[i]);

    for (let i = 0; i < this.activeViolators.length; i++) {
      const v = this.activeViolators[i];
      if (v.state === 'parked') {
        this.dynamicObstaclesBuf.push({ x: v.x, z: v.z, radius: CAR_COLLIDER_RADIUS });
      }
    }

    if (!excludeTruck) {
      this.dynamicObstaclesBuf.push({
        x: this.truckX,
        z: this.truckZ,
        radius: TRUCK_RADIUS * 0.92,
      });
    }
    return this.dynamicObstaclesBuf;
  }

  private stepSimulation(dt: number): void {
    const input = this.input.sample();
    if (this.impactSoundCooldown > 0) this.impactSoundCooldown -= dt;

    if (this.keyTurnSession) {
      soundEngine.silenceContinuous();
      return;
    }

    if (Math.abs(input.lookX) > 0.02 || Math.abs(input.lookY) > 0.02) {
      this.camYaw = normalizeAngle(this.camYaw - input.lookX * dt * 2.2);
      this.camPitch = Math.min(0.95, Math.max(0.14, this.camPitch + input.lookY * dt * 1.4));
      this.camManualTimer = 2.4;
    }

    if (this.hookingTarget) {
      const hookRate = 0.88 * (1 + (this.winchLevel - 1) * 0.2);
      this.hookingProgress = Math.min(1, this.hookingProgress + dt * hookRate);
      const bumper = this.getViolatorFrontBumperWorld(this.hookingTarget);
      const faceYaw = Math.atan2(bumper.x - this.driverX, bumper.z - this.driverZ);
      this.driverYaw = normalizeAngle(
        this.driverYaw + normalizeAngle(faceYaw - this.driverYaw) * Math.min(1, dt * 12),
      );
      this.driver.root.rotation.y = this.driverYaw;
      this.driver.leftArm.rotation.x = -0.9 - Math.sin(this.hookingProgress * Math.PI * 3) * 0.25;
      this.driver.rightArm.rotation.x = -1.05 + Math.sin(this.hookingProgress * Math.PI * 3) * 0.25;
      this.driver.bodyGroup.position.y = -0.14 * Math.sin(this.hookingProgress * Math.PI);
      this.towTruck.winchDrum.rotation.x += dt * 7.5;
      if (this.hookingProgress >= 1) this.finishManualHookUp(this.hookingTarget);
    } else if (this.unhookingProgress > 0) {
      this.unhookingProgress = Math.min(1, this.unhookingProgress + dt * 1.35);
      this.driver.leftArm.rotation.x = -0.85;
      this.driver.rightArm.rotation.x = -0.95;
      this.towTruck.winchDrum.rotation.x -= dt * 7.5;
      if (this.unhookingProgress >= 1) this.finishManualUnhook();
    } else if (this.playerMode === 'driving') {
      this.stepTruckDriving(dt, input.moveX, input.moveY, input.brake);
    } else {
      this.stepDriverWalking(dt, input.moveX, input.moveY);
      this.truckSpeed *= Math.max(0, 1 - dt * 5.0);
    }

    const targetBoom = this.towedViolator ? 1 : this.hookingTarget ? 0.35 : 0;
    const winchSpeed = 5.5 * (1 + (this.winchLevel - 1) * 0.25);
    this.boomElevation += (targetBoom - this.boomElevation) * (1 - Math.exp(-dt * winchSpeed));
    this.towTruck.boomPivot.rotation.x = this.boomElevation * 0.22;

    if (this.towedViolator) this.stepTowedCar(dt, this.towedViolator);
    this.updateDynamicTowCable();
    this.updateRearAlignmentGuide();

    // Rare 5–10 minute violator spawner when city is clear (strict 1-at-a-time!)
    if (this.activeViolators.length < MAX_ACTIVE_VIOLATORS) {
      this.nextViolatorSpawnTimer -= dt;
      if (this.nextViolatorSpawnTimer <= 0) {
        this.trySpawnOneRareViolator();
        this.nextViolatorSpawnTimer = this.randomSpawnInterval();
      }
    }

    if (this.witnessCallCooldown > 0) this.witnessCallCooldown -= dt;
    if (this.incomingCall) {
      this.incomingCallTimer -= dt;
      if (this.incomingCallTimer <= 0) this.incomingCall = null;
    }

    if (this.activeGpsTarget) {
      this.routeRecalcAccumulator += dt;
      if (this.routeRecalcAccumulator >= 0.25) {
        this.recomputeGpsRoute();
        this.routeRecalcAccumulator = 0;
      }
    }

    this.currentAction = this.computeContextualAction();
  }

  private updateDynamicTowCable(): void {
    const activeCar = this.towedViolator ?? this.hookingTarget;
    if (!activeCar) {
      this.dynamicCableMesh.visible = false;
      this.dynamicHookMesh.visible = false;
      this.towTruck.hangingHookGroup.visible = true;
      return;
    }

    this.towTruck.hangingHookGroup.visible = false;
    this.towTruck.root.updateMatrixWorld(true);
    activeCar.car.root.updateMatrixWorld(true);

    this.scratchBoomWorld.copy(this.towTruck.boomTipLocal);
    this.towTruck.chassisGroup.localToWorld(this.scratchBoomWorld);

    this.scratchCarTowWorld.copy(activeCar.car.frontTowPointLocal);
    activeCar.car.bodyGroup.localToWorld(this.scratchCarTowWorld);

    if (this.hookingTarget) {
      const extendT = Math.min(1, this.hookingProgress * 1.18);
      this.scratchCarTowWorld.lerpVectors(this.scratchBoomWorld, this.scratchCarTowWorld, extendT);
    }

    this.scratchCableDir.subVectors(this.scratchCarTowWorld, this.scratchBoomWorld);
    const len = this.scratchCableDir.length();
    if (len < 0.05) {
      this.dynamicCableMesh.visible = false;
      this.dynamicHookMesh.visible = false;
      return;
    }

    this.scratchCableMid
      .addVectors(this.scratchBoomWorld, this.scratchCarTowWorld)
      .multiplyScalar(0.5);

    this.dynamicCableMesh.visible = true;
    this.dynamicCableMesh.position.copy(this.scratchCableMid);
    this.dynamicCableMesh.scale.set(1, len, 1);
    this.scratchCableDir.divideScalar(len);
    this.scratchQuat.setFromUnitVectors(this.scratchUp, this.scratchCableDir);
    this.dynamicCableMesh.quaternion.copy(this.scratchQuat);

    this.dynamicHookMesh.visible = true;
    this.dynamicHookMesh.position.copy(this.scratchCarTowWorld);
    this.dynamicHookMesh.rotation.set(0, activeCar.yaw, Math.PI * 0.65);
  }

  private updateRearAlignmentGuide(): void {
    if (this.towedViolator || this.hookingTarget) {
      this.towTruck.alignmentGuide.visible = false;
      return;
    }

    const winch = this.getTruckRearWinchWorld();
    let bestDist = Infinity;
    for (const v of this.activeViolators) {
      if (v.state !== 'parked') continue;
      const bumper = this.getViolatorFrontBumperWorld(v);
      const d = Math.hypot(winch.x - bumper.x, winch.z - bumper.z);
      if (d < bestDist) bestDist = d;
    }

    const hookRange = 6.5 + (this.winchLevel - 1) * 0.6;
    if (bestDist <= 14.5) {
      this.towTruck.alignmentGuide.visible = true;
      const aligned = bestDist <= hookRange;
      this.towTruck.alignmentGuideMat.color.setHex(aligned ? 0x48e08a : 0xffbe3b);
      this.towTruck.alignmentGuideMat.opacity = aligned ? 0.85 : 0.45;
    } else {
      this.towTruck.alignmentGuide.visible = false;
    }
  }

  private stepTruckDriving(dt: number, steerInput: number, throttleInput: number, handbrake: boolean): void {
    const truckMult = 1 + (this.truckLevel - 1) * 0.14;
    const maxForward = 20.5 * truckMult;
    const maxReverse = -7.8 * (1 + (this.truckLevel - 1) * 0.08);
    const towPenalty = this.towedViolator ? Math.min(0.98, 0.85 + (this.winchLevel - 1) * 0.03) : 1.0;

    let accel = 0;
    let isBraking = false;

    if (handbrake) {
      isBraking = true;
      const decel = 27.0 * dt;
      if (Math.abs(this.truckSpeed) <= decel) this.truckSpeed = 0;
      else this.truckSpeed -= Math.sign(this.truckSpeed) * decel;
    } else if (throttleInput > 0.05) {
      if (this.truckSpeed < -0.5) {
        isBraking = true;
        accel = 27.0 * throttleInput;
      } else {
        accel = 14.2 * truckMult * towPenalty * throttleInput;
      }
    } else if (throttleInput < -0.05) {
      if (this.truckSpeed > 0.5) {
        isBraking = true;
        accel = 27.0 * throttleInput;
      } else {
        accel = 9.6 * throttleInput;
      }
    } else {
      const drag = 6.0 * dt;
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

    const dynObs = this.buildDynamicObstacles(true);
    const resolved = this.worldRig.collision.resolveCircle(
      nextX,
      nextZ,
      TRUCK_RADIUS,
      this.worldRig.worldHalfExtent,
      dynObs,
    );

    if (resolved.collided) {
      const fwdX = Math.sin(this.truckYaw);
      const fwdZ = Math.cos(this.truckYaw);
      const intoWall = -(fwdX * resolved.normalX + fwdZ * resolved.normalZ) * Math.sign(this.truckSpeed || 1);
      if (intoWall > 0.15) {
        if (absSpeed > 5.0 && this.impactSoundCooldown <= 0) {
          const intensity = Math.min(1.0, absSpeed / 16.0);
          this.triggerCameraShake(0.18 + intensity * 0.28);
          soundEngine.playCollisionThud(intensity);
          this.impactSoundCooldown = 0.28;
        }
        const slideKeep = Math.max(0.18, 1.0 - intoWall * 0.82);
        this.truckSpeed *= slideKeep;
      }
    }

    this.truckX = resolved.x;
    this.truckZ = resolved.z;

    const truckGroundY = this.getGroundY(this.truckX, this.truckZ);
    this.towTruck.root.position.set(this.truckX, truckGroundY, this.truckZ);
    this.towTruck.root.rotation.y = this.truckYaw;
    this.towTruck.frontLeftPivot.rotation.y = this.truckSteerAngle;
    this.towTruck.frontRightPivot.rotation.y = this.truckSteerAngle;

    // Exact ground-speed wheel angular rotation (omega = v / r, r = 0.48m)
    this.truckWheelSpin += (this.truckSpeed * dt) / 0.48;
    for (const wheel of this.towTruck.wheelMeshes) {
      wheel.rotation.x = this.truckWheelSpin;
    }

    const targetPitch = isBraking ? 0.04 : -accel * 0.0022;
    const targetRoll = -this.truckSteerAngle * Math.min(absSpeed / 14, 1) * 0.065;
    const suspDamp = 1 - Math.exp(-dt * 8);
    this.truckPitch += (targetPitch - this.truckPitch) * suspDamp;
    this.truckRoll += (targetRoll - this.truckRoll) * suspDamp;
    this.towTruck.chassisGroup.rotation.x = this.truckPitch;
    this.towTruck.chassisGroup.rotation.z = this.truckRoll;

    this.towTruck.brakeLightMat.emissiveIntensity = isBraking ? 3.2 : 0.6;
    this.towTruck.reverseLightMat.emissiveIntensity = this.truckSpeed < -0.35 ? 2.6 : 0.14;

    const speedNorm = absSpeed / Math.max(1, maxForward);
    const hardCorner = absSpeed > 9.5 && Math.abs(this.truckSteerAngle) > 0.34 ? 0.65 : 0;
    const hardBrake = isBraking && absSpeed > 5.5 ? 0.9 : 0;
    const screech = Math.max(hardCorner, hardBrake);
    soundEngine.updateVehicleAudio(
      this.playing && !this.serviceWindowFocus && !this.keyTurnSession,
      speedNorm,
      Math.abs(throttleInput),
      screech,
    );

    this.dustEmitTimer -= dt;
    if (absSpeed > 3.2 && this.dustEmitTimer <= 0) {
      const sinY = Math.sin(this.truckYaw);
      const cosY = Math.cos(this.truckYaw);
      const rearX = this.truckX - sinY * 2.45;
      const rearZ = this.truckZ - cosY * 2.45;
      const dustScale = screech > 0.3 ? 0.9 : 0.5;
      this.particles.emitDust(rearX + cosY * 1.05, truckGroundY + 0.18, rearZ - sinY * 1.05, -sinY * 1.2, 0.24, -cosY * 1.2, dustScale);
      this.particles.emitDust(rearX - cosY * 1.05, truckGroundY + 0.18, rearZ + sinY * 1.05, -sinY * 1.2, 0.24, -cosY * 1.2, dustScale);
      this.dustEmitTimer = screech > 0.3 ? 0.045 : 0.11;
    }
  }

  private stepTowedCar(dt: number, towed: ActiveViolator): void {
    const hitch = this.getTruckRearWinchWorld();
    const targetDist = towed.car.halfLength + 0.62;

    const dx = hitch.x - towed.x;
    const dz = hitch.z - towed.z;
    const dist = Math.hypot(dx, dz);

    if (dist > 0.05) {
      const desiredYaw = Math.atan2(dx, dz);
      const yawDiff = normalizeAngle(desiredYaw - towed.yaw);
      const pivotRate = 2.4 + Math.min(8.0, Math.abs(this.truckSpeed) * 0.48);
      towed.yaw = normalizeAngle(towed.yaw + yawDiff * Math.min(1, dt * pivotRate));

      const targetX = hitch.x - Math.sin(towed.yaw) * targetDist;
      const targetZ = hitch.z - Math.cos(towed.yaw) * targetDist;

      const resolved = this.worldRig.collision.resolveCircle(
        targetX,
        targetZ,
        CAR_COLLIDER_RADIUS,
        this.worldRig.worldHalfExtent,
      );
      towed.x = resolved.x;
      towed.z = resolved.z;
    }

    if (towed.suspensionDip > 0) towed.suspensionDip = Math.max(0, towed.suspensionDip - dt * 2.8);

    const carGroundY = this.getGroundY(towed.x, towed.z);
    towed.car.root.position.set(towed.x, carGroundY, towed.z);
    towed.car.root.rotation.y = towed.yaw;
    const dipBounce = Math.sin(towed.suspensionDip * Math.PI) * 0.16;
    towed.car.bodyGroup.position.y = this.boomElevation * 0.26 - dipBounce;
    towed.car.bodyGroup.rotation.x = -this.boomElevation * 0.085 + dipBounce * 0.32;
    towed.car.brakeLightMat.emissiveIntensity = this.truckBraking ? 2.8 : 0.45;

    const wheelDelta = (this.truckSpeed * dt) / 0.35;
    for (const w of towed.car.wheelMeshes) w.rotation.x += wheelDelta;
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

      const speed = 6.4 * inputMag;
      const nextX = this.driverX + nx * speed * dt;
      const nextZ = this.driverZ + nz * speed * dt;

      const dynObs = this.buildDynamicObstacles(false);
      const resolved = this.worldRig.collision.resolveCircle(
        nextX,
        nextZ,
        DRIVER_RADIUS,
        this.worldRig.worldHalfExtent,
        dynObs,
      );

      this.driverX = resolved.x;
      this.driverZ = resolved.z;

      const targetYaw = Math.atan2(nx, nz);
      const yawDiff = normalizeAngle(targetYaw - this.driverYaw);
      this.driverYaw = normalizeAngle(this.driverYaw + yawDiff * (1 - Math.exp(-dt * 14)));

      this.driverWalkPhase += dt * 11.0 * inputMag;
      const stepIdx = Math.floor(this.driverWalkPhase / Math.PI);
      if (stepIdx !== this.lastFootstepStep) {
        this.lastFootstepStep = stepIdx;
        soundEngine.playFootstep(stepIdx % 2 === 0);
        const gy = this.getGroundY(this.driverX, this.driverZ);
        this.particles.emitDust(this.driverX, gy + 0.07, this.driverZ, -nx * 0.5, 0.14, -nz * 0.5, 0.28);
      }

      const swing = Math.sin(this.driverWalkPhase) * 0.58;
      this.driver.leftLeg.rotation.x = swing;
      this.driver.rightLeg.rotation.x = -swing;
      this.driver.leftArm.rotation.x = -swing * 0.74;
      this.driver.rightArm.rotation.x = swing * 0.74;
      this.driver.bodyGroup.position.y = Math.abs(Math.cos(this.driverWalkPhase)) * 0.055;
    } else {
      const idleDamp = 1 - Math.exp(-dt * 10);
      this.driver.leftLeg.rotation.x *= 1 - idleDamp;
      this.driver.rightLeg.rotation.x *= 1 - idleDamp;
      this.driver.leftArm.rotation.x *= 1 - idleDamp;
      this.driver.rightArm.rotation.x *= 1 - idleDamp;
      this.driver.bodyGroup.position.y *= 1 - idleDamp;
    }

    const groundY = this.getGroundY(this.driverX, this.driverZ);
    this.driver.root.position.set(this.driverX, groundY, this.driverZ);
    this.driver.root.rotation.y = this.driverYaw;
  }

  private computeContextualAction(): ContextualAction {
    if (this.hookingTarget || this.keyTurnSession) {
      return { type: 'none', label: '' };
    }

    const px = this.playerMode === 'driving' ? this.truckX : this.driverX;
    const pz = this.playerMode === 'driving' ? this.truckZ : this.driverZ;

    if (this.playerMode === 'walking') {
      // 1. Physical Cash Box on counter (behind counter when payment is ready!)
      if (this.pendingCashBoxAmount > 0 && px > 39.2) {
        const cashDist = Math.hypot(px - this.worldRig.cashBoxPos.x, pz - this.worldRig.cashBoxPos.z);
        if (cashDist <= this.worldRig.cashBoxRadius) {
          return {
            type: 'cash_box',
            label: `Collect Cash Box ($${this.pendingCashBoxAmount})`,
            sublabel: 'Open register & log impound fee',
          };
        }
      }

      // 2. Service Counter Conversation (player must be BEHIND the counter x > 39.2!)
      if (px > 39.2) {
        const deskDist = Math.hypot(
          px - this.worldRig.serviceDeskPos.x,
          pz - this.worldRig.serviceDeskPos.z,
        );
        if (deskDist <= this.worldRig.serviceDeskRadius) {
          return {
            type: 'service_window',
            label: this.pendingClaimsCount > 0 ? 'Talk to Citizen' : 'Impound Desk',
            sublabel:
              this.pendingClaimsCount > 0
                ? this.worldRig.isCustomerAtCounter()
                  ? `${this.pendingClaimsCount} citizen at counter`
                  : 'Customer walking in…'
                : 'View shift status',
          };
        }
      }

      // 3. Interactive Hinged Brass-Lock Staff Door (unlock from lobby OR lock/unlock behind counter!)
      const doorDist = Math.hypot(
        px - this.worldRig.staffDoorPos.x,
        pz - this.worldRig.staffDoorPos.z,
      );
      if (doorDist <= this.worldRig.staffDoorRadius) {
        const locked = this.worldRig.isStaffDoorLocked();
        return {
          type: 'staff_door',
          label: locked ? 'Unlock Door' : 'Lock Door',
          sublabel: locked
            ? 'Turn brass key clockwise to enter staff area'
            : 'Close & turn key counter-clockwise',
        };
      }
    }

    // 4. Manual Unhook / Deposit on foot near rear winch / bumper
    if (this.towedViolator) {
      const dropDist = Math.hypot(
        this.truckX - this.worldRig.dropOffCenter.x,
        this.truckZ - this.worldRig.dropOffCenter.z,
      );
      if (this.playerMode === 'walking') {
        const winch = this.getTruckRearWinchWorld();
        const bumper = this.getViolatorFrontBumperWorld(this.towedViolator);
        const midX = (winch.x + bumper.x) * 0.5;
        const midZ = (winch.z + bumper.z) * 0.5;
        if (Math.hypot(this.driverX - midX, this.driverZ - midZ) <= 3.6) {
          if (dropDist <= this.worldRig.dropOffRadius) {
            return {
              type: 'deposit_car',
              label: 'Unhook & Deposit',
              sublabel: `Park ${this.towedViolator.car.label} into impound lot`,
              targetId: this.towedViolator.slotId,
            };
          }
          return {
            type: 'release_car',
            label: 'Unhook Cable',
            sublabel: 'Drive to Car Dump Bay first for payout',
            targetId: this.towedViolator.slotId,
          };
        }
      }
      return { type: 'none', label: '' };
    }

    // 5. Manual 4-Step Attach Hook on foot
    if (this.playerMode === 'walking') {
      const winch = this.getTruckRearWinchWorld();
      const maxWinchRange = 6.5 + (this.winchLevel - 1) * 0.6;

      let nearest: ActiveViolator | null = null;
      let nearestBumperDist = Infinity;
      for (const v of this.activeViolators) {
        if (v.state !== 'parked') continue;
        const bumper = this.getViolatorFrontBumperWorld(v);
        const d = Math.min(
          Math.hypot(this.driverX - bumper.x, this.driverZ - bumper.z),
          Math.hypot(this.driverX - v.x, this.driverZ - v.z),
        );
        if (d < nearestBumperDist) {
          nearestBumperDist = d;
          nearest = v;
        }
      }

      if (nearest && nearestBumperDist <= 3.2) {
        const bumper = this.getViolatorFrontBumperWorld(nearest);
        const winchDist = Math.min(
          Math.hypot(winch.x - bumper.x, winch.z - bumper.z),
          Math.hypot(winch.x - nearest.x, winch.z - nearest.z),
        );
        if (winchDist <= maxWinchRange) {
          return {
            type: 'hook_car',
            label: 'Attach Hook',
            sublabel: `${nearest.car.label} · ${nearest.reason}`,
            targetId: nearest.slotId,
          };
        }
        return {
          type: 'tag_violation',
          label: 'Set GPS Pin',
          sublabel: 'Back tow truck rear within 6.5m to hook',
          targetId: nearest.slotId,
        };
      }
    }

    return { type: 'none', label: '' };
  }

  private updateCamera(dt: number): void {
    if (this.camShakeTrauma > 0) {
      this.camShakeTrauma = Math.max(0, this.camShakeTrauma - dt * 1.85);
    }

    // 1. Tight Close-Up Camera on Brass Lock Cylinder & Key during Staff Door Key-Turn!
    if (this.keyTurnSession) {
      const lp = this.worldRig.staffDoorLockPos;
      const sideSign = this.keyTurnSession.fromStaffSide ? 1 : -1;
      this.scratchTarget.set(lp.x + sideSign * 0.05, lp.y, lp.z);
      this.scratchCamDesired.set(lp.x + sideSign * 0.78, lp.y + 0.08, lp.z + 0.14);
      const damp = 1 - Math.exp(-dt * 9.0);
      this.camFocusCurrent.lerp(this.scratchTarget, damp);
      this.camera.position.lerp(this.scratchCamDesired, damp);
      this.camera.lookAt(this.camFocusCurrent);
      this.updateShadowFrustumCenter(lp.x, lp.z);
      return;
    }

    // 2. Open Counter Conversation Framing (shows citizen's detailed face clearly above bottom subtitles!)
    if (this.serviceWindowFocus) {
      this.scratchTarget.set(37.75, 1.54, -20.5);
      this.scratchCamDesired.set(40.45, 1.66, -20.15);
      const damp = 1 - Math.exp(-dt * 6.5);
      this.camFocusCurrent.lerp(this.scratchTarget, damp);
      this.camera.position.lerp(this.scratchCamDesired, damp);
      this.applyCameraShakeOffset();
      this.camera.lookAt(this.camFocusCurrent);
      this.updateShadowFrustumCenter(38, -20);
      return;
    }

    // 3. Title Screen Showcase Orbit
    if (!this.playing) {
      if (this.activePointerId === null) this.titleOrbitTheta += dt * 0.1;
      const radius = 38.0;
      const phi = 1.08;
      const focusX = 14.0;
      const focusY = 3.8;
      const focusZ = -18.0;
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
    const focusZ = this.playerMode === 'driving' ? this.truckZ : this.driverZ;
    const inOffice = this.playerMode === 'walking' && this.isInsideImpoundOffice(focusX, focusZ);
    const focusY = this.playerMode === 'driving' ? 2.0 : inOffice ? 1.48 : 1.45;

    const desiredDist = inOffice ? Math.min(this.camDistance, 3.6) : this.camDistance;
    const desiredPitch = inOffice ? Math.min(this.camPitch, 0.22) : this.camPitch;

    const focusDamp = 1 - Math.exp(-dt * 9.5);
    this.scratchTarget.set(focusX, focusY, focusZ);
    this.camFocusCurrent.lerp(this.scratchTarget, focusDamp);
    this.camCurrentDistance += (desiredDist - this.camCurrentDistance) * focusDamp;
    this.camCurrentPitch += (desiredPitch - this.camCurrentPitch) * focusDamp;

    const horiz = Math.cos(this.camCurrentPitch) * this.camCurrentDistance;
    const vert = Math.sin(this.camCurrentPitch) * this.camCurrentDistance;
    let camX = this.camFocusCurrent.x + Math.sin(this.camYaw) * horiz;
    let camY = this.camFocusCurrent.y + vert;
    let camZ = this.camFocusCurrent.z + Math.cos(this.camYaw) * horiz;

    if (inOffice) {
      const b = this.worldRig.officeInteriorBounds;
      camY = Math.min(camY, 3.45);
      camX = Math.max(b.minX + 0.65, Math.min(b.maxX - 0.65, camX));
      camZ = Math.max(b.minZ + 0.65, Math.min(b.maxZ - 0.65, camZ));
    }

    this.scratchCamDesired.set(camX, camY, camZ);
    const camDamp = 1 - Math.exp(-dt * 9.5);
    this.camera.position.lerp(this.scratchCamDesired, camDamp);
    this.applyCameraShakeOffset();
    this.camera.lookAt(this.camFocusCurrent);

    this.updateShadowFrustumCenter(focusX, focusZ);
  }

  private applyCameraShakeOffset(): void {
    if (this.camShakeTrauma <= 0.005) return;
    const shake = this.camShakeTrauma * this.camShakeTrauma * 0.38;
    const t = this.elapsedSeconds * 52;
    this.camera.position.x += Math.sin(t * 1.1) * shake;
    this.camera.position.y += Math.cos(t * 1.7) * shake * 0.65;
    this.camera.position.z += Math.sin(t * 1.3 + 1.2) * shake;
  }

  private animateWorldDetails(elapsed: number, dt: number): void {
    const px = this.playerMode === 'driving' ? this.truckX : this.driverX;
    const pz = this.playerMode === 'driving' ? this.truckZ : this.driverZ;

    this.skyRig.update(elapsed);
    this.worldRig.update(
      elapsed,
      dt,
      Boolean(this.towedViolator),
      this.pendingClaimsCount > 0,
      this.pendingCashBoxAmount > 0,
      px,
      pz,
    );
    this.particles.update(dt);
    this.gpsGuide.update(
      elapsed,
      this.playing ? this.activeGpsRoute : [],
      this.playing ? this.activeGpsTarget : null,
    );

    const reportedIds = new Set(this.dispatchCalls.map((c) => c.violatorId));
    this.witnessBuf.length = 0;
    for (let i = 0; i < this.activeViolators.length; i++) {
      const v = this.activeViolators[i];
      if (v.state === 'parked') {
        this.witnessBuf.push({
          slotId: v.slotId,
          x: v.x,
          z: v.z,
          isReported: reportedIds.has(v.slotId),
        });
      }
    }

    this.ambientCity.update(
      elapsed,
      dt,
      px,
      pz,
      this.truckX,
      this.truckZ,
      this.towedViolator ? { x: this.towedViolator.x, z: this.towedViolator.z } : null,
      this.witnessBuf,
      this.playing && this.witnessCallCooldown <= 0 && this.dispatchCalls.length < MAX_QUEUED_CALLS,
      (violatorId, witnessName) => this.handleWitnessReport(violatorId, witnessName),
    );

    // Driver subtle natural blinking when walking
    const blink = elapsed % 4.6 > 4.46 ? 0.95 : 0.05;
    for (const lid of this.driver.eyelids) lid.scale.y = blink;

    // Rotating LED Amber Lightbar on Tow Truck
    const strobe = Math.sin(elapsed * (this.towedViolator ? 12.0 : 8.5));
    this.towTruck.beaconLeftMat.emissiveIntensity = strobe > 0 ? 3.2 : 0.45;
    this.towTruck.beaconRightMat.emissiveIntensity = strobe <= 0 ? 3.2 : 0.45;
    this.towTruck.beaconRotor.rotation.y = elapsed * 10.5;
    this.towTruck.beaconLight.intensity = 1.5 + Math.abs(strobe) * 1.4;

    const hazardOn = Math.sin(elapsed * 6.4) > 0;
    for (let i = 0; i < this.activeViolators.length; i++) {
      const v = this.activeViolators[i];
      for (const mat of v.car.hazardMats) mat.emissiveIntensity = hazardOn ? 2.4 : 0.25;
      if (v.marker.visible) {
        const isTracked = this.activeGpsTarget?.kind === 'violator' && this.activeGpsTarget.id === v.slotId;
        v.marker.position.y = 2.45 + Math.sin(elapsed * 3.4 + i) * 0.2;
        v.marker.rotation.y = elapsed * (isTracked ? 3.4 : 1.6);
        v.marker.scale.setScalar(isTracked ? 1.28 : 1.0);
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

    let objectiveText = 'Patrol city or wait for witness dispatch call';
    let objectiveDistance: number | null = null;
    let objectiveBearingRad: number | null = null;

    if (this.pendingCashBoxAmount > 0) {
      objectiveText = `Collect $${this.pendingCashBoxAmount} from Cash Box on counter`;
      objectiveDistance = Math.round(
        Math.hypot(this.worldRig.cashBoxPos.x - px, this.worldRig.cashBoxPos.z - pz),
      );
      objectiveBearingRad = Math.atan2(
        this.worldRig.cashBoxPos.x - px,
        this.worldRig.cashBoxPos.z - pz,
      );
    } else if (this.towedViolator) {
      objectiveDistance = Math.round(distToDrop);
      objectiveBearingRad = Math.atan2(
        this.worldRig.dropOffCenter.x - px,
        this.worldRig.dropOffCenter.z - pz,
      );
      objectiveText = inDropOffZone
        ? this.playerMode === 'driving'
          ? 'In Drop-Off Bay — Exit Truck & walk to rear to Unhook'
          : 'Walk to rear bumper & tap Unhook & Deposit'
        : this.playerMode === 'walking'
          ? 'Hooked! Enter Truck & haul to Car Dump Bay'
          : 'Haul to Car Dump Drop-Off Bay';
    } else if (this.towTruck.alignmentGuide.visible && this.playerMode === 'driving') {
      const winch = this.getTruckRearWinchWorld();
      const maxWinch = 6.5 + (this.winchLevel - 1) * 0.6;
      let aligned = false;
      for (const v of this.activeViolators) {
        if (v.state !== 'parked') continue;
        const b = this.getViolatorFrontBumperWorld(v);
        if (Math.hypot(winch.x - b.x, winch.z - b.z) <= maxWinch) {
          aligned = true;
          break;
        }
      }
      objectiveText = aligned
        ? 'Aligned! Exit Truck & walk to bumper to Attach Hook'
        : 'Back rear winch within 6.5m of bumper';
    } else if (this.activeGpsTarget) {
      const d = Math.hypot(this.activeGpsTarget.x - px, this.activeGpsTarget.z - pz);
      objectiveDistance = Math.round(d);
      objectiveBearingRad = Math.atan2(this.activeGpsTarget.x - px, this.activeGpsTarget.z - pz);
      objectiveText =
        this.activeGpsTarget.kind === 'impound'
          ? 'GPS → Car Dump Drop-Off Bay'
          : `GPS → ${this.activeGpsTarget.label}`;
    } else if (this.pendingClaimsCount > 0) {
      objectiveText = this.worldRig.isStaffDoorLocked()
        ? 'Enter Impound Office & unlock Staff Door to meet citizen'
        : 'Step behind Impound Office counter to meet citizen';
      objectiveDistance = Math.round(
        Math.hypot(this.worldRig.serviceDeskPos.x - px, this.worldRig.serviceDeskPos.z - pz),
      );
      objectiveBearingRad = Math.atan2(
        this.worldRig.serviceDeskPos.x - px,
        this.worldRig.serviceDeskPos.z - pz,
      );
    } else if (this.activeViolators.length > 0) {
      const nearest = this.activeViolators[0];
      objectiveText = `${nearest.reason} · ${nearest.streetDesc}`;
      objectiveDistance = Math.round(Math.hypot(nearest.x - px, nearest.z - pz));
      objectiveBearingRad = Math.atan2(nearest.x - px, nearest.z - pz);
    }

    const reportedMap = new Map<string, DispatchCall>();
    for (const call of this.dispatchCalls) reportedMap.set(call.violatorId, call);

    const blips: MinimapBlip[] = [
      {
        id: 'impound-bay',
        x: this.worldRig.dropOffCenter.x,
        z: this.worldRig.dropOffCenter.z,
        kind: 'impound',
      },
      {
        id: 'service-window',
        x: this.worldRig.serviceDeskPos.x,
        z: this.worldRig.serviceDeskPos.z,
        kind: 'window',
      },
    ];
    if (this.playerMode === 'walking') {
      blips.push({ id: 'truck', x: this.truckX, z: this.truckZ, kind: 'truck' });
    }

    const violatorItems: ViolatorMapItem[] = [];
    for (const v of this.activeViolators) {
      if (v.state !== 'parked') continue;
      const call = reportedMap.get(v.slotId);
      blips.push({
        id: v.slotId,
        x: v.x,
        z: v.z,
        kind: call ? 'reported' : 'violator',
      });
      violatorItems.push({
        id: v.slotId,
        carLabel: v.car.label,
        reason: v.reason,
        streetDesc: v.streetDesc,
        x: v.x,
        z: v.z,
        rewardCash: call ? call.rewardCash : this.computeViolatorReward(v.reason, false),
        isReported: Boolean(call),
        callerName: call?.callerName,
      });
    }

    const impoundedBayCount = 4 + this.impoundedBayCars.filter(Boolean).length;
    const canEnterExitTruck =
      this.playerMode === 'driving' ||
      Math.hypot(this.driverX - this.truckX, this.driverZ - this.truckZ) <= 5.6;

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
      activeViolatorsCount: violatorItems.length,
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
      cameraYaw: this.camYaw,
      dropOffX: this.worldRig.dropOffCenter.x,
      dropOffZ: this.worldRig.dropOffCenter.z,
      blips,
      violators: violatorItems,
      dispatchCalls: this.dispatchCalls,
      incomingCall: this.incomingCall,
      unreadCallCount: this.unreadCallCount,
      gpsTarget: this.activeGpsTarget,
      gpsRoute: this.activeGpsRoute,
    });
  }

  private readonly loop = (now: number): void => {
    if (this.disposed) return;

    const rawDeltaMs = Math.min(now - this.lastTimestamp, 100);
    this.lastTimestamp = now;
    const dt = Math.max(rawDeltaMs / 1000, 0.001);
    this.elapsedSeconds += dt;

    if (this.playing) this.stepSimulation(dt);
    this.animateWorldDetails(this.elapsedSeconds, dt);
    this.updateCamera(dt);

    const usePost =
      this.settings.postProcessing &&
      (this.settings.preset === 'high' || this.settings.preset === 'ultra');
    if (usePost) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    this.hudAccumulatorMs += rawDeltaMs;
    if (this.playing && this.hudAccumulatorMs >= 95) {
      this.emitHudState();
      this.hudAccumulatorMs = 0;
    }

    this.rollingFrameMs = this.rollingFrameMs * 0.9 + rawDeltaMs * 0.1;
    this.metricsAccumulatorMs += rawDeltaMs;
    this.metricsFrameCount += 1;

    if (this.metricsAccumulatorMs >= 500) {
      const avgMs = this.metricsAccumulatorMs / this.metricsFrameCount;
      const fps = Math.round(1000 / Math.max(avgMs, 1));

      if (this.rollingFrameMs > 22 && this.dynamicScaleOffset < 0.45) {
        this.dynamicScaleOffset = Math.min(0.45, +(this.dynamicScaleOffset + 0.08).toFixed(2));
        this.applyEffectivePixelRatio();
      } else if (this.rollingFrameMs < 15.5 && this.dynamicScaleOffset > 0) {
        this.dynamicScaleOffset = Math.max(0, +(this.dynamicScaleOffset - 0.04).toFixed(2));
        this.applyEffectivePixelRatio();
      }

      const info = this.renderer.info;
      this.callbacks.onMetrics?.({
        fps,
        frameTimeMs: Number(avgMs.toFixed(1)),
        renderWidth: Math.round(this.viewportWidth * this.effectiveDpr),
        renderHeight: Math.round(this.viewportHeight * this.effectiveDpr),
        effectiveDpr: Number(this.effectiveDpr.toFixed(2)),
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        dynamicScaleActive: this.dynamicScaleOffset > 0.01,
      });

      this.metricsAccumulatorMs = 0;
      this.metricsFrameCount = 0;
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.input.dispose();
    soundEngine.silenceContinuous();

    for (const v of this.activeViolators) {
      this.tracker.track(v.car.root);
      this.tracker.track(v.marker);
    }
    this.activeViolators.length = 0;

    for (const bay of this.impoundedBayCars) bay?.tracker.dispose();
    this.impoundedBayCars.length = 0;

    if (this.sunLight.shadow.map) this.sunLight.shadow.map.dispose();
    this.composer.dispose();
    this.tracker.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
