import {
  VisualSafetyTracker,
  analyzeTextSafety,
  analyzeVisualFrameSafety,
  type ContentSafetyAlert,
} from "./content-safety.js";
import { findSensitiveBoxes, type OcrWord, type RedactionBox } from "./privacy-patterns.js";

const SCAN_INTERVAL_MS = 900;
const VISUAL_SCAN_INTERVAL_MS = 800;
const OCR_SCALE = 0.75;
const SAFETY_WIDTH = 96;
const SAFETY_HEIGHT = 54;

interface TesseractWordLike {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

interface TesseractLineLike {
  words?: TesseractWordLike[];
}

interface TesseractParagraphLike {
  lines?: TesseractLineLike[];
}

interface TesseractBlockLike {
  paragraphs?: TesseractParagraphLike[];
}

interface TesseractDataLike {
  text?: string;
  words?: TesseractWordLike[];
  blocks?: TesseractBlockLike[];
}

interface TesseractWorkerLike {
  recognize(
    image: HTMLCanvasElement,
    options?: Record<string, unknown>,
    output?: { blocks?: boolean; text?: boolean }
  ): Promise<{
    data: TesseractDataLike;
  }>;
  terminate(): Promise<unknown>;
}

/**
 * Tesseract.js v6/v7 omits top-level `data.words` and returns word boxes nested
 * under `data.blocks[].paragraphs[].lines[].words[]` when `{ blocks: true }` is requested.
 */
function extractTesseractWords(data: TesseractDataLike): TesseractWordLike[] {
  if (Array.isArray(data.words) && data.words.length > 0) {
    return data.words;
  }
  const words: TesseractWordLike[] = [];
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        for (const word of line.words ?? []) {
          if (word.text && word.bbox) {
            words.push(word);
          }
        }
      }
    }
  }
  return words;
}

export type OcrPipelineState = "idle" | "loading" | "active" | "error";

export interface OcrStatus {
  state: OcrPipelineState;
  wordCount: number;
  redactedCount: number;
  errorMessage: string | null;
}

export interface PrivacyPipelineOptions {
  enablePrivacyBlur: boolean;
  enableContentSafety: boolean;
  onStatusChange?: (status: OcrStatus) => void;
  onSafetyAlert?: (alert: ContentSafetyAlert) => void;
}

/**
 * Local-only OCR privacy redaction + illegal/NSFW content safety pipeline for
 * WebRTC screen sharing. Lazy-loads tesseract.js on demand so non-OCR sessions
 * incur zero bundle cost. Visual safety analysis runs offline on a tiny 96x54
 * canvas with dual YCbCr+HSV skin-tone + spatial + texture variance gating.
 */
export class PrivacyBlurPipeline {
  private readonly rawStream: MediaStream;
  private readonly videoEl: HTMLVideoElement;
  private readonly outputCanvas: HTMLCanvasElement;
  private readonly scanCanvas: HTMLCanvasElement;
  private readonly safetyCanvas: HTMLCanvasElement;
  private readonly enablePrivacyBlur: boolean;
  private readonly enableContentSafety: boolean;
  private readonly onStatusChange?: (status: OcrStatus) => void;
  private readonly onSafetyAlert?: (alert: ContentSafetyAlert) => void;
  private readonly visualTracker = new VisualSafetyTracker(3);

  private outputStream: MediaStream | null = null;
  private worker: TesseractWorkerLike | null = null;
  private boxes: RedactionBox[] = [];
  private activeBlockAlert: ContentSafetyAlert | null = null;
  private overrideCooldownUntil = 0;
  private rafId: number | null = null;
  private scanTimer: number | null = null;
  private visualTimer: number | null = null;
  private scanning = false;
  private stopped = false;

  constructor(rawStream: MediaStream, options: PrivacyPipelineOptions) {
    this.rawStream = rawStream;
    this.enablePrivacyBlur = options.enablePrivacyBlur;
    this.enableContentSafety = options.enableContentSafety;
    this.onStatusChange = options.onStatusChange;
    this.onSafetyAlert = options.onSafetyAlert;

    this.videoEl = document.createElement("video");
    this.videoEl.muted = true;
    this.videoEl.playsInline = true;
    this.videoEl.srcObject = rawStream;

    this.outputCanvas = document.createElement("canvas");
    this.scanCanvas = document.createElement("canvas");
    this.safetyCanvas = document.createElement("canvas");
    this.safetyCanvas.width = SAFETY_WIDTH;
    this.safetyCanvas.height = SAFETY_HEIGHT;
  }

