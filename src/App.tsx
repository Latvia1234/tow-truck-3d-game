import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import { subscribeToAuthChanges } from './firebase/authService';
import {
  ensureUserProfile,
  saveFullUserProfile,
  saveGraphicsSettings,
  subscribeToUserProfile,
} from './firebase/userProfileService';
import {
  DEFAULT_USER_PROFILE,
  type GameplayHudState,
  type GraphicsSettings,
  type ImpoundDepositPayload,
  type ImpoundRecord,
  type KeyTurnSession,
  type PendingCashBoxPayout,
  type PerformanceMetrics,
  type ServiceEncounter,
  type UpgradeKey,
  type UserProfile,
} from './types/game';
import {
  buildServiceEncounter,
  buildSurpriseMultiCarEncounter,
} from './game/encounters';
import { soundEngine } from './game/soundEffects';
import { CityBackdrop, type GameWorldHandle } from './components/CityBackdrop';
import { AuthGate } from './components/AuthGate';
import { TitleScreen } from './components/TitleScreen';
import { GraphicsSettingsDrawer } from './components/GraphicsSettingsDrawer';
import { AccountDrawer } from './components/AccountDrawer';
import { FpsOverlay } from './components/FpsOverlay';
import { GameplayHud } from './components/GameplayHud';
import { ServiceWindowModal, type EncounterOutcome } from './components/ServiceWindowModal';
import { KeyTurnOverlay } from './components/KeyTurnOverlay';
import { SmartphoneOverlay } from './components/SmartphoneOverlay';
import { FloatingPopups, type FloatingPopupItem } from './components/FloatingPopups';

type ActiveDrawer = 'none' | 'graphics' | 'account';

const INITIAL_HUD: GameplayHudState = {
  mode: 'driving',
  speedKmh: 0,
  isReversing: false,
  isBraking: false,
  canEnterExitTruck: true,
  towedCarLabel: null,
  towedCarViolation: null,
  inDropOffZone: false,
  distanceToDropOff: 0,
  activeViolatorsCount: 1,
  impoundedBayCount: 4,
  maxImpoundBays: 8,
  pendingClaimsCount: 0,
  action: { type: 'none', label: '' },
  objectiveText: 'Patrol city or wait for witness dispatch call',
  objectiveDistance: null,
  objectiveBearingRad: null,
  playerX: 3.5,
  playerZ: -13.5,
  playerHeading: 0,
  truckX: 3.5,
  truckZ: -13.5,
  cameraYaw: 0,
  dropOffX: 19.0,
  dropOffZ: -18.5,
  blips: [],
  violators: [],
  dispatchCalls: [],
  incomingCall: null,
  unreadCallCount: 0,
  gpsTarget: null,
  gpsRoute: [],
};

