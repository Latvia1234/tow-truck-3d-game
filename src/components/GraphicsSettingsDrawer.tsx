import {
  CloudAlert,
  CloudCheck,
  Loader2,
  Sliders,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  GRAPHICS_PRESETS,
  type GraphicsPreset,
  type GraphicsSettings,
  type PerformanceMetrics,
  type ShadowQuality,
} from '../types/game';
import { soundEngine } from '../game/soundEffects';

interface GraphicsSettingsDrawerProps {
  settings: GraphicsSettings;
  metrics: PerformanceMetrics | null;
  syncState: 'synced' | 'saving' | 'error';
  syncError: string | null;
  onChange: (next: GraphicsSettings) => void;
  onClose: () => void;
}

const PRESET_LIST: GraphicsPreset[] = ['low', 'medium', 'high', 'ultra'];
const SHADOW_LIST: ShadowQuality[] = ['off', 'low', 'medium', 'high', 'ultra'];

export function GraphicsSettingsDrawer({
  settings,
  metrics,
  syncState,
  syncError,
  onChange,
  onClose,
}: GraphicsSettingsDrawerProps) {
  const volume = settings.audioVolume ?? 0.75;
  const muted = settings.audioMuted ?? false;

  const applyPreset = (preset: GraphicsPreset) => {
    soundEngine.playUiClick();
    onChange({
      ...GRAPHICS_PRESETS[preset],
      showFps: settings.showFps,
      audioVolume: volume,
      audioMuted: muted,
    });
  };

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-labelledby="graphics-drawer-title"
      style={{
        top: 'calc(var(--safe-top) + 14px)',
        right: 'calc(var(--safe-right) + 14px)',
        bottom: 'calc(var(--safe-bottom) + 14px)',
      }}
      className="pointer-events-auto fixed z-40 flex w-[min(420px,calc(100vw-28px))] flex-col overflow-hidden rounded-2xl border border-parchment/18 bg-harbor-900/90 text-parchment shadow-2xl backdrop-blur-xl"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-parchment/12 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <Sliders className="h-5 w-5 text-amber-tow" aria-hidden="true" />
          <h2 id="graphics-drawer-title" className="font-display text-lg font-bold">
            Graphics &amp; Audio Settings
          </h2>
        </div>
        <button
          type="button"
          onClick={() => {
            soundEngine.playUiClick();
            onClose();
          }}
          aria-label="Close settings"
          className="flex h-11 w-11 items-center justify-center rounded-xl text-parchment/70 hover:bg-parchment/10 hover:text-parchment focus-visible:ring-2 focus-visible:ring-amber-tow focus-visible:outline-none"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Controls */}
      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
        {/* Audio Volume & Mute */}
        <div className="space-y-3 rounded-2xl border border-parchment/12 bg-harbor-950/55 p-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              {muted ? (
                <VolumeX className="h-4 w-4 text-impound-coral" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 text-amber-tow" aria-hidden="true" />
              )}
              <span className="text-sm font-semibold text-parchment">Sound Effects &amp; Audio</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={!muted}
              aria-label={muted ? 'Unmute game audio' : 'Mute game audio'}
              onClick={() => {
                const nextMuted = !muted;
                soundEngine.setMuted(nextMuted);
                if (!nextMuted) soundEngine.playUiClick();
                onChange({ ...settings, audioMuted: nextMuted });
              }}
              className={`min-h-[38px] rounded-xl px-3 font-display text-xs font-extrabold transition-colors ${
                muted
                  ? 'border border-impound-coral/50 bg-impound-coral/20 text-impound-coral'
                  : 'bg-meadow-green/20 text-meadow-green'
              }`}
            >
              {muted ? 'Muted' : 'Sound On'}
            </button>
          </div>

          <div>
            <div className="mb-1.5 flex items-baseline justify-between text-xs">
              <label htmlFor="audio-volume-slider" className="text-parchment/75">
                Master Volume
              </label>
              <span className="font-display font-bold text-amber-glow tabular-nums">
                {muted ? '0%' : `${Math.round(volume * 100)}%`}
              </span>
            </div>
            <input
              id="audio-volume-slider"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                const nextVol = parseFloat(e.target.value);
                const nextMuted = nextVol <= 0.01;
                soundEngine.setVolume(nextVol);
                soundEngine.setMuted(nextMuted);
                onChange({ ...settings, audioVolume: nextVol, audioMuted: nextMuted });
              }}
              className="game-slider w-full"
            />
          </div>
        </div>

        {/* Preset Selector */}
        <div>
          <span className="mb-2 block text-sm font-semibold text-parchment/90">Quality Preset</span>
          <div className="grid grid-cols-4 gap-2">
            {PRESET_LIST.map((preset) => {
              const active = settings.preset === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={active}
                  onClick={() => applyPreset(preset)}
                  className={`min-h-[48px] rounded-xl border text-sm font-semibold capitalize transition-colors ${
                    active
                      ? 'border-amber-tow bg-amber-tow text-harbor-950 shadow-sm'
                      : 'border-parchment/15 bg-harbor-950/60 text-parchment/80 hover:border-parchment/30 hover:text-parchment'
                  }`}
                >
                  {preset}
                </button>
              );
            })}
          </div>
        </div>

        {/* Resolution Scale Slider */}
        <div>
          <div className="mb-2 flex items-baseline justify-between">
            <label htmlFor="res-scale-slider" className="text-sm font-semibold text-parchment/90">
              Resolution Scale
            </label>
            <span className="font-display text-sm font-bold text-amber-glow tabular-nums">
              {Math.round(settings.resolutionScale * 100)}%
              {metrics ? ` (${metrics.renderWidth}×${metrics.renderHeight})` : ''}
            </span>
          </div>
          <input
            id="res-scale-slider"
            type="range"
            min={0.5}
            max={2.0}
            step={0.05}
            value={settings.resolutionScale}
            onChange={(e) =>
              onChange({
                ...settings,
                resolutionScale: parseFloat(e.target.value),
              })
            }
            className="game-slider w-full"
          />
          <div className="mt-1.5 flex justify-between text-[11px] text-parchment/55">
            <span>50% (Battery)</span>
            <span>100% (Balanced)</span>
            <span>200% (1080p+ M4)</span>
          </div>
        </div>

        {/* Shadow Quality */}
        <div>
          <span className="mb-2 block text-sm font-semibold text-parchment/90">Shadow Quality</span>
          <div className="grid grid-cols-5 gap-1.5">
            {SHADOW_LIST.map((shadow) => {
              const active = settings.shadows === shadow;
              return (
                <button
                  key={shadow}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    soundEngine.playUiClick();
                    onChange({ ...settings, shadows: shadow });
                  }}
                  className={`min-h-[44px] rounded-xl border text-xs font-semibold capitalize transition-colors ${
                    active
                      ? 'border-coastal-teal bg-coastal-teal text-harbor-950'
                      : 'border-parchment/15 bg-harbor-950/60 text-parchment/80 hover:border-parchment/30'
                  }`}
                >
                  {shadow}
                </button>
              );
            })}
          </div>
        </div>

        {/* Toggle Rows */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between rounded-xl border border-parchment/12 bg-harbor-950/55 px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-parchment">Post-Processing</p>
              <p className="text-xs text-parchment/60">Sunlit bloom, ACES grade &amp; vignette</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.postProcessing}
              aria-label="Toggle post-processing"
              onClick={() => {
                soundEngine.playUiClick();
                onChange({ ...settings, postProcessing: !settings.postProcessing });
              }}
              className={`relative h-9 w-15 shrink-0 rounded-full transition-colors ${
                settings.postProcessing ? 'bg-amber-tow' : 'bg-harbor-700'
              }`}
            >
              <span
                className={`absolute top-1 left-1 h-7 w-7 rounded-full bg-parchment shadow transition-transform ${
                  settings.postProcessing ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-parchment/12 bg-harbor-950/55 px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-parchment">FPS &amp; Telemetry Counter</p>
              <p className="text-xs text-parchment/60">Live FPS, frame time, resolution &amp; DPR</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.showFps}
              aria-label="Toggle FPS counter"
              onClick={() => {
                soundEngine.playUiClick();
                onChange({ ...settings, showFps: !settings.showFps });
              }}
              className={`relative h-9 w-15 shrink-0 rounded-full transition-colors ${
                settings.showFps ? 'bg-coastal-teal' : 'bg-harbor-700'
              }`}
            >
              <span
                className={`absolute top-1 left-1 h-7 w-7 rounded-full bg-parchment shadow transition-transform ${
                  settings.showFps ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Sync Footer */}
      <div className="flex items-center justify-between border-t border-parchment/12 bg-harbor-950/50 px-5 py-3 text-xs">
        <div className="flex items-center gap-2">
          {syncState === 'saving' && (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-amber-tow" />
              <span className="text-parchment/80">Syncing to Firestore…</span>
            </>
          )}
          {syncState === 'synced' && (
            <>
              <CloudCheck className="h-4 w-4 text-meadow-green" />
              <span className="text-parchment/75">Saved to cloud profile</span>
            </>
          )}
          {syncState === 'error' && (
            <>
              <CloudAlert className="h-4 w-4 text-impound-coral" />
              <span className="text-impound-coral">{syncError ?? 'Cloud sync paused'}</span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            soundEngine.playUiClick();
            onClose();
          }}
          className="min-h-[44px] rounded-xl bg-harbor-700 px-4 font-semibold text-parchment hover:bg-harbor-800"
        >
          Done
        </button>
      </div>
    </aside>
  );
}