  private emitStatus(status: OcrStatus): void {
    this.onStatusChange?.(status);
  }

  private triggerSafetyBlock(alert: ContentSafetyAlert): void {
    if (this.stopped) return;
    if (Date.now() < this.overrideCooldownUntil && alert.allowOverride) return;
    if (this.activeBlockAlert && this.activeBlockAlert.category === alert.category) return;
    this.activeBlockAlert = alert;
    this.onSafetyAlert?.(alert);
  }

  clearSafetyBlock(withCooldownMs = 0): void {
    this.activeBlockAlert = null;
    this.visualTracker.reset();
    this.overrideCooldownUntil = withCooldownMs > 0 ? Date.now() + withCooldownMs : 0;
  }

  private syncCanvasDimensions(): void {
    const width = Math.max(320, this.videoEl.videoWidth || 1280);
    const height = Math.max(180, this.videoEl.videoHeight || 720);
    if (this.outputCanvas.width !== width || this.outputCanvas.height !== height) {
      this.outputCanvas.width = width;
      this.outputCanvas.height = height;
      this.scanCanvas.width = Math.max(320, Math.round(width * OCR_SCALE));
      this.scanCanvas.height = Math.max(180, Math.round(height * OCR_SCALE));
    }
  }

  async start(): Promise<MediaStream> {
    this.stopped = false;
    await this.videoEl.play();
    this.syncCanvasDimensions();
    this.videoEl.addEventListener("loadedmetadata", () => this.syncCanvasDimensions());

    this.renderLoop();

    if (this.enableContentSafety) {
      this.visualTimer = window.setInterval(() => {
        this.scanVisualSafety();
      }, VISUAL_SCAN_INTERVAL_MS);
    }

    if (this.enablePrivacyBlur || this.enableContentSafety) {
      void this.initOcrWorker();
    }

    const canvasStream = this.outputCanvas.captureStream(24);
    // Preserve original audio tracks from display capture
    for (const audioTrack of this.rawStream.getAudioTracks()) {
      canvasStream.addTrack(audioTrack);
    }
    this.outputStream = canvasStream;
    return canvasStream;
  }

