import type { MediaAdapter, PlayerEvent } from "./types.js";

const FINGERPRINT_CHUNK_BYTES = 64 * 1024; // 64 KB head + 64 KB tail
export const DURATION_MISMATCH_SEC = 3;

export interface LocalFileFingerprint {
  fingerprint: string;
  fileSizeBytes: number;
  durationSec: number;
  codecWarning: string | null;
}

export function detectCodecWarning(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".mkv")) {
    return "File .mkv terdeteksi. Beberapa browser tidak mendukung audio AC3/DTS atau codec HEVC di dalam MKV. Jika suara tidak keluar, gunakan file MP4 atau WebM.";
  }
  if (lower.endsWith(".avi") || lower.endsWith(".wmv") || lower.endsWith(".flv")) {
    return "Format video ini mungkin tidak didukung penuh oleh browser. Gunakan MP4 (H.264/AAC) atau WebM untuk hasil terbaik.";
  }
  return null;
}

export function checkDurationMismatch(
  expectedDurationSec: number,
  localDurationSec: number
): boolean {
  if (expectedDurationSec <= 0 || localDurationSec <= 0) return false;
  return Math.abs(expectedDurationSec - localDurationSec) > DURATION_MISMATCH_SEC;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const hash = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 24);
  }
  // Fallback simple checksum for non-secure test contexts
  const bytes = new Uint8Array(buffer);
  let acc = 2166136261;
  for (let i = 0; i < bytes.length; i += 1) {
    acc ^= bytes[i] ?? 0;
    acc = Math.imul(acc, 16777619);
  }
  return (acc >>> 0).toString(16).padStart(8, "0");
}

/**
 * Generates a lightweight fingerprint using 64 KB head + 64 KB tail + file size.
 * The video file NEVER leaves the user's device.
 */
export async function computeLocalFileFingerprint(
  file: File,
  durationSec: number
): Promise<LocalFileFingerprint> {
  const headEnd = Math.min(file.size, FINGERPRINT_CHUNK_BYTES);
  const headBuf = await file.slice(0, headEnd).arrayBuffer();

  const tailStart = Math.max(0, file.size - FINGERPRINT_CHUNK_BYTES);
  const tailBuf = await file.slice(tailStart, file.size).arrayBuffer();

  const combined = new Uint8Array(headBuf.byteLength + tailBuf.byteLength + 16);
  combined.set(new Uint8Array(headBuf), 0);
  combined.set(new Uint8Array(tailBuf), headBuf.byteLength);

  const meta = new DataView(combined.buffer, headBuf.byteLength + tailBuf.byteLength, 16);
  meta.setFloat64(0, file.size, true);
  meta.setFloat64(8, Math.round(durationSec * 10) / 10, true);

  const digest = await sha256Hex(combined.buffer);
  return {
    fingerprint: `lf-${digest}`,
    fileSizeBytes: file.size,
    durationSec,
    codecWarning: detectCodecWarning(file.name),
  };
}

export class LocalFileAdapter implements MediaAdapter {
  readonly id = "local-file";
  private file: File | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private objectUrl: string | null = null;
  private subtitleUrl: string | null = null;
  private listeners = new Set<(event: PlayerEvent) => void>();
  private cleanupEvents: Array<() => void> = [];

  constructor(file: File | null = null) {
    this.file = file;
  }

  canHandle(input: string | File): boolean {
    if (typeof File !== "undefined" && input instanceof File) {
      return input.type.startsWith("video/") || /\.(mp4|webm|mov|mkv|ogg|ogv|m4v)$/i.test(input.name);
    }
    return false;
  }

  setFile(file: File): void {
    this.file = file;
    if (this.videoEl) {
      this.attachFileSource(this.videoEl, file);
    }
  }

  private attachFileSource(video: HTMLVideoElement, file: File): void {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.objectUrl = URL.createObjectURL(file);
    video.src = this.objectUrl;
    video.load();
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
        "Video lokal gagal diputar. Format codec mungkin tidak didukung oleh browser ini."
      );
    });

    if (this.file) {
      this.attachFileSource(video, this.file);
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
    const clamped = Math.max(0, seconds);
    this.videoEl.currentTime = clamped;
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

    const existingTracks = this.videoEl.querySelectorAll("track[data-syncroom]");
    existingTracks.forEach((node) => node.remove());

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

    // Activate track immediately when appended
    if (this.videoEl.textTracks.length > 0) {
      const textTrack = this.videoEl.textTracks[this.videoEl.textTracks.length - 1];
      if (textTrack) {
        textTrack.mode = "showing";
      }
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
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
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
