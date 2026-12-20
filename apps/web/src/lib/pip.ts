interface CapacitorPipWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      SyncRoomPlayer?: {
        setPipEnabled?: (opts: { enabled: boolean }) => Promise<{ enabled: boolean }>;
      };
    };
  };
}

/**
 * Enables or disables automatic Android Picture-in-Picture (PiP) when the user
 * presses Home or switches apps while a movie or screen share is active.
 */
export async function setNativePipEnabled(enabled: boolean): Promise<void> {
  const cap = (window as CapacitorPipWindow).Capacitor;
  if (!cap?.isNativePlatform?.() || cap.getPlatform?.() !== "android") return;
  const fn = cap.Plugins?.SyncRoomPlayer?.setPipEnabled;
  if (!fn) return;
  try {
    await fn({ enabled });
  } catch {
    // Ignore bridge errors on unsupported devices
  }
}
