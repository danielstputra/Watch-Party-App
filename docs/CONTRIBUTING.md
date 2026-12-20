# Berkontribusi ke SyncRoom

Terima kasih sudah tertarik ikut membangun **SyncRoom**! Proyek ini dirancang agar ramah bagi kontributor baru maupun berpengalaman—mulai dari menambah dukungan platform video baru, tema UI, hingga optimasi sinkronisasi.

---

## 1. Persiapan Lokal (< 3 Menit)

Pastikan di perangkat kamu sudah terpasang **Node.js 20+** dan **pnpm 9+**.

```bash
# 1. Fork dan clone repositori
git clone https://github.com/<username-kamu>/syncroom.git
cd syncroom

# 2. Pasang dependensi
pnpm install

# 3. Jalankan web & server lokal secara bersamaan
pnpm dev
```

Aplikasi web akan berjalan di `http://localhost:5173` dan server WebSocket di `http://localhost:3001`.

---

## 2. Area Kontribusi Paling Ramah Pemula

Jika baru pertama kali berkontribusi, area berikut sangat terisolasi sehingga aman untuk dikerjakan tanpa harus memahami seluruh sistem:

1. **Menambah Media Adapter (`packages/adapters`):**
   * Buat file baru, misal `packages/adapters/src/vimeo.ts`.
   * Implementasikan antarmuka `MediaAdapter`.
   * Daftarkan *adapter* di `packages/adapters/src/index.ts`.
   * Tambahkan *unit test* untuk fungsi `canHandle()`.
2. **Paket Reaksi Emoji & Tema UI (`packages/ui`):**
   * Tambahkan tema ruang nonton (misal mode bioskop, kontras tinggi) atau paket reaksi baru.
3. **Terjemahan Bahasa (i18n):**
   * Bantu menerjemahkan antarmuka ke bahasa lain agar makin banyak orang bisa memakainya.
4. **Cari Issue `good-first-issue`:**
   * Cek tab **Issues** di GitHub dan pilih label `good-first-issue` atau `help-wanted`.

---

## 3. Aturan Pull Request (PR)

* Gunakan cabang (*branch*) terpisah dari `main`, misal: `feat/hls-adapter` atau `fix/subtitle-srt-parser`.
* Gunakan format *commit* **Conventional Commits** (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`).
* Pastikan semua pemeriksaan lulus sebelum membuka PR:

  ```bash
  pnpm typecheck
  pnpm lint
  pnpm test
  ```
* Jelaskan singkat **apa yang diubah** dan **cara mengujinya** di deskripsi PR (lampirkan *screenshot*/GIF jika mengubah UI).

---

## 4. Kode Etik

Hormati sesama kontributor, berikan umpan balik yang konstruktif pada *code review*, dan jaga agar komunitas tetap inklusif serta fokus pada privasi dan kemudahan pengguna.