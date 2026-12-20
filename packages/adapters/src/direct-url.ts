import type { MediaAdapter, PlayerEvent } from "./types.js";

const DIRECT_VIDEO_EXT = /\.(mp4|webm|ogv|ogg|mov|m4v)(\?.*|#.*)?$/i;
const HLS_EXT = /\.m3u8(\?.*|#.*)?$/i;

export function isHlsUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  return HLS_EXT.test(trimmed);
}

export function isDirectVideoUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  return DIRECT_VIDEO_EXT.test(trimmed) || HLS_EXT.test(trimmed);
}

export interface OpenMovieItem {
  id: string;
  title: string;
  year: number;
  durationLabel: string;
  license: string;
  url: string;
}

/**
 * Curated Creative Commons / Open-Source films for instant legal watch-party testing.
 * Streams are served directly from official public hosts without uploading through SyncRoom.
 */
export const OPEN_MOVIES_CATALOG: OpenMovieItem[] = [
  {
    id: "big-buck-bunny",
    title: "Big Buck Bunny",
    year: 2008,
    durationLabel: "09:56",
    license: "CC BY 3.0 (Blender Foundation)",
    url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
  },
  {
    id: "sintel",
    title: "Sintel",
    year: 2010,
    durationLabel: "14:48",
    license: "CC BY 3.0 (Blender Foundation)",
    url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
  },
  {
    id: "tears-of-steel",
    title: "Tears of Steel",
    year: 2012,
    durationLabel: "12:14",
    license: "CC BY 3.0 (Blender Foundation)",
    url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4",
  },
  {
    id: "elephants-dream",
    title: "Elephants Dream",
    year: 2006,
    durationLabel: "10:53",
    license: "CC BY 2.5 (Blender Foundation)",
    url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4",
  },
];

interface DestroyableHls {
  destroy(): void;
}

/**
 * Direct video (.mp4/.webm/.mov/.ogv) and HLS (.m3u8) adapter using the native
 * HTML5 video element with dynamic hls.js fallback for browsers without native HLS.
 */
export class DirectUrlAdapter implements MediaAdapter {
  readonly id = "direct-url";
  private url: string;
  private videoEl: HTMLVideoElement | null = null;
  private hlsInstance: DestroyableHls | null = null;
  private subtitleUrl: string | null = null;
  private listeners = new Set<(event: PlayerEvent) => void>();
  private cleanupEvents: Array<() => void> = [];

  constructor(url = "") {
    this.url = url.trim();
  }

  canHandle(input: string | File): boolean {
    if (typeof input !== "string") return false;
    return isDirectVideoUrl(input);
  }

  getUrl(): string {
    return this.url;
  }

  private emit(type: PlayerEvent["type"], errorMessage?: string): void {
    const event: PlayerEvent = {
      type,
      currentTime: this.getCurrentTime(),
      duration: this.getDuration(),
      playbackRate: this.videoEl?.playbackRate ?? 1.0,
      errorMessage,
    };
    for (const cb of this.listeners) {
      cb(event);
    }
  }

