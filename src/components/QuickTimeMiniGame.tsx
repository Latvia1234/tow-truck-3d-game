import { useCallback, useEffect, useRef, useState } from 'react';
import { Flame, HandMetal, Shield, Wind } from 'lucide-react';
import type { QteActionKind, QteBeat } from '../types/game';
import { soundEngine } from '../game/soundEffects';

interface QuickTimeMiniGameProps {
  npcName: string;
  beats: QteBeat[];
  onImpactShake?: (trauma: number) => void;
  onComplete: (hits: number, total: number) => void;
}

const ACTION_META: Record<
  QteActionKind,
  { label: string; keyHint: string; activeStyle: string; idleStyle: string }
> = {
  dodge: {
    label: 'DODGE',
    keyHint: '1',
    activeStyle: 'border-amber-tow bg-amber-tow text-harbor-950 shadow-[0_0_24px_rgba(242,159,5,0.65)] scale-[1.03]',
    idleStyle: 'border-parchment/18 bg-harbor-950/75 text-parchment/85 hover:bg-harbor-800',
  },
  block: {
    label: 'BLOCK',
    keyHint: '2',
    activeStyle: 'border-coastal-teal bg-coastal-teal text-harbor-950 shadow-[0_0_24px_rgba(45,168,184,0.65)] scale-[1.03]',
    idleStyle: 'border-parchment/18 bg-harbor-950/75 text-parchment/85 hover:bg-harbor-800',
  },
  calm: {
    label: 'CALM DOWN',
    keyHint: '3',
    activeStyle: 'border-meadow-green bg-meadow-green text-harbor-950 shadow-[0_0_24px_rgba(72,168,104,0.65)] scale-[1.03]',
    idleStyle: 'border-parchment/18 bg-harbor-950/75 text-parchment/85 hover:bg-harbor-800',
  },
};

