import { useEffect, useRef, useState } from "react";

const TRIGGER_THRESHOLD_PX = 72;
const MAX_PULL_PX = 96;
const TOP_EDGE_ZONE_PX = 120;

function isInsideScrolledContainer(target: EventTarget | null): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== document.body) {
    if (node.dataset.noPtr === "true") return true;
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollTop > 2) {
      return true;
    }
    node = node.parentElement;
  }
  return window.scrollY > 2;
}

/**
 * Mobile / Android APK Pull-to-Refresh gesture.
 * Swiping down from the top area smoothly reveals a refresh pill and reloads
 * the app (reconnecting cleanly to the current room when in /room/:id).
 */
export function PullToRefresh() {
  const [pullPx, setPullPx] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const startYRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const pullPxRef = useRef(0);

  useEffect(() => {
    const onTouchStart = (e: TouchEvent) => {
      if (refreshing || e.touches.length !== 1) return;
      if (document.fullscreenElement) return;
      const touch = e.touches[0];
      if (!touch) return;
      if (touch.clientY > TOP_EDGE_ZONE_PX && isInsideScrolledContainer(e.target)) {
        return;
      }
      if (isInsideScrolledContainer(e.target)) return;
      startYRef.current = touch.clientY;
      activeRef.current = true;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!activeRef.current || startYRef.current === null || refreshing) return;
      const touch = e.touches[0];
      if (!touch) return;
      const dy = touch.clientY - startYRef.current;
      if (dy <= 0) {
        pullPxRef.current = 0;
        setPullPx(0);
        return;
      }
      const resisted = Math.min(MAX_PULL_PX, Math.round(dy * 0.45));
      pullPxRef.current = resisted;
      setPullPx(resisted);
    };

    const onTouchEnd = () => {
      if (!activeRef.current) return;
      activeRef.current = false;
      startYRef.current = null;
      if (pullPxRef.current >= TRIGGER_THRESHOLD_PX) {
        setRefreshing(true);
        setPullPx(TRIGGER_THRESHOLD_PX);
        window.setTimeout(() => {
          window.location.reload();
        }, 220);
      } else {
        pullPxRef.current = 0;
        setPullPx(0);
      }
    };

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [refreshing]);

  if (pullPx <= 6 && !refreshing) return null;

  const ready = pullPx >= TRIGGER_THRESHOLD_PX;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        transform: `translate(-50%, ${Math.max(8, pullPx - 28)}px)`,
      }}
      className="pointer-events-none fixed left-1/2 top-0 z-50 sr-safe-top transition-transform duration-100"
    >
      <div className="px-3.5 py-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 backdrop-blur-md shadow-lg flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
        <span
          aria-hidden="true"
          className={`inline-block h-3.5 w-3.5 rounded-full border-2 border-[var(--accent)] border-t-transparent ${
            refreshing ? "animate-spin" : ""
          }`}
          style={
            refreshing
              ? undefined
              : { transform: `rotate(${Math.min(360, pullPx * 4)}deg)` }
          }
        />
        <span>
          {refreshing
            ? "Menyegarkan..."
            : ready
              ? "Lepas untuk menyegarkan"
              : "Tarik untuk menyegarkan"}
        </span>
      </div>
    </div>
  );
}
