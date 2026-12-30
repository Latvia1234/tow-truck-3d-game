export interface FloatingPopupItem {
  id: number;
  text: string;
  subtext?: string;
  tone: 'cash' | 'rep' | 'spend';
}

interface FloatingPopupsProps {
  items: FloatingPopupItem[];
}

export function FloatingPopups({ items }: FloatingPopupsProps) {
  if (items.length === 0) return null;

  return (
    <div
      aria-live="polite"
      style={{ top: 'calc(var(--safe-top) + 124px)' }}
      className="pointer-events-none fixed left-1/2 z-40 flex -translate-x-1/2 flex-col items-center gap-2"
    >
      {items.map((item) => {
        const badgeStyle =
          item.tone === 'cash'
            ? 'border-meadow-green/65 bg-harbor-900/92 text-meadow-green shadow-[0_8px_28px_rgba(72,168,104,0.4)]'
            : item.tone === 'spend'
              ? 'border-amber-tow/65 bg-harbor-900/92 text-amber-glow shadow-[0_8px_28px_rgba(242,159,5,0.35)]'
              : 'border-coastal-teal/65 bg-harbor-900/92 text-coastal-teal shadow-lg';

        return (
          <div
            key={item.id}
            className={`animate-float-popup flex items-center gap-2 rounded-2xl border px-4 py-2 font-display text-lg font-extrabold backdrop-blur-md ${badgeStyle}`}
          >
            <span>{item.text}</span>
            {item.subtext && (
              <span className="rounded-lg bg-parchment/10 px-2 py-0.5 text-xs font-bold text-amber-glow">
                {item.subtext}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
