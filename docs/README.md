# SyncRoom — Watch Party Tanpa Akun (Open-Source)

Nonton bareng film lokal, video YouTube, dan *screen share* bersama teman atau pasangan jarak jauh—**cukup bagikan satu tautan**. Tanpa *login*, tanpa iklan, tanpa batasan langganan, dan ramah *self-hosting*.

> **Status Proyek:** Tahap pengembangan awal (MVP v1.0). Lihat [`PRD.md`](./PRD.md) dan [`ARCHITECTURE.md`](./ARCHITECTURE.md) untuk detail rancangan lengkap.

---

## Fitur Utama

* **Zero-Friction (Tanpa Akun):** Buat ruang dalam 1 klik, bagikan tautan atau QR Code, langsung nonton dalam < 5 detik.
* **Local File Sync (Kualitas Asli):** Putar file film lokal di perangkat masing-masing tanpa *upload*—hanya menyinkronkan *timestamp* dan *subtitle* (`.srt`/`.vtt`).
* **YouTube & URL Sync:** Tempel tautan video dan tonton serentak dengan koreksi *drift* otomatis (*Soft Sync* & *Hard Seek*).
* **Obrolan Mengambang & Reaksi Emoji:** *Floating chat* transparan di mode layar penuh tanpa mengganggu tontonan.
* **Ephemeral & Privat:** Tidak ada database riwayat tontonan; ruang otomatis terhapus saat semua peserta keluar.
* **Lintas Perangkat:** Berjalan langsung di *browser* (PWA Android, Windows, macOS), dengan aplikasi *native* Desktop (`libmpv`) & Android (`ExoPlayer`) pada roadmap v1.5.

---

## Self-Host Cepat (Docker)

Jalankan server SyncRoom pribadi di VPS atau jaringan lokal hanya dengan satu perintah:

```bash
git clone https://github.com/<org>/syncroom.git
cd syncroom
docker compose -f deploy/docker-compose.yml up -d
```

---

## Pengembangan Lokal

```bash
pnpm install
pnpm dev
```

Untuk panduan arsitektur, aturan *AI coding agent*, dan cara berkontribusi, silakan baca:

* [`PRD.md`](./PRD.md) — Spesifikasi produk & roadmap v1.0–v2.0
* [`ARCHITECTURE.md`](./ARCHITECTURE.md) — Desain teknis, protokol sinkronisasi, & WebRTC
* [`DESIGN.md`](./DESIGN.md) — Arah visual & aturan Anti AI Slop
* [`SECURITY.md`](./SECURITY.md) — Kebijakan keamanan, threat model, & pelaporan kerentanan
* [`AGENTS.md`](./AGENTS.md) — Panduan & batasan untuk *AI coding agent*
* [`CONTRIBUTING.md`](./CONTRIBUTING.md) — Panduan kontributor open-source
* [`LICENSE.md`](./LICENSE.md) — Lisensi MIT SyncRoom

---

## Lisensi

Dirilis di bawah lisensi **MIT** (atau **AGPL-3.0** sesuai keputusan final repositori).