  private scanVisualSafety(): void {
    if (this.stopped || !this.enableContentSafety) return;
    if (this.videoEl.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    const sctx = this.safetyCanvas.getContext("2d", { willReadFrequently: true });
    if (!sctx) return;

    try {
      sctx.drawImage(this.videoEl, 0, 0, SAFETY_WIDTH, SAFETY_HEIGHT);
      const imageData = sctx.getImageData(0, 0, SAFETY_WIDTH, SAFETY_HEIGHT);
      const metrics = analyzeVisualFrameSafety(imageData);
      const alert = this.visualTracker.push(metrics);
      if (alert) {
        this.triggerSafetyBlock(alert);
      }
    } catch {
      // Ignore transient canvas read errors
    }
  }

  private async initOcrWorker(): Promise<void> {
    this.emitStatus({
      state: "loading",
      wordCount: 0,
      redactedCount: 0,
      errorMessage: null,
    });
    try {
      const tesseract = await import("tesseract.js");
      if (this.stopped) return;
      const created = (await tesseract.createWorker("eng")) as unknown as TesseractWorkerLike;
      if (this.stopped) {
        await created.terminate();
        return;
      }
      this.worker = created;
      this.emitStatus({
        state: "active",
        wordCount: 0,
        redactedCount: 0,
        errorMessage: null,
      });
      this.scanTimer = window.setInterval(() => {
        void this.scanFrame();
      }, SCAN_INTERVAL_MS);
      void this.scanFrame();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal memuat engine OCR.";
      this.emitStatus({
        state: "error",
        wordCount: 0,
        redactedCount: 0,
        errorMessage: msg,
      });
    }
  }

  private async scanFrame(): Promise<void> {
    if (this.stopped || !this.worker || this.scanning) return;
    if (this.videoEl.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;

    this.scanning = true;
    try {
      this.syncCanvasDimensions();
      const sctx = this.scanCanvas.getContext("2d");
      if (!sctx) return;
      sctx.drawImage(this.videoEl, 0, 0, this.scanCanvas.width, this.scanCanvas.height);

      const result = await this.worker.recognize(this.scanCanvas, undefined, {
        blocks: true,
        text: true,
      });
      if (this.stopped) return;

      const scaleX = this.outputCanvas.width / this.scanCanvas.width;
      const scaleY = this.outputCanvas.height / this.scanCanvas.height;

      const rawWords = extractTesseractWords(result.data);
      const mappedWords: OcrWord[] = rawWords.map((w) => ({
        text: w.text,
        bbox: {
          x0: w.bbox.x0 * scaleX,
          y0: w.bbox.y0 * scaleY,
          x1: w.bbox.x1 * scaleX,
          y1: w.bbox.y1 * scaleY,
        },
      }));

      if (this.enablePrivacyBlur) {
        this.boxes = findSensitiveBoxes(mappedWords, 10);
      } else {
        this.boxes = [];
      }

      if (this.enableContentSafety) {
        const joinedText = [result.data.text ?? "", rawWords.map((w) => w.text).join(" ")]
          .filter(Boolean)
          .join("\n");
        const safetyAlert = analyzeTextSafety(joinedText, "ocr");
        if (safetyAlert) {
          this.triggerSafetyBlock(safetyAlert);
        }
      }

      this.emitStatus({
        state: "active",
        wordCount: mappedWords.length,
        redactedCount: this.boxes.length,
        errorMessage: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal memindai frame.";
      this.emitStatus({
        state: "error",
        wordCount: 0,
        redactedCount: this.boxes.length,
        errorMessage: msg,
      });
    } finally {
      this.scanning = false;
    }
  }

  private renderBlockedSlate(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.fillStyle = "#090B10";
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = "rgba(248, 113, 113, 0.55)";
    ctx.lineWidth = Math.max(2, Math.round(height * 0.006));
    const pad = Math.round(Math.min(width, height) * 0.08);
    ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);

    ctx.fillStyle = "#F87171";
    ctx.font = `700 ${Math.max(18, Math.round(height * 0.048))}px Inter, system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Layar Diblokir Otomatis", width / 2, height / 2 - height * 0.04);

    ctx.fillStyle = "#E5E7EB";
    ctx.font = `400 ${Math.max(13, Math.round(height * 0.028))}px Inter, system-ui, sans-serif`;
    ctx.fillText(
      "Pelindung Konten mendeteksi konten ilegal / tidak pantas.",
      width / 2,
      height / 2 + height * 0.03
    );
  }

  private renderLoop = (): void => {
    if (this.stopped) return;
    const ctx = this.outputCanvas.getContext("2d");
    if (ctx && this.videoEl.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      const { width, height } = this.outputCanvas;
      ctx.save();
      if (this.activeBlockAlert) {
        // Hard blackout slate on outgoing WebRTC stream so no illegal frame leaves host
        this.renderBlockedSlate(ctx, width, height);
      } else {
        ctx.filter = "none";
        ctx.drawImage(this.videoEl, 0, 0, width, height);

        // Blur only the detected sensitive text regions
        for (const box of this.boxes) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(box.x, box.y, box.width, box.height);
          ctx.clip();
          ctx.filter = "blur(18px)";
          ctx.drawImage(this.videoEl, 0, 0, width, height);
          ctx.filter = "none";
          ctx.fillStyle = "rgba(15, 17, 21, 0.85)";
          ctx.fillRect(box.x, box.y, box.width, box.height);
          ctx.restore();
        }
      }
      ctx.restore();
    }
    this.rafId = window.requestAnimationFrame(this.renderLoop);
  };

  getActiveBoxCount(): number {
    return this.boxes.length;
  }

  stop(): void {
    this.stopped = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.scanTimer !== null) {
      window.clearInterval(this.scanTimer);
      this.scanTimer = null;
    }
    if (this.visualTimer !== null) {
      window.clearInterval(this.visualTimer);
      this.visualTimer = null;
    }
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      void w.terminate().catch(() => undefined);
    }
    this.rawStream.getTracks().forEach((track) => track.stop());
    if (this.outputStream) {
      this.outputStream.getTracks().forEach((track) => track.stop());
      this.outputStream = null;
    }
    this.videoEl.srcObject = null;
    this.boxes = [];
    this.activeBlockAlert = null;
    this.visualTracker.reset();
    this.emitStatus({
      state: "idle",
      wordCount: 0,
      redactedCount: 0,
      errorMessage: null,
    });
  }
}
