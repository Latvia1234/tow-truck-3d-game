import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { GameWorldEngine } from '../game/GameWorldEngine';
import type {
  GameplayHudState,
  GraphicsSettings,
  ImpoundDepositPayload,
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
}

interface CityBackdropProps {
  graphicsSettings: GraphicsSettings;
  playing: boolean;
  serviceWindowFocus: boolean;
  truckLevel: number;
  winchLevel: number;
  payoutLevel: number;
  pendingClaimsCount: number;
  onMetrics: (metrics: PerformanceMetrics) => void;
  onHudUpdate: (hud: GameplayHudState) => void;
  onImpoundDeposit: (payload: ImpoundDepositPayload) => void;
  onOpenServiceWindow: () => void;
  onTogglePhone: () => void;
  onToast: (message: string) => void;
}

export const CityBackdrop = forwardRef<GameWorldHandle, CityBackdropProps>(function CityBackdrop(
  {
    graphicsSettings,
    playing,
    serviceWindowFocus,
    truckLevel,
    winchLevel,
    payoutLevel,
    pendingClaimsCount,
    onMetrics,
    onHudUpdate,
    onImpoundDeposit,
    onOpenServiceWindow,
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
    onTogglePhone,
    onToast,
  });
  callbacksRef.current = {
    onMetrics,
    onHudUpdate,
    onImpoundDeposit,
    onOpenServiceWindow,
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
      onTogglePhone: () => callbacksRef.current.onTogglePhone(),
      onToast: (msg) => callbacksRef.current.onToast(msg),
    });
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
    // Mount WebGL context once; subsequent updates mutate engine state cleanly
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
    engineRef.current?.setProfileLevels(truckLevel, winchLevel, payoutLevel);
  }, [truckLevel, winchLevel, payoutLevel]);

  useEffect(() => {
    engineRef.current?.setPendingClaimsCount(pendingClaimsCount);
  }, [pendingClaimsCount]);

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-0 h-full w-full overflow-hidden bg-harbor-950"
    />
  );
});
