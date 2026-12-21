import { getApiBaseUrl, isTurnConfigured, loadTurnSettings } from "./api.js";

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

let serverIceServers: RTCIceServer[] = [];

function buildConfig(): RTCConfiguration {
  const extra = [...serverIceServers];
  const local = loadTurnSettings();
  if (isTurnConfigured(local)) {
    extra.push({
      urls: local.urls
        .split(",")
        .map((u) => u.trim())
        .filter(Boolean),
      username: local.username,
      credential: local.credential,
    });
  }
  return { iceServers: [...DEFAULT_ICE_SERVERS, ...extra] };
}

let currentConfig: RTCConfiguration = buildConfig();

export function getRtcConfig(): RTCConfiguration {
  currentConfig = buildConfig();
  return currentConfig;
}

function isValidIceServer(value: unknown): value is RTCIceServer {
  if (!value || typeof value !== "object") return false;
  const urls = (value as { urls?: unknown }).urls;
  if (typeof urls === "string") return urls.length > 0;
  return Array.isArray(urls) && urls.length > 0 && urls.every((u) => typeof u === "string");
}

/**
 * Fetches optional TURN relay credentials from the connected server so webcam, voice,
 * and screen share still work between users on different/strict NAT networks.
 * Credentials are never hardcoded in the frontend bundle.
 */
export async function refreshIceServers(): Promise<void> {
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`${getApiBaseUrl()}/api/ice-servers`, {
      cache: "no-store",
      signal: controller.signal,
    });
    window.clearTimeout(timeout);
    if (!res.ok) return;
    const json = (await res.json()) as { iceServers?: unknown };
    if (!Array.isArray(json.iceServers)) return;
    serverIceServers = json.iceServers.filter(isValidIceServer);
  } catch {
    // Keep default STUN servers
  }
}
