# Arsitektur Teknis — SyncRoom

Dokumen ini menjelaskan desain sistem, protokol sinkronisasi, struktur monorepo, dan keputusan teknis inti untuk proyek open-source **SyncRoom (Watch Party Tanpa Akun)**.

---

## 1. Prinsip Arsitektur: Pemisahan *Control Plane* & *Media Plane*

Untuk menjaga biaya *self-hosting* tetap sangat rendah (cukup 1 VPS 1 vCPU / 512 MB RAM) dan memaksimalkan kualitas video, sistem memisahkan dua jalur komunikasi secara tegas:

1. **Control Plane (Client $\leftrightarrow$ Server via WebSocket):**
   * Menangani siklus hidup ruang sementara (*ephemeral room*), autentikasi *ephemeral host token*, daftar peserta, obrolan mengambang (*floating chat*), reaksi emoji, sinkronisasi *timestamp* pemutar, dan *signaling* WebRTC (SDP & ICE candidates).
   * **Tanpa Database Wajib:** Seluruh *state* ruangan disimpan di memori server (*in-memory Map* untuk *single-instance*, dengan opsi Redis *adapter* untuk *horizontal scaling*). Ruang kosong otomatis dibersihkan setelah *grace period* 5 menit.
2. **Media Plane (Langsung di Client / Peer-to-Peer):**
   * **URL Sync (YouTube/HLS/MP4):** Setiap klien memuat media langsung dari sumber/CDN aslinya.
   * **Local File Sync:** Setiap klien membaca file film langsung dari penyimpanan perangkat masing-masing tanpa *upload* ke server.
   * **Voice Chat & Screen Share (v1.1):** Mengalir langsung antarperangkat menggunakan **WebRTC Mesh (P2P)** untuk ruang kecil (hingga 6–8 peserta), dengan opsi *bridge* ke SFU open-source (seperti LiveKit) di v2.0.

---

## 2. Struktur Monorepo

Proyek menggunakan **pnpm Workspaces + Turborepo** agar skema protokol, mesin sinkronisasi, dan komponen UI dapat dibagikan ke seluruh platform (Web, Desktop, Android).

```text
syncroom/
├── apps/
│   ├── web/              # PWA utama (React + Vite + TailwindCSS + Zustand)
│   ├── server/           # Server WebSocket & Signaling (Node.js Fastify + ws)
│   ├── desktop/          # Wrapper Tauri v2 (Windows/macOS/Linux + bridge libmpv) [v1.5]
│   └── mobile/           # Wrapper Capacitor Android (+ plugin ExoPlayer & PiP) [v1.5]
├── packages/
│   ├── protocol/         # Skema pesan WebSocket & Zod validator (shared client/server)
│   ├── sync-engine/      # Algoritma NTP-lite, expected time, 3-tier drift correction
│   ├── adapters/         # Kontrak MediaAdapter & implementasi (youtube, local-file, dll.)
│   └── ui/               # Komponen UI bersama (player controls, floating chat, emoji)
├── docker-compose.yml    # Self-host 1 perintah (Server + Web + Coturn opsional)
├── PRD.md
├── ARCHITECTURE.md
├── AGENTS.md
└── CONTRIBUTING.md
```

---

## 3. Protokol Sinkronisasi Timestamp (`packages/sync-engine`)

Sistem menggunakan **State-Based Synchronization** (bukan sekadar kirim perintah *play/pause*) untuk mencegah *drift* akibat latensi jaringan atau *buffering*.

### 3.1 Estimasi Selisih Jam (*Clock Offset* ala NTP-Lite)

Saat terhubung ke WebSocket (dan diulang setiap 60 detik), klien melakukan 3–5 kali siklus `PING`/`PONG` untuk menghitung selisih jam lokal terhadap jam server:

$$
\text{RTT} = t_1 - t_0
$$

$$
\text{ClockOffset} = t_s - \left(t_0 + \frac{\text{RTT}}{2}\right)
$$

Dengan begitu, perkiraan waktu server saat ini adalah:

$$
\text{ServerNow} = \text{Date.now()} + \text{ClockOffset}
$$

### 3.2 Canonical Room State

Server memegang satu objek *state* per ruangan dan menaikkan nilai `version` setiap kali ada perubahan status pemutaran:

```json
{
  "type": "SYNC_STATE",
  "version": 42,
  "media": {
    "adapter": "local-file",
    "mediaId": "sha256-head-8f9a2c",
    "durationSec": 7420.5
  },
  "playback": {
    "isPlaying": true,
    "anchorMediaTime": 1245.20,
    "anchorServerTs": 1766239000500,
    "playbackRate": 1.0
  }
}
```

