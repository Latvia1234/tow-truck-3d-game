import {
  Anchor,
  ArrowLeft,
  Building2,
  CheckCircle2,
  DollarSign,
  DoorOpen,
  Footprints,
  KeyRound,
  Navigation,
  OctagonX,
  PhoneIncoming,
  Sliders,
  Smartphone,
  Truck,
  Unlink,
  X,
} from 'lucide-react';
import type { GameplayHudState, UserProfile } from '../types/game';
import { VirtualThumbstick } from './VirtualThumbstick';
import { MiniRadar } from './MiniRadar';
import { CompassBar } from './CompassBar';

interface GameplayHudProps {
  profile: UserProfile;
  hud: GameplayHudState;
  phoneOpen: boolean;
  toastMessage: string | null;
  onExitToTitle: () => void;
  onOpenGraphics: () => void;
  onTogglePhone: () => void;
  onAcceptIncomingCall: (callId: string) => void;
  onDismissIncomingCall: () => void;
  onTouchMove: (x: number, y: number) => void;
  onTouchLook: (x: number, y: number) => void;
  onTouchBrake: (active: boolean) => void;
  onPrimaryAction: () => void;
  onEnterExitTruck: () => void;
}

export function GameplayHud({
  profile,
  hud,
  phoneOpen,
  toastMessage,
  onExitToTitle,
  onOpenGraphics,
  onTogglePhone,
  onAcceptIncomingCall,
  onDismissIncomingCall,
  onTouchMove,
  onTouchLook,
  onTouchBrake,
  onPrimaryAction,
  onEnterExitTruck,
}: GameplayHudProps) {
  const action = hud.action;
  const hasAction = action.type !== 'none';
  const incoming = !phoneOpen ? hud.incomingCall : null;

  const actionStyle =
    action.type === 'deposit_car' || action.type === 'cash_box'
      ? 'bg-meadow-green text-harbor-950 border-parchment/60 shadow-[0_0_24px_rgba(72,168,104,0.65)] animate-pulse'
      : action.type === 'hook_car' || action.type === 'staff_door'
        ? 'bg-amber-tow text-harbor-950 border-parchment/50 shadow-[0_0_20px_rgba(242,159,5,0.55)]'
        : action.type === 'service_window'
          ? 'bg-coastal-teal text-harbor-950 border-parchment/50 shadow-xl'
          : 'bg-harbor-900/88 text-parchment border-parchment/25 shadow-lg';

  const ActionIcon =
    action.type === 'staff_door'
      ? KeyRound
      : action.type === 'cash_box'
        ? DollarSign
        : action.type === 'deposit_car'
          ? CheckCircle2
          : action.type === 'hook_car'
            ? Anchor
            : action.type === 'service_window'
              ? Building2
              : Unlink;

  return (
    <div className="pointer-events-none fixed inset-0 z-20 select-none">
      {/* TOP-LEFT: Menu, Graphics, Cash / Rep / Towed */}
      <div
        style={{
          top: 'calc(var(--safe-top) + 12px)',
          left: 'calc(var(--safe-left) + 12px)',
        }}
        className="pointer-events-auto fixed flex flex-wrap items-center gap-2"
      >
        <button
          type="button"
          onClick={onExitToTitle}
          aria-label="Return to title screen"
          className="flex h-11 items-center gap-1.5 rounded-xl border border-parchment/18 bg-harbor-900/82 px-3.5 font-display text-xs font-bold text-parchment shadow-lg backdrop-blur-md hover:bg-harbor-800"
        >
          <ArrowLeft className="h-4 w-4 text-amber-tow" aria-hidden="true" />
          <span>Title</span>
        </button>

        <button
          type="button"
          onClick={onOpenGraphics}
          aria-label="Open graphics settings"
          className="flex h-11 w-11 items-center justify-center rounded-xl border border-parchment/18 bg-harbor-900/82 text-coastal-teal shadow-lg backdrop-blur-md hover:bg-harbor-800"
        >
          <Sliders className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="flex h-11 items-center gap-3 rounded-xl border border-parchment/15 bg-harbor-900/82 px-3.5 text-xs shadow-lg backdrop-blur-md">
          <span className="font-display text-sm font-extrabold text-meadow-green tabular-nums">
            ${profile.cash.toLocaleString()}
          </span>
          <div className="h-4 w-px bg-parchment/15" />
          <span className="font-display font-bold text-amber-glow tabular-nums">
            Rep {profile.reputation}
          </span>
          <div className="h-4 w-px bg-parchment/15" />
          <span className="font-display font-semibold text-parchment/85 tabular-nums">
            {profile.towedCount} Towed
          </span>
        </div>

        {hud.pendingClaimsCount > 0 && (
          <div className="flex h-11 items-center gap-2 rounded-xl border border-amber-tow/55 bg-amber-tow/18 px-3 text-xs font-bold text-amber-glow shadow-lg backdrop-blur-md">
            <Building2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {hud.pendingClaimsCount} Citizen{hud.pendingClaimsCount > 1 ? 's' : ''} at Window
            </span>
          </div>
        )}
      </div>

      {/* TOP-CENTER: Scrolling Compass Bar + GPS Objective Pill */}
      <CompassBar hud={hud} />

      {/* Toast Notification below Compass */}
      {toastMessage && (
        <div
          role="status"
          style={{ top: 'calc(var(--safe-top) + 86px)' }}
          className="pointer-events-none fixed left-1/2 max-w-[min(420px,88vw)] -translate-x-1/2 rounded-xl border border-amber-tow/50 bg-harbor-900/92 px-4 py-2 text-center text-xs font-semibold text-parchment shadow-xl backdrop-blur-md"
        >
          {toastMessage}
        </div>
      )}

      {/* TOP-RIGHT (below FPS pill): Smartphone Toggle Button & Incoming Dispatch Call Banner */}
      {!phoneOpen && (
        <div
          style={{
            top: profile.graphicsSettings.showFps
              ? 'calc(var(--safe-top) + 68px)'
              : 'calc(var(--safe-top) + 14px)',
            right: 'calc(var(--safe-right) + 14px)',
          }}
          className="pointer-events-auto fixed z-30 flex flex-col items-end gap-2.5"
        >
          <button
            type="button"
            onClick={onTogglePhone}
            aria-label="Open Hookline Dispatch Smartphone"
            className={`relative flex h-13 items-center gap-2.5 rounded-2xl border px-4 font-display text-xs font-extrabold shadow-xl backdrop-blur-md transition-transform active:scale-95 ${
              incoming || hud.unreadCallCount > 0
                ? 'border-amber-tow bg-harbor-900/92 text-amber-glow shadow-[0_0_22px_rgba(242,159,5,0.45)]'
                : 'border-parchment/20 bg-harbor-900/84 text-parchment hover:bg-harbor-800'
            }`}
          >
            <Smartphone
              className={`h-5 w-5 ${incoming ? 'animate-bounce text-amber-tow' : 'text-coastal-teal'}`}
              aria-hidden="true"
            />
            <div className="text-left leading-tight">
              <div className="flex items-center gap-1.5">
                <span>Phone</span>
                <kbd className="hidden rounded bg-parchment/12 px-1 py-0.5 text-[9px] font-bold text-parchment/70 sm:inline">
                  P
                </kbd>
              </div>
              <span className="text-[10px] font-medium text-parchment/60">
                {hud.dispatchCalls.length} Calls · GPS
              </span>
            </div>

            {hud.unreadCallCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-impound-coral px-1 font-display text-[10px] font-extrabold text-parchment shadow">
                {hud.unreadCallCount}
              </span>
            )}
          </button>

          {/* Compact Incoming Citizen Call Alert Banner */}
          {incoming && (
            <div
              role="alert"
              className="w-[min(305px,calc(100vw-28px))] rounded-2xl border border-amber-tow/60 bg-harbor-900/94 p-3.5 text-parchment shadow-2xl backdrop-blur-xl"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-tow/20 text-amber-tow">
                    <PhoneIncoming className="h-4 w-4 animate-pulse" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold text-amber-glow">INCOMING DISPATCH CALL</p>
                    <p className="truncate font-display text-sm font-bold">{incoming.callerName}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onDismissIncomingCall}
                  aria-label="Dismiss incoming call banner"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-parchment/55 hover:bg-parchment/10 hover:text-parchment"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="mt-2 line-clamp-2 text-xs leading-snug text-parchment/85">
                “{incoming.message}”
              </p>

              <div className="mt-2 flex items-center justify-between text-[11px]">
                <span className="truncate text-parchment/65">{incoming.streetDesc}</span>
                <span className="ml-2 shrink-0 font-display font-extrabold text-meadow-green">
                  +${incoming.rewardCash}
                </span>
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onAcceptIncomingCall(incoming.id)}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-amber-tow font-display text-xs font-extrabold text-harbor-950 hover:bg-amber-glow"
                >
                  <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Set GPS</span>
                </button>
                <button
                  type="button"
                  onClick={onTogglePhone}
                  className="min-h-[44px] rounded-xl border border-parchment/18 bg-harbor-800/80 font-display text-xs font-bold text-parchment hover:bg-harbor-700"
                >
                  Open Phone
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* BOTTOM-LEFT: Left Virtual Thumbstick (Drive / Walk) + Radar */}
      <div
        style={{
          bottom: 'calc(var(--safe-bottom) + 18px)',
          left: 'calc(var(--safe-left) + 18px)',
        }}
        className="pointer-events-auto fixed flex items-end gap-4"
      >
        <VirtualThumbstick
          label={hud.mode === 'driving' ? 'DRIVE' : 'WALK'}
          accent="amber"
          onChange={onTouchMove}
        />
        <div className="mb-5 hidden sm:block">
          <MiniRadar hud={hud} />
        </div>
      </div>

      {/* BOTTOM-RIGHT: Contextual Action Stack + Speedometer + Right Camera Thumbstick */}
      {!phoneOpen && (
        <div
          style={{
            bottom: 'calc(var(--safe-bottom) + 18px)',
            right: 'calc(var(--safe-right) + 18px)',
          }}
          className="pointer-events-auto fixed flex items-end gap-3.5"
        >
          <div className="mb-5 flex flex-col items-end gap-2.5">
            {hasAction && (
              <button
                type="button"
                onClick={onPrimaryAction}
                className={`flex min-h-[54px] items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-left transition-transform active:scale-95 ${actionStyle}`}
              >
                <ActionIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <div className="leading-tight">
                  <div className="flex items-center gap-1.5 font-display text-sm font-extrabold">
                    <span>{action.label}</span>
                    <kbd className="hidden rounded bg-black/20 px-1.5 py-0.5 text-[10px] font-bold sm:inline">
                      E
                    </kbd>
                  </div>
                  {action.sublabel && (
                    <p className="max-w-[190px] truncate text-[11px] opacity-85">{action.sublabel}</p>
                  )}
                </div>
              </button>
            )}

            <div className="flex items-center gap-2">
              {hud.mode === 'driving' && (
                <button
                  type="button"
                  aria-label="Brake"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onTouchBrake(true);
                  }}
                  onPointerUp={(e) => {
                    e.stopPropagation();
                    onTouchBrake(false);
                  }}
                  onPointerLeave={() => onTouchBrake(false)}
                  onPointerCancel={() => onTouchBrake(false)}
                  style={{ touchAction: 'none' }}
                  className={`flex h-13 items-center gap-1.5 rounded-xl border px-3.5 font-display text-xs font-bold shadow-lg backdrop-blur-md transition-colors ${
                    hud.isBraking
                      ? 'border-impound-coral bg-impound-coral text-parchment'
                      : 'border-parchment/20 bg-harbor-900/82 text-parchment/90 hover:bg-harbor-800'
                  }`}
                >
                  <OctagonX className="h-4 w-4" aria-hidden="true" />
                  <span>Brake</span>
                </button>
              )}

              <button
                type="button"
                onClick={onEnterExitTruck}
                disabled={!hud.canEnterExitTruck}
                className="flex h-13 items-center gap-2 rounded-xl border border-parchment/22 bg-harbor-900/85 px-4 font-display text-xs font-bold text-parchment shadow-lg backdrop-blur-md transition-transform hover:bg-harbor-800 active:scale-95 disabled:opacity-45"
              >
                {hud.mode === 'driving' ? (
                  <>
                    <DoorOpen className="h-4 w-4 text-amber-tow" aria-hidden="true" />
                    <span>Exit Truck</span>
                  </>
                ) : (
                  <>
                    <Truck className="h-4 w-4 text-amber-tow" aria-hidden="true" />
                    <span>Enter Truck</span>
                  </>
                )}
                <kbd className="hidden rounded bg-parchment/12 px-1.5 py-0.5 text-[10px] font-bold text-parchment/75 sm:inline">
                  F
                </kbd>
              </button>
            </div>

            <div className="flex items-center gap-2 rounded-xl border border-parchment/15 bg-harbor-900/78 px-3 py-1.5 text-xs backdrop-blur-md">
              {hud.mode === 'driving' ? (
                <>
                  <span className="font-display text-base font-extrabold text-parchment tabular-nums">
                    {hud.speedKmh}
                  </span>
                  <span className="text-[11px] text-parchment/60">km/h</span>
                  {hud.isReversing && (
                    <span className="rounded bg-impound-coral/30 px-1.5 py-0.5 font-display text-[10px] font-bold text-impound-coral">
                      REV
                    </span>
                  )}
                  {hud.towedCarLabel && (
                    <span className="rounded bg-amber-tow/25 px-1.5 py-0.5 font-display text-[10px] font-bold text-amber-glow">
                      TOWING
                    </span>
                  )}
                </>
              ) : (
                <span className="flex items-center gap-1.5 font-semibold text-coastal-teal">
                  <Footprints className="h-3.5 w-3.5" aria-hidden="true" />
                  On Foot
                </span>
              )}
            </div>
          </div>

          <VirtualThumbstick label="CAMERA" accent="teal" onChange={onTouchLook} />
        </div>
      )}
    </div>
  );
}
