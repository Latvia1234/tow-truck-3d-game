export type GraphicsPreset = 'low' | 'medium' | 'high' | 'ultra';
export type ShadowQuality = 'off' | 'low' | 'medium' | 'high' | 'ultra';

export interface GraphicsSettings {
  preset: GraphicsPreset;
  /** Target resolution multiplier (0.5 to 2.0, supports 1080p+ on iPad Pro M4) */
  resolutionScale: number;
  shadows: ShadowQuality;
  postProcessing: boolean;
  showFps: boolean;
  audioVolume?: number;
  audioMuted?: boolean;
}

export interface UserProfile {
  cash: number;
  reputation: number;
  towedCount: number;
  truckLevel: number;
  winchLevel: number;
  payoutLevel: number;
  graphicsSettings: GraphicsSettings;
}

export interface PerformanceMetrics {
  fps: number;
  frameTimeMs: number;
  renderWidth: number;
  renderHeight: number;
  effectiveDpr: number;
  drawCalls: number;
  triangles: number;
  dynamicScaleActive: boolean;
}

export type PlayerMode = 'driving' | 'walking';

export type ViolationReason =
  | 'Blocking Crosswalk'
  | 'Double-Parked'
  | 'Parked on Sidewalk'
  | 'Fire Hydrant Zone'
  | 'No-Parking Red Curb';

export type ContextualActionType =
  | 'none'
  | 'hook_car'
  | 'deposit_car'
  | 'release_car'
  | 'tag_violation'
  | 'service_window'
  | 'cash_box'
  | 'staff_door';

export interface ContextualAction {
  type: ContextualActionType;
  label: string;
  sublabel?: string;
  targetId?: string;
}

export interface KeyTurnSession {
  mode: 'unlock' | 'lock';
  fromStaffSide: boolean;
}

export interface PendingCashBoxPayout {
  encounterId: string;
  npcName: string;
  claimedRecordIds: string[];
  baseFee: number;
  bonusDelta: number;
  totalCash: number;
  reputationDelta: number;
  summary: string;
}

export interface MinimapBlip {
  id: string;
  x: number;
  z: number;
  kind: 'violator' | 'reported' | 'truck' | 'impound' | 'window';
}

export interface RoutePoint {
  x: number;
  z: number;
}

export interface DispatchCall {
  id: string;
  violatorId: string;
  callerName: string;
  callerInitials: string;
  callerColor: string;
  message: string;
  streetDesc: string;
  carLabel: string;
  reason: ViolationReason;
  rewardCash: number;
  x: number;
  z: number;
  isAccepted: boolean;
  timestampMs: number;
}

export interface ViolatorMapItem {
  id: string;
  carLabel: string;
  reason: ViolationReason;
  streetDesc: string;
  x: number;
  z: number;
  rewardCash: number;
  isReported: boolean;
  callerName?: string;
}

export interface GpsTarget {
  kind: 'violator' | 'impound';
  id: string;
  label: string;
  sublabel: string;
  x: number;
  z: number;
}

export interface ImpoundRecord {
  id: string;
  carLabel: string;
  violation: ViolationReason;
  streetDesc: string;
  bayIndex: number;
  depositedAt: number;
}

export type NpcPersonality = 'honest' | 'liar' | 'aggressive';
export type QteActionKind = 'dodge' | 'block' | 'calm';

export interface QteBeat {
  prompt: string;
  telegraph: string;
  requiredAction: QteActionKind;
  durationMs: number;
}

export interface DialogueChoice {
  id: string;
  label: string;
  hint?: string;
  tone: 'calm' | 'firm' | 'evidence' | 'negotiate' | 'confront';
  outcome:
    | {
        kind: 'next';
        npcReply: string;
        moodDelta: number;
        choices: DialogueChoice[];
      }
    | {
        kind: 'qte';
        npcReply: string;
        beats: QteBeat[];
        baseFee: number;
      }
    | {
        kind: 'resolve';
        npcReply: string;
        cashEarned: number;
        reputationDelta: number;
        summary: string;
      };
}

