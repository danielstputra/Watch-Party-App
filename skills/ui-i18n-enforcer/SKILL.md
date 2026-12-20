---
name: ui-i18n-enforcer
description: Menegakkan kewajiban penggunaan standar i18n ($t / t) untuk seluruh teks pada antarmuka pengguna (UI), memindai dan membungkus teks mentah/hardcoded, mewajibkan format key Bahasa Inggris bertipe snake_case tanpa spasi, serta mendaftarkan pasangan terjemahan ke messages.json.
---

# Instruksi Skill: UI i18n Enforcer (Zero Hardcoded Text Standard)

Gunakan skill ini ketika pengguna meminta untuk mengaudit, mengubah, menegakkan, atau memastikan **seluruh teks antarmuka (UI)** di dalam proyek frontend Molly menggunakan standar internasionalisasi (`i18n`).

---

## 1. Kebijakan Utama: Zero Hardcoded Text

1. **Dilarang Menulis Teks Mentah (Hardcoded)**:
   - Tidak boleh ada teks tampilan langsung (bahasa Indonesia, Inggris, maupun CJK) yang ditulis tanpa pembungkus i18n di dalam file `.vue`, `.js`, maupun `.ts` pada direktori antarmuka `Molly-LLM/frontend/src/`.
   - Seluruh teks tampilan wajib dibungkus dengan:
     - **Template Vue**: `$t('english_snake_case_key')`
     - **Script / JS / TS**: `t('english_snake_case_key')`

2. **Cakupan Elemen UI yang Wajib Menggunakan i18n**:
   - Teks antar tag HTML: `<span>{{ $t('create_new_task') }}</span>`
   - Atribut placeholder: `:placeholder="$t('search_knowledge_base')"`
   - Atribut title / tooltip: `:title="$t('collapse_sidebar')"`
   - Atribut aksesibilitas: `:aria-label="$t('close')"`
   - Label form & dropdown option: `:label="$t('user_role')"`
   - Pesan toast, notifikasi, dan modal dialog (`message.success`, `message.error`, `Modal.confirm`, `Modal.warning`).

---

## 2. Aturan Penamaan Key (English `snake_case` Only)

1. **Wajib Bahasa Inggris**:
   - Nama key **hanya boleh menggunakan Bahasa Inggris**.
   - **Dilarang Keras** membuat key dengan kata-kata Bahasa Indonesia (misalnya *JANGAN* `semua_seri_telah_disembunyikan...`, melainkan *WAJIB* `all_series_have_been_hidden_click_on_the_legend_to_restore_them`).

2. **Wajib Tanpa Spasi (`snake_case`)**:
   - Seluruh karakter spasi dan simbol tanda baca khusus wajib diubah menjadi karakter garis bawah `_` dalam huruf kecil (*lowercase*).
   - Contoh penamaan key yang benar:
     - `create_new_task`
     - `search_files`
     - `session_expired`
     - `delete_selected_items`
     - `all_series_have_been_hidden_click_on_the_legend_to_restore_them`

---

## 3. Pendaftaran & Struktur Kamus (`messages.json`)

Setiap key yang digunakan wajib terdaftar di [messages.json](file:///c:/Users/it.prog.3/Pictures/Project_AI/LLM-Project/Molly-LLM/frontend/src/shared/i18n/messages.json):

```json
"all_series_have_been_hidden_click_on_the_legend_to_restore_them": {
  "id": "Semua seri telah disembunyikan, klik legenda untuk memulihkannya.",
  "en": "All series have been hidden, click on the legend to restore them."
},
"create_new_task": {
  "id": "Buat Tugas Baru",
  "en": "Create New Task"
},
"session_expired": {
  "id": "Sesi Login Telah Kedaluwarsa",
  "en": "Session Expired"
}
```

### Ketentuan Struktur:
- **`key`**: Format Bahasa Inggris `snake_case` tanpa spasi.
- **`id`**: Kalimat lengkap dalam Bahasa Indonesia yang alami, baku, dan sesuai konteks teknis.
- **`en`**: Kalimat lengkap dalam Bahasa Inggris standar. Nilai `"en"` dilarang sama dengan `"id"` kecuali istilah teknis global (seperti nama protokol/teknologi).

---

## 4. Konfigurasi Bahasa Default & Switch

1. **Bahasa Default Aplikasi**:
   - Secara default antarmuka disetel ke **Bahasa Inggris (`en`)** melalui `resolveInitialLocale()` di [locale.js](file:///c:/Users/it.prog.3/Pictures/Project_AI/LLM-Project/Molly-LLM/frontend/src/shared/model/locale.js).
2. **Alih Bahasa (Toggle `ID` / `EN`)**:
   - Komponen `LanguageToggle.vue` di navigasi header memungkinkan pengguna beralih bahasa ke **Bahasa Indonesia (`id`)** kapan saja secara instan.
3. **Penyelarasan Runtime [i18n.js](file:///c:/Users/it.prog.3/Pictures/Project_AI/LLM-Project/Molly-LLM/frontend/src/shared/lib/i18n.js)**:
   - Fungsi `t(key)` secara cerdas mengonversi key ke format slug `snake_case` dan memilih terjemahan sesuai bahasa aktif (`lang === 'en' ? entry.en : entry.id`).
   - Dilengkapi `indonesianReverseIndex` untuk fallback otomatis jika masih ada pemanggilan lama berbasis teks Indonesia.

---

## 5. Penanganan Kasus Khusus

1. **Sesi Kedaluwarsa / Belum Masuk ("Silakan masuk terlebih dahulu")**:
   - Jika endpoint backend merespons dengan status `401 Unauthorized` atau detail pesan `"Silakan masuk terlebih dahulu"`, wajib memicu popup alert:
     ```javascript
     Modal.warning({
       title: t('session_expired'),
       content: t('session_expired_description'),
       okText: t('login_again'),
       onOk: () => { window.location.href = '/login' }
     })
     ```
   - Token di `localStorage` langsung dibersihkan (`handleApiUnauthorized()`) dan halaman dialihkan kembali ke `/login`.

2. **Parameter Dinamis / Interpolasi Variabel**:
   - Gunakan format interpolasi kurung kurawal:
     ```javascript
     t('items_selected_count', { count: 5 })
     ```
   - Entri di `messages.json`:
     ```json
     "items_selected_count": {
       "id": "{count} item dipilih",
       "en": "{count} items selected"
     }
     ```

---

## 6. Protokol Verifikasi & Uji Bebas Galat

Setelah melakukan penambahan atau perubahan teks i18n pada codebase:
1. **Audit Key**: Pastikan tidak ada key yang mengandung karakter spasi atau bahasa selain Inggris di `messages.json`.
2. **Audit CJK**: Pastikan tidak ada karakter CJK (Mandarin/Jepang/Korea) yang tersisa di dalam template atau kamus.
3. **Kompilasi Frontend**:
   Jalankan kompilasi TypeScript dan bundling Vite:
   ```bash
   cd Molly-LLM/frontend
   pnpm run build
   ```
   Pastikan proses build selesai dengan status exit code 0 (`✓ built in ...`) tanpa ada galat sintaks maupun template error.
