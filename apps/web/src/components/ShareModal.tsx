import React, { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Button, Modal } from "@syncroom/ui";
import { getShareBaseUrl } from "../lib/api.js";

export interface ShareModalProps {
  open: boolean;
  onClose: () => void;
  roomId: string;
  hasPin: boolean;
}

export function ShareModal({ open, onClose, roomId, hasPin }: ShareModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [copied, setCopied] = useState(false);

  const shareUrl = `${getShareBaseUrl()}/room/${roomId}`;

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    void QRCode.toCanvas(canvasRef.current, shareUrl, {
      width: 200,
      margin: 2,
      color: {
        dark: "#0E0F12",
        light: "#FFFFFF",
      },
    });
  }, [open, shareUrl]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Bagikan Ruang Nonton"
      description={
        hasPin
          ? "Ruang ini memakai PIN. Berikan kode PIN kepada teman setelah mereka memindai tautan."
          : "Siapa pun yang membuka tautan atau memindai QR Code ini dapat langsung bergabung."
      }
    >
      <div className="flex flex-col items-center gap-4">
        <div className="p-2 rounded-xl bg-white border border-[var(--border)]">
          <canvas ref={canvasRef} width={200} height={200} aria-label={`QR Code ruang ${roomId}`} />
        </div>

        <div className="w-full space-y-2">
          <label htmlFor="share-room-url" className="text-xs font-medium text-[var(--text-secondary)]">
            Tautan ruang
          </label>
          <div className="flex gap-2">
            <input
              id="share-room-url"
              type="text"
              readOnly
              value={shareUrl}
              className="sr-input flex-1 px-3 text-sm font-mono-time min-w-0"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button variant="primary" size="sm" onClick={handleCopy}>
              {copied ? "Disalin" : "Salin"}
            </Button>
          </div>
        </div>

        <div className="w-full flex items-center justify-between pt-2 border-t border-[var(--border)] text-sm">
          <span className="text-[var(--text-secondary)]">Kode ruang</span>
          <span className="font-mono-time font-medium text-[var(--text-primary)]">{roomId}</span>
        </div>
      </div>
    </Modal>
  );
}
