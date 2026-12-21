import { getApiBaseUrl } from "./api.js";

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

let currentConfig: RTCConfiguration = { iceServers: DEFAULT_ICE_SERVERS };

export function getRtcConfig(): RTCConfiguration {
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
    const extra = json.iceServers.filter(isValidIceServer);
    if (extra.length === 0) return;
    currentConfig = { iceServers: [...DEFAULT_ICE_SERVERS, ...extra] };
  } catch {
    // Keep default STUN servers
  }
}
