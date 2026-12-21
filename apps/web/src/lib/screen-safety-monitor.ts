import {
  VisualSafetyTracker,
  analyzeVisualFrameSafety,
  type ContentSafetyAlert,
} from "./content-safety.js";

const SCAN_WIDTH = 96;
const SCAN_HEIGHT = 54;
const SCAN_INTERVAL_MS = 850;

/**
 * Lightweight viewer-side visual content safety monitor for incoming WebRTC
 * screen shares. Runs entirely offline on a tiny 96x54 canvas so viewers are
 * protected even if the sharer disabled host-side protection.
 */
export class ScreenSafetyMonitor {
  private readonly canvas: HTMLCanvasElement;
  private readonly tracker = new VisualSafetyTracker(3);
  private readonly onAlert: (alert: ContentSafetyAlert) => void;
  private timer: number | null = null;
  private targetVideo: HTMLVideoElement | null = null;
  private overrideCooldownUntil = 0;

  constructor(onAlert: (alert: ContentSafetyAlert) => void) {
    this.onAlert = onAlert;
    this.canvas = document.createElement("canvas");
    this.canvas.width = SCAN_WIDTH;
    this.canvas.height = SCAN_HEIGHT;
  }

  start(videoEl: HTMLVideoElement): void {
    this.stop();
    this.targetVideo = videoEl;
    this.tracker.reset();
    this.timer = window.setInterval(() => this.scanOnce(), SCAN_INTERVAL_MS);
  }

  private scanOnce(): void {
    const video = this.targetVideo;
    if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    if (video.videoWidth === 0 || video.videoHeight === 0) return;

    const ctx = this.canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    try {
      ctx.drawImage(video, 0, 0, SCAN_WIDTH, SCAN_HEIGHT);
      const imageData = ctx.getImageData(0, 0, SCAN_WIDTH, SCAN_HEIGHT);
      const metrics = analyzeVisualFrameSafety(imageData);
      const alert = this.tracker.push(metrics);
      if (alert) {
        if (Date.now() < this.overrideCooldownUntil && alert.allowOverride) return;
        this.onAlert(alert);
      }
    } catch {
      // Cross-origin or transient frame read errors are safely ignored
    }
  }

  reset(cooldownMs = 0): void {
    this.tracker.reset();
    this.overrideCooldownUntil = cooldownMs > 0 ? Date.now() + cooldownMs : 0;
  }

  stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.targetVideo = null;
    this.tracker.reset();
  }
}
