import React, { useCallback, useEffect, useState } from "react";
import { Button } from "@syncroom/ui";
import {
  clearYouTubeAuth,
  fetchYouTubeChannelVideos,
  fetchYouTubeLikedVideos,
  fetchYouTubePlaylistItems,
  fetchYouTubePlaylists,
  fetchYouTubeSubscriptions,
  getYouTubeOAuthRedirectUri,
  loadYouTubeAuth,
  loadYouTubeConfig,
  saveYouTubeConfig,
  searchYouTubeVideos,
  startYouTubeOAuthLogin,
  type YouTubeAuthSession,
  type YouTubePlaylistSummary,
  type YouTubeSubscriptionItem,
  type YouTubeVideoItem,
} from "../lib/youtube-integration.js";

export interface YouTubeBrowserPanelProps {
  canControl: boolean;
  onPlayVideo: (video: YouTubeVideoItem) => void;
  onAddToPlaylist: (video: YouTubeVideoItem) => void;
}

type AccountSubTab = "liked" | "playlists" | "subscriptions";

export function YouTubeBrowserPanel({
  canControl,
  onPlayVideo,
  onAddToPlaylist,
}: YouTubeBrowserPanelProps) {
  const [config, setConfig] = useState(() => loadYouTubeConfig());
  const [showConfig, setShowConfig] = useState(false);
  const [configNote, setConfigNote] = useState<string | null>(null);

  const [auth, setAuth] = useState<YouTubeAuthSession | null>(() => loadYouTubeAuth());
  const [authError, setAuthError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<YouTubeVideoItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [accountTab, setAccountTab] = useState<AccountSubTab>("liked");
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  const [likedVideos, setLikedVideos] = useState<YouTubeVideoItem[]>([]);
  const [playlists, setPlaylists] = useState<YouTubePlaylistSummary[]>([]);
  const [subscriptions, setSubscriptions] = useState<YouTubeSubscriptionItem[]>([]);

  const [drillTitle, setDrillTitle] = useState<string | null>(null);
  const [drillVideos, setDrillVideos] = useState<YouTubeVideoItem[]>([]);

  useEffect(() => {
    const onAuthUpdated = () => {
      setAuth(loadYouTubeAuth());
      setAuthError(null);
    };
    window.addEventListener("ldr-youtube-auth-updated", onAuthUpdated);
    return () => window.removeEventListener("ldr-youtube-auth-updated", onAuthUpdated);
  }, []);

  const loadAccountSection = useCallback(
    async (tab: AccountSubTab, session: YouTubeAuthSession) => {
      setAccountLoading(true);
      setAccountError(null);
      setDrillTitle(null);
      setDrillVideos([]);
      try {
        if (tab === "liked") {
          setLikedVideos(await fetchYouTubeLikedVideos(session.accessToken));
        } else if (tab === "playlists") {
          setPlaylists(await fetchYouTubePlaylists(session.accessToken));
        } else {
          setSubscriptions(await fetchYouTubeSubscriptions(session.accessToken));
        }
      } catch (err) {
        setAuth(loadYouTubeAuth());
        setAccountError(
          err instanceof Error ? err.message : "Gagal memuat data akun YouTube."
        );
      } finally {
        setAccountLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!auth) return;
    void loadAccountSection(accountTab, auth);
  }, [auth, accountTab, loadAccountSection]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    setSearching(true);
    setSearchError(null);
    try {
      const items = await searchYouTubeVideos({
        query: trimmed,
        apiKey: config.apiKey,
        accessToken: auth?.accessToken,
      });
      setSearchResults(items);
      if (items.length === 0) {
        setSearchError("Tidak ada video yang cocok dengan pencarian tersebut.");
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : "Gagal mencari video YouTube.");
    } finally {
      setSearching(false);
    }
  };

  const handleConnectYouTube = async () => {
    setAuthError(null);
    try {
      await startYouTubeOAuthLogin(config.googleClientId);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Gagal membuka login Google.");
      setShowConfig(true);
    }
  };

  const handleDisconnectYouTube = () => {
    clearYouTubeAuth();
    setAuth(null);
    setLikedVideos([]);
    setPlaylists([]);
    setSubscriptions([]);
    setDrillTitle(null);
    setDrillVideos([]);
    setAccountError(null);
  };

  const handleOpenPlaylist = async (pl: YouTubePlaylistSummary) => {
    if (!auth) return;
    setAccountLoading(true);
    setAccountError(null);
    try {
      const items = await fetchYouTubePlaylistItems(auth.accessToken, pl.playlistId);
      setDrillTitle(pl.title);
      setDrillVideos(items);
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : "Gagal membuka playlist.");
    } finally {
      setAccountLoading(false);
    }
  };

  const handleOpenChannel = async (sub: YouTubeSubscriptionItem) => {
    if (!auth) return;
    setAccountLoading(true);
    setAccountError(null);
    try {
      const items = await fetchYouTubeChannelVideos(auth.accessToken, sub.channelId);
      setDrillTitle(sub.title);
      setDrillVideos(items);
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : "Gagal memuat video channel.");
    } finally {
      setAccountLoading(false);
    }
  };

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    saveYouTubeConfig(config);
    setConfigNote("Konfigurasi YouTube disimpan di perangkat ini.");
    window.setTimeout(() => setConfigNote(null), 2500);
  };

  const renderVideoRow = (video: YouTubeVideoItem) => (
    <div
      key={video.videoId}
      className="flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2"
    >
      {video.thumbnailUrl ? (
        <img
          src={video.thumbnailUrl}
          alt=""
          loading="lazy"
          className="w-20 h-12 rounded object-cover shrink-0 bg-black"
        />
      ) : (
        <div className="w-20 h-12 rounded bg-black/40 shrink-0" />
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-xs font-medium text-[var(--text-primary)] line-clamp-2 leading-snug">
          {video.title}
        </p>
        {video.channelTitle && (
          <p className="text-[11px] text-[var(--text-secondary)] truncate">{video.channelTitle}</p>
        )}
        <div className="flex gap-1.5 pt-0.5">
          <button
            type="button"
            disabled={!canControl}
            onClick={() => onPlayVideo(video)}
            className="sr-focus min-h-8 px-2.5 rounded-md bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
          >
            Putar
          </button>
          <button
            type="button"
            disabled={!canControl}
            onClick={() => onAddToPlaylist(video)}
            className="sr-focus min-h-8 px-2.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] text-[11px] font-medium disabled:opacity-50 cursor-pointer"
          >
            + Playlist
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="pt-4 border-t border-[var(--border)] space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Cari & Akun YouTube</h2>
        <button
          type="button"
          onClick={() => setShowConfig((v) => !v)}
          className="sr-focus min-h-8 px-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--surface-hover)] text-[11px] font-medium text-[var(--text-secondary)] cursor-pointer"
        >
          {showConfig ? "Tutup Konfig" : "Konfig API"}
        </button>
      </div>

      {/* Collapsible runtime API Key / Google OAuth Client ID */}
      {showConfig && (
        <form
          onSubmit={handleSaveConfig}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2"
        >
          <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
            Opsional: isi <strong>YouTube Data API Key</strong> untuk pencarian tanpa login, dan/atau{" "}
            <strong>Google OAuth Client ID</strong> untuk masuk akun YouTube (Disukai, Playlist,
            Subscription). Disimpan hanya di perangkat ini.
          </p>
          <input
            type="password"
            value={config.apiKey}
            onChange={(e) => setConfig((c) => ({ ...c, apiKey: e.target.value }))}
            placeholder="YouTube Data API v3 Key"
            aria-label="YouTube Data API Key"
            className="sr-input w-full px-3 text-xs"
          />
          <input
            type="text"
            value={config.googleClientId}
            onChange={(e) => setConfig((c) => ({ ...c, googleClientId: e.target.value }))}
            placeholder="Google OAuth Client ID (*.apps.googleusercontent.com)"
            aria-label="Google OAuth Client ID"
            className="sr-input w-full px-3 text-xs"
          />
          <p className="text-[10px] text-[var(--text-muted)] break-all">
            Redirect URI: <span className="font-mono-time">{getYouTubeOAuthRedirectUri()}</span>
          </p>
          <div className="flex items-center gap-2">
            <Button type="submit" variant="secondary" size="sm">
              Simpan Konfigurasi
            </Button>
            {configNote && <span className="text-[11px] text-[var(--status-ok)]">{configNote}</span>}
          </div>
        </form>
      )}

      {/* Search Form */}
      <form onSubmit={(e) => void handleSearch(e)} className="flex gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari judul video YouTube..."
          aria-label="Cari video YouTube"
          className="sr-input flex-1 min-w-0 px-3 text-xs sm:text-sm"
        />
        <Button type="submit" variant="secondary" size="sm" disabled={searching || !query.trim()}>
          {searching ? "..." : "Cari"}
        </Button>
      </form>

      {searchError && (
        <p className="rounded-md border border-[var(--status-error-border)] bg-[var(--status-error-bg)] px-2.5 py-1.5 text-[11px] text-[var(--status-error)]">
          {searchError}
        </p>
      )}

      {searchResults.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
            <span>Hasil pencarian ({searchResults.length})</span>
            <button
              type="button"
              onClick={() => setSearchResults([])}
              className="sr-focus underline cursor-pointer"
            >
              Bersihkan
            </button>
          </div>
          <div className="max-h-72 overflow-y-auto space-y-2 pr-0.5">
            {searchResults.map(renderVideoRow)}
          </div>
        </div>
      )}

      {/* YouTube Account OAuth Section */}
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 space-y-2.5">
        {!auth ? (
          <div className="space-y-2">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold">Akun YouTube (Opsional)</p>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Hubungkan akun untuk membuka Video Disukai, Playlist pribadi, dan Subscription
                langsung di sini — atau gunakan <strong>Bagikan → LDR Room</strong> dari aplikasi
                YouTube di HP Android.
              </p>
            </div>
            {authError && (
              <p className="text-[11px] text-[var(--status-error)]">{authError}</p>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="w-full"
              onClick={() => void handleConnectYouTube()}
            >
              Hubungkan Akun YouTube
            </Button>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--status-ok)]">
                Akun YouTube Terhubung
              </span>
              <button
                type="button"
                onClick={handleDisconnectYouTube}
                className="sr-focus min-h-8 px-2 rounded border border-[var(--status-error-border)] bg-[var(--status-error-bg)] text-[11px] text-[var(--status-error)] cursor-pointer"
              >
                Keluar
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: "liked", label: "Disukai" },
                  { id: "playlists", label: "Playlist" },
                  { id: "subscriptions", label: "Channel" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAccountTab(tab.id)}
                  className={`sr-focus min-h-9 rounded-md text-[11px] font-medium border cursor-pointer ${
                    accountTab === tab.id
                      ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {accountError && (
              <p className="text-[11px] text-[var(--status-error)]">{accountError}</p>
            )}

            {accountLoading ? (
              <p className="text-[11px] text-[var(--text-secondary)] text-center py-3">
                Memuat dari YouTube...
              </p>
            ) : drillTitle ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDrillTitle(null);
                      setDrillVideos([]);
                    }}
                    className="sr-focus text-[11px] font-medium text-[var(--accent-primary)] cursor-pointer"
                  >
                    ← Kembali
                  </button>
                  <span className="text-[11px] font-medium truncate">{drillTitle}</span>
                </div>
                <div className="max-h-64 overflow-y-auto space-y-2 pr-0.5">
                  {drillVideos.length === 0 ? (
                    <p className="text-[11px] text-[var(--text-secondary)] text-center py-3">
                      Tidak ada video.
                    </p>
                  ) : (
                    drillVideos.map(renderVideoRow)
                  )}
                </div>
              </div>
            ) : accountTab === "liked" ? (
              <div className="max-h-64 overflow-y-auto space-y-2 pr-0.5">
                {likedVideos.length === 0 ? (
                  <p className="text-[11px] text-[var(--text-secondary)] text-center py-3">
                    Belum ada video yang disukai.
                  </p>
                ) : (
                  likedVideos.map(renderVideoRow)
                )}
              </div>
            ) : accountTab === "playlists" ? (
              <div className="max-h-64 overflow-y-auto space-y-1.5 pr-0.5">
                {playlists.length === 0 ? (
                  <p className="text-[11px] text-[var(--text-secondary)] text-center py-3">
                    Tidak ada playlist pribadi.
                  </p>
                ) : (
                  playlists.map((pl) => (
                    <button
                      key={pl.playlistId}
                      type="button"
                      onClick={() => void handleOpenPlaylist(pl)}
                      className="sr-focus w-full flex items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--surface-hover)] p-2 text-left cursor-pointer"
                    >
                      {pl.thumbnailUrl ? (
                        <img
                          src={pl.thumbnailUrl}
                          alt=""
                          loading="lazy"
                          className="w-16 h-10 rounded object-cover shrink-0 bg-black"
                        />
                      ) : (
                        <div className="w-16 h-10 rounded bg-black/40 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium truncate">{pl.title}</p>
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {pl.itemCount} video
                        </p>
                      </div>
                    </button>
                  ))
                )}
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto space-y-1.5 pr-0.5">
                {subscriptions.length === 0 ? (
                  <p className="text-[11px] text-[var(--text-secondary)] text-center py-3">
                    Tidak ada subscription channel.
                  </p>
                ) : (
                  subscriptions.map((sub) => (
                    <button
                      key={sub.channelId}
                      type="button"
                      onClick={() => void handleOpenChannel(sub)}
                      className="sr-focus w-full flex items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--surface-hover)] p-2 text-left cursor-pointer"
                    >
                      {sub.thumbnailUrl ? (
                        <img
                          src={sub.thumbnailUrl}
                          alt=""
                          loading="lazy"
                          className="w-9 h-9 rounded-full object-cover shrink-0 bg-black"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-black/40 shrink-0" />
                      )}
                      <span className="text-xs font-medium truncate">{sub.title}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
