import { useEffect, useRef, useState } from "react";
import { Button, Modal } from "@syncroom/ui";

export interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (value: string) => void;
}

interface DetectedBarcode {
  rawValue: string;
}

interface BarcodeDetectorInstance {
  detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
}

interface BarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): BarcodeDetectorInstance;
}

function getBarcodeDetectorCtor(): BarcodeDetectorConstructor | null {
  if (typeof window === "undefined") return null;
  const maybe = (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor })
    .BarcodeDetector;
  return typeof maybe === "function" ? maybe : null;
}

/**
 * Lightweight camera QR scanner using native getUserMedia + BarcodeDetector API.
 * Gracefully explains when camera permission is denied or BarcodeDetector is unavailable.
 */
export function QrScannerModal({ open, onClose, onDetected }: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("Membuka kamera belakang...");

  useEffect(() => {
    if (!open) return;

    let stopped = false;
    let stream: MediaStream | null = null;
    let rafTimer: number | null = null;

    const cleanup = () => {
      stopped = true;
      if (rafTimer !== null) {
        window.clearTimeout(rafTimer);
        rafTimer = null;
      }
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
        stream = null;
      }
    };

    const start = async () => {
      setError(null);
      setStatus("Membuka kamera belakang...");

      const DetectorCtor = getBarcodeDetectorCtor();
      if (!DetectorCtor) {
        setError(
          "Pemindai QR otomatis belum didukung di WebView/browser ini. Gunakan aplikasi Kamera bawaan HP atau tempel kode ruang secara manual."
        );
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          "Akses kamera tidak tersedia pada koneksi ini (memerlukan HTTPS) atau perangkat belum mendukung."
        );
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
      } catch {
        if (!stopped) {
          setError(
            "Izin kamera ditolak. Aktifkan izin kamera untuk SyncRoom di pengaturan perangkat lalu coba lagi."
          );
        }
        return;
      }

      if (stopped) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        setError("Gagal memulai pratinjau kamera.");
        return;
      }

      setStatus("Arahkan kamera ke QR Code ruang di layar host.");
      const detector = new DetectorCtor({ formats: ["qr_code"] });

      const scanLoop = async () => {
        if (stopped || !videoRef.current) return;
        if (videoRef.current.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) {
          try {
            const barcodes = await detector.detect(videoRef.current);
            const first = barcodes[0]?.rawValue?.trim();
            if (first) {
              cleanup();
              onDetected(first);
              return;
            }
          } catch {
            // Continue polling on transient frame decode error
          }
        }
        rafTimer = window.setTimeout(() => void scanLoop(), 250);
      };

      void scanLoop();
    };

    void start();
    return cleanup;
  }, [open, onDetected]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Scan QR Code Ruang"
      description="Pindai QR Code yang tampil di layar host untuk langsung mengisi tautan ruang."
    >
      <div className="space-y-4">
        <div className="relative w-full aspect-square max-w-[300px] mx-auto rounded-[10px] overflow-hidden border border-[var(--border-subtle)] bg-black flex items-center justify-center">
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
          />
          {!error && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-8 rounded-[10px] border-2 border-[var(--accent-primary)]/80"
            />
          )}
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-[6px] border border-[var(--status-error-border)] bg-[var(--status-error-bg)] px-3.5 py-2.5 text-[13px] text-[var(--status-error)]"
          >
            {error}
          </div>
        ) : (
          <p className="text-center text-xs text-[var(--text-secondary)]">{status}</p>
        )}

        <Button variant="secondary" className="w-full" onClick={onClose}>
          Tutup
        </Button>
      </div>
    </Modal>
  );
}