export function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile>(DEFAULT_USER_PROFILE);
  const [profileLoading, setProfileLoading] = useState(false);
  const [syncState, setSyncState] = useState<'synced' | 'saving' | 'error'>('synced');
  const [syncError, setSyncError] = useState<string | null>(null);

  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>('none');
  const [isPlaying, setIsPlaying] = useState(false);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [serviceWindowOpen, setServiceWindowOpen] = useState(false);
  const [keyTurnSession, setKeyTurnSession] = useState<KeyTurnSession | null>(null);
  const [metrics, setMetrics] = useState<PerformanceMetrics | null>(null);
  const [hud, setHud] = useState<GameplayHudState>(INITIAL_HUD);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [popups, setPopups] = useState<FloatingPopupItem[]>([]);

  // Deposited impound records, waiting citizen queue & pending physical Cash Box payout
  const [impoundRecords, setImpoundRecords] = useState<ImpoundRecord[]>([]);
  const [encounterQueue, setEncounterQueue] = useState<ServiceEncounter[]>([]);
  const [pendingCashBox, setPendingCashBox] = useState<PendingCashBoxPayout | null>(null);
  const depositCountRef = useRef(0);
  const popupSeqRef = useRef(1);

  const profileRef = useRef<UserProfile>(profile);
  profileRef.current = profile;
  const pendingCashBoxRef = useRef<PendingCashBoxPayout | null>(pendingCashBox);
  pendingCashBoxRef.current = pendingCashBox;

  const worldRef = useRef<GameWorldHandle | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Sync audio volume & mute state from loaded/updated profile into procedural soundEngine
  useEffect(() => {
    soundEngine.setVolume(profile.graphicsSettings.audioVolume ?? 0.75);
    soundEngine.setMuted(profile.graphicsSettings.audioMuted ?? false);
  }, [profile.graphicsSettings.audioVolume, profile.graphicsSettings.audioMuted]);

  const spawnPopup = useCallback(
    (text: string, tone: FloatingPopupItem['tone'], subtext?: string) => {
      const id = popupSeqRef.current++;
      setPopups((prev) => [...prev.slice(-3), { id, text, subtext, tone }]);
      window.setTimeout(() => {
        setPopups((prev) => prev.filter((item) => item.id !== id));
      }, 2000);
    },
    [],
  );

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 4200);
  }, []);

  const persistProfile = useCallback(
    (nextProfile: UserProfile) => {
      setProfile(nextProfile);
      profileRef.current = nextProfile;

      if (!user) return;
      setSyncState('saving');
      setSyncError(null);
      saveFullUserProfile(user.uid, nextProfile)
        .then(() => setSyncState('synced'))
        .catch((err: unknown) => {
          setSyncState('error');
          setSyncError(
            err instanceof Error ? err.message : 'Unable to save progress to Firestore.',
          );
        });
    },
    [user],
  );

  const handleTogglePhone = useCallback(() => {
    soundEngine.playUiClick();
    setPhoneOpen((prev) => {
      const next = !prev;
      if (next) {
        setActiveDrawer('none');
        worldRef.current?.markCallsRead();
      }
      return next;
    });
  }, []);

  // 1. Observe mandatory Firebase Email/Password auth state
  useEffect(() => {
    const unsubscribe = subscribeToAuthChanges((nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setProfile(DEFAULT_USER_PROFILE);
        setActiveDrawer('none');
        setIsPlaying(false);
        setPhoneOpen(false);
        setServiceWindowOpen(false);
        setImpoundRecords([]);
        setEncounterQueue([]);
        setPendingCashBox(null);
        setSyncState('synced');
        setSyncError(null);
        soundEngine.silenceContinuous();
      }
    });
    return unsubscribe;
  }, []);

  // 2. Auto-create & live-sync Firestore `users/{uid}` document after login
  useEffect(() => {
    if (!user) return;
    let active = true;
    let unsubscribeDoc: (() => void) | null = null;

    setProfileLoading(true);
    setSyncError(null);

    ensureUserProfile(user.uid)
      .then((initialProfile) => {
        if (!active) return;
        setProfile(initialProfile);
        setSyncState('synced');
        setProfileLoading(false);

        unsubscribeDoc = subscribeToUserProfile(
          user.uid,
          (remoteProfile) => {
            if (!active) return;
            setProfile(remoteProfile);
            setSyncState('synced');
            setSyncError(null);
          },
          (err) => {
            if (!active) return;
            setSyncState('error');
            setSyncError(err.message);
          },
        );
      })
      .catch((err: unknown) => {
        if (!active) return;
        setProfileLoading(false);
        setSyncState('error');
        setSyncError(
          err instanceof Error
            ? err.message
            : 'Unable to sync Firestore profile. Check Firestore rules.',
        );
      });

    return () => {
      active = false;
      unsubscribeDoc?.();
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, [user]);

  // 3. Apply graphics & audio settings immediately + debounce Firestore write
  const handleGraphicsChange = useCallback(
    (nextGraphics: GraphicsSettings) => {
      setProfile((prev) => ({
        ...prev,
        graphicsSettings: nextGraphics,
      }));

      if (!user) return;
      setSyncState('saving');
      setSyncError(null);

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }

      const uid = user.uid;
      saveTimerRef.current = window.setTimeout(() => {
        saveGraphicsSettings(uid, nextGraphics)
          .then(() => setSyncState('synced'))
          .catch((err: unknown) => {
            setSyncState('error');
            setSyncError(
              err instanceof Error ? err.message : 'Failed to save settings to Firestore.',
            );
          });
      }, 220);
    },
    [user],
  );

  // 4. Car Dump Deposit: persist reward, spawn floating +$ popup, queue waiting citizen(s)
  const handleImpoundDeposit = useCallback(
    (payload: ImpoundDepositPayload) => {
      const cur = profileRef.current;
      const nextProfile: UserProfile = {
        ...cur,
        cash: cur.cash + payload.cashEarned,
        reputation: cur.reputation + payload.reputationEarned,
        towedCount: cur.towedCount + 1,
      };
      persistProfile(nextProfile);

      spawnPopup(`+$${payload.cashEarned}`, 'cash', `+${payload.reputationEarned} Rep`);

      depositCountRef.current += 1;
      setImpoundRecords((prev) => [...prev, payload.record]);

      const ownerEncounter = buildServiceEncounter([payload.record], nextProfile.payoutLevel);
      const newEncounters: ServiceEncounter[] = [ownerEncounter];

      if (depositCountRef.current % 2 === 0) {
        newEncounters.push(buildSurpriseMultiCarEncounter([], nextProfile.payoutLevel));
      }

      setEncounterQueue((prev) => [...prev, ...newEncounters]);
      soundEngine.playNotificationChime();

      const tag = payload.wasDispatchCall ? 'Dispatch Call Cleared!' : 'Car Deposited!';
      showToast(
        `${tag} Citizen arrived at Service Window to claim ${payload.record.carLabel}!`,
      );
    },
    [persistProfile, showToast, spawnPopup],
  );

  // 5. Service Window Encounter Resolution: place payment into physical 3D Cash Box on counter!
  const handleResolveEncounter = useCallback(
    (outcome: EncounterOutcome) => {
      const bonusDelta = outcome.cashEarned - outcome.baseFee;
      const nextCashBox: PendingCashBoxPayout = {
        encounterId: outcome.encounterId,
        npcName: outcome.npcName,
        claimedRecordIds: outcome.claimedRecordIds,
        baseFee: outcome.baseFee,
        bonusDelta,
        totalCash: outcome.cashEarned,
        reputationDelta: outcome.reputationDelta,
        summary: outcome.summary,
      };
      setPendingCashBox(nextCashBox);
      setEncounterQueue((prev) => prev.filter((enc) => enc.id !== outcome.encounterId));
      setServiceWindowOpen(false);
      showToast(
        `${outcome.npcName} paid $${outcome.cashEarned} — tap the glowing Cash Box on the counter to collect!`,
      );
    },
    [showToast],
  );

  // 5b. Physical 3D Cash Box Collection: slide cash drawer open, credit cash/rep, vacate bays & save to Firestore
  const handleCollectCashBox = useCallback(() => {
    const payout = pendingCashBoxRef.current;
    if (!payout) return;
    setPendingCashBox(null);
    worldRef.current?.triggerCashBoxOpened();

    const cur = profileRef.current;
    const nextProfile: UserProfile = {
      ...cur,
      cash: Math.max(0, cur.cash + payout.totalCash),
      reputation: Math.max(0, cur.reputation + payout.reputationDelta),
    };
    persistProfile(nextProfile);

    const bonusText =
      payout.bonusDelta > 0
        ? `Base $${payout.baseFee} + $${payout.bonusDelta} bonus`
        : payout.bonusDelta < 0
          ? `Base $${payout.baseFee} - $${Math.abs(payout.bonusDelta)} adj.`
          : `Base fee $${payout.baseFee}`;
    const repTag = `${payout.reputationDelta >= 0 ? '+' : ''}${payout.reputationDelta} Rep`;
    spawnPopup(`+$${payout.totalCash}`, 'cash', `${bonusText} · ${repTag}`);

    if (payout.claimedRecordIds.length > 0) {
      setImpoundRecords((prev) => {
        const claimedSet = new Set(payout.claimedRecordIds);
        const baysToClear = prev
          .filter((r) => claimedSet.has(r.id))
          .map((r) => r.bayIndex);
        if (baysToClear.length > 0) {
          worldRef.current?.releaseImpoundBays(baysToClear);
        }
        return prev.filter((r) => !claimedSet.has(r.id));
      });
    }

    showToast(`Cash Box collected: +$${payout.totalCash} (${bonusText}) · ${repTag}`);
  }, [persistProfile, showToast, spawnPopup]);

  const handleSummonSurpriseClaim = useCallback(() => {
    soundEngine.playNpcBell();
    const surprise = buildSurpriseMultiCarEncounter(impoundRecords, profileRef.current.payoutLevel);
    setEncounterQueue((prev) => [...prev, surprise]);
  }, [impoundRecords]);

  // 6. Smartphone Upgrades Purchase: apply live + popup + persist to Firestore
  const handlePurchaseUpgrade = useCallback(
    (key: UpgradeKey, cost: number) => {
      const cur = profileRef.current;
      if (cur.cash < cost || cur[key] >= 5) return;

      const nextProfile: UserProfile = {
        ...cur,
        cash: cur.cash - cost,
        [key]: cur[key] + 1,
      };
      soundEngine.playUpgradeSuccess();
      persistProfile(nextProfile);

      const label =
        key === 'truckLevel'
          ? 'Tow Rig'
          : key === 'winchLevel'
            ? 'Hydraulic Winch'
            : 'Fee Schedule';
      spawnPopup(`-$${cost}`, 'spend', `${label} Lv.${nextProfile[key]}`);
      showToast(`${label} upgraded to Lv. ${nextProfile[key]}!`);
    },
    [persistProfile, showToast, spawnPopup],
  );

  return (
    <div className="relative h-full w-full overflow-hidden">
      {/* Unified Live AAA 3D Open City World */}
      <CityBackdrop
        ref={worldRef}
        graphicsSettings={profile.graphicsSettings}
        playing={Boolean(user && isPlaying && !serviceWindowOpen && !keyTurnSession)}
        serviceWindowFocus={Boolean(user && isPlaying && serviceWindowOpen)}
        keyTurnSession={isPlaying ? keyTurnSession : null}
        truckLevel={profile.truckLevel}
        winchLevel={profile.winchLevel}
        payoutLevel={profile.payoutLevel}
        pendingClaimsCount={encounterQueue.length}
        pendingCashBoxAmount={pendingCashBox?.totalCash ?? 0}
        onMetrics={setMetrics}
        onHudUpdate={setHud}
        onImpoundDeposit={handleImpoundDeposit}
        onOpenServiceWindow={() => {
          soundEngine.playUiClick();
          setPhoneOpen(false);
          setServiceWindowOpen(true);
        }}
        onCollectCashBox={handleCollectCashBox}
        onStartKeyTurn={(session) => {
          soundEngine.playUiClick();
          setPhoneOpen(false);
          setActiveDrawer('none');
          setKeyTurnSession(session);
        }}
        onTogglePhone={handleTogglePhone}
        onToast={showToast}
      />

      {/* Animated Floating +$ Cash & +Rep Popups */}
      <FloatingPopups items={popups} />

      {/* Live FPS & Resolution Telemetry */}
      {user && profile.graphicsSettings.showFps && !phoneOpen && !keyTurnSession && (
        <FpsOverlay metrics={metrics} />
      )}

      {/* Auth Boot Spinner */}
      {!authReady && (
        <div
          role="status"
          aria-label="Checking driver session"
          className="fixed inset-0 z-30 flex items-center justify-center bg-harbor-950/60 backdrop-blur-sm"
        >
          <div className="flex items-center gap-3 rounded-2xl border border-parchment/15 bg-harbor-900/90 px-5 py-3.5 text-sm font-semibold text-parchment shadow-xl">
            <Loader2 className="h-5 w-5 animate-spin text-amber-tow" />
            <span>Connecting to Hookline Dispatch…</span>
          </div>
        </div>
      )}

      {/* Mandatory Auth Gate (No Guest Mode) */}
      {authReady && !user && <AuthGate />}

      {/* Authenticated Title Screen OR Active Gameplay HUD */}
      {authReady && user && (
        <>
          {profileLoading && !isPlaying && (
            <div
              style={{
                bottom: 'calc(var(--safe-bottom) + 18px)',
                right: 'calc(var(--safe-right) + 18px)',
              }}
              className="fixed z-30 flex items-center gap-2 rounded-xl border border-parchment/15 bg-harbor-900/85 px-3.5 py-2 text-xs text-parchment/85 backdrop-blur-md"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-tow" />
              <span>Syncing profile…</span>
            </div>
          )}

          {!isPlaying ? (
            <TitleScreen
              email={user.email ?? 'Driver'}
              profile={profile}
              onPlay={() => {
                soundEngine.playUiClick();
                setActiveDrawer('none');
                setServiceWindowOpen(false);
                setKeyTurnSession(null);
                setPhoneOpen(false);
                setIsPlaying(true);
              }}
              onOpenGraphics={() => {
                soundEngine.playUiClick();
                setActiveDrawer((prev) => (prev === 'graphics' ? 'none' : 'graphics'));
              }}
              onOpenAccount={() => {
                soundEngine.playUiClick();
                setActiveDrawer((prev) => (prev === 'account' ? 'none' : 'account'));
              }}
            />
          ) : !keyTurnSession && !serviceWindowOpen ? (
            <GameplayHud
              profile={profile}
              hud={hud}
              phoneOpen={phoneOpen}
              toastMessage={toastMessage}
              onExitToTitle={() => {
                soundEngine.playUiClick();
                setServiceWindowOpen(false);
                setKeyTurnSession(null);
                setPhoneOpen(false);
                setActiveDrawer('none');
                setIsPlaying(false);
              }}
              onOpenGraphics={() => {
                soundEngine.playUiClick();
                setPhoneOpen(false);
                setActiveDrawer((prev) => (prev === 'graphics' ? 'none' : 'graphics'));
              }}
              onTogglePhone={handleTogglePhone}
              onAcceptIncomingCall={(callId) => worldRef.current?.acceptDispatchCall(callId)}
              onDismissIncomingCall={() => {
                soundEngine.playUiClick();
                worldRef.current?.dismissIncomingCall();
              }}
              onTouchMove={(x, y) => worldRef.current?.setTouchMove(x, y)}
              onTouchLook={(x, y) => worldRef.current?.setTouchLook(x, y)}
              onTouchBrake={(active) => worldRef.current?.setTouchBrake(active)}
              onPrimaryAction={() => worldRef.current?.triggerPrimaryAction()}
              onEnterExitTruck={() => worldRef.current?.toggleEnterExitTruck()}
            />
          ) : null}

          {isPlaying && keyTurnSession && (
            <KeyTurnOverlay
              session={keyTurnSession}
              onProgressChange={(p) => worldRef.current?.setKeyTurnProgress(p)}
              onComplete={(mode) => {
                worldRef.current?.completeKeyTurn(mode);
                setKeyTurnSession(null);
              }}
              onCancel={() => setKeyTurnSession(null)}
            />
          )}

          {isPlaying && phoneOpen && !keyTurnSession && !serviceWindowOpen && (
            <SmartphoneOverlay
              profile={profile}
              hud={hud}
              onSelectViolatorGps={(violatorId) =>
                worldRef.current?.setGpsWaypoint('violator', violatorId)
              }
              onSelectImpoundGps={() => worldRef.current?.setGpsWaypoint('impound')}
              onClearGps={() => {
                soundEngine.playUiClick();
                worldRef.current?.setGpsWaypoint(null);
              }}
              onAcceptCall={(callId) => worldRef.current?.acceptDispatchCall(callId)}
              onPurchaseUpgrade={handlePurchaseUpgrade}
              onToggleAudioMute={(muted) =>
                handleGraphicsChange({ ...profile.graphicsSettings, audioMuted: muted })
              }
              onClose={() => setPhoneOpen(false)}
            />
          )}

          {serviceWindowOpen && (
            <ServiceWindowModal
              profile={profile}
              hud={hud}
              encounters={encounterQueue}
              onResolveEncounter={handleResolveEncounter}
              onSummonSurpriseClaim={handleSummonSurpriseClaim}
              onImpactShake={(trauma) => worldRef.current?.triggerCameraShake(trauma)}
              onClose={() => setServiceWindowOpen(false)}
            />
          )}

          {activeDrawer === 'graphics' && (
            <GraphicsSettingsDrawer
              settings={profile.graphicsSettings}
              metrics={metrics}
              syncState={syncState}
              syncError={syncError}
              onChange={handleGraphicsChange}
              onClose={() => setActiveDrawer('none')}
            />
          )}

          {activeDrawer === 'account' && (
            <AccountDrawer
              email={user.email ?? 'Driver'}
              uid={user.uid}
              profile={profile}
              syncState={syncState}
              syncError={syncError}
              onClose={() => setActiveDrawer('none')}
            />
          )}
        </>
      )}
    </div>
  );
}

export default App;