### 3.3 Perhitungan *Expected Time* & Koreksi 3 Tingkat

Jika `isPlaying == true`, posisi detik yang seharusnya diputar klien adalah:

$$
T_{\text{expected}} = \text{anchorMediaTime} + \left(\frac{\text{ServerNow} - \text{anchorServerTs}}{1000}\right) \times \text{playbackRate}
$$

Setiap 2–3 detik, klien menghitung $\text{drift} = T_{\text{expected}} - T_{\text{local}}$:

| Besar Selisih ($\lvert \text{drift} \rvert$) | Tindakan | Tujuan |
| :--- | :--- | :--- |
| $< 150\text{ ms}$ | Abaikan | Di bawah ambang persepsi; mencegah audio tersendat. |
| $150\text{ ms} \le \lvert \text{drift} \rvert \le 1500\text{ ms}$ | **Soft Sync (*Rate Nudging*)** | Ubah `playbackRate` sementara ke `1.05x` atau `0.95x` hingga selisih $< 50\text{ ms}$. |
| $> 1500\text{ ms}$ | **Hard Seek** | Langsung panggil `adapter.seek(T_expected)`. |

---

## 4. Arsitektur Adapter Media (`packages/adapters`)

Seluruh sumber media dibungkus di balik antarmuka tunggal `MediaAdapter` agar mesin sinkronisasi tidak bergantung pada platform video tertentu:

```typescript
export interface MediaAdapter {
  readonly id: string;
  canHandle(input: string | File): boolean;
  mount(container: HTMLElement): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(seconds: number): Promise<void>;
  setPlaybackRate(rate: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  onStateChange(cb: (event: PlayerEvent) => void): () => void;
  destroy(): void;
}
```

### Penanganan Khusus *Local File Sync*

* **Fingerprint Tanpa Upload:** Klien hanya membaca 64 KB awal + 64 KB akhir + durasi file untuk memvalidasi kecocokan file antarpeserta.
* **Sinkronisasi Subtitle:** File `.srt` dikonversi ke `.vtt` di sisi klien, lalu disiarkan lewat WebSocket (batas ukuran 512 KB) ke semua peserta.
* **Dukungan Codec Native (v1.5):** Web/PWA mendukung MP4/WebM standar browser; Desktop (Tauri) mendelegasikan pemutaran ke `libmpv` dan Android (Capacitor) ke Media3/ExoPlayer untuk dukungan penuh `.mkv`, HEVC, AC3/DTS, dan `.ass`.

---

## 5. Ketahanan Jaringan WebRTC (v1.1)

Untuk menghadapi CGNAT dan *Symmetric NAT* (umum di jaringan seluler Indonesia):

* **STUN + TURNS Port 443:** Gunakan Coturn dengan `tls-listening-port=443` (TCP/TLS) agar tidak diblokir *firewall* Wi-Fi publik/seluler, menggunakan kredensial dinamis HMAC berbatas waktu dari server WebSocket.
* **Trickle ICE & ICE Restart:** Kirim kandidat ICE secara bertahap dan lakukan `restartIce()` otomatis saat koneksi `disconnected` lebih dari 4 detik (misal saat pengguna Android pindah dari Wi-Fi ke 4G).
* **Optimasi Bandwidth Relay:** Jika `pc.getStats()` mendeteksi jalur `relay`, turunkan *maxBitrate* *screen share* otomatis (maks 1.2 Mbps @ 720p/24fps) sementara *voice chat* (Opus 24–32 kbps + DTX) tetap diprioritaskan.
* **Graceful Degradation:** Kegagalan WebRTC **tidak boleh** memutus koneksi WebSocket; sinkronisasi video, obrolan mengambang, dan reaksi emoji harus tetap berjalan normal.

---

## 6. Keamanan & Privasi (*Account-less*)

* **Room ID Acak:** Menggunakan `nanoid(10)` + opsi PIN 4–6 digit.
* **Ephemeral Host Token:** Token acak disimpan di `sessionStorage` perangkat *host* untuk pemulihan hak *host* saat *refresh*.
* **Validasi & Rate Limiting:** Seluruh pesan WebSocket wajib divalidasi dengan **Zod** (`packages/protocol`), sanitasi XSS pada pesan *chat*, dan pembatasan maksimal 5 aksi kontrol per detik per klien.