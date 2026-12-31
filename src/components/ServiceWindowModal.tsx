import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CarFront,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Flame,
  Scale,
  Sparkles,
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

/**
 * Sleek Minimal Bottom Subtitle Dialogue UI:
 * Keeps the entire upper 3D viewport completely open so the player watches the
 * citizen's face, blinking, and counter gestures in real time. Includes a compact
 * optional "View Report" button to inspect the tow violation slip only when needed.
 */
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
  const [showReport, setShowReport] = useState(false);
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

  useEffect(() => {
    if (!activeEncounter) {
      setActiveQte(null);
      setResolution(null);
      setShowReport(false);
      return;
    }
    setNpcLine(activeEncounter.openingLine);
    setMood(activeEncounter.initialMood);
    setChoices(activeEncounter.choices);
    setActiveQte(null);
    setResolution(null);
    setShowReport(false);
  }, [activeEncounter?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleChoice = (choice: DialogueChoice) => {
    if (!activeEncounter) return;
    soundEngine.playUiClick();
    setShowReport(false);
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
      npcReply = 'Alright, alright! I am backing off—take the full fee plus your hazard surcharge.';
      summary = `Perfect ${hits}/${total} defense (+$${hazardBonus} hazard bonus).`;
      soundEngine.playNotificationChime();
    } else if (hits >= total - 1) {
      const hazardBonus = Math.round(35 * mult);
      cashEarned = activeQte.baseFee + hazardBonus;
      reputationDelta = 8;
      npcReply = 'Okay, cooling down! Take the full impound fee and hand over my keys.';
      summary = `Solid ${hits}/${total} defense (+$${hazardBonus} bonus).`;
      soundEngine.playNotificationChime();
    } else {
      cashEarned = Math.round(activeQte.baseFee * 0.7);
      reputationDelta = -4;
      npcReply = 'Security broke it up... take the reduced release fee.';
      summary = `Scuffle (${hits}/${total}) — reduced fee collected.`;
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

  const handleSendToCashBox = () => {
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

  const chipStyle = (tone: DialogueChoice['tone']) => {
    switch (tone) {
      case 'evidence':
        return 'border-amber-tow/65 bg-amber-tow/20 hover:bg-amber-tow/30 text-parchment';
      case 'calm':
        return 'border-coastal-teal/55 bg-coastal-teal/16 hover:bg-coastal-teal/26 text-parchment';
      case 'negotiate':
        return 'border-meadow-green/55 bg-meadow-green/16 hover:bg-meadow-green/26 text-parchment';
      case 'confront':
        return 'border-impound-coral/60 bg-impound-coral/18 hover:bg-impound-coral/28 text-parchment';
      default:
        return 'border-parchment/20 bg-harbor-900/82 hover:bg-harbor-800 text-parchment';
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label="Impound Counter Conversation"
      className="pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-end px-4"
      style={{ paddingBottom: 'calc(var(--safe-bottom) + 16px)' }}
    >
      {/* Optional Compact "View Report" Floating Tow Violation Card */}
      {showReport && activeEncounter && (
        <div className="pointer-events-auto mb-2.5 w-full max-w-[440px] rounded-2xl border border-amber-tow/50 bg-harbor-950/92 p-4 text-parchment shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-parchment/12 pb-2">
            <div className="flex items-center gap-2 text-amber-glow">
              <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
              <span className="font-display text-xs font-extrabold uppercase tracking-wider">
                Official Tow Violation Report
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                setShowReport(false);
              }}
              aria-label="Close tow report"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-parchment/65 hover:bg-parchment/10 hover:text-parchment"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-2.5 space-y-2 text-xs">
            {activeEncounter.officialEvidence.map((ev, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-2 rounded-xl border border-parchment/10 bg-harbor-900/75 px-3 py-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <CarFront className="h-4 w-4 shrink-0 text-amber-tow" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate font-display font-bold text-parchment">{ev.carLabel}</p>
                    <p className="truncate text-[11px] text-parchment/65">{ev.streetDesc}</p>
                  </div>
                </div>
                <span className="shrink-0 rounded-md bg-impound-coral/20 px-2 py-0.5 text-[10px] font-bold text-impound-coral">
                  {ev.violation}
                </span>
              </div>
            ))}
            <div className="flex items-center justify-between rounded-xl bg-meadow-green/12 px-3 py-2 text-[11px] font-semibold">
              <span className="text-parchment/80">Standard Impound Release Fee</span>
              <span className="font-display text-sm font-extrabold text-meadow-green tabular-nums">
                ${activeEncounter.baseFee}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Sleek Bottom Subtitle Container (Never blocks citizen's face across the counter!) */}
      <div className="pointer-events-auto w-full max-w-[600px] rounded-2xl border border-parchment/20 bg-harbor-950/84 p-3.5 text-parchment shadow-[0_18px_50px_rgba(0,0,0,0.65)] backdrop-blur-xl">
        {activeEncounter ? (
          <div className="space-y-2.5">
            {/* Compact Speaker Bar + Optional View Report + Close */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  style={{ backgroundColor: activeEncounter.npcColor }}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-display text-[11px] font-extrabold text-harbor-950"
                >
                  {activeEncounter.npcInitials}
                </span>
                <span className="truncate font-display text-sm font-extrabold text-parchment">
                  {activeEncounter.npcName}
                </span>
                <span
                  className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${PERSONALITY_BADGE[activeEncounter.personality].style}`}
                >
                  {PERSONALITY_BADGE[activeEncounter.personality].label}
                </span>
                <span className="hidden text-[11px] text-parchment/55 sm:inline tabular-nums">
                  · Mood {mood}%
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playUiClick();
                    setShowReport((prev) => !prev);
                  }}
                  className={`flex h-9 items-center gap-1.5 rounded-xl border px-3 font-display text-[11px] font-bold transition-colors ${
                    showReport
                      ? 'border-amber-tow bg-amber-tow text-harbor-950'
                      : 'border-amber-tow/45 bg-amber-tow/14 text-amber-glow hover:bg-amber-tow/24'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>View Report</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playUiClick();
                    onClose();
                  }}
                  disabled={Boolean(activeQte)}
                  aria-label="Step away from counter"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-parchment/65 hover:bg-parchment/10 hover:text-parchment disabled:opacity-35"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Clean Subtitle Line (1-2 concise sentences) */}
            <p className="rounded-xl bg-harbor-900/65 px-3.5 py-2.5 text-sm leading-snug font-medium text-parchment">
              “{npcLine}”
            </p>

            {/* Compact Response Chips OR QTE OR Cash Box Settlement */}
            {activeQte ? (
              <QuickTimeMiniGame
                npcName={activeEncounter.npcName}
                beats={activeQte.beats}
                onImpactShake={onImpactShake}
                onComplete={handleQteComplete}
              />
            ) : resolution ? (
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-meadow-green/45 bg-meadow-green/12 px-3.5 py-2.5">
                <div className="min-w-0 text-xs">
                  <div className="flex items-center gap-1.5 font-display font-extrabold text-meadow-green">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Base ${resolution.baseFee}
                      {resolution.cashEarned !== resolution.baseFee
                        ? ` ${resolution.cashEarned > resolution.baseFee ? '+' : '-'}$${Math.abs(
                            resolution.cashEarned - resolution.baseFee,
                          )} = $${resolution.cashEarned}`
                        : ` · Total $${resolution.cashEarned}`}
                    </span>
                    <span className="text-amber-glow">
                      ({resolution.reputationDelta >= 0 ? '+' : ''}
                      {resolution.reputationDelta} Rep)
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-parchment/75">{resolution.summary}</p>
                </div>
                <button
                  type="button"
                  onClick={handleSendToCashBox}
                  className="flex min-h-[42px] shrink-0 items-center justify-center rounded-xl bg-meadow-green px-4 font-display text-xs font-extrabold text-harbor-950 hover:opacity-95"
                >
                  Collect at Cash Box →
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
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
                      className={`flex min-h-[44px] items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-bold transition-transform active:scale-[0.98] ${chipStyle(choice.tone)}`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0 opacity-85" aria-hidden="true" />
                      <span className="leading-tight">{choice.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* Compact Idle Desk Subtitle Bar when no citizen is waiting */
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-display text-sm font-extrabold text-parchment">
                Impound Counter Clear
              </p>
              <p className="text-xs text-parchment/65">
                {hud.impoundedBayCount}/{hud.maxImpoundBays} bays occupied · Tow a vehicle or call
                an overnight walk-in claimant.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onSummonSurpriseClaim}
                className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-coastal-teal/55 bg-coastal-teal/16 px-3.5 font-display text-xs font-extrabold text-coastal-teal hover:bg-coastal-teal/26"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Next Walk-In</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  onClose();
                }}
                className="min-h-[42px] rounded-xl bg-amber-tow px-4 font-display text-xs font-extrabold text-harbor-950 hover:bg-amber-glow"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
