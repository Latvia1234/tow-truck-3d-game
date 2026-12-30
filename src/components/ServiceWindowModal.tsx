import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Building2,
  CarFront,
  CheckCircle2,
  ClipboardCheck,
  DollarSign,
  Flame,
  MessageSquare,
  Scale,
  Sparkles,
  Truck,
  X,
} from 'lucide-react';
import type {
  DialogueChoice,
  GameplayHudState,
  NpcPersonality,
  QteBeat,
  ServiceEncounter,
  UserProfile,
} from '../types/game';
import { soundEngine } from '../game/soundEffects';
import { QuickTimeMiniGame } from './QuickTimeMiniGame';

export interface EncounterOutcome {
  encounterId: string;
  npcName: string;
  claimedRecordIds: string[];
  baseFee: number;
  cashEarned: number;
  reputationDelta: number;
  summary: string;
}

interface ServiceWindowModalProps {
  profile: UserProfile;
  hud: GameplayHudState;
  encounters: ServiceEncounter[];
  onResolveEncounter: (outcome: EncounterOutcome) => void;
  onSummonSurpriseClaim: () => void;
  onImpactShake: (trauma: number) => void;
  onClose: () => void;
}

const PERSONALITY_BADGE: Record<NpcPersonality, { label: string; style: string }> = {
  honest: {
    label: 'Arguing Fee',
    style: 'bg-coastal-teal/20 text-coastal-teal border-coastal-teal/40',
  },
  liar: {
    label: 'Denies Violation',
    style: 'bg-amber-tow/20 text-amber-glow border-amber-tow/40',
  },
  aggressive: {
    label: 'Short Fuse',
    style: 'bg-impound-coral/20 text-impound-coral border-impound-coral/40',
  },
};

