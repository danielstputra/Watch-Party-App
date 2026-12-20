# Product Requirements Document (PRD): SyncRoom — Watch Party Tanpa Akun

| Atribut | Detail |
| :--- | :--- |
| **Nama Kode Proyek** | **SyncRoom** (tentatif — dapat disesuaikan saat rilis publik) |
| **Versi Dokumen** | 1.0 (Baseline MVP) |
| **Target Platform** | Web / PWA (v1.0), Desktop Windows/macOS/Linux & Android (v1.5) |
| **Model Distribusi** | Open-Source (Rekomendasi lisensi: **MIT** atau **AGPL-3.0**) + Self-Host via Docker |
| **Target Waktu MVP** | 4 Minggu (Solo Developer / Tim Kecil) |

---

## 1. Ringkasan Eksekutif & Visi Produk

**SyncRoom** adalah aplikasi menonton bersama (*watch party*) lintas platform yang sepenuhnya **tanpa akun (*account-less*)**, bebas iklan, dan mengutamakan privasi. Pengguna cukup membagikan satu tautan ruang sementara (*ephemeral room*) untuk menyinkronkan pemutaran video YouTube, file film lokal di perangkat masing-masing, maupun *screen share* beserta obrolan mengambang dan *voice chat*.

### Prinsip Desain Utama

* **Zero-Friction:** Masuk ruang dan mulai menonton dalam waktu kurang dari 5 detik tanpa registrasi email, kata sandi, atau verifikasi OTP.
* **Privacy & Ephemeral-First:** Tidak menyimpan riwayat tontonan di database permanen; seluruh data ruang otomatis terhapus dari memori server saat semua peserta keluar.
* **Modular & Contributor-Friendly:** Pemutar video menggunakan *Adapter Pattern* sehingga developer lain mudah menambahkan sumber media, tema, atau paket stiker baru.

---

## 2. Target Pengguna & Skenario Utama

| Persona | Kebutuhan Inti | Skenario Penggunaan |
| :--- | :--- | :--- |
| **Pasangan Jarak Jauh (LDR)** | Nonton film kualitas penuh + ngobrol suara tanpa ribet dua aplikasi. | Memutar file film lokal masing-masing di Android/laptop + *voice chat* dengan *auto-ducking*. |
| **Teman Nongkrong / Komunitas** | Nonton bareng YouTube, konser, atau *highlight* sambil komentar cepat. | Membuat antrean tautan YouTube, melempar reaksi emoji, dan *floating chat* di mode layar penuh. |
| **Mahasiswa & Pekerja Remote** | Diskusi rekaman kuliah atau video tutorial panjang secara sinkron. | Mode demokrasi (siapa saja boleh *pause/seek* untuk bertanya) + *screen share* P2P. |
| **Developer & Self-Hoster** | Kontrol penuh atas privasi, server lokal, dan kebebasan kustomisasi. | Menjalankan `docker compose up` di VPS pribadi atau menyumbang *adapter* platform baru di GitHub. |

---

## 3. Ruang Lingkup MVP v1.0 (*In-Scope* vs. *Out-of-Scope*)

Agar versi 1.0 bisa dirilis cepat dalam 4 minggu dan langsung divalidasi oleh pengguna nyata, ruang lingkup dibatasi secara tegas.

### Termasuk di MVP v1.0 (*In-Scope*)

* Aplikasi Web responsif & *installable* (**PWA**) yang berjalan mulus di Chrome, Safari, dan Firefox (Android, Windows, macOS).
* Pembuatan ruang instan (*ephemeral room*) dengan ID acak (`nanoid`) dan opsi PIN 4–6 digit.
* Dua *media adapter* inti: **YouTube URL Sync** dan **Local File Sync** (MP4/WebM di *browser* + validasi kecocokan durasi file).
* Sinkronisasi *subtitle* (`.srt` / `.vtt`) dari *host* ke seluruh peserta.
* Mesin sinkronisasi `sync-engine` (estimasi *Clock Offset* ala NTP-lite + koreksi *drift* 3 tingkat).
* Obrolan mengambang (*Floating Overlay Chat*) dan reaksi emoji instan.
* Mode kontrol ruang: *Host-Only* dan *Demokrasi* (semua peserta bisa kontrol), plus pemulihan *Host Token* via `sessionStorage`.
* Paket *self-host* 1 perintah menggunakan Docker (`apps/server` + `apps/web`).

