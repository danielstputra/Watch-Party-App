import {
  CreateRoomResponseSchema,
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

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (configured) return configured.replace(/\/+$/, "");
  return "";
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

export async function createRoomApi(params: {
  nickname?: string;
  pin?: string;
  controlMode: ControlMode;
}): Promise<CreateRoomResponse> {
  const res = await fetch(`${getApiBaseUrl()}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });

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
  const res = await fetch(`${getApiBaseUrl()}/api/rooms/${encodeURIComponent(roomId)}`);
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

export async function fetchLatestReleaseApi(): Promise<ReleaseInfoResponse | null> {
  try {
    const res = await fetch(`${getApiBaseUrl()}/api/version`, { cache: "no-store" });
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
    sessionStorage.setItem(`${HOST_TOKEN_PREFIX}${roomId}`, token);
  } catch {
    // Ignore storage quota issues
  }
}

export function loadHostToken(roomId: string): string | undefined {
  try {
    return sessionStorage.getItem(`${HOST_TOKEN_PREFIX}${roomId}`) ?? undefined;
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
