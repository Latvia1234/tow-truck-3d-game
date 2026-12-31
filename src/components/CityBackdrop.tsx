import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { GameWorldEngine } from '../game/GameWorldEngine';
import type {
  GameplayHudState,
  GraphicsSettings,
  ImpoundDepositPayload,
  KeyTurnSession,
  PerformanceMetrics,
} from '../types/game';

export interface GameWorldHandle {
  setTouchMove: (x: number, y: number) => void;
  setTouchLook: (x: number, y: number) => void;
  setTouchBrake: (active: boolean) => void;
  triggerPrimaryAction: () => void;
  toggleEnterExitTruck: () => void;
  setGpsWaypoint: (kind: 'violator' | 'impound' | null, violatorId?: string) => void;
  acceptDispatchCall: (callId: string) => void;
  dismissIncomingCall: () => void;
  markCallsRead: () => void;
  releaseImpoundBays: (bayIndices: number[]) => void;
  triggerCameraShake: (trauma?: number) => void;
  triggerCashBoxOpened: () => void;
  setKeyTurnProgress: (progress: number) => void;
  completeKeyTurn: (mode: 'unlock' | 'lock') => void;
}

interface CityBackdropProps {
  graphicsSettings: GraphicsSettings;
  playing: boolean;
  serviceWindowFocus: boolean;
  keyTurnSession: KeyTurnSession | null;
  truckLevel: number;
  winchLevel: number;
  payoutLevel: number;
  pendingClaimsCount: number;
  pendingCashBoxAmount: number;
  onMetrics: (metrics: PerformanceMetrics) => void;
  onHudUpdate: (hud: GameplayHudState) => void;
  onImpoundDeposit: (payload: ImpoundDepositPayload) => void;
  onOpenServiceWindow: () => void;
  onCollectCashBox: () => void;
  onStartKeyTurn: (session: KeyTurnSession) => void;
  onTogglePhone: () => void;
  onToast: (message: string) => void;
}

export const CityBackdrop = forwardRef<GameWorldHandle, CityBackdropProps>(function CityBackdrop(
  {
    graphicsSettings,
    playing,
    serviceWindowFocus,
    keyTurnSession,
    truckLevel,
    winchLevel,
    payoutLevel,
    pendingClaimsCount,
    pendingCashBoxAmount,
    onMetrics,
    onHudUpdate,
    onImpoundDeposit,
    onOpenServiceWindow,
    onCollectCashBox,
    onStartKeyTurn,
    onTogglePhone,
    onToast,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameWorldEngine | null>(null);

  const callbacksRef = useRef({
    onMetrics,
    onHudUpdate,
    onImpoundDeposit,
    onOpenServiceWindow,
    onCollectCashBox,
    onStartKeyTurn,
    onTogglePhone,
    onToast,
  });
  callbacksRef.current = {
    onMetrics,
    onHudUpdate,
    onImpoundDeposit,
    onOpenServiceWindow,
    onCollectCashBox,
    onStartKeyTurn,
    onTogglePhone,
    onToast,
  };

  useImperativeHandle(
    ref,
    () => ({
      setTouchMove: (x, y) => engineRef.current?.setTouchMove(x, y),
      setTouchLook: (x, y) => engineRef.current?.setTouchLook(x, y),
      setTouchBrake: (active) => engineRef.current?.setTouchBrake(active),
      triggerPrimaryAction: () => engineRef.current?.triggerPrimaryAction(),
      toggleEnterExitTruck: () => engineRef.current?.toggleEnterExitTruck(),
      setGpsWaypoint: (kind, id) => engineRef.current?.setGpsWaypoint(kind, id),
      acceptDispatchCall: (callId) => engineRef.current?.acceptDispatchCall(callId),
      dismissIncomingCall: () => engineRef.current?.dismissIncomingCall(),
      markCallsRead: () => engineRef.current?.markCallsRead(),
      releaseImpoundBays: (bayIndices) => engineRef.current?.releaseImpoundBays(bayIndices),
      triggerCameraShake: (trauma) => engineRef.current?.triggerCameraShake(trauma),
      triggerCashBoxOpened: () => engineRef.current?.triggerCashBoxOpened(),
      setKeyTurnProgress: (p) => engineRef.current?.setKeyTurnProgress(p),
      completeKeyTurn: (mode) => engineRef.current?.completeKeyTurn(mode),
    }),
    [],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const engine = new GameWorldEngine(container, graphicsSettings, {
      onMetrics: (m) => callbacksRef.current.onMetrics(m),
      onHudUpdate: (h) => callbacksRef.current.onHudUpdate(h),
      onImpoundDeposit: (p) => callbacksRef.current.onImpoundDeposit(p),
      onOpenServiceWindow: () => callbacksRef.current.onOpenServiceWindow(),
      onCollectCashBox: () => callbacksRef.current.onCollectCashBox(),
      onStartKeyTurn: (s) => callbacksRef.current.onStartKeyTurn(s),
      onTogglePhone: () => callbacksRef.current.onTogglePhone(),
      onToast: (msg) => callbacksRef.current.onToast(msg),
    });
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.applyGraphicsSettings(graphicsSettings);
  }, [graphicsSettings]);

  useEffect(() => {
    engineRef.current?.setPlaying(playing);
  }, [playing]);

  useEffect(() => {
    engineRef.current?.setServiceWindowFocus(serviceWindowFocus);
  }, [serviceWindowFocus]);

  useEffect(() => {
    engineRef.current?.setKeyTurnFocus(keyTurnSession);
  }, [keyTurnSession]);

  useEffect(() => {
    engineRef.current?.setProfileLevels(truckLevel, winchLevel, payoutLevel);
  }, [truckLevel, winchLevel, payoutLevel]);

  useEffect(() => {
    engineRef.current?.setPendingClaimsCount(pendingClaimsCount);
  }, [pendingClaimsCount]);

  useEffect(() => {
    engineRef.current?.setPendingCashBoxAmount(pendingCashBoxAmount);
  }, [pendingCashBoxAmount]);

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-0 h-full w-full overflow-hidden bg-harbor-950"
    />
  );
});
