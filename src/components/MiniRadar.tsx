import type { GameplayHudState } from '../types/game';

interface MiniRadarProps {
  hud: GameplayHudState;
}

const WORLD_SPAN = 124; // maps -124..+124 into radar circle

export function MiniRadar({ hud }: MiniRadarProps) {
  const size = 104;
  const center = size / 2;
  const scale = (size / 2 - 8) / WORLD_SPAN;

  const toRadar = (wx: number, wz: number) => ({
    x: center + wx * scale,
    y: center + wz * scale,
  });

  const playerPt = toRadar(hud.playerX, hud.playerZ);
  // Rotate arrow to match heading (+Z is down on north-up radar)
  const arrowDeg = (-hud.playerHeading * 180) / Math.PI + 180;

  return (
    <div
      aria-label="Neighborhood radar"
      className="pointer-events-none relative overflow-hidden rounded-full border-2 border-parchment/22 bg-harbor-950/78 shadow-xl backdrop-blur-md"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        {/* Non-overlapping 4x4 city road grid reference lines (54m pitch) */}
        {[-108, -54, 0, 54, 108].map((axis) => {
          const p = center + axis * scale;
          return (
            <g key={axis} stroke="rgba(247,243,233,0.16)" strokeWidth="2">
              <line x1={6} y1={p} x2={size - 6} y2={p} />
              <line x1={p} y1={6} x2={p} y2={size - 6} />
            </g>
          );
        })}

        {/* World Blips */}
        {hud.blips.map((blip) => {
          const pt = toRadar(blip.x, blip.z);
          if (blip.kind === 'impound') {
            return (
              <rect
                key={blip.id}
                x={pt.x - 5}
                y={pt.y - 5}
                width={10}
                height={10}
                rx={2.5}
                fill={hud.towedCarLabel ? '#48e08a' : '#f29f05'}
                stroke="#0d161f"
                strokeWidth="1.5"
              />
            );
          }
          if (blip.kind === 'window') {
            return (
              <circle
                key={blip.id}
                cx={pt.x}
                cy={pt.y}
                r={3.2}
                fill="#2da8b8"
              />
            );
          }
          if (blip.kind === 'truck') {
            return (
              <rect
                key={blip.id}
                x={pt.x - 3.5}
                y={pt.y - 3.5}
                width={7}
                height={7}
                rx={1.5}
                fill="#ffbe3b"
                stroke="#0d161f"
                strokeWidth="1"
              />
            );
          }
          if (blip.kind === 'reported') {
            return (
              <g key={blip.id}>
                <circle cx={pt.x} cy={pt.y} r={5.6} fill="rgba(242,159,5,0.28)" />
                <circle cx={pt.x} cy={pt.y} r={3.6} fill="#f29f05" stroke="#fff4e0" strokeWidth="1.2" />
              </g>
            );
          }
          return (
            <circle
              key={blip.id}
              cx={pt.x}
              cy={pt.y}
              r={3.2}
              fill="#e0523c"
              stroke="#fff4e0"
              strokeWidth="1"
            />
          );
        })}

        {/* Player heading triangle */}
        <g transform={`translate(${playerPt.x}, ${playerPt.y}) rotate(${arrowDeg})`}>
          <polygon points="0,-6 4.5,5 0,2.6 -4.5,5" fill="#f7f3e9" stroke="#0d161f" strokeWidth="1.2" />
        </g>
      </svg>
      <span className="absolute top-1 left-1/2 -translate-x-1/2 text-[9px] font-bold text-parchment/55">
        N
      </span>
    </div>
  );
}
