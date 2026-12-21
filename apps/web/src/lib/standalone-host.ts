export interface StandaloneHostStartResult {
  started: boolean;
  publicUrl?: string;
  localUrl?: string;
  error?: string;
}

interface CapacitorStandaloneWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      SyncRoomPlayer?: {
        startStandaloneHost?: (opts?: {
          turnUrls?: string;
          turnUsername?: string;
          turnCredential?: string;
        }) => Promise<StandaloneHostStartResult>;
        stopStandaloneHost?: () => Promise<{ stopped: boolean }>;
        getStandaloneHostStatus?: () => Promise<{ running: boolean; publicUrl?: string }>;
        startVoiceForegroundService?: (opts: { roomId: string }) => Promise<unknown>;
        stopVoiceForegroundService?: () => Promise<unknown>;
      };
    };
  };
}

export function isAndroidNativeApp(): boolean {
  const cap = (window as CapacitorStandaloneWindow).Capacitor;
  return Boolean(cap?.isNativePlatform?.() && cap.getPlatform?.() === "android");
}

/**
 * Starts the embedded Rust signaling server + Cloudflare Quick Tunnel inside the Android APK.
 * Returns the live dynamic `https://xxxx.trycloudflare.com` public URL.
 */
export async function startNativeStandaloneHost(opts?: {
  turnUrls?: string;
  turnUsername?: string;
  turnCredential?: string;
}): Promise<StandaloneHostStartResult | null> {
  const cap = (window as CapacitorStandaloneWindow).Capacitor;
  if (!cap?.isNativePlatform?.() || cap.getPlatform?.() !== "android") return null;
  const plugin = cap.Plugins?.SyncRoomPlayer;
  if (!plugin?.startStandaloneHost) return null;

  try {
    void plugin.startVoiceForegroundService?.({ roomId: "host-tunnel" }).catch(() => undefined);
    return await plugin.startStandaloneHost(opts ?? {});
  } catch (err) {
    return {
      started: false,
      error: err instanceof Error ? err.message : "Gagal menyalakan engine tunnel di perangkat.",
    };
  }
}

export async function stopNativeStandaloneHost(): Promise<void> {
  const cap = (window as CapacitorStandaloneWindow).Capacitor;
  if (!cap?.isNativePlatform?.() || cap.getPlatform?.() !== "android") return;
  const plugin = cap.Plugins?.SyncRoomPlayer;
  try {
    await plugin?.stopStandaloneHost?.();
    await plugin?.stopVoiceForegroundService?.();
  } catch {
    // Ignore bridge cleanup errors
  }
}
