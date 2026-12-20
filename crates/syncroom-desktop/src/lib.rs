//! Native desktop bridge for SyncRoom (Tauri v2 + libmpv integration target for v1.5).
//! Computes local video fingerprints directly on disk without loading entire movies into memory.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const FINGERPRINT_CHUNK_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalVideoProbe {
    pub file_name: String,
    pub file_size_bytes: u64,
    pub fingerprint: String,
    pub requires_native_mpv: bool,
    pub codec_note: Option<String>,
}

pub fn inspect_container_codec(file_name: &str) -> (bool, Option<String>) {
    let lower = file_name.to_ascii_lowercase();
    if lower.ends_with(".mkv") {
        (
            true,
            Some("Format MKV terdeteksi. Di aplikasi Desktop, pemutaran diarahkan ke libmpv untuk dukungan penuh HEVC/AC3/DTS dan subtitle ASS.".to_string()),
        )
    } else if lower.ends_with(".avi") || lower.ends_with(".wmv") || lower.ends_with(".flv") {
        (
            true,
            Some("Format container lawas. Gunakan pemutar native libmpv untuk kompatibilitas penuh.".to_string()),
        )
    } else {
        (false, None)
    }
}

/// Computes SHA-256 fingerprint using the first 64 KB + last 64 KB + file size + rounded duration.
pub fn compute_file_fingerprint(path: &Path, duration_sec: f64) -> std::io::Result<LocalVideoProbe> {
    let mut file = File::open(path)?;
    let file_size_bytes = file.metadata()?.len();

    let head_len = file_size_bytes.min(FINGERPRINT_CHUNK_BYTES) as usize;
    let mut head_buf = vec![0u8; head_len];
    file.read_exact(&mut head_buf)?;

    let tail_start = file_size_bytes.saturating_sub(FINGERPRINT_CHUNK_BYTES);
    let tail_len = (file_size_bytes - tail_start) as usize;
    let mut tail_buf = vec![0u8; tail_len];
    file.seek(SeekFrom::Start(tail_start))?;
    file.read_exact(&mut tail_buf)?;

    let mut hasher = Sha256::new();
    hasher.update(&head_buf);
    hasher.update(&tail_buf);
    hasher.update(file_size_bytes.to_le_bytes());
    let rounded_dur = (duration_sec * 10.0).round() / 10.0;
    hasher.update(rounded_dur.to_le_bytes());
    let digest = hex::encode(hasher.finalize());

    let file_name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "video".to_string());
    let (requires_native_mpv, codec_note) = inspect_container_codec(&file_name);

    Ok(LocalVideoProbe {
        file_name,
        file_size_bytes,
        fingerprint: format!("lf-{}", &digest[..24]),
        requires_native_mpv,
        codec_note,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flags_mkv_for_native_mpv() {
        let (needs_mpv, note) = inspect_container_codec("movie.mkv");
        assert!(needs_mpv);
        assert!(note.is_some());

        let (needs_mpv_mp4, note_mp4) = inspect_container_codec("movie.mp4");
        assert!(!needs_mpv_mp4);
        assert!(note_mp4.is_none());
    }
}
