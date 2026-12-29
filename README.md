# WhatsApp Gateway (Agen AI)

Gateway WhatsApp dengan pendekatan **WhatsApp Web** (Baileys) untuk mengelola pengguna WhatsApp dan diintegrasikan dengan agen AI. Dilengkapi fitur keamanan lengkap untuk pengelolaan pesan.

## Fitur

- Manajemen pengguna (register/login, JWT, API key)
- Manajemen sesi WhatsApp (QR code, connect/disconnect)
- Kirim pesan teks ke nomor WhatsApp
- Kirim media (gambar, dokumen, video) dengan caption
- Terima pesan masuk → dikirim ke agen AI via webhook dengan tanda tangan HMAC
- Riwayat percakapan & kontak (disimpan di SQLite)
- Broadcast ke banyak penerima sekaligus
- Manajemen grup WhatsApp (buat, daftar, info, tambah/hapus participant)
- Endpoint test webhook untuk pengujian agen AI

## Struktur

```
whatsapp-gateway/
├── package.json
├── .env.example          # salin ke .env dan isi JWT_SECRET + WEBHOOK_SECRET
├── database.sqlite       # di-generate otomatis
├── sessions/             # auth state Baileys (QR, koneksi)
├── uploads/              # file upload sementara
└── src/
    ├── index.js
    ├── config.js
    ├── db.js
    ├── middleware/auth.js
    ├── sessions/manager.js
    └── routes/
        ├── auth.js
        ├── sessions.js
        ├── messages.js
        ├── media.js
        ├── groups.js
        ├── webhooks.js
        └── contacts.js
```

## Instalasi

```bash
cd D:\TESNET\whatsapp-gateway
cp .env.example .env      # edit JWT_SECRET dan WEBHOOK_SECRET di .env (WAJIB diubah, tidak boleh default)
npm install
```

## Cara Menjalankan

### 1. Mode Server (langsung jalan)
```bash
npm start
```
Server akan berjalan di `http://127.0.0.1:3000` (localhost secara default untuk keamanan).

### 2. Mode Tool / Module (di-impor sebagai library)
Gateway juga bisa digunakan sebagai module di project lain tanpa langsung membuka port:

```js
const { app, start, stop } = require('./whatsapp-gateway/src/index')

// Jalankan server saat dibutuhkan
start().then((server) => {
  console.log('Gateway siap sebagai tool')
})

// Matikan saat tidak diperlukan
// stop()
```

Karena `require.main === module`, server **tidak akan otomatis jalan** saat file di-impor sebagai module — hanya saat dieksekusi langsung dengan `node src/index.js`.

## Environment Variables (Wajib diisi)

| Variabel | Keterangan | Contoh |
|----------|------------|--------|
| `PORT` | Port server | `3000` |
| `HOST` | Host bind (default `127.0.0.1` untuk keamanan) | `127.0.0.1` |
| `JWT_SECRET` | Kunci rahasia JWT (wajib diubah dari default) | `rahasia-32-karakter-min` |
| `WEBHOOK_SECRET` | Kunci rahasia HMAC webhook (wajib diubah dari default) | `webhook-rahasia-lain` |
| `NODE_ENV` | `development` atau `production` | `development` |
| `CORS_ORIGIN` | Origin yang diizinkan (comma-separated) | `http://localhost:3000` |
| `RATE_LIMIT_WINDOW_MS` | Window rate limit (ms) | `900000` |
| `RATE_LIMIT_MAX` | Maks request per window | `100` |
| `AUTH_RATE_LIMIT_MAX` | Maks login percobaan per window | `10` |

> ⚠️ `JWT_SECRET` dan `WEBHOOK_SECRET` **tidak boleh menggunakan nilai default** (`ganti-...`). Server akan menolak start jika keduanya masih nilai default.

## Endpoint (semua membutuhkan autentikasi kecuali auth & health)

### Autentikasi
- `POST /api/auth/register` — daftar user baru (`username`, `password` minimal 8 karakter)
- `POST /api/auth/login` — login, dapatkan JWT token + API key

Autentikasi menggunakan salah satu:
- `Authorization: Bearer <jwt_token>`
- `Authorization: ApiKey <api_key>`

### Sesi WhatsApp
- `POST /api/sessions` — buat sesi baru (`name`)
- `GET /api/sessions` — daftar sesi milikmu
- `GET /api/sessions/:id` — detail sesi
- `GET /api/sessions/:id/qr` — ambil QR code (base64 data URL) untuk scan
- `POST /api/sessions/:id/connect` — hubungkan sesi (scan QR via WhatsApp)
- `POST /api/sessions/:id/disconnect` — putuskan koneksi

### Pesan Teks
- `POST /api/sessions/:sessionId/messages` — kirim pesan teks (`to`, `text`)
- `POST /api/messages/broadcast` — broadcast (`sessionId`, `recipients` array maks 100, `text`)
- `GET /api/sessions/:sessionId/messages/history?limit=50` — riwayat chat

