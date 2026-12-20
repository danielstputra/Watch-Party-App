# SECURITY.md: Kebijakan Keamanan SyncRoom

Dokumen ini menjelaskan prinsip keamanan, ancaman yang dimitigasi, dan cara melaporkan kerentanan pada proyek open-source **SyncRoom (Watch Party Tanpa Akun)**.

---

## 1. Versi yang Didukung

| Versi | Status Dukungan Keamanan |
| :--- | :--- |
| `1.0.x` (MVP Web/PWA + Server) | Didukung penuh |
| `< 1.0.0` | Tidak didukung |

---

## 2. Arsitektur Keamanan & Privasi

SyncRoom dirancang dengan prinsip *privacy-by-design* dan *ephemeral-first*:

1. **Tanpa Akun & Tanpa Database Permanen:** Server tidak menyimpan email, kata sandi, IP jangka panjang, maupun riwayat tontonan. Seluruh *state* ruang hanya berada di memori (`in-memory`) dan otomatis dihapus setelah *grace period* 5 menit saat seluruh peserta keluar.
2. **Pemisahan Control Plane & Media Plane:** File video lokal diputar langsung dari penyimpanan perangkat pengguna tanpa pernah diunggah ke server. Server hanya memproses *timestamp*, *fingerprint* 64 KB awal/akhir, dan *subtitle* (batas maksimal 512 KB).
3. **Token Host Ephemeral & PIN Ruang:**
   - Setiap ruang memakai ID acak `nanoid(10)` dengan opsi PIN 4 hingga 6 digit.
   - PIN dan *host token* disimpan di memori server dalam bentuk hash SHA-256 dengan *salt* acak serta dibandingkan menggunakan perbandingan *constant-time* (`timingSafeEqual`).
   - *Host token* di klien hanya disimpan di `sessionStorage` tab aktif.
4. **Validasi Input & Sanitasi:**
   - Seluruh pesan WebSocket divalidasi secara ketat menggunakan skema Zod (`packages/protocol`). Payload yang tidak sesuai atau JSON rusak ditolak dengan kode error `INVALID_PAYLOAD`.
   - Seluruh pesan obrolan, nama panggilan, judul media, dan label *subtitle* disanitasi terhadap XSS sebelum disimpan atau disiarkan.
5. **Rate Limiting & Batas Payload:**
   - Batas maksimal **5 aksi kontrol/obrolan per detik** per koneksi klien untuk mencegah *spam* dan *seek flooding*.
   - Batas payload WebSocket server `768 KB` (cukup untuk *subtitle* maksimal `512 KB` beserta amplop JSON).
   - Batas maksimal `32` peserta per ruang untuk menjaga stabilitas memori.
6. **Tanpa Kredensial Statis di Frontend:** Kredensial TURN (saat WebRTC v1.1 diaktifkan) wajib diterbitkan secara dinamis menggunakan HMAC berbatas waktu dari server, tidak pernah ditanam di kode klien.

---

## 3. Threat Model Ringkas (STRIDE)

| Kategori | Potensi Risiko | Mitigasi Saat Ini (v1.0) |
| :--- | :--- | :--- |
| **Spoofing** | Peserta mengambil alih hak *host* | Verifikasi `hostToken` acak berbasis hash SHA-256 *constant-time*. |
| **Tampering** | Paket *state* lama memundurkan posisi putar | `VersionGate` monotonik di klien menolak `version <= lastVersion`. |
| **Repudiation** | Aksi *control* tanpa identitas pengirim | Setiap perubahan `SYNC_STATE` membawa `actorId` dan `actorName` yang diikat ke sesi koneksi. |
| **Information Disclosure** | Tebakan ID ruang atau intip film lokal | ID acak `nanoid(10)` + opsi PIN 4 sampai 6 digit; file lokal tidak pernah keluar dari perangkat. |
| **Denial of Service** | *Chat spam*, *seek flood*, atau *subtitle* raksasa | *Rate limit* 5 aksi/detik, batas payload `768 KB`, batas `512 KB` subtitle, dan pembersihan ruang kosong otomatis. |
| **Elevation of Privilege** | Peserta biasa mengubah pengaturan ruang di mode *Host-Only* | Pemeriksaan otorisasi sisi server (`canControlPlayback` & `activeClient.isHost`). |

---

## 4. Rekomendasi Deployment Produksi (Self-Host)

- Gunakan **HTTPS / WSS** di depan server WebSocket (melalui Caddy, Nginx, atau Cloudflare Tunnel) agar token host, PIN, dan pesan obrolan terenkripsi saat transit.
- Batasi `CORS_ORIGIN` ke domain web resmi Anda (jangan biarkan wildcard pada lingkungan produksi tertutup).
- Terapkan *rate limiting* IP tambahan pada *reverse proxy* untuk endpoint `POST /api/rooms`.

---

## 5. Cara Melaporkan Kerentanan

Jika Anda menemukan celah keamanan, **jangan membuka GitHub Issue publik**. Laporkan secara privat melalui:

- **GitHub Security Advisories** pada tab *Security* repositori SyncRoom (direkomendasikan), atau
- Email pengelola keamanan repositori: `[SECURITY_EMAIL_PLACEHOLDER]` (ganti sebelum rilis publik).

Sertakan langkah reproduksi, dampak yang ditemukan, dan versi/commit terkait agar tim dapat meninjau dan merilis perbaikan secepatnya.
