import fs from "node:fs";
import path from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { WebSocketServer, type WebSocket } from "ws";
import { nanoid } from "nanoid";
import {
  APP_VERSION,
  CreateRoomRequestSchema,
  DEFAULT_GITHUB_REPO,
  safeParseClientMessage,
  sanitizeText,
  type ReleaseInfoResponse,
  type ServerMessage,
} from "@syncroom/protocol";
import { RoomManager, type ConnectedClient, type Room } from "./room-manager.js";

export interface ServerConfig {
  port?: number;
  host?: string;
  corsOrigin?: string | boolean;
  logger?: boolean;
}

function sendJson(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

export async function createServer(config: ServerConfig = {}) {
  const app = Fastify({
    logger: config.logger ?? true,
  });

  await app.register(cors, {
    origin: config.corsOrigin ?? true,
    methods: ["GET", "POST", "OPTIONS"],
  });

  const roomManager = new RoomManager({
    onRoomExpired: (roomId) => {
      app.log.info({ roomId }, "Ephemeral room expired and removed from memory");
    },
  });

  const DEFAULT_CHANGELOG = [
    "Rilis perdana LDR Room v1.0.0 (Nonton Bareng Tanpa Akun).",
    "Sinkronisasi YouTube, Vimeo, HLS, dan file lokal tanpa unggah ke server.",
    "P2P Screen Share (WebRTC), Voice Chat + Auto-Ducking, dan Face Cam Overlay.",
    "Sensor Privasi Otomatis (OCR), Scan QR, dan aplikasi Android Capacitor.",
  ].join("\n- ");

  const RELEASE_CACHE_TTL_MS = 5 * 60 * 1000;
  let releaseCache: { data: ReleaseInfoResponse; fetchedAt: number } | null = null;
  const githubRepo = process.env.GITHUB_REPO ?? DEFAULT_GITHUB_REPO;

  app.get("/health", async () => ({
    status: "ok",
    version: APP_VERSION,
    activeRooms: roomManager.getRoomCount(),
    uptimeSec: Math.round(process.uptime()),
  }));

  app.get("/api/ice-servers", async () => {
    const urls = (process.env.TURN_URLS ?? "")
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean);
    const username = process.env.TURN_USERNAME ?? "";
    const credential = process.env.TURN_CREDENTIAL ?? "";
    if (urls.length === 0 || !username || !credential) {
      return { iceServers: [] };
    }
    return { iceServers: [{ urls, username, credential }] };
  });

  app.get<{ Querystring: { q?: string } }>("/api/youtube/search", async (request, reply) => {
    const query = (request.query.q ?? "").trim();
    if (!query) {
      return { items: [] };
    }
    const headerKey = request.headers["x-youtube-api-key"];
    const apiKey = (
      typeof headerKey === "string" && headerKey.trim()
        ? headerKey.trim()
        : (process.env.YOUTUBE_API_KEY ?? "")
    ).trim();

    if (!apiKey) {
      return reply.status(503).send({
        error:
          "Pencarian YouTube membutuhkan YOUTUBE_API_KEY di server, atau isi YouTube API Key / hubungkan akun YouTube di tab Media.",
      });
    }

    try {
      const url =
        `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=12` +
        `&q=${encodeURIComponent(query)}&key=${encodeURIComponent(apiKey)}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      const json = (await res.json().catch(() => null)) as {
        items?: Array<{
          id?: { videoId?: string };
          snippet?: {
            title?: string;
            channelTitle?: string;
            publishedAt?: string;
            thumbnails?: {
              medium?: { url?: string };
              high?: { url?: string };
              default?: { url?: string };
            };
          };
        }>;
        error?: { message?: string };
      } | null;

      if (!res.ok) {
        return reply.status(res.status).send({
          error: json?.error?.message ?? `YouTube API merespons HTTP ${res.status}.`,
        });
      }

      const items = (json?.items ?? [])
        .map((item) => {
          const videoId = item.id?.videoId;
          if (!videoId) return null;
          return {
            videoId,
            title: (item.snippet?.title ?? "Video YouTube")
              .replace(/&amp;/g, "&")
              .replace(/&lt;/g, "<")
              .replace(/&gt;/g, ">")
              .replace(/&quot;/g, '"')
              .replace(/&#39;/g, "'"),
            channelTitle: (item.snippet?.channelTitle ?? "").replace(/&amp;/g, "&"),
            thumbnailUrl:
              item.snippet?.thumbnails?.medium?.url ??
              item.snippet?.thumbnails?.high?.url ??
              item.snippet?.thumbnails?.default?.url ??
              "",
            publishedAt: item.snippet?.publishedAt,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      return { items };
    } catch {
      return reply.status(502).send({
        error: "Gagal menghubungi YouTube Data API. Periksa koneksi internet server.",
      });
    }
  });

  app.get("/oauth/youtube", async (_request, reply) => {
    const html = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Menghubungkan Akun YouTube · LDR Room</title>
  <style>
    body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;background:#0f1115;color:#f3f4f6;font-family:Inter,system-ui,sans-serif;padding:20px;box-sizing:border-box}
    .card{width:100%;max-width:400px;background:#171a21;border:1px solid #2b313f;border-radius:14px;padding:24px;text-align:center}
    .btn{display:block;width:100%;min-height:44px;line-height:44px;border-radius:8px;background:#e5a93b;color:#0f1115;text-decoration:none;font-weight:600;font-size:14px;margin-top:16px}
  </style>
</head>
<body>
  <div class="card">
    <h2>Akun YouTube Terhubung</h2>
    <p id="status">Mengembalikan Anda ke LDR Room...</p>
    <a id="open-app" class="btn" href="ldrroom://oauth/youtube">Kembali ke LDR Room</a>
  </div>
  <script>
    (function(){
      var h = window.location.hash || "";
      var appLink = "ldrroom://oauth/youtube" + h;
      document.getElementById("open-app").setAttribute("href", appLink);
      if (window.opener && !window.opener.closed) {
        try {
          window.opener.postMessage({ type: "ldr-youtube-oauth", hash: h }, window.location.origin);
          window.close();
          return;
        } catch (e) {}
      }
      if (/Android/i.test(navigator.userAgent)) {
        setTimeout(function(){ window.location.href = appLink; }, 200);
      } else {
        setTimeout(function(){ window.location.replace("/" + h); }, 300);
      }
    })();
  </script>
</body>
</html>`;
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.get("/api/version", async (): Promise<ReleaseInfoResponse> => {
    const now = Date.now();
    if (releaseCache && now - releaseCache.fetchedAt < RELEASE_CACHE_TTL_MS) {
      return releaseCache.data;
    }

    const fallback: ReleaseInfoResponse = {
      latestVersion: APP_VERSION,
      releaseName: `LDR Room v${APP_VERSION}`,
      changelog: `- ${DEFAULT_CHANGELOG}`,
      publishedAt: null,
      releaseUrl: `https://github.com/${githubRepo}/releases`,
      apkDownloadUrl: null,
      source: "local",
    };

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`https://api.github.com/repos/${githubRepo}/releases/latest`, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "SyncRoom-Server",
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!res.ok) {
        releaseCache = { data: fallback, fetchedAt: now };
        return fallback;
      }

      const json = (await res.json()) as {
        tag_name?: unknown;
        name?: unknown;
        body?: unknown;
        published_at?: unknown;
        html_url?: unknown;
        assets?: Array<{ name?: unknown; browser_download_url?: unknown }>;
      };

      const tagName = typeof json.tag_name === "string" ? json.tag_name.replace(/^v/i, "") : APP_VERSION;
      const apkAsset = Array.isArray(json.assets)
        ? json.assets.find(
            (a) =>
              typeof a.name === "string" &&
              a.name.toLowerCase().endsWith(".apk") &&
              typeof a.browser_download_url === "string"
          )
        : undefined;

      const data: ReleaseInfoResponse = {
        latestVersion: tagName,
        releaseName: typeof json.name === "string" && json.name.trim() ? json.name : `LDR Room v${tagName}`,
        changelog:
          typeof json.body === "string" && json.body.trim() ? json.body.trim() : fallback.changelog,
        publishedAt: typeof json.published_at === "string" ? json.published_at : null,
        releaseUrl:
          typeof json.html_url === "string" ? json.html_url : `https://github.com/${githubRepo}/releases`,
        apkDownloadUrl:
          apkAsset && typeof apkAsset.browser_download_url === "string"
            ? apkAsset.browser_download_url
            : null,
        source: "github",
      };

      releaseCache = { data, fetchedAt: now };
      return data;
    } catch {
      releaseCache = { data: fallback, fetchedAt: now };
      return fallback;
    }
  });

  const oembedTitleCache = new Map<string, string>();
  const YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{6,20}$/;
  const VIMEO_ID_RE = /^\d{5,15}$/;

  app.get("/api/oembed", async (request, reply) => {
    const query = request.query as { adapter?: string; id?: string };
    const adapter = query.adapter === "youtube" || query.adapter === "vimeo" ? query.adapter : null;
    const id = typeof query.id === "string" ? query.id.trim() : "";

    if (!adapter || !id) {
      return reply.code(400).send({ title: null });
    }
    if (adapter === "youtube" && !YOUTUBE_ID_RE.test(id)) {
      return reply.code(400).send({ title: null });
    }
    if (adapter === "vimeo" && !VIMEO_ID_RE.test(id)) {
      return reply.code(400).send({ title: null });
    }

    const cacheKey = `${adapter}:${id}`;
    const cached = oembedTitleCache.get(cacheKey);
    if (cached) {
      return { title: cached };
    }

    const oembedUrl =
      adapter === "youtube"
        ? `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`
        : `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(`https://vimeo.com/${id}`)}`;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(oembedUrl, {
        headers: { Accept: "application/json", "User-Agent": "LDR-Room-Server" },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) return { title: null };
      const json = (await res.json()) as { title?: unknown };
      const title =
        typeof json.title === "string" && json.title.trim().length > 0
          ? json.title.trim().slice(0, 180)
          : null;
      if (title) {
        if (oembedTitleCache.size >= 500) {
          const firstKey = oembedTitleCache.keys().next().value;
          if (firstKey) oembedTitleCache.delete(firstKey);
        }
        oembedTitleCache.set(cacheKey, title);
      }
      return { title };
    } catch {
      return { title: null };
    }
  });

  app.post("/api/rooms", async (request, reply) => {
    const parsed = CreateRoomRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: parsed.error.issues[0]?.message ?? "Permintaan pembuatan ruang tidak valid.",
      });
    }

    const created = roomManager.createRoom({
      pin: parsed.data.pin,
      controlMode: parsed.data.controlMode,
    });

    app.log.info(
      { roomId: created.roomId, hasPin: created.hasPin, controlMode: created.controlMode },
      "Created ephemeral room"
    );

    return reply.status(201).send(created);
  });

  app.get<{ Params: { roomId: string } }>("/api/rooms/:roomId", async (request, reply) => {
    const { roomId } = request.params;
    const room = roomManager.getRoom(roomId);
    if (!room) {
      return reply.status(404).send({
        roomId,
        exists: false,
        hasPin: false,
        participantCount: 0,
        controlMode: "host-only",
        activeMediaTitle: null,
      });
    }

    return reply.send({
      roomId: room.id,
      exists: true,
      hasPin: room.settings.hasPin,
      participantCount: room.clients.size,
      controlMode: room.settings.controlMode,
      activeMediaTitle: room.media?.title ?? null,
    });
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 768 * 1024, // Allows 512 KB subtitle payload + JSON envelope
  });

  app.server.on("upgrade", (req, socket, head) => {
    const pathname = (req.url ?? "").split("?")[0];
    if (pathname !== "/ws") {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws: WebSocket) => {
    let activeRoom: Room | null = null;
    let activeClient: ConnectedClient | null = null;

    ws.on("message", (rawData) => {
      const text = typeof rawData === "string" ? rawData : rawData.toString("utf8");
      const parsed = safeParseClientMessage(text);

      if (!parsed.ok) {
        sendJson(ws, {
          type: "ERROR",
          code: "INVALID_PAYLOAD",
          message: parsed.error,
        });
        return;
      }

      const msg = parsed.data;

      if (msg.type === "PING") {
        sendJson(ws, {
          type: "PONG",
          clientTs: msg.clientTs,
          serverTs: Date.now(),
        });
        return;
      }

      if (msg.type === "JOIN_ROOM") {
        if (activeRoom && activeClient) {
          roomManager.leaveRoom(activeRoom.id, activeClient.id);
          activeRoom = null;
          activeClient = null;
        }

        const safeNickname = sanitizeText(msg.nickname.trim()).slice(0, 32) || "Penonton";
        const result = roomManager.joinRoom({
          roomId: msg.roomId,
          nickname: safeNickname,
          pin: msg.pin,
          hostToken: msg.hostToken,
          send: (serverMsg) => sendJson(ws, serverMsg),
        });

        if (!result.ok) {
          sendJson(ws, {
            type: "ERROR",
            code: result.code,
            message: result.message,
          });
          return;
        }

        activeRoom = result.room;
        activeClient = result.client;

        sendJson(ws, {
          type: "ROOM_JOINED",
          roomId: activeRoom.id,
          selfId: activeClient.id,
          isHost: activeClient.isHost,
          hostToken: result.issuedHostToken,
          serverTs: Date.now(),
          participants: roomManager.getParticipants(activeRoom),
          state: roomManager.getSnapshot(activeRoom),
          recentMessages: activeRoom.recentMessages,
          screenSharerId: activeRoom.screenSharerId,
          screenSharerName: activeRoom.screenSharerName,
          playlist: activeRoom.playlist,
        });

        const latestMsg = activeRoom.recentMessages[activeRoom.recentMessages.length - 1];
        if (latestMsg) {
          roomManager.broadcast(
            activeRoom,
            { type: "CHAT_MESSAGE", message: latestMsg },
            activeClient.id
          );
        }

        roomManager.broadcast(
          activeRoom,
          {
            type: "PARTICIPANTS_UPDATED",
            participants: roomManager.getParticipants(activeRoom),
          },
          activeClient.id
        );
        return;
      }

      if (!activeRoom || !activeClient) {
        sendJson(ws, {
          type: "ERROR",
          code: "NOT_AUTHORIZED",
          message: "Anda harus bergabung ke ruang terlebih dahulu.",
        });
        return;
      }

      // Apply per-client rate limiting (max 5 actions/sec) for non-ICE control messages
      if (
        msg.type !== "RTC_SIGNAL" &&
        msg.type !== "VOICE_SIGNAL" &&
        msg.type !== "CAM_SIGNAL" &&
        msg.type !== "TYPING_STATE" &&
        !roomManager.checkRateLimit(activeClient, 5)
      ) {
        sendJson(ws, {
          type: "ERROR",
          code: "RATE_LIMITED",
          message: "Terlalu banyak aksi dalam waktu singkat. Tunggu sebentar.",
        });
        return;
      }

      switch (msg.type) {
        case "CONTROL_PLAY": {
          if (!roomManager.canControlPlayback(activeRoom, activeClient)) {
            sendJson(ws, {
              type: "ERROR",
              code: "NOT_AUTHORIZED",
              message: "Hanya host yang dapat mengontrol pemutaran di mode ini.",
            });
            return;
          }
          activeRoom.playback = {
            ...activeRoom.playback,
            isPlaying: true,
            anchorMediaTime: msg.mediaTime,
            anchorServerTs: Date.now(),
          };
          roomManager.bumpVersion(activeRoom);
          roomManager.broadcastSyncState(activeRoom, activeClient);
          break;
        }

        case "CONTROL_PAUSE": {
          if (!roomManager.canControlPlayback(activeRoom, activeClient)) {
            sendJson(ws, {
              type: "ERROR",
              code: "NOT_AUTHORIZED",
              message: "Hanya host yang dapat menjeda video di mode ini.",
            });
            return;
          }
          activeRoom.playback = {
            ...activeRoom.playback,
            isPlaying: false,
            anchorMediaTime: msg.mediaTime,
            anchorServerTs: Date.now(),
          };
          roomManager.bumpVersion(activeRoom);
          roomManager.broadcastSyncState(activeRoom, activeClient);
          break;
        }

        case "CONTROL_SEEK": {
          if (!roomManager.canControlPlayback(activeRoom, activeClient)) {
            sendJson(ws, {
              type: "ERROR",
              code: "NOT_AUTHORIZED",
              message: "Hanya host yang dapat memindahkan waktu putar di mode ini.",
            });
            return;
          }
          activeRoom.playback = {
            ...activeRoom.playback,
            isPlaying: msg.isPlaying ?? activeRoom.playback.isPlaying,
            anchorMediaTime: msg.mediaTime,
            anchorServerTs: Date.now(),
          };
          roomManager.bumpVersion(activeRoom);
          roomManager.broadcastSyncState(activeRoom, activeClient);
          break;
        }

        case "CONTROL_RATE": {
          if (!roomManager.canControlPlayback(activeRoom, activeClient)) {
            sendJson(ws, {
              type: "ERROR",
              code: "NOT_AUTHORIZED",
              message: "Hanya host yang dapat mengubah kecepatan putar di mode ini.",
            });
            return;
          }
          activeRoom.playback = {
            ...activeRoom.playback,
            playbackRate: msg.playbackRate,
            anchorMediaTime: msg.mediaTime,
            anchorServerTs: Date.now(),
          };
          roomManager.bumpVersion(activeRoom);
          roomManager.broadcastSyncState(activeRoom, activeClient);
          break;
        }

        case "SET_MEDIA": {
          if (!roomManager.canControlPlayback(activeRoom, activeClient)) {
            sendJson(ws, {
              type: "ERROR",
              code: "NOT_AUTHORIZED",
              message: "Hanya host yang dapat mengganti media di mode ini.",
            });
            return;
          }
          activeRoom.media = {
            ...msg.media,
            title: msg.media.title ? sanitizeText(msg.media.title) : undefined,
          };
          activeRoom.playback = {
            isPlaying: false,
            anchorMediaTime: 0,
            anchorServerTs: Date.now(),
            playbackRate: 1.0,
          };
          // Reset local ready/mismatch flags when media changes
          for (const participant of activeRoom.clients.values()) {
            participant.localMediaReady = participant.id === activeClient.id;
            participant.localMediaMismatch = false;
            participant.isBuffering = false;
          }
          roomManager.bumpVersion(activeRoom);
          roomManager.broadcast(activeRoom, {
            type: "PARTICIPANTS_UPDATED",
            participants: roomManager.getParticipants(activeRoom),
          });
          roomManager.broadcastSyncState(activeRoom, activeClient);
          break;
        }

        case "LOCAL_MEDIA_STATUS": {
          activeClient.localMediaReady = msg.ready;
          activeClient.localMediaMismatch = msg.mismatch;
          roomManager.broadcast(activeRoom, {
            type: "PARTICIPANTS_UPDATED",
            participants: roomManager.getParticipants(activeRoom),
          });
          break;
        }

        case "BUFFERING_STATUS": {
          activeClient.isBuffering = msg.isBuffering;
          roomManager.broadcast(activeRoom, {
            type: "PARTICIPANTS_UPDATED",
            participants: roomManager.getParticipants(activeRoom),
          });
          break;
        }

        case "UPDATE_SETTINGS": {
          if (!activeClient.isHost) {
            sendJson(ws, {
              type: "ERROR",
              code: "NOT_AUTHORIZED",
              message: "Hanya host yang dapat mengubah pengaturan ruang.",
            });
            return;
          }
          if (msg.controlMode !== undefined) {
            activeRoom.settings.controlMode = msg.controlMode;
          }
          if (msg.waitForBuffering !== undefined) {
            activeRoom.settings.waitForBuffering = msg.waitForBuffering;
          }
          roomManager.bumpVersion(activeRoom);
          roomManager.broadcastSyncState(activeRoom, activeClient);
          break;
        }

        case "CHAT_SEND": {
          const cleanText = sanitizeText(msg.text.trim());
          if (!cleanText) return;
          const chatMessage = {
            id: nanoid(8),
            senderId: activeClient.id,
            senderName: activeClient.nickname,
            text: cleanText,
            timestamp: Date.now(),
          };
          roomManager.appendMessage(activeRoom, chatMessage);
          roomManager.broadcast(activeRoom, {
            type: "CHAT_MESSAGE",
            message: chatMessage,
          });
          break;
        }

        case "REACTION_SEND": {
          roomManager.broadcast(activeRoom, {
            type: "REACTION_BROADCAST",
            id: nanoid(8),
            senderId: activeClient.id,
            senderName: activeClient.nickname,
            emoji: msg.emoji,
            timestamp: Date.now(),
          });
          break;
        }

        case "SUBTITLE_SHARE": {
          if (!activeClient.isHost) {
            sendJson(ws, {
              type: "ERROR",
              code: "NOT_AUTHORIZED",
              message: "Hanya host yang dapat membagikan subtitle.",
            });
            return;
          }
          activeRoom.subtitle = {
            id: nanoid(8),
            label: sanitizeText(msg.label.trim()),
            vttContent: msg.vttContent,
            uploadedBy: activeClient.nickname,
            timestamp: Date.now(),
          };
          roomManager.bumpVersion(activeRoom);
          roomManager.broadcastSyncState(activeRoom, activeClient);
          break;
        }

        case "SUBTITLE_CLEAR": {
          if (!activeClient.isHost) {
            sendJson(ws, {
              type: "ERROR",
              code: "NOT_AUTHORIZED",
              message: "Hanya host yang dapat menghapus subtitle.",
            });
            return;
          }
          activeRoom.subtitle = null;
          roomManager.bumpVersion(activeRoom);
          roomManager.broadcastSyncState(activeRoom, activeClient);
          break;
        }

        case "SCREEN_SHARE_STATE": {
          if (msg.isSharing) {
            if (!roomManager.canControlPlayback(activeRoom, activeClient)) {
              sendJson(ws, {
                type: "ERROR",
                code: "NOT_AUTHORIZED",
                message: "Hanya host yang dapat membagikan layar di mode ini.",
              });
              return;
            }
            activeRoom.screenSharerId = activeClient.id;
            activeRoom.screenSharerName = activeClient.nickname;
            roomManager.broadcast(activeRoom, {
              type: "SCREEN_SHARE_STATE",
              sharerId: activeClient.id,
              sharerName: activeClient.nickname,
            });
          } else if (activeRoom.screenSharerId === activeClient.id || activeClient.isHost) {
            activeRoom.screenSharerId = null;
            activeRoom.screenSharerName = null;
            roomManager.broadcast(activeRoom, {
              type: "SCREEN_SHARE_STATE",
              sharerId: null,
              sharerName: null,
            });
          }
          break;
        }

        case "CONTENT_SAFETY_ALERT": {
          if (activeRoom.screenSharerId !== activeClient.id && !activeClient.isHost) {
            return;
          }
          const safeReason = sanitizeText(msg.reason);
          roomManager.broadcast(activeRoom, {
            type: "CONTENT_SAFETY_ALERT",
            category: msg.category,
            reason: safeReason,
            confidence: Math.round(msg.confidence),
            reportedBy: activeClient.nickname,
            timestamp: Date.now(),
          });
          const sysMsg = {
            id: nanoid(8),
            senderId: "system",
            senderName: "Pelindung Konten",
            text: `Peringatan keamanan: layar diblokir otomatis (${safeReason}).`,
            timestamp: Date.now(),
            isSystem: true,
          };
          roomManager.appendMessage(activeRoom, sysMsg);
          roomManager.broadcast(activeRoom, { type: "CHAT_MESSAGE", message: sysMsg });
          break;
        }

        case "RTC_SIGNAL": {
          const target = activeRoom.clients.get(msg.targetId);
          if (!target || target.id === activeClient.id) return;
          target.send({
            type: "RTC_SIGNAL",
            fromId: activeClient.id,
            fromName: activeClient.nickname,
            signal: msg.signal,
          });
          break;
        }

        case "VOICE_STATE": {
          activeClient.inVoice = msg.inVoice;
          activeClient.isMuted = msg.isMuted;
          roomManager.broadcast(activeRoom, {
            type: "PARTICIPANTS_UPDATED",
            participants: roomManager.getParticipants(activeRoom),
          });
          break;
        }

        case "VOICE_SIGNAL": {
          const target = activeRoom.clients.get(msg.targetId);
          if (!target || target.id === activeClient.id) return;
          target.send({
            type: "VOICE_SIGNAL",
            fromId: activeClient.id,
            fromName: activeClient.nickname,
            signal: msg.signal,
          });
          break;
        }

        case "CAM_STATE": {
          activeClient.inCam = msg.inCam;
          roomManager.broadcast(activeRoom, {
            type: "PARTICIPANTS_UPDATED",
            participants: roomManager.getParticipants(activeRoom),
          });
          break;
        }

        case "CAM_SIGNAL": {
          const target = activeRoom.clients.get(msg.targetId);
          if (!target || target.id === activeClient.id) return;
          target.send({
            type: "CAM_SIGNAL",
            fromId: activeClient.id,
            fromName: activeClient.nickname,
            signal: msg.signal,
          });
          break;
        }

        case "TYPING_STATE": {
          for (const client of activeRoom.clients.values()) {
            if (client.id !== activeClient.id) {
              client.send({
                type: "TYPING_STATE",
                senderId: activeClient.id,
                senderName: activeClient.nickname,
                isTyping: msg.isTyping,
              });
            }
          }
          break;
        }

        case "PLAYLIST_ADD": {
          if (!roomManager.canControlPlayback(activeRoom, activeClient)) {
            sendJson(ws, {
              type: "ERROR",
              code: "NOT_AUTHORIZED",
              message: "Hanya host yang dapat menambahkan video ke playlist di mode ini.",
            });
            return;
          }
          const result = roomManager.addPlaylistItem(activeRoom, msg.media, activeClient);
          if ("error" in result) {
            sendJson(ws, {
              type: "ERROR",
              code: "INVALID_PAYLOAD",
              message: result.error,
            });
            return;
          }
          roomManager.broadcastPlaylist(activeRoom);
          break;
        }

        case "PLAYLIST_REMOVE": {
          if (!roomManager.canControlPlayback(activeRoom, activeClient)) {
            sendJson(ws, {
              type: "ERROR",
              code: "NOT_AUTHORIZED",
              message: "Hanya host yang dapat menghapus video dari playlist di mode ini.",
            });
            return;
          }
          if (roomManager.removePlaylistItem(activeRoom, msg.itemId)) {
            roomManager.broadcastPlaylist(activeRoom);
          }
          break;
        }

        case "PLAYLIST_PLAY_ITEM":
        case "PLAYLIST_NEXT": {
          if (!roomManager.canControlPlayback(activeRoom, activeClient)) {
            sendJson(ws, {
              type: "ERROR",
              code: "NOT_AUTHORIZED",
              message: "Hanya host yang dapat memutar video berikutnya di mode ini.",
            });
            return;
          }
          const nextItem = roomManager.getPlaylistItem(
            activeRoom,
            msg.type === "PLAYLIST_PLAY_ITEM" ? msg.itemId : undefined
          );
          if (!nextItem) break;
          activeRoom.media = nextItem.media;
          activeRoom.subtitle = null;
          activeRoom.playback = {
            isPlaying: true,
            anchorMediaTime: 0,
            anchorServerTs: Date.now(),
            playbackRate: 1.0,
          };
          activeRoom.version += 1;
          roomManager.broadcastSyncState(activeRoom, activeClient);
          const sysMsg = roomManager.pushSystemMessage(
            activeRoom,
            `Memutar dari playlist: ${nextItem.media.title ?? nextItem.media.mediaId}`
          );
          roomManager.broadcast(activeRoom, {
            type: "CHAT_MESSAGE",
            message: sysMsg,
          });
          break;
        }

        case "END_ROOM": {
          if (!activeClient.isHost) {
            sendJson(ws, {
              type: "ERROR",
              code: "NOT_AUTHORIZED",
              message: "Hanya host yang dapat mengakhiri siaran ruang ini.",
            });
            return;
          }
          const endedRoomId = activeRoom.id;
          roomManager.endRoom(endedRoomId, activeClient);
          app.log.info({ roomId: endedRoomId }, "Room ended explicitly by host");
          activeRoom = null;
          activeClient = null;
          break;
        }
      }
    });

    ws.on("close", () => {
      if (activeRoom && activeClient) {
        roomManager.leaveRoom(activeRoom.id, activeClient.id);
        activeRoom = null;
        activeClient = null;
      }
    });

    ws.on("error", (err) => {
      app.log.warn({ err }, "WebSocket client error");
    });
  });

  app.addHook("onClose", async () => {
    roomManager.dispose();
    wss.close();
  });

  // Optional all-in-one SPA static serving (for single-service cloud deploys like Render)
  const staticDirEnv = process.env.STATIC_DIR?.trim();
  const staticRoot = staticDirEnv ? path.resolve(staticDirEnv) : null;
  if (staticRoot && fs.existsSync(path.join(staticRoot, "index.html"))) {
    const MIME_TYPES: Record<string, string> = {
      ".html": "text/html; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".mjs": "application/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".webmanifest": "application/manifest+json; charset=utf-8",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".svg": "image/svg+xml",
      ".ico": "image/x-icon",
      ".woff2": "font/woff2",
      ".wasm": "application/wasm",
    };

    const indexHtml = fs.readFileSync(path.join(staticRoot, "index.html"));

    app.setNotFoundHandler(async (request, reply) => {
      const rawUrl = request.url.split("?")[0] ?? "/";
      if (rawUrl.startsWith("/api/") || rawUrl === "/ws" || rawUrl === "/health") {
        return reply.code(404).send({ error: "Not found" });
      }

      const safeRel = path.normalize(decodeURIComponent(rawUrl)).replace(/^(\.\.(\/|\\|$))+/, "");
      const candidate = path.resolve(staticRoot, safeRel.replace(/^[/\\]+/, ""));
      if (
        candidate.startsWith(staticRoot) &&
        fs.existsSync(candidate) &&
        fs.statSync(candidate).isFile()
      ) {
        const ext = path.extname(candidate).toLowerCase();
        const mime = MIME_TYPES[ext] ?? "application/octet-stream";
        const cacheControl = rawUrl.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache";
        return reply
          .header("Content-Type", mime)
          .header("Cache-Control", cacheControl)
          .send(fs.createReadStream(candidate));
      }

      return reply
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Cache-Control", "no-cache")
        .send(indexHtml);
    });
  }

  return { app, roomManager, wss };
}
