mod state;

use std::collections::VecDeque;
use std::net::SocketAddr;
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{Html, IntoResponse};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use nanoid::nanoid;
use serde::Serialize;
use syncroom_protocol::{
    is_allowed_reaction, is_subtitle_within_limit, is_valid_pin, is_valid_room_id, sanitize_text,
    ChatMessagePayload, ClientMessage, ControlMode, CreateRoomRequest, CreateRoomResponse,
    ErrorCode, PlaylistItem, RoomInfoResponse, RtcSignalPayload, RtcSignalPayloadOut,
    ServerMessage, SubtitlePayload,
};
use tokio::sync::mpsc;
use tower_http::cors::CorsLayer;

use state::{
    now_ms, ConnectedClient, RoomStore, MAX_PARTICIPANTS_PER_ROOM, MAX_PLAYLIST_ITEMS,
};

fn to_signal_out(sig: RtcSignalPayload) -> RtcSignalPayloadOut {
    match sig {
        RtcSignalPayload::Offer { sdp } => RtcSignalPayloadOut::Offer { sdp },
        RtcSignalPayload::Answer { sdp } => RtcSignalPayloadOut::Answer { sdp },
        RtcSignalPayload::IceCandidate {
            candidate,
            sdp_mid,
            sdp_m_line_index,
        } => RtcSignalPayloadOut::IceCandidate {
            candidate,
            sdp_mid,
            sdp_m_line_index,
        },
    }
}

async fn version_endpoint() -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "latestVersion": env!("CARGO_PKG_VERSION"),
        "releaseName": format!("LDR Room v{}", env!("CARGO_PKG_VERSION")),
        "changelog": "- Mode Host Standalone Android aktif.",
        "publishedAt": null,
        "releaseUrl": "https://github.com/danielstputra/Watch-Party-App/releases",
        "apkDownloadUrl": null,
        "source": "local"
    }))
}

async fn ice_servers_endpoint() -> Json<serde_json::Value> {
    let urls: Vec<String> = std::env::var("TURN_URLS")
        .unwrap_or_default()
        .split(',')
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty())
        .collect();
    let username = std::env::var("TURN_USERNAME").unwrap_or_default();
    let credential = std::env::var("TURN_CREDENTIAL").unwrap_or_default();
    if urls.is_empty() || username.is_empty() || credential.is_empty() {
        return Json(serde_json::json!({ "iceServers": [] }));
    }
    Json(serde_json::json!({
        "iceServers": [{ "urls": urls, "username": username, "credential": credential }]
    }))
}

async fn oembed_endpoint() -> Json<serde_json::Value> {
    Json(serde_json::json!({ "title": null }))
}

const MAX_WS_MESSAGE_BYTES: usize = 768 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HealthResponse {
    status: &'static str,
    runtime: &'static str,
    active_rooms: usize,
}

async fn health(State(store): State<RoomStore>) -> Json<HealthResponse> {
    let active_rooms = store.rooms.read().await.len();
    Json(HealthResponse {
        status: "ok",
        runtime: "rust-axum",
        active_rooms,
    })
}

async fn create_room(
    State(store): State<RoomStore>,
    Json(body): Json<CreateRoomRequest>,
) -> impl IntoResponse {
    if let Some(pin) = body.pin.as_deref() {
        if !is_valid_pin(pin) {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({
                    "error": "PIN ruang harus terdiri dari 4 sampai 6 angka."
                })),
            )
                .into_response();
        }
    }

    let (room_id, host_token, has_pin, control_mode) =
        store.create_room(body.pin, body.control_mode).await;

    tracing::info!(room_id = %room_id, has_pin, "Created ephemeral room (Rust)");

    (
        StatusCode::CREATED,
        Json(CreateRoomResponse {
            room_id,
            host_token,
            has_pin,
            control_mode,
        }),
    )
        .into_response()
}

