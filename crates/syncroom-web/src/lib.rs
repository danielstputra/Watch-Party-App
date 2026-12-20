//! Rust Web/WASM shared core for SyncRoom frontend.
//! Re-exports protocol validation and the NTP-lite 3-tier drift sync engine
//! so a Leptos/Trunk WASM shell can consume the exact same logic as the Axum server.

use syncroom_sync_engine::{evaluate_drift_correction, DriftAction, PlaybackAnchor};

/// Helper verifying room sync state in Rust frontend modules.
pub fn next_sync_action(
    is_playing: bool,
    anchor_media_time: f64,
    anchor_server_ts: u64,
    playback_rate: f64,
    local_time_sec: f64,
    server_now_ms: f64,
    is_soft_syncing: bool,
) -> DriftAction {
    evaluate_drift_correction(
        PlaybackAnchor {
            is_playing,
            anchor_media_time,
            anchor_server_ts,
            playback_rate,
        },
        local_time_sec,
        server_now_ms,
        None,
        is_soft_syncing,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_wasm_sync_action_matches_engine() {
        let action = next_sync_action(true, 10.0, 1000, 1.0, 10.05, 1000.0, false);
        assert!(matches!(action, DriftAction::Ignore { .. }));
    }
}