export interface ServiceEncounter {
  id: string;
  npcName: string;
  npcInitials: string;
  npcColor: string;
  npcRole: string;
  personality: NpcPersonality;
  isMultiCar: boolean;
  isSurpriseClaim: boolean;
  claimedRecordIds: string[];
  vehicleSummary: string;
  officialEvidence: Array<{
    carLabel: string;
    violation: ViolationReason;
    streetDesc: string;
  }>;
  baseFee: number;
  initialMood: number;
  openingLine: string;
  choices: DialogueChoice[];
}

export type UpgradeKey = 'truckLevel' | 'winchLevel' | 'payoutLevel';

export interface UpgradeDefinition {
  key: UpgradeKey;
  title: string;
  subtitle: string;
  maxLevel: number;
  costs: number[]; // cost to go from level i -> level i+1 (index 0 = Lv.1->2)
  effectLabel: (level: number) => string;
}

export const UPGRADE_DEFINITIONS: UpgradeDefinition[] = [
  {
    key: 'truckLevel',
    title: 'Tow Rig Engine & Steering',
    subtitle: 'Higher top speed, quicker launch, sharper city cornering',
    maxLevel: 5,
    costs: [250, 550, 950, 1500],
    effectLabel: (lv) => `+${(lv - 1) * 14}% Speed & Handling`,
  },
  {
    key: 'winchLevel',
    title: 'Rapid Hydraulic Winch',
    subtitle: 'Faster boom hoist, wider hook reach, lighter tow drag',
    maxLevel: 5,
    costs: [200, 480, 850, 1350],
    effectLabel: (lv) => `${(9.5 + (lv - 1) * 1.6).toFixed(1)}m Reach · +${(lv - 1) * 20}% Winch Speed`,
  },
  {
    key: 'payoutLevel',
    title: 'Impound Fee Schedule',
    subtitle: 'Boosts tow drop-offs, dispatch bonuses & counter claim fees',
    maxLevel: 5,
    costs: [300, 650, 1100, 1750],
    effectLabel: (lv) => `${100 + (lv - 1) * 25}% Payout Multiplier`,
  },
];

export interface GameplayHudState {
  mode: PlayerMode;
  speedKmh: number;
  isReversing: boolean;
  isBraking: boolean;
  canEnterExitTruck: boolean;
  towedCarLabel: string | null;
  towedCarViolation: ViolationReason | null;
  inDropOffZone: boolean;
  distanceToDropOff: number;
  activeViolatorsCount: number;
  impoundedBayCount: number;
  maxImpoundBays: number;
  pendingClaimsCount: number;
  action: ContextualAction;
  objectiveText: string;
  objectiveDistance: number | null;
  objectiveBearingRad: number | null;
  playerX: number;
  playerZ: number;
  playerHeading: number;
  truckX: number;
  truckZ: number;
  cameraYaw: number;
  dropOffX: number;
  dropOffZ: number;
  blips: MinimapBlip[];
  violators: ViolatorMapItem[];
  dispatchCalls: DispatchCall[];
  incomingCall: DispatchCall | null;
  unreadCallCount: number;
  gpsTarget: GpsTarget | null;
  gpsRoute: RoutePoint[];
}

export interface ImpoundDepositPayload {
  record: ImpoundRecord;
  cashEarned: number;
  reputationEarned: number;
  wasDispatchCall: boolean;
}

export const GRAPHICS_PRESETS: Record<GraphicsPreset, Omit<GraphicsSettings, 'showFps'>> = {
  low: {
    preset: 'low',
    resolutionScale: 0.75,
    shadows: 'low',
    postProcessing: false,
  },
  medium: {
    preset: 'medium',
    resolutionScale: 1.0,
    shadows: 'medium',
    postProcessing: false,
  },
  high: {
    preset: 'high',
    resolutionScale: 1.35,
    shadows: 'high',
    postProcessing: true,
  },
  ultra: {
    preset: 'ultra',
    resolutionScale: 1.8,
    shadows: 'ultra',
    postProcessing: true,
  },
};

