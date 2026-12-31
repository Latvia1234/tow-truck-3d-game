import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyRound, Lock, LockOpen, X } from 'lucide-react';
import type { KeyTurnSession } from '../types/game';
import { soundEngine } from '../game/soundEffects';

interface KeyTurnOverlayProps {
  session: KeyTurnSession;
  onProgressChange: (progress: number) => void;
  onComplete: (mode: 'unlock' | 'lock') => void;
  onCancel: () => void;
}

/**
 * Interactive Close-Up Key-Turn Overlay:
 * Displayed while the 3D camera eases tightly onto the brass lock cylinder of the
 * Impound Office staff door. Shows a glowing curved directional arrow (clockwise to
 * unlock, counter-clockwise to lock) supporting BOTH curved touch drag and tap-to-turn.
 */
export function KeyTurnOverlay({
  session,
  onProgressChange,
  onComplete,
  onCancel,
}: KeyTurnOverlayProps) {
  const isUnlock = session.mode === 'unlock';
  const [progress, setProgress] = useState(0);
  const [finishing, setFinishing] = useState(false);

  const dialRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const lastAngleRef = useRef(0);
  const accumDegRef = useRef(0);
  const completedRef = useRef(false);

  const finishTurn = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    setFinishing(true);
    setProgress(1);
    onProgressChange(1);
    soundEngine.playKeyTurn(isUnlock);
    window.setTimeout(() => {
      onComplete(session.mode);
    }, 340);
  }, [isUnlock, onComplete, onProgressChange, session.mode]);

  useEffect(() => {
    onProgressChange(0);
  }, [onProgressChange, session.mode]);

  const getPointerAngleDeg = (clientX: number, clientY: number): number => {
    const rect = dialRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return (Math.atan2(clientY - cy, clientX - cx) * 180) / Math.PI;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (completedRef.current) return;
    e.stopPropagation();
    draggingRef.current = true;
    lastAngleRef.current = getPointerAngleDeg(e.clientX, e.clientY);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || completedRef.current) return;
    e.stopPropagation();
    const angle = getPointerAngleDeg(e.clientX, e.clientY);
    let delta = angle - lastAngleRef.current;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    lastAngleRef.current = angle;

    // Clockwise (+delta) to unlock, counter-clockwise (-delta) to lock
    const directionalDelta = isUnlock ? delta : -delta;
    accumDegRef.current = Math.max(0, Math.min(115, accumDegRef.current + directionalDelta));
    const nextProg = Math.min(1, accumDegRef.current / 100);
    setProgress(nextProg);
    onProgressChange(nextProg);

    if (nextProg >= 0.85) {
      draggingRef.current = false;
      finishTurn();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!completedRef.current && progress < 0.85) {
      // Smooth spring back if released early
      accumDegRef.current = 0;
      setProgress(0);
      onProgressChange(0);
    }
  };

  const handleQuickTap = () => {
    if (completedRef.current) return;
    soundEngine.playUiClick();
    let step = 0;
    const timer = window.setInterval(() => {
      step += 1;
      const p = Math.min(1, step / 6);
      setProgress(p);
      onProgressChange(p);
      if (p >= 1) {
        window.clearInterval(timer);
        finishTurn();
      }
    }, 38);
  };

  const rotationDeg = (isUnlock ? 1 : -1) * progress * 90;

  return (
    <div className="pointer-events-none fixed inset-0 z-40 flex flex-col items-center justify-between p-6 select-none">
      {/* Top minimal instruction badge */}
      <div
        style={{ marginTop: 'calc(var(--safe-top) + 12px)' }}
        className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-amber-tow/45 bg-harbor-950/82 px-4 py-2.5 text-parchment shadow-2xl backdrop-blur-md"
      >
        {isUnlock ? (
          <LockOpen className="h-4 w-4 text-amber-tow" aria-hidden="true" />
        ) : (
          <Lock className="h-4 w-4 text-coastal-teal" aria-hidden="true" />
        )}
        <div className="text-xs leading-tight">
          <p className="font-display font-extrabold tracking-wide uppercase">
            {isUnlock ? 'Unlock Staff Door' : 'Lock Staff Door'}
          </p>
          <p className="text-[11px] text-parchment/70">
            {isUnlock
              ? 'Drag key clockwise along arrow or tap Turn Key'
              : 'Drag key counter-clockwise along arrow or tap Turn Key'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            soundEngine.playUiClick();
            onCancel();
          }}
          aria-label="Cancel key turn"
          className="ml-1 flex h-9 w-9 items-center justify-center rounded-xl text-parchment/65 hover:bg-parchment/10 hover:text-parchment"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Center Interactive Curved Arrow Dial aligned directly over the 3D brass keyhole */}
      <div
        ref={dialRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{ touchAction: 'none' }}
        className="pointer-events-auto relative flex h-64 w-64 cursor-grab items-center justify-center active:cursor-grabbing"
      >
        <svg viewBox="0 0 240 240" className="h-full w-full drop-shadow-[0_0_16px_rgba(242,159,5,0.55)]">
          {/* Outer subtle lock ring */}
          <circle
            cx="120"
            cy="120"
            r="84"
            fill="none"
            stroke="rgba(247,243,233,0.18)"
            strokeWidth="4"
            strokeDasharray="6 8"
          />

          {/* Glowing curved directional arrow (clockwise for unlock, counter-clockwise for lock) */}
          {isUnlock ? (
            <g>
              <path
                d="M 120 34 A 86 86 0 0 1 206 120"
                fill="none"
                stroke="#ffbe3b"
                strokeWidth="8"
                strokeLinecap="round"
                opacity={finishing ? 1 : 0.9}
              />
              <polygon points="206,132 192,108 218,108" fill="#ffbe3b" />
            </g>
          ) : (
            <g>
              <path
                d="M 120 34 A 86 86 0 0 0 34 120"
                fill="none"
                stroke="#38d9e8"
                strokeWidth="8"
                strokeLinecap="round"
                opacity={finishing ? 1 : 0.9}
              />
              <polygon points="34,132 22,108 48,108" fill="#38d9e8" />
            </g>
          )}

          {/* Live progress fill arc */}
          <circle
            cx="120"
            cy="120"
            r="68"
            fill="none"
            stroke={finishing ? '#48e08a' : isUnlock ? '#ffbe3b' : '#38d9e8'}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={`${Math.round(progress * 107)} 430`}
            transform={isUnlock ? 'rotate(-90 120 120)' : 'rotate(-90 120 120) scale(1,-1) translate(0,-240)'}
          />
        </svg>

        {/* Center rotating tactile brass key badge */}
        <div
          style={{ transform: `rotate(${rotationDeg}deg)` }}
          className={`pointer-events-none absolute flex h-16 w-16 items-center justify-center rounded-full border-2 shadow-2xl transition-colors ${
            finishing
              ? 'border-meadow-green bg-meadow-green/25 text-meadow-green'
              : isUnlock
                ? 'border-amber-tow bg-harbor-950/70 text-amber-glow'
                : 'border-coastal-teal bg-harbor-950/70 text-coastal-teal'
          }`}
        >
          <KeyRound className="h-7 w-7" aria-hidden="true" />
        </div>
      </div>

      {/* Bottom one-tap fallback button */}
      <div
        style={{ marginBottom: 'calc(var(--safe-bottom) + 18px)' }}
        className="pointer-events-auto flex items-center gap-3"
      >
        <button
          type="button"
          onClick={handleQuickTap}
          disabled={finishing}
          className={`flex min-h-[48px] items-center gap-2 rounded-2xl px-6 font-display text-sm font-extrabold shadow-xl transition-transform active:scale-95 ${
            isUnlock
              ? 'bg-amber-tow text-harbor-950 hover:bg-amber-glow'
              : 'bg-coastal-teal text-harbor-950 hover:opacity-95'
          }`}
        >
          <KeyRound className="h-4 w-4" aria-hidden="true" />
          <span>{finishing ? (isUnlock ? 'Unlocked!' : 'Locked!') : isUnlock ? 'Turn Key Clockwise' : 'Turn Key Counter-Clockwise'}</span>
        </button>
      </div>
    </div>
  );
}
