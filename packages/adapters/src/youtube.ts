import type { MediaAdapter, PlayerEvent } from "./types.js";

interface YTPlayerInstance {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead?: boolean): void;
  setPlaybackRate(rate: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  mute(): void;
  unMute(): void;
  setVolume(volume: number): void;
  destroy(): void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    config: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (e: { data: number }) => void;
        onPlaybackRateChange?: (e: { data: number }) => void;
        onError?: (e: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState?: {
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const YOUTUBE_URL_PATTERNS = [
  /(?:youtube\.com\/watch\?v=)([a-zA-Z0-9_-]{11})/,
  /(?:youtu\.be\/)([a-zA-Z0-9_-]{11})/,
  /(?:youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
  /(?:youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
  /(?:youtube\.com\/live\/)([a-zA-Z0-9_-]{11})/,
];

export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  for (const pattern of YOUTUBE_URL_PATTERNS) {
    const match = trimmed.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("YouTube API hanya tersedia di browser."));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) {
    return ytApiPromise;
  }

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    const timeout = window.setTimeout(() => {
      ytApiPromise = null;
      reject(new Error("Gagal memuat YouTube IFrame API (waktu habis)."));
    }, 15000);

    const previousCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      if (previousCallback) previousCallback();
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        ytApiPromise = null;
        reject(new Error("YouTube IFrame API tidak tersedia setelah dimuat."));
      }
    };

    if (!existing) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        ytApiPromise = null;
        reject(new Error("Tidak bisa memuat skrip pemutar YouTube."));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

export class YouTubeAdapter implements MediaAdapter {
  readonly id = "youtube";
  private videoId: string;
  private player: YTPlayerInstance | null = null;
  private listeners = new Set<(event: PlayerEvent) => void>();
  private currentRate = 1.0;
  private destroyed = false;

  constructor(urlOrId = "") {
    this.videoId = extractYouTubeVideoId(urlOrId) ?? "";
  }

  canHandle(input: string | File): boolean {
    if (typeof input !== "string") return false;
    return extractYouTubeVideoId(input) !== null;
  }

  getVideoId(): string {
    return this.videoId;
  }

  setVideoId(urlOrId: string): boolean {
    const id = extractYouTubeVideoId(urlOrId);
    if (!id) return false;
    this.videoId = id;
    return true;
  }

  private emit(type: PlayerEvent["type"], errorMessage?: string): void {
    const event: PlayerEvent = {
      type,
      currentTime: this.getCurrentTime(),
      duration: this.getDuration(),
      playbackRate: this.currentRate,
      errorMessage,
    };
    for (const cb of this.listeners) {
      cb(event);
    }
  }

  async mount(container: HTMLElement): Promise<void> {
    if (!this.videoId) {
      throw new Error("Tautan atau ID video YouTube tidak valid.");
    }
    this.destroyed = false;
    container.innerHTML = "";
    const target = document.createElement("div");
    target.className = "w-full h-full";
    container.appendChild(target);

    const YT = await loadYouTubeIframeApi();
    if (this.destroyed) return;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve();
        }
      }, 6000);

      try {
        this.player = new YT.Player(target, {
          videoId: this.videoId,
          width: "100%",
          height: "100%",
          playerVars: {
            autoplay: 0,
            controls: 1,
            fs: 0,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              if (!settled) {
                settled = true;
                window.clearTimeout(timer);
                resolve();
              }
              this.emit("ready");
            },
            onStateChange: (e) => {
              const code = e.data;
              if (code === 1) {
                this.emit("play");
                this.emit("playing");
              } else if (code === 2) {
                this.emit("pause");
              } else if (code === 3) {
                this.emit("buffering");
              } else if (code === 0) {
                this.emit("ended");
              }
            },
            onPlaybackRateChange: (e) => {
              this.currentRate = e.data;
              this.emit("ratechange");
            },
            onError: (e) => {
              const msg =
                e.data === 101 || e.data === 150
                  ? "Video ini tidak mengizinkan pemutaran tertanam (embed)."
                  : "Gagal memuat video YouTube. Periksa tautan atau koneksi internet.";
              this.emit("error", msg);
              if (!settled) {
                settled = true;
                window.clearTimeout(timer);
                reject(new Error(msg));
              }
            },
          },
        });
      } catch (err) {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          reject(err instanceof Error ? err : new Error("Gagal menginisialisasi pemutar YouTube."));
        }
      }
    });
  }

  async play(): Promise<void> {
    this.player?.playVideo();
  }

  async pause(): Promise<void> {
    this.player?.pauseVideo();
  }

  async seek(seconds: number): Promise<void> {
    this.player?.seekTo(Math.max(0, seconds), true);
  }

  setPlaybackRate(rate: number): void {
    this.currentRate = rate;
    try {
      this.player?.setPlaybackRate(rate);
    } catch {
      // Some videos only allow discrete playback rates
    }
  }

  getCurrentTime(): number {
    try {
      return this.player?.getCurrentTime() ?? 0;
    } catch {
      return 0;
    }
  }

  getDuration(): number {
    try {
      return this.player?.getDuration() ?? 0;
    } catch {
      return 0;
    }
  }

  setMuted(muted: boolean): void {
    if (!this.player) return;
    if (muted) this.player.mute();
    else this.player.unMute();
  }

  setVolume(volume: number): void {
    const pct = Math.max(0, Math.min(100, Math.round(volume * 100)));
    this.player?.setVolume(pct);
  }

  setSubtitleTrack(_vttContent: string | null, _label?: string): void {
    // YouTube manages captions internally; shared custom VTT subtitles are rendered via overlay in LocalFileAdapter / player shell.
  }

  onStateChange(cb: (event: PlayerEvent) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  destroy(): void {
    this.destroyed = true;
    try {
      this.player?.destroy();
    } catch {
      // Ignore cleanup errors
    }
    this.player = null;
    this.listeners.clear();
  }
}
