import { findSensitiveBoxes, type OcrWord, type RedactionBox } from "./privacy-patterns.js";

const SCAN_INTERVAL_MS = 900;
const OCR_SCALE = 0.75;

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

/**
 * Local-only OCR privacy redaction pipeline for WebRTC screen sharing.
 * Lazy-loads tesseract.js on demand so non-OCR sessions incur zero bundle cost.
 * Draws the source stream to a canvas, blurs only the bounding boxes of detected
 * sensitive data (phone numbers, emails, NIK, card numbers, passwords/OTPs),
 * and exposes the redacted canvas stream for peer transmission.
 */
export type OcrPipelineState = "idle" | "loading" | "active" | "error";

export interface OcrStatus {
  state: OcrPipelineState;
  wordCount: number;
  redactedCount: number;
  errorMessage: string | null;
}

export class PrivacyBlurPipeline {
  private readonly rawStream: MediaStream;
  private readonly videoEl: HTMLVideoElement;
  private readonly outputCanvas: HTMLCanvasElement;
  private readonly scanCanvas: HTMLCanvasElement;
  private readonly onStatusChange?: (status: OcrStatus) => void;
  private outputStream: MediaStream | null = null;
  private worker: TesseractWorkerLike | null = null;
  private boxes: RedactionBox[] = [];
  private rafId: number | null = null;
  private scanTimer: number | null = null;
  private scanning = false;
  private stopped = false;

  constructor(rawStream: MediaStream, onStatusChange?: (status: OcrStatus) => void) {
    this.rawStream = rawStream;
    this.onStatusChange = onStatusChange;
    this.videoEl = document.createElement("video");
    this.videoEl.muted = true;
    this.videoEl.playsInline = true;
    this.videoEl.srcObject = rawStream;

    this.outputCanvas = document.createElement("canvas");
    this.scanCanvas = document.createElement("canvas");
  }

  private emitStatus(status: OcrStatus): void {
    this.onStatusChange?.(status);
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
    void this.initOcrWorker();

    const canvasStream = this.outputCanvas.captureStream(24);
    // Preserve original audio tracks from display capture
    for (const audioTrack of this.rawStream.getAudioTracks()) {
      canvasStream.addTrack(audioTrack);
    }
    this.outputStream = canvasStream;
    return canvasStream;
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

      const mappedWords: OcrWord[] = extractTesseractWords(result.data).map((w) => ({
        text: w.text,
        bbox: {
          x0: w.bbox.x0 * scaleX,
          y0: w.bbox.y0 * scaleY,
          x1: w.bbox.x1 * scaleX,
          y1: w.bbox.y1 * scaleY,
        },
      }));

      this.boxes = findSensitiveBoxes(mappedWords, 10);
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

  private renderLoop = (): void => {
    if (this.stopped) return;
    const ctx = this.outputCanvas.getContext("2d");
    if (ctx && this.videoEl.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      const { width, height } = this.outputCanvas;
      ctx.save();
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
    this.emitStatus({
      state: "idle",
      wordCount: 0,
      redactedCount: 0,
      errorMessage: null,
    });
  }
}
