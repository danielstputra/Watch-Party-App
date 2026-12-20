import type { MediaAdapter, PlayerEvent } from "@syncroom/adapters";

export interface NativePlayerSnapshot {
  currentTimeSec: number;
  durationSec: number;
  isPlaying: boolean;
  playbackRate: number;
}

export interface SyncRoomPlayerPluginInterface {
  loadLocalUri(options: { uri: string; subtitleVtt?: string }): Promise<{ durationSec: number }>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(options: { seconds: number }): Promise<void>;
  setPlaybackRate(options: { rate: number }): Promise<void>;
  setMuted(options: { muted: boolean }): Promise<void>;
  setVolume(options: { volume: number }): Promise<void>;
  setSubtitleTrack(options: { vttContent: string | null; label?: string }): Promise<void>;
  getSnapshot(): Promise<NativePlayerSnapshot>;
  enterPictureInPicture(): Promise<{ entered: boolean }>;
  startVoiceForegroundService(options: { roomId: string }): Promise<void>;
  stopVoiceForegroundService(): Promise<void>;
  downloadAndInstallApk(options: {
    url: string;
    version: string;
  }): Promise<{ started: boolean; needsPermission?: boolean }>;
  destroy(): Promise<void>;
}

interface CapacitorWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      SyncRoomPlayer?: SyncRoomPlayerPluginInterface;
    };
  };
}

const NATIVE_VIDEO_EXTENSIONS = /\.(mp4|webm|mkv|mov|avi|m4v|ts|ogv)$/i;

export function isNativeAndroid(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as CapacitorWindow).Capacitor;
  if (!cap?.isNativePlatform?.()) return false;
  return cap.getPlatform?.() === "android";
}

export function getNativePlayerPlugin(): SyncRoomPlayerPluginInterface | null {
  if (!isNativeAndroid()) return null;
  const cap = (window as CapacitorWindow).Capacitor;
  return cap?.Plugins?.SyncRoomPlayer ?? null;
}

export async function requestPictureInPicture(): Promise<boolean> {
  const plugin = getNativePlayerPlugin();
  if (!plugin) return false;
  try {
    const res = await plugin.enterPictureInPicture();
    return res.entered;
  } catch {
    return false;
  }
}

export async function startVoiceSessionService(roomId: string): Promise<boolean> {
  const plugin = getNativePlayerPlugin();
  if (!plugin) return false;
  try {
    await plugin.startVoiceForegroundService({ roomId });
    return true;
  } catch {
    return false;
  }
}

export async function stopVoiceSessionService(): Promise<void> {
  const plugin = getNativePlayerPlugin();
  if (!plugin) return;
  try {
    await plugin.stopVoiceForegroundService();
  } catch {
    // Secondary lifecycle cleanup must never break the control plane
  }
}

export async function downloadAndInstallApkUpdate(
  url: string,
  version: string
): Promise<{ started: boolean; needsPermission?: boolean }> {
  const plugin = getNativePlayerPlugin();
  if (!plugin) {
    return { started: false };
  }
  return plugin.downloadAndInstallApk({ url, version });
}

/**
 * MediaAdapter implementation backed by the native Android Media3/ExoPlayer
 * Capacitor plugin for full MKV, HEVC, AC3/DTS, and PiP support.
 */
export class AndroidExoPlayerAdapter implements MediaAdapter {
  readonly id = "android-exoplayer";
  private readonly plugin: SyncRoomPlayerPluginInterface;
  private readonly listeners = new Set<(event: PlayerEvent) => void>();
  private sourceUri: string | null = null;
  private cachedTimeSec = 0;
  private cachedDurationSec = 0;
  private cachedRate = 1.0;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(plugin: SyncRoomPlayerPluginInterface, initialUri?: string) {
    this.plugin = plugin;
    this.sourceUri = initialUri ?? null;
  }

  canHandle(input: string | File): boolean {
    if (typeof input === "string") {
      return (
        input.startsWith("content://") ||
        input.startsWith("file://") ||
        NATIVE_VIDEO_EXTENSIONS.test(input)
      );
    }
    return input.type.startsWith("video/") || NATIVE_VIDEO_EXTENSIONS.test(input.name);
  }

  setSourceUri(uri: string): void {
    this.sourceUri = uri;
  }

  private emit(type: PlayerEvent["type"], errorMessage?: string): void {
    const event: PlayerEvent = {
      type,
      currentTime: this.cachedTimeSec,
      duration: this.cachedDurationSec,
      playbackRate: this.cachedRate,
      errorMessage,
    };
    for (const cb of this.listeners) {
      cb(event);
    }
  }

  async mount(_container: HTMLElement): Promise<void> {
    if (!this.sourceUri) {
      this.emit("ready");
      return;
    }

    try {
      const result = await this.plugin.loadLocalUri({ uri: this.sourceUri });
      this.cachedDurationSec = result.durationSec;
      this.emit("ready");
      this.emit("durationchange");
    } catch {
      this.emit("error", "Gagal memuat file video pada pemutar native Android.");
      return;
    }

    this.startPolling();
  }

  private startPolling(): void {
    this.stopPolling();
    this.pollTimer = setInterval(() => {
      void this.plugin
        .getSnapshot()
        .then((snap) => {
          this.cachedTimeSec = snap.currentTimeSec;
          this.cachedDurationSec = snap.durationSec;
          this.cachedRate = snap.playbackRate;
        })
        .catch(() => {
          // Ignore transient bridge polling errors
        });
    }, 500);
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async play(): Promise<void> {
    await this.plugin.play();
    this.emit("play");
  }

  async pause(): Promise<void> {
    await this.plugin.pause();
    this.emit("pause");
  }

  async seek(seconds: number): Promise<void> {
    const target = Math.max(0, seconds);
    await this.plugin.seek({ seconds: target });
    this.cachedTimeSec = target;
    this.emit("seeked");
  }

  setPlaybackRate(rate: number): void {
    const clamped = Math.max(0.5, Math.min(2.0, rate));
    this.cachedRate = clamped;
    void this.plugin.setPlaybackRate({ rate: clamped });
    this.emit("ratechange");
  }

  getCurrentTime(): number {
    return this.cachedTimeSec;
  }

  getDuration(): number {
    return this.cachedDurationSec;
  }

  setMuted(muted: boolean): void {
    void this.plugin.setMuted({ muted });
  }

  setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    void this.plugin.setVolume({ volume: clamped });
  }

  setSubtitleTrack(vttContent: string | null, label?: string): void {
    void this.plugin.setSubtitleTrack({ vttContent, label });
  }

  onStateChange(cb: (event: PlayerEvent) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  destroy(): void {
    this.stopPolling();
    this.listeners.clear();
    void this.plugin.destroy();
  }
}
