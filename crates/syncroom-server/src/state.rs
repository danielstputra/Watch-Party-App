use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use nanoid::nanoid;
use rand::RngCore;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use syncroom_protocol::{
    ChatMessagePayload, ControlMode, ErrorCode, MediaDescriptor, Participant, PlaybackState,
    PlaylistItem, RoomSettings, ServerMessage, SubtitlePayload, SyncStateSnapshot,
};
use tokio::sync::{mpsc, RwLock};

pub const EMPTY_ROOM_GRACE: Duration = Duration::from_secs(5 * 60);
pub const HOST_DISCONNECT_GRACE: Duration = Duration::from_secs(60);
pub const MAX_RECENT_MESSAGES: usize = 50;
pub const MAX_PARTICIPANTS_PER_ROOM: usize = 32;
pub const MAX_PLAYLIST_ITEMS: usize = 50;
pub const MAX_ACTIONS_PER_SEC: usize = 5;

pub type ClientTx = mpsc::UnboundedSender<ServerMessage>;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn random_hex(bytes_len: usize) -> String {
    let mut buf = vec![0u8; bytes_len];
    rand::thread_rng().fill_bytes(&mut buf);
    hex::encode(buf)
}

fn hash_secret(secret: &str, salt: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(salt.as_bytes());
    hasher.update(b":");
    hasher.update(secret.as_bytes());
    hex::encode(hasher.finalize())
}

fn constant_time_eq_hex(a: &str, b: &str) -> bool {
    a.as_bytes().ct_eq(b.as_bytes()).into()
}

pub struct ConnectedClient {
    pub id: String,
    pub nickname: String,
    pub is_host: bool,
    pub is_buffering: bool,
    pub joined_at: u64,
    pub local_media_mismatch: bool,
    pub local_media_ready: bool,
    pub in_voice: bool,
    pub is_muted: bool,
    pub in_cam: bool,
    pub tx: ClientTx,
    pub action_timestamps: VecDeque<u64>,
}

impl ConnectedClient {
    pub fn to_participant(&self) -> Participant {
        Participant {
            id: self.id.clone(),
            nickname: self.nickname.clone(),
            is_host: self.is_host,
            is_buffering: self.is_buffering,
            joined_at: self.joined_at,
            local_media_mismatch: self.local_media_mismatch,
            local_media_ready: self.local_media_ready,
            in_voice: self.in_voice,
            is_muted: self.is_muted,
            in_cam: self.in_cam,
        }
    }

    pub fn allow_action(&mut self) -> bool {
        let now = now_ms();
        let cutoff = now.saturating_sub(1000);
        while let Some(&front) = self.action_timestamps.front() {
            if front < cutoff {
                self.action_timestamps.pop_front();
            } else {
                break;
            }
        }
        if self.action_timestamps.len() >= MAX_ACTIONS_PER_SEC {
            return false;
        }
        self.action_timestamps.push_back(now);
        true
    }
}

pub struct Room {
    pub id: String,
    pub host_token_hash: String,
    pub pin_hash: Option<String>,
    pub pin_salt: Option<String>,
    pub version: u64,
    pub media: Option<MediaDescriptor>,
    pub playback: PlaybackState,
    pub settings: RoomSettings,
    pub subtitle: Option<SubtitlePayload>,
    pub playlist: Vec<PlaylistItem>,
    pub screen_sharer_id: Option<String>,
    pub screen_sharer_name: Option<String>,
    pub clients: HashMap<String, ConnectedClient>,
    pub recent_messages: VecDeque<ChatMessagePayload>,
    pub empty_since: Option<u64>,
    pub host_left_since: Option<u64>,
}

impl Room {
    pub fn snapshot(&self) -> SyncStateSnapshot {
        SyncStateSnapshot {
            version: self.version,
            media: self.media.clone(),
            playback: self.playback.clone(),
            settings: self.settings,
            subtitle: self.subtitle.clone(),
        }
    }

