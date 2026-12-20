# AGENTS.md — Panduan untuk AI Coding Agent

Dokumen ini berisi konteks proyek, konvensi kode, dan aturan ketat bagi *AI coding agent* (Cursor, Windsurf, Claude Code, GitHub Copilot, dll.) yang bekerja pada repositori **SyncRoom**.

---

## 1. Ringkasan Proyek

**SyncRoom** adalah aplikasi *Watch Party* open-source **tanpa akun** (*account-less*), berbasis monorepo TypeScript (`pnpm` + Turborepo).

* **Prioritas saat ini:** MVP v1.0 (Web/PWA + Node.js WebSocket Server + Docker).
* **Sumber kebenaran produk:** Lihat `PRD.md` dan `ARCHITECTURE.md` sebelum membuat keputusan desain.

---

## 2. Tech Stack & Batasan Ketat

* **Package Manager:** WAJIB gunakan `pnpm`. Jangan gunakan `npm` atau `yarn`.
* **Bahasa:** TypeScript (`strict: true`) di seluruh *workspace*. Hindari penggunaan `any`; gunakan `unknown` + validasi **Zod**.
* **Frontend (`apps/web`, `packages/ui`):** React 18+, Vite, TailwindCSS, Zustand.
* **Backend (`apps/server`):** Node.js, Fastify, `ws`, Zod.
* **Testing:** Vitest untuk *unit test* (wajib untuk `packages/sync-engine` dan `packages/protocol`).

### Aturan "Jangan Lakukan" (*Hard Constraints*)

1. **JANGAN menambahkan database permanen** (PostgreSQL, MongoDB, SQLite) atau sistem *login*/registrasi akun. Semua *state* ruang di v1.0 bersifat *in-memory* dan *ephemeral*.
2. **JANGAN mengunggah file video ke server.** Mode *Local File Sync* harus murni memutar file lokal di klien dan hanya menyinkronkan *timestamp*, *fingerprint*, dan *subtitle* (maks 512 KB).
3. **JANGAN menaruh logika sinkronisasi *timestamp* di komponen React.** Seluruh perhitungan *Clock Offset*, *expected time*, dan *3-tier drift correction* wajib berada di `packages/sync-engine` (pure TypeScript, bebas dependensi DOM/React agar mudah diuji).
4. **JANGAN mem-bypass validasi protokol.** Setiap pesan WebSocket baru wajib didefinisikan terlebih dahulu di `packages/protocol` menggunakan skema Zod.
5. **JANGAN menanam kredensial statis** (termasuk kredensial TURN) di kode *frontend*.

---

## 3. Konvensi Struktur & Pola Kode

* **Adapter Pattern (`packages/adapters`):** Setiap sumber video baru (YouTube, Local File, HLS, dll.) wajib mengimplementasikan interface `MediaAdapter`. Jangan menulis `if (adapter === 'youtube')` di dalam `sync-engine` atau komponen pemutar utama.
* **State Sync:** Selalu gunakan `version` monotonik dari server untuk mengabaikan paket *state* lama yang datang terlambat.
* **Error Handling:** Kegagalan pada fitur sekunder (seperti *subtitle* atau WebRTC di v1.1) tidak boleh menjatuhkan *Control Plane* (koneksi WebSocket utama).
* **Styling & Responsivitas:** Gunakan TailwindCSS *mobile-first*. Pastikan seluruh tombol kontrol pemutar memiliki area sentuh minimal `44x44px` (`min-h-11 min-w-11`) untuk kenyamanan pengguna Android.

---

## 4. Perintah Pengembangan Penting

```bash
# Instalasi seluruh workspace
pnpm install

# Menjalankan dev server (web + server secara paralel)
pnpm dev

# Menjalankan seluruh unit test
pnpm test

# Cek tipe TypeScript & linting di seluruh monorepo
pnpm typecheck
pnpm lint

# Build produksi seluruh paket
pnpm build
```

---

## 5. Checklist Sebelum Menyelesaikan Tugas

Sebelum melaporkan tugas selesai, pastikan agen telah memverifikasi:

1. `pnpm typecheck` dan `pnpm lint` lulus tanpa *error*.
2. Perubahan pada `packages/protocol` telah disinkronkan di `apps/server` dan `apps/web`.
3. Perubahan pada `packages/sync-engine` disertai *unit test* Vitest (termasuk kasus tepi: *drift* < 150 ms, *soft sync*, *hard seek*, dan `isPlaying = false`).
4. Tidak ada *console.log* yang tertinggal di kode produksi (gunakan *logger* terstruktur di server).

---

## 6. Aturan Rilis & Sinkronisasi Versi Web + APK (WAJIB)

Setiap kali ada pembaruan kode/fitur/perbaikan pada aplikasi (`apps/web`, `apps/mobile`, `apps/server`, atau `packages/*`):

1. **AI Agent wajib menjalankan bump versi otomatis** menggunakan `pnpm version:bump` (menaikkan `APP_VERSION`, `package.json`, `appVersionCode`, dan `appVersionName` secara serentak).
2. **Web & APK harus selalu dirilis pada versi yang sama** — jangan pernah merilis perubahan di Web tanpa memperbarui APK.
3. **Commit, tag, dan push otomatis**:
   ```bash
   git add <file-perubahan> packages/protocol/src/index.ts package.json apps/mobile/android/app/build.gradle
   git commit -m "<tipe>(<scope>): <deskripsi> (vX.Y.Z)"
   git tag vX.Y.Z
   git push origin main
   git push origin vX.Y.Z
   ```
4. Push tag `vX.Y.Z` otomatis memicu `.github/workflows/release.yml` untuk membangun `LDR-Room-vX.Y.Z.apk` dengan `versionCode` monotonik lebih tinggi dan menerbitkan GitHub Release sehingga popup auto-update muncul baik di **Web** maupun **APK Android**.
5. Perubahan khusus dokumentasi (`docs/*.md`) tanpa perubahan kode aplikasi tidak perlu menaikkan versi APK.