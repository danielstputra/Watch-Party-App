# SyncRoom Mobile (Capacitor Android)

Wrapper Android berbasis **Capacitor** untuk menjalankan aplikasi **SyncRoom** secara native dengan jembatan plugin Kotlin (`SyncRoomPlayerPlugin`) untuk **Media3/ExoPlayer**, **Picture-in-Picture (PiP)**, dan **Foreground Service** (untuk *voice chat* v1.1).

## Prasyarat
- Node.js 20+ dan `pnpm`
- **JDK 17** (sudah terpasang di mesin ini)
- **Android Studio** / **Android SDK** (`ANDROID_HOME` terkonfigurasi) untuk kompilasi `.apk` / `.aab`

## Alur Build & Sinkronisasi
```bash
# 1. Build frontend web produksi (Cinema Utility UI)
pnpm --filter @syncroom/web... build

# 2. Build & uji bridge mobile TypeScript
pnpm --filter @syncroom/mobile build
pnpm --filter @syncroom/mobile test

# 3. Sinkronkan bundle web ke proyek Android Capacitor
pnpm --filter @syncroom/mobile cap:sync

# 4. Buka di Android Studio untuk compile & jalankan di perangkat/emulator
pnpm --filter @syncroom/mobile cap:open
```

## File Native Android yang Disediakan
- `android/app/src/main/AndroidManifest.xml`: Konfigurasi `supportsPictureInPicture`, *deep link* `syncroom://room`, dan izin `FOREGROUND_SERVICE_MICROPHONE`.
- `android/app/src/main/java/app/syncroom/mobile/SyncRoomPlayerPlugin.kt`: Plugin Capacitor untuk pemutar native, PiP `16:9`, dan layanan *foreground*.
- `android/app/src/main/java/app/syncroom/mobile/SyncRoomForegroundService.kt`: *Foreground Service* agar sesi tetap hidup saat layar HP dikunci.
