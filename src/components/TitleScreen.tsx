import { Play, Sliders, Truck, UserRound } from 'lucide-react';
import type { UserProfile } from '../types/game';

interface TitleScreenProps {
  email: string;
  profile: UserProfile;
  onPlay: () => void;
  onOpenGraphics: () => void;
  onOpenAccount: () => void;
}

export function TitleScreen({
  email,
  profile,
  onPlay,
  onOpenGraphics,
  onOpenAccount,
}: TitleScreenProps) {
  return (
    <>
      {/* Top-Left Compact Driver Status Pill */}
      <div
        style={{
          top: 'calc(var(--safe-top) + 14px)',
          left: 'calc(var(--safe-left) + 14px)',
        }}
        className="pointer-events-auto fixed z-20 flex items-center gap-3 rounded-xl border border-parchment/15 bg-harbor-900/80 px-3.5 py-2 text-xs text-parchment shadow-lg backdrop-blur-md"
      >
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-meadow-green" aria-hidden="true" />
          <span className="max-w-[160px] truncate font-medium text-parchment/85">{email}</span>
        </div>
        <div className="h-4 w-px bg-parchment/15" />
        <span className="font-display font-bold text-meadow-green tabular-nums">
          ${profile.cash.toLocaleString()}
        </span>
        <span className="font-display font-bold text-amber-glow tabular-nums">
          Rep {profile.reputation}
        </span>
      </div>

      {/* Bottom-Left AAA Title Emblem & Touch-First Menu */}
      <main
        style={{
          bottom: 'calc(var(--safe-bottom) + 28px)',
          left: 'calc(var(--safe-left) + 28px)',
        }}
        className="pointer-events-auto fixed z-20 w-[min(320px,calc(100vw-56px))]"
      >
        <div className="mb-6 drop-shadow-[0_4px_18px_rgba(10,18,26,0.75)]">
          <div className="mb-1.5 inline-flex items-center gap-2 rounded-lg bg-harbor-900/80 px-2.5 py-1 text-xs font-semibold text-amber-glow backdrop-blur-sm">
            <Truck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Suncrest District · Rig Lv. {profile.truckLevel}</span>
          </div>
          <h1 className="font-display text-5xl font-extrabold tracking-tight text-parchment">
            Hookline
          </h1>
          <p className="mt-1 text-sm font-medium text-parchment/85">
            3D Tow Truck &amp; Impound Dispatch
          </p>
        </div>

        <nav aria-label="Main game menu" className="flex flex-col gap-3">
          <button
            type="button"
            onClick={onPlay}
            className="flex min-h-[56px] w-full items-center justify-between rounded-xl bg-amber-tow px-5 font-display text-lg font-extrabold text-harbor-950 shadow-xl transition-transform hover:bg-amber-glow active:scale-[0.98]"
          >
            <span>Play</span>
            <Play className="h-5 w-5 fill-current" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenGraphics}
            className="flex min-h-[52px] w-full items-center justify-between rounded-xl border border-parchment/20 bg-harbor-900/82 px-5 font-display text-base font-bold text-parchment shadow-lg backdrop-blur-md transition-colors hover:bg-harbor-800/90 active:scale-[0.99]"
          >
            <span>Graphics Settings</span>
            <Sliders className="h-5 w-5 text-coastal-teal" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenAccount}
            className="flex min-h-[52px] w-full items-center justify-between rounded-xl border border-parchment/20 bg-harbor-900/82 px-5 font-display text-base font-bold text-parchment shadow-lg backdrop-blur-md transition-colors hover:bg-harbor-800/90 active:scale-[0.99]"
          >
            <span>Account</span>
            <UserRound className="h-5 w-5 text-parchment/80" aria-hidden="true" />
          </button>
        </nav>
      </main>
    </>
  );
}
