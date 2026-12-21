import { useEffect, useState } from "react";
import { APP_VERSION, compareSemver, type ReleaseInfoResponse } from "@syncroom/protocol";
import { Button, Modal } from "@syncroom/ui";
import { fetchLatestReleaseApi } from "../lib/api.js";

const CHECK_INTERVAL_MS = 5 * 60 * 1000;
const DISMISSED_KEY = "syncroom_dismissed_update";
export const CHECK_UPDATE_EVENT = "ldr-check-update";

/** Triggers a manual update check from any button (shows result popup). */
export function requestManualUpdateCheck(): void {
  window.dispatchEvent(new CustomEvent(CHECK_UPDATE_EVENT));
}

export function isNativeAndroidApp(): boolean {
  return getNativeApkUpdater() !== null;
}

interface CapacitorBridgeWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    Plugins?: {
      SyncRoomPlayer?: {
        downloadAndInstallApk: (opts: {
          url: string;
          version: string;
        }) => Promise<{ started: boolean; needsPermission?: boolean }>;
      };
    };
  };
}

function getNativeApkUpdater() {
  const cap = (window as CapacitorBridgeWindow).Capacitor;
  if (!cap?.isNativePlatform?.() || cap.getPlatform?.() !== "android") {
    return null;
  }
  return cap.Plugins?.SyncRoomPlayer ?? null;
}

/**
 * Checks /api/version on mount and every 5 minutes — ONLY inside the native Android APK.
 * Web users always receive the latest version on reload, so no update popup is shown on web.
 */
export function UpdateModal() {
  const [release, setRelease] = useState<ReleaseInfoResponse | null>(null);
  const [open, setOpen] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [manualNote, setManualNote] = useState<{ title: string; text: string } | null>(null);

  useEffect(() => {
    if (!getNativeApkUpdater()) return;
    let cancelled = false;

    const check = async (manual = false) => {
      const info = await fetchLatestReleaseApi();
      if (cancelled) return;
      if (!info) {
        if (manual) {
          setManualNote({
            title: "Gagal memeriksa pembaruan",
            text: "Tidak dapat menjangkau GitHub. Pastikan internet aktif lalu coba lagi.",
          });
        }
        return;
      }
      if (compareSemver(info.latestVersion, APP_VERSION) <= 0) {
        if (manual) {
          setManualNote({
            title: "Sudah versi terbaru",
            text: `Anda memakai LDR Room v${APP_VERSION}, versi terbaru yang tersedia.`,
          });
        }
        return;
      }

      if (!manual) {
        const dismissed = sessionStorage.getItem(DISMISSED_KEY);
        if (dismissed === info.latestVersion) return;
      }

      setRelease(info);
      setOpen(true);
    };

    void check();
    const timer = window.setInterval(() => void check(), CHECK_INTERVAL_MS);
    const onManual = () => void check(true);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    window.addEventListener(CHECK_UPDATE_EVENT, onManual);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener(CHECK_UPDATE_EVENT, onManual);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const handleLater = () => {
    if (release) {
      sessionStorage.setItem(DISMISSED_KEY, release.latestVersion);
    }
    setOpen(false);
  };

  const handleUpdate = async () => {
    if (!release) return;
    setUpdating(true);
    setStatusNote(null);

    const nativeUpdater = getNativeApkUpdater();
    if (nativeUpdater && release.apkDownloadUrl) {
      try {
        const res = await nativeUpdater.downloadAndInstallApk({
          url: release.apkDownloadUrl,
          version: release.latestVersion,
        });
        if (res.needsPermission) {
          setStatusNote(
            "Aktifkan izin 'Install dari sumber ini' di pengaturan Android, lalu tekan Perbarui Sekarang kembali."
          );
          setUpdating(false);
          return;
        }
        if (res.started) {
          setStatusNote(
            "Unduhan APK berjalan di notifikasi. Installer Android akan terbuka otomatis setelah selesai."
          );
          setUpdating(false);
          return;
        }
      } catch {
        setStatusNote("Gagal memulai unduhan APK otomatis. Membuka halaman rilis di browser.");
      }
    }

    if (nativeUpdater) {
      window.open(release.apkDownloadUrl ?? release.releaseUrl, "_blank", "noopener,noreferrer");
      setUpdating(false);
      return;
    }

    // Web auto-update: clear caches if present and reload with cache-bust param
    try {
      if ("caches" in window) {
        const names = await window.caches.keys();
        await Promise.all(names.map((n) => window.caches.delete(n)));
      }
    } catch {
      // Ignore cache API errors
    }
    const url = new URL(window.location.href);
    url.searchParams.set("v", release.latestVersion);
    window.location.replace(url.toString());
  };

  if (!getNativeApkUpdater()) return null;

  const manualModal = (
    <Modal
      open={manualNote !== null}
      onClose={() => setManualNote(null)}
      title={manualNote?.title ?? ""}
      description={manualNote?.text ?? ""}
    >
      <Button variant="primary" className="w-full" onClick={() => setManualNote(null)}>
        OK
      </Button>
    </Modal>
  );

  if (!release) return manualModal;

  const isAndroidApp = true;
  const changelogLines = release.changelog
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*]\s*/, "").replace(/\*\*/g, "").trim())
    .filter(Boolean);

  return (
    <>
    {manualModal}
    <Modal
      open={open}
      onClose={handleLater}
      title={`Pembaruan tersedia: v${release.latestVersion}`}
      description={`Versi saat ini v${APP_VERSION}. ${
        isAndroidApp
          ? "APK terbaru akan diunduh otomatis dan membuka installer Android."
          : "Muat ulang aplikasi untuk memakai versi terbaru."
      }`}
    >
      <div className="space-y-4">
        <div className="max-h-52 overflow-y-auto rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-1.5">
          <p className="text-xs font-medium text-[var(--text-secondary)]">Catatan perubahan:</p>
          <ul className="space-y-1 text-sm text-[var(--text-primary)] list-disc pl-4">
            {changelogLines.slice(0, 12).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>

        {statusNote && (
          <p className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--text-primary)]">
            {statusNote}
          </p>
        )}

        <div className="flex flex-col sm:flex-row gap-2">
          <Button variant="primary" className="flex-1" onClick={handleUpdate} disabled={updating}>
            {updating ? "Memulai pembaruan..." : "Perbarui Sekarang"}
          </Button>
          <Button variant="secondary" onClick={handleLater}>
            Nanti
          </Button>
        </div>

        <a
          href={release.releaseUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="sr-focus block text-center text-xs text-[var(--text-secondary)] underline hover:text-[var(--text-primary)]"
        >
          Lihat detail rilis di GitHub
        </a>
      </div>
    </Modal>
    </>
  );
}