export const DEFAULT_GRAPHICS_SETTINGS: GraphicsSettings = {
  ...GRAPHICS_PRESETS.high,
  showFps: true,
  audioVolume: 0.75,
  audioMuted: false,
};

export const DEFAULT_USER_PROFILE: UserProfile = {
  cash: 0,
  reputation: 50,
  towedCount: 0,
  truckLevel: 1,
  winchLevel: 1,
  payoutLevel: 1,
  graphicsSettings: { ...DEFAULT_GRAPHICS_SETTINGS },
};

export function clampResolutionScale(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_GRAPHICS_SETTINGS.resolutionScale;
  return Math.min(2.0, Math.max(0.5, Math.round(value * 20) / 20));
}

export function sanitizeGraphicsSettings(raw: unknown): GraphicsSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_GRAPHICS_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  const preset: GraphicsPreset =
    obj.preset === 'low' || obj.preset === 'medium' || obj.preset === 'high' || obj.preset === 'ultra'
      ? obj.preset
      : DEFAULT_GRAPHICS_SETTINGS.preset;

  const shadows: ShadowQuality =
    obj.shadows === 'off' ||
    obj.shadows === 'low' ||
    obj.shadows === 'medium' ||
    obj.shadows === 'high' ||
    obj.shadows === 'ultra'
      ? obj.shadows
      : GRAPHICS_PRESETS[preset].shadows;

  const resolutionScale =
    typeof obj.resolutionScale === 'number'
      ? clampResolutionScale(obj.resolutionScale)
      : GRAPHICS_PRESETS[preset].resolutionScale;

  const postProcessing =
    typeof obj.postProcessing === 'boolean'
      ? obj.postProcessing
      : GRAPHICS_PRESETS[preset].postProcessing;

  const showFps =
    typeof obj.showFps === 'boolean' ? obj.showFps : DEFAULT_GRAPHICS_SETTINGS.showFps;

  const audioVolume =
    typeof obj.audioVolume === 'number' && Number.isFinite(obj.audioVolume)
      ? Math.max(0, Math.min(1, Math.round(obj.audioVolume * 20) / 20))
      : 0.75;

  const audioMuted = typeof obj.audioMuted === 'boolean' ? obj.audioMuted : false;

  return { preset, resolutionScale, shadows, postProcessing, showFps, audioVolume, audioMuted };
}

export function sanitizeUserProfile(raw: unknown): UserProfile {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_USER_PROFILE,
      graphicsSettings: { ...DEFAULT_GRAPHICS_SETTINGS },
    };
  }
  const obj = raw as Record<string, unknown>;
  const toNonNegInt = (val: unknown, fallback: number) =>
    typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.floor(val) : fallback;

  return {
    cash: toNonNegInt(obj.cash, DEFAULT_USER_PROFILE.cash),
    reputation: toNonNegInt(obj.reputation, DEFAULT_USER_PROFILE.reputation),
    towedCount: toNonNegInt(obj.towedCount, DEFAULT_USER_PROFILE.towedCount),
    truckLevel: Math.min(5, Math.max(1, toNonNegInt(obj.truckLevel, DEFAULT_USER_PROFILE.truckLevel))),
    winchLevel: Math.min(5, Math.max(1, toNonNegInt(obj.winchLevel, DEFAULT_USER_PROFILE.winchLevel))),
    payoutLevel: Math.min(5, Math.max(1, toNonNegInt(obj.payoutLevel, DEFAULT_USER_PROFILE.payoutLevel))),
    graphicsSettings: sanitizeGraphicsSettings(obj.graphicsSettings),
  };
}
