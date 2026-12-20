import React, { useRef } from "react";

export interface TabItem {
  id: string;
  label: string;
  badge?: number;
}

export interface ConnectedTabsProps {
  items: TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel: string;
}

/**
 * Connected editorial-style tab bar (R-58):
 * role="tablist", keyboard ArrowLeft/ArrowRight navigation, 44px touch targets,
 * and a clean 2px tungsten amber active indicator.
 */
export function ConnectedTabs({ items, activeId, onChange, ariaLabel }: ConnectedTabsProps) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = (idx + 1) % items.length;
      const item = items[next];
      if (item) {
        onChange(item.id);
        buttonRefs.current[next]?.focus();
      }
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const prev = (idx - 1 + items.length) % items.length;
      const item = items[prev];
      if (item) {
        onChange(item.id);
        buttonRefs.current[prev]?.focus();
      }
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="flex w-full border-b border-[var(--border)] bg-[var(--surface-panel)]"
    >
      {items.map((item, idx) => {
        const isActive = item.id === activeId;
        return (
          <button
            key={item.id}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${item.id}`}
            aria-selected={isActive}
            aria-controls={`tabpanel-${item.id}`}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`sr-focus relative flex-1 min-h-11 px-3 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-2 ${
              isActive
                ? "text-[var(--text-primary)] bg-[var(--surface-card)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            <span>{item.label}</span>
            {typeof item.badge === "number" && item.badge > 0 && (
              <span
                className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded text-xs font-mono tabular-nums ${
                  isActive
                    ? "bg-[var(--accent)] text-[var(--accent-fg)]"
                    : "bg-[var(--surface-hover)] text-[var(--text-secondary)]"
                }`}
              >
                {item.badge}
              </span>
            )}
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
