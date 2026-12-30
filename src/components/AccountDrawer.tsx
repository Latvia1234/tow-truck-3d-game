import { useState } from 'react';
import { Award, CloudAlert, CloudCheck, DollarSign, LogOut, Truck, UserRound, Wrench, X } from 'lucide-react';
import { logOut } from '../firebase/authService';
import type { UserProfile } from '../types/game';

interface AccountDrawerProps {
  email: string;
  uid: string;
  profile: UserProfile;
  syncState: 'synced' | 'saving' | 'error';
  syncError: string | null;
  onClose: () => void;
}

export function AccountDrawer({
  email,
  uid,
  profile,
  syncState,
  syncError,
  onClose,
}: AccountDrawerProps) {
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logOut();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-labelledby="account-drawer-title"
      style={{
        top: 'calc(var(--safe-top) + 14px)',
        right: 'calc(var(--safe-right) + 14px)',
        bottom: 'calc(var(--safe-bottom) + 14px)',
      }}
      className="pointer-events-auto fixed z-40 flex w-[min(390px,calc(100vw-28px))] flex-col overflow-hidden rounded-2xl border border-parchment/18 bg-harbor-900/88 text-parchment shadow-2xl backdrop-blur-xl"
    >
      <div className="flex items-center justify-between border-b border-parchment/12 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <UserRound className="h-5 w-5 text-coastal-teal" aria-hidden="true" />
          <h2 id="account-drawer-title" className="font-display text-lg font-bold">
            Driver Account
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close account panel"
          className="flex h-10 w-10 items-center justify-center rounded-xl text-parchment/70 hover:bg-parchment/10 hover:text-parchment focus-visible:ring-2 focus-visible:ring-amber-tow focus-visible:outline-none"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
        {/* Identity */}
        <div className="rounded-xl border border-parchment/12 bg-harbor-950/60 p-4">
          <p className="text-xs font-medium text-parchment/55">Signed in as</p>
          <p className="mt-0.5 truncate font-display text-base font-bold text-parchment">{email}</p>
          <p className="mt-1 truncate text-[11px] text-parchment/45">ID: {uid}</p>
          <div className="mt-3 flex items-center gap-2 text-xs">
            {syncState === 'error' ? (
              <>
                <CloudAlert className="h-4 w-4 text-impound-coral" />
                <span className="text-impound-coral">{syncError ?? 'Firestore sync error'}</span>
              </>
            ) : (
              <>
                <CloudCheck className="h-4 w-4 text-meadow-green" />
                <span className="text-parchment/75">Firestore document users/{uid.slice(0, 8)}… synced</span>
              </>
            )}
          </div>
        </div>

        {/* Career Stats */}
        <div>
          <h3 className="mb-2.5 text-xs font-semibold text-parchment/65">Impound Career</h3>
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-parchment/12 bg-harbor-950/55 p-3">
              <DollarSign className="h-4 w-4 text-meadow-green" aria-hidden="true" />
              <p className="mt-1.5 font-display text-lg font-bold tabular-nums">
                ${profile.cash.toLocaleString()}
              </p>
              <p className="text-[11px] text-parchment/60">Cash</p>
            </div>
            <div className="rounded-xl border border-parchment/12 bg-harbor-950/55 p-3">
              <Award className="h-4 w-4 text-amber-tow" aria-hidden="true" />
              <p className="mt-1.5 font-display text-lg font-bold tabular-nums">{profile.reputation}</p>
              <p className="text-[11px] text-parchment/60">Reputation</p>
            </div>
            <div className="rounded-xl border border-parchment/12 bg-harbor-950/55 p-3">
              <Truck className="h-4 w-4 text-coastal-teal" aria-hidden="true" />
              <p className="mt-1.5 font-display text-lg font-bold tabular-nums">{profile.towedCount}</p>
              <p className="text-[11px] text-parchment/60">Towed</p>
            </div>
          </div>
        </div>

        {/* Upgrades */}
        <div>
          <h3 className="mb-2.5 text-xs font-semibold text-parchment/65">Fleet Upgrades</h3>
          <div className="space-y-2">
            {[
              { label: 'Tow Truck Rig', level: profile.truckLevel },
              { label: 'Hydraulic Winch', level: profile.winchLevel },
              { label: 'Impound Payout Rate', level: profile.payoutLevel },
            ].map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between rounded-xl border border-parchment/10 bg-harbor-950/45 px-3.5 py-2.5 text-sm"
              >
                <span className="flex items-center gap-2 text-parchment/85">
                  <Wrench className="h-3.5 w-3.5 text-amber-tow" aria-hidden="true" />
                  {item.label}
                </span>
                <span className="rounded-lg bg-harbor-700/80 px-2.5 py-0.5 font-display text-xs font-bold text-parchment">
                  Lv. {item.level}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="border-t border-parchment/12 bg-harbor-950/50 p-4">
        <button
          type="button"
          onClick={handleSignOut}
          disabled={signingOut}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-impound-coral/40 bg-impound-coral/15 font-display text-sm font-bold text-parchment transition-colors hover:bg-impound-coral/25 disabled:opacity-60"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          {signingOut ? 'Logging Out…' : 'Log Out'}
        </button>
      </div>
    </aside>
  );
}
