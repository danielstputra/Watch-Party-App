import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Button, Modal } from "@syncroom/ui";
import { getShareBaseUrl } from "../lib/api.js";
import {
  copyTextSafely,
  downloadDataUrl,
  renderQrShareCardDataUrl,
  shareRoomToPlatform,
  type ShareMode,
  type SharePlatform,
} from "../lib/share.js";

export interface ShareModalProps {
  open: boolean;
  onClose: () => void;
  roomId: string;
  hasPin: boolean;
}

const MODE_OPTIONS: Array<{ id: ShareMode; label: string }> = [
  { id: "url", label: "Tautan URL" },
  { id: "id", label: "ID Room" },
  { id: "qr", label: "Gambar QR" },
];

export function ShareModal({ open, onClose, roomId, hasPin }: ShareModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [shareMode, setShareMode] = useState<ShareMode>("url");
  const [copiedTarget, setCopiedTarget] = useState<"url" | "id" | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [sharingPlatform, setSharingPlatform] = useState<SharePlatform | null>(null);

  const shareUrl = `${getShareBaseUrl()}/room/${roomId}`;

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    setFeedback(null);
    void QRCode.toCanvas(canvasRef.current, shareUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: "#0E0F12",
        light: "#FFFFFF",
      },
    });
  }, [open, shareUrl]);

  const buildCardDataUrl = (): string | null => {
    if (!canvasRef.current) return null;
    return renderQrShareCardDataUrl({
      qrCanvas: canvasRef.current,
      roomId,
      shareUrl,
      hasPin,
    });
  };

  const handleCopy = async (target: "url" | "id") => {
    const ok = await copyTextSafely(target === "url" ? shareUrl : roomId);
    if (ok) {
      setCopiedTarget(target);
      setFeedback(target === "url" ? "Tautan ruang disalin." : "ID Room disalin.");
      window.setTimeout(() => setCopiedTarget(null), 2000);
    } else {
      setFeedback("Gagal menyalin otomatis.");
    }
  };

  const handleDownloadQr = () => {
    const cardUrl = buildCardDataUrl();
    if (!cardUrl) {
      setFeedback("QR Code belum siap. Coba lagi sebentar.");
      return;
    }
    downloadDataUrl(cardUrl, `ldr-room-${roomId}.png`);
    setFeedback("Gambar kartu QR berhasil diunduh.");
  };

  const handlePlatformShare = async (platform: SharePlatform) => {
    setSharingPlatform(platform);
    setFeedback(null);
    try {
      const qrCardDataUrl = shareMode === "qr" ? buildCardDataUrl() : null;
      const result = await shareRoomToPlatform({
        platform,
        mode: shareMode,
        roomId,
        shareUrl,
        hasPin,
        qrCardDataUrl,
      });
      setFeedback(result.feedback);
    } finally {
      setSharingPlatform(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Bagikan Ruang Nonton"
      description={
        hasPin
          ? "Ruang ini memakai PIN. Berikan PIN ke teman setelah mereka bergabung."
          : "Bagikan tautan, ID Room, atau gambar QR langsung ke WhatsApp, Instagram, Facebook, atau aplikasi lainnya."
      }
    >
      <div className="flex flex-col items-center gap-3.5">
        <div className="p-2 rounded-xl bg-white border border-[var(--border)]">
          <canvas
            ref={canvasRef}
            width={240}
            height={240}
            className="w-[168px] h-[168px] block"
            aria-label={`QR Code ruang ${roomId}`}
          />
        </div>

        <div className="w-full space-y-2">
          <div className="flex gap-2">
            <input
              id="share-room-url"
              type="text"
              readOnly
              value={shareUrl}
              aria-label="Tautan ruang"
              className="sr-input flex-1 px-3 text-xs sm:text-sm font-mono-time min-w-0"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button variant="primary" size="sm" onClick={() => void handleCopy("url")}>
              {copiedTarget === "url" ? "Disalin" : "Salin"}
            </Button>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-1.5">
            <div className="min-w-0">
              <span className="text-[11px] text-[var(--text-secondary)] block">ID Room</span>
              <span className="font-mono-time text-sm font-semibold text-[var(--text-primary)]">
                {roomId}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button variant="secondary" size="sm" onClick={() => void handleCopy("id")}>
                {copiedTarget === "id" ? "Disalin" : "Salin ID"}
              </Button>
              <Button variant="secondary" size="sm" onClick={handleDownloadQr}>
                Unduh QR
              </Button>
            </div>
          </div>
        </div>

        <div className="w-full pt-2 border-t border-[var(--border)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Format yang dibagikan
            </span>
            <div
              role="radiogroup"
              aria-label="Pilih format yang dibagikan"
              className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-0.5"
            >
              {MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={shareMode === opt.id}
                  onClick={() => setShareMode(opt.id)}
                  className={`sr-focus min-h-8 px-2.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                    shareMode === opt.id
                      ? "bg-[var(--accent-primary)] text-[var(--accent-fg)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={sharingPlatform !== null}
              onClick={() => void handlePlatformShare("whatsapp")}
              className="sr-focus min-h-11 rounded-lg border border-[#25D366]/40 bg-[#25D366]/15 hover:bg-[#25D366]/25 text-[#4ADE80] text-xs font-semibold flex flex-col items-center justify-center gap-0.5 px-2 transition-colors cursor-pointer"
            >
              <span>WhatsApp</span>
            </button>

            <button
              type="button"
              disabled={sharingPlatform !== null}
              onClick={() => void handlePlatformShare("instagram")}
              className="sr-focus min-h-11 rounded-lg border border-[#E1306C]/40 bg-[#E1306C]/15 hover:bg-[#E1306C]/25 text-[#F472B6] text-xs font-semibold flex flex-col items-center justify-center gap-0.5 px-2 transition-colors cursor-pointer"
            >
              <span>Instagram</span>
            </button>

            <button
              type="button"
              disabled={sharingPlatform !== null}
              onClick={() => void handlePlatformShare("facebook")}
              className="sr-focus min-h-11 rounded-lg border border-[#1877F2]/40 bg-[#1877F2]/15 hover:bg-[#1877F2]/25 text-[#60A5FA] text-xs font-semibold flex flex-col items-center justify-center gap-0.5 px-2 transition-colors cursor-pointer"
            >
              <span>Facebook</span>
            </button>

            <button
              type="button"
              disabled={sharingPlatform !== null}
              onClick={() => void handlePlatformShare("telegram")}
              className="sr-focus min-h-11 rounded-lg border border-[#26A5E4]/40 bg-[#26A5E4]/15 hover:bg-[#26A5E4]/25 text-[#38BDF8] text-xs font-semibold flex flex-col items-center justify-center gap-0.5 px-2 transition-colors cursor-pointer"
            >
              <span>Telegram</span>
            </button>

            <button
              type="button"
              disabled={sharingPlatform !== null}
              onClick={() => void handlePlatformShare("x")}
              className="sr-focus min-h-11 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] text-xs font-semibold flex flex-col items-center justify-center gap-0.5 px-2 transition-colors cursor-pointer"
            >
              <span>X / Twitter</span>
            </button>

            <button
              type="button"
              disabled={sharingPlatform !== null}
              onClick={() => void handlePlatformShare("more")}
              className="sr-focus min-h-11 rounded-lg border border-[var(--accent-primary)]/50 bg-[var(--accent-soft)] hover:bg-[var(--accent-primary)]/25 text-[var(--accent-primary)] text-xs font-semibold flex flex-col items-center justify-center gap-0.5 px-2 transition-colors cursor-pointer"
            >
              <span>Lainnya...</span>
            </button>
          </div>

          {feedback && (
            <p
              role="status"
              className="text-center text-[11px] text-[var(--text-secondary)] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-md px-2.5 py-1.5"
            >
              {feedback}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}
