import React, { useEffect, useState } from "react";
import { Button, ConnectedTabs, Modal, ToggleSwitch } from "@syncroom/ui";
import type { ControlMode } from "@syncroom/protocol";
import {
  checkServerHealthApi,
  clearPublicShareUrl,
  clearSavedServerUrl,
  createRoomApi,
  extractOriginFromRoomLink,
  getApiBaseUrl,
  getSavedDiscoveryUrl,
  getSavedServerUrl,
  isInvalidTryCloudflareUrl,
  isTurnConfigured,
  loadNickname,
  loadTurnSettings,
  saveTurnSettings,
  saveDiscoveryUrl,
  saveHostToken,
  saveNickname,
  savePublicShareUrl,
  saveServerUrl,
  syncServerFromDiscoveryApi,
  type ThemeMode,
} from "../lib/api.js";
import { ThemeToggle } from "../components/ThemeToggle.js";
import { QrScannerModal } from "../components/QrScannerModal.js";
import { BrandLogo } from "../components/BrandLogo.js";
import { isAndroidNativeApp, startNativeStandaloneHost } from "../lib/standalone-host.js";
import { requestManualUpdateCheck } from "../components/UpdateModal.js";
import { APP_VERSION } from "@syncroom/protocol";

export interface LandingPageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onEnterRoom: (roomId: string, nickname: string, pin?: string) => void;
}