### Ditunda ke Fase Berikutnya (*Out-of-Scope* v1.0)

* *Voice chat* WebRTC, *auto-ducking*, dan *P2P Screen Share* — masuk **v1.1** (memastikan fondasi sinkronisasi video stabil terlebih dahulu).
* Aplikasi *native* Desktop (Tauri v2 + `libmpv`) untuk format `.mkv`/HEVC/AC3 dan Android (Capacitor + Media3/ExoPlayer + PiP) — masuk **v1.5**.
* Ekstensi *browser* untuk platform DRM pihak ketiga (Netflix, Disney+, Prime) — masuk **v2.0**.
* Sistem akun permanen, profil pengguna, atau daftar teman — **tidak pernah dibuat** karena bertentangan dengan visi produk.

---

## 4. Kebutuhan Fungsional (MVP v1.0)

### 4.1 Manajemen Ruang (*Room Management*)

* **FR-01 (Buat Ruang):** Pengguna dapat membuat ruang baru dengan 1 klik, memilih nama panggilan (*nickname*), dan opsional memasang PIN ruangan.
* **FR-02 (Bagikan & Gabung):** Sistem menghasilkan tautan unik dan **QR Code** agar pengguna Android bisa langsung bergabung dari layar laptop teman.
* **FR-03 (Pemulihan Host):** Server menerbitkan *ephemeral host token* ke *browser* pembuat ruang agar hak *host* tidak hilang saat *refresh* atau pindah jaringan Wi-Fi ke 4G. Jika *host* keluar permanen lebih dari 60 detik, hak *host* otomatis dialihkan ke peserta paling awal.
* **FR-04 (Pembersihan Otomatis):** Ruang kosong otomatis dihapus dari memori server setelah *grace period* 5 menit.

### 4.2 Pemutar & Mesin Sinkronisasi (*Playback & Sync*)

* **FR-05 (YouTube Adapter):** *Host* menempelkan tautan YouTube; semua peserta memuat pemutar yang sama dan mulai di detik yang sama.
* **FR-06 (Local File Adapter):** Peserta memilih file video lokal dari perangkat tanpa mengunggahnya. Aplikasi mencocokkan *fingerprint* (64 KB awal/akhir + durasi); jika durasi berbeda lebih dari 3 detik, tampilkan peringatan *mismatch*.
* **FR-07 (Subtitle Sync):** *Host* dapat memilih file `.srt` atau `.vtt` lokal; sistem mengonversi `.srt` ke `.vtt` di klien dan menyiarkannya lewat WebSocket (batas maksimal 512 KB) ke seluruh peserta.
* **FR-08 (Smart Drift Correction):**
  * Selisih kurang dari 150 ms: diabaikan.
  * Selisih 150 ms hingga 1.500 ms: *Soft Sync* (ubah kecepatan sementara ke `0.95x` atau `1.05x`).
  * Selisih lebih dari 1.500 ms: *Hard Seek* langsung ke posisi *expected time*.
* **FR-09 (Buffering Handling):** Indikator status menampilkan siapa yang sedang *buffering*, dengan opsi *toggle* "Tunggu peserta *buffering*" (aktif/nonaktif).

### 4.3 Interaksi Sosial (*Social Overlay*)

* **FR-10 (Floating Chat):** Pesan obrolan muncul sebagai *overlay* semi-transparan di sudut layar saat mode layar penuh (*fullscreen*), dengan tombol cepat untuk menyembunyikan (*hide chat*).
* **FR-11 (Reaksi Emoji):** 6–8 tombol reaksi cepat yang melayang singkat di sisi kanan layar tanpa menghalangi *subtitle*.

---

## 5. Kebutuhan Non-Fungsional (NFR)

