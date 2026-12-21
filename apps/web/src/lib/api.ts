import {
  CreateRoomResponseSchema,
  DEFAULT_GITHUB_REPO,
  ReleaseInfoResponseSchema,
  RoomInfoResponseSchema,
  type ControlMode,
  type CreateRoomResponse,
  type ReleaseInfoResponse,
  type RoomInfoResponse,
} from "@syncroom/protocol";

const HOST_TOKEN_PREFIX = "syncroom_host_token:";
const NICKNAME_KEY = "syncroom_nickname";
const THEME_KEY = "syncroom_theme";
const SERVER_URL_KEY = "ldrroom_server_url";
const PUBLIC_SHARE_URL_KEY = "ldrroom_public_share_url";
const DISCOVERY_URL_KEY = "ldrroom_discovery_url";
const LAST_SESSION_KEY = "ldrroom_last_session";
const TURN_SETTINGS_KEY = "ldrroom_turn_settings";

export interface TurnSettings {
  urls: string;
  username: string;
  credential: string;
}

export function loadTurnSettings(): TurnSettings {
  try {
    const raw = localStorage.getItem(TURN_SETTINGS_KEY);
    if (!raw) return { urls: "", username: "", credential: "" };
    const parsed = JSON.parse(raw) as Partial<TurnSettings>;
    return {
      urls: typeof parsed.urls === "string" ? parsed.urls : "",
      username: typeof parsed.username === "string" ? parsed.username : "",
      credential: typeof parsed.credential === "string" ? parsed.credential : "",
    };
  } catch {
    return { urls: "", username: "", credential: "" };
  }
}

