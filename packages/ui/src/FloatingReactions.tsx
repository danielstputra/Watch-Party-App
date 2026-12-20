export interface FloatingReactionItem {
  id: string;
  emoji: string;
  senderName: string;
  offsetRightPct: number;
}

export interface FloatingReactionsProps {
  items: FloatingReactionItem[];
}

/**
 * Renders transient emoji reactions rising on the right side of the video
 * without blocking center subtitles (FR-11).
 */
export function FloatingReactions({ items }: FloatingReactionsProps) {
  if (items.length === 0) return null;

  return (
    <div
      aria-live="off"
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-4 right-3 w-28 overflow-hidden z-20"
    >
      {items.map((item) => (
        <div
          key={item.id}
          style={{ right: `${item.offsetRightPct}%` }}
          className="sr-reaction-float absolute bottom-2 flex flex-col items-center select-none"
        >
          <span className="text-3xl leading-none drop-shadow-md">{item.emoji}</span>
          <span className="mt-1 px-1.5 py-0.5 rounded bg-black/60 text-[10px] text-white/90 whitespace-nowrap max-w-[80px] truncate">
            {item.senderName}
          </span>
        </div>
      ))}
    </div>
  );
}
