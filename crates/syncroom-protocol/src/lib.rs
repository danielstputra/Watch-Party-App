use serde::{Deserialize, Serialize};

pub const MAX_SUBTITLE_BYTES: usize = 512 * 1024;
pub const MAX_CHAT_LENGTH: usize = 500;
pub const MAX_NICKNAME_LENGTH: usize = 32;
pub const MIN_PIN_LENGTH: usize = 4;
pub const MAX_PIN_LENGTH: usize = 6;
pub const DURATION_MISMATCH_THRESHOLD_SEC: f64 = 3.0;
pub const ALLOWED_REACTIONS: &[&str] = &["😂", "🔥", "😮", "❤️", "👏", "😢", "👍", "🍿"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ControlMode {
    HostOnly,
    Democracy,
}

impl Default for ControlMode {
    fn default() -> Self {
        Self::HostOnly
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AdapterType {
    Youtube,
    LocalFile,
    DirectUrl,
    Vimeo,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaDescriptor {
    pub adapter: AdapterType,
    pub media_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub duration_sec: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fingerprint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_size_bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistItem {
    pub id: String,
    pub media: MediaDescriptor,
    pub added_by: String,
    pub added_at: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackState {
    pub is_playing: bool,
    pub anchor_media_time: f64,
    pub anchor_server_ts: u64,
    pub playback_rate: f64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Participant {
    pub id: String,
    pub nickname: String,
    pub is_host: bool,
    pub is_buffering: bool,
    pub joined_at: u64,
    #[serde(default)]
    pub local_media_mismatch: bool,
    #[serde(default)]
    pub local_media_ready: bool,
    #[serde(default)]
    pub in_voice: bool,
    #[serde(default)]
    pub is_muted: bool,
    #[serde(default)]
    pub in_cam: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessagePayload {
    pub id: String,
    pub sender_id: String,
    pub sender_name: String,
    pub text: String,
    pub timestamp: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_system: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitlePayload {
    pub id: String,
    pub label: String,
    pub vtt_content: String,
    pub uploaded_by: String,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomSettings {
    pub control_mode: ControlMode,
    pub wait_for_buffering: bool,
    pub has_pin: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStateSnapshot {
    pub version: u64,
    pub media: Option<MediaDescriptor>,
    pub playback: PlaybackState,
    pub settings: RoomSettings,
    pub subtitle: Option<SubtitlePayload>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    RoomNotFound,
    InvalidPin,
    PinRequired,
    RateLimited,
    NotAuthorized,
    InvalidPayload,
    RoomFull,
    SubtitleTooLarge,
    InternalError,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum RtcSignalPayload {
    Offer {
        sdp: String,
    },
    Answer {
        sdp: String,
    },
    #[serde(rename_all = "camelCase")]
    IceCandidate {
        candidate: String,
        sdp_mid: Option<String>,
        sdp_m_line_index: Option<i32>,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum RtcSignalPayloadOut {
    Offer {
        sdp: String,
    },
    Answer {
        sdp: String,
    },
    #[serde(rename_all = "camelCase")]
    IceCandidate {
        candidate: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        sdp_mid: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        sdp_m_line_index: Option<i32>,
    },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ClientMessage {
    #[serde(rename_all = "camelCase")]
    JoinRoom {
        room_id: String,
        nickname: String,
        pin: Option<String>,
        host_token: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Ping { client_ts: u64 },
    #[serde(rename_all = "camelCase")]
    ControlPlay { media_time: f64 },
    #[serde(rename_all = "camelCase")]
    ControlPause { media_time: f64 },
    #[serde(rename_all = "camelCase")]
    ControlSeek {
        media_time: f64,
        is_playing: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    ControlRate {
        playback_rate: f64,
        media_time: f64,
    },
    #[serde(rename_all = "camelCase")]
    SetMedia { media: MediaDescriptor },
    #[serde(rename_all = "camelCase")]
    LocalMediaStatus { ready: bool, mismatch: bool },
    #[serde(rename_all = "camelCase")]
    BufferingStatus {
        is_buffering: bool,
        media_time: f64,
    },
    #[serde(rename_all = "camelCase")]
    UpdateSettings {
        control_mode: Option<ControlMode>,
        wait_for_buffering: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    ChatSend { text: String },
    #[serde(rename_all = "camelCase")]
    ReactionSend { emoji: String },
    #[serde(rename_all = "camelCase")]
    SubtitleShare { label: String, vtt_content: String },
    SubtitleClear,
    #[serde(rename_all = "camelCase")]
    ScreenShareState { is_sharing: bool },
    #[serde(rename_all = "camelCase")]
    RtcSignal {
        target_id: String,
        signal: RtcSignalPayload,
    },
    EndRoom,
    #[serde(rename_all = "camelCase")]
    VoiceState { in_voice: bool, is_muted: bool },
    #[serde(rename_all = "camelCase")]
    VoiceSignal {
        target_id: String,
        signal: RtcSignalPayload,
    },
    #[serde(rename_all = "camelCase")]
    CamState { in_cam: bool },
    #[serde(rename_all = "camelCase")]
    CamSignal {
        target_id: String,
        signal: RtcSignalPayload,
    },
    #[serde(rename_all = "camelCase")]
    TypingState { is_typing: bool },
    #[serde(rename_all = "camelCase")]
    PlaylistAdd { media: MediaDescriptor },
    #[serde(rename_all = "camelCase")]
    PlaylistRemove { item_id: String },
    #[serde(rename_all = "camelCase")]
    PlaylistPlayItem { item_id: String },
    PlaylistNext,
    #[serde(rename_all = "camelCase")]
    ContentSafetyAlert {
        category: String,
        reason: String,
        confidence: f64,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ServerMessage {
    #[serde(rename_all = "camelCase")]
    RoomJoined {
        room_id: String,
        self_id: String,
        is_host: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        host_token: Option<String>,
        server_ts: u64,
        participants: Vec<Participant>,
        state: SyncStateSnapshot,
        recent_messages: Vec<ChatMessagePayload>,
        #[serde(skip_serializing_if = "Option::is_none")]
        screen_sharer_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        screen_sharer_name: Option<String>,
        playlist: Vec<PlaylistItem>,
    },
    #[serde(rename_all = "camelCase")]
    Pong { client_ts: u64, server_ts: u64 },
    #[serde(rename_all = "camelCase")]
    SyncState {
        version: u64,
        media: Option<MediaDescriptor>,
        playback: PlaybackState,
        settings: RoomSettings,
        subtitle: Option<SubtitlePayload>,
        #[serde(skip_serializing_if = "Option::is_none")]
        actor_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        actor_name: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    ParticipantsUpdated {
        participants: Vec<Participant>,
        #[serde(skip_serializing_if = "Option::is_none")]
        new_host_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    ChatMessage { message: ChatMessagePayload },
    #[serde(rename_all = "camelCase")]
    ReactionBroadcast {
        id: String,
        sender_id: String,
        sender_name: String,
        emoji: String,
        timestamp: u64,
    },
    #[serde(rename_all = "camelCase")]
    ScreenShareState {
        is_sharing: bool,
        sharer_id: Option<String>,
        sharer_name: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    RtcSignal {
        from_id: String,
        from_name: String,
        signal: RtcSignalPayloadOut,
    },
    #[serde(rename_all = "camelCase")]
    VoiceSignal {
        from_id: String,
        from_name: String,
        signal: RtcSignalPayloadOut,
    },
    #[serde(rename_all = "camelCase")]
    CamSignal {
        from_id: String,
        from_name: String,
        signal: RtcSignalPayloadOut,
    },
    #[serde(rename_all = "camelCase")]
    TypingState {
        sender_id: String,
        sender_name: String,
        is_typing: bool,
    },
    #[serde(rename_all = "camelCase")]
    PlaylistUpdated { playlist: Vec<PlaylistItem> },
    #[serde(rename_all = "camelCase")]
    ContentSafetyAlert {
        category: String,
        reason: String,
        confidence: f64,
        reported_by: String,
        timestamp: u64,
    },
    #[serde(rename_all = "camelCase")]
    RoomEnded { host_name: String, reason: String },
    #[serde(rename_all = "camelCase")]
    Error { code: ErrorCode, message: String },
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CreateRoomRequest {
    pub nickname: Option<String>,
    pub pin: Option<String>,
    #[serde(default)]
    pub control_mode: ControlMode,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRoomResponse {
    pub room_id: String,
    pub host_token: String,
    pub has_pin: bool,
    pub control_mode: ControlMode,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomInfoResponse {
    pub room_id: String,
    pub exists: bool,
    pub has_pin: bool,
    pub participant_count: usize,
    pub control_mode: ControlMode,
    pub active_media_title: Option<String>,
}

pub fn sanitize_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#x27;"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn is_valid_room_id(room_id: &str) -> bool {
    let len = room_id.len();
    (4..=32).contains(&len)
        && room_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

pub fn is_valid_pin(pin: &str) -> bool {
    (MIN_PIN_LENGTH..=MAX_PIN_LENGTH).contains(&pin.len())
        && pin.chars().all(|c| c.is_ascii_digit())
}

pub fn is_allowed_reaction(emoji: &str) -> bool {
    ALLOWED_REACTIONS.contains(&emoji)
}

pub fn is_subtitle_within_limit(vtt_content: &str) -> bool {
    vtt_content.as_bytes().len() <= MAX_SUBTITLE_BYTES
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_xss_characters() {
        assert_eq!(
            sanitize_text("<script>alert(\"x\")</script>"),
            "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;"
        );
    }

    #[test]
    fn validates_pin_and_room_id() {
        assert!(is_valid_pin("2468"));
        assert!(is_valid_pin("123456"));
        assert!(!is_valid_pin("12"));
        assert!(!is_valid_pin("12ab"));
        assert!(is_valid_room_id("abc123_XYZ"));
        assert!(!is_valid_room_id("ab"));
        assert!(!is_valid_room_id("bad room!"));
    }

    #[test]
    fn enforces_subtitle_byte_limit() {
        assert!(is_subtitle_within_limit("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHalo"));
        let oversized = "a".repeat(MAX_SUBTITLE_BYTES + 1);
        assert!(!is_subtitle_within_limit(&oversized));
    }

    #[test]
    fn deserializes_join_room_message() {
        let raw = r#"{"type":"JOIN_ROOM","roomId":"room123456","nickname":"Raka","pin":"1234"}"#;
        let msg: ClientMessage = serde_json::from_str(raw).expect("valid JSON");
        match msg {
            ClientMessage::JoinRoom {
                room_id,
                nickname,
                pin,
                ..
            } => {
                assert_eq!(room_id, "room123456");
                assert_eq!(nickname, "Raka");
                assert_eq!(pin.as_deref(), Some("1234"));
            }
            _ => panic!("expected JoinRoom"),
        }
    }
}