| Kategori | Target Standar | Implementasi Teknis |
| :--- | :--- | :--- |
| **Akurasi Sinkronisasi** | Selisih rata-rata di bawah 150 ms pada jaringan stabil. | Kompensasi *Clock Offset* NTP-lite + *State-Based Sync*. |
| **Waktu Masuk Ruang** | Kurang dari 5 detik sejak tautan dibuka. | Bundle PWA ringan, tanpa halaman *login*, koneksi WebSocket instan. |
| **Efisiensi Server** | Minimal 500 ruang aktif bersamaan pada VPS 1 vCPU / 512 MB RAM. | *In-memory state* (Node.js Fastify + `ws`), tanpa *transcoding* media. |
| **Keamanan Dasar** | Tahan *spam* obrolan dan *seek flooding*. | *Rate limiting* (maksimal 5 aksi/detik per klien), sanitasi teks XSS, validasi payload dengan Zod. |
| **Aksesibilitas Mobile** | Nyaman dioperasikan satu tangan di layar Android (portrait & landscape). | Kontrol sentuh minimal 44x44 px, tata letak adaptif untuk *chat* di bawah video saat portrait. |

---

## 6. Arsitektur Ringkas & Tech Stack

* **Monorepo:** `pnpm` Workspaces + Turborepo (`apps/web`, `apps/server`, `apps/desktop`, `apps/mobile`, `packages/protocol`, `packages/sync-engine`, `packages/adapters`, `packages/ui`).
* **Frontend (Web/PWA):** React + TypeScript + Vite + TailwindCSS + Zustand.
* **Backend (Signaling & Sync):** Node.js (Fastify + `ws`) + Zod, *in-memory state* tanpa database wajib.
* **Desktop (v1.5):** Tauri v2 (Rust + `libmpv` untuk dukungan MKV/HEVC/AC3 *native*).
* **Android (v1.5):** Capacitor + Native Plugin Media3/ExoPlayer + *Picture-in-Picture* (PiP) + *Foreground Service*.
* **WebRTC (v1.1):** Mesh P2P + Coturn (TURNS TCP/TLS port 443) + kredensial HMAC dinamis + *Trickle ICE* & *ICE Restart*.

---

## 7. Metrik Keberhasilan (KPI)

### Metrik Produk (Pengguna Umum)

* Tingkat keberhasilan bergabung (*Join-to-Play Rate*) lebih dari 85% dalam 30 detik pertama.
* Rata-rata durasi sesi menonton bersama lebih dari 20 menit per ruang.
* Jumlah *Hard Seek* tak terduga kurang dari 2 kali per jam pada koneksi normal.

### Metrik Ekosistem (Open-Source)

* Waktu *setup* lokal untuk kontributor baru kurang dari 3 menit (`pnpm install && pnpm dev`).
* Minimal 3 *Media Adapter* atau tema tambahan yang disumbangkan kontributor eksternal dalam 3 bulan setelah rilis publik.

---

## 8. Roadmap Pengembangan Bertahap

### Fase 1: MVP v1.0 — "Web-First & Core Sync" (Minggu 1–4)

*Fokus: Pengalaman menonton sinkron yang solid di browser (Android, Windows, macOS) dan siap di-self-host.*

| Minggu | Fokus Pekerjaan | Deliverable Utama |
| :--- | :--- | :--- |
| **Minggu 1** | Fondasi Monorepo & Protokol | Setup `pnpm` + Turborepo, skema pesan WebSocket (`packages/protocol`), server Node.js *in-memory*, dan *unit test* `sync-engine` (NTP-lite + 3-tier drift). |
| **Minggu 2** | Media Adapters & Player UI | Kontrak `MediaAdapter`, implementasi YouTube Adapter, Local File Adapter + *fingerprint* durasi, konverter & sinkronisasi `.srt`/`.vtt`. |
| **Minggu 3** | Interaksi & UX Mobile/Desktop | *Floating overlay chat*, reaksi emoji, pembuatan ruang + QR Code + PIN, *Host Token recovery*, kontrol mode *Host vs Demokrasi*. |
| **Minggu 4** | Polish, Docker & Rilis Publik | Konfigurasi PWA, *rate limiting*, `docker-compose.yml` 1-perintah, dokumentasi `CONTRIBUTING.md`, demo video 30 detik, rilis GitHub v1.0. |

