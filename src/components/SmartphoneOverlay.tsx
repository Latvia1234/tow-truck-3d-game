import { useState } from 'react';
import {
  ArrowUpCircle,
  Check,
  Gauge,
  MapPin,
  Navigation,
  PhoneCall,
  Radio,
  Signal,
  Truck,
  TrendingUp,
  Volume2,
  VolumeX,
  Warehouse,
  Wrench,
  X,
} from 'lucide-react';
import {
  UPGRADE_DEFINITIONS,
  type GameplayHudState,
  type UpgradeKey,
  type UserProfile,
  type ViolatorMapItem,
} from '../types/game';
import { soundEngine } from '../game/soundEffects';

export type PhoneTab = 'calls' | 'map' | 'upgrades';

interface SmartphoneOverlayProps {
  profile: UserProfile;
  hud: GameplayHudState;
  initialTab?: PhoneTab;
  onSelectViolatorGps: (violatorId: string) => void;
  onSelectImpoundGps: () => void;
  onClearGps: () => void;
  onAcceptCall: (callId: string) => void;
  onPurchaseUpgrade: (key: UpgradeKey, cost: number) => void;
  onToggleAudioMute: (muted: boolean) => void;
  onClose: () => void;
}

const MAP_SIZE = 296;
const WORLD_HALF = 126;

function worldToMap(wx: number, wz: number): { x: number; y: number } {
  const pad = 12;
  const usable = MAP_SIZE - pad * 2;
  const nx = (wx + WORLD_HALF) / (WORLD_HALF * 2);
  const nz = (wz + WORLD_HALF) / (WORLD_HALF * 2);
  return {
    x: pad + nx * usable,
    y: pad + nz * usable,
  };
}