    pub fn participants(&self) -> Vec<Participant> {
        let mut list: Vec<Participant> = self.clients.values().map(|c| c.to_participant()).collect();
        list.sort_by_key(|p| p.joined_at);
        list
    }

    pub fn append_message(&mut self, msg: ChatMessagePayload) {
        if self.recent_messages.len() >= MAX_RECENT_MESSAGES {
            self.recent_messages.pop_front();
        }
        self.recent_messages.push_back(msg);
    }

    pub fn broadcast(&self, msg: &ServerMessage, exclude_id: Option<&str>) {
        for client in self.clients.values() {
            if let Some(ex) = exclude_id {
                if client.id == ex {
                    continue;
                }
            }
            let _ = client.tx.send(msg.clone());
        }
    }

    pub fn broadcast_sync_state(&self, actor_id: Option<String>, actor_name: Option<String>) {
        let msg = ServerMessage::SyncState {
            version: self.version,
            media: self.media.clone(),
            playback: self.playback.clone(),
            settings: self.settings,
            subtitle: self.subtitle.clone(),
            actor_id,
            actor_name,
        };
        self.broadcast(&msg, None);
    }

    pub fn verify_pin(&self, pin: Option<&str>) -> Result<(), ErrorCode> {
        let (Some(expected), Some(salt)) = (&self.pin_hash, &self.pin_salt) else {
            return Ok(());
        };
        let Some(candidate) = pin else {
            return Err(ErrorCode::PinRequired);
        };
        if constant_time_eq_hex(&hash_secret(candidate, salt), expected) {
            Ok(())
        } else {
            Err(ErrorCode::InvalidPin)
        }
    }

    pub fn verify_host_token(&self, token: Option<&str>) -> bool {
        let Some(candidate) = token else {
            return false;
        };
        constant_time_eq_hex(&hash_secret(candidate, &self.id), &self.host_token_hash)
    }
}

#[derive(Clone, Default)]
pub struct RoomStore {
    pub rooms: Arc<RwLock<HashMap<String, Room>>>,
}

