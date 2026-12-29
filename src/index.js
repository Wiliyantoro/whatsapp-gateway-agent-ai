const express = require('express')
const helmet = require('helmet')
const cors = require('cors')
const morgan = require('morgan')
const rateLimit = require('express-rate-limit')
const db = require('./db')
const { emitter, restoreSessions, closeAllSessions, retryWebhookQueue } = require('./sessions/manager')
const config = require('./config')

const authRoutes = require('./routes/auth')
const sessionRoutes = require('./routes/sessions')
const messageRoutes = require('./routes/messages')
const mediaRoutes = require('./routes/media')
const groupRoutes = require('./routes/groups')
const webhookRoutes = require('./routes/webhooks')
const contactRoutes = require('./routes/contacts')
const policyRoutes = require('./routes/policy')
const agentRoutes = require('./routes/agent')

const app = express()

// --- Validasi environment wajib (keamanan) ---
for (const key of ['jwtSecret', 'webhookSecret']) {
  if (!config[key] || config[key].startsWith('ganti-') || config[key].length < 32) {
    throw new Error(
      `${key === 'jwtSecret' ? 'JWT_SECRET' : 'WEBHOOK_SECRET'} wajib diisi minimal 32 karakter dan tidak boleh menggunakan default. Edit .env terlebih dahulu.`
    )
  }
}
if (config.jwtSecret === config.webhookSecret) {
  throw new Error('JWT_SECRET dan WEBHOOK_SECRET harus berbeda. Edit .env terlebih dahulu.')
}

if (config.trustProxy) {
  app.set('trust proxy', 1)
}

// --- Security middleware ---
app.use(helmet())
app.use(
  cors({
    origin: config.corsOrigin,
    methods: ['GET', 'POST', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  })
)
app.use(morgan(config.nodeEnv === 'production' ? 'combined' : 'dev'))
app.use(express.json({ limit: '64kb' }))

// Rate limiter umum
const globalLimiter = rateLimit({
  windowMs: config.rateLimitWindowMs,
  max: config.rateLimitMax,
  message: { error: 'Terlalu banyak permintaan, coba lagi nanti' },
  standardHeaders: true,
  legacyHeaders: false,
})
app.use('/api/', globalLimiter)

// Rate limiter khusus auth (lebih ketat)
const authLimiter = rateLimit({
  windowMs: config.rateLimitWindowMs,
  max: config.authRateLimitMax,
  message: { error: 'Terlalu banyak percobaan, coba lagi nanti' },
  standardHeaders: true,
  legacyHeaders: false,
})
app.use('/api/auth/', authLimiter)

// Health check (tidak rate limited)
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'whatsapp-gateway' })
})

// Routes
app.use('/api/auth', authRoutes)
app.use('/api/sessions', sessionRoutes)
app.use('/api/sessions/:sessionId/messages', messageRoutes)
app.use('/api/messages', messageRoutes)
app.use('/api/webhooks', webhookRoutes)
app.use('/api/sessions/:sessionId/contacts', contactRoutes)
app.use('/api/sessions/:sessionId/messages', mediaRoutes)
app.use('/api/sessions/:sessionId/groups', groupRoutes)
app.use('/api/sessions/:sessionId', policyRoutes)
app.use('/api/sessions/:sessionId', agentRoutes)