export function SmartphoneOverlay({
  profile,
  hud,
  initialTab = 'calls',
  onSelectViolatorGps,
  onSelectImpoundGps,
  onClearGps,
  onAcceptCall,
  onPurchaseUpgrade,
  onToggleAudioMute,
  onClose,
}: SmartphoneOverlayProps) {
  const [tab, setTab] = useState<PhoneTab>(initialTab);
  const muted = profile.graphicsSettings.audioMuted ?? soundEngine.isMuted();

  const toggleMute = () => {
    const next = !muted;
    soundEngine.setMuted(next);
    if (!next) soundEngine.playUiClick();
    onToggleAudioMute(next);
  };

  const handleTrackCar = (violatorId: string) => {
    soundEngine.playUiClick();
    onSelectViolatorGps(violatorId);
    setTab('map');
  };

  const playerPt = worldToMap(hud.playerX, hud.playerZ);
  const truckPt = worldToMap(hud.truckX, hud.truckZ);
  const impoundPt = worldToMap(hud.dropOffX, hud.dropOffZ);
  const playerDeg = (-hud.playerHeading * 180) / Math.PI + 180;

  const routeSvgPoints = hud.gpsRoute
    .map((p) => {
      const mp = worldToMap(p.x, p.z);
      return `${mp.x.toFixed(1)},${mp.y.toFixed(1)}`;
    })
    .join(' ');

  const distanceTo = (x: number, z: number) =>
    Math.round(Math.hypot(x - hud.playerX, z - hud.playerZ));

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-label="Hookline Dispatch Smartphone"
      style={{
        top: 'calc(var(--safe-top) + 14px)',
        right: 'calc(var(--safe-right) + 14px)',
        bottom: 'calc(var(--safe-bottom) + 14px)',
      }}
      className="pointer-events-auto fixed z-40 flex w-[min(368px,calc(100vw-28px))] flex-col overflow-hidden rounded-[28px] border-2 border-parchment/22 bg-harbor-950/94 text-parchment shadow-[0_24px_60px_rgba(0,0,0,0.65)] backdrop-blur-xl"
    >
      {/* Phone Status Bar (44px+ iPad touch hit areas) */}
      <div className="flex items-center justify-between border-b border-parchment/10 bg-harbor-900/90 px-3.5 py-1.5 text-[11px]">
        <div className="flex items-center gap-1.5 font-display font-bold text-amber-glow">
          <Radio className="h-3.5 w-3.5" aria-hidden="true" />
          <span>HOOKLINE OS</span>
        </div>
        <div className="flex items-center gap-1.5 text-parchment/70">
          <span className="font-display font-bold text-meadow-green tabular-nums">
            ${profile.cash.toLocaleString()}
          </span>
          <Signal className="h-3.5 w-3.5 text-meadow-green" aria-hidden="true" />
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute phone audio' : 'Mute phone audio'}
            className="flex h-11 w-11 items-center justify-center rounded-xl hover:bg-parchment/10 hover:text-parchment"
          >
            {muted ? (
              <VolumeX className="h-4 w-4 text-impound-coral" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onClose();
            }}
            aria-label="Close smartphone"
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-harbor-800 text-parchment hover:bg-harbor-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* App Content Body */}
      <div className="flex-1 overflow-y-auto p-3.5">
        {tab === 'calls' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <div>
                <h2 className="font-display text-base font-extrabold text-parchment">
                  Citizen Dispatch
                </h2>
                <p className="text-[11px] text-parchment/60">
                  Tap a call to lock GPS route (+priority bonus)
                </p>
              </div>
              <span className="rounded-full bg-amber-tow/20 px-2.5 py-0.5 font-display text-xs font-bold text-amber-glow tabular-nums">
                {hud.dispatchCalls.length} Active
              </span>
            </div>

            {hud.dispatchCalls.length === 0 ? (
              <div className="rounded-2xl border border-parchment/12 bg-harbor-900/70 p-5 text-center">
                <PhoneCall className="mx-auto h-7 w-7 text-coastal-teal/70" aria-hidden="true" />
                <p className="mt-2 font-display text-sm font-bold text-parchment">
                  Dispatch Line Standing By
                </p>
                <p className="mt-1 text-xs text-parchment/60">
                  Incoming citizen reports ring automatically, or open GPS Map to track any badly
                  parked car in Suncrest.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('map')}
                  className="mt-3 min-h-[40px] rounded-xl bg-coastal-teal px-4 font-display text-xs font-extrabold text-harbor-950"
                >
                  Open GPS Mini-Map
                </button>
              </div>
            ) : (
              hud.dispatchCalls.map((call) => {
                const isTracked =
                  hud.gpsTarget?.kind === 'violator' && hud.gpsTarget.id === call.violatorId;
                const dist = distanceTo(call.x, call.z);

                return (
                  <article
                    key={call.id}
                    className={`rounded-2xl border p-3.5 transition-colors ${
                      isTracked
                        ? 'border-coastal-teal/70 bg-coastal-teal/12'
                        : 'border-parchment/12 bg-harbor-900/80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div
                          style={{ backgroundColor: call.callerColor }}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-display text-xs font-extrabold text-harbor-950"
                        >
                          {call.callerInitials}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate font-display text-sm font-bold text-parchment">
                            {call.callerName}
                          </p>
                          <p className="truncate text-[11px] font-medium text-amber-glow">
                            {call.carLabel} · {call.reason}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 rounded-lg bg-meadow-green/20 px-2 py-0.5 font-display text-xs font-extrabold text-meadow-green tabular-nums">
                        ${call.rewardCash}
                      </span>
                    </div>

                    <p className="mt-2.5 text-xs leading-relaxed text-parchment/85">
                      “{call.message}”
                    </p>

                    <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-parchment/60">
                      <span className="flex items-center gap-1 truncate">
                        <MapPin className="h-3 w-3 shrink-0 text-impound-coral" aria-hidden="true" />
                        <span className="truncate">{call.streetDesc}</span>
                      </span>
                      <span className="shrink-0 font-display font-bold text-parchment/80 tabular-nums">
                        {dist}m
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onAcceptCall(call.id);
                        setTab('map');
                      }}
                      className={`mt-3 flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl font-display text-xs font-extrabold transition-transform active:scale-[0.98] ${
                        isTracked
                          ? 'bg-coastal-teal text-harbor-950'
                          : 'bg-amber-tow text-harbor-950 hover:bg-amber-glow'
                      }`}
                    >
                      <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{isTracked ? 'Active GPS Route' : 'Accept & Set GPS Route'}</span>
                    </button>
                  </article>
                );
              })
            )}
          </div>
        )}

        {tab === 'map' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <div>
                <h2 className="font-display text-base font-extrabold text-parchment">
                  Suncrest GPS Map
                </h2>
                <p className="text-[11px] text-parchment/60">
                  Tap any flagged car or the Car Dump to route
                </p>
              </div>
              {hud.gpsTarget && (
                <button
                  type="button"
                  onClick={onClearGps}
                  className="rounded-lg bg-harbor-800 px-2.5 py-1 text-[11px] font-semibold text-parchment/80 hover:bg-harbor-700"
                >
                  Clear GPS
                </button>
              )}
            </div>

            <div
              className="relative mx-auto overflow-hidden rounded-2xl border border-parchment/15 bg-[#12202b] shadow-inner"
              style={{ width: MAP_SIZE, height: MAP_SIZE }}
            >
              <svg width={MAP_SIZE} height={MAP_SIZE} viewBox={`0 0 ${MAP_SIZE} ${MAP_SIZE}`}>
                <rect width={MAP_SIZE} height={MAP_SIZE} fill="#1b3036" />

                {[
                  { x: -105, z: -105, w: 98, h: 98, label: 'DOWNTOWN', fill: '#23384a' },
                  { x: 7, z: -49, w: 42, h: 42, label: 'CAR DUMP', fill: '#354032' },
                  { x: 7, z: -105, w: 42, h: 42, label: 'FREIGHT', fill: '#2c3944' },
                  { x: -105, z: 7, w: 98, h: 98, label: 'COMMERCIAL', fill: '#2a3c48' },
                  { x: 7, z: 7, w: 98, h: 98, label: 'RESIDENTIAL', fill: '#253c38' },
                  { x: 63, z: -105, w: 42, h: 98, label: 'EAST HILLS', fill: '#253c38' },
                ].map((blk) => {
                  const tl = worldToMap(blk.x, blk.z);
                  const br = worldToMap(blk.x + blk.w, blk.z + blk.h);
                  return (
                    <g key={blk.label}>
                      <rect
                        x={tl.x}
                        y={tl.y}
                        width={br.x - tl.x}
                        height={br.y - tl.y}
                        rx={4}
                        fill={blk.fill}
                        stroke="rgba(247,243,233,0.12)"
                        strokeWidth={1}
                      />
                      <text
                        x={(tl.x + br.x) / 2}
                        y={(tl.y + br.y) / 2 + 3}
                        textAnchor="middle"
                        fontSize="7"
                        fontWeight="700"
                        fill="rgba(247,243,233,0.44)"
                      >
                        {blk.label}
                      </text>
                    </g>
                  );
                })}

                {[-112, -56, 0, 56, 112].map((axis) => {
                  const p = worldToMap(axis, axis);
                  const lo = worldToMap(-118, -118);
                  const hi = worldToMap(118, 118);
                  return (
                    <g key={axis} stroke="#364656" strokeWidth={6} strokeLinecap="round">
                      <line x1={p.x} y1={lo.y} x2={p.x} y2={hi.y} />
                      <line x1={lo.x} y1={p.y} x2={hi.x} y2={p.y} />
                    </g>
                  );
                })}

                {[-112, -56, 0, 56, 112].map((axis) => {
                  const p = worldToMap(axis, axis);
                  const lo = worldToMap(-116, -116);
                  const hi = worldToMap(116, 116);
                  return (
                    <g
                      key={`d-${axis}`}
                      stroke="rgba(244,190,55,0.34)"
                      strokeWidth={0.8}
                      strokeDasharray="3 3"
                    >
                      <line x1={p.x} y1={lo.y} x2={p.x} y2={hi.y} />
                      <line x1={lo.x} y1={p.y} x2={hi.x} y2={p.y} />
                    </g>
                  );
                })}

                {routeSvgPoints && (
                  <polyline
                    points={routeSvgPoints}
                    fill="none"
                    stroke={hud.gpsTarget?.kind === 'impound' ? '#48e08a' : '#38d9e8'}
                    strokeWidth={3.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray="6 4"
                  />
                )}

                <g
                  onClick={onSelectImpoundGps}
                  style={{ cursor: 'pointer' }}
                  role="button"
                  aria-label="Route GPS to Car Dump Impound Yard"
                >
                  {hud.gpsTarget?.kind === 'impound' && (
                    <circle cx={impoundPt.x} cy={impoundPt.y} r={14} fill="rgba(72,224,138,0.28)" />
                  )}
                  <rect
                    x={impoundPt.x - 9}
                    y={impoundPt.y - 9}
                    width={18}
                    height={18}
                    rx={4}
                    fill={hud.gpsTarget?.kind === 'impound' ? '#48e08a' : '#f29f05'}
                    stroke="#0d161f"
                    strokeWidth={2}
                  />
                  <text
                    x={impoundPt.x}
                    y={impoundPt.y + 3}
                    textAnchor="middle"
                    fontSize="8.5"
                    fontWeight="800"
                    fill="#0d161f"
                  >
                    D
                  </text>
                </g>

                {hud.mode === 'walking' && (
                  <g>
                    <rect
                      x={truckPt.x - 6}
                      y={truckPt.y - 6}
                      width={12}
                      height={12}
                      rx={3}
                      fill="#ffbe3b"
                      stroke="#0d161f"
                      strokeWidth={1.5}
                    />
                  </g>
                )}

                {hud.violators.map((v: ViolatorMapItem) => {
                  const pt = worldToMap(v.x, v.z);
                  const isSelected = hud.gpsTarget?.kind === 'violator' && hud.gpsTarget.id === v.id;
                  return (
                    <g
                      key={v.id}
                      onClick={() => handleTrackCar(v.id)}
                      style={{ cursor: 'pointer' }}
                      role="button"
                      aria-label={`Set GPS waypoint to ${v.carLabel}`}
                    >
                      {isSelected && (
                        <circle cx={pt.x} cy={pt.y} r={13} fill="rgba(56,217,232,0.32)" />
                      )}
                      {v.isReported && (
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={9.5}
                          fill="none"
                          stroke="#ffbe3b"
                          strokeWidth={1.8}
                        />
                      )}
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={6.5}
                        fill={isSelected ? '#38d9e8' : v.isReported ? '#f29f05' : '#e0523c'}
                        stroke="#0d161f"
                        strokeWidth={1.8}
                      />
                    </g>
                  );
                })}

                <g transform={`translate(${playerPt.x}, ${playerPt.y}) rotate(${playerDeg})`}>
                  <polygon
                    points="0,-8 6,6.5 0,3.5 -6,6.5"
                    fill="#f7f3e9"
                    stroke="#0d161f"
                    strokeWidth={1.6}
                  />
                </g>
              </svg>

              <div className="pointer-events-none absolute right-2 bottom-2 left-2 flex items-center justify-between rounded-lg bg-harbor-950/80 px-2.5 py-1 text-[10px] text-parchment/75">
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-amber-tow" /> Called
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-impound-coral" /> Violator
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-[2px] bg-meadow-green" /> Car Dump
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={onSelectImpoundGps}
                className={`flex min-h-[42px] w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                  hud.gpsTarget?.kind === 'impound'
                    ? 'border-meadow-green/70 bg-meadow-green/18 text-parchment'
                    : 'border-parchment/12 bg-harbor-900/75 text-parchment/85 hover:bg-harbor-800'
                }`}
              >
                <span className="flex items-center gap-2 font-display font-bold">
                  <Warehouse className="h-4 w-4 text-meadow-green" aria-hidden="true" />
                  Car Dump / Impound Yard
                </span>
                <span className="font-display font-bold text-meadow-green tabular-nums">
                  {distanceTo(hud.dropOffX, hud.dropOffZ)}m
                </span>
              </button>

              {hud.violators.map((v) => {
                const isSelected = hud.gpsTarget?.kind === 'violator' && hud.gpsTarget.id === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => handleTrackCar(v.id)}
                    className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                      isSelected
                        ? 'border-coastal-teal/75 bg-coastal-teal/18 text-parchment'
                        : 'border-parchment/10 bg-harbor-900/70 text-parchment/85 hover:bg-harbor-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Truck className="h-3.5 w-3.5 shrink-0 text-amber-tow" aria-hidden="true" />
                        <span className="truncate font-display font-bold">{v.carLabel}</span>
                        {v.isReported && (
                          <span className="rounded bg-amber-tow/25 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-glow">
                            CALL
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[10px] text-parchment/60">
                        {v.reason} · {v.streetDesc}
                      </p>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <p className="font-display font-extrabold text-meadow-green">${v.rewardCash}</p>
                      <p className="text-[10px] text-parchment/60">{distanceTo(v.x, v.z)}m</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'upgrades' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <div>
                <h2 className="font-display text-base font-extrabold text-parchment">
                  Fleet Garage
                </h2>
                <p className="text-[11px] text-parchment/60">
                  Upgrades apply instantly &amp; save to Firestore
                </p>
              </div>
              <span className="rounded-xl bg-meadow-green/20 px-2.5 py-1 font-display text-xs font-extrabold text-meadow-green tabular-nums">
                ${profile.cash.toLocaleString()}
              </span>
            </div>

            {UPGRADE_DEFINITIONS.map((upg) => {
              const currentLevel = profile[upg.key];
              const isMax = currentLevel >= upg.maxLevel;
              const nextCost = isMax ? 0 : upg.costs[currentLevel - 1];
              const canAfford = !isMax && profile.cash >= nextCost;

              const Icon =
                upg.key === 'truckLevel'
                  ? Gauge
                  : upg.key === 'winchLevel'
                    ? Wrench
                    : TrendingUp;

              return (
                <article
                  key={upg.key}
                  className="rounded-2xl border border-parchment/14 bg-harbor-900/85 p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-tow/20 text-amber-tow">
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div>
                        <h3 className="font-display text-sm font-extrabold text-parchment">
                          {upg.title}
                        </h3>
                        <p className="text-[11px] text-parchment/60">{upg.subtitle}</p>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-lg bg-harbor-800 px-2 py-0.5 font-display text-xs font-bold text-amber-glow">
                      Lv. {currentLevel}
                    </span>
                  </div>

                  {/* Level Progress Pips */}
                  <div className="mt-3 flex items-center gap-1.5">
                    {Array.from({ length: upg.maxLevel }).map((_, i) => (
                      <div
                        key={i}
                        className={`h-2 flex-1 rounded-full ${
                          i < currentLevel ? 'bg-amber-tow' : 'bg-parchment/14'
                        }`}
                      />
                    ))}
                  </div>

                  <div className="mt-2.5 flex items-center justify-between text-[11px]">
                    <span className="font-medium text-coastal-teal">
                      {upg.effectLabel(currentLevel)}
                    </span>
                    {!isMax && (
                      <span className="text-parchment/55">
                        Next: {upg.effectLabel(currentLevel + 1)}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isMax || !canAfford}
                    onClick={() => onPurchaseUpgrade(upg.key, nextCost)}
                    className={`mt-3 flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl font-display text-xs font-extrabold transition-transform active:scale-[0.98] ${
                      isMax
                        ? 'bg-meadow-green/20 text-meadow-green'
                        : canAfford
                          ? 'bg-amber-tow text-harbor-950 hover:bg-amber-glow'
                          : 'bg-harbor-800 text-parchment/45'
                    }`}
                  >
                    {isMax ? (
                      <>
                        <Check className="h-4 w-4" aria-hidden="true" />
                        <span>Maxed Out</span>
                      </>
                    ) : (
                      <>
                        <ArrowUpCircle className="h-4 w-4" aria-hidden="true" />
                        <span>
                          Upgrade to Lv. {currentLevel + 1} · ${nextCost.toLocaleString()}
                        </span>
                      </>
                    )}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Phone Bottom App Switcher (3 Apps: Calls, GPS Map, Upgrades) */}
      <nav
        aria-label="Smartphone apps"
        className="grid grid-cols-3 gap-1 border-t border-parchment/12 bg-harbor-900/95 p-2"
      >
        <button
          type="button"
          onClick={() => setTab('calls')}
          className={`flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-2xl font-display text-[11px] font-extrabold transition-colors ${
            tab === 'calls'
              ? 'bg-amber-tow text-harbor-950'
              : 'text-parchment/75 hover:bg-parchment/10'
          }`}
        >
          <PhoneCall className="h-4 w-4" aria-hidden="true" />
          <span>Calls ({hud.dispatchCalls.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('map')}
          className={`flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-2xl font-display text-[11px] font-extrabold transition-colors ${
            tab === 'map'
              ? 'bg-coastal-teal text-harbor-950'
              : 'text-parchment/75 hover:bg-parchment/10'
          }`}
        >
          <MapPin className="h-4 w-4" aria-hidden="true" />
          <span>GPS Map</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('upgrades')}
          className={`flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-2xl font-display text-[11px] font-extrabold transition-colors ${
            tab === 'upgrades'
              ? 'bg-meadow-green text-harbor-950'
              : 'text-parchment/75 hover:bg-parchment/10'
          }`}
        >
          <Wrench className="h-4 w-4" aria-hidden="true" />
          <span>Upgrades</span>
        </button>
      </nav>
    </aside>
  );
}
