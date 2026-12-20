export type AppOrientationMode = "landscape" | "portrait" | "auto";

interface CapacitorOrientationWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      SyncRoomPlayer?: {
        setOrientation?: (opts: { mode: AppOrientationMode }) => Promise<{ applied: boolean }>;
      };
    };
  };
}

interface ScreenOrientationWithLock extends ScreenOrientation {
  lock?: (orientation: "landscape" | "portrait" | "any") => Promise<void>;
}

/**
 * Switches screen orientation on Android native app (Capacitor) or supported mobile browsers.
 * Safe no-op on desktop browsers that restrict orientation locking.
 */
export async function setAppOrientation(mode: AppOrientationMode): Promise<void> {
  const cap = (window as CapacitorOrientationWindow).Capacitor;
  if (cap?.isNativePlatform?.() && cap.getPlatform?.() === "android") {
    const fn = cap.Plugins?.SyncRoomPlayer?.setOrientation;
    if (fn) {
      try {
        await fn({ mode });
      } catch {
        // Ignore bridge errors
      }
      return;
    }
  }

  const orientation = window.screen?.orientation as ScreenOrientationWithLock | undefined;
  if (!orientation) return;

  try {
    if (mode === "auto") {
      orientation.unlock();
    } else if (orientation.lock) {
      await orientation.lock(mode);
    }
  } catch {
    // Ignore unsupported orientation lock errors (e.g. desktop / iOS Safari)
  }
}
