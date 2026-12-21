import { create } from "zustand";
import {
  safeParseServerMessage,
  type ChatMessagePayload,
  type ClientMessage,
  type ControlMode,
  type MediaDescriptor,
  type Participant,
  type PlaybackState,
  type PlaylistItem,
  type ReactionEmoji,
  type RoomSettings,
  type SubtitlePayload,
} from "@syncroom/protocol";
import {
  ClockEstimator,
  VersionGate,
  evaluateDriftCorrection,
  type DriftAction,
} from "@syncroom/sync-engine";
import type { FloatingReactionItem } from "@syncroom/ui";
import { getWsUrl, loadHostToken, saveHostToken } from "../lib/api.js";
import { ScreenShareManager } from "../lib/screen-share.js";
import type { OcrStatus } from "../lib/privacy-ocr.js";
import {
  createHostBroadcastAlert,
  type ContentSafetyAlert,
} from "../lib/content-safety.js";
import { VoiceChatManager } from "../lib/voice-chat.js";
import { FaceCamManager } from "../lib/face-cam.js";
import { playChatNotificationSound } from "../lib/notification-sound.js";
import { refreshIceServers } from "../lib/ice-config.js";

export type ConnectionStatus = "idle" | "connecting" | "connected" | "error" | "closed" | "ended";
export type SyncHealth = "idle" | "synced" | "soft-sync" | "hard-seek";
export const CAM_OVERLAY_MIN_WIDTH = 96;
export const CAM_OVERLAY_MAX_WIDTH = 240;
export const CAM_OVERLAY_DEFAULT_WIDTH = 160;
export type CamOverlaySize = "sm" | "md" | "lg";
export const CAM_OVERLAY_PRESETS: Record<CamOverlaySize, number> = {
  sm: 112,
  md: 160,
  lg: 220,
};

interface RoomStoreState {
  status: ConnectionStatus;
  roomId: string | null;
  selfId: string | null;
  nickname: string;
  isHost: boolean;
  errorMessage: string | null;
  errorCode: string | null;
  roomEndedReason: string | null;

  participants: Participant[];
  messages: ChatMessagePayload[];
  reactions: FloatingReactionItem[];
  typingUsers: Record<string, string>;
  unreadChatCount: number;
  isChatTabOpen: boolean;

  media: MediaDescriptor | null;
  playback: PlaybackState;
  settings: RoomSettings;
  subtitle: SubtitlePayload | null;
  playlist: PlaylistItem[];
  version: number;

  syncHealth: SyncHealth;
  lastDriftMs: number;
  rttMs: number;

  screenSharerId: string | null;
  screenSharerName: string | null;
  screenStream: MediaStream | null;
  privacyBlurEnabled: boolean;
  ocrStatus: OcrStatus;
  contentSafetyEnabled: boolean;
  contentSafetyAlert: ContentSafetyAlert | null;

  inVoice: boolean;
  isMicMuted: boolean;
  isAnyoneSpeaking: boolean;
  autoDucking: boolean;

  inCam: boolean;
  localCamStream: MediaStream | null;
  remoteCamStreams: Record<string, MediaStream>;
  showCamOverlay: boolean;
  camOverlayWidth: number;

