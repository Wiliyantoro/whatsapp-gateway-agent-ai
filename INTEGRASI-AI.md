# Integrasi WhatsApp Gateway dengan Agen AI

Panduan untuk menghubungkan WhatsApp Gateway dengan agen AI eksternal seperti **Hermes Agent**, **muse.ai**, dan layanan serupa yang menerima webhook HTTP.

## Arsitektur

```
WhatsApp User
     ↓ (chat)
WhatsApp Web (Baileys)
     ↓ (webhook POST)
WhatsApp Gateway (localhost:3000)
     ↓ (webhook POST + HMAC signature)
Agen AI kamu (Hermes / muse.ai / custom)
     ↓ (balasan via API gateway)
WhatsApp User
```

## 1. Konfigurasi Webhook di Gateway

Pertama, atur URL webhook agen AI kamu pada setiap sesi WhatsApp:

```bash
curl -X POST http://localhost:3000/api/webhooks/<SESSION_ID> \
  -H "Authorization: Bearer <JWT_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"webhook_url":"https://agen-ai-kamu.com/webhook/whatsapp"}'
```

Atau uji dulu dengan endpoint test:

```bash
curl -X POST http://localhost:3000/api/webhooks/test \
  -H "Authorization: Bearer <JWT_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"sessionId":"<SESSION_ID>"}'
```

## 2. Format Webhook yang Diterima Agen AI

Setiap ada pesan masuk, gateway mengirim `POST` JSON ke `webhook_url`:

```json
{
  "session_id": "4a0e06d0-7af4-4065-b940-591f25075e12",
  "type": "message",
  "message": {
    "id": "AB1234567890",
    "from": "628123456789@s.whatsapp.net",
    "body": "Halo, apa kabar?",
    "timestamp": 1735456000000
  }
}
```

Header tambahan:
- `Content-Type: application/json`
- `X-Webhook-Signature: sha256=<hmac_hex>`

## 3. Verifikasi Tanda Tangan (Wajib)

Untuk memastikan webhook benar-benar dari gateway kamu, verifikasi HMAC signature dengan `WEBHOOK_SECRET` yang sama di `.env`.

### Contoh Node.js (Express)

```js
const crypto = require('crypto')
const express = require('express')
const app = express()
app.use(express.json())

const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET

function verifySignature(body, signature) {
  if (!signature || !signature.startsWith('sha256=')) return false
  const expected = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(JSON.stringify(body))
    .digest('hex')
  return crypto.timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(`sha256=${expected}`)
  )
}

app.post('/webhook/whatsapp', (req, res) => {
  const signature = req.headers['x-webhook-signature']
  if (!verifySignature(req.body, signature)) {
    return res.status(401).json({ error: 'Invalid signature' })
  }

  const { session_id, message } = req.body
  console.log('Pesan dari', message.from, ':', message.body)

  // Proses pesan dengan agen AI di sini...

  res.json({ status: 'diterima' })
})

app.listen(4000, () => console.log('Agen AI webhook di port 4000'))
```

### Contoh Python (Flask)

```python
import hmac, hashlib, json
from flask import Flask, request, abort

app = Flask(__name__)
WEBHOOK_SECRET = os.getenv('WEBHOOK_SECRET')

def verify_signature(body, signature):
    if not signature or not signature.startswith('sha256='):
        return False
    expected = hmac.new(
        WEBHOOK_SECRET.encode(),
        json.dumps(body, separators=(',', ':')).encode(),
        hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(signature, f'sha256={expected}')

@app.route('/webhook/whatsapp', methods=['POST'])
def webhook():
    signature = request.headers.get('X-Webhook-Signature', '')
    if not verify_signature(request.get_json(), signature):
        abort(401)
    
    data = request.get_json()
    print(f"Pesan dari {data['message']['from']}: {data['message']['body']}")
    return {'status': 'diterima'}
```

## 4. Mengirim Balasan dari Agen AI ke WhatsApp

Setelah agen AI memproses pesan, kirim balasan melalui gateway:

### Contoh Node.js

```js
const { replyToWhatsApp } = require('./whatsapp-gateway/src/integrations/agent-helper')

async function handleMessage(webhookPayload) {
  const normalized = normalizeForAgent(webhookPayload)
  
  // Proses dengan Hermes Agent / muse.ai / LLM kamu
  const balasan = await panggilAgenAI(normalized.text)

  // Kirim balasan ke WhatsApp
  await replyToWhatsApp(
    'http://localhost:3000',   // URL gateway
    '<JWT_TOKEN>',             // atau API Key
    webhookPayload.session_id,
    webhookPayload.message.from,
    balasan,
    'jwt'                      // atau 'apikey'
  )
}
```

### Contoh cURL

```bash
curl -X POST http://localhost:3000/api/sessions/<SESSION_ID>/messages \
  -H "Authorization: Bearer <JWT_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"to":"628123456789","text":"Halo! Ini balasan dari agen AI."}'
```

## 5. Integrasi Tertentu

### Hermes Agent

Jika Hermes Agent menyediakan webhook endpoint atau API chat, gunakan pola berikut:

```js
// Di sisi agen AI kamu (contoh Express)
app.post('/webhook/whatsapp', async (req, res) => {
  // 1. Verifikasi signature
  if (!verifySignature(req.body, req.headers['x-webhook-signature'])) {
    return res.status(401).json({ error: 'Invalid signature' })
  }

  const { message, session_id } = req.body

  // 2. Kirim ke Hermes Agent API
  const hermesRes = await fetch('https://api.hermes-agent.example.com/v1/chat', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer <HERMES_API_KEY>',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      user_id: message.from,
      message: message.body,
      session_id,
    }),
  })

  const hermesData = await hermesRes.json()

  // 3. Kirim balasan kembali ke WhatsApp via gateway
  await replyToWhatsApp(
    'http://localhost:3000',
    '<GATEWAY_TOKEN>',
    session_id,
    message.from,
    hermesData.reply || 'Maaf, saya tidak dapat membalas saat ini.',
    'jwt'
  )

  res.json({ status: 'ok' })
})
```

### muse.ai

Jika muse.ai menyediakan API untuk memproses pesan atau video, sesuaikan endpoint-nya:

```js
app.post('/webhook/whatsapp', async (req, res) => {
  if (!verifySignature(req.body, req.headers['x-webhook-signature'])) {
    return res.status(401).json({ error: 'Invalid signature' })
  }

  const { message, session_id } = req.body

  // Contoh: kirim ke muse.ai untuk analisis konten
  const museRes = await fetch('https://api.muse.ai/v1/process', {
    method: 'POST',
    headers: {
      'Authorization': 'Token <MUSE_AI_TOKEN>',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text: message.body,
      source: 'whatsapp',
    }),
  })

  const museData = await museRes.json()

  await replyToWhatsApp(
    'http://localhost:3000',
    '<GATEWAY_TOKEN>',
    session_id,
    message.from,
    museData.response || 'Terima kasih atas pesan Anda.',
    'jwt'
  )

  res.json({ status: 'ok' })
})
```

## 6. Contoh Lengkap: Agen AI Sederhana (Node.js)

Simpan sebagai `agen-ai-webhook.js`:

```js
const express = require('express')
const crypto = require('crypto')
const { replyToWhatsApp, normalizeForAgent } = require('./whatsapp-gateway/src/integrations/agent-helper')

const app = express()
app.use(express.json())

const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET
const GATEWAY_URL = 'http://localhost:3000'
const GATEWAY_TOKEN = process.env.GATEWAY_TOKEN // JWT atau API Key
const AUTH_TYPE = 'jwt' // atau 'apikey'

function verifySignature(body, signature) {
  if (!signature || !signature.startsWith('sha256=')) return false
  const expected = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(JSON.stringify(body))
    .digest('hex')
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(`sha256=${expected}`))
}

// Fungsi stub: ganti dengan panggilan ke Hermes Agent / muse.ai / LLM kamu
async function panggilAgenAI(text, userId) {
  // Contoh balasan sederhana — ganti dengan AI sebenarnya
  if (text.toLowerCase().includes('halo')) return 'Halo! Ada yang bisa saya bantu?'
  if (text.toLowerCase().includes('harga')) return 'Silakan kunjungi website kami untuk daftar harga.'
  return `Saya menerima pesan: "${text}". Saya akan merespons secepatnya.`
}

app.post('/webhook/whatsapp', async (req, res) => {
  // Verifikasi signature
  if (!verifySignature(req.body, req.headers['x-webhook-signature'])) {
    return res.status(401).json({ error: 'Invalid signature' })
  }

  const { session_id, message } = req.body
  const normalized = normalizeForAgent(req.body)

  try {
    const balasan = await panggilAgenAI(normalized.text, normalized.user_id)

    await replyToWhatsApp(
      GATEWAY_URL,
      GATEWAY_TOKEN,
      session_id,
      message.from,
      balasan,
      AUTH_TYPE
    )

    res.json({ status: 'balasan terkirim' })
  } catch (err) {
    console.error('Gagal memproses pesan:', err.message)
    res.status(500).json({ error: 'Gagal memproses pesan' })
  }
})

app.listen(4000, () => {
  console.log('Agen AI webhook berjalan di http://localhost:4000')
})
```

Jalankan:

```bash
WEBHOOK_SECRET=rahasia-webhook-anda GATEWAY_TOKEN=<JWT_TOKEN> node agen-ai-webhook.js
```

Lalu set webhook di gateway:

```bash
curl -X POST http://localhost:3000/api/webhooks/<SESSION_ID> \
  -H "Authorization: Bearer <JWT_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"webhook_url":"http://localhost:4000/webhook/whatsapp"}'
```

## 7. Checklist Integrasi

- [ ] `WEBHOOK_SECRET` di `.env` gateway dan agen AI sama
- [ ] URL webhook diatur per sesi via `POST /api/webhooks/:sessionId`
- [ ] Agen AI memverifikasi `X-Webhook-Signature` sebelum memproses
- [ ] Agen AI mengirim balasan via `POST /api/sessions/:sessionId/messages`
- [ ] Uji dengan `POST /api/webhooks/test` sebelum produksi

---

> **Catatan:** WhatsApp Web (Baileys) adalah pendekatan non-resmi. Untuk produksi komersial, pertimbangkan migrasi ke **WhatsApp Business API resmi** agar aman dari pemblokiran akun.