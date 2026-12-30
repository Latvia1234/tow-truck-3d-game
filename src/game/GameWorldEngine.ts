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
  CITY_ROAD_AXES,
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

/** Upgraded shadow map resolutions: Low 1024, Medium 2048, High 2048, Ultra 4096 */
const SHADOW_MAP_SIZES: Record<ShadowQuality, number> = {
  off: 0,
  low: 1024,
  medium: 2048,
  high: 2048,
  ultra: 4096,
};

/** Realistic rare violator spawning: start with 2, strict cap 3, respawn every 5–10 minutes */
const INITIAL_VIOLATORS = 2;
const MAX_ACTIVE_VIOLATORS = 3;
const VIOLATOR_SPAWN_MIN_SEC = 300;
const VIOLATOR_SPAWN_MAX_SEC = 600;
const MAX_QUEUED_CALLS = 3;

const TRUCK_RADIUS = 1.62;
const DRIVER_RADIUS = 0.44;
const CAR_COLLIDER_RADIUS = 1.38;

const VignetteGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignetteOffset: { value: 1.04 },
    uVignetteDarkness: { value: 0.3 },
    uSaturation: { value: 1.08 },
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
  state: 'parked' | 'hooking' | 'towed';
  suspensionDip: number;
}

export interface GameWorldCallbacks {
  onMetrics?: (metrics: PerformanceMetrics) => void;
  onHudUpdate?: (hud: GameplayHudState) => void;
  onImpoundDeposit?: (payload: ImpoundDepositPayload) => void;
  onOpenServiceWindow?: () => void;
  onCollectCashBox?: () => void;
  onTogglePhone?: () => void;
  onToast?: (message: string) => void;
}

function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * AAA Overhaul Three.js Engine:
 * - Zero-z-fighting Y-layered rendering, camera near=0.5 / far=900, texel-snapped PCF soft shadows
 * - HDR PMREM sky/city reflections on curved clearcoat PBR cars & glass skyscrapers
 * - 3x+ expanded 4-district city with solid spatial-hash collisions
 * - 14 right-hand AI traffic cars & 20 detailed-face pedestrians with witness-based dispatch calls
 * - Grounded 4-step manual towing state machine with animated braided steel cable & articulated trailer physics
 * - Walkable decorated Impound Office with live yard staff, arriving customers & physical Cash Box
 */
export class GameWorldEngine {
  private readonly container: HTMLElement;
  private readonly tracker = new ResourceTracker();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly shadowHalf = 54;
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

  // Dynamic braided steel tow cable + forged J-hook linking boom tip -> hooked car bumper
  private readonly dynamicCableMesh: THREE.Mesh;
  private readonly dynamicHookMesh: THREE.Mesh;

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
  private pendingCashBoxAmount = 0;
  private impoundRecordSeq = 1;

  // Tow truck physics state (spawned cleanly on Main Ave right outside Impound Yard!)
  private truckX = 3.5;
  private truckZ = -12.5;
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
  private driverZ = -12.5;
  private driverYaw = 0;
  private driverWalkPhase = 0;
  private lastFootstepStep = 0;

  // 4-step manual towing animation state machine
  private hookingTarget: ActiveViolator | null = null;
  private hookingProgress = 0; // 0..1 over ~1.15s
  private unhookingProgress = 0;
  private isUnhookingForDeposit = false;

  // Violators, impound bays, rare spawn timer & witness dispatch calls
  private readonly activeViolators: ActiveViolator[] = [];
  private readonly impoundedBayCars: Array<{ car: StylizedCarRig; tracker: ResourceTracker } | null> = [];
  private nextBayIndex = 0;
  private towedViolator: ActiveViolator | null = null;
  private nextViolatorSpawnTimer = 360; // randomized 300s-600s
  private witnessCallCooldown = 12; // short grace on start so first witness call feels natural

  private dispatchCalls: DispatchCall[] = [];
  private incomingCall: DispatchCall | null = null;
  private incomingCallTimer = 0;
  private unreadCallCount = 0;
  private activeGpsTarget: GpsTarget | null = null;
  private activeGpsRoute: RoutePoint[] = [];
  private routeRecalcAccumulator = 0;

  // Camera state (with smooth exterior/interior transitions & trauma shake)
  private titleOrbitTheta = 0.45;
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

  // Pre-allocated scratch vectors (zero per-frame heap allocations!)
  private readonly scratchTarget = new THREE.Vector3();
  private readonly camFocusCurrent = new THREE.Vector3(3.5, 2.15, -12.5);
  private readonly scratchCamDesired = new THREE.Vector3();
  private readonly scratchBoomWorld = new THREE.Vector3();
  private readonly scratchCarTowWorld = new THREE.Vector3();
  private readonly scratchCableMid = new THREE.Vector3();
  private readonly scratchCableDir = new THREE.Vector3();
  private readonly scratchUp = new THREE.Vector3(0, 1, 0);
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly dynamicObstaclesBuf: DynamicCircleObstacle[] = [];
  private readonly witnessBuf: WitnessableViolator[] = [];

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

