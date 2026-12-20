import Fastify from "fastify";
import cors from "@fastify/cors";
import { WebSocketServer, type WebSocket } from "ws";
import { nanoid } from "nanoid";
import {
  CreateRoomRequestSchema,
  safeParseClientMessage,
  sanitizeText,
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

  app.get("/health", async () => ({
    status: "ok",
    activeRooms: roomManager.getRoomCount(),
    uptimeSec: Math.round(process.uptime()),
  }));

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

      // Apply per-client rate limiting (max 5 actions/sec)
      if (!roomManager.checkRateLimit(activeClient, 5)) {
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

  return { app, roomManager, wss };
}
