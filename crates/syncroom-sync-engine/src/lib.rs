//! Pure Rust synchronization engine (NTP-lite clock offset, expected playback time,
//! monotonic version gating, and 3-tier drift correction).

use std::collections::VecDeque;

pub const DRIFT_IGNORE_THRESHOLD_MS: f64 = 150.0;
pub const DRIFT_SOFT_SYNC_STOP_MS: f64 = 50.0;
pub const DRIFT_HARD_SEEK_THRESHOLD_MS: f64 = 1500.0;
pub const SOFT_SYNC_FAST_RATE: f64 = 1.05;
pub const SOFT_SYNC_SLOW_RATE: f64 = 0.95;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClockSample {
    pub client_sent_ts: u64,
    pub server_ts: u64,
    pub client_recv_ts: u64,
    pub rtt_ms: f64,
    pub offset_ms: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PlaybackAnchor {
    pub is_playing: bool,
    pub anchor_media_time: f64,
    pub anchor_server_ts: u64,
    pub playback_rate: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum DriftAction {
    Ignore {
        drift_ms: f64,
        expected_time_sec: f64,
        target_rate: f64,
    },
    SoftSync {
        drift_ms: f64,
        expected_time_sec: f64,
        target_rate: f64,
    },
    HardSeek {
        drift_ms: f64,
        expected_time_sec: f64,
        target_time_sec: f64,
        target_rate: f64,
    },
}

/// Computes RTT and clock offset from a single PING/PONG round trip.
pub fn compute_clock_sample(client_sent_ts: u64, server_ts: u64, client_recv_ts: u64) -> ClockSample {
    let rtt_ms = client_recv_ts.saturating_sub(client_sent_ts) as f64;
    let offset_ms = server_ts as f64 - (client_sent_ts as f64 + rtt_ms / 2.0);
    ClockSample {
        client_sent_ts,
        server_ts,
        client_recv_ts,
        rtt_ms,
        offset_ms,
    }
}

/// Rolling lowest-RTT clock offset estimator.
#[derive(Debug, Clone)]
pub struct ClockEstimator {
    samples: VecDeque<ClockSample>,
    max_samples: usize,
    offset_ms: f64,
    rtt_ms: f64,
}

impl ClockEstimator {
    pub fn new(max_samples: usize) -> Self {
        Self {
            samples: VecDeque::with_capacity(max_samples.max(1)),
            max_samples: max_samples.max(1),
            offset_ms: 0.0,
            rtt_ms: 0.0,
        }
    }

    pub fn record_sample(&mut self, client_sent_ts: u64, server_ts: u64, client_recv_ts: u64) -> ClockSample {
        let sample = compute_clock_sample(client_sent_ts, server_ts, client_recv_ts);
        if self.samples.len() >= self.max_samples {
            self.samples.pop_front();
        }
        self.samples.push_back(sample);
        if let Some(best) = self.samples.iter().min_by(|a, b| a.rtt_ms.total_cmp(&b.rtt_ms)) {
            self.offset_ms = best.offset_ms;
            self.rtt_ms = best.rtt_ms;
        }
        sample
    }

    pub fn offset_ms(&self) -> f64 {
        self.offset_ms
    }

    pub fn rtt_ms(&self) -> f64 {
        self.rtt_ms
    }

    pub fn server_now(&self, local_now_ms: u64) -> f64 {
        local_now_ms as f64 + self.offset_ms
    }
}

/// Computes expected playback position in seconds at a given server timestamp.
pub fn compute_expected_time(anchor: PlaybackAnchor, server_now_ms: f64, duration_sec: Option<f64>) -> f64 {
    let mut expected = anchor.anchor_media_time;
    if anchor.is_playing {
        let elapsed_sec = ((server_now_ms - anchor.anchor_server_ts as f64) / 1000.0).max(0.0);
        expected = anchor.anchor_media_time + elapsed_sec * anchor.playback_rate;
    }

    if !expected.is_finite() || expected < 0.0 {
        expected = 0.0;
    }
    if let Some(dur) = duration_sec {
        if dur > 0.0 && expected > dur {
            expected = dur;
        }
    }
    expected
}

/// Evaluates the 3-tier drift correction policy.
pub fn evaluate_drift_correction(
    anchor: PlaybackAnchor,
    local_time_sec: f64,
    server_now_ms: f64,
    duration_sec: Option<f64>,
    is_currently_soft_syncing: bool,
) -> DriftAction {
    let expected_time_sec = compute_expected_time(anchor, server_now_ms, duration_sec);
    let drift_ms = (expected_time_sec - local_time_sec) * 1000.0;
    let abs_drift_ms = drift_ms.abs();
    let base_rate = if anchor.playback_rate > 0.0 {
        anchor.playback_rate
    } else {
        1.0
    };

    if !anchor.is_playing {
        if abs_drift_ms > DRIFT_IGNORE_THRESHOLD_MS {
            return DriftAction::HardSeek {
                drift_ms,
                expected_time_sec,
                target_time_sec: expected_time_sec,
                target_rate: base_rate,
            };
        }
        return DriftAction::Ignore {
            drift_ms,
            expected_time_sec,
            target_rate: base_rate,
        };
    }

    if abs_drift_ms > DRIFT_HARD_SEEK_THRESHOLD_MS {
        return DriftAction::HardSeek {
            drift_ms,
            expected_time_sec,
            target_time_sec: expected_time_sec,
            target_rate: base_rate,
        };
    }

    let enter_threshold = if is_currently_soft_syncing {
        DRIFT_SOFT_SYNC_STOP_MS
    } else {
        DRIFT_IGNORE_THRESHOLD_MS
    };

    if abs_drift_ms >= enter_threshold {
        let multiplier = if drift_ms > 0.0 {
            SOFT_SYNC_FAST_RATE
        } else {
            SOFT_SYNC_SLOW_RATE
        };
        let target_rate = ((base_rate * multiplier) * 1000.0).round() / 1000.0;
        return DriftAction::SoftSync {
            drift_ms,
            expected_time_sec,
            target_rate,
        };
    }

    DriftAction::Ignore {
        drift_ms,
        expected_time_sec,
        target_rate: base_rate,
    }
}

/// Drops out-of-order stale state packets using monotonic server version numbers.
#[derive(Debug, Default, Clone)]
pub struct VersionGate {
    last_version: Option<u64>,
}

impl VersionGate {
    pub fn new() -> Self {
        Self { last_version: None }
    }

    pub fn accept(&mut self, version: u64) -> bool {
        match self.last_version {
            Some(prev) if version <= prev => false,
            _ => {
                self.last_version = Some(version);
                true
            }
        }
    }

    pub fn last_version(&self) -> Option<u64> {
        self.last_version
    }
}

pub fn format_timecode(total_seconds: f64) -> String {
    let safe = if total_seconds.is_finite() && total_seconds > 0.0 {
        total_seconds.floor() as u64
    } else {
        0
    };
    let hours = safe / 3600;
    let minutes = (safe % 3600) / 60;
    let seconds = safe % 60;
    if hours > 0 {
        format!("{hours:02}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes:02}:{seconds:02}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_lowest_rtt_clock_sample() {
        let mut estimator = ClockEstimator::new(5);
        estimator.record_sample(1000, 1600, 1200);
        estimator.record_sample(2000, 2510, 2020);
        estimator.record_sample(3000, 3700, 3400);
        assert_eq!(estimator.rtt_ms(), 20.0);
        assert_eq!(estimator.offset_ms(), 500.0);
    }

    #[test]
    fn keeps_paused_time_fixed() {
        let expected = compute_expected_time(
            PlaybackAnchor {
                is_playing: false,
                anchor_media_time: 120.5,
                anchor_server_ts: 10_000,
                playback_rate: 1.0,
            },
            25_000.0,
            None,
        );
        assert_eq!(expected, 120.5);
    }

    #[test]
    fn ignores_small_drift() {
        let action = evaluate_drift_correction(
            PlaybackAnchor {
                is_playing: true,
                anchor_media_time: 100.0,
                anchor_server_ts: 10_000,
                playback_rate: 1.0,
            },
            100.1,
            10_000.0,
            None,
            false,
        );
        assert!(matches!(action, DriftAction::Ignore { .. }));
    }

    #[test]
    fn soft_syncs_medium_drift() {
        let action = evaluate_drift_correction(
            PlaybackAnchor {
                is_playing: true,
                anchor_media_time: 100.0,
                anchor_server_ts: 10_000,
                playback_rate: 1.0,
            },
            99.4,
            10_000.0,
            None,
            false,
        );
        match action {
            DriftAction::SoftSync { target_rate, .. } => assert_eq!(target_rate, 1.05),
            other => panic!("expected SoftSync, got {other:?}"),
        }
    }

    #[test]
    fn hard_seeks_large_drift() {
        let action = evaluate_drift_correction(
            PlaybackAnchor {
                is_playing: true,
                anchor_media_time: 100.0,
                anchor_server_ts: 10_000,
                playback_rate: 1.0,
            },
            97.5,
            10_000.0,
            None,
            false,
        );
        assert!(matches!(action, DriftAction::HardSeek { .. }));
    }

    #[test]
    fn version_gate_drops_stale_packets() {
        let mut gate = VersionGate::new();
        assert!(gate.accept(1));
        assert!(!gate.accept(1));
        assert!(!gate.accept(0));
        assert!(gate.accept(3));
        assert!(!gate.accept(2));
        assert_eq!(gate.last_version(), Some(3));
    }

    #[test]
    fn formats_timecodes() {
        assert_eq!(format_timecode(0.0), "00:00");
        assert_eq!(format_timecode(65.0), "01:05");
        assert_eq!(format_timecode(3661.0), "01:01:01");
    }
}
