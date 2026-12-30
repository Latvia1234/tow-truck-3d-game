import type { PerformanceMetrics } from '../types/game';

interface FpsOverlayProps {
  metrics: PerformanceMetrics | null;
}

export function FpsOverlay({ metrics }: FpsOverlayProps) {
  if (!metrics) return null;

  const fpsColor =
    metrics.fps >= 55
      ? 'text-meadow-green'
      : metrics.fps >= 40
        ? 'text-amber-glow'
        : 'text-impound-coral';

  const is1080pPlus = Math.min(metrics.renderWidth, metrics.renderHeight) >= 1080;

  return (
    <aside
      aria-label="Performance telemetry"
      style={{
        top: 'calc(var(--safe-top) + 14px)',
        right: 'calc(var(--safe-right) + 14px)',
      }}
      className="pointer-events-none fixed z-30 flex items-center gap-3 rounded-xl border border-parchment/15 bg-harbor-900/82 px-3.5 py-2 text-xs text-parchment shadow-lg backdrop-blur-md"
    >
      <div className="flex items-baseline gap-1.5">
        <span className={`font-display text-lg font-bold tabular-nums leading-none ${fpsColor}`}>
          {metrics.fps}
        </span>
        <span className="text-[11px] font-medium text-parchment/70">FPS</span>
      </div>

      <div className="h-5 w-px bg-parchment/15" />

      <div className="flex flex-col leading-tight tabular-nums">
        <span className="font-semibold text-parchment">
          {metrics.renderWidth}×{metrics.renderHeight}
          {is1080pPlus && (
            <span className="ml-1.5 rounded bg-coastal-teal/25 px-1.5 py-0.5 text-[10px] font-bold text-coastal-teal">
              1080p+
            </span>
          )}
        </span>
        <span className="text-[11px] text-parchment/65">
          {metrics.frameTimeMs} ms · {metrics.effectiveDpr}× DPR · {metrics.drawCalls} DC
          {metrics.dynamicScaleActive ? ' · DRS' : ''}
        </span>
      </div>
    </aside>
  );
}
