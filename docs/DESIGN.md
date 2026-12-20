# DESIGN.md: SyncRoom Visual Direction & Anti-Slop Rules

Dokumen ini menetapkan **arah visual** sekaligus **aturan Anti-Slop** (`miqdadbadjuber/anti-slop`) untuk seluruh UI, copywriting, aksesibilitas, dan tata letak responsif SyncRoom di Web/PWA, Desktop (Tauri), dan Android (Capacitor).

Prinsip inti: `anti-slop` menyaring desain generik buatan AI; `DESIGN.md` memberi arah visual yang nyata. Keduanya wajib dipakai bersamaan pada setiap perubahan UI.

---

## 1. Arah Visual: *Cinema Utility*

SyncRoom adalah ruang nonton bareng sementara (*ephemeral room*), bukan landing page SaaS dan bukan media sosial. Tampilannya harus terasa seperti **ruang bioskop yang tenang dan alat pemutar media yang presisi**: UI mundur ke belakang begitu video diputar.

### Prinsip Visual
1. **Video adalah Fokus Tunggal:** Di dalam ruangan, pemutar video menguasai minimal 70% ruang pandang desktop dan 100% lebar di mobile. Tidak ada kartu statistik palsu, banner promosi, atau dekorasi yang bersaing dengan layar film.
2. **Dark-First Tanpa Neon Murahan:** Permukaan gelap netral berbasis arang (*warm charcoal*) sebagai default untuk kenyamanan mata di ruangan redup (R-21), bukan hitam pekat `#000000` dengan gradasi ungu/cyan generik. Tersedia juga toggle **mode terang** (*warm paper*) yang berfungsi penuh dan lulus kontras WCAG AA (R-34).
3. **Zero-Friction Entry:** Halaman utama langsung menyediakan satu kartu terpusat (`max-w-md`) dengan dua aksi nyata: **Buat Ruang** dan **Gabung lewat Kode/Tautan**. Tanpa *hero section* panjang penuh jargon pemasaran.
4. **Kontrol Taktil & Terprediksi:** Setiap tombol pemutar, indikator sinkronisasi, dan kontrol suara memiliki *state* yang jelas (`default`, `hover`, `active`, `focus-visible`, `disabled`).

---

## 2. Sistem Warna (*Color Tokens*)

Semua pasangan teks dan latar belakang wajib memenuhi kontras minimal **WCAG AA (4.5:1 untuk teks normal, 3:1 untuk teks besar dan komponen UI)**.

### Mode Gelap (`data-theme="dark"`, Default)

| Token | Nilai Hex | Penggunaan | Rasio Kontras (vs `--bg-canvas`) |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#0F1115` | Latar belakang utama aplikasi & halaman ruang | Base |
| `--bg-surface` | `#171A21` | Panel obrolan, dialog modal, bar kontrol | Permukaan level 1 |
| `--bg-elevated` | `#20242E` | Tombol sekunder, input aktif, popover | Permukaan level 2 |
| `--border-subtle` | `#2B313F` | Garis pemisah tipis `1px` (tanpa *nested box* berlapis) | Struktur |
| `--text-primary` | `#F3F4F6` | Teks utama, judul ruang, pesan obrolan | 16.5:1 |
| `--text-secondary` | `#A1A8B8` | Label, timestamp, keterangan status | 7.6:1 |
| `--text-muted` | `#7A8294` | Placeholder input (hanya untuk hint non-kritis) | 4.8:1 |
| `--accent-primary` | `#E5A93B` | Aksi utama (Buat Ruang, Play, indikator Host) | 9.8:1 (teks `#0F1115`) |
| `--accent-hover` | `#F0B94D` | Status hover aksi utama | 11.4:1 |
| `--accent-fg` | `#0F1115` | Teks/ikon di atas aksen amber | 9.8:1 |
| `--status-synced` | `#34D399` | Indikator sinkronisasi akurat (< 150 ms) | 10.6:1 |
| `--status-buffering` | `#FBBF24` | Indikator *soft sync* atau peserta *buffering* | 11.9:1 |
| `--status-error` | `#F87171` | Koneksi putus, file *mismatch*, error validasi | 7.1:1 |

