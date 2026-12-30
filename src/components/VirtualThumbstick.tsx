import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

interface VirtualThumbstickProps {
  label: string;
  accent?: 'amber' | 'teal';
  onChange: (x: number, y: number) => void;
}

const MAX_RADIUS = 44;
const DEADZONE = 0.1;

export function VirtualThumbstick({
  label,
  accent = 'amber',
  onChange,
}: VirtualThumbstickProps) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const [nub, setNub] = useState({ x: 0, y: 0, active: false });

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, MAX_RADIUS);
    const angle = Math.atan2(dy, dx);

    const nx = dist > 0.001 ? Math.cos(angle) * clampedDist : 0;
    const ny = dist > 0.001 ? Math.sin(angle) * clampedDist : 0;
    setNub({ x: nx, y: ny, active: true });

    const normMag = clampedDist / MAX_RADIUS;
    if (normMag < DEADZONE) {
      onChange(0, 0);
      return;
    }

    // Smooth remapped analog curve for fine parking/steering precision on iPad
    const scaled = (normMag - DEADZONE) / (1 - DEADZONE);
    const curved = scaled * (0.45 + 0.55 * scaled);
    const outX = Math.cos(angle) * curved;
    const outY = -Math.sin(angle) * curved; // Up is +1 forward
    onChange(outX, outY);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== null) return;
    e.stopPropagation();
    pointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pointerIdRef.current) return;
    e.stopPropagation();
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== pointerIdRef.current) return;
    e.stopPropagation();
    pointerIdRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setNub({ x: 0, y: 0, active: false });
    onChange(0, 0);
  };

  const nubColor =
    accent === 'amber'
      ? nub.active
        ? 'bg-amber-glow border-parchment'
        : 'bg-amber-tow/90 border-parchment/80'
      : nub.active
        ? 'bg-coastal-teal border-parchment'
        : 'bg-coastal-teal/85 border-parchment/80';

  return (
    <div className="flex flex-col items-center gap-1.5 select-none">
      <div
        ref={baseRef}
        role="application"
        aria-label={`${label} virtual thumbstick`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        style={{ touchAction: 'none' }}
        className="relative flex h-32 w-32 items-center justify-center rounded-full border-2 border-parchment/22 bg-harbor-900/58 shadow-xl backdrop-blur-md"
      >
        {/* Crosshair ticks */}
        <div className="pointer-events-none absolute inset-4 rounded-full border border-dashed border-parchment/15" />

        {/* Movable thumb nub */}
        <div
          style={{
            transform: `translate3d(${nub.x}px, ${nub.y}px, 0)`,
          }}
          className={`pointer-events-none h-12 w-12 rounded-full border-2 shadow-lg transition-colors ${nubColor}`}
        />
      </div>
      <span className="rounded-md bg-harbor-900/70 px-2 py-0.5 font-display text-[11px] font-bold tracking-wide text-parchment/75 backdrop-blur-sm">
        {label}
      </span>
    </div>
  );
}
