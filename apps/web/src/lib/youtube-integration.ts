import { getApiBaseUrl } from "./api.js";
import { isAndroidNativeApp } from "./standalone-host.js";

const YT_CONFIG_KEY = "ldrroom_youtube_config";
const YT_AUTH_KEY = "ldrroom_youtube_auth";
const PENDING_SHARE_KEY = "ldrroom_pending_shared_media";

export interface YouTubeConfig {
  apiKey: string;
  googleClientId: string;
}

export interface YouTubeAuthSession {
  accessToken: string;
  expiresAt: number; // epoch ms
}

export interface YouTubeVideoItem {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
  publishedAt?: string;
}

export interface YouTubePlaylistSummary {
  playlistId: string;
  title: string;
  itemCount: number;
  thumbnailUrl: string;
}

export interface YouTubeSubscriptionItem {
  channelId: string;
  title: string;
  thumbnailUrl: string;
}

export interface PendingSharedMedia {
  url: string;
  title?: string;
  receivedAt: number;
}

export function loadYouTubeConfig(): YouTubeConfig {
  try {
    const raw = localStorage.getItem(YT_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<YouTubeConfig>;
      return {
        apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
        googleClientId:
          typeof parsed.googleClientId === "string" && parsed.googleClientId.trim()
            ? parsed.googleClientId
            : ((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? ""),
      };
    }
  } catch {
    // Ignore storage errors
  }
  return {
    apiKey: "",
    googleClientId: (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? "",
  };
}

export function saveYouTubeConfig(config: YouTubeConfig): void {
  try {
    const clean: YouTubeConfig = {
      apiKey: config.apiKey.trim(),
      googleClientId: config.googleClientId.trim(),
    };
    if (!clean.apiKey && !clean.googleClientId) {
      localStorage.removeItem(YT_CONFIG_KEY);
    } else {
      localStorage.setItem(YT_CONFIG_KEY, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadYouTubeAuth(): YouTubeAuthSession | null {
  try {
    const raw = localStorage.getItem(YT_AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<YouTubeAuthSession>;
    if (
      typeof parsed.accessToken !== "string" ||
      !parsed.accessToken.trim() ||
      typeof parsed.expiresAt !== "number"
    ) {
      return null;
    }
    if (Date.now() >= parsed.expiresAt - 15_000) {
      localStorage.removeItem(YT_AUTH_KEY);
      return null;
    }
    return { accessToken: parsed.accessToken, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

export function saveYouTubeAuth(session: YouTubeAuthSession): void {
  try {
    localStorage.setItem(YT_AUTH_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage errors
  }
}

export function clearYouTubeAuth(): void {
  const existing = loadYouTubeAuth();
  try {
    localStorage.removeItem(YT_AUTH_KEY);
  } catch {
    // Ignore
  }
  if (existing?.accessToken) {
    void fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(existing.accessToken)}`, {
      method: "POST",
    }).catch(() => undefined);
  }
}

export function parseOAuthTokenFromUrlOrHash(input: string): YouTubeAuthSession | null {
  const raw = input.trim();
  if (!raw) return null;
  const hashIdx = raw.indexOf("#");
  const fragment = hashIdx >= 0 ? raw.slice(hashIdx + 1) : raw.replace(/^#/, "");
  if (!fragment) return null;
  const params = new URLSearchParams(fragment);
  const accessToken = params.get("access_token")?.trim();
  if (!accessToken) return null;
  const expiresInSec = Number.parseInt(params.get("expires_in") ?? "3600", 10);
  const safeExpiresSec = Number.isFinite(expiresInSec) && expiresInSec > 60 ? expiresInSec : 3600;
  return {
    accessToken,
    expiresAt: Date.now() + safeExpiresSec * 1000,
  };
}

export function extractSharedUrl(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  if (!match) return null;
  return match[0].replace(/[).,;!?]+$/, "");
}

export function savePendingSharedMedia(item: PendingSharedMedia): void {
  try {
    sessionStorage.setItem(PENDING_SHARE_KEY, JSON.stringify(item));
  } catch {
    // Ignore
  }
}

export function loadPendingSharedMedia(): PendingSharedMedia | null {
  try {
    const raw = sessionStorage.getItem(PENDING_SHARE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingSharedMedia>;
    if (typeof parsed.url !== "string" || !parsed.url.trim()) return null;
    return {
      url: parsed.url.trim(),
      title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : undefined,
      receivedAt: typeof parsed.receivedAt === "number" ? parsed.receivedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearPendingSharedMedia(): void {
  try {
    sessionStorage.removeItem(PENDING_SHARE_KEY);
  } catch {
    // Ignore
  }
}

interface NativeExternalUrlPlugin {
  openExternalUrl?: (opts: { url: string }) => Promise<{ opened: boolean }>;
}

export function buildYouTubeOAuthUrl(params: { clientId: string; redirectUri: string }): string {
  const query = new URLSearchParams({
    client_id: params.clientId.trim(),
    redirect_uri: params.redirectUri,
    response_type: "token",
    scope: "https://www.googleapis.com/auth/youtube.readonly",
    include_granted_scopes: "true",
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${query.toString()}`;
}

export function getYouTubeOAuthRedirectUri(): string {
  if (isAndroidNativeApp()) {
    const base = getApiBaseUrl();
    if (base && !base.includes("127.0.0.1") && !base.includes("localhost")) {
      return `${base.replace(/\/+$/, "")}/oauth/youtube`;
    }
    return "ldrroom://oauth/youtube";
  }
  return `${window.location.origin}/oauth/youtube`;
}

export async function startYouTubeOAuthLogin(clientId: string): Promise<void> {
  const cleanId = clientId.trim();
  if (!cleanId) {
    throw new Error(
      "Google OAuth Client ID belum diisi. Isi terlebih dahulu di pengaturan Konfigurasi YouTube."
    );
  }
  const redirectUri = getYouTubeOAuthRedirectUri();
  const authUrl = buildYouTubeOAuthUrl({ clientId: cleanId, redirectUri });

  if (isAndroidNativeApp()) {
    const cap = (
      window as unknown as {
        Capacitor?: { Plugins?: { SyncRoomPlayer?: NativeExternalUrlPlugin } };
      }
    ).Capacitor;
    const opened = await cap?.Plugins?.SyncRoomPlayer?.openExternalUrl?.({ url: authUrl });
    if (opened?.opened) return;
    window.open(authUrl, "_blank", "noopener,noreferrer");
    return;
  }

  const popup = window.open(
    authUrl,
    "ldr-youtube-oauth",
    "width=520,height=640,noopener=no,noreferrer=no"
  );
  if (!popup) {
    window.location.href = authUrl;
  }
}

interface RawYtThumbnail {
  medium?: { url?: string };
  default?: { url?: string };
  high?: { url?: string };
}

interface RawYtSearchItem {
  id?: { videoId?: string } | string;
  snippet?: {
    title?: string;
    channelTitle?: string;
    publishedAt?: string;
    thumbnails?: RawYtThumbnail;
    resourceId?: { videoId?: string; channelId?: string };
  };
  contentDetails?: { itemCount?: number };
}

function pickThumb(thumbnails?: RawYtThumbnail): string {
  return thumbnails?.medium?.url ?? thumbnails?.high?.url ?? thumbnails?.default?.url ?? "";
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function mapVideoItems(items: RawYtSearchItem[]): YouTubeVideoItem[] {
  const out: YouTubeVideoItem[] = [];
  for (const item of items) {
    const videoId =
      item.snippet?.resourceId?.videoId ??
      (typeof item.id === "string" ? item.id : item.id?.videoId);
    if (!videoId) continue;
    out.push({
      videoId,
      title: decodeHtmlEntities(item.snippet?.title ?? "Video YouTube"),
      channelTitle: decodeHtmlEntities(item.snippet?.channelTitle ?? ""),
      thumbnailUrl: pickThumb(item.snippet?.thumbnails),
      publishedAt: item.snippet?.publishedAt,
    });
  }
  return out;
}

async function fetchGoogleYtJson<T>(url: string, accessToken: string): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) {
    clearYouTubeAuth();
    throw new Error("Sesi akun YouTube sudah kedaluwarsa. Silakan hubungkan ulang.");
  }
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    throw new Error(
      payload?.error?.message ?? `Permintaan YouTube API gagal (HTTP ${res.status}).`
    );
  }
  return (await res.json()) as T;
}

export async function searchYouTubeVideos(params: {
  query: string;
  apiKey?: string;
  accessToken?: string;
}): Promise<YouTubeVideoItem[]> {
  const q = params.query.trim();
  if (!q) return [];

  // 1. Prefer user's OAuth token when signed in (no API key required)
  if (params.accessToken) {
    const data = await fetchGoogleYtJson<{ items?: RawYtSearchItem[] }>(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=12&q=${encodeURIComponent(q)}`,
      params.accessToken
    );
    return mapVideoItems(data.items ?? []);
  }

  // 2. Otherwise query our backend proxy (uses server YOUTUBE_API_KEY or optional user key header)
  const headers: Record<string, string> = {};
  if (params.apiKey?.trim()) {
    headers["x-youtube-api-key"] = params.apiKey.trim();
  }
  const res = await fetch(
    `${getApiBaseUrl()}/api/youtube/search?q=${encodeURIComponent(q)}`,
    { headers }
  );
  const payload = (await res.json().catch(() => null)) as {
    items?: YouTubeVideoItem[];
    error?: string;
  } | null;
  if (!res.ok) {
    throw new Error(
      payload?.error ??
        "Pencarian YouTube belum dikonfigurasi. Isi YouTube API Key atau hubungkan akun YouTube."
    );
  }
  return Array.isArray(payload?.items) ? payload.items : [];
}

export async function fetchYouTubeLikedVideos(accessToken: string): Promise<YouTubeVideoItem[]> {
  const data = await fetchGoogleYtJson<{ items?: RawYtSearchItem[] }>(
    "https://www.googleapis.com/youtube/v3/videos?part=snippet&myRating=like&maxResults=15",
    accessToken
  );
  return mapVideoItems(data.items ?? []);
}

export async function fetchYouTubePlaylists(
  accessToken: string
): Promise<YouTubePlaylistSummary[]> {
  const data = await fetchGoogleYtJson<{ items?: RawYtSearchItem[] }>(
    "https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=15",
    accessToken
  );
  const out: YouTubePlaylistSummary[] = [];
  for (const item of data.items ?? []) {
    const id = typeof item.id === "string" ? item.id : "";
    if (!id) continue;
    out.push({
      playlistId: id,
      title: decodeHtmlEntities(item.snippet?.title ?? "Playlist"),
      itemCount: item.contentDetails?.itemCount ?? 0,
      thumbnailUrl: pickThumb(item.snippet?.thumbnails),
    });
  }
  return out;
}

export async function fetchYouTubePlaylistItems(
  accessToken: string,
  playlistId: string
): Promise<YouTubeVideoItem[]> {
  const data = await fetchGoogleYtJson<{ items?: RawYtSearchItem[] }>(
    `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=20&playlistId=${encodeURIComponent(playlistId)}`,
    accessToken
  );
  return mapVideoItems(data.items ?? []);
}

export async function fetchYouTubeSubscriptions(
  accessToken: string
): Promise<YouTubeSubscriptionItem[]> {
  const data = await fetchGoogleYtJson<{ items?: RawYtSearchItem[] }>(
    "https://www.googleapis.com/youtube/v3/subscriptions?part=snippet&mine=true&maxResults=15&order=relevance",
    accessToken
  );
  const out: YouTubeSubscriptionItem[] = [];
  for (const item of data.items ?? []) {
    const channelId = item.snippet?.resourceId?.channelId ?? "";
    if (!channelId) continue;
    out.push({
      channelId,
      title: decodeHtmlEntities(item.snippet?.title ?? "Channel"),
      thumbnailUrl: pickThumb(item.snippet?.thumbnails),
    });
  }
  return out;
}

export async function fetchYouTubeChannelVideos(
  accessToken: string,
  channelId: string
): Promise<YouTubeVideoItem[]> {
  const data = await fetchGoogleYtJson<{ items?: RawYtSearchItem[] }>(
    `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&order=date&maxResults=12&channelId=${encodeURIComponent(channelId)}`,
    accessToken
  );
  return mapVideoItems(data.items ?? []);
}