### Mode Terang (`data-theme="light"`)

| Token | Nilai Hex | Penggunaan |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F5F3EE` | Latar kertas hangat untuk ruangan terang |
| `--bg-surface` | `#ECE9E1` | Panel obrolan, dialog, bar kontrol |
| `--bg-elevated` | `#FFFFFF` | Tombol sekunder, kartu input, popover |
| `--border-subtle` | `#D5D0C5` | Garis pemisah tipis `1px` |
| `--text-primary` | `#181A1F` | Teks utama |
| `--text-secondary` | `#4B5262` | Label, timestamp, keterangan |
| `--text-muted` | `#646B7A` | Placeholder input |
| `--accent-primary` | `#B45309` | Aksi utama (Deep Amber) |
| `--accent-hover` | `#92400E` | Hover aksi utama |
| `--accent-fg` | `#FFFFFF` | Teks/ikon di atas aksen |
| `--status-synced` | `#047857` | Indikator sinkronisasi akurat |
| `--status-buffering` | `#B45309` | Indikator *soft sync* / *buffering* |
| `--status-error` | `#B91C1C` | Koneksi putus, file *mismatch*, error |

**Aturan Warna Ketat:**
- Dilarang memakai gradasi ungu-biru-pink (*AI purple gradient*), efek *neon glow* berlebihan, atau *glassmorphism* buram yang menurunkan kontras teks di atas video.
- Overlay di atas video (kontrol pemutar, *floating chat*) wajib menggunakan latar `rgba(15, 17, 21, 0.78)` agar teks tetap terbaca di atas adegan film yang terang maupun gelap.
- Focus ring wajib terlihat jelas: `outline: 2px solid var(--accent-primary); outline-offset: 2px` pada `:focus-visible`.

---

## 3. Tipografi & Skala Spasi

### Font Stack
- **UI & Obrolan:** `'Inter'`, `system-ui`, `-apple-system`, `sans-serif`
- **Kode Ruang, Timestamp & Drift (ms):** `'JetBrains Mono'`, `'SF Mono'`, `ui-monospace`, `monospace` (wajib `font-variant-numeric: tabular-nums` agar angka detik tidak melompat saat berubah)

### Skala Tipografi
| Peran | Ukuran | Berat | Line-Height | Catatan |
| :--- | :--- | :--- | :--- | :--- |
| Judul Halaman (Landing) | `28px` hingga `36px` | `600` | `1.2` | Maksimal 1 baris pendek di desktop |
| Judul Ruang / Modal | `18px` hingga `20px` | `600` | `1.3` | Tanpa huruf kapital semua |
| Body & Pesan Chat | `14px` hingga `15px` | `400` | `1.5` | Nyaman dibaca di HP & desktop |
| Label & Metadata | `12px` hingga `13px` | `500` | `1.4` | Jangan lebih kecil dari `12px` |
| Timestamp Pemutar | `13px` | `500` | `1.0` | Monospace + `tabular-nums` |

### Grid & Spasi
- Gunakan kelipatan **4px** (`4, 8, 12, 16, 24, 32, 48`).
- Radius sudut konsisten: `6px` untuk tombol/input, `10px` untuk panel/modal, `9999px` hanya untuk *pill* status dan avatar.
- Scrollbar tipis membulat (`7px`, `scrollbar-width: thin`).

---

## 4. Arsitektur Tata Letak (*Layout*)

### Desktop (`>= 1024px`)
- **Mode Normal:** Pemutar video di kiri (`flex-1`, rasio 16:9 terpusat) + panel samping kanan tetap (`320px`) berisi tab **Obrolan**, **Peserta**, dan **Media** (bisa diciutkan penuh dengan 1 klik atau shortcut `C`).
- **Mode Fullscreen:** Video 100% layar; kontrol pemutar dan *floating chat* muncul transparan (`rgba(15, 17, 21, 0.78)`) di sudut kiri bawah, otomatis menyembunyikan kontrol setelah 3 detik kursor diam.

### Mobile / Android (`< 768px`)
- **Portrait:** Video menempel di bagian atas (`sticky top-0`, rasio 16:9 penuh), baris aksi cepat tepat di bawah video (Salin Link, QR, Reaksi, Kontrol), dan area obrolan mengisi sisa layar di bawah dengan input menempel di atas *keyboard* (`100dvh`).
- **Landscape:** Otomatis optimal layar penuh dengan *floating chat* ringkas yang bisa dimatikan dengan 1 ketukan.
- **Target Sentuh (*Tap Targets*):** Seluruh tombol interaktif (Play/Pause, Seek, Mute, Emoji, Kirim) minimal **44×44 px** dengan jarak antar tombol minimal `8px`.

---

## 5. Aturan Anti-Slop (Wajib Diterapkan)

Diadaptasi dari `miqdadbadjuber/anti-slop` agar tidak ada elemen generik buatan AI yang lolos ke produksi.

### A. `antislop-ui` (Layout, Komponen & Dekorasi)
1. **Dilarang *Nested Boxes* Berlebihan:** Jangan membungkus kartu di dalam kartu dengan border dan shadow berlapis. Gunakan spasi dan 1 tingkat permukaan (`--bg-surface`) untuk memisahkan area.
2. **Dilarang *Placebo Controls*:** Setiap tombol, tab, *toggle*, atau ikon yang tampil di layar **wajib berfungsi nyata**.
3. **Dilarang Ikon Sparkle / Dekorasi AI:** Tidak ada ikon kilau, lencana *"NEXT-GEN"*, *"POWERED BY"*, *blob* animasi latar belakang, atau *hero badge* berkedip.
4. **Dilarang Kartu Statistik Palsu:** Tidak ada angka pemasaran rekayasa atau testimoni fiktif di halaman awal.
5. **Motion Fungsional (*Liveliness Toolkit*):** Animasi hanya dipakai untuk memberi umpan balik nyata (transisi muncul/hilang kontrol pemutar `150ms ease-out`, reaksi emoji melayang lembut `1.2s`, transisi status *buffering*). Wajib menghormati `prefers-reduced-motion: reduce`.

### B. `antislop-copywriting` (Teks & Mikrokopi)
1. **Bahasa Langsung & Polos:** Tulis seperti manusia yang menjelaskan ke teman, bukan brosur korporat.
   - Salah: *"Rasakan pengalaman sinematik revolusioner bersama orang tersayang tanpa batas!"*
   - Benar: *"Nonton bareng lewat satu tautan. Tanpa akun, video otomatis sinkron."*
2. **Bebas Em Dash di Teks UI:** Gunakan koma, titik, titik dua, atau tanda kurung.
3. **CTA Spesifik:** Gunakan kata kerja konkret: **"Buat Ruang"**, **"Gabung Ruang"**, **"Pilih File Video"**, **"Salin Tautan"**. Hindari *"Mulai Sekarang"*, *"Pelajari Lebih Lanjut"*, atau *"Jelajahi"*.
4. **Pesan Error Jujur & Solutif:** Jelaskan apa yang terjadi dan apa yang bisa dilakukan pengguna.
   - Salah: *"Oops! Something went wrong :("*
   - Benar: *"Durasi file berbeda 14 detik dari milik host. Pastikan kalian memakai versi film yang sama."*
5. **Tanpa Emoji Berlebihan di UI:** Emoji hanya dipakai untuk fitur **Reaksi Penonton** di ruang nonton, bukan untuk menghiasi judul, label tombol, atau pesan sistem.

### C. `antislop-human` (Aksesibilitas & Interaksi)
1. **Navigasi Keyboard Penuh:** Semua kontrol pemutar dan dialog dapat diakses via `Tab`, `Enter`, `Escape`. Sediakan *shortcut* standar pemutar (`Space` play/pause, `F` fullscreen, `M` mute, `C` toggle panel chat, `←/→` seek 5 detik) yang otomatis nonaktif saat kursor berada di kolom ketik *chat* atau input.
2. **Focus Ring Jelas:** Jangan pernah menulis `outline: none` tanpa pengganti. Gunakan `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]`.
3. **Semua State Lengkap:** Setiap komponen data/media wajib menangani 4 kondisi: *empty state* (belum ada video dipilih), *loading/buffering*, *error*, dan *active*.
4. **Tautan Terlihat Sebagai Tautan:** Link teks wajib memiliki garis bawah atau pembeda visual selain warna semata.