// Halaman QR sederhana: masukkan API key + session id, QR diperbarui otomatis.
app.get('/dashboard', (req, res) => {
  res.type('html').send(`<!doctype html><html lang="id"><head><meta charset="utf-8">
<title>WA Gateway Dashboard</title><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui;margin:2rem;max-width:720px}input,button{padding:.5rem;margin:.25rem 0;width:100%}
pre{background:#111;color:#0f0;padding:1rem;overflow:auto}</style></head><body>
<h1>WhatsApp Gateway</h1>
<label>API key <input id="key" type="password"></label>
<label>Session ID <input id="sid"></label>
<button onclick="load()">Muat status</button><pre id="out">—</pre>
<script>
async function get(p){const r=await fetch(p,{headers:{Authorization:'ApiKey '+key.value}});return r.json()}
async function load(){const s=sid.value;out.textContent=JSON.stringify({
 health:await get('/health'),session:await get('/api/sessions/'+s),
 mode:await get('/api/sessions/'+s+'/reply-mode'),
 policy:await get('/api/sessions/'+s+'/policy'),
 drafts:await get('/api/sessions/'+s+'/drafts'),
 metrics:await get('/api/sessions/'+s+'/metrics')},null,2)}
</script></body></html>`)
})
app.get('/qr', (req, res) => {
  res.type('html').send(`<!doctype html><html lang="id"><head><meta charset="utf-8">
<title>Scan QR WhatsApp Gateway</title></head><body style="font-family:sans-serif;text-align:center">
<h2>Scan QR WhatsApp Gateway</h2>
<p>API key dan session id hanya dipakai di browser ini.</p>
<input id="key" placeholder="API key" size="40"><br><br>
<input id="sid" placeholder="Session ID" size="40"><br><br>
<button onclick="mulai()">Tampilkan QR</button>
<p id="status"></p><img id="qr" style="max-width:320px">
<script>
async function mulai(){
  const key=document.getElementById('key').value, sid=document.getElementById('sid').value;
  const h={Authorization:'ApiKey '+key};
  await fetch('/api/sessions/'+sid+'/connect',{method:'POST',headers:h});
  const timer=setInterval(async()=>{
    const r=await fetch('/api/sessions/'+sid+'/qr',{headers:h}); const d=await r.json();
    document.getElementById('status').textContent='Status: '+(d.status||r.status);
    if(d.qr) document.getElementById('qr').src=d.qr;
    if(d.status==='connected'){clearInterval(timer);document.getElementById('qr').remove();}
  },2000);
}
</script></body></html>`)
})

// Worker kirim terjadwal (tiap 30 detik, tetap lewat pagar anti-ban).
setInterval(() => { retryWebhookQueue().catch(() => {}) }, 30_000)
setInterval(async () => {
  try {
    const due = db.all("SELECT * FROM scheduled_messages WHERE status = 'pending' AND send_at <= ? LIMIT 20", [Date.now()])
    const { guardedSend } = require('./sessions/send-policy')
    const { getSocket } = require('./sessions/manager')
    for (const item of due) {
      try {
        await guardedSend(item.session_id, item.to_jid, 'text', null, async () => {
          const sock = getSocket(item.session_id)
          if (!sock) throw new Error('Sesi belum terhubung')
          return sock.sendMessage(item.to_jid, { text: item.body })
        })
        db.run("UPDATE scheduled_messages SET status = 'sent', sent_at = ? WHERE id = ?", [Date.now(), item.id])
      } catch (err) {
        db.run("UPDATE scheduled_messages SET status = 'failed', error = ? WHERE id = ?", [err.message, item.id])
      }
    }
  } catch (err) { /* db belum siap */ }
}, 30000).unref?.()

// 404 + error handler JSON terpusat (termasuk body JSON rusak / terlalu besar)
app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint tidak ditemukan' })
})

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500
  if (status >= 500) {
    console.error('[error]', err.message)
  }
  res.status(status).json({
    error: status >= 500 ? 'Terjadi kesalahan pada server' : 'Permintaan tidak valid',
  })
})

// --- Webhook listener: terima pesan masuk dari Baileys, simpan & kirim ke agen AI ---
emitter.on('message', async (sessionId, message) => {
  // Pesan sudah disimpan dan dikirim via webhook di sessions/manager.js
  // Event ini tersedia untuk integrasi tambahan di masa depan
})

process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]', err.message)
})

// --- Fungsi start: hanya dijalankan saat file dieksekusi langsung, bukan saat di-import ---
let server = null

async function start() {
  if (server) return server
  await db.init()
  // Sambungkan ulang sesi WhatsApp yang sebelumnya terhubung.
  restoreSessions().catch((err) => console.error('[sessions] pemulihan sesi gagal:', err.message))
  // Bind ke localhost secara default agar tidak ter-exposed ke jaringan publik
  const host = config.host
  const port = config.port
  server = await new Promise((resolve, reject) => {
    const instance = app.listen(port, host, () => {
      console.log(`WhatsApp Gateway berjalan di http://${host}:${port}`)
      resolve(instance)
    })
    instance.once('error', (err) => {
      server = null
      reject(err)
    })
  })
  return server
}

async function stop() {
  closeAllSessions()
  if (!server) return
  const instance = server
  server = null
  await new Promise((resolve) => instance.close(() => resolve()))
}

// Saat dieksekusi langsung (node src/index.js), jalankan server
if (require.main === module) {
  start().catch((err) => {
    console.error('Gagal memulai gateway:', err)
    process.exit(1)
  })
}

// Export app dan fungsi start/stop untuk digunakan sebagai tool/module
module.exports = { app, start, stop }
