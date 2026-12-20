import { createHash, timingSafeEqual, randomBytes } from "node:crypto";
import { nanoid } from "nanoid";
import type {
  ChatMessagePayload,
  ControlMode,
  MediaDescriptor,
  Participant,
  PlaybackState,
  PlaylistItem,
  RoomSettings,
  ServerMessage,
  SubtitlePayload,
  SyncStateSnapshot,
} from "@syncroom/protocol";

export const EMPTY_ROOM_GRACE_MS = 5 * 60 * 1000; // 5 minutes
export const HOST_DISCONNECT_GRACE_MS = 60 * 1000; // 60 seconds
export const MAX_RECENT_MESSAGES = 50;
export const MAX_PARTICIPANTS_PER_ROOM = 32;
export const MAX_PLAYLIST_ITEMS = 50;

export interface ConnectedClient {
  id: string;
  roomId: string;
  nickname: string;
  isHost: boolean;
  isBuffering: boolean;
  joinedAt: number;
  localMediaMismatch: boolean;
  localMediaReady: boolean;
  inVoice: boolean;
  isMuted: boolean;
  inCam: boolean;
  send: (msg: ServerMessage) => void;
  actionTimestamps: number[];
}

export interface Room {
  id: string;
  hostTokenHash: string;
  pinHash: string | null;
  pinSalt: string | null;
  version: number;
  media: MediaDescriptor | null;
  playback: PlaybackState;
  settings: RoomSettings;
  subtitle: SubtitlePayload | null;
  playlist: PlaylistItem[];
  clients: Map<string, ConnectedClient>;
  recentMessages: ChatMessagePayload[];
  cleanupTimer: ReturnType<typeof setTimeout> | null;
  hostTransferTimer: ReturnType<typeof setTimeout> | null;
  screenSharerId: string | null;
  screenSharerName: string | null;
  createdAt: number;
}

