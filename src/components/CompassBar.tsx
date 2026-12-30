import { Navigation } from 'lucide-react';
import type { GameplayHudState } from '../types/game';

interface CompassBarProps {
  hud: GameplayHudState;
}

const CARDINALS: Array<{ label: string; angleRad: number; major: boolean }> = [
  { label: 'N', angleRad: 0, major: true },
  { label: 'NE', angleRad: Math.PI * 0.25, major: false },
  { label: 'E', angleRad: Math.PI * 0.5, major: true },
  { label: 'SE', angleRad: Math.PI * 0.75, major: false },
  { label: 'S', angleRad: Math.PI, major: true },
  { label: 'SW', angleRad: -Math.PI * 0.75, major: false },
  { label: 'W', angleRad: -Math.PI * 0.5, major: true },
  { label: 'NW', angleRad: -Math.PI * 0.25, major: false },
];

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/**
 * Top scrolling open-world compass bar guiding the player toward the active GPS waypoint
 * (badly parked car or Car Dump Drop-Off Bay) with smooth cardinal bearings.
 */
export function CompassBar({ hud }: CompassBarProps) {
  // Camera facing relative to North (-Z = 0, +X = +PI/2, +Z = PI, -X = -PI/2)
  const facingFromNorth = Math.atan2(Math.sin(hud.cameraYaw), -Math.cos(hud.cameraYaw));
  const halfFovRad = Math.PI * 0.55; // +/- ~99 deg visible on tape

  const angleToPercent = (targetFromNorth: number) => {
    const diff = wrapAngle(targetFromNorth - facingFromNorth);
    return 50 + (diff / halfFovRad) * 50;
  };

  const impoundFromNorth = Math.atan2(
    hud.dropOffX - hud.playerX,
    -(hud.dropOffZ - hud.playerZ),
  );
  const impoundPct = Math.max(4, Math.min(96, angleToPercent(impoundFromNorth)));

  let waypointPct: number | null = null;
  let waypointIsImpound = false;
  if (hud.gpsTarget) {
    const wpFromNorth = Math.atan2(
      hud.gpsTarget.x - hud.playerX,
      -(hud.gpsTarget.z - hud.playerZ),
    );
    waypointPct = Math.max(4, Math.min(96, angleToPercent(wpFromNorth)));
    waypointIsImpound = hud.gpsTarget.kind === 'impound';
  }

  return (
    <div
      style={{ top: 'calc(var(--safe-top) + 10px)' }}
      className="pointer-events-none fixed left-1/2 z-20 flex w-[min(370px,54vw)] -translate-x-1/2 flex-col items-center gap-1.5"
    >
      {/* Scrolling Compass Tape */}
      <div
        aria-label="Directional compass"
        className="relative h-8 w-full overflow-hidden rounded-full border border-parchment/18 bg-harbor-900/82 shadow-lg backdrop-blur-md"
      >
        {/* Center index notch */}
        <div className="absolute top-0 left-1/2 h-2 w-0.5 -translate-x-1/2 bg-amber-tow" />

        {/* Cardinal Labels */}
        {CARDINALS.map((c) => {
          const pct = angleToPercent(c.angleRad);
          if (pct < -6 || pct > 106) return null;
          return (
            <span
              key={c.label}
              style={{ left: `${pct}%` }}
              className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 font-display leading-none ${
                c.label === 'N'
                  ? 'text-xs font-extrabold text-amber-glow'
                  : c.major
                    ? 'text-[11px] font-bold text-parchment/85'
                    : 'text-[10px] font-medium text-parchment/45'
              }`}
            >
              {c.label}
            </span>
          );
        })}

        {/* Passive Car Dump Icon on Tape (when not already the active waypoint) */}
        {(!hud.gpsTarget || !waypointIsImpound) && (
          <div
            style={{ left: `${impoundPct}%` }}
            title="Car Dump / Impound Yard"
            className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[3px] border border-harbor-950 bg-amber-tow/90"
          />
        )}

        {/* Active GPS Waypoint Pin on Compass Tape */}
        {waypointPct !== null && (
          <div
            style={{ left: `${waypointPct}%` }}
            className={`absolute top-1/2 flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-harbor-950 shadow-md ${
              waypointIsImpound ? 'bg-meadow-green' : 'bg-coastal-teal'
            }`}
          >
            <div className="h-1.5 w-1.5 rounded-full bg-harbor-950" />
          </div>
        )}
      </div>

      {/* Active Route / Objective Pill */}
      <div
        className={`flex max-w-full items-center gap-2 rounded-full border px-3.5 py-1 text-[11px] font-semibold shadow-md backdrop-blur-md ${
          hud.towedCarLabel
            ? hud.inDropOffZone
              ? 'border-meadow-green/70 bg-meadow-green/25 text-parchment'
              : 'border-meadow-green/55 bg-harbor-900/86 text-meadow-green'
            : hud.gpsTarget
              ? 'border-coastal-teal/65 bg-harbor-900/86 text-parchment'
              : 'border-parchment/15 bg-harbor-900/78 text-parchment/85'
        }`}
      >
        <Navigation className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span className="truncate">{hud.objectiveText}</span>
        {hud.objectiveDistance !== null && (
          <span className="shrink-0 rounded-full bg-harbor-950/75 px-2 py-0.5 font-display font-bold text-parchment tabular-nums">
            {hud.objectiveDistance}m
          </span>
        )}
      </div>
    </div>
  );
}