impl RoomStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn create_room(
        &self,
        pin: Option<String>,
        control_mode: ControlMode,
    ) -> (String, String, bool, ControlMode) {
        let room_id = nanoid!(10);
        let host_token = random_hex(24);
        let host_token_hash = hash_secret(&host_token, &room_id);

        let (pin_salt, pin_hash) = match pin {
            Some(p) => {
                let salt = random_hex(16);
                let hash = hash_secret(&p, &salt);
                (Some(salt), Some(hash))
            }
            None => (None, None),
        };
        let has_pin = pin_hash.is_some();

        let room = Room {
            id: room_id.clone(),
            host_token_hash,
            pin_hash,
            pin_salt,
            version: 1,
            media: None,
            playback: PlaybackState {
                is_playing: false,
                anchor_media_time: 0.0,
                anchor_server_ts: now_ms(),
                playback_rate: 1.0,
            },
            settings: RoomSettings {
                control_mode,
                wait_for_buffering: true,
                has_pin,
            },
            subtitle: None,
            playlist: Vec::new(),
            screen_sharer_id: None,
            screen_sharer_name: None,
            clients: HashMap::new(),
            recent_messages: VecDeque::with_capacity(MAX_RECENT_MESSAGES),
            empty_since: Some(now_ms()),
            host_left_since: None,
        };

        self.rooms.write().await.insert(room_id.clone(), room);
        (room_id, host_token, has_pin, control_mode)
    }

    /// Periodic maintenance: expires empty rooms (5m) and transfers orphaned host role (60s).
    pub async fn sweep_expired(&self) {
        let now = now_ms();
        let mut rooms = self.rooms.write().await;

        rooms.retain(|room_id, room| {
            if room.clients.is_empty() {
                if let Some(empty_at) = room.empty_since {
                    if now.saturating_sub(empty_at) >= EMPTY_ROOM_GRACE.as_millis() as u64 {
                        tracing::info!(room_id = %room_id, "Ephemeral room expired and removed");
                        return false;
                    }
                }
            }
            true
        });

        for room in rooms.values_mut() {
            let has_host = room.clients.values().any(|c| c.is_host);
            if !has_host && !room.clients.is_empty() {
                if let Some(left_at) = room.host_left_since {
                    if now.saturating_sub(left_at) >= HOST_DISCONNECT_GRACE.as_millis() as u64 {
                        let earliest_id = room
                            .clients
                            .values()
                            .min_by_key(|c| c.joined_at)
                            .map(|c| c.id.clone());

                        if let Some(new_host_id) = earliest_id {
                            let new_token = random_hex(24);
                            room.host_token_hash = hash_secret(&new_token, &room.id);
                            room.host_left_since = None;

                            let mut new_host_name = String::new();
                            if let Some(c) = room.clients.get_mut(&new_host_id) {
                                c.is_host = true;
                                new_host_name = c.nickname.clone();
                            }

                            let sys_msg = ChatMessagePayload {
                                id: nanoid!(8),
                                sender_id: "system".to_string(),
                                sender_name: "Sistem".to_string(),
                                text: format!("{new_host_name} sekarang menjadi host ruang."),
                                timestamp: now,
                                is_system: Some(true),
                            };
                            room.append_message(sys_msg.clone());

                            let participants = room.participants();
                            room.broadcast(
                                &ServerMessage::ParticipantsUpdated {
                                    participants: participants.clone(),
                                    new_host_id: Some(new_host_id.clone()),
                                },
                                None,
                            );
                            room.broadcast(&ServerMessage::ChatMessage { message: sys_msg }, None);

                            if let Some(c) = room.clients.get(&new_host_id) {
                                let _ = c.tx.send(ServerMessage::RoomJoined {
                                    room_id: room.id.clone(),
                                    self_id: new_host_id,
                                    is_host: true,
                                    host_token: Some(new_token),
                                    server_ts: now,
                                    participants,
                                    state: room.snapshot(),
                                    recent_messages: room.recent_messages.iter().cloned().collect(),
                                    screen_sharer_id: room.screen_sharer_id.clone(),
                                    screen_sharer_name: room.screen_sharer_name.clone(),
                                    playlist: room.playlist.clone(),
                                });
                            }
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn creates_room_and_verifies_pin_and_host_token() {
        let store = RoomStore::new();
        let (room_id, host_token, has_pin, mode) = store
            .create_room(Some("2468".to_string()), ControlMode::HostOnly)
            .await;

        assert!(has_pin);
        assert_eq!(mode, ControlMode::HostOnly);

        let rooms = store.rooms.read().await;
        let room = rooms.get(&room_id).expect("room exists");
        assert_eq!(room.verify_pin(None), Err(ErrorCode::PinRequired));
        assert_eq!(room.verify_pin(Some("9999")), Err(ErrorCode::InvalidPin));
        assert_eq!(room.verify_pin(Some("2468")), Ok(()));
        assert!(room.verify_host_token(Some(&host_token)));
        assert!(!room.verify_host_token(Some("wrong-token")));
    }

    #[tokio::test]
    async fn rate_limits_client_actions() {
        let (tx, _rx) = mpsc::unbounded_channel();
        let mut client = ConnectedClient {
            id: "c1".to_string(),
            nickname: "Raka".to_string(),
            is_host: true,
            is_buffering: false,
            joined_at: now_ms(),
            local_media_mismatch: false,
            local_media_ready: false,
            in_voice: false,
            is_muted: true,
            in_cam: false,
            tx,
            action_timestamps: VecDeque::new(),
        };

        for _ in 0..MAX_ACTIONS_PER_SEC {
            assert!(client.allow_action());
        }
        assert!(!client.allow_action());
    }
}