  connect: (params: { roomId: string; nickname: string; pin?: string }) => void;
  disconnect: () => void;
  send: (msg: ClientMessage) => void;
  sendControlPlay: (mediaTime: number) => void;
  sendControlPause: (mediaTime: number) => void;
  sendControlSeek: (mediaTime: number, isPlaying?: boolean) => void;
  sendMedia: (media: MediaDescriptor) => void;
  addToPlaylist: (media: MediaDescriptor) => void;
  removeFromPlaylist: (itemId: string) => void;
  playPlaylistItem: (itemId: string) => void;
  playNextFromPlaylist: () => void;
  sendChat: (text: string) => void;
  sendTyping: (isTyping: boolean) => void;
  setChatTabOpen: (isOpen: boolean) => void;
  sendReaction: (emoji: ReactionEmoji) => void;
  sendSettings: (settings: { controlMode?: ControlMode; waitForBuffering?: boolean }) => void;
  sendSubtitle: (label: string, vttContent: string) => void;
  clearSubtitle: () => void;
  sendBuffering: (isBuffering: boolean, mediaTime: number) => void;
  sendLocalMediaStatus: (ready: boolean, mismatch: boolean) => void;
  startScreenShare: () => Promise<void>;
  stopScreenShare: () => void;
  setPrivacyBlurEnabled: (enabled: boolean) => void;
  setContentSafetyEnabled: (enabled: boolean) => void;
  triggerContentSafetyAlert: (alert: ContentSafetyAlert, broadcastToRoom?: boolean) => void;
  dismissContentSafetyAlert: (withCooldownMs?: number) => void;
  joinVoice: () => Promise<void>;
  leaveVoice: () => void;
  toggleMicMute: () => void;
  setAutoDucking: (enabled: boolean) => void;
  startCam: () => Promise<void>;
  stopCam: () => void;
  setShowCamOverlay: (enabled: boolean) => void;
  setCamOverlayWidth: (width: number) => void;
  endRoom: () => void;
  evaluateDrift: (localTimeSec: number, durationSec: number) => DriftAction;
  clearError: () => void;
}

const DEFAULT_PLAYBACK: PlaybackState = {
  isPlaying: false,
  anchorMediaTime: 0,
  anchorServerTs: Date.now(),
  playbackRate: 1.0,
};

const DEFAULT_SETTINGS: RoomSettings = {
  controlMode: "host-only",
  waitForBuffering: true,
  hasPin: false,
};

// Module-scoped non-serializable networking & sync engine instances
let activeWs: WebSocket | null = null;
let pingTimer: number | null = null;
let isSoftSyncing = false;
let screenManager: ScreenShareManager | null = null;
let voiceManager: VoiceChatManager | null = null;
let camManager: FaceCamManager | null = null;
const typingExpiryTimers = new Map<string, number>();

function clearTypingTimer(senderId: string): void {
  const existing = typingExpiryTimers.get(senderId);
  if (existing !== undefined) {
    window.clearTimeout(existing);
    typingExpiryTimers.delete(senderId);
  }
}

function notifyAndroidForegroundService(action: "start" | "stop", roomId?: string): void {
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        getPlatform?: () => string;
        Plugins?: {
          SyncRoomPlayer?: {
            startVoiceForegroundService?: (opts: { roomId: string }) => Promise<void>;
            stopVoiceForegroundService?: () => Promise<void>;
          };
        };
      };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.() || cap.getPlatform?.() !== "android") return;
  const plugin = cap.Plugins?.SyncRoomPlayer;
  if (action === "start" && roomId) {
    void plugin?.startVoiceForegroundService?.({ roomId }).catch(() => undefined);
  } else if (action === "stop") {
    void plugin?.stopVoiceForegroundService?.().catch(() => undefined);
  }
}
const clockEstimator = new ClockEstimator(5);
const versionGate = new VersionGate();

function clearTimers(): void {
  if (pingTimer !== null) {
    window.clearInterval(pingTimer);
    pingTimer = null;
  }
}

function sendPingBurst(ws: WebSocket): void {
  const sendOne = () => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "PING", clientTs: Date.now() }));
    }
  };
  sendOne();
  window.setTimeout(sendOne, 250);
  window.setTimeout(sendOne, 500);
}

export const useRoomStore = create<RoomStoreState>((set, get) => ({
  status: "idle",
  roomId: null,
  selfId: null,
  nickname: "",
  isHost: false,
  errorMessage: null,
  errorCode: null,
  roomEndedReason: null,

  participants: [],
  messages: [],
  reactions: [],
  typingUsers: {},
  unreadChatCount: 0,
  isChatTabOpen: true,

  media: null,
  playback: DEFAULT_PLAYBACK,
  settings: DEFAULT_SETTINGS,
  subtitle: null,
  playlist: [],
  version: 0,

  syncHealth: "idle",
  lastDriftMs: 0,
  rttMs: 0,

  screenSharerId: null,
  screenSharerName: null,
  screenStream: null,
  privacyBlurEnabled: false,
  ocrStatus: { state: "idle", wordCount: 0, redactedCount: 0, errorMessage: null },
  contentSafetyEnabled: (() => {
    try {
      const saved = localStorage.getItem("ldrroom_content_safety");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  })(),
  contentSafetyAlert: null,

  inVoice: false,
  isMicMuted: false,
  isAnyoneSpeaking: false,
  autoDucking: true,

  inCam: false,
  localCamStream: null,
  remoteCamStreams: {},
  showCamOverlay: true,
  camOverlayWidth: CAM_OVERLAY_DEFAULT_WIDTH,

  connect: ({ roomId, nickname, pin }) => {
    // Clean up any existing connection first
    get().disconnect();

    camManager = new FaceCamManager({
      sendSignal: (targetId, signal) => {
        get().send({ type: "CAM_SIGNAL", targetId, signal });
      },
      onRemoteStreamsChange: (streams) => {
        set({ remoteCamStreams: streams });
      },
    });

    voiceManager = new VoiceChatManager({
      sendSignal: (targetId, signal) => {
        get().send({ type: "VOICE_SIGNAL", targetId, signal });
      },
      onSpeakingChange: (isAnyoneSpeaking) => {
        set({ isAnyoneSpeaking });
      },
    });

    screenManager = new ScreenShareManager({
      sendSignal: (targetId, signal) => {
        get().send({ type: "RTC_SIGNAL", targetId, signal });
      },
      onRemoteStream: (stream) => {
        set({ screenStream: stream });
      },
      onLocalStopped: () => {
        get().send({ type: "SCREEN_SHARE_STATE", isSharing: false });
        set({
          screenSharerId: null,
          screenSharerName: null,
          screenStream: null,
          contentSafetyAlert: null,
          ocrStatus: { state: "idle", wordCount: 0, redactedCount: 0, errorMessage: null },
        });
      },
      onOcrStatus: (ocrStatus) => {
        set({ ocrStatus });
      },
      onSafetyAlert: (alert) => {
        get().triggerContentSafetyAlert(alert, true);
      },
    });

    clockEstimator.reset();
    versionGate.reset();
    isSoftSyncing = false;
    void refreshIceServers();

    set({
      status: "connecting",
      roomId,
      nickname,
      errorMessage: null,
      errorCode: null,
      roomEndedReason: null,
      syncHealth: "idle",
    });

    const ws = new WebSocket(getWsUrl());
    activeWs = ws;

    ws.onopen = () => {
      if (activeWs !== ws) return;
      const hostToken = loadHostToken(roomId);
      const joinMsg: ClientMessage = {
        type: "JOIN_ROOM",
        roomId,
        nickname,
        ...(pin ? { pin } : {}),
        ...(hostToken ? { hostToken } : {}),
      };
      ws.send(JSON.stringify(joinMsg));
    };

    ws.onmessage = (event) => {
      if (activeWs !== ws) return;
      const raw = typeof event.data === "string" ? event.data : "";
      const parsed = safeParseServerMessage(raw);
      if (!parsed.ok) return;

      const msg = parsed.data;
      switch (msg.type) {
        case "ROOM_JOINED": {
          if (msg.hostToken) {
            saveHostToken(msg.roomId, msg.hostToken);
          }
          versionGate.reset();
          versionGate.accept(msg.state.version);

          set({
            status: "connected",
            roomId: msg.roomId,
            selfId: msg.selfId,
            isHost: msg.isHost,
            participants: msg.participants,
            playlist: msg.playlist ?? [],
            messages: msg.recentMessages,
            media: msg.state.media,
            playback: msg.state.playback,
            settings: msg.state.settings,
            subtitle: msg.state.subtitle,
            version: msg.state.version,
            syncHealth: "synced",
            errorMessage: null,
            errorCode: null,
            screenSharerId: msg.screenSharerId ?? null,
            screenSharerName: msg.screenSharerName ?? null,
          });

          sendPingBurst(ws);
          clearTimers();
          pingTimer = window.setInterval(() => sendPingBurst(ws), 60_000);
          break;
        }

        case "PONG": {
          clockEstimator.recordSample(msg.clientTs, msg.serverTs, Date.now());
          set({ rttMs: Math.round(clockEstimator.getRttMs()) });
          break;
        }

        case "SYNC_STATE": {
          if (!versionGate.accept(msg.version)) return;
          set({
            version: msg.version,
            media: msg.media,
            playback: msg.playback,
            settings: msg.settings,
            subtitle: msg.subtitle,
          });
          break;
        }

        case "PARTICIPANTS_UPDATED": {
          const selfId = get().selfId;
          const prevParticipants = get().participants;
          const selfParticipant = msg.participants.find((p) => p.id === selfId);
          set({
            participants: msg.participants,
            isHost: selfParticipant ? selfParticipant.isHost : get().isHost,
          });

          // If we are actively sharing our screen, send a WebRTC offer to newly joined peers
          if (screenManager?.getLocalStream() && selfId) {
            const prevIds = new Set(prevParticipants.map((p) => p.id));
            for (const p of msg.participants) {
              if (p.id !== selfId && !prevIds.has(p.id)) {
                void screenManager.callPeer(p.id).catch(() => undefined);
              }
            }
          }

          // If we are in voice, call newly joined peers so they can hear us
          if (voiceManager?.isJoined() && selfId) {
            const prevVoiceIds = new Set(prevParticipants.map((p) => p.id));
            for (const p of msg.participants) {
              if (p.id !== selfId && !prevVoiceIds.has(p.id)) {
                void voiceManager.callPeer(p.id).catch(() => undefined);
              }
            }
          }

          // Close voice peers only when a participant actually leaves the room
          // (so speakers remain audible to listeners who turned off their mic)
          if (voiceManager && selfId) {
            const roomIds = new Set(msg.participants.map((p) => p.id));
            for (const prev of prevParticipants) {
              if (!roomIds.has(prev.id) && prev.id !== selfId) {
                voiceManager.closePeer(prev.id);
              }
            }
          }

          // Connect/cleanup camera peers
          if (camManager && selfId) {
            const activeCamIds = new Set(msg.participants.filter((p) => p.inCam).map((p) => p.id));
            const prevIds = new Set(prevParticipants.map((p) => p.id));
            if (camManager.getLocalStream()) {
              for (const p of msg.participants) {
                if (p.id !== selfId && !prevIds.has(p.id)) {
                  void camManager.callPeer(p.id).catch(() => undefined);
                }
              }
            }
            for (const prev of prevParticipants) {
              if (prev.inCam && !activeCamIds.has(prev.id) && prev.id !== selfId) {
                camManager.closePeer(prev.id);
              }
            }
          }
          break;
        }

        case "CHAT_MESSAGE": {
          const { selfId, isChatTabOpen } = get();
          const isIncoming = !msg.message.isSystem && msg.message.senderId !== selfId;
          if (isIncoming) {
            playChatNotificationSound();
            clearTypingTimer(msg.message.senderId);
          }
          set((state) => {
            const nextTyping = isIncoming
              ? Object.fromEntries(
                  Object.entries(state.typingUsers).filter(([id]) => id !== msg.message.senderId)
                )
              : state.typingUsers;
            return {
              messages: [...state.messages.slice(-149), msg.message],
              typingUsers: nextTyping,
              unreadChatCount:
                isIncoming && !isChatTabOpen
                  ? state.unreadChatCount + 1
                  : state.unreadChatCount,
            };
          });
          break;
        }

        case "PLAYLIST_UPDATED": {
          set({ playlist: msg.playlist });
          break;
        }

        case "TYPING_STATE": {
          if (msg.senderId === get().selfId) break;
          clearTypingTimer(msg.senderId);
          if (msg.isTyping) {
            set((state) => ({
              typingUsers: { ...state.typingUsers, [msg.senderId]: msg.senderName },
            }));
            const timer = window.setTimeout(() => {
              typingExpiryTimers.delete(msg.senderId);
              set((state) => {
                if (!(msg.senderId in state.typingUsers)) return state;
                const next = { ...state.typingUsers };
                delete next[msg.senderId];
                return { typingUsers: next };
              });
            }, 4500);
            typingExpiryTimers.set(msg.senderId, timer);
          } else {
            set((state) => {
              if (!(msg.senderId in state.typingUsers)) return state;
              const next = { ...state.typingUsers };
              delete next[msg.senderId];
              return { typingUsers: next };
            });
          }
          break;
        }

        case "REACTION_BROADCAST": {
          const item: FloatingReactionItem = {
            id: msg.id,
            emoji: msg.emoji,
            senderName: msg.senderName,
            offsetRightPct: 6 + Math.floor(Math.random() * 48),
          };
          set((state) => ({
            reactions: [...state.reactions.slice(-15), item],
          }));
          window.setTimeout(() => {
            set((state) => ({
              reactions: state.reactions.filter((r) => r.id !== item.id),
            }));
          }, 2700);
          break;
        }

        case "SCREEN_SHARE_STATE": {
          const selfId = get().selfId;
          if (!msg.sharerId) {
            if (screenManager && get().screenSharerId !== selfId) {
              screenManager.closeAllPeers();
            }
            set({
              screenSharerId: null,
              screenSharerName: null,
              screenStream: screenManager?.getLocalStream() ?? null,
              contentSafetyAlert: null,
            });
          } else {
            set({ screenSharerId: msg.sharerId, screenSharerName: msg.sharerName });
          }
          break;
        }

        case "CONTENT_SAFETY_ALERT": {
          if (!get().contentSafetyEnabled && msg.category !== "csam") break;
          const existing = get().contentSafetyAlert;
          if (existing && existing.category === msg.category && Date.now() - existing.detectedAt < 5000) {
            break;
          }
          set({
            contentSafetyAlert: createHostBroadcastAlert({
              category: msg.category,
              reason: msg.reason,
              confidence: msg.confidence,
            }),
          });
          break;
        }

        case "RTC_SIGNAL": {
          if (screenManager) {
            void screenManager.handleSignal(msg.fromId, msg.signal).catch(() => undefined);
          }
          break;
        }

        case "VOICE_SIGNAL": {
          if (voiceManager) {
            void voiceManager.handleSignal(msg.fromId, msg.signal).catch(() => undefined);
          }
          break;
        }

        case "CAM_SIGNAL": {
          if (camManager) {
            void camManager.handleSignal(msg.fromId, msg.signal).catch(() => undefined);
          }
          break;
        }

        case "ROOM_ENDED": {
          clearTimers();
          screenManager?.stopLocalShare();
          screenManager = null;
          voiceManager?.leave();
          voiceManager = null;
          camManager?.stopLocalCam();
          camManager = null;
          notifyAndroidForegroundService("stop");
          set({
            status: "ended",
            roomEndedReason: msg.reason,
            screenSharerId: null,
            screenSharerName: null,
            screenStream: null,
            inVoice: false,
            isMicMuted: false,
            isAnyoneSpeaking: false,
            inCam: false,
            localCamStream: null,
            remoteCamStreams: {},
            media: null,
            syncHealth: "idle",
          });
          break;
        }

        case "ERROR": {
          const isFatalJoinError =
            msg.code === "ROOM_NOT_FOUND" ||
            msg.code === "INVALID_PIN" ||
            msg.code === "PIN_REQUIRED" ||
            msg.code === "ROOM_FULL";

          set({
            status: isFatalJoinError ? "error" : get().status,
            errorCode: msg.code,
            errorMessage: msg.message,
          });
          break;
        }
      }
    };

    ws.onerror = () => {
      if (activeWs !== ws) return;
      set({
        status: "error",
        errorMessage: "Koneksi ke server SyncRoom terganggu. Pastikan server berjalan lalu muat ulang.",
      });
    };

    ws.onclose = () => {
      if (activeWs !== ws) return;
      clearTimers();
      if (get().status === "connected") {
        set({
          status: "closed",
          syncHealth: "idle",
          errorMessage: "Koneksi WebSocket terputus dari server.",
        });
      }
    };
  },

  disconnect: () => {
    clearTimers();
    screenManager?.stopLocalShare();
    screenManager = null;
    voiceManager?.leave();
    voiceManager = null;
    camManager?.stopLocalCam();
    camManager = null;
    notifyAndroidForegroundService("stop");
    if (activeWs) {
      const prev = activeWs;
      activeWs = null;
      prev.onclose = null;
      prev.onmessage = null;
      prev.onerror = null;
      prev.close();
    }
    set({
      status: "idle",
      roomId: null,
      selfId: null,
      isHost: false,
      participants: [],
      messages: [],
      reactions: [],
      media: null,
      playback: DEFAULT_PLAYBACK,
      settings: DEFAULT_SETTINGS,
      subtitle: null,
      version: 0,
      syncHealth: "idle",
      lastDriftMs: 0,
      screenSharerId: null,
      screenSharerName: null,
      screenStream: null,
      inVoice: false,
      isMicMuted: false,
      isAnyoneSpeaking: false,
      inCam: false,
      localCamStream: null,
      remoteCamStreams: {},
    });
  },

  send: (msg) => {
    if (activeWs && activeWs.readyState === WebSocket.OPEN) {
      activeWs.send(JSON.stringify(msg));
    }
  },

  sendControlPlay: (mediaTime) => {
    const safeTime = Math.max(0, mediaTime);
    set((state) => ({
      playback: {
        ...state.playback,
        isPlaying: true,
        anchorMediaTime: safeTime,
        anchorServerTs: Math.round(clockEstimator.getServerNow(Date.now())),
      },
    }));
    get().send({ type: "CONTROL_PLAY", mediaTime: safeTime });
  },

  sendControlPause: (mediaTime) => {
    const safeTime = Math.max(0, mediaTime);
    set((state) => ({
      playback: {
        ...state.playback,
        isPlaying: false,
        anchorMediaTime: safeTime,
        anchorServerTs: Math.round(clockEstimator.getServerNow(Date.now())),
      },
    }));
    get().send({ type: "CONTROL_PAUSE", mediaTime: safeTime });
  },

  sendControlSeek: (mediaTime, isPlaying) => {
    const safeTime = Math.max(0, mediaTime);
    set((state) => ({
      playback: {
        ...state.playback,
        isPlaying: isPlaying ?? state.playback.isPlaying,
        anchorMediaTime: safeTime,
        anchorServerTs: Math.round(clockEstimator.getServerNow(Date.now())),
      },
    }));
    get().send({
      type: "CONTROL_SEEK",
      mediaTime: safeTime,
      ...(isPlaying !== undefined ? { isPlaying } : {}),
    });
  },

  sendMedia: (media) => {
    get().send({ type: "SET_MEDIA", media });
  },

  addToPlaylist: (media) => {
    get().send({ type: "PLAYLIST_ADD", media });
  },

  removeFromPlaylist: (itemId) => {
    get().send({ type: "PLAYLIST_REMOVE", itemId });
  },

  playPlaylistItem: (itemId) => {
    get().send({ type: "PLAYLIST_PLAY_ITEM", itemId });
  },

  playNextFromPlaylist: () => {
    get().send({ type: "PLAYLIST_NEXT" });
  },

  sendChat: (text) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    get().send({ type: "CHAT_SEND", text: trimmed });
    get().send({ type: "TYPING_STATE", isTyping: false });
  },

  sendTyping: (isTyping) => {
    get().send({ type: "TYPING_STATE", isTyping });
  },

  setChatTabOpen: (isOpen) => {
    set((state) => ({
      isChatTabOpen: isOpen,
      unreadChatCount: isOpen ? 0 : state.unreadChatCount,
    }));
  },

  sendReaction: (emoji) => {
    get().send({ type: "REACTION_SEND", emoji });
  },

  sendSettings: (settings) => {
    get().send({ type: "UPDATE_SETTINGS", ...settings });
  },

  sendSubtitle: (label, vttContent) => {
    get().send({ type: "SUBTITLE_SHARE", label, vttContent });
  },

  clearSubtitle: () => {
    get().send({ type: "SUBTITLE_CLEAR" });
  },

  sendBuffering: (isBuffering, mediaTime) => {
    get().send({ type: "BUFFERING_STATUS", isBuffering, mediaTime: Math.max(0, mediaTime) });
  },

  sendLocalMediaStatus: (ready, mismatch) => {
    get().send({ type: "LOCAL_MEDIA_STATUS", ready, mismatch });
  },

  startScreenShare: async () => {
    if (!screenManager) {
      throw new Error("Koneksi ruang belum siap. Tunggu sampai status Tersinkron.");
    }
    const stream = await screenManager.startLocalShare(
      get().privacyBlurEnabled,
      get().contentSafetyEnabled
    );
    const { selfId, nickname, participants, playback } = get();
    if (playback.isPlaying) {
      get().sendControlPause(playback.anchorMediaTime);
    }
    set({
      screenSharerId: selfId,
      screenSharerName: nickname,
      screenStream: stream,
      contentSafetyAlert: null,
    });
    get().send({ type: "SCREEN_SHARE_STATE", isSharing: true });
    for (const p of participants) {
      if (p.id !== selfId) {
        await screenManager.callPeer(p.id).catch(() => undefined);
      }
    }
  },

  setPrivacyBlurEnabled: (enabled) => {
    set({ privacyBlurEnabled: enabled });
  },

  setContentSafetyEnabled: (enabled) => {
    try {
      localStorage.setItem("ldrroom_content_safety", String(enabled));
    } catch {
      // Ignore storage errors
    }
    set({
      contentSafetyEnabled: enabled,
      ...(enabled ? {} : { contentSafetyAlert: null }),
    });
  },

  triggerContentSafetyAlert: (alert, broadcastToRoom = false) => {
    set({ contentSafetyAlert: alert });
    if (broadcastToRoom) {
      get().send({
        type: "CONTENT_SAFETY_ALERT",
        category: alert.category,
        reason: alert.reason.slice(0, 300),
        confidence: Math.round(Math.max(1, Math.min(100, alert.confidence))),
      });
    }
  },

  dismissContentSafetyAlert: (withCooldownMs = 0) => {
    screenManager?.clearSafetyBlock(withCooldownMs);
    set({ contentSafetyAlert: null });
  },

  stopScreenShare: () => {
    screenManager?.stopLocalShare();
    get().send({ type: "SCREEN_SHARE_STATE", isSharing: false });
    set({
      screenSharerId: null,
      screenSharerName: null,
      screenStream: null,
      contentSafetyAlert: null,
    });
  },

  joinVoice: async () => {
    if (!voiceManager) {
      throw new Error("Koneksi ruang belum siap.");
    }
    await voiceManager.join();
    const { selfId, roomId, participants } = get();
    set({ inVoice: true, isMicMuted: false });
    get().send({ type: "VOICE_STATE", inVoice: true, isMuted: false });
    if (roomId) {
      notifyAndroidForegroundService("start", roomId);
    }
    for (const p of participants) {
      // Call everyone (not only those already in voice) so listeners hear us too
      if (p.id !== selfId) {
        await voiceManager.callPeer(p.id).catch(() => undefined);
      }
    }
  },

  leaveVoice: () => {
    const recoverIds = voiceManager?.leave(true) ?? [];
    notifyAndroidForegroundService("stop");
    set({ inVoice: false, isMicMuted: false, isAnyoneSpeaking: false });
    get().send({ type: "VOICE_STATE", inVoice: false, isMuted: true });
    // Re-open receive-only connections so we keep hearing active speakers
    const { selfId, participants } = get();
    for (const id of recoverIds) {
      if (id !== selfId && participants.some((p) => p.id === id && p.inVoice)) {
        void voiceManager?.callPeer(id).catch(() => undefined);
      }
    }
  },

  toggleMicMute: () => {
    if (!voiceManager || !get().inVoice) return;
    const nextMuted = !get().isMicMuted;
    voiceManager.setMuted(nextMuted);
    set({ isMicMuted: nextMuted });
    get().send({ type: "VOICE_STATE", inVoice: true, isMuted: nextMuted });
  },

  setAutoDucking: (enabled) => {
    set({ autoDucking: enabled });
  },

  startCam: async () => {
    if (!camManager) {
      throw new Error("Koneksi ruang belum siap.");
    }
    const stream = await camManager.startLocalCam();
    const { selfId, participants } = get();
    set({ inCam: true, localCamStream: stream });
    get().send({ type: "CAM_STATE", inCam: true });
    for (const p of participants) {
      if (p.id !== selfId) {
        await camManager.callPeer(p.id).catch(() => undefined);
      }
    }
  },

  stopCam: () => {
    const recoverIds = camManager?.stopLocalCam() ?? [];
    set({ inCam: false, localCamStream: null });
    get().send({ type: "CAM_STATE", inCam: false });
    // Re-open receive-only links so we keep seeing other participants' cameras
    const { selfId, participants } = get();
    for (const id of recoverIds) {
      if (id !== selfId && participants.some((p) => p.id === id && p.inCam)) {
        void camManager?.callPeer(id).catch(() => undefined);
      }
    }
  },

  setShowCamOverlay: (enabled) => {
    set({ showCamOverlay: enabled });
  },

  setCamOverlayWidth: (width) => {
    const clamped = Math.round(
      Math.max(CAM_OVERLAY_MIN_WIDTH, Math.min(CAM_OVERLAY_MAX_WIDTH, width))
    );
    set({ camOverlayWidth: clamped });
  },

  endRoom: () => {
    screenManager?.stopLocalShare();
    voiceManager?.leave();
    camManager?.stopLocalCam();
    notifyAndroidForegroundService("stop");
    get().send({ type: "END_ROOM" });
  },

  evaluateDrift: (localTimeSec, durationSec) => {
    const { playback } = get();
    const serverNowMs = clockEstimator.getServerNow(Date.now());
    const action = evaluateDriftCorrection({
      anchor: playback,
      localTimeSec,
      serverNowMs,
      durationSec: durationSec > 0 ? durationSec : undefined,
      isCurrentlySoftSyncing: isSoftSyncing,
    });

    isSoftSyncing = action.kind === "soft-sync";
    const health: SyncHealth =
      action.kind === "hard-seek"
        ? "hard-seek"
        : action.kind === "soft-sync"
          ? "soft-sync"
          : "synced";

    set({
      syncHealth: health,
      lastDriftMs: Math.round(action.driftMs),
    });

    return action;
  },

  clearError: () => set({ errorMessage: null, errorCode: null }),
}));
