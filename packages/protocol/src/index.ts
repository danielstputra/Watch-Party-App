import { z } from "zod";

export const MAX_SUBTITLE_BYTES = 512 * 1024; // 512 KB
export const MAX_CHAT_LENGTH = 500;
export const MAX_NICKNAME_LENGTH = 32;
export const MIN_PIN_LENGTH = 4;
export const MAX_PIN_LENGTH = 6;
export const DURATION_MISMATCH_THRESHOLD_SEC = 3;

export const ALLOWED_REACTIONS = ["😂", "🔥", "😮", "❤️", "👏", "😢", "👍", "🍿"] as const;
export const ReactionEmojiSchema = z.enum(ALLOWED_REACTIONS);
export type ReactionEmoji = z.infer<typeof ReactionEmojiSchema>;

export const ControlModeSchema = z.enum(["host-only", "democracy"]);
export type ControlMode = z.infer<typeof ControlModeSchema>;

export const ContentSafetyCategorySchema = z.enum([
  "csam",
  "porn",
  "gambling",
  "illegal-drugs",
  "violence",
  "scam-illegal",
]);
export type ContentSafetyCategory = z.infer<typeof ContentSafetyCategorySchema>;

export const AdapterTypeSchema = z.enum(["youtube", "local-file", "direct-url", "vimeo"]);
export type AdapterType = z.infer<typeof AdapterTypeSchema>;

export const MediaDescriptorSchema = z.object({
  adapter: AdapterTypeSchema,
  mediaId: z.string().min(1).max(256),
  title: z.string().min(1).max(200).optional(),
  durationSec: z.number().nonnegative().finite(),
  fingerprint: z.string().min(1).max(128).optional(),
  fileSizeBytes: z.number().int().nonnegative().optional(),
});
export type MediaDescriptor = z.infer<typeof MediaDescriptorSchema>;

export const PlaylistItemSchema = z.object({
  id: z.string().min(1).max(64),
  media: MediaDescriptorSchema,
  addedBy: z.string().min(1).max(MAX_NICKNAME_LENGTH),
  addedAt: z.number().int().nonnegative(),
});
export type PlaylistItem = z.infer<typeof PlaylistItemSchema>;

export const PlaybackStateSchema = z.object({
  isPlaying: z.boolean(),
  anchorMediaTime: z.number().nonnegative().finite(),
  anchorServerTs: z.number().int().nonnegative(),
  playbackRate: z.number().min(0.25).max(4).default(1.0),
});
export type PlaybackState = z.infer<typeof PlaybackStateSchema>;

export const ParticipantSchema = z.object({
  id: z.string().min(1).max(64),
  nickname: z.string().min(1).max(MAX_NICKNAME_LENGTH),
  isHost: z.boolean(),
  isBuffering: z.boolean(),
  joinedAt: z.number().int().nonnegative(),
  localMediaMismatch: z.boolean().default(false),
  localMediaReady: z.boolean().default(false),
  inVoice: z.boolean().default(false),
  isMuted: z.boolean().default(true),
  inCam: z.boolean().default(false),
});
export type Participant = z.infer<typeof ParticipantSchema>;

export const ChatMessagePayloadSchema = z.object({
  id: z.string().min(1).max(64),
  senderId: z.string().min(1).max(64),
  senderName: z.string().min(1).max(MAX_NICKNAME_LENGTH),
  text: z.string().min(1).max(MAX_CHAT_LENGTH),
  timestamp: z.number().int().nonnegative(),
  isSystem: z.boolean().optional(),
});
export type ChatMessagePayload = z.infer<typeof ChatMessagePayloadSchema>;

export const SubtitlePayloadSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(100),
  vttContent: z.string().min(1).refine(
    (content) => new TextEncoder().encode(content).byteLength <= MAX_SUBTITLE_BYTES,
    { message: "Ukuran subtitle melebihi batas 512 KB." }
  ),
  uploadedBy: z.string().min(1).max(MAX_NICKNAME_LENGTH),
  timestamp: z.number().int().nonnegative(),
});
export type SubtitlePayload = z.infer<typeof SubtitlePayloadSchema>;

export const RoomSettingsSchema = z.object({
  controlMode: ControlModeSchema,
  waitForBuffering: z.boolean(),
  hasPin: z.boolean(),
});
export type RoomSettings = z.infer<typeof RoomSettingsSchema>;

export const SyncStateSnapshotSchema = z.object({
  version: z.number().int().nonnegative(),
  media: MediaDescriptorSchema.nullable(),
  playback: PlaybackStateSchema,
  settings: RoomSettingsSchema,
  subtitle: SubtitlePayloadSchema.nullable(),
});
export type SyncStateSnapshot = z.infer<typeof SyncStateSnapshotSchema>;

export const RtcSignalPayloadSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("offer"),
    sdp: z.string().min(1).max(65536),
  }),
  z.object({
    kind: z.literal("answer"),
    sdp: z.string().min(1).max(65536),
  }),
  z.object({
    kind: z.literal("ice-candidate"),
    candidate: z.string().max(4096),
    sdpMid: z.string().nullable().optional(),
    sdpMLineIndex: z.number().int().nullable().optional(),
  }),
]);
export type RtcSignalPayload = z.infer<typeof RtcSignalPayloadSchema>;

