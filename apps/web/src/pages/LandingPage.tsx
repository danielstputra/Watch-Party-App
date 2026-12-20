import React, { useState } from "react";
import { Button, ConnectedTabs, ToggleSwitch } from "@syncroom/ui";
import type { ControlMode } from "@syncroom/protocol";
import { createRoomApi, loadNickname, saveHostToken, saveNickname, type ThemeMode } from "../lib/api.js";
import { ThemeToggle } from "../components/ThemeToggle.js";
import { QrScannerModal } from "../components/QrScannerModal.js";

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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    try {
      saveNickname(cleanName);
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
    const urlMatch = rawValue.match(/\/room\/([a-zA-Z0-9_-]+)/);
    const extracted = urlMatch?.[1] ?? rawValue.trim();
    setJoinCode(extracted);

    const cleanName = nickname.trim();
    if (cleanName && /^[a-zA-Z0-9_-]{4,32}$/.test(extracted)) {
      saveNickname(cleanName);
      onEnterRoom(extracted, cleanName, joinPin.trim() || undefined);
    }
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
            <span
              aria-hidden="true"
              className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] bg-[var(--accent-primary)] text-[var(--accent-fg)]"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
            </span>
            SyncRoom
          </a>

          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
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
                    {loading ? "Menyiapkan ruang..." : "Buat Ruang"}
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
                        placeholder="Tempel tautan atau kode ruang"
                        className="sr-input flex-1 min-w-0 px-3.5 text-sm font-mono-time"
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setScanOpen(true)}
                        aria-label="Scan QR Code ruang"
                      >
                        Scan QR
                      </Button>
                    </div>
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
          <span>SyncRoom v1.0</span>
          <span>Ruang sementara. Data terhapus otomatis saat semua peserta keluar.</span>
        </div>
      </footer>
      <QrScannerModal
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onDetected={handleQrDetected}
      />
    </div>
  );
}
