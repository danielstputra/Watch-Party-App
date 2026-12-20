import type { MediaAdapter, PlayerEvent } from "./types.js";

const VIMEO_PATTERNS = [
  /(?:vimeo\.com\/(?:video\/)?)(\d{6,12})/,
  /(?:player\.vimeo\.com\/video\/)(\d{6,12})/,
];

export function extractVimeoVideoId(input: string): string | null {
  const trimmed = input.trim();
  for (const pattern of VIMEO_PATTERNS) {
    const match = trimmed.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

interface VimeoPostMessage {
  event?: string;
  method?: string;
  value?: number;
  data?: {
    seconds?: number;
    duration?: number;
    playbackRate?: number;
  };
}

/**
 * Vimeo iframe adapter using the standard Vimeo postMessage Player API
 * without external script injection.
 */
export class VimeoAdapter implements MediaAdapter {
  readonly id = "vimeo";
  private videoId: string;
  private iframe: HTMLIFrameElement | null = null;
  private listeners = new Set<(event: PlayerEvent) => void>();
  private cachedTimeSec = 0;
  private cachedDurationSec = 0;
  private cachedRate = 1.0;
  private messageHandler: ((event: MessageEvent) => void) | null = null;

  constructor(urlOrId = "") {
    this.videoId = extractVimeoVideoId(urlOrId) ?? (/^\d{6,12}$/.test(urlOrId.trim()) ? urlOrId.trim() : "");
  }

  canHandle(input: string | File): boolean {
    if (typeof input !== "string") return false;
    return extractVimeoVideoId(input) !== null;
  }

  getVideoId(): string {
    return this.videoId;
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

  private postCommand(method: string, value?: number | boolean | string): void {
    const win = this.iframe?.contentWindow;
    if (!win) return;
    const payload = value !== undefined ? { method, value } : { method };
    win.postMessage(JSON.stringify(payload), "https://player.vimeo.com");
  }

  async mount(container: HTMLElement): Promise<void> {
    if (!this.videoId) {
      throw new Error("Tautan atau ID video Vimeo tidak valid.");
    }
    container.innerHTML = "";

    const iframe = document.createElement("iframe");
    iframe.className = "w-full h-full border-0";
    iframe.src = `https://player.vimeo.com/video/${this.videoId}?api=1&player_id=syncroom-vimeo&title=0&byline=0&portrait=0`;
    iframe.allow = "autoplay; fullscreen; picture-in-picture";
    iframe.allowFullscreen = true;
    iframe.title = `Vimeo video ${this.videoId}`;
    container.appendChild(iframe);
    this.iframe = iframe;

    this.messageHandler = (event: MessageEvent) => {
      if (event.origin !== "https://player.vimeo.com") return;
      let parsed: VimeoPostMessage;
      try {
        parsed = typeof event.data === "string" ? (JSON.parse(event.data) as VimeoPostMessage) : (event.data as VimeoPostMessage);
      } catch {
        return;
      }

      if (parsed.event === "ready") {
        this.postCommand("addEventListener", "play");
        this.postCommand("addEventListener", "pause");
        this.postCommand("addEventListener", "seeked");
        this.postCommand("addEventListener", "timeupdate");
        this.postCommand("addEventListener", "bufferstart");
        this.postCommand("addEventListener", "bufferend");
        this.postCommand("addEventListener", "ended");
        this.postCommand("getDuration");
        this.emit("ready");
      } else if (parsed.event === "play") {
        this.emit("play");
        this.emit("playing");
      } else if (parsed.event === "pause") {
        this.emit("pause");
      } else if (parsed.event === "seeked") {
        if (typeof parsed.data?.seconds === "number") this.cachedTimeSec = parsed.data.seconds;
        this.emit("seeked");
      } else if (parsed.event === "timeupdate") {
        if (typeof parsed.data?.seconds === "number") this.cachedTimeSec = parsed.data.seconds;
        if (typeof parsed.data?.duration === "number") this.cachedDurationSec = parsed.data.duration;
      } else if (parsed.event === "bufferstart") {
        this.emit("buffering");
      } else if (parsed.event === "bufferend") {
        this.emit("playing");
      } else if (parsed.event === "ended") {
        this.emit("ended");
      } else if (parsed.method === "getDuration" && typeof parsed.value === "number") {
        this.cachedDurationSec = parsed.value;
        this.emit("durationchange");
      }
    };

    window.addEventListener("message", this.messageHandler);
  }

  async play(): Promise<void> {
    this.postCommand("play");
  }

  async pause(): Promise<void> {
    this.postCommand("pause");
  }

  async seek(seconds: number): Promise<void> {
    const clamped = Math.max(0, seconds);
    this.cachedTimeSec = clamped;
    this.postCommand("setCurrentTime", clamped);
  }

  setPlaybackRate(rate: number): void {
    const clamped = Math.max(0.5, Math.min(2.0, rate));
    this.cachedRate = clamped;
    this.postCommand("setPlaybackRate", clamped);
  }

  getCurrentTime(): number {
    return this.cachedTimeSec;
  }

  getDuration(): number {
    return this.cachedDurationSec;
  }

  setMuted(muted: boolean): void {
    this.postCommand("setMuted", muted);
  }

  setVolume(volume: number): void {
    this.postCommand("setVolume", Math.max(0, Math.min(1, volume)));
  }

  setSubtitleTrack(_vttContent: string | null, _label?: string): void {
    // Vimeo handles native captions inside its iframe player.
  }

  onStateChange(cb: (event: PlayerEvent) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  destroy(): void {
    if (this.messageHandler) {
      window.removeEventListener("message", this.messageHandler);
      this.messageHandler = null;
    }
    this.iframe?.remove();
    this.iframe = null;
    this.listeners.clear();
  }
}
