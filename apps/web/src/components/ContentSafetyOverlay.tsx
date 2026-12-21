import { CONTENT_CATEGORY_META, type ContentSafetyAlert } from "../lib/content-safety.js";

const SOURCE_LABELS: Record<ContentSafetyAlert["source"], string> = {
  visual: "Pemindai Visual Layar",
  ocr: "Pemindai Teks OCR",
  "media-url": "Filter Tautan Media",
  "media-title": "Filter Judul / File Media",
  "host-broadcast": "Pelindung Layar Host",
};

interface ContentSafetyOverlayProps {
  alert: ContentSafetyAlert;
  isSelfSharing: boolean;
  isHost: boolean;
  isScreenActive: boolean;
  onStopScreenShare: () => void;
  onCloseMediaWarning: () => void;
  onRescan: () => void;
  onOverride?: () => void;
}

export function ContentSafetyOverlay({
  alert,
  isSelfSharing,
  isHost,
  isScreenActive,
  onStopScreenShare,
  onCloseMediaWarning,
  onRescan,
  onOverride,
}: ContentSafetyOverlayProps) {
  const categoryMeta = CONTENT_CATEGORY_META[alert.category];
  const detectedTime = new Date(alert.detectedAt).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const isMediaAlert = alert.source === "media-url" || alert.source === "media-title";

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="content-safety-title"
      aria-describedby="content-safety-desc"
      className="absolute inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-[#080A0F]/96 backdrop-blur-2xl overflow-y-auto"
    >
      <div className="w-full max-w-md rounded-xl border border-red-500/50 bg-[#12151D] p-4 sm:p-5 shadow-2xl text-[#F3F4F6] space-y-3.5">
        <div className="flex items-start gap-3">
          <div
            aria-hidden="true"
            className="shrink-0 w-10 h-10 rounded-full bg-red-500/15 border border-red-500/40 flex items-center justify-center text-red-400"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="w-5 h-5"
            >
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <path d="M12 8v4" />
              <path d="M12 16h.01" />
            </svg>
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <span className="inline-flex items-center rounded-full border border-red-500/40 bg-red-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-red-300">
              {categoryMeta.label}
            </span>
            <h2
              id="content-safety-title"
              className="text-sm sm:text-base font-bold leading-snug text-[#F9FAFB]"
            >
              {alert.title}
            </h2>
          </div>
        </div>

        <p id="content-safety-desc" className="text-xs sm:text-sm leading-relaxed text-[#D1D5DB]">
          {alert.message}
        </p>

        <div className="rounded-lg border border-white/10 bg-[#0B0D12] p-3 text-[11px] sm:text-xs space-y-1.5 text-[#A1A8B8]">
          <div className="flex items-start justify-between gap-2">
            <span className="shrink-0 text-[#7A8294]">Indikasi:</span>
            <span className="text-right text-[#F3F4F6] font-medium">{alert.reason}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#7A8294]">Sumber deteksi:</span>
            <span className="text-[#F3F4F6]">{SOURCE_LABELS[alert.source]}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#7A8294]">Tingkat keyakinan:</span>
            <span className="font-mono-time text-red-300 font-semibold">{alert.confidence}%</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#7A8294]">Waktu deteksi:</span>
            <span className="font-mono-time text-[#F3F4F6]">{detectedTime}</span>
          </div>
        </div>

        <div className="flex flex-col gap-2 pt-1">
          {isSelfSharing && isScreenActive ? (
            <button
              type="button"
              onClick={onStopScreenShare}
              className="sr-focus min-h-11 w-full rounded-lg bg-red-600 hover:bg-red-500 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Hentikan Berbagi Layar
            </button>
          ) : isMediaAlert ? (
            <button
              type="button"
              onClick={onCloseMediaWarning}
              className="sr-focus min-h-11 w-full rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-sm font-semibold transition-colors cursor-pointer"
            >
              Tutup Peringatan
            </button>
          ) : (
            <button
              type="button"
              onClick={onRescan}
              className="sr-focus min-h-11 w-full rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-sm font-semibold transition-colors cursor-pointer"
            >
              Pindai Ulang Layar
            </button>
          )}

          <div className="flex flex-wrap gap-2">
            {isSelfSharing && isScreenActive && (
              <button
                type="button"
                onClick={onRescan}
                className="sr-focus min-h-11 flex-1 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-[#F3F4F6] text-xs font-medium transition-colors cursor-pointer"
              >
                Pindai Ulang
              </button>
            )}
            {alert.allowOverride && !isMediaAlert && (isSelfSharing || isHost || alert.source === "visual") && onOverride && (
              <button
                type="button"
                onClick={onOverride}
                className="sr-focus min-h-11 flex-1 rounded-lg border border-white/15 bg-transparent hover:bg-white/5 text-[#A1A8B8] hover:text-[#F3F4F6] text-xs font-medium transition-colors cursor-pointer"
              >
                Tampilkan (Bukan Konten Ilegal)
              </button>
            )}
          </div>
        </div>

        <p className="text-[11px] text-[#7A8294] text-center leading-snug">
          Pemindaian dilakukan secara lokal di perangkat Anda. Tidak ada tangkapan layar yang
          dikirim atau disimpan ke server.
        </p>
      </div>
    </div>
  );
}