export function saveTurnSettings(settings: TurnSettings): void {
  try {
    const clean: TurnSettings = {
      urls: settings.urls.trim(),
      username: settings.username.trim(),
      credential: settings.credential.trim(),
    };
    if (!clean.urls && !clean.username && !clean.credential) {
      localStorage.removeItem(TURN_SETTINGS_KEY);
    } else {
      localStorage.setItem(TURN_SETTINGS_KEY, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage errors
  }
}

export function isTurnConfigured(s: TurnSettings): boolean {
  return Boolean(s.urls.trim() && s.username.trim() && s.credential.trim());
}

export interface SavedRoomSession {
  roomId: string;
  nickname: string;
  pin?: string;
}

export function saveLastRoomSession(session: SavedRoomSession): void {
  try {
    localStorage.setItem(LAST_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage errors
  }
}

export function loadLastRoomSession(): SavedRoomSession | null {
  try {
    const raw = localStorage.getItem(LAST_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedRoomSession>;
    if (typeof parsed.roomId === "string" && parsed.roomId.trim() && typeof parsed.nickname === "string") {
      return {
        roomId: parsed.roomId.trim(),
        nickname: parsed.nickname.trim(),
        pin: typeof parsed.pin === "string" && parsed.pin.trim() ? parsed.pin.trim() : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearLastRoomSession(): void {
  try {
    localStorage.removeItem(LAST_SESSION_KEY);
  } catch {
    // Ignore
  }
}

export function normalizeServerUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

const RESERVED_TRYCF_SUBDOMAINS = new Set([
  "api",
  "www",
  "update",
  "developers",
  "argotunnel",
  "docs",
  "login",
  "dash",
  "billing",
  "support",
  "status",
]);

export function isInvalidTryCloudflareUrl(raw: string): boolean {
  try {
    const withProto = /^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`;
    const parsed = new URL(withProto);
    const match = parsed.hostname.toLowerCase().match(/^([a-z0-9-]+)\.trycloudflare\.com$/);
    if (!match) return false;
    return RESERVED_TRYCF_SUBDOMAINS.has(match[1] ?? "");
  } catch {
    return false;
  }
}

export function extractOriginFromRoomLink(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (isInvalidTryCloudflareUrl(parsed.origin)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export interface ParsedDeepLink {
  roomId: string;
  serverOrigin: string | null;
  pin?: string;
}

/**
 * Parses incoming room deep links from Android App Links / custom schemes / shared URLs:
 * - https://xxxx.trycloudflare.com/room/ROOMID
 * - ldrroom://room/ROOMID?server=https%3A%2F%2Fxxxx.trycloudflare.com&pin=1234
 * - syncroom://room/ROOMID?server=...
 */
export function parseRoomDeepLink(raw: string): ParsedDeepLink | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const scheme = parsed.protocol.toLowerCase();
    let roomId: string | null = null;
    let serverOrigin: string | null = null;
    const pinParam = parsed.searchParams.get("pin")?.trim();
    const pin = pinParam && /^\d{4,6}$/.test(pinParam) ? pinParam : undefined;

    if (scheme === "ldrroom:" || scheme === "syncroom:") {
      if (parsed.hostname.toLowerCase() === "room") {
        const seg = parsed.pathname.replace(/^\/+/, "").split("/")[0];
        if (seg) roomId = seg;
      }
      const serverParam = parsed.searchParams.get("server");
      if (serverParam) {
        serverOrigin = extractOriginFromRoomLink(serverParam);
      }
    } else if (scheme === "http:" || scheme === "https:") {
      const m = parsed.pathname.match(/^\/room\/([a-zA-Z0-9_-]+)/);
      if (m?.[1]) {
        roomId = m[1];
        serverOrigin = extractOriginFromRoomLink(parsed.origin);
      }
    }

    if (!roomId || !/^[a-zA-Z0-9_-]{4,32}$/.test(roomId)) return null;
    return { roomId, serverOrigin, pin };
  } catch {
    return null;
  }
}

export function getSavedServerUrl(): string {
  try {
    return localStorage.getItem(SERVER_URL_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveServerUrl(raw: string): string | null {
  const normalized = normalizeServerUrl(raw);
  if (!normalized) return null;
  try {
    localStorage.setItem(SERVER_URL_KEY, normalized);
  } catch {
    // Ignore storage quota issues
  }
  return normalized;
}

export function clearSavedServerUrl(): void {
  try {
    localStorage.removeItem(SERVER_URL_KEY);
    localStorage.removeItem(PUBLIC_SHARE_URL_KEY);
  } catch {
    // Ignore
  }
}

export function savePublicShareUrl(raw: string): void {
  const normalized = normalizeServerUrl(raw);
  try {
    if (normalized) {
      localStorage.setItem(PUBLIC_SHARE_URL_KEY, normalized);
    } else {
      localStorage.removeItem(PUBLIC_SHARE_URL_KEY);
    }
  } catch {
    // Ignore
  }
}

export function clearPublicShareUrl(): void {
  try {
    localStorage.removeItem(PUBLIC_SHARE_URL_KEY);
  } catch {
    // Ignore
  }
}

export function getPublicShareUrl(): string {
  try {
    return localStorage.getItem(PUBLIC_SHARE_URL_KEY) ?? "";
  } catch {
    return "";
  }
}

export function getSavedDiscoveryUrl(): string {
  try {
    return (
      localStorage.getItem(DISCOVERY_URL_KEY) ??
      ((import.meta.env.VITE_DISCOVERY_URL as string | undefined) ?? "")
    );
  } catch {
    return (import.meta.env.VITE_DISCOVERY_URL as string | undefined) ?? "";
  }
}

export function saveDiscoveryUrl(raw: string): void {
  const trimmed = raw.trim();
  try {
    if (!trimmed) {
      localStorage.removeItem(DISCOVERY_URL_KEY);
    } else {
      localStorage.setItem(DISCOVERY_URL_KEY, trimmed);
    }
  } catch {
    // Ignore
  }
}

export function getApiBaseUrl(): string {
  const saved = getSavedServerUrl();
  if (saved) return saved.replace(/\/+$/, "");

  const configured = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (configured) return configured.replace(/\/+$/, "");
  return "";
}

/**
 * Returns the public base URL used for QR codes and "Salin Tautan".
 * On Android APK (where window.location.origin is https://localhost), uses the active
 * dynamic server/tunnel URL so participants can join immediately from anywhere.
 */
export function getShareBaseUrl(): string {
  const publicShare = getPublicShareUrl();
  if (publicShare) return publicShare.replace(/\/+$/, "");
  const apiBase = getApiBaseUrl();
  if (apiBase) return apiBase;
  return window.location.origin;
}

export async function checkServerHealthApi(
  overrideBaseUrl?: string
): Promise<{ ok: boolean; version?: string; activeRooms?: number; error?: string }> {
  const base =
    overrideBaseUrl !== undefined
      ? (normalizeServerUrl(overrideBaseUrl) ?? "")
      : getApiBaseUrl();
  const url = `${base}/health`;
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, { cache: "no-store", signal: controller.signal });
    window.clearTimeout(timeout);
    if (!res.ok) {
      return { ok: false, error: `Server merespons HTTP ${res.status}.` };
    }
    const json = (await safeParseJson(res)) as {
      status?: unknown;
      version?: unknown;
      activeRooms?: unknown;
    } | null;
    if (json && json.status === "ok") {
      return {
        ok: true,
        version: typeof json.version === "string" ? json.version : undefined,
        activeRooms: typeof json.activeRooms === "number" ? json.activeRooms : undefined,
      };
    }
    return { ok: false, error: "Respons /health tidak valid." };
  } catch {
    return { ok: false, error: "Tidak dapat terhubung ke server. Pastikan tunnel/server aktif." };
  }
}

/**
 * Fetches a remote JSON file (e.g., public GitHub Gist raw URL) containing
 * `{ "serverUrl": "https://xxxx.trycloudflare.com" }` and updates the runtime server URL.
 */
export async function syncServerFromDiscoveryApi(
  overrideDiscoveryUrl?: string
): Promise<{ updated: boolean; serverUrl?: string; error?: string }> {
  const discoveryUrl = (overrideDiscoveryUrl ?? getSavedDiscoveryUrl()).trim();
  if (!discoveryUrl) return { updated: false };

  try {
    const cacheBuster = discoveryUrl.includes("?") ? "&" : "?";
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${discoveryUrl}${cacheBuster}t=${Date.now()}`, {
      cache: "no-store",
      signal: controller.signal,
    });
    window.clearTimeout(timeout);
    if (!res.ok) {
      return { updated: false, error: `Gagal membaca URL discovery (HTTP ${res.status}).` };
    }
    const json = (await safeParseJson(res)) as { serverUrl?: unknown } | null;
    if (!json || typeof json.serverUrl !== "string") {
      return { updated: false, error: 'Format JSON harus berisi {"serverUrl": "https://..."}.' };
    }
    const saved = saveServerUrl(json.serverUrl);
    if (!saved) {
      return { updated: false, error: "URL server di dalam JSON tidak valid." };
    }
    return { updated: true, serverUrl: saved };
  } catch {
    return { updated: false, error: "Tidak dapat menjangkau URL auto-discovery." };
  }
}

export function getWsUrl(): string {
  const configured = import.meta.env.VITE_WS_URL as string | undefined;
  if (configured) return configured;

  const base = getApiBaseUrl();
  if (base) {
    return base.replace(/^http/, "ws") + "/ws";
  }

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}

export async function safeParseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function fetchWithRetry(path: string, init?: RequestInit): Promise<Response> {
  const attempt = async () => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 35000);
    try {
      return await fetch(`${getApiBaseUrl()}${path}`, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      window.clearTimeout(timeout);
    }
  };

  try {
    return await attempt();
  } catch {
    // If an auto-discovery URL is configured, refresh server URL before retrying once
    await syncServerFromDiscoveryApi();
    return await attempt();
  }
}

export async function createRoomApi(params: {
  nickname?: string;
  pin?: string;
  controlMode: ControlMode;
}): Promise<CreateRoomResponse> {
  let res: Response;
  try {
    res = await fetchWithRetry("/api/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
  } catch {
    throw new Error(
      "Tidak dapat terhubung ke server. Pastikan koneksi internet aktif atau periksa alamat di tombol Server."
    );
  }

  const payload = await safeParseJson(res);
  if (!res.ok) {
    const errMsg =
      payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
        ? payload.error
        : "Gagal membuat ruang. Pastikan server aktif lalu coba lagi.";
    throw new Error(errMsg);
  }

  const parsed = CreateRoomResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new Error("Respons server tidak sesuai format.");
  }
  return parsed.data;
}

export async function fetchRoomInfoApi(roomId: string): Promise<RoomInfoResponse> {
  const res = await fetchWithRetry(`/api/rooms/${encodeURIComponent(roomId)}`);
  const payload = await safeParseJson(res);
  const parsed = RoomInfoResponseSchema.safeParse(payload);
  if (parsed.success) {
    return parsed.data;
  }
  if (res.status === 404) {
    return {
      roomId,
      exists: false,
      hasPin: false,
      participantCount: 0,
      controlMode: "host-only",
      activeMediaTitle: null,
    };
  }
  throw new Error("Tidak bisa memeriksa status ruang. Periksa koneksi ke server.");
}

export async function fetchMediaTitleApi(
  adapter: "youtube" | "vimeo",
  mediaId: string
): Promise<string | null> {
  try {
    const res = await fetch(
      `${getApiBaseUrl()}/api/oembed?adapter=${encodeURIComponent(adapter)}&id=${encodeURIComponent(mediaId)}`
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { title?: unknown };
    return typeof json.title === "string" && json.title.trim().length > 0
      ? json.title.trim()
      : null;
  } catch {
    return null;
  }
}

async function fetchReleaseFromGithub(): Promise<ReleaseInfoResponse | null> {
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch(
      `https://api.github.com/repos/${DEFAULT_GITHUB_REPO}/releases/latest`,
      {
        headers: { Accept: "application/vnd.github+json" },
        cache: "no-store",
        signal: controller.signal,
      }
    );
    window.clearTimeout(timeout);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      tag_name?: unknown;
      name?: unknown;
      body?: unknown;
      published_at?: unknown;
      html_url?: unknown;
      assets?: Array<{ name?: unknown; browser_download_url?: unknown }>;
    };
    if (typeof json.tag_name !== "string") return null;
    const version = json.tag_name.replace(/^v/i, "");
    const apk = Array.isArray(json.assets)
      ? json.assets.find(
          (a) =>
            typeof a.name === "string" &&
            a.name.toLowerCase().endsWith(".apk") &&
            typeof a.browser_download_url === "string"
        )
      : undefined;
    return {
      latestVersion: version,
      releaseName:
        typeof json.name === "string" && json.name.trim() ? json.name : `LDR Room v${version}`,
      changelog:
        typeof json.body === "string" && json.body.trim()
          ? json.body.trim()
          : "Perbaikan dan peningkatan performa.",
      publishedAt: typeof json.published_at === "string" ? json.published_at : null,
      releaseUrl:
        typeof json.html_url === "string"
          ? json.html_url
          : `https://github.com/${DEFAULT_GITHUB_REPO}/releases`,
      apkDownloadUrl:
        apk && typeof apk.browser_download_url === "string" ? apk.browser_download_url : null,
      source: "github",
    };
  } catch {
    return null;
  }
}

/**
 * Checks the latest release directly from GitHub (independent of whichever room/tunnel
 * server the app is connected to), falling back to the configured server's /api/version.
 */
export async function fetchLatestReleaseApi(): Promise<ReleaseInfoResponse | null> {
  const direct = await fetchReleaseFromGithub();
  if (direct) return direct;
  try {
    const base = getApiBaseUrl();
    if (!base) return null;
    const res = await fetch(`${base}/api/version`, { cache: "no-store" });
    if (!res.ok) return null;
    const payload = await safeParseJson(res);
    const parsed = ReleaseInfoResponseSchema.safeParse(payload);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveHostToken(roomId: string, token: string): void {
  try {
    localStorage.setItem(`${HOST_TOKEN_PREFIX}${roomId}`, token);
  } catch {
    // Ignore storage quota issues
  }
}

export function loadHostToken(roomId: string): string | undefined {
  try {
    return (
      localStorage.getItem(`${HOST_TOKEN_PREFIX}${roomId}`) ??
      sessionStorage.getItem(`${HOST_TOKEN_PREFIX}${roomId}`) ??
      undefined
    );
  } catch {
    return undefined;
  }
}

export function saveNickname(nickname: string): void {
  try {
    localStorage.setItem(NICKNAME_KEY, nickname);
  } catch {
    // Ignore
  }
}

export function loadNickname(): string {
  try {
    return localStorage.getItem(NICKNAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export type ThemeMode = "dark" | "light";

export function loadTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function applyTheme(mode: ThemeMode): void {
  document.documentElement.setAttribute("data-theme", mode);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", mode === "dark" ? "#0E0F12" : "#F7F5F0");
  }
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    // Ignore
  }
}