async fn get_room_info(
    State(store): State<RoomStore>,
    Path(room_id): Path<String>,
) -> impl IntoResponse {
    let rooms = store.rooms.read().await;
    let Some(room) = rooms.get(&room_id) else {
        return (
            StatusCode::NOT_FOUND,
            Json(RoomInfoResponse {
                room_id,
                exists: false,
                has_pin: false,
                participant_count: 0,
                control_mode: ControlMode::HostOnly,
                active_media_title: None,
            }),
        );
    };

    (
        StatusCode::OK,
        Json(RoomInfoResponse {
            room_id: room.id.clone(),
            exists: true,
            has_pin: room.settings.has_pin,
            participant_count: room.clients.len(),
            control_mode: room.settings.control_mode,
            active_media_title: room.media.as_ref().and_then(|m| m.title.clone()),
        }),
    )
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(store): State<RoomStore>,
) -> impl IntoResponse {
    ws.max_message_size(MAX_WS_MESSAGE_BYTES)
        .on_upgrade(move |socket| handle_socket(socket, store))
}

async fn handle_socket(socket: WebSocket, store: RoomStore) {
    let (mut ws_sender, mut ws_receiver) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<ServerMessage>();

    let writer_task = tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            if let Ok(json) = serde_json::to_string(&msg) {
                if ws_sender.send(Message::Text(json.into())).await.is_err() {
                    break;
                }
            }
        }
    });

    let mut active_room_id: Option<String> = None;
    let mut active_client_id: Option<String> = None;

    while let Some(Ok(frame)) = ws_receiver.next().await {
        let Message::Text(text) = frame else {
            continue;
        };

        let parsed: ClientMessage = match serde_json::from_str(&text) {
            Ok(msg) => msg,
            Err(_) => {
                let _ = tx.send(ServerMessage::Error {
                    code: ErrorCode::InvalidPayload,
                    message: "Format pesan WebSocket tidak valid.".to_string(),
                });
                continue;
            }
        };

        match parsed {
            ClientMessage::Ping { client_ts } => {
                let _ = tx.send(ServerMessage::Pong {
                    client_ts,
                    server_ts: now_ms(),
                });
            }
            ClientMessage::JoinRoom {
                room_id,
                nickname,
                pin,
                host_token,
            } => {
                if !is_valid_room_id(&room_id) {
                    let _ = tx.send(ServerMessage::Error {
                        code: ErrorCode::InvalidPayload,
                        message: "Kode ruang tidak valid.".to_string(),
                    });
                    continue;
                }

                let clean_name = sanitize_text(nickname.trim());
                let safe_name = if clean_name.is_empty() {
                    "Penonton".to_string()
                } else {
                    clean_name.chars().take(32).collect()
                };

                let mut rooms = store.rooms.write().await;
                let Some(room) = rooms.get_mut(&room_id) else {
                    let _ = tx.send(ServerMessage::Error {
                        code: ErrorCode::RoomNotFound,
                        message: "Ruang tidak ditemukan atau sudah berakhir.".to_string(),
                    });
                    continue;
                };

                if room.clients.len() >= MAX_PARTICIPANTS_PER_ROOM {
                    let _ = tx.send(ServerMessage::Error {
                        code: ErrorCode::RoomFull,
                        message: "Ruang sudah penuh (maksimal 32 peserta).".to_string(),
                    });
                    continue;
                }

                let is_host = room.verify_host_token(host_token.as_deref());
                if !is_host {
                    if let Err(code) = room.verify_pin(pin.as_deref()) {
                        let message = match code {
                            ErrorCode::PinRequired => {
                                "Ruang ini dilindungi PIN. Masukkan PIN 4 sampai 6 digit."
                            }
                            _ => "PIN ruang tidak sesuai. Periksa kembali angka PIN.",
                        };
                        let _ = tx.send(ServerMessage::Error {
                            code,
                            message: message.to_string(),
                        });
                        continue;
                    }
                } else {
                    for existing in room.clients.values_mut() {
                        existing.is_host = false;
                    }
                    room.host_left_since = None;
                }

                room.empty_since = None;
                let client_id = nanoid!(8);
                let client = ConnectedClient {
                    id: client_id.clone(),
                    nickname: safe_name.clone(),
                    is_host,
                    is_buffering: false,
                    joined_at: now_ms(),
                    local_media_mismatch: false,
                    local_media_ready: false,
                    in_voice: false,
                    is_muted: true,
                    in_cam: false,
                    tx: tx.clone(),
                    action_timestamps: VecDeque::new(),
                };
                room.clients.insert(client_id.clone(), client);

                let join_msg = ChatMessagePayload {
                    id: nanoid!(8),
                    sender_id: "system".to_string(),
                    sender_name: "Sistem".to_string(),
                    text: format!("{safe_name} bergabung ke ruang."),
                    timestamp: now_ms(),
                    is_system: Some(true),
                };
                room.append_message(join_msg.clone());

                let participants = room.participants();
                let _ = tx.send(ServerMessage::RoomJoined {
                    room_id: room.id.clone(),
                    self_id: client_id.clone(),
                    is_host,
                    host_token: if is_host { host_token } else { None },
                    server_ts: now_ms(),
                    participants: participants.clone(),
                    state: room.snapshot(),
                    recent_messages: room.recent_messages.iter().cloned().collect(),
                    screen_sharer_id: room.screen_sharer_id.clone(),
                    screen_sharer_name: room.screen_sharer_name.clone(),
                    playlist: room.playlist.clone(),
                });

                room.broadcast(
                    &ServerMessage::ChatMessage { message: join_msg },
                    Some(&client_id),
                );
                room.broadcast(
                    &ServerMessage::ParticipantsUpdated {
                        participants,
                        new_host_id: None,
                    },
                    Some(&client_id),
                );

                active_room_id = Some(room_id);
                active_client_id = Some(client_id);
            }
            other => {
                let (Some(rid), Some(cid)) = (&active_room_id, &active_client_id) else {
                    let _ = tx.send(ServerMessage::Error {
                        code: ErrorCode::NotAuthorized,
                        message: "Anda harus bergabung ke ruang terlebih dahulu.".to_string(),
                    });
                    continue;
                };

                let mut rooms = store.rooms.write().await;
                let Some(room) = rooms.get_mut(rid) else {
                    continue;
                };

                let (is_host, nickname, allowed) = match room.clients.get_mut(cid) {
                    Some(c) => (c.is_host, c.nickname.clone(), c.allow_action()),
                    None => continue,
                };

                if !allowed {
                    let _ = tx.send(ServerMessage::Error {
                        code: ErrorCode::RateLimited,
                        message: "Terlalu banyak aksi dalam waktu singkat. Tunggu sebentar."
                            .to_string(),
                    });
                    continue;
                }

                let can_control = is_host || room.settings.control_mode == ControlMode::Democracy;

                match other {
                    ClientMessage::ControlPlay { media_time } => {
                        if !can_control {
                            let _ = tx.send(ServerMessage::Error {
                                code: ErrorCode::NotAuthorized,
                                message: "Hanya host yang dapat mengontrol pemutaran.".to_string(),
                            });
                            continue;
                        }
                        room.playback.is_playing = true;
                        room.playback.anchor_media_time = media_time.max(0.0);
                        room.playback.anchor_server_ts = now_ms();
                        room.version += 1;
                        room.broadcast_sync_state(Some(cid.clone()), Some(nickname));
                    }
                    ClientMessage::ControlPause { media_time } => {
                        if !can_control {
                            let _ = tx.send(ServerMessage::Error {
                                code: ErrorCode::NotAuthorized,
                                message: "Hanya host yang dapat menjeda video.".to_string(),
                            });
                            continue;
                        }
                        room.playback.is_playing = false;
                        room.playback.anchor_media_time = media_time.max(0.0);
                        room.playback.anchor_server_ts = now_ms();
                        room.version += 1;
                        room.broadcast_sync_state(Some(cid.clone()), Some(nickname));
                    }
                    ClientMessage::ControlSeek {
                        media_time,
                        is_playing,
                    } => {
                        if !can_control {
                            continue;
                        }
                        if let Some(p) = is_playing {
                            room.playback.is_playing = p;
                        }
                        room.playback.anchor_media_time = media_time.max(0.0);
                        room.playback.anchor_server_ts = now_ms();
                        room.version += 1;
                        room.broadcast_sync_state(Some(cid.clone()), Some(nickname));
                    }
                    ClientMessage::ControlRate {
                        playback_rate,
                        media_time,
                    } => {
                        if !can_control {
                            continue;
                        }
                        room.playback.playback_rate = playback_rate.clamp(0.5, 2.0);
                        room.playback.anchor_media_time = media_time.max(0.0);
                        room.playback.anchor_server_ts = now_ms();
                        room.version += 1;
                        room.broadcast_sync_state(Some(cid.clone()), Some(nickname));
                    }
                    ClientMessage::SetMedia { mut media } => {
                        if !can_control {
                            continue;
                        }
                        media.title = media.title.map(|t| sanitize_text(&t));
                        room.media = Some(media);
                        room.playback.is_playing = false;
                        room.playback.anchor_media_time = 0.0;
                        room.playback.anchor_server_ts = now_ms();
                        room.playback.playback_rate = 1.0;
                        for p in room.clients.values_mut() {
                            p.local_media_ready = p.id == *cid;
                            p.local_media_mismatch = false;
                            p.is_buffering = false;
                        }
                        room.version += 1;
                        let participants = room.participants();
                        room.broadcast(
                            &ServerMessage::ParticipantsUpdated {
                                participants,
                                new_host_id: None,
                            },
                            None,
                        );
                        room.broadcast_sync_state(Some(cid.clone()), Some(nickname));
                    }
                    ClientMessage::LocalMediaStatus { ready, mismatch } => {
                        if let Some(c) = room.clients.get_mut(cid) {
                            c.local_media_ready = ready;
                            c.local_media_mismatch = mismatch;
                        }
                        room.broadcast(
                            &ServerMessage::ParticipantsUpdated {
                                participants: room.participants(),
                                new_host_id: None,
                            },
                            None,
                        );
                    }
                    ClientMessage::BufferingStatus { is_buffering, .. } => {
                        if let Some(c) = room.clients.get_mut(cid) {
                            c.is_buffering = is_buffering;
                        }
                        room.broadcast(
                            &ServerMessage::ParticipantsUpdated {
                                participants: room.participants(),
                                new_host_id: None,
                            },
                            None,
                        );
                    }
                    ClientMessage::UpdateSettings {
                        control_mode,
                        wait_for_buffering,
                    } => {
                        if !is_host {
                            continue;
                        }
                        if let Some(mode) = control_mode {
                            room.settings.control_mode = mode;
                        }
                        if let Some(wait) = wait_for_buffering {
                            room.settings.wait_for_buffering = wait;
                        }
                        room.version += 1;
                        room.broadcast_sync_state(Some(cid.clone()), Some(nickname));
                    }
                    ClientMessage::ChatSend { text } => {
                        let clean = sanitize_text(text.trim());
                        if clean.is_empty() {
                            continue;
                        }
                        let msg = ChatMessagePayload {
                            id: nanoid!(8),
                            sender_id: cid.clone(),
                            sender_name: nickname,
                            text: clean.chars().take(500).collect(),
                            timestamp: now_ms(),
                            is_system: None,
                        };
                        room.append_message(msg.clone());
                        room.broadcast(&ServerMessage::ChatMessage { message: msg }, None);
                    }
                    ClientMessage::ReactionSend { emoji } => {
                        if !is_allowed_reaction(&emoji) {
                            continue;
                        }
                        room.broadcast(
                            &ServerMessage::ReactionBroadcast {
                                id: nanoid!(8),
                                sender_id: cid.clone(),
                                sender_name: nickname,
                                emoji,
                                timestamp: now_ms(),
                            },
                            None,
                        );
                    }
                    ClientMessage::SubtitleShare { label, vtt_content } => {
                        if !is_host {
                            continue;
                        }
                        if !is_subtitle_within_limit(&vtt_content) {
                            let _ = tx.send(ServerMessage::Error {
                                code: ErrorCode::SubtitleTooLarge,
                                message: "Ukuran subtitle melebihi batas 512 KB.".to_string(),
                            });
                            continue;
                        }
                        room.subtitle = Some(SubtitlePayload {
                            id: nanoid!(8),
                            label: sanitize_text(label.trim()),
                            vtt_content,
                            uploaded_by: nickname.clone(),
                            timestamp: now_ms(),
                        });
                        room.version += 1;
                        room.broadcast_sync_state(Some(cid.clone()), Some(nickname));
                    }
                    ClientMessage::SubtitleClear => {
                        if !is_host {
                            continue;
                        }
                        room.subtitle = None;
                        room.version += 1;
                        room.broadcast_sync_state(Some(cid.clone()), Some(nickname));
                    }
                    ClientMessage::ScreenShareState { is_sharing } => {
                        if is_sharing {
                            if !can_control {
                                continue;
                            }
                            room.screen_sharer_id = Some(cid.clone());
                            room.screen_sharer_name = Some(nickname.clone());
                            room.broadcast(
                                &ServerMessage::ScreenShareState {
                                    is_sharing: true,
                                    sharer_id: Some(cid.clone()),
                                    sharer_name: Some(nickname),
                                },
                                None,
                            );
                        } else if room.screen_sharer_id.as_deref() == Some(&cid) || is_host {
                            room.screen_sharer_id = None;
                            room.screen_sharer_name = None;
                            room.broadcast(
                                &ServerMessage::ScreenShareState {
                                    is_sharing: false,
                                    sharer_id: None,
                                    sharer_name: None,
                                },
                                None,
                            );
                        }
                    }
                    ClientMessage::RtcSignal { target_id, signal } => {
                        if let Some(target) = room.clients.get(&target_id) {
                            let _ = target.tx.send(ServerMessage::RtcSignal {
                                from_id: cid.clone(),
                                from_name: nickname,
                                signal: to_signal_out(signal),
                            });
                        }
                    }
                    ClientMessage::VoiceState { in_voice, is_muted } => {
                        if let Some(c) = room.clients.get_mut(cid.as_str()) {
                            c.in_voice = in_voice;
                            c.is_muted = is_muted;
                        }
                        room.broadcast(
                            &ServerMessage::ParticipantsUpdated {
                                participants: room.participants(),
                                new_host_id: None,
                            },
                            None,
                        );
                    }
                    ClientMessage::VoiceSignal { target_id, signal } => {
                        if let Some(target) = room.clients.get(&target_id) {
                            let _ = target.tx.send(ServerMessage::VoiceSignal {
                                from_id: cid.clone(),
                                from_name: nickname,
                                signal: to_signal_out(signal),
                            });
                        }
                    }
                    ClientMessage::CamState { in_cam } => {
                        if let Some(c) = room.clients.get_mut(cid.as_str()) {
                            c.in_cam = in_cam;
                        }
                        room.broadcast(
                            &ServerMessage::ParticipantsUpdated {
                                participants: room.participants(),
                                new_host_id: None,
                            },
                            None,
                        );
                    }
                    ClientMessage::CamSignal { target_id, signal } => {
                        if let Some(target) = room.clients.get(&target_id) {
                            let _ = target.tx.send(ServerMessage::CamSignal {
                                from_id: cid.clone(),
                                from_name: nickname,
                                signal: to_signal_out(signal),
                            });
                        }
                    }
                    ClientMessage::TypingState { is_typing } => {
                        room.broadcast(
                            &ServerMessage::TypingState {
                                sender_id: cid.clone(),
                                sender_name: nickname,
                                is_typing,
                            },
                            Some(&cid),
                        );
                    }
                    ClientMessage::PlaylistAdd { media } => {
                        if !can_control {
                            continue;
                        }
                        let dup = room.playlist.iter().any(|i| {
                            i.media.adapter == media.adapter && i.media.media_id == media.media_id
                        });
                        if dup {
                            let _ = tx.send(ServerMessage::Error {
                                code: ErrorCode::InvalidPayload,
                                message: "Video tersebut sudah ada di dalam playlist.".to_string(),
                            });
                            continue;
                        }
                        if room.playlist.len() >= MAX_PLAYLIST_ITEMS {
                            let _ = tx.send(ServerMessage::Error {
                                code: ErrorCode::InvalidPayload,
                                message: "Playlist penuh (maksimal 50 video).".to_string(),
                            });
                            continue;
                        }
                        room.playlist.push(PlaylistItem {
                            id: nanoid!(10),
                            media,
                            added_by: nickname,
                            added_at: now_ms(),
                        });
                        room.broadcast(
                            &ServerMessage::PlaylistUpdated {
                                playlist: room.playlist.clone(),
                            },
                            None,
                        );
                    }
                    ClientMessage::PlaylistRemove { item_id } => {
                        if !can_control {
                            continue;
                        }
                        let before = room.playlist.len();
                        room.playlist.retain(|i| i.id != item_id);
                        if room.playlist.len() != before {
                            room.broadcast(
                                &ServerMessage::PlaylistUpdated {
                                    playlist: room.playlist.clone(),
                                },
                                None,
                            );
                        }
                    }
                    ClientMessage::PlaylistPlayItem { item_id } => {
                        if !can_control {
                            continue;
                        }
                        if let Some(item) = room.playlist.iter().find(|i| i.id == item_id).cloned()
                        {
                            room.media = Some(item.media.clone());
                            room.subtitle = None;
                            room.playback = syncroom_protocol::PlaybackState {
                                is_playing: true,
                                anchor_media_time: 0.0,
                                anchor_server_ts: now_ms(),
                                playback_rate: 1.0,
                            };
                            room.version += 1;
                            room.broadcast_sync_state(Some(cid.clone()), Some(nickname));
                        }
                    }
                    ClientMessage::PlaylistNext => {
                        if !can_control || room.playlist.is_empty() {
                            continue;
                        }
                        let next_idx = room
                            .media
                            .as_ref()
                            .and_then(|cur| {
                                room.playlist.iter().position(|i| {
                                    i.media.adapter == cur.adapter
                                        && i.media.media_id == cur.media_id
                                })
                            })
                            .map(|idx| (idx + 1) % room.playlist.len())
                            .unwrap_or(0);
                        if let Some(item) = room.playlist.get(next_idx).cloned() {
                            room.media = Some(item.media.clone());
                            room.subtitle = None;
                            room.playback = syncroom_protocol::PlaybackState {
                                is_playing: true,
                                anchor_media_time: 0.0,
                                anchor_server_ts: now_ms(),
                                playback_rate: 1.0,
                            };
                            room.version += 1;
                            room.broadcast_sync_state(Some(cid.clone()), Some(nickname));
                        }
                    }
                    ClientMessage::ContentSafetyAlert {
                        category,
                        reason,
                        confidence,
                    } => {
                        if room.screen_sharer_id.as_deref() != Some(&cid) && !is_host {
                            continue;
                        }
                        let safe_cat = match category.as_str() {
                            "csam" | "porn" | "gambling" | "illegal-drugs" | "violence"
                            | "scam-illegal" => category,
                            _ => continue,
                        };
                        let safe_reason: String = reason.chars().take(300).collect();
                        let safe_conf = confidence.clamp(1.0, 100.0).round();
                        room.broadcast(
                            &ServerMessage::ContentSafetyAlert {
                                category: safe_cat,
                                reason: safe_reason.clone(),
                                confidence: safe_conf,
                                reported_by: nickname,
                                timestamp: now_ms(),
                            },
                            None,
                        );
                        let sys_msg = syncroom_protocol::ChatMessagePayload {
                            id: nanoid!(8),
                            sender_id: "system".to_string(),
                            sender_name: "Pelindung Konten".to_string(),
                            text: format!(
                                "Peringatan keamanan: layar diblokir otomatis ({}).",
                                safe_reason
                            ),
                            timestamp: now_ms(),
                            is_system: Some(true),
                        };
                        room.append_message(sys_msg.clone());
                        room.broadcast(&ServerMessage::ChatMessage { message: sys_msg }, None);
                    }
                    ClientMessage::EndRoom => {
                        if !is_host {
                            continue;
                        }
                        room.broadcast(
                            &ServerMessage::RoomEnded {
                                host_name: nickname.clone(),
                                reason: format!(
                                    "Host ({}) telah mematikan siaran dan menutup ruang ini.",
                                    nickname
                                ),
                            },
                            None,
                        );
                        let rid_owned = rid.clone();
                        rooms.remove(rid_owned.as_str());
                        active_room_id = None;
                        active_client_id = None;
                        break;
                    }
                    _ => {}
                }
            }
        }
    }

    if let (Some(rid), Some(cid)) = (active_room_id, active_client_id) {
        let mut rooms = store.rooms.write().await;
        if let Some(room) = rooms.get_mut(&rid) {
            if let Some(left) = room.clients.remove(&cid) {
                let leave_msg = ChatMessagePayload {
                    id: nanoid!(8),
                    sender_id: "system".to_string(),
                    sender_name: "Sistem".to_string(),
                    text: format!("{} keluar dari ruang.", left.nickname),
                    timestamp: now_ms(),
                    is_system: Some(true),
                };
                room.append_message(leave_msg.clone());
                room.broadcast(&ServerMessage::ChatMessage { message: leave_msg }, None);
                room.broadcast(
                    &ServerMessage::ParticipantsUpdated {
                        participants: room.participants(),
                        new_host_id: None,
                    },
                    None,
                );
                if left.is_host && !room.clients.is_empty() {
                    room.host_left_since = Some(now_ms());
                }
                if room.clients.is_empty() {
                    room.empty_since = Some(now_ms());
                }
            }
        }
    }

    writer_task.abort();
}