function hashSecret(secret: string, salt: string): string {
  return createHash("sha256").update(`${salt}:${secret}`).digest("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly onRoomExpired?: (roomId: string) => void;
  private readonly emptyGraceMs: number;
  private readonly hostGraceMs: number;

  constructor(options?: {
    emptyGraceMs?: number;
    hostGraceMs?: number;
    onRoomExpired?: (roomId: string) => void;
  }) {
    this.emptyGraceMs = options?.emptyGraceMs ?? EMPTY_ROOM_GRACE_MS;
    this.hostGraceMs = options?.hostGraceMs ?? HOST_DISCONNECT_GRACE_MS;
    this.onRoomExpired = options?.onRoomExpired;
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  getRoom(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  createRoom(options?: { pin?: string; controlMode?: ControlMode }): {
    roomId: string;
    hostToken: string;
    hasPin: boolean;
    controlMode: ControlMode;
  } {
    const roomId = nanoid(10);
    const hostToken = randomBytes(24).toString("hex");
    const hostTokenHash = hashSecret(hostToken, roomId);

    let pinSalt: string | null = null;
    let pinHash: string | null = null;
    if (options?.pin) {
      pinSalt = randomBytes(16).toString("hex");
      pinHash = hashSecret(options.pin, pinSalt);
    }

    const controlMode: ControlMode = options?.controlMode ?? "host-only";
    const room: Room = {
      id: roomId,
      hostTokenHash,
      pinHash,
      pinSalt,
      version: 1,
      media: null,
      playback: {
        isPlaying: false,
        anchorMediaTime: 0,
        anchorServerTs: Date.now(),
        playbackRate: 1.0,
      },
      settings: {
        controlMode,
        waitForBuffering: true,
        hasPin: pinHash !== null,
      },
      subtitle: null,
      playlist: [],
      clients: new Map(),
      recentMessages: [],
      cleanupTimer: null,
      hostTransferTimer: null,
      screenSharerId: null,
      screenSharerName: null,
      createdAt: Date.now(),
    };

    this.rooms.set(roomId, room);
    this.scheduleEmptyCleanup(room);

    return {
      roomId,
      hostToken,
      hasPin: room.settings.hasPin,
      controlMode,
    };
  }

  verifyPin(room: Room, pin?: string): { ok: true } | { ok: false; code: "PIN_REQUIRED" | "INVALID_PIN" } {
    if (!room.pinHash || !room.pinSalt) return { ok: true };
    if (!pin) return { ok: false, code: "PIN_REQUIRED" };
    const candidate = hashSecret(pin, room.pinSalt);
    if (!safeEqualHex(candidate, room.pinHash)) {
      return { ok: false, code: "INVALID_PIN" };
    }
    return { ok: true };
  }

  verifyHostToken(room: Room, token?: string): boolean {
    if (!token) return false;
    const candidate = hashSecret(token, room.id);
    return safeEqualHex(candidate, room.hostTokenHash);
  }

  getSnapshot(room: Room): SyncStateSnapshot {
    return {
      version: room.version,
      media: room.media,
      playback: { ...room.playback },
      settings: { ...room.settings },
      subtitle: room.subtitle,
    };
  }

  getParticipants(room: Room): Participant[] {
    return Array.from(room.clients.values())
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((c) => ({
        id: c.id,
        nickname: c.nickname,
        isHost: c.isHost,
        isBuffering: c.isBuffering,
        joinedAt: c.joinedAt,
        localMediaMismatch: c.localMediaMismatch,
        localMediaReady: c.localMediaReady,
        inVoice: c.inVoice,
        isMuted: c.isMuted,
        inCam: c.inCam,
      }));
  }

  joinRoom(params: {
    roomId: string;
    nickname: string;
    pin?: string;
    hostToken?: string;
    send: (msg: ServerMessage) => void;
  }):
    | { ok: true; room: Room; client: ConnectedClient; issuedHostToken?: string }
    | { ok: false; code: "ROOM_NOT_FOUND" | "PIN_REQUIRED" | "INVALID_PIN" | "ROOM_FULL"; message: string } {
    const room = this.rooms.get(params.roomId);
    if (!room) {
      return {
        ok: false,
        code: "ROOM_NOT_FOUND",
        message: "Ruang tidak ditemukan atau sudah berakhir.",
      };
    }

    if (room.clients.size >= MAX_PARTICIPANTS_PER_ROOM) {
      return {
        ok: false,
        code: "ROOM_FULL",
        message: "Ruang sudah penuh (maksimal 32 peserta).",
      };
    }

    const isHostTokenValid = this.verifyHostToken(room, params.hostToken);

    // Host recovering session bypasses PIN prompt only with valid hostToken
    if (!isHostTokenValid) {
      const pinCheck = this.verifyPin(room, params.pin);
      if (!pinCheck.ok) {
        return {
          ok: false,
          code: pinCheck.code,
          message:
            pinCheck.code === "PIN_REQUIRED"
              ? "Ruang ini dilindungi PIN. Masukkan PIN 4 sampai 6 digit."
              : "PIN ruang tidak sesuai. Periksa kembali angka PIN.",
        };
      }
    }

    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
      room.cleanupTimer = null;
    }

    // Check if this client recovers host status
    let isHost = false;
    let issuedHostToken: string | undefined;

    if (isHostTokenValid) {
      // Demote any duplicate host flag if host reconnected cleanly
      for (const existing of room.clients.values()) {
        existing.isHost = false;
      }
      isHost = true;
      issuedHostToken = params.hostToken;
      if (room.hostTransferTimer) {
        clearTimeout(room.hostTransferTimer);
        room.hostTransferTimer = null;
      }
    }

    const client: ConnectedClient = {
      id: nanoid(8),
      roomId: room.id,
      nickname: params.nickname,
      isHost,
      isBuffering: false,
      joinedAt: Date.now(),
      localMediaMismatch: false,
      localMediaReady: false,
      inVoice: false,
      isMuted: true,
      inCam: false,
      send: params.send,
      actionTimestamps: [],
    };

    room.clients.set(client.id, client);

    const joinNotice: ChatMessagePayload = {
      id: nanoid(8),
      senderId: "system",
      senderName: "Sistem",
      text: `${client.nickname} bergabung ke ruang.`,
      timestamp: Date.now(),
      isSystem: true,
    };
    this.appendMessage(room, joinNotice);

    return { ok: true, room, client, issuedHostToken };
  }

  leaveRoom(roomId: string, clientId: string): {
    room: Room | undefined;
    leftClient: ConnectedClient | undefined;
  } {
    const room = this.rooms.get(roomId);
    if (!room) return { room: undefined, leftClient: undefined };

    const leftClient = room.clients.get(clientId);
    if (!leftClient) return { room, leftClient: undefined };

    room.clients.delete(clientId);

    const leaveNotice: ChatMessagePayload = {
      id: nanoid(8),
      senderId: "system",
      senderName: "Sistem",
      text: `${leftClient.nickname} keluar dari ruang.`,
      timestamp: Date.now(),
      isSystem: true,
    };
    this.appendMessage(room, leaveNotice);

    this.broadcast(room, {
      type: "CHAT_MESSAGE",
      message: leaveNotice,
    });

    this.broadcast(room, {
      type: "PARTICIPANTS_UPDATED",
      participants: this.getParticipants(room),
    });

    if (room.screenSharerId === leftClient.id) {
      room.screenSharerId = null;
      room.screenSharerName = null;
      this.broadcast(room, {
        type: "SCREEN_SHARE_STATE",
        sharerId: null,
        sharerName: null,
      });
    }

    if (leftClient.isHost && room.clients.size > 0) {
      this.scheduleHostTransfer(room);
    }

    if (room.clients.size === 0) {
      this.scheduleEmptyCleanup(room);
    }

    return { room, leftClient };
  }

  private scheduleHostTransfer(room: Room): void {
    if (room.hostTransferTimer) {
      clearTimeout(room.hostTransferTimer);
    }
    room.hostTransferTimer = setTimeout(() => {
      room.hostTransferTimer = null;
      const hasHost = Array.from(room.clients.values()).some((c) => c.isHost);
      if (hasHost || room.clients.size === 0) return;

      const earliest = Array.from(room.clients.values()).sort((a, b) => a.joinedAt - b.joinedAt)[0];
      if (!earliest) return;

      earliest.isHost = true;
      const newToken = randomBytes(24).toString("hex");
      room.hostTokenHash = hashSecret(newToken, room.id);

      const sysMsg: ChatMessagePayload = {
        id: nanoid(8),
        senderId: "system",
        senderName: "Sistem",
        text: `${earliest.nickname} sekarang menjadi host ruang.`,
        timestamp: Date.now(),
        isSystem: true,
      };
      this.appendMessage(room, sysMsg);

      this.broadcast(room, {
        type: "PARTICIPANTS_UPDATED",
        participants: this.getParticipants(room),
        newHostId: earliest.id,
      });
      this.broadcast(room, {
        type: "CHAT_MESSAGE",
        message: sysMsg,
      });
      earliest.send({
        type: "ROOM_JOINED",
        roomId: room.id,
        selfId: earliest.id,
        isHost: true,
        hostToken: newToken,
        serverTs: Date.now(),
        participants: this.getParticipants(room),
        state: this.getSnapshot(room),
        recentMessages: room.recentMessages,
      });
    }, this.hostGraceMs);
  }

  private scheduleEmptyCleanup(room: Room): void {
    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
    }
    room.cleanupTimer = setTimeout(() => {
      if (room.clients.size === 0) {
        if (room.hostTransferTimer) {
          clearTimeout(room.hostTransferTimer);
          room.hostTransferTimer = null;
        }
        this.rooms.delete(room.id);
        this.onRoomExpired?.(room.id);
      }
    }, this.emptyGraceMs);
  }

  canControlPlayback(room: Room, client: ConnectedClient): boolean {
    return client.isHost || room.settings.controlMode === "democracy";
  }

  bumpVersion(room: Room): number {
    room.version += 1;
    return room.version;
  }

  appendMessage(room: Room, message: ChatMessagePayload): void {
    room.recentMessages.push(message);
    if (room.recentMessages.length > MAX_RECENT_MESSAGES) {
      room.recentMessages.shift();
    }
  }

  broadcast(room: Room, message: ServerMessage, excludeClientId?: string): void {
    for (const client of room.clients.values()) {
      if (excludeClientId && client.id === excludeClientId) continue;
      client.send(message);
    }
  }

  broadcastPlaylist(room: Room): void {
    this.broadcast(room, {
      type: "PLAYLIST_UPDATED",
      playlist: room.playlist,
    });
  }

  pushSystemMessage(room: Room, text: string): ChatMessagePayload {
    const sysMsg: ChatMessagePayload = {
      id: nanoid(10),
      senderId: "system",
      senderName: "Sistem",
      text,
      timestamp: Date.now(),
      isSystem: true,
    };
    this.appendMessage(room, sysMsg);
    return sysMsg;
  }

  addPlaylistItem(
    room: Room,
    media: MediaDescriptor,
    actor: ConnectedClient
  ): { item: PlaylistItem } | { error: string } {
    const duplicate = room.playlist.some(
      (existing) => existing.media.adapter === media.adapter && existing.media.mediaId === media.mediaId
    );
    if (duplicate) {
      return { error: "Video tersebut sudah ada di dalam playlist." };
    }
    if (room.playlist.length >= MAX_PLAYLIST_ITEMS) {
      return { error: "Playlist penuh (maksimal 50 video)." };
    }
    const item: PlaylistItem = {
      id: nanoid(10),
      media,
      addedBy: actor.nickname,
      addedAt: Date.now(),
    };
    room.playlist.push(item);
    return { item };
  }

  removePlaylistItem(room: Room, itemId: string): boolean {
    const idx = room.playlist.findIndex((i) => i.id === itemId);
    if (idx === -1) return false;
    room.playlist.splice(idx, 1);
    return true;
  }

  getPlaylistItem(room: Room, itemId?: string): PlaylistItem | null {
    if (room.playlist.length === 0) return null;
    if (itemId) {
      return room.playlist.find((i) => i.id === itemId) ?? null;
    }
    const currentMedia = room.media;
    if (currentMedia) {
      const curIdx = room.playlist.findIndex(
        (i) => i.media.adapter === currentMedia.adapter && i.media.mediaId === currentMedia.mediaId
      );
      if (curIdx !== -1) {
        const nextIdx = (curIdx + 1) % room.playlist.length;
        return room.playlist[nextIdx] ?? null;
      }
    }
    return room.playlist[0] ?? null;
  }

  broadcastSyncState(room: Room, actor?: ConnectedClient): void {
    this.broadcast(room, {
      type: "SYNC_STATE",
      version: room.version,
      media: room.media,
      playback: { ...room.playback },
      settings: { ...room.settings },
      subtitle: room.subtitle,
      actorId: actor?.id,
      actorName: actor?.nickname,
    });
  }

  checkRateLimit(client: ConnectedClient, maxPerSecond = 5): boolean {
    const now = Date.now();
    const windowStart = now - 1000;
    client.actionTimestamps = client.actionTimestamps.filter((ts) => ts >= windowStart);
    if (client.actionTimestamps.length >= maxPerSecond) {
      return false;
    }
    client.actionTimestamps.push(now);
    return true;
  }

  endRoom(roomId: string, hostClient: ConnectedClient): boolean {
    const room = this.rooms.get(roomId);
    if (!room) return false;
    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
      room.cleanupTimer = null;
    }
    if (room.hostTransferTimer) {
      clearTimeout(room.hostTransferTimer);
      room.hostTransferTimer = null;
    }
    this.broadcast(room, {
      type: "ROOM_ENDED",
      hostName: hostClient.nickname,
      reason: `Host (${hostClient.nickname}) telah mematikan siaran dan menutup ruang ini.`,
    });
    room.clients.clear();
    this.rooms.delete(roomId);
    this.onRoomExpired?.(roomId);
    return true;
  }

  dispose(): void {
    for (const room of this.rooms.values()) {
      if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
      if (room.hostTransferTimer) clearTimeout(room.hostTransferTimer);
    }
    this.rooms.clear();
  }
}