### Media (Gambar, Dokumen, Video)
- `POST /api/sessions/:sessionId/messages/media` — kirim media (`to`, `caption`, file upload via field `file`, maks 25MB)

### Kontak
- `GET /api/sessions/:sessionId/contacts` — daftar kontak WhatsApp

### Grup WhatsApp
- `POST /api/sessions/:sessionId/groups` — buat grup (`subject`, `participants` array nomor)
- `GET /api/sessions/:sessionId/groups` — daftar grup yang diikuti
- `GET /api/sessions/:sessionId/groups/:groupId` — info grup & daftar participant
- `POST /api/sessions/:sessionId/groups/:groupId/participants` — tambah participant (`participants` array nomor)
- `DELETE /api/sessions/:sessionId/groups/:groupId/participants` — hapus participant (`participants` array nomor)

### Webhook (untuk agen AI)
- `GET /api/webhooks/:sessionId` — lihat URL webhook
- `POST /api/webhooks/:sessionId` — set URL webhook (`webhook_url`)
- `POST /api/webhooks/test` — kirim payload tes ke webhook URL (`sessionId`, opsional `body` custom)

### Health
- `GET /health` — health check (tidak butuh autentikasi)

## Contoh pakai (curl)

```bash
# Daftar
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"ai_agent","password":"rahasia12345"}'

# Login
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"ai_agent","password":"rahasia12345"}'

# Buat sesi
curl -X POST http://localhost:3000/api/sessions \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"name":"Agen AI Utama"}'

# Scan QR dari GET /api/sessions/:id/qr, lalu hubungkan
curl -X POST http://localhost:3000/api/sessions/<ID>/connect \
  -H "Authorization: Bearer <TOKEN>"

# Kirim pesan teks
curl -X POST http://localhost:3000/api/sessions/<ID>/messages \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"to":"628123456789","text":"Halo dari agen AI!"}'

# Kirim media
curl -X POST http://localhost:3000/api/sessions/<ID>/messages/media \
  -H "Authorization: Bearer <TOKEN>" \
  -F "to=628123456789" \
  -F "caption=Dokumen penting" \
  -F "file=@./dokumen.pdf"

# Buat grup
curl -X POST http://localhost:3000/api/sessions/<ID>/groups \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"subject":"Tim AI","participants":["628123456789","628987654321"]}'

# Set webhook
curl -X POST http://localhost:3000/api/webhooks/<ID> \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"webhook_url":"https://agent-ai.example.com/webhook"}'

# Test webhook
curl -X POST http://localhost:3000/api/webhooks/test \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"sessionId":"<ID>"}'
```

## Webhook ke Agen AI

Setiap ada pesan masuk, gateway akan `POST` JSON ke `webhook_url` dengan tanda tangan HMAC:

```json
{
  "session_id": "<id>",
  "type": "message",
  "message": {
    "id": "<msg_id>",
    "from": "628123456789@s.whatsapp.net",
    "body": "Halo",
    "timestamp": 1735456000000
  }
}
```

Header: `X-Webhook-Signature: sha256=<hmac_hex>`

### Verifikasi signature di sisi agen AI (Node.js)

```js
const crypto = require('crypto');

function verifySignature(body, signature) {
  const expected = crypto
    .createHmac('sha256', process.env.WEBHOOK_SECRET)
    .update(JSON.stringify(body))
    .digest('hex');
  return `sha256=${expected}` === signature;
}

// Middleware Express contoh:
app.post('/webhook/whatsapp', (req, res) => {
  if (!verifySignature(req.body, req.headers['x-webhook-signature'])) {
    return res.status(401).json({ error: 'Invalid signature' });
  }
  // proses pesan...
});
```

## Fitur Keamanan

| Fitur | Deskripsi |
|-------|-----------|
| JWT Bearer Token | Autentikasi sesi (7 hari expiry) |
| API Key | Alternatif autentikasi mesin-ke-mesin |
| Rate Limiting | Login terbatas 10x per 15 menit (anti brute force) |
| Validasi Password | Minimal 8 karakter saat register |
| CORS Terbatas | Hanya origin yang diizinkan |
| Body Size Limit | Maks 64kb per request JSON |
| Webhook HMAC | Tanda tangan HMAC-SHA256 pada setiap webhook |
| Error Umum | Detail internal tidak bocor ke klien |
| Helmet | Header keamanan bawaan Express |

## Catatan Penting

WhatsApp Web (Baileys) adalah pendekatan non-resmi dan bisa melanggar [Terms of Service WhatsApp](https://www.whatsapp.com/legal/) jika digunakan untuk otomatisasi komersial. Untuk produksi yang aman & berkelanjutan, pertimbangkan migrasi ke **WhatsApp Business API resmi**.

- Database SQLite (`database.sqlite`) dan state sesi (`sessions/`) disimpan di lokal.
- Sesikan `JWT_SECRET` dan `WEBHOOK_SECRET` di `.env` untuk keamanan.