    // 1. WebGL2 Renderer: ACES Filmic (1.05 exposure) + Soft PCF Shadows (zero deprecation warnings)
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    const canvas = this.renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Hookline 3D living open city and tow truck viewport');
    this.container.appendChild(canvas);

    // 2. Scene & Atmospheric FogExp2 matching sky horizon
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xdfe8ef, 0.0021);

    // 3. Camera with strict anti-z-fighting clipping planes (near: 0.5, far: 900)
    this.camera = new THREE.PerspectiveCamera(
      50,
      this.viewportWidth / this.viewportHeight,
      0.5,
      900,
    );

    // 4. HDR Sky Dome + PMREM Environment Reflections
    this.skyRig = createStylizedSkyDome();
    this.scene.add(this.skyRig.mesh);
    this.tracker.track(this.skyRig.mesh);

    const envTarget = this.skyRig.createEnvironmentMap(this.renderer);
    this.tracker.track(envTarget);
    this.scene.environment = envTarget.texture;
    this.scene.environmentIntensity = 0.96;

    // 5. Golden-Hour Directional Sun + Hemisphere Sky Bounce + Texel-Snapped Shadow Basis
    const hemi = new THREE.HemisphereLight(0xaad8ff, 0x6c806e, 0.72);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff1d2, 2.7);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 210;
    this.sunLight.shadow.camera.left = -this.shadowHalf;
    this.sunLight.shadow.camera.right = this.shadowHalf;
    this.sunLight.shadow.camera.top = this.shadowHalf;
    this.sunLight.shadow.camera.bottom = -this.shadowHalf;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.035;
    this.sunLight.shadow.radius = 2.6;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Precompute orthonormal light basis for texel-snapped shadow stabilization
    this.lightForward.copy(this.skyRig.sunDirection).normalize();
    this.lightRight.crossVectors(new THREE.Vector3(0, 1, 0), this.lightForward).normalize();
    this.lightUp.crossVectors(this.lightForward, this.lightRight).normalize();
    this.updateShadowFrustumCenter(0, 0);

    // 6. Expanded 3x+ Living 4-District City & Walkable Impound Office
    this.worldRig = buildOpenCityNeighborhood();
    this.scene.add(this.worldRig.group);
    this.tracker.track(this.worldRig.group);

    for (let i = 0; i < this.worldRig.impoundBays.length; i++) {
      this.impoundedBayCars.push(null);
    }

    // 7. Ambient AI Traffic (14 glossy cars) & Detailed Pedestrians (20 sidewalk/crosswalk NPCs)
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

    // 10. Hero Sculpted Clearcoat Tow Truck
    this.towTruck = buildDrivableTowTruck();
    this.towTruck.root.position.set(this.truckX, 0.0, this.truckZ);
    this.towTruck.root.rotation.y = this.truckYaw;
    this.scene.add(this.towTruck.root);
    this.tracker.track(this.towTruck.root);

    // 10b. Dynamic Braided Steel Tow Cable & Forged J-Hook (links boom tip <-> target bumper)
    const cableMat = new THREE.MeshStandardMaterial({
      color: 0xc8d2dc,
      roughness: 0.28,
      metalness: 0.92,
    });
    this.dynamicCableMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 1.0, 8),
      cableMat,
    );
    this.dynamicCableMesh.visible = false;
    this.dynamicCableMesh.castShadow = true;
    this.scene.add(this.dynamicCableMesh);
    this.tracker.track(this.dynamicCableMesh);

    this.dynamicHookMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.18, 0.055, 8, 16, Math.PI * 1.5),
      cableMat,
    );
    this.dynamicHookMesh.visible = false;
    this.scene.add(this.dynamicHookMesh);
    this.tracker.track(this.dynamicHookMesh);

    // 11. Playable Detailed-Face On-Foot Driver Character
    this.driver = buildDriverCharacter();
    this.driver.root.visible = false;
    this.scene.add(this.driver.root);
    this.tracker.track(this.driver.root);

    // 12. Spawn Initial 2 Rare Badly Parked Violator Cars in Distinct Districts (not clustered!)
    this.spawnInitialViolators();
    this.nextViolatorSpawnTimer = this.randomSpawnInterval();

    // 13. Post-Processing Pipeline (Bloom + Subtle Vignette + OutputPass)
    const renderTarget = new THREE.WebGLRenderTarget(this.viewportWidth, this.viewportHeight, {
      samples: 4,
      type: THREE.HalfFloatType,
    });
    this.tracker.track(renderTarget);

    this.composer = new EffectComposer(this.renderer, renderTarget);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, this.viewportWidth / 2), Math.max(1, this.viewportHeight / 2)),
      0.28,
      0.48,
      1.08,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new ShaderPass(VignetteGradeShader));
    this.composer.addPass(new OutputPass());

    // 14. Unified Input Manager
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
      // Another claimant walks in next
      this.worldRig.triggerCustomerArrival();
    }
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
      this.camPitch = this.playerMode === 'driving' ? 0.34 : 0.32;
      this.camDistance = this.playerMode === 'driving' ? 14.5 : 7.8;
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
    const base = 135;
    const severityBonus =
      reason === 'Fire Hydrant Zone' || reason === 'Blocking Crosswalk' ? 30 : 0;
    const callBonus = isReported ? 40 : 0;
    return Math.round((base + severityBonus + callBonus) * mult);
  }

  /** Witness-based citizen dispatch call triggered ONLY when a pedestrian spots an unreported violator! */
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

    this.dispatchCalls = [call, ...this.dispatchCalls];
    this.incomingCall = call;
    this.incomingCallTimer = 14.5;
    this.unreadCallCount += 1;
    this.witnessCallCooldown = 36;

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

  /** Computes clean surface ground Y for on-foot driver (road 0.0, sidewalk/yard 0.14, office 0.165) */
  private getGroundY(x: number, z: number): number {
    const b = this.worldRig.officeInteriorBounds;
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
      return 0.165;
    }
    const onRoadX = CITY_ROAD_AXES.some((ax) => Math.abs(x - ax) < 7.0);
    const onRoadZ = CITY_ROAD_AXES.some((az) => Math.abs(z - az) < 7.0);
    return onRoadX || onRoadZ ? 0.0 : 0.14;
  }

  private isInsideImpoundOffice(x: number, z: number): boolean {
    const b = this.worldRig.officeInteriorBounds;
    return x >= b.minX - 0.5 && x <= b.maxX + 0.5 && z >= b.minZ - 0.5 && z <= b.maxZ + 0.5;
  }

  /** Computes world position of the tow truck's rear winch hitch zone */
  private getTruckRearWinchWorld(): { x: number; z: number } {
    return {
      x: this.truckX - Math.sin(this.truckYaw) * 4.15,
      z: this.truckZ - Math.cos(this.truckYaw) * 4.15,
    };
  }

  /** Computes world position of a violator car's front bumper tow eye */
  private getViolatorFrontBumperWorld(v: ActiveViolator): { x: number; z: number } {
    const hl = v.car.halfLength + 0.18;
    return {
      x: v.x + Math.sin(v.yaw) * hl,
      z: v.z + Math.cos(v.yaw) * hl,
    };
  }

  public toggleEnterExitTruck(): void {
    if (!this.playing || this.hookingTarget || this.unhookingProgress > 0) return;

    if (this.playerMode === 'driving') {
      this.truckSpeed = 0;
      this.truckBraking = false;

      const sinY = Math.sin(this.truckYaw);
      const cosY = Math.cos(this.truckYaw);
      const candidates: Array<[number, number]> = [
        [this.truckX + cosY * 2.5 + sinY * 1.1, this.truckZ - sinY * 2.5 + cosY * 1.1],
        [this.truckX - cosY * 2.5 + sinY * 1.1, this.truckZ + sinY * 2.5 + cosY * 1.1],
        [this.truckX + sinY * 4.6, this.truckZ + cosY * 4.6],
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
      this.camDistance = 7.6;
      this.camPitch = 0.32;
      soundEngine.silenceContinuous();
      soundEngine.playDoorOpen();
      this.particles.emitDust(this.driverX, gy + 0.2, this.driverZ, 0, 0.3, 0, 0.6);
      this.recomputeGpsRoute();
      this.emitHudState();
      return;
    }

    const dist = Math.hypot(this.driverX - this.truckX, this.driverZ - this.truckZ);
    if (dist <= 5.8) {
      this.playerMode = 'driving';
      this.driver.root.visible = false;
      this.camDistance = 14.5;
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
    if (!this.playing || this.hookingTarget || this.unhookingProgress > 0) return;
    const action = this.currentAction;
    if (action.type === 'none') return;

    if (action.type === 'cash_box') {
      soundEngine.playCashRegister();
      this.callbacks.onCollectCashBox?.();
      return;
    }

    if (action.type === 'service_window') {
      this.callbacks.onOpenServiceWindow?.();
      return;
    }

    // STEP 3 OF MANUAL TOWING: Start crisp animated manual cable & hook latch sequence on foot!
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

    // STEP 4B: Manual on-foot unhook & deposit at Car Dump Drop-Off Bay (or roadside release)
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
    target.suspensionDip = 1.0;
    this.towedViolator = target;
    this.hookingTarget = null;
    this.hookingProgress = 0;

    this.triggerCameraShake(0.38);
    const bumper = this.getViolatorFrontBumperWorld(target);
    this.particles.emitBurst(bumper.x, 0.72, bumper.z, 0xffbe3b, 16);
    soundEngine.playHookLatch();

    // Auto-switch GPS route to the Car Dump Drop-Off Bay!
    this.activeGpsTarget = {
      kind: 'impound',
      id: 'car-dump',
      label: 'Car Dump Drop-Off Bay',
      sublabel: `Hauling ${target.car.label}`,
      x: this.worldRig.dropOffCenter.x,
      z: this.worldRig.dropOffCenter.z,
    };
    this.recomputeGpsRoute();
    this.callbacks.onToast?.(`Hook latched! Climb into your truck and haul to the Car Dump.`);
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

    // Roadside release
    target.state = 'parked';
    target.car.bodyGroup.position.y = 0;
    target.car.bodyGroup.rotation.x = 0;
    target.marker.visible = true;
    target.marker.position.set(target.x, 2.55, target.z);
    this.towedViolator = null;
    this.particles.emitDust(target.x, 0.35, target.z, 0, 0.5, 0, 0.85);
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
    this.triggerCameraShake(0.32);
    this.particles.emitBurst(
      this.worldRig.dropOffCenter.x,
      1.0,
      this.worldRig.dropOffCenter.z,
      0x48e08a,
      20,
    );

    const matchedCall = this.dispatchCalls.find((c) => c.violatorId === deposited.slotId);
    const wasDispatchCall = Boolean(matchedCall);
    if (matchedCall) {
      this.dispatchCalls = this.dispatchCalls.filter((c) => c.violatorId !== deposited.slotId);
      if (this.incomingCall?.violatorId === deposited.slotId) {
        this.incomingCall = null;
      }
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
      style: slot?.style ?? 'sedan',
      color: slot?.color ?? 0xd93829,
      label: deposited.car.label,
      hazardLights: false,
    });
    parkedCar.root.position.set(bay.x, 0.14, bay.z);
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

    // Trigger arriving customer physically walking into the Impound Office!
    this.worldRig.triggerCustomerArrival();

    this.callbacks.onImpoundDeposit?.({
      record,
      cashEarned,
      reputationEarned,
      wasDispatchCall,
    });

    // Reset rare spawn timer (5–10 minutes) if below cap
    if (this.activeViolators.length < MAX_ACTIVE_VIOLATORS && this.nextViolatorSpawnTimer <= 0) {
      this.nextViolatorSpawnTimer = this.randomSpawnInterval();
    }
    this.emitHudState();
  }

  /** Spawns 2 initial badly parked cars spread across distinct districts, never clustered near player. */
  private spawnInitialViolators(): void {
    const slots = [...this.worldRig.violationSpawnSlots];
    // Shuffle deterministically-varied slots
    for (let i = slots.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }

    const usedDistricts = new Set<string>();
    for (const slot of slots) {
      if (this.activeViolators.length >= INITIAL_VIOLATORS) break;
      const distFromYard = Math.hypot(slot.x - this.truckX, slot.z - this.truckZ);
      if (distFromYard < 42) continue;
      if (usedDistricts.has(slot.district)) continue;
      this.spawnSingleViolator(slot);
      usedDistricts.add(slot.district);
    }
  }

  /** Spawns 1 rare violator out of immediate camera view (strictly enforcing max cap of 3 city-wide). */
  private trySpawnOneRareViolator(): void {
    if (this.activeViolators.length >= MAX_ACTIVE_VIOLATORS) return;
    const usedIds = new Set(this.activeViolators.map((v) => v.slotId));
    const px = this.playerMode === 'driving' ? this.truckX : this.driverX;
    const pz = this.playerMode === 'driving' ? this.truckZ : this.driverZ;

    const candidates = this.worldRig.violationSpawnSlots.filter((s) => {
      if (usedIds.has(s.id)) return false;
      const d = Math.hypot(s.x - px, s.z - pz);
      return d >= 64;
    });
    if (candidates.length === 0) return;

    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    this.spawnSingleViolator(pick);
  }

  private spawnSingleViolator(slot: ViolationSpawnSlot): void {
    const car = buildStylizedVehicle({
      style: slot.style,
      color: slot.color,
      label: slot.label,
      hazardLights: true,
    });
    const gy = slot.reason === 'Parked on Sidewalk' ? 0.14 : 0.0;
    car.root.position.set(slot.x, gy, slot.z);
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

    this.bloomPass.strength = next.preset === 'ultra' ? 0.32 : 0.25;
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
        this.camPitch = Math.min(0.95, Math.max(0.14, this.camPitch + dy * 0.005));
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
      const minD = this.playerMode === 'driving' ? 9.5 : 4.2;
      const maxD = this.playerMode === 'driving' ? 22.0 : 12.5;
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
   * Texel-snapped directional shadow frustum stabilization:
   * Projects player focus into light-space basis and rounds to exact shadow-map texel
   * increments so shadow edges NEVER crawl or shimmer while driving!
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
      .multiplyScalar(92)
      .add(this.sunLight.target.position);
  }

  private buildDynamicObstacles(excludeTruck: boolean): DynamicCircleObstacle[] {
    this.dynamicObstaclesBuf.length = 0;

    // 1. All AI traffic cars
    const traffic = this.ambientCity.getTrafficObstacles();
    for (let i = 0; i < traffic.length; i++) {
      this.dynamicObstaclesBuf.push(traffic[i]);
    }

    // 2. All parked violator cars
    for (let i = 0; i < this.activeViolators.length; i++) {
      const v = this.activeViolators[i];
      if (v.state === 'parked') {
        this.dynamicObstaclesBuf.push({ x: v.x, z: v.z, radius: CAR_COLLIDER_RADIUS });
      }
    }

    // 3. Tow truck (for on-foot driver)
    if (!excludeTruck) {
      this.dynamicObstaclesBuf.push({
        x: this.truckX,
        z: this.truckZ,
        radius: TRUCK_RADIUS * 0.94,
      });
    }

    return this.dynamicObstaclesBuf;
  }

  private stepSimulation(dt: number): void {
    const input = this.input.sample();
    if (this.impactSoundCooldown > 0) this.impactSoundCooldown -= dt;

    if (Math.abs(input.lookX) > 0.02 || Math.abs(input.lookY) > 0.02) {
      this.camYaw = normalizeAngle(this.camYaw - input.lookX * dt * 2.2);
      this.camPitch = Math.min(0.95, Math.max(0.14, this.camPitch + input.lookY * dt * 1.4));
      this.camManualTimer = 2.4;
    }

    // Step active 4-step manual hook-up or unhook animation sequence
    if (this.hookingTarget) {
      const hookRate = 0.88 * (1 + (this.winchLevel - 1) * 0.2);
      this.hookingProgress = Math.min(1, this.hookingProgress + dt * hookRate);
      // Turn driver toward target bumper & play crouch/latch pose
      const bumper = this.getViolatorFrontBumperWorld(this.hookingTarget);
      const faceYaw = Math.atan2(bumper.x - this.driverX, bumper.z - this.driverZ);
      this.driverYaw = normalizeAngle(this.driverYaw + normalizeAngle(faceYaw - this.driverYaw) * Math.min(1, dt * 12));
      this.driver.root.rotation.y = this.driverYaw;
      this.driver.leftArm.rotation.x = -0.9 - Math.sin(this.hookingProgress * Math.PI * 3) * 0.25;
      this.driver.rightArm.rotation.x = -1.05 + Math.sin(this.hookingProgress * Math.PI * 3) * 0.25;
      this.driver.bodyGroup.position.y = -0.14 * Math.sin(this.hookingProgress * Math.PI);
      this.towTruck.winchDrum.rotation.x += dt * 7.5;

      if (this.hookingProgress >= 1) {
        this.finishManualHookUp(this.hookingTarget);
      }
    } else if (this.unhookingProgress > 0) {
      this.unhookingProgress = Math.min(1, this.unhookingProgress + dt * 1.35);
      this.driver.leftArm.rotation.x = -0.85;
      this.driver.rightArm.rotation.x = -0.95;
      this.towTruck.winchDrum.rotation.x -= dt * 7.5;
      if (this.unhookingProgress >= 1) {
        this.finishManualUnhook();
      }
    } else if (this.playerMode === 'driving') {
      this.stepTruckDriving(dt, input.moveX, input.moveY, input.brake);
    } else {
      this.stepDriverWalking(dt, input.moveX, input.moveY);
      this.truckSpeed *= Math.max(0, 1 - dt * 5.0);
    }

    // Boom hoist elevation & winch drum rotation
    const targetBoom = this.towedViolator ? 1 : this.hookingTarget ? 0.35 : 0;
    const winchSpeed = 5.5 * (1 + (this.winchLevel - 1) * 0.25);
    this.boomElevation += (targetBoom - this.boomElevation) * (1 - Math.exp(-dt * winchSpeed));
    this.towTruck.boomPivot.rotation.x = this.boomElevation * 0.22;

    if (this.towedViolator) {
      this.stepTowedCar(dt, this.towedViolator);
    }

    // Update dynamic braided steel tow cable + forged J-hook mesh!
    this.updateDynamicTowCable();

    // Update diegetic alignment guide behind tow truck rear winch when near a violator
    this.updateRearAlignmentGuide();

    // Rare realistic violator spawner (every 5–10 minutes while < 3 active city-wide)
    if (this.activeViolators.length < MAX_ACTIVE_VIOLATORS) {
      this.nextViolatorSpawnTimer -= dt;
      if (this.nextViolatorSpawnTimer <= 0) {
        this.trySpawnOneRareViolator();
        this.nextViolatorSpawnTimer = this.randomSpawnInterval();
      }
    }

    if (this.witnessCallCooldown > 0) {
      this.witnessCallCooldown -= dt;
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

  /** Renders real-time braided steel tow cable stretching from boom pulley tip to hooked car bumper! */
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

    // During manual hook-up animation, smoothly extend the steel cable from boom -> bumper!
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

  /** Shows subtle diegetic rear winch alignment arc when backing up near an illegally parked car. */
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

    const hookRange = 6.8 + (this.winchLevel - 1) * 0.7;
    if (bestDist <= 14.5) {
      this.towTruck.alignmentGuide.visible = true;
      const aligned = bestDist <= hookRange;
      this.towTruck.alignmentGuideMat.color.setHex(aligned ? 0x48e08a : 0xffbe3b);
      this.towTruck.alignmentGuideMat.opacity = aligned ? 0.82 : 0.45;
    } else {
      this.towTruck.alignmentGuide.visible = false;
    }
  }

  private stepTruckDriving(dt: number, steerInput: number, throttleInput: number, handbrake: boolean): void {
    const truckMult = 1 + (this.truckLevel - 1) * 0.14;
    const maxForward = 21.0 * truckMult;
    const maxReverse = -8.0 * (1 + (this.truckLevel - 1) * 0.08);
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
        accel = 14.4 * truckMult * towPenalty * throttleInput;
      }
    } else if (throttleInput < -0.05) {
      if (this.truckSpeed > 0.5) {
        isBraking = true;
        accel = 27.0 * throttleInput;
      } else {
        accel = 9.8 * throttleInput;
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

    const vx = Math.sin(this.truckYaw) * this.truckSpeed;
    const vz = Math.cos(this.truckYaw) * this.truckSpeed;
    const nextX = this.truckX + vx * dt;
    const nextZ = this.truckZ + vz * dt;

    // Unified Solid Spatial Collision with smooth sliding velocity projection!
    const dynObs = this.buildDynamicObstacles(true);
    const resolved = this.worldRig.collision.resolveCircle(
      nextX,
      nextZ,
      TRUCK_RADIUS,
      this.worldRig.worldHalfExtent,
      dynObs,
    );

    if (resolved.collided) {
      // Project truck forward velocity along the wall tangent so it glides smoothly instead of snagging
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
        // Damp normal impact component + slight realistic bounce on hard hits
        const slideKeep = Math.max(0.18, 1.0 - intoWall * 0.82);
        this.truckSpeed *= slideKeep;
      }
    }

    this.truckX = resolved.x;
    this.truckZ = resolved.z;

    const truckGroundY = this.getGroundY(this.truckX, this.truckZ) > 0.05 ? 0.1 : 0.0;
    this.towTruck.root.position.set(this.truckX, truckGroundY, this.truckZ);
    this.towTruck.root.rotation.y = this.truckYaw;
    this.towTruck.frontLeftPivot.rotation.y = this.truckSteerAngle;
    this.towTruck.frontRightPivot.rotation.y = this.truckSteerAngle;

    this.truckWheelSpin += (this.truckSpeed * dt) / 0.5;
    for (const wheel of this.towTruck.wheelMeshes) {
      wheel.rotation.x = this.truckWheelSpin;
    }

    const targetPitch = isBraking ? 0.042 : -accel * 0.0022;
    const targetRoll = -this.truckSteerAngle * Math.min(absSpeed / 14, 1) * 0.068;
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

    // Tire dust particles behind dual rear axles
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

  /** Physically articulated trailer-towing physics with realistic swing lag, brake lights & suspension dip */
  private stepTowedCar(dt: number, towed: ActiveViolator): void {
    const hitch = this.getTruckRearWinchWorld();
    const cableSpacing = 0.62;
    const targetDist = towed.car.halfLength + cableSpacing;

    const dx = hitch.x - towed.x;
    const dz = hitch.z - towed.z;
    const dist = Math.hypot(dx, dz);

    if (dist > 0.05) {
      const desiredYaw = Math.atan2(dx, dz);
      const yawDiff = normalizeAngle(desiredYaw - towed.yaw);
      // Realistic articulated trailer pivot: responds smoothly to truck velocity so it swings naturally on turns!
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

    if (towed.suspensionDip > 0) {
      towed.suspensionDip = Math.max(0, towed.suspensionDip - dt * 2.8);
    }

    const carGroundY = this.getGroundY(towed.x, towed.z) > 0.05 ? 0.1 : 0.0;
    towed.car.root.position.set(towed.x, carGroundY, towed.z);
    towed.car.root.rotation.y = towed.yaw;
    const dipBounce = Math.sin(towed.suspensionDip * Math.PI) * 0.18;
    towed.car.bodyGroup.position.y = this.boomElevation * 0.28 - dipBounce;
    towed.car.bodyGroup.rotation.x = -this.boomElevation * 0.09 + dipBounce * 0.35;
    towed.car.brakeLightMat.emissiveIntensity = this.truckBraking ? 2.8 : 0.45;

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

      const speed = 7.2 * inputMag;
      const nextX = this.driverX + nx * speed * dt;
      const nextZ = this.driverZ + nz * speed * dt;

      // Solid sliding collision against EVERY building, wall, pole, tree, fence, counter, traffic car & truck!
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

      this.driverWalkPhase += dt * 11.5 * inputMag;
      const stepIdx = Math.floor(this.driverWalkPhase / Math.PI);
      if (stepIdx !== this.lastFootstepStep) {
        this.lastFootstepStep = stepIdx;
        soundEngine.playFootstep(stepIdx % 2 === 0);
        const gy = this.getGroundY(this.driverX, this.driverZ);
        this.particles.emitDust(this.driverX, gy + 0.08, this.driverZ, -nx * 0.6, 0.16, -nz * 0.6, 0.3);
      }

      const swing = Math.sin(this.driverWalkPhase) * 0.62;
      this.driver.leftLeg.rotation.x = swing;
      this.driver.rightLeg.rotation.x = -swing;
      this.driver.leftArm.rotation.x = -swing * 0.78;
      this.driver.rightArm.rotation.x = swing * 0.78;
      this.driver.bodyGroup.position.y = Math.abs(Math.cos(this.driverWalkPhase)) * 0.065;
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
    if (this.hookingTarget) {
      return { type: 'none', label: '' };
    }

    const px = this.playerMode === 'driving' ? this.truckX : this.driverX;
    const pz = this.playerMode === 'driving' ? this.truckZ : this.driverZ;

    // 1. Inside Walkable Impound Office: Physical Cash Box OR Service Counter Dialogue!
    if (this.playerMode === 'walking') {
      if (this.pendingCashBoxAmount > 0) {
        const cashDist = Math.hypot(
          px - this.worldRig.cashBoxPos.x,
          pz - this.worldRig.cashBoxPos.z,
        );
        if (cashDist <= this.worldRig.cashBoxRadius) {
          return {
            type: 'cash_box',
            label: `Collect Cash Box ($${this.pendingCashBoxAmount})`,
            sublabel: 'Open register & log impound fee',
          };
        }
      }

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
                ? `${this.pendingClaimsCount} citizen waiting at glass`
                : 'Customer walking up to counter…'
              : 'Open Impound Dispatch Log',
        };
      }
    }

    // 2. Manual Unhook / Deposit (MUST be on foot near rear winch / hooked car bumper!)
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
        const distToHitch = Math.hypot(this.driverX - midX, this.driverZ - midZ);
        if (distToHitch <= 3.6) {
          if (dropDist <= this.worldRig.dropOffRadius) {
            return {
              type: 'deposit_car',
              label: 'Unhook & Deposit',
              sublabel: `Release ${this.towedViolator.car.label} into lot`,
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

    // 3. Grounded 4-Step Manual Towing (NO teleport-hooking while driving!)
    if (this.playerMode === 'walking') {
      const winch = this.getTruckRearWinchWorld();
      const maxWinchRange = 6.8 + (this.winchLevel - 1) * 0.7;

      let nearest: ActiveViolator | null = null;
      let nearestBumperDist = Infinity;
      for (const v of this.activeViolators) {
        if (v.state !== 'parked') continue;
        const bumper = this.getViolatorFrontBumperWorld(v);
        const dBumper = Math.hypot(this.driverX - bumper.x, this.driverZ - bumper.z);
        const dCenter = Math.hypot(this.driverX - v.x, this.driverZ - v.z);
        const d = Math.min(dBumper, dCenter);
        if (d < nearestBumperDist) {
          nearestBumperDist = d;
          nearest = v;
        }
      }

      if (nearest && nearestBumperDist <= 3.2) {
        const bumper = this.getViolatorFrontBumperWorld(nearest);
        const winchToBumper = Math.hypot(winch.x - bumper.x, winch.z - bumper.z);
        const winchToCenter = Math.hypot(winch.x - nearest.x, winch.z - nearest.z);
        if (Math.min(winchToBumper, winchToCenter) <= maxWinchRange) {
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

    // Cinematic Impound Office interior counter framing while talking to customer!
    if (this.serviceWindowFocus) {
      this.scratchTarget.set(38.5, 1.8, -20.4);
      this.scratchCamDesired.set(42.4, 2.35, -18.2);
      const damp = 1 - Math.exp(-dt * 6.5);
      this.camFocusCurrent.lerp(this.scratchTarget, damp);
      this.camera.position.lerp(this.scratchCamDesired, damp);
      this.applyCameraShakeOffset();
      this.camera.lookAt(this.camFocusCurrent);
      this.updateShadowFrustumCenter(38, -20);
      return;
    }

    if (!this.playing) {
      if (this.activePointerId === null) {
        this.titleOrbitTheta += dt * 0.1;
      }
      const radius = 44.0;
      const phi = 1.08;
      const focusX = 14.0;
      const focusY = 4.2;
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
    const focusY = this.playerMode === 'driving' ? 2.15 : inOffice ? 1.55 : 1.52;

    // Smooth interior camera pullback so ceiling roof NEVER obstructs view inside the Impound Office!
    const desiredDist = inOffice ? Math.min(this.camDistance, 4.0) : this.camDistance;
    const desiredPitch = inOffice ? Math.min(this.camPitch, 0.24) : this.camPitch;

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
      // Keep camera safely below the 4.2m office roof & inside interior walls!
      const b = this.worldRig.officeInteriorBounds;
      camY = Math.min(camY, 3.65);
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
    const shake = this.camShakeTrauma * this.camShakeTrauma * 0.4;
    const t = this.elapsedSeconds * 52;
    this.camera.position.x += Math.sin(t * 1.1) * shake;
    this.camera.position.y += Math.cos(t * 1.7) * shake * 0.65;
    this.camera.position.z += Math.sin(t * 1.3 + 1.2) * shake;
  }

  private animateWorldDetails(elapsed: number, dt: number): void {
    this.skyRig.update(elapsed);
    this.worldRig.update(
      elapsed,
      dt,
      Boolean(this.towedViolator),
      this.pendingClaimsCount > 0,
      this.pendingCashBoxAmount > 0,
    );
    this.particles.update(dt);
    this.gpsGuide.update(
      elapsed,
      this.playing ? this.activeGpsRoute : [],
      this.playing ? this.activeGpsTarget : null,
    );

    // Update 14 AI Traffic Cars & 20 Detailed Pedestrians + Witness Dispatch Calls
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

    const px = this.playerMode === 'driving' ? this.truckX : this.driverX;
    const pz = this.playerMode === 'driving' ? this.truckZ : this.driverZ;
    this.ambientCity.update(
      dt,
      px,
      pz,
      this.truckX,
      this.truckZ,
      this.towedViolator ? { x: this.towedViolator.x, z: this.towedViolator.z } : null,
      this.witnessBuf,
      this.playing && this.witnessCallCooldown <= 0,
      (violatorId, witnessName) => this.handleWitnessReport(violatorId, witnessName),
    );

    // Rotating LED Amber Lightbar on Tow Truck
    const strobe = Math.sin(elapsed * (this.towedViolator ? 12.0 : 8.5));
    this.towTruck.beaconLeftMat.emissiveIntensity = strobe > 0 ? 3.2 : 0.45;
    this.towTruck.beaconRightMat.emissiveIntensity = strobe <= 0 ? 3.2 : 0.45;
    this.towTruck.beaconRotor.rotation.y = elapsed * 10.5;
    this.towTruck.beaconLight.intensity = 1.6 + Math.abs(strobe) * 1.4;

    // Blinking violator hazard flashers & subtle marker bob
    const hazardOn = Math.sin(elapsed * 6.4) > 0;
    for (let i = 0; i < this.activeViolators.length; i++) {
      const v = this.activeViolators[i];
      for (const mat of v.car.hazardMats) {
        mat.emissiveIntensity = hazardOn ? 2.4 : 0.25;
      }
      if (v.marker.visible) {
        const isTracked = this.activeGpsTarget?.kind === 'violator' && this.activeGpsTarget.id === v.slotId;
        v.marker.position.y = 2.55 + Math.sin(elapsed * 3.4 + i) * 0.22;
        v.marker.rotation.y = elapsed * (isTracked ? 3.4 : 1.6);
        v.marker.scale.setScalar(isTracked ? 1.3 : 1.0);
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

    let objectiveText = 'Patrol city or check Phone GPS for witness reports';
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
      if (inDropOffZone) {
        objectiveText =
          this.playerMode === 'driving'
            ? 'In Drop-Off Bay — Exit Truck & walk to rear to Unhook'
            : 'Walk to rear bumper & tap Unhook & Deposit';
      } else {
        objectiveText =
          this.playerMode === 'walking'
            ? 'Hooked! Enter Truck & drive to Car Dump Bay'
            : 'Haul to Car Dump Drop-Off Bay';
      }
    } else if (this.towTruck.alignmentGuide.visible && this.playerMode === 'driving') {
      const winch = this.getTruckRearWinchWorld();
      const maxWinch = 6.8 + (this.winchLevel - 1) * 0.7;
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
        : 'Back rear winch close to target car bumper';
    } else if (this.activeGpsTarget) {
      const d = Math.hypot(this.activeGpsTarget.x - px, this.activeGpsTarget.z - pz);
      objectiveDistance = Math.round(d);
      objectiveBearingRad = Math.atan2(this.activeGpsTarget.x - px, this.activeGpsTarget.z - pz);
      objectiveText =
        this.activeGpsTarget.kind === 'impound'
          ? 'GPS → Car Dump Drop-Off Bay'
          : `GPS → ${this.activeGpsTarget.label}`;
    } else if (this.pendingClaimsCount > 0) {
      objectiveText = 'Walk inside Impound Office counter to meet citizen';
      objectiveDistance = Math.round(
        Math.hypot(this.worldRig.serviceDeskPos.x - px, this.worldRig.serviceDeskPos.z - pz),
      );
      objectiveBearingRad = Math.atan2(
        this.worldRig.serviceDeskPos.x - px,
        this.worldRig.serviceDeskPos.z - pz,
      );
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
        objectiveText = `${nearest.reason} · ${nearest.streetDesc}`;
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

    const impoundedBayCount = this.impoundedBayCars.filter(Boolean).length;
    const canEnterExitTruck =
      this.playerMode === 'driving' ||
      Math.hypot(this.driverX - this.truckX, this.driverZ - this.truckZ) <= 5.8;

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

    if (this.playing) {
      this.stepSimulation(dt);
    }

    this.animateWorldDetails(this.elapsedSeconds, dt);
    this.updateCamera(dt);

    if (this.settings.postProcessing) {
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

    for (const bay of this.impoundedBayCars) {
      bay?.tracker.dispose();
    }
    this.impoundedBayCars.length = 0;

    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
    }
    this.composer.dispose();
    this.tracker.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