export function QuickTimeMiniGame({
  npcName,
  beats,
  onImpactShake,
  onComplete,
}: QuickTimeMiniGameProps) {
  const [beatIndex, setBeatIndex] = useState(0);
  const [progress, setProgress] = useState(1); // 1 -> 0 countdown
  const [feedback, setFeedback] = useState<{ kind: 'hit' | 'miss'; text: string } | null>(null);
  const [results, setResults] = useState<Array<'pending' | 'hit' | 'miss'>>(() =>
    beats.map(() => 'pending'),
  );

  const hitsRef = useRef(0);
  const lockedRef = useRef(false);
  const beatStartRef = useRef(performance.now());
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const onShakeRef = useRef(onImpactShake);
  onShakeRef.current = onImpactShake;

  const currentBeat = beats[beatIndex];

  const advanceBeat = useCallback(
    (didHit: boolean, text: string) => {
      if (lockedRef.current) return;
      lockedRef.current = true;

      if (didHit) {
        hitsRef.current += 1;
        soundEngine.playQteSuccess();
        onShakeRef.current?.(0.28);
      } else {
        soundEngine.playQteMiss();
        onShakeRef.current?.(0.62);
      }

      setFeedback({ kind: didHit ? 'hit' : 'miss', text });
      setResults((prev) =>
        prev.map((status, idx) => (idx === beatIndex ? (didHit ? 'hit' : 'miss') : status)),
      );

      window.setTimeout(() => {
        const nextIdx = beatIndex + 1;
        if (nextIdx >= beats.length) {
          onCompleteRef.current(hitsRef.current, beats.length);
        } else {
          lockedRef.current = false;
          setFeedback(null);
          setBeatIndex(nextIdx);
          setProgress(1);
          beatStartRef.current = performance.now();
          soundEngine.playQteCue();
        }
      }, 520);
    },
    [beatIndex, beats.length],
  );

  const handleAction = useCallback(
    (chosen: QteActionKind) => {
      if (!currentBeat || lockedRef.current) return;
      if (chosen === currentBeat.requiredAction) {
        const verb =
          chosen === 'dodge' ? 'Clean Dodge!' : chosen === 'block' ? 'Solid Block!' : 'De-escalated!';
        advanceBeat(true, verb);
      } else {
        advanceBeat(false, `Wrong move! Needed ${ACTION_META[currentBeat.requiredAction].label}`);
      }
    },
    [advanceBeat, currentBeat],
  );

  // Play initial cue on mount
  useEffect(() => {
    soundEngine.playQteCue();
    onShakeRef.current?.(0.35);
  }, []);

  // Smooth rAF countdown bar for each beat
  useEffect(() => {
    if (!currentBeat) return;
    beatStartRef.current = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      if (lockedRef.current) return;
      const elapsed = now - beatStartRef.current;
      const remaining = Math.max(0, 1 - elapsed / currentBeat.durationMs);
      setProgress(remaining);
      if (remaining <= 0) {
        advanceBeat(false, 'Too slow!');
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [advanceBeat, beatIndex, currentBeat]);

  // Desktop keyboard shortcuts (1/2/3 or A/S/D)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === 'Digit1' || e.code === 'KeyA') handleAction('dodge');
      else if (e.code === 'Digit2' || e.code === 'KeyS') handleAction('block');
      else if (e.code === 'Digit3' || e.code === 'KeyD') handleAction('calm');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleAction]);

  if (!currentBeat) return null;

  return (
    <div
      className={`space-y-4 rounded-2xl border border-impound-coral/50 bg-harbor-950/88 p-4 shadow-inner ${
        feedback?.kind === 'miss' ? 'animate-qte-shake' : ''
      }`}
    >
      {/* Header & Beat Score Pips */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-impound-coral">
          <Flame className="h-4 w-4 animate-pulse" aria-hidden="true" />
          <span className="font-display text-xs font-extrabold tracking-wide uppercase">
            Confrontation · {npcName}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {results.map((r, idx) => (
            <span
              key={idx}
              className={`h-2.5 w-7 rounded-full transition-colors ${
                r === 'hit'
                  ? 'bg-meadow-green'
                  : r === 'miss'
                    ? 'bg-impound-coral'
                    : idx === beatIndex
                      ? 'bg-amber-tow'
                      : 'bg-parchment/15'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Live Telegraph Card */}
      <div className="rounded-xl border border-parchment/12 bg-harbor-900/90 p-4 text-center">
        <p className="font-display text-lg font-extrabold text-amber-glow">{currentBeat.prompt}</p>
        <p className="mt-1 text-xs text-parchment/80">{currentBeat.telegraph}</p>

        {/* Shrinking Reflex Bar */}
        <div className="mt-3.5 h-2.5 w-full overflow-hidden rounded-full bg-harbor-950">
          <div
            style={{ width: `${Math.round(progress * 100)}%` }}
            className={`h-full rounded-full transition-colors ${
              progress > 0.45
                ? 'bg-amber-tow'
                : progress > 0.22
                  ? 'bg-amber-glow'
                  : 'bg-impound-coral'
            }`}
          />
        </div>

        {/* Instant Hit/Miss Feedback */}
        <div className="mt-2.5 min-h-[20px]">
          {feedback ? (
            <span
              className={`font-display text-sm font-extrabold ${
                feedback.kind === 'hit' ? 'text-meadow-green' : 'text-impound-coral'
              }`}
            >
              {feedback.text}
            </span>
          ) : (
            <span className="text-[11px] font-semibold text-parchment/60">
              Tap the highlighted response before time runs out!
            </span>
          )}
        </div>
      </div>

      {/* 3 Big Touch-First Reflex Buttons */}
      <div className="grid grid-cols-3 gap-2.5">
        {(['dodge', 'block', 'calm'] as QteActionKind[]).map((kind) => {
          const meta = ACTION_META[kind];
          const isTarget = !feedback && currentBeat.requiredAction === kind;
          const Icon = kind === 'dodge' ? Wind : kind === 'block' ? Shield : HandMetal;

          return (
            <button
              key={kind}
              type="button"
              onClick={() => handleAction(kind)}
              className={`flex min-h-[68px] flex-col items-center justify-center gap-1 rounded-2xl border-2 px-2 py-2.5 font-display text-xs font-extrabold transition-all active:scale-95 ${
                isTarget ? meta.activeStyle : meta.idleStyle
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span>{meta.label}</span>
              <kbd className="hidden rounded bg-black/20 px-1.5 py-0.5 text-[10px] sm:inline">
                {meta.keyHint}
              </kbd>
            </button>
          );
        })}
      </div>
    </div>
  );
}