// ============================================================================
// Client -> Server Messages
// ============================================================================

export const ClientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("JOIN_ROOM"),
    roomId: z.string().min(4).max(32).regex(/^[a-zA-Z0-9_-]+$/),
    nickname: z.string().trim().min(1).max(MAX_NICKNAME_LENGTH),
    pin: z.string().regex(/^\d{4,6}$/).optional(),
    hostToken: z.string().min(16).max(128).optional(),
  }),
  z.object({
    type: z.literal("PING"),
    clientTs: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("CONTROL_PLAY"),
    mediaTime: z.number().nonnegative().finite(),
  }),
  z.object({
    type: z.literal("CONTROL_PAUSE"),
    mediaTime: z.number().nonnegative().finite(),
  }),
  z.object({
    type: z.literal("CONTROL_SEEK"),
    mediaTime: z.number().nonnegative().finite(),
    isPlaying: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("CONTROL_RATE"),
    playbackRate: z.number().min(0.5).max(2.0),
    mediaTime: z.number().nonnegative().finite(),
  }),
  z.object({
    type: z.literal("SET_MEDIA"),
    media: MediaDescriptorSchema,
  }),
  z.object({
    type: z.literal("LOCAL_MEDIA_STATUS"),
    ready: z.boolean(),
    mismatch: z.boolean(),
  }),
  z.object({
    type: z.literal("BUFFERING_STATUS"),
    isBuffering: z.boolean(),
    mediaTime: z.number().nonnegative().finite(),
  }),
  z.object({
    type: z.literal("UPDATE_SETTINGS"),
    controlMode: ControlModeSchema.optional(),
    waitForBuffering: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("CHAT_SEND"),
    text: z.string().trim().min(1).max(MAX_CHAT_LENGTH),
  }),
  z.object({
    type: z.literal("REACTION_SEND"),
    emoji: ReactionEmojiSchema,
  }),
  z.object({
    type: z.literal("SUBTITLE_SHARE"),
    label: z.string().trim().min(1).max(100),
    vttContent: z.string().min(1).refine(
      (content) => new TextEncoder().encode(content).byteLength <= MAX_SUBTITLE_BYTES,
      { message: "Ukuran subtitle melebihi batas 512 KB." }
    ),
  }),
  z.object({
    type: z.literal("SUBTITLE_CLEAR"),
  }),
  z.object({
    type: z.literal("SCREEN_SHARE_STATE"),
    isSharing: z.boolean(),
  }),
  z.object({
    type: z.literal("RTC_SIGNAL"),
    targetId: z.string().min(1).max(64),
    signal: RtcSignalPayloadSchema,
  }),
  z.object({
    type: z.literal("END_ROOM"),
  }),
  z.object({
    type: z.literal("VOICE_STATE"),
    inVoice: z.boolean(),
    isMuted: z.boolean(),
  }),
  z.object({
    type: z.literal("VOICE_SIGNAL"),
    targetId: z.string().min(1).max(64),
    signal: RtcSignalPayloadSchema,
  }),
  z.object({
    type: z.literal("CAM_STATE"),
    inCam: z.boolean(),
  }),
  z.object({
    type: z.literal("CAM_SIGNAL"),
    targetId: z.string().min(1).max(64),
    signal: RtcSignalPayloadSchema,
  }),
  z.object({
    type: z.literal("TYPING_STATE"),
    isTyping: z.boolean(),
  }),
  z.object({
    type: z.literal("PLAYLIST_ADD"),
    media: MediaDescriptorSchema,
  }),
  z.object({
    type: z.literal("PLAYLIST_REMOVE"),
    itemId: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal("PLAYLIST_PLAY_ITEM"),
    itemId: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal("PLAYLIST_NEXT"),
  }),
  z.object({
    type: z.literal("CONTENT_SAFETY_ALERT"),
    category: ContentSafetyCategorySchema,
    reason: z.string().trim().min(1).max(300),
    confidence: z.number().min(1).max(100),
  }),
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

// ============================================================================
// Server -> Client Messages
// ============================================================================