### Fase 2: v1.1 — "Voice Chat, Screen Share & Playlist" (Minggu 5–8)

*Fokus: Melengkapi rasa kebersamaan agar pengguna tidak perlu membuka Discord/WhatsApp secara terpisah.*

* **Voice Chat WebRTC (Mesh P2P):** Untuk ruang hingga 6–8 peserta, dilengkapi fitur *Push-to-Talk*, *Mute*, dan **Auto-Ducking** (volume film mengecil otomatis saat ada yang bicara).
* **P2P Screen Share:** Berbagi layar/tab dari laptop/Mac dengan penyesuaian *bitrate* otomatis jika melewati jalur TURN.
* **Ketahanan Jaringan Indonesia:** Integrasi Coturn (TURNS TCP/TLS port 443), kredensial HMAC dinamis, *Trickle ICE*, dan *ICE Restart* otomatis.
* **Antrean Video (*Shared Playlist*):** Peserta bisa menambahkan beberapa tautan YouTube/HLS ke daftar putar bersama.

### Fase 3: v1.5 — "Native Companion: Desktop & Android" (Bulan 3)

*Fokus: Mengatasi keterbatasan codec browser dan meningkatkan kenyamanan di perangkat mobile.*

* **Aplikasi Desktop (Tauri v2):** Integrasi *native engine* **`libmpv`** sehingga file lokal `.mkv`, *codec* HEVC/H.265, audio AC3/DTS, dan *subtitle* animasi `.ass`/`.ssa` berjalan mulus.
* **Aplikasi Android (Capacitor):** Integrasi **Media3/ExoPlayer** untuk pemutaran lokal penuh, mode **Picture-in-Picture (PiP)**, serta *Foreground Service* agar *voice chat* tidak mati saat layar dikunci.

### Fase 4: v2.0 — "Open-Source Ecosystem & Scale" (Bulan 4+)

*Fokus: Memperluas adopsi melalui kontribusi komunitas.*

* **Ekstensi Browser Komunitas:** Jembatan sinkronisasi untuk pemutar web pihak ketiga (Chrome/Firefox/Edge).
* **Arsitektur Plugin Terbuka:** Dukungan *adapter* komunitas (HLS/m3u8, Jellyfin/Plex lokal, SoundCloud, Google Drive) dan paket tema/stiker kustom.
* **Opsional SFU Bridge (LiveKit):** Opsi konfigurasi bagi *self-hoster* yang ingin membuka ruang nonton besar (lebih dari 10–50 orang dengan *voice chat* dan *screen share* stabil).

---

## 9. Risiko Utama & Strategi Mitigasi

| Risiko | Dampak | Strategi Mitigasi |
| :--- | :--- | :--- |
| **File MKV/Audio AC3 tidak bersuara di Browser (v1.0)** | Pengguna awam mengira aplikasi rusak saat memilih film lokal. | Deteksi dukungan *codec* sebelum putar; tampilkan panduan ramah (*"Format audio belum didukung browser, gunakan MP4/WebM atau gunakan aplikasi Desktop"*). |
| **Gagal sambung WebRTC di jaringan 4G/CGNAT Indonesia (v1.1)** | *Voice chat* dan *screen share* macet. | Wajib sediakan TURNS port 443 + *graceful degradation* (jika WebRTC gagal total, sinkronisasi video dan *floating chat* lewat WebSocket tetap berjalan normal). |
| **Penyalahgunaan server demo publik** | Server publik penuh oleh *bot* atau *bandwidth* TURN membengkak. | Terapkan *rate limiting* ketat per IP, batasi *maxBitrate* *screen share* di jalur *relay*, dan tampilkan panduan mudah untuk *self-host* sendiri. |
| **Kurangnya kontributor awal di GitHub** | Proyek sulit berkembang sendirian. | Pisahkan folder `packages/adapters` dengan dokumentasi langkah demi langkah + buat label *issue* `good-first-issue` sejak hari pertama rilis v1.0. |