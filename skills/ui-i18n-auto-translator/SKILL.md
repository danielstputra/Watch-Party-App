---
name: ui-i18n-auto-translator
description: Memindai teks mentah (hardcoded text) dan atribut UI pada template Vue/JS/TS, membungkusnya ke format $t('key') standar i18n berbahasa Inggris secara default dengan dukungan alih bahasa ke Bahasa Indonesia (ID), menyelaraskan teks UI dengan repo upstream (https://github.com/xerrors/Yuxi.git), serta mendaftarkan pasangan terjemahan ke messages.json.
---

# Instruksi Skill: UI i18n Auto-Translator (Default English & Toggle ID)

Gunakan skill ini ketika pengguna meminta untuk mengaudit, mendeteksi, membungkus, dan menyelaraskan seluruh teks antarmuka (UI) di frontend Molly dengan standar internasionalisasi:
- **Bahasa Default**: **Bahasa Inggris (`en`)**.
- **Fitur Switch Bahasa**: Beralih ke **Bahasa Indonesia (`id`)**.
- **Standar Key i18n**: Key berbahasa Inggris standar seperti `$t('English Key')` atau `$t('Search Files')`.
- **Kamus Terjemahan**: `messages.json` menyimpan pasangan terjemahan dua arah (`id` dan `en`).
- **Referensi Teks Upstream**: Menyelaraskan teks antarmuka dengan repository upstream `https://github.com/xerrors/Yuxi.git` dengan rebranding Molly dan penghapusan teks CJK.

---

## Aturan Eksekusi

### 1. Konfigurasi Bahasa & Sistem i18n
1. **Bahasa Default Aplikasi**:
   - `Molly-LLM/frontend/src/shared/model/locale.js` menetapkan `'en'` sebagai default saat pertama kali dimuat atau jika belum ada preferensi tersimpan di `localStorage`.
   - `dayjs.locale('en')` dan `document.documentElement.lang = 'en'`.
2. **Alih Bahasa Dinamis (Toggle `ID` / `EN`)**:
   - Komponen `LanguageToggle.vue` menyediakan tombol sakelar yang beralih antara Bahasa Indonesia (`id`) dan Bahasa Inggris (`en`).
   - Fungsi `t(key)` pada `Molly-LLM/frontend/src/shared/lib/i18n.js` secara otomatis mengambil `entry.en` jika bahasa aktif adalah `en`, atau `entry.id` jika bahasa aktif adalah `id`.

---

### 2. Standar Penulisan & Format Key i18n
1. **Format Key Wajib Bahasa Inggris & Tanpa Spasi (`snake_case`)**:
   - **Aturan Mutlak**: Seluruh key i18n **wajib menggunakan Bahasa Inggris** dengan format `snake_case` (huruf kecil dan seluruh spasi/karakter khusus diganti dengan tanda garis bawah `_`).
   - **Dilarang Keras**: Menggunakan kalimat atau kata Bahasa Indonesia sebagai nama key (misalnya *JANGAN* menggunakan `semua_seri_telah_disembunyikan...`, melainkan *WAJIB* menggunakan `all_series_have_been_hidden_click_on_the_legend_to_restore_them`).
   - Contoh penamaan key yang benar:
     - `all_series_have_been_hidden_click_on_the_legend_to_restore_them`
     - `create_new_task`
     - `search_knowledge_base`
     - `delete_failed`
     - `operation_completed_successfully`
   - Semua pemanggilan fungsi translasi di Vue template maupun script dianjurkan menggunakan format key bersih:
     ```html
     <!-- Template Vue -->
     <span>{{ $t('create_new_task') }}</span>
     <button :aria-label="$t('close')">...</button>
     <input :placeholder="$t('search_knowledge_base')" />
     ```
     ```javascript
     // Script / Composition API
     const message = t('operation_completed_successfully')
     ```
   - *Catatan Kompatibilitas*: Helper `t(key)` di `i18n.js` secara otomatis mengonversi string pemanggilan menjadi format slug `snake_case` Bahasa Inggris, sehingga pemanggilan yang masih berupa teks kalimat (`$t('Create New Task')`) akan otomatis mencari key `create_new_task` di dalam kamus.

2. **Atribut UI Statis yang Wajib Dibungkus**:
   - `placeholder="Text"` $\rightarrow$ `:placeholder="$t('search_text')"`
   - `title="Text"` $\rightarrow$ `:title="$t('tooltip_text')"`
   - `aria-label="Text"` $\rightarrow$ `:aria-label="$t('close')"`
   - `label="Text"` $\rightarrow$ `:label="$t('field_label')"`

---

### 3. Pendaftaran Otomatis ke Kamus (`messages.json`)
Setiap *key* yang dipanggil wajib terdaftar di `Molly-LLM/frontend/src/shared/i18n/messages.json` menggunakan format **Bahasa Inggris `snake_case`**:
- Format entri bilingual:
  ```json
  "create_new_task": {
    "id": "Buat Tugas Baru",
    "en": "Create New Task"
  },
  "all_series_have_been_hidden_click_on_the_legend_to_restore_them": {
    "id": "Semua seri telah disembunyikan, klik legenda untuk memulihkannya.",
    "en": "All series have been hidden, click on the legend to restore them."
  }
  ```
- *Ketentuan*:
  - **Dilarang keras ada spasi di dalam nama key JSON**.
  - **Key hanya boleh berbahasa Inggris**. Teks Bahasa Indonesia hanya berada di properti `"id"`.
  - Nilai `"id"` dan `"en"` wajib menyimpan kalimat terjemahan lengkap yang rapi dan benar.
  - Tidak boleh ada karakter CJK (Mandarin/Jepang/Korea) yang tersisa di `messages.json` maupun template UI.

---

### 4. Penyelarasan dengan Repo Upstream (`xerrors/Yuxi`)
1. **Audit Upstream**:
   - Periksa komponen atau halaman yang berasal dari repo upstream `https://github.com/xerrors/Yuxi.git`.
   - Pastikan teks UI asli upstream yang berbahasa Mandarin/CJK telah diganti dengan padanan Bahasa Inggris standar di UI frontend Molly.
2. **Rebranding & Perlindungan Identitas**:
   - Kata `Yuxi` / `yuxi` wajib diubah menjadi `Molly` / `molly`.
   - URL atau namespace `xerrors` wajib diubah menjadi `danielstputra`.

---

### 5. Validasi Keamanan & Integritas Build
1. **Pengecualian**:
   - Jangan mengubah atribut non-UI, kelas CSS, atau direktif Vue (`v-if`, `v-for`, `:key`, `:class`, `:style`).
   - Jangan menyentuh blok `<style>` atau kode internal backend.
2. **Kompilasi & Pengujian**:
   - Jalankan `pnpm run build` di `Molly-LLM/frontend` untuk memverifikasi tidak ada error sintaks atau template rusak.