export const ErrorCodeSchema = z.enum([
  "ROOM_NOT_FOUND",
  "INVALID_PIN",
  "PIN_REQUIRED",
  "RATE_LIMITED",
  "NOT_AUTHORIZED",
  "INVALID_PAYLOAD",
  "ROOM_FULL",
  "SUBTITLE_TOO_LARGE",
  "INTERNAL_ERROR",
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ServerMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ROOM_JOINED"),
    roomId: z.string(),
    selfId: z.string(),
    isHost: z.boolean(),
    hostToken: z.string().optional(),
    serverTs: z.number().int().nonnegative(),
    participants: z.array(ParticipantSchema),
    state: SyncStateSnapshotSchema,
    recentMessages: z.array(ChatMessagePayloadSchema),
    screenSharerId: z.string().nullable().optional(),
    screenSharerName: z.string().nullable().optional(),
    playlist: z.array(PlaylistItemSchema).optional(),
  }),
  z.object({
    type: z.literal("PONG"),
    clientTs: z.number().int().nonnegative(),
    serverTs: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("SYNC_STATE"),
    version: z.number().int().nonnegative(),
    media: MediaDescriptorSchema.nullable(),
    playback: PlaybackStateSchema,
    settings: RoomSettingsSchema,
    subtitle: SubtitlePayloadSchema.nullable(),
    actorId: z.string().optional(),
    actorName: z.string().optional(),
  }),
  z.object({
    type: z.literal("PARTICIPANTS_UPDATED"),
    participants: z.array(ParticipantSchema),
    newHostId: z.string().optional(),
  }),
  z.object({
    type: z.literal("CHAT_MESSAGE"),
    message: ChatMessagePayloadSchema,
  }),
  z.object({
    type: z.literal("REACTION_BROADCAST"),
    id: z.string(),
    senderId: z.string(),
    senderName: z.string(),
    emoji: ReactionEmojiSchema,
    timestamp: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("SCREEN_SHARE_STATE"),
    sharerId: z.string().nullable(),
    sharerName: z.string().nullable(),
  }),
  z.object({
    type: z.literal("RTC_SIGNAL"),
    fromId: z.string(),
    fromName: z.string(),
    signal: RtcSignalPayloadSchema,
  }),
  z.object({
    type: z.literal("ROOM_ENDED"),
    hostName: z.string(),
    reason: z.string(),
  }),
  z.object({
    type: z.literal("VOICE_SIGNAL"),
    fromId: z.string(),
    fromName: z.string(),
    signal: RtcSignalPayloadSchema,
  }),
  z.object({
    type: z.literal("CAM_SIGNAL"),
    fromId: z.string(),
    fromName: z.string(),
    signal: RtcSignalPayloadSchema,
  }),
  z.object({
    type: z.literal("TYPING_STATE"),
    senderId: z.string(),
    senderName: z.string(),
    isTyping: z.boolean(),
  }),
  z.object({
    type: z.literal("PLAYLIST_UPDATED"),
    playlist: z.array(PlaylistItemSchema),
  }),
  z.object({
    type: z.literal("CONTENT_SAFETY_ALERT"),
    category: ContentSafetyCategorySchema,
    reason: z.string(),
    confidence: z.number(),
    reportedBy: z.string(),
    timestamp: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("ERROR"),
    code: ErrorCodeSchema,
    message: z.string(),
  }),
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;

// ============================================================================
// REST API Schemas
// ============================================================================

export const CreateRoomRequestSchema = z.object({
  nickname: z.string().trim().min(1).max(MAX_NICKNAME_LENGTH).optional(),
  pin: z.string().regex(/^\d{4,6}$/).optional(),
  controlMode: ControlModeSchema.default("host-only"),
});
export type CreateRoomRequest = z.infer<typeof CreateRoomRequestSchema>;

export const CreateRoomResponseSchema = z.object({
  roomId: z.string(),
  hostToken: z.string(),
  hasPin: z.boolean(),
  controlMode: ControlModeSchema,
});
export type CreateRoomResponse = z.infer<typeof CreateRoomResponseSchema>;

export const RoomInfoResponseSchema = z.object({
  roomId: z.string(),
  exists: z.boolean(),
  hasPin: z.boolean(),
  participantCount: z.number().int().nonnegative(),
  controlMode: ControlModeSchema,
  activeMediaTitle: z.string().nullable(),
});
export type RoomInfoResponse = z.infer<typeof RoomInfoResponseSchema>;

export const APP_VERSION = "1.0.42";
export const DEFAULT_GITHUB_REPO = "danielstputra/Watch-Party-App";

export const ReleaseInfoResponseSchema = z.object({
  latestVersion: z.string(),
  releaseName: z.string(),
  changelog: z.string(),
  publishedAt: z.string().nullable(),
  releaseUrl: z.string(),
  apkDownloadUrl: z.string().nullable(),
  source: z.enum(["github", "local"]),
});
export type ReleaseInfoResponse = z.infer<typeof ReleaseInfoResponseSchema>;

export function compareSemver(a: string, b: string): number {
  const clean = (v: string) =>
    v
      .trim()
      .replace(/^v/i, "")
      .split("-")[0]
      ?.split(".")
      .map((n) => Number.parseInt(n, 10) || 0) ?? [0, 0, 0];
  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function sanitizeText(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

export function safeParseClientMessage(raw: string):
  | { ok: true; data: ClientMessage }
  | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Format JSON tidak valid." };
  }
  const result = ClientMessageSchema.safeParse(parsed);
  if (!result.success) {
    return { ok: false, error: result.error.issues[0]?.message ?? "Payload tidak valid." };
  }
  return { ok: true, data: result.data };
}

export function safeParseServerMessage(raw: string):
  | { ok: true; data: ServerMessage }
  | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Format JSON dari server tidak valid." };
  }
  const result = ServerMessageSchema.safeParse(parsed);
  if (!result.success) {
    return { ok: false, error: result.error.issues[0]?.message ?? "Payload server tidak valid." };
  }
  return { ok: true, data: result.data };
}