### D. `antislop-layoutmobile` (Responsivitas)
1. **Nol Horizontal Overflow:** Tidak boleh ada halaman atau panel yang memunculkan *scroll* horizontal pada lebar `360px` hingga `1440px`.
2. **Jangan Memampatkan Layout Desktop:** Panel samping desktop tidak boleh dipaksa sejajar di samping video pada layar HP; wajib *reflow* ke bawah video.
3. **Gunakan `100dvh`:** Hindari `100vh` di mobile browser agar kolom input *chat* tidak terpotong oleh *address bar* Chrome/Safari.

### E. `antislop-code` (Kebersihan Kode UI)
1. **Tanpa Komentar Banner ASCII:** Dilarang menulis banner pemisah seperti `// ========= HERO SECTION =========` atau emoji di komentar kode.
2. **Tanpa Komentar yang Mengulang Kode:** Komentar hanya ditulis untuk menjelaskan **alasan teknis** (misalnya alasan kompensasi *drift* 150ms atau *workaround* WebKit fullscreen).

---

## 6. Komponen Inti MVP

1. **Landing / Entry Card:** Satu kotak terpusat (`max-w-md`) berisi judul singkat, input nama panggilan, tombol **Buat Ruang**, dan tab/form **Gabung Ruang** lewat tautan atau kode ruang.
2. **Room Header Bar (`48px`):** Nama/kode ruang (monospace), indikator status sinkronisasi (`Tersinkron · 38ms` / `Buffering`), jumlah peserta, tombol **Salin Tautan**, tombol **QR**, tombol **Panel (`C`)**, toggle tema, dan tombol keluar.
3. **Unified Player Shell:** Pembungkus tunggal untuk semua `MediaAdapter` (YouTube, Local File, Screen Share) dengan kontrol kustom seragam, tombol play/pause, seek `-5d`/`+5d`, mute, badge mode kontrol (*Host saja* / *Semua peserta*), dan shortcut keyboard.
4. **Floating Chat & Emoji Layer:** Daftar pesan singkat di sudut kiri bawah (maksimal 5 pesan terbaru saat *fullscreen*, latar `rgba(15, 17, 21, 0.78)`, memudar setelah 6 detik) + bar 6 reaksi emoji cepat di sisi kanan bawah.
5. **Local File Picker & Mismatch Banner:** Area pilih/drag-and-drop file lokal yang langsung menampilkan nama file, durasi, status kecocokan *fingerprint* dengan *host*, serta peringatan ramah jika *codec* audio tidak didukung browser.

---

## 7. Delivery Gate Wajib (PASS / FAIL)

Sebelum setiap *Pull Request* atau output agen AI dianggap selesai untuk perubahan UI, agen wajib menjalankan audit mandiri berikut dan melampirkan laporan `PASS / FAIL`:

| # | Kriteria Audit | Syarat PASS |
| :--- | :--- | :--- |
| 1 | **Arah Visual** | Mengikuti token warna, font, dan tata letak *Cinema Utility* di `DESIGN.md` (bukan desain generik). |
| 2 | **Zero Slop UI** | Tidak ada *nested boxes* berlebihan, *placebo controls*, *sparkle icon*, gradasi neon AI, atau statistik palsu. |
| 3 | **Copywriting** | Teks polos, konkret, tanpa jargon pemasaran, bebas em dash, dan pesan error menjelaskan solusi. |
| 4 | **Kontras & Keyboard** | Seluruh teks/ikon memenuhi kontras WCAG AA, *focus ring* terlihat, dan *shortcut* pemutar tidak bentrok dengan input *chat*. |
| 5 | **Mobile Reflow** | Diuji pada lebar `360px` (portrait) & `667px` (landscape): nol *horizontal scroll*, tombol minimal `44×44 px`, memakai `100dvh`. |
| 6 | **Kebersihan Kode** | Tidak ada banner komentar ASCII, emoji di kode, atau komentar pengulang (*redundant comments*). |

**Aturan Kelulusan:** Jika ada satu saja poin berstatus `FAIL`, perubahan wajib diperbaiki terlebih dahulu sebelum digabungkan (*merge*).