  async mount(container: HTMLElement): Promise<void> {
    if (!this.url || !/^https?:\/\//i.test(this.url)) {
      throw new Error("URL video langsung atau HLS (.m3u8) harus berawalan http:// atau https://.");
    }

    this.cleanupDomEvents();
    container.innerHTML = "";

    const video = document.createElement("video");
    video.className = "w-full h-full object-contain bg-black";
    video.controls = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.crossOrigin = "anonymous";
    container.appendChild(video);
    this.videoEl = video;

    const bind = (eventName: string, handler: () => void) => {
      video.addEventListener(eventName, handler);
      this.cleanupEvents.push(() => video.removeEventListener(eventName, handler));
    };

    bind("loadedmetadata", () => {
      this.emit("ready");
      this.emit("durationchange");
    });
    bind("play", () => this.emit("play"));
    bind("playing", () => this.emit("playing"));
    bind("pause", () => this.emit("pause"));
    bind("seeked", () => this.emit("seeked"));
    bind("waiting", () => this.emit("buffering"));
    bind("ended", () => this.emit("ended"));
    bind("ratechange", () => this.emit("ratechange"));
    bind("error", () => {
      this.emit(
        "error",
        "Gagal memutar tautan video. Pastikan URL bisa diakses publik dan mengizinkan CORS."
      );
    });

    if (isHlsUrl(this.url) && !video.canPlayType("application/vnd.apple.mpegurl")) {
      const hlsModule = await import("hls.js");
      const HlsCtor = hlsModule.default;
      if (HlsCtor.isSupported()) {
        const hls = new HlsCtor({ enableWorker: true });
        this.hlsInstance = hls;
        hls.on(HlsCtor.Events.ERROR, (_evt, data) => {
          if (data.fatal) {
            this.emit(
              "error",
              "Stream HLS gagal dimuat. Periksa ketersediaan URL .m3u8 atau izin CORS server."
            );
          }
        });
        hls.loadSource(this.url);
        hls.attachMedia(video);
      } else {
        this.emit("error", "Browser ini tidak mendukung pemutaran HLS (.m3u8).");
      }
    } else {
      video.src = this.url;
      video.load();
    }
  }

  async play(): Promise<void> {
    if (!this.videoEl) return;
    try {
      await this.videoEl.play();
    } catch {
      this.emit("error", "Browser menahan autoplay. Tekan tombol Putar sekali untuk memulai.");
    }
  }

  async pause(): Promise<void> {
    this.videoEl?.pause();
  }

  async seek(seconds: number): Promise<void> {
    if (!this.videoEl) return;
    this.videoEl.currentTime = Math.max(0, seconds);
  }

  setPlaybackRate(rate: number): void {
    if (!this.videoEl) return;
    this.videoEl.playbackRate = Math.max(0.5, Math.min(2.0, rate));
  }

  getCurrentTime(): number {
    return this.videoEl?.currentTime ?? 0;
  }

  getDuration(): number {
    const dur = this.videoEl?.duration ?? 0;
    return Number.isFinite(dur) ? dur : 0;
  }

  setMuted(muted: boolean): void {
    if (this.videoEl) {
      this.videoEl.muted = muted;
    }
  }

  setVolume(volume: number): void {
    if (this.videoEl) {
      this.videoEl.volume = Math.max(0, Math.min(1, volume));
    }
  }

  setSubtitleTrack(vttContent: string | null, label = "Subtitle"): void {
    if (!this.videoEl) return;
    this.videoEl.querySelectorAll("track[data-syncroom]").forEach((node) => node.remove());

    if (this.subtitleUrl) {
      URL.revokeObjectURL(this.subtitleUrl);
      this.subtitleUrl = null;
    }
    if (!vttContent) return;

    const blob = new Blob([vttContent], { type: "text/vtt;charset=utf-8" });
    this.subtitleUrl = URL.createObjectURL(blob);

    const track = document.createElement("track");
    track.setAttribute("data-syncroom", "true");
    track.kind = "subtitles";
    track.label = label;
    track.srclang = "id";
    track.src = this.subtitleUrl;
    track.default = true;
    this.videoEl.appendChild(track);

    if (this.videoEl.textTracks.length > 0) {
      const textTrack = this.videoEl.textTracks[this.videoEl.textTracks.length - 1];
      if (textTrack) textTrack.mode = "showing";
    }
  }

  onStateChange(cb: (event: PlayerEvent) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private cleanupDomEvents(): void {
    for (const off of this.cleanupEvents) off();
    this.cleanupEvents = [];
  }

  destroy(): void {
    this.cleanupDomEvents();
    this.hlsInstance?.destroy();
    this.hlsInstance = null;
    if (this.subtitleUrl) {
      URL.revokeObjectURL(this.subtitleUrl);
      this.subtitleUrl = null;
    }
    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.removeAttribute("src");
      this.videoEl.load();
      this.videoEl = null;
    }
    this.listeners.clear();
  }
}