export function LandingPage({ theme, onToggleTheme, onEnterRoom }: LandingPageProps) {
  const [activeTab, setActiveTab] = useState<"create" | "join">("create");
  const [nickname, setNickname] = useState(() => loadNickname());
  const [usePin, setUsePin] = useState(false);
  const [pin, setPin] = useState("");
  const [controlMode, setControlMode] = useState<ControlMode>("host-only");
  const [joinCode, setJoinCode] = useState("");
  const [joinPin, setJoinPin] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [serverInput, setServerInput] = useState(() => getSavedServerUrl() || getApiBaseUrl());
  const [discoveryInput, setDiscoveryInput] = useState(() => getSavedDiscoveryUrl());
  const [serverStatus, setServerStatus] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);
  const [checkingServer, setCheckingServer] = useState(false);
  const [turnInput, setTurnInput] = useState(() => loadTurnSettings());
  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState("Menyiapkan ruang...");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void syncServerFromDiscoveryApi().then((res) => {
      if (res.updated && res.serverUrl) {
        setServerInput(res.serverUrl);
      }
    });
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanName = nickname.trim();
    if (!cleanName) {
      setError("Masukkan nama panggilan terlebih dahulu.");
      return;
    }

    if (usePin && !/^\d{4,6}$/.test(pin.trim())) {
      setError("PIN ruang harus terdiri dari 4 sampai 6 angka.");
      return;
    }

    setLoading(true);
    setLoadingLabel(
      isAndroidNativeApp() ? "Menyalakan server & link trycloudflare..." : "Menyiapkan ruang..."
    );
    try {
      saveNickname(cleanName);

      // On Android APK: automatically launch embedded Rust server + Cloudflare Quick Tunnel.
      // Host connects directly to local 127.0.0.1:3001 (0ms, zero DNS propagation delay),
      // while QR Code & Share Links advertise the live public https://*.trycloudflare.com URL.
      if (isAndroidNativeApp()) {
        const turn = loadTurnSettings();
        const hostRes = await startNativeStandaloneHost(
          isTurnConfigured(turn)
            ? {
                turnUrls: turn.urls,
                turnUsername: turn.username,
                turnCredential: turn.credential,
              }
            : undefined
        );
        if (hostRes?.started && hostRes.publicUrl) {
          saveServerUrl(hostRes.localUrl ?? "http://127.0.0.1:3001");
          savePublicShareUrl(hostRes.publicUrl);
          setServerInput(hostRes.publicUrl);
          setLoadingLabel("Membuat ruang di server HP...");
        } else if (hostRes && !hostRes.started) {
          throw new Error(
            hostRes.error ?? "Gagal menyalakan server standalone & tunnel Cloudflare di HP."
          );
        }
      }

      const created = await createRoomApi({
        nickname: cleanName,
        pin: usePin ? pin.trim() : undefined,
        controlMode,
      });
      saveHostToken(created.roomId, created.hostToken);
      onEnterRoom(created.roomId, cleanName, usePin ? pin.trim() : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat ruang. Coba lagi.");
    } finally {
      setLoading(false);
      setLoadingLabel("Menyiapkan ruang...");
    }
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanName = nickname.trim();
    if (!cleanName) {
      setError("Masukkan nama panggilan terlebih dahulu.");
      return;
    }

    const rawCode = joinCode.trim();
    if (isInvalidTryCloudflareUrl(rawCode)) {
      setError(
        "Tautan ini menggunakan subdomain sistem (api.trycloudflare.com), bukan tunnel ruang. Minta host memperbarui APK ke versi terbaru lalu buat ulang ruang."
      );
      return;
    }
    const detectedOrigin = extractOriginFromRoomLink(rawCode);
    if (detectedOrigin) {
      clearPublicShareUrl();
      saveServerUrl(detectedOrigin);
      setServerInput(detectedOrigin);
    }
    const urlMatch = rawCode.match(/\/room\/([a-zA-Z0-9_-]+)/);
    const roomId = urlMatch?.[1] ?? rawCode;

    if (!/^[a-zA-Z0-9_-]{4,32}$/.test(roomId)) {
      setError("Kode ruang atau tautan tidak valid.");
      return;
    }

    const trimmedPin = joinPin.trim();
    if (trimmedPin && !/^\d{4,6}$/.test(trimmedPin)) {
      setError("PIN harus berupa 4 sampai 6 angka.");
      return;
    }

    saveNickname(cleanName);
    onEnterRoom(roomId, cleanName, trimmedPin || undefined);
  };

  const handleQrDetected = (rawValue: string) => {
    setScanOpen(false);
    setError(null);
    const detectedOrigin = extractOriginFromRoomLink(rawValue);
    if (detectedOrigin) {
      clearPublicShareUrl();
      saveServerUrl(detectedOrigin);
      setServerInput(detectedOrigin);
    }
    const urlMatch = rawValue.match(/\/room\/([a-zA-Z0-9_-]+)/);
    const extracted = urlMatch?.[1] ?? rawValue.trim();
    setJoinCode(extracted);

    const cleanName = nickname.trim();
    if (cleanName && /^[a-zA-Z0-9_-]{4,32}$/.test(extracted)) {
      saveNickname(cleanName);
      onEnterRoom(extracted, cleanName, joinPin.trim() || undefined);
    }
  };

  const handleCheckServer = async () => {
    setCheckingServer(true);
    setServerStatus({ kind: "info", text: "Memeriksa koneksi ke server..." });
    const res = await checkServerHealthApi(serverInput.trim() || undefined);
    setCheckingServer(false);
    if (res.ok) {
      setServerStatus({
        kind: "ok",
        text: `Terhubung${res.version ? ` · v${res.version}` : ""}${
          typeof res.activeRooms === "number" ? ` · ${res.activeRooms} ruang aktif` : ""
        }`,
      });
    } else {
      setServerStatus({ kind: "error", text: res.error ?? "Gagal terhubung ke server." });
    }
  };

  const handleSaveServerConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerStatus(null);
    saveDiscoveryUrl(discoveryInput);
    saveTurnSettings(turnInput);

    if (serverInput.trim()) {
      const saved = saveServerUrl(serverInput);
      if (!saved) {
        setServerStatus({ kind: "error", text: "Format URL server tidak valid. Contoh: https://nama.trycloudflare.com" });
        return;
      }
      setServerInput(saved);
    } else {
      clearSavedServerUrl();
    }

    if (discoveryInput.trim()) {
      setCheckingServer(true);
      const synced = await syncServerFromDiscoveryApi(discoveryInput);
      setCheckingServer(false);
      if (synced.updated && synced.serverUrl) {
        setServerInput(synced.serverUrl);
        setServerStatus({ kind: "ok", text: `Tersinkron otomatis ke ${synced.serverUrl}` });
        return;
      }
      if (synced.error) {
        setServerStatus({ kind: "error", text: synced.error });
        return;
      }
    }

    setServerStatus({ kind: "ok", text: "Pengaturan server disimpan." });
  };

  const handleResetServerConfig = () => {
    clearSavedServerUrl();
    saveDiscoveryUrl("");
    setServerInput(getApiBaseUrl());
    setDiscoveryInput("");
    setServerStatus({ kind: "info", text: "Kembali ke alamat server bawaan." });
  };

  return (
    <div className="min-h-dvh flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="sr-safe-top w-full border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="max-w-5xl mx-auto px-4 min-h-16 py-2.5 flex items-center justify-between gap-4">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              window.history.pushState({}, "", "/");
            }}
            className="sr-focus flex items-center gap-2 rounded-[6px] py-1 text-sm font-semibold"
          >
            <BrandLogo size={28} />
            LDR Room
          </a>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setServerInput(getSavedServerUrl() || getApiBaseUrl());
                setDiscoveryInput(getSavedDiscoveryUrl());
                setServerStatus(null);
                setServerModalOpen(true);
              }}
              aria-label="Pengaturan server dinamis"
            >
              Server
            </Button>
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-xl flex flex-col items-center space-y-5">
          <div className="text-center space-y-2">
            <h1 className="text-[28px] sm:text-[32px] font-semibold leading-[1.2] tracking-tight">
              Nonton bareng lewat satu tautan.
            </h1>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed max-w-md mx-auto">
              Tanpa akun, video otomatis sinkron. Putar tautan YouTube atau file lokal tanpa unggah
              ke server.
            </p>
          </div>

          <section className="w-full max-w-md rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
            <ConnectedTabs
              ariaLabel="Pilih buat ruang baru atau gabung ruang"
              activeId={activeTab}
              onChange={(id) => {
                setActiveTab(id as "create" | "join");
                setError(null);
              }}
              items={[
                { id: "create", label: "Buat Ruang" },
                { id: "join", label: "Gabung Ruang" },
              ]}
            />

            <div className="p-5">
              {activeTab === "create" ? (
                <form
                  role="tabpanel"
                  id="tabpanel-create"
                  aria-labelledby="tab-create"
                  onSubmit={handleCreate}
                  className="space-y-4"
                >
                  <div className="space-y-1.5">
                    <label htmlFor="create-nickname" className="block text-[13px] font-medium">
                      Nama panggilan
                    </label>
                    <input
                      id="create-nickname"
                      type="text"
                      maxLength={32}
                      value={nickname}
                      onChange={(e) => setNickname(e.target.value)}
                      placeholder="Contoh: Raka"
                      className="sr-input w-full px-3.5 text-sm"
                      autoComplete="nickname"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-[13px] font-medium">Mode kontrol pemutaran</span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setControlMode("host-only")}
                        className={`sr-focus min-h-11 px-3 rounded-[6px] border text-sm font-medium transition-colors cursor-pointer ${
                          controlMode === "host-only"
                            ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        Host saja
                      </button>
                      <button
                        type="button"
                        onClick={() => setControlMode("democracy")}
                        className={`sr-focus min-h-11 px-3 rounded-[6px] border text-sm font-medium transition-colors cursor-pointer ${
                          controlMode === "democracy"
                            ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        Semua peserta
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[var(--border-subtle)]">
                    <ToggleSwitch
                      id="toggle-pin"
                      checked={usePin}
                      onChange={setUsePin}
                      label="Lindungi ruang dengan PIN"
                      description="Peserta baru memasukkan 4 sampai 6 angka."
                    />
                    {usePin && (
                      <div className="mt-2">
                        <label htmlFor="create-pin" className="sr-only">
                          PIN ruang
                        </label>
                        <input
                          id="create-pin"
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={pin}
                          onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                          placeholder="PIN 4-6 digit"
                          className="sr-input w-full px-3.5 text-sm font-mono-time tracking-widest"
                        />
                      </div>
                    )}
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="rounded-[6px] border border-[var(--status-error-border)] bg-[var(--status-error-bg)] px-3.5 py-2.5 text-[13px] text-[var(--status-error)]"
                    >
                      {error}
                    </div>
                  )}

                  <Button type="submit" variant="primary" className="w-full" disabled={loading}>
                    {loading ? loadingLabel : "Buat Ruang"}
                  </Button>
                </form>
              ) : (
                <form
                  role="tabpanel"
                  id="tabpanel-join"
                  aria-labelledby="tab-join"
                  onSubmit={handleJoin}
                  className="space-y-4"
                >
                  <div className="space-y-1.5">
                    <label htmlFor="join-nickname" className="block text-[13px] font-medium">
                      Nama panggilan
                    </label>
                    <input
                      id="join-nickname"
                      type="text"
                      maxLength={32}
                      value={nickname}
                      onChange={(e) => setNickname(e.target.value)}
                      placeholder="Contoh: Dita"
                      className="sr-input w-full px-3.5 text-sm"
                      autoComplete="nickname"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="join-code" className="block text-[13px] font-medium">
                      Kode atau tautan ruang
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="join-code"
                        type="text"
                        value={joinCode}
                        onChange={(e) => setJoinCode(e.target.value)}
                        placeholder="https://xxxx.trycloudflare.com/room/KODE atau KODE"
                        className="sr-input flex-1 min-w-0 px-3.5 text-sm font-mono-time"
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={async () => {
                          try {
                            const clip = await navigator.clipboard.readText();
                            if (clip.trim()) {
                              setJoinCode(clip.trim());
                              setError(null);
                            }
                          } catch {
                            setError("Izin clipboard ditolak. Tempel manual pada kolom di atas.");
                          }
                        }}
                        aria-label="Tempel tautan dari clipboard"
                      >
                        Tempel
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setScanOpen(true)}
                        aria-label="Scan QR Code ruang"
                      >
                        QR
                      </Button>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      Tempel tautan lengkap dari host (misal <span className="font-mono-time">https://nama.trycloudflare.com/room/KODE</span>) — alamat server otomatis terisi.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="join-pin" className="block text-[13px] font-medium">
                      PIN ruang (opsional)
                    </label>
                    <input
                      id="join-pin"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={joinPin}
                      onChange={(e) => setJoinPin(e.target.value.replace(/\D/g, ""))}
                      placeholder="Kosongkan jika tidak ada PIN"
                      className="sr-input w-full px-3.5 text-sm font-mono-time tracking-widest"
                    />
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="rounded-[6px] border border-[var(--status-error-border)] bg-[var(--status-error-bg)] px-3.5 py-2.5 text-[13px] text-[var(--status-error)]"
                    >
                      {error}
                    </div>
                  )}

                  <Button type="submit" variant="primary" className="w-full">
                    Gabung Ruang
                  </Button>
                </form>
              )}
            </div>
          </section>
        </div>
      </main>

      <footer className="sr-safe-bottom w-full border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="max-w-5xl mx-auto px-4 py-3 flex flex-col sm:flex-row items-center justify-between gap-1 text-xs text-[var(--text-secondary)]">
          <span>LDR Room v{APP_VERSION}</span>
          {isAndroidNativeApp() && (
            <button
              type="button"
              onClick={requestManualUpdateCheck}
              className="sr-focus min-h-11 px-3 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              Cek Pembaruan
            </button>
          )}
          <span>Ruang sementara. Data terhapus otomatis saat semua peserta keluar.</span>
        </div>
      </footer>
      <QrScannerModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onDetected={handleQrDetected}
      />

      <Modal
        open={serverModalOpen}
        onClose={() => setServerModalOpen(false)}
        title="Pengaturan Server Dinamis"
        description="Ganti alamat server/tunnel kapan saja tanpa install ulang APK. Scan QR atau tempel tautan ruang juga otomatis memperbarui server ini."
      >
        <form onSubmit={(e) => void handleSaveServerConfig(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="server-url-input" className="block text-xs font-medium text-[var(--text-secondary)]">
              Alamat Server / Cloudflare Tunnel
            </label>
            <input
              id="server-url-input"
              type="url"
              value={serverInput}
              onChange={(e) => setServerInput(e.target.value)}
              placeholder="https://xxxx.trycloudflare.com"
              className="sr-input w-full px-3 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="discovery-url-input" className="block text-xs font-medium text-[var(--text-secondary)]">
              URL Auto-Discovery JSON (opsional, misal GitHub Gist raw)
            </label>
            <input
              id="discovery-url-input"
              type="url"
              value={discoveryInput}
              onChange={(e) => setDiscoveryInput(e.target.value)}
              placeholder="https://gist.githubusercontent.com/.../raw/server.json"
              className="sr-input w-full px-3 text-xs"
            />
            <p className="text-[11px] text-[var(--text-secondary)]">
              Jika diisi, APK otomatis mengambil URL tunnel terbaru setiap kali dibuka.
            </p>
          </div>

          <div className="space-y-1.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
            <p className="text-xs font-semibold">Relay TURN (kamera/suara beda jaringan)</p>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Wajib jika peserta berada di jaringan berbeda (WiFi vs data seluler). Daftar gratis di
              metered.ca atau Cloudflare Calls TURN, lalu isi kredensialnya. Host cukup mengisi
              sekali; peserta menerimanya otomatis dari host.
            </p>
            <input
              type="text"
              aria-label="TURN URL"
              value={turnInput.urls}
              onChange={(e) => setTurnInput({ ...turnInput, urls: e.target.value })}
              placeholder="turn:host:80,turns:host:443?transport=tcp"
              className="sr-input w-full px-3 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                aria-label="TURN username"
                value={turnInput.username}
                onChange={(e) => setTurnInput({ ...turnInput, username: e.target.value })}
                placeholder="Username"
                className="sr-input w-full px-3 text-xs"
              />
              <input
                type="password"
                aria-label="TURN credential"
                value={turnInput.credential}
                onChange={(e) => setTurnInput({ ...turnInput, credential: e.target.value })}
                placeholder="Credential"
                className="sr-input w-full px-3 text-xs"
              />
            </div>
          </div>

          {serverStatus && (
            <p
              role="status"
              className={`rounded-[6px] border px-3 py-2 text-xs ${
                serverStatus.kind === "error"
                  ? "border-[var(--status-error-border)] bg-[var(--status-error-bg)] text-[var(--status-error)]"
                  : serverStatus.kind === "ok"
                    ? "border-[var(--status-ok)] bg-[var(--status-ok-bg)] text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              }`}
            >
              {serverStatus.text}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" size="sm" className="flex-1" disabled={checkingServer}>
              Simpan
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleCheckServer()}
              disabled={checkingServer}
            >
              {checkingServer ? "Mengecek..." : "Cek Koneksi"}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={handleResetServerConfig}>
              Reset
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