export function ServiceWindowModal({
  profile,
  hud,
  encounters,
  onResolveEncounter,
  onSummonSurpriseClaim,
  onImpactShake,
  onClose,
}: ServiceWindowModalProps) {
  const activeEncounter = encounters[0] ?? null;

  const [npcLine, setNpcLine] = useState<string>('');
  const [mood, setMood] = useState<number>(50);
  const [choices, setChoices] = useState<DialogueChoice[]>([]);
  const [activeQte, setActiveQte] = useState<{ beats: QteBeat[]; baseFee: number } | null>(null);
  const [resolution, setResolution] = useState<{
    npcReply: string;
    npcName: string;
    baseFee: number;
    cashEarned: number;
    reputationDelta: number;
    summary: string;
    encounterId: string;
    claimedRecordIds: string[];
  } | null>(null);

  // Sync local dialogue state whenever a new encounter steps up to the window
  useEffect(() => {
    if (!activeEncounter) {
      setActiveQte(null);
      setResolution(null);
      return;
    }
    setNpcLine(activeEncounter.openingLine);
    setMood(activeEncounter.initialMood);
    setChoices(activeEncounter.choices);
    setActiveQte(null);
    setResolution(null);
  }, [activeEncounter?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleChoice = (choice: DialogueChoice) => {
    if (!activeEncounter) return;
    soundEngine.playUiClick();
    const out = choice.outcome;

    if (out.kind === 'next') {
      setNpcLine(out.npcReply);
      setMood((prev) => Math.max(0, Math.min(100, prev + out.moodDelta)));
      setChoices(out.choices);
      return;
    }

    if (out.kind === 'qte') {
      setNpcLine(out.npcReply);
      setMood(8);
      setChoices([]);
      setActiveQte({ beats: out.beats, baseFee: out.baseFee });
      return;
    }

    if (out.cashEarned > 0) soundEngine.playNotificationChime();
    setNpcLine(out.npcReply);
    setChoices([]);
    setResolution({
      npcReply: out.npcReply,
      npcName: activeEncounter.npcName,
      baseFee: activeEncounter.baseFee,
      cashEarned: out.cashEarned,
      reputationDelta: out.reputationDelta,
      summary: out.summary,
      encounterId: activeEncounter.id,
      claimedRecordIds: activeEncounter.claimedRecordIds,
    });
  };

  const handleQteComplete = (hits: number, total: number) => {
    if (!activeEncounter || !activeQte) return;
    setActiveQte(null);

    const mult = 1 + (profile.payoutLevel - 1) * 0.25;
    let cashEarned = activeQte.baseFee;
    let reputationDelta = 0;
    let npcReply = '';
    let summary = '';

    if (hits === total) {
      const hazardBonus = Math.round(75 * mult);
      cashEarned = activeQte.baseFee + hazardBonus;
      reputationDelta = 14;
      npcReply =
        'Alright, alright! You got reflexes—I am backing off! Here is the full fee plus your hazard surcharge.';
      summary = `Perfect ${hits}/${total} defense! Earned +$${hazardBonus} hazard bonus & high respect.`;
      soundEngine.playNotificationChime();
    } else if (hits >= total - 1) {
      const hazardBonus = Math.round(35 * mult);
      cashEarned = activeQte.baseFee + hazardBonus;
      reputationDelta = 8;
      npcReply =
        'Okay, fine—cooling down! Take the full impound fee and let me get my keys.';
      summary = `Solid ${hits}/${total} defense calmed the driver and secured full fee + bonus.`;
      soundEngine.playNotificationChime();
    } else {
      cashEarned = Math.round(activeQte.baseFee * 0.7);
      reputationDelta = -4;
      npcReply =
        'Yard security had to break it up... I am paying the minimum release fee and leaving a bad review!';
      summary = `Rough scuffle (${hits}/${total}). Security intervened—collected reduced fee.`;
    }

    setNpcLine(npcReply);
    setResolution({
      npcReply,
      npcName: activeEncounter.npcName,
      baseFee: activeEncounter.baseFee,
      cashEarned,
      reputationDelta,
      summary,
      encounterId: activeEncounter.id,
      claimedRecordIds: activeEncounter.claimedRecordIds,
    });
  };

  const handleCollectAndContinue = () => {
    if (!resolution) return;
    soundEngine.playUiClick();
    const done = resolution;
    setResolution(null);
    onResolveEncounter({
      encounterId: done.encounterId,
      npcName: done.npcName,
      claimedRecordIds: done.claimedRecordIds,
      baseFee: done.baseFee,
      cashEarned: done.cashEarned,
      reputationDelta: done.reputationDelta,
      summary: done.summary,
    });
  };

  const toneStyle = (tone: DialogueChoice['tone']) => {
    switch (tone) {
      case 'evidence':
        return 'border-amber-tow/60 bg-amber-tow/16 hover:bg-amber-tow/26 text-parchment';
      case 'calm':
        return 'border-coastal-teal/50 bg-coastal-teal/14 hover:bg-coastal-teal/24 text-parchment';
      case 'negotiate':
        return 'border-meadow-green/50 bg-meadow-green/14 hover:bg-meadow-green/24 text-parchment';
      case 'confront':
        return 'border-impound-coral/55 bg-impound-coral/16 hover:bg-impound-coral/26 text-parchment';
      default:
        return 'border-parchment/18 bg-harbor-950/75 hover:bg-harbor-800 text-parchment';
    }
  };

  const basePayout = Math.round(125 * (1 + (profile.payoutLevel - 1) * 0.25));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="service-window-title"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-harbor-950/58 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[92vh] w-full max-w-[540px] flex-col overflow-hidden rounded-2xl border border-parchment/20 bg-harbor-900/94 text-parchment shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-parchment/12 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-coastal-teal/20 text-coastal-teal">
              <Building2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 id="service-window-title" className="font-display text-lg font-bold">
                  Impound Service Window
                </h2>
                {encounters.length > 0 && (
                  <span className="rounded-full bg-amber-tow/22 px-2 py-0.5 font-display text-[11px] font-extrabold text-amber-glow">
                    {encounters.length} in Line
                  </span>
                )}
              </div>
              <p className="text-xs text-parchment/60">
                Cash ${profile.cash.toLocaleString()} · Rep {profile.reputation} · Towed{' '}
                {profile.towedCount}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onClose();
            }}
            disabled={Boolean(activeQte)}
            aria-label="Close service window"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-parchment/70 hover:bg-parchment/10 hover:text-parchment disabled:opacity-35"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {activeEncounter ? (
            <>
              {/* NPC Identity & Mood Meter */}
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-parchment/14 bg-harbor-950/65 p-3.5">
                <div className="flex items-center gap-3">
                  <div
                    style={{ backgroundColor: activeEncounter.npcColor }}
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full font-display text-base font-extrabold text-harbor-950 shadow"
                  >
                    {activeEncounter.npcInitials}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="font-display text-base font-extrabold text-parchment">
                        {activeEncounter.npcName}
                      </p>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${PERSONALITY_BADGE[activeEncounter.personality].style}`}
                      >
                        {PERSONALITY_BADGE[activeEncounter.personality].label}
                      </span>
                      {activeEncounter.isMultiCar && (
                        <span className="rounded-md bg-amber-tow px-2 py-0.5 font-display text-[10px] font-extrabold text-harbor-950">
                          MULTI-CAR CLAIM
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-parchment/65">
                      {activeEncounter.npcRole} · Claiming {activeEncounter.vehicleSummary}
                    </p>
                  </div>
                </div>

                <div className="hidden w-24 shrink-0 sm:block">
                  <div className="mb-1 flex justify-between text-[10px] font-semibold text-parchment/60">
                    <span>Temper</span>
                    <span>{mood}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-harbor-800">
                    <div
                      style={{ width: `${mood}%` }}
                      className={`h-full rounded-full transition-all ${
                        mood >= 50
                          ? 'bg-meadow-green'
                          : mood >= 25
                            ? 'bg-amber-tow'
                            : 'bg-impound-coral'
                      }`}
                    />
                  </div>
                </div>
              </div>

              {/* Official Tow Log Evidence Slip */}
              <div className="rounded-xl border border-amber-tow/30 bg-amber-tow/8 px-3.5 py-2.5 text-xs">
                <div className="mb-1 flex items-center justify-between text-[11px] font-bold text-amber-glow">
                  <span className="flex items-center gap-1.5">
                    <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    Official Impound Tow Log
                  </span>
                  <span className="font-display tabular-nums">
                    Standard Fee: ${activeEncounter.baseFee}
                  </span>
                </div>
                <div className="space-y-1 text-parchment/85">
                  {activeEncounter.officialEvidence.map((ev, idx) => (
                    <div key={idx} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">
                        {ev.carLabel} — <span className="text-amber-glow">{ev.violation}</span>
                      </span>
                      <span className="text-[11px] text-parchment/65">{ev.streetDesc}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* NPC Speech Bubble */}
              <div className="rounded-2xl border border-parchment/15 bg-harbor-800/70 p-4">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-parchment/55">
                  <MessageSquare className="h-3.5 w-3.5 text-coastal-teal" aria-hidden="true" />
                  <span>{activeEncounter.npcName} says:</span>
                </div>
                <p className="text-sm leading-relaxed font-medium text-parchment">“{npcLine}”</p>
              </div>

              {/* Branching Choices OR Active QTE Mini-Game OR Resolution Receipt */}
              {activeQte ? (
                <QuickTimeMiniGame
                  npcName={activeEncounter.npcName}
                  beats={activeQte.beats}
                  onImpactShake={onImpactShake}
                  onComplete={handleQteComplete}
                />
              ) : resolution ? (
                <div className="space-y-3 rounded-2xl border border-meadow-green/45 bg-meadow-green/10 p-4">
                  <div className="flex items-center gap-2 text-meadow-green">
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    <span className="font-display text-sm font-extrabold">
                      Claim Settled — Ready at Cash Box
                    </span>
                  </div>
                  <p className="text-xs text-parchment/85">{resolution.summary}</p>
                  <div className="space-y-1 rounded-xl border border-parchment/12 bg-harbor-950/60 px-3 py-2 text-xs tabular-nums">
                    <div className="flex justify-between text-parchment/75">
                      <span>Base Tow &amp; Impound Fee</span>
                      <span className="font-semibold">${resolution.baseFee}</span>
                    </div>
                    {resolution.cashEarned !== resolution.baseFee && (
                      <div className="flex justify-between text-parchment/75">
                        <span>
                          {resolution.cashEarned > resolution.baseFee
                            ? 'Negotiation / Hazard Bonus'
                            : 'Fee Discount / Fine Adjustment'}
                        </span>
                        <span
                          className={`font-semibold ${
                            resolution.cashEarned > resolution.baseFee
                              ? 'text-meadow-green'
                              : 'text-amber-glow'
                          }`}
                        >
                          {resolution.cashEarned > resolution.baseFee ? '+' : '-'}$
                          {Math.abs(resolution.cashEarned - resolution.baseFee)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-parchment/12 pt-1 font-display font-extrabold text-meadow-green">
                      <span>Total Placed in Cash Box</span>
                      <span>+${resolution.cashEarned}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      className={`rounded-lg px-3 py-1 font-display text-xs font-extrabold tabular-nums ${
                        resolution.reputationDelta >= 0
                          ? 'bg-amber-tow/20 text-amber-glow'
                          : 'bg-impound-coral/20 text-impound-coral'
                      }`}
                    >
                      {resolution.reputationDelta >= 0 ? '+' : ''}
                      {resolution.reputationDelta} Reputation
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCollectAndContinue}
                    className="mt-2 flex min-h-[48px] w-full items-center justify-center rounded-xl bg-meadow-green font-display text-sm font-extrabold text-harbor-950 hover:opacity-95"
                  >
                    Place Payment in Cash Box →
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-[11px] font-semibold text-parchment/55">
                    Choose your response:
                  </p>
                  {choices.map((choice) => {
                    const Icon =
                      choice.tone === 'evidence'
                        ? ClipboardCheck
                        : choice.tone === 'confront'
                          ? Flame
                          : choice.tone === 'negotiate'
                            ? Scale
                            : AlertTriangle;
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        onClick={() => handleChoice(choice)}
                        className={`flex min-h-[54px] w-full items-start gap-3 rounded-xl border px-4 py-3 text-left transition-transform active:scale-[0.99] ${toneStyle(choice.tone)}`}
                      >
                        <Icon className="mt-0.5 h-4 w-4 shrink-0 opacity-85" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="font-display text-sm font-bold leading-snug">
                            {choice.label}
                          </p>
                          {choice.hint && (
                            <p className="mt-0.5 text-[11px] text-parchment/65">{choice.hint}</p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            /* Empty Queue: Shift Summary & Surprise Claim Option */
            <>
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-parchment/12 bg-harbor-950/65 p-3">
                  <DollarSign className="h-4 w-4 text-meadow-green" aria-hidden="true" />
                  <p className="mt-1 font-display text-xl font-bold tabular-nums">
                    ${profile.cash.toLocaleString()}
                  </p>
                  <p className="text-[11px] text-parchment/60">Cash Balance</p>
                </div>
                <div className="rounded-xl border border-parchment/12 bg-harbor-950/65 p-3">
                  <Award className="h-4 w-4 text-amber-tow" aria-hidden="true" />
                  <p className="mt-1 font-display text-xl font-bold tabular-nums">
                    {profile.reputation}
                  </p>
                  <p className="text-[11px] text-parchment/60">Reputation</p>
                </div>
                <div className="rounded-xl border border-parchment/12 bg-harbor-950/65 p-3">
                  <CarFront className="h-4 w-4 text-coastal-teal" aria-hidden="true" />
                  <p className="mt-1 font-display text-xl font-bold tabular-nums">
                    {profile.towedCount}
                  </p>
                  <p className="text-[11px] text-parchment/60">Total Towed</p>
                </div>
              </div>

              <div className="rounded-2xl border border-parchment/12 bg-harbor-950/60 p-4 text-center">
                <Sparkles className="mx-auto h-7 w-7 text-amber-tow" aria-hidden="true" />
                <h3 className="mt-2 font-display text-base font-bold">
                  No Citizens Waiting Right Now
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-parchment/65">
                  Tow badly parked cars into the glowing Car Dump Drop-Off Bay and owners will walk
                  up to this window to claim their vehicles!
                </p>

                <button
                  type="button"
                  onClick={onSummonSurpriseClaim}
                  className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-coastal-teal/50 bg-coastal-teal/16 px-4 font-display text-xs font-extrabold text-coastal-teal hover:bg-coastal-teal/24"
                >
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>Process Overnight Lot Walk-In Claim</span>
                </button>
              </div>

              <div className="rounded-xl border border-parchment/10 bg-harbor-950/45 px-4 py-3 text-xs text-parchment/75">
                <div className="flex justify-between py-0.5">
                  <span>Active street violators</span>
                  <span className="font-display font-bold text-impound-coral">
                    {hud.activeViolatorsCount} flagged
                  </span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span>Base tow drop-off payout</span>
                  <span className="font-display font-bold text-meadow-green">
                    ${basePayout}+ (Lv.{profile.payoutLevel})
                  </span>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer when idle */}
        {!activeEncounter && (
          <div className="flex items-center justify-between border-t border-parchment/12 bg-harbor-950/50 px-5 py-3">
            <span className="flex items-center gap-1.5 text-xs text-parchment/60">
              <Truck className="h-3.5 w-3.5 text-amber-tow" aria-hidden="true" />
              Open Phone → Upgrades to invest your cash
            </span>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl bg-amber-tow px-5 font-display text-xs font-extrabold text-harbor-950 hover:bg-amber-glow"
            >
              Back to Yard
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
