# Deployment SyncRoom

Seluruh konfigurasi Docker dan reverse proxy dikumpulkan di folder ini agar root repositori tetap rapi.

## Menjalankan dengan Backend Node.js (Default MVP)
```bash
docker compose -f deploy/docker-compose.yml up -d --build
```

## Menjalankan dengan Backend Rust (Axum)
```bash
docker compose -f deploy/docker-compose.rust.yml up -d --build
```

Aplikasi web dapat diakses di `http://localhost:8080` dan server WebSocket/API di `http://localhost:3001`.
