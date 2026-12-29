const express = require('express')
const helmet = require('helmet')
const cors = require('cors')
const morgan = require('morgan')
const rateLimit = require('express-rate-limit')
const db = require('./db')
const { emitter, restoreSessions, closeAllSessions } = require('./sessions/manager')
const config = require('./config')

const authRoutes = require('./routes/auth')
const sessionRoutes = require('./routes/sessions')
const messageRoutes = require('./routes/messages')
const mediaRoutes = require('./routes/media')
const groupRoutes = require('./routes/groups')
const webhookRoutes = require('./routes/webhooks')
const contactRoutes = require('./routes/contacts')
const policyRoutes = require('./routes/policy')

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