fn percent_encode_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push('%');
            out.push_str(&format!("{:02X}", b));
        }
    }
    out
}

async fn oauth_youtube_page() -> impl IntoResponse {
    let html = r#"<!doctype html>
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
    <p>Mengembalikan Anda ke aplikasi LDR Room...</p>
    <a id="open-app" class="btn" href="ldrroom://oauth/youtube">Kembali ke LDR Room</a>
  </div>
  <script>
    (function(){
      var h = window.location.hash || "";
      var appLink = "ldrroom://oauth/youtube" + h;
      document.getElementById("open-app").setAttribute("href", appLink);
      setTimeout(function(){ window.location.href = appLink; }, 200);
    })();
  </script>
</body>
</html>"#;
    (StatusCode::OK, Html(html.to_string()))
}

async fn room_deep_link_page(
    Path(room_id): Path<String>,
    headers: HeaderMap,
) -> impl IntoResponse {
    if !is_valid_room_id(&room_id) {
        return (
            StatusCode::BAD_REQUEST,
            Html("<!doctype html><html lang=\"id\"><body style=\"background:#0f1115;color:#f3f4f6;font-family:system-ui;padding:32px;text-align:center\"><h2>Kode ruang tidak valid</h2></body></html>".to_string()),
        );
    }

    let safe_room_id = sanitize_text(&room_id);
    let host = headers
        .get("x-forwarded-host")
        .or_else(|| headers.get("host"))
        .and_then(|v| v.to_str().ok())
        .unwrap_or("localhost:3001");
    let proto = headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_else(|| {
            if host.contains("trycloudflare.com") {
                "https"
            } else {
                "http"
            }
        });
    let origin = format!("{}://{}", proto, host);
    let encoded_origin = percent_encode_component(&origin);
    let share_url = sanitize_text(&format!("{}/room/{}", origin, room_id));
    let app_uri = format!("ldrroom://room/{}?server={}", safe_room_id, encoded_origin);
    let intent_uri = format!(
        "intent://room/{}?server={}#Intent;scheme=ldrroom;package=app.syncroom.mobile;end",
        safe_room_id, encoded_origin
    );

    let html = format!(
        r#"<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Gabung Ruang {room} · LDR Room</title>
  <style>
    body{{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;background:#0f1115;color:#f3f4f6;font-family:Inter,system-ui,-apple-system,sans-serif;padding:20px;box-sizing:border-box}}
    .card{{width:100%;max-width:420px;background:#171a21;border:1px solid #2b313f;border-radius:14px;padding:24px;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,.45)}}
    h1{{margin:0 0 8px;font-size:20px}}
    p{{margin:0 0 18px;font-size:13px;line-height:1.5;color:#a1a8b8}}
    .code{{display:inline-block;margin-bottom:18px;padding:6px 12px;border-radius:8px;background:#0b0d12;border:1px solid #2b313f;font-family:ui-monospace,monospace;font-size:14px;color:#e5a93b}}
    .btn{{display:block;width:100%;box-sizing:border-box;min-height:46px;line-height:46px;border-radius:9px;text-decoration:none;font-weight:600;font-size:14px;margin-bottom:10px;border:none;cursor:pointer}}
    .primary{{background:#e5a93b;color:#0f1115}}
    .secondary{{background:#20242e;color:#f3f4f6;border:1px solid #3c4457}}
    .hint{{margin-top:12px;font-size:12px;color:#7a8294}}
    a.dl{{color:#e5a93b;text-decoration:underline}}
  </style>
</head>
<body>
  <div class="card">
    <h1>Undangan Nonton LDR Room</h1>
    <p>Ketuk tombol di bawah untuk langsung membuka aplikasi <strong>LDR Room</strong> dan masuk ke ruang.</p>
    <div class="code">ID Ruang: {room}</div>
    <a class="btn primary" href="{intent_uri}">Buka di Aplikasi LDR Room</a>
    <a class="btn secondary" href="{app_uri}">Buka Tautan Langsung (ldrroom://)</a>
    <button class="btn secondary" type="button" onclick="copyLink(this)">Salin Tautan Ruang</button>
    <p class="hint">Jika belum punya APK, unduh rilis terbaru di <a class="dl" href="https://github.com/danielstputra/Watch-Party-App/releases/latest">GitHub Releases</a>.<br/>Lalu tempel tautan ini di tab <strong>Gabung Ruang</strong>.</p>
  </div>
  <script>
    function copyLink(btn){{
      navigator.clipboard?.writeText({share_json}).then(function(){{
        btn.textContent = "Tautan Disalin!";
        setTimeout(function(){{ btn.textContent = "Salin Tautan Ruang"; }}, 2000);
      }}).catch(function(){{}});
    }}
    setTimeout(function(){{ window.location.href = {app_json}; }}, 250);
  </script>
</body>
</html>"#,
        room = safe_room_id,
        intent_uri = intent_uri,
        app_uri = app_uri,
        share_json = serde_json::to_string(&share_url).unwrap_or_else(|_| "\"\"".to_string()),
        app_json = serde_json::to_string(&app_uri).unwrap_or_else(|_| "\"\"".to_string()),
    );

    (StatusCode::OK, Html(html))
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "syncroom_server=info,tower_http=info".into()),
        )
        .init();

    let store = RoomStore::new();
    let sweeper_store = store.clone();
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(15));
        loop {
            ticker.tick().await;
            sweeper_store.sweep_expired().await;
        }
    });

    let app = Router::new()
        .route("/health", get(health))
        .route("/room/{room_id}", get(room_deep_link_page))
        .route("/oauth/youtube", get(oauth_youtube_page))
        .route("/api/ice-servers", get(ice_servers_endpoint))
        .route("/api/version", get(version_endpoint))
        .route("/api/oembed", get(oembed_endpoint))
        .route("/api/rooms", post(create_room))
        .route("/api/rooms/{room_id}", get(get_room_info))
        .route("/ws", get(ws_handler))
        .layer(CorsLayer::permissive())
        .with_state(store);

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3001);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    tracing::info!(%addr, "SyncRoom Rust server listening");

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("failed to bind TCP port");
    axum::serve(listener, app)
        .await
        .expect("server exited unexpectedly");
}
