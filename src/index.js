const express = require('express')
const helmet = require('helmet')
const cors = require('cors')
const morgan = require('morgan')
const rateLimit = require('express-rate-limit')
const db = require('./db')
const { emitter } = require('./sessions/manager')
const config = require('./config')

const authRoutes = require('./routes/auth')
const sessionRoutes = require('./routes/sessions')
const messageRoutes = require('./routes/messages')
const mediaRoutes = require('./routes/media')
const groupRoutes = require('./routes/groups')
const webhookRoutes = require('./routes/webhooks')
const contactRoutes = require('./routes/contacts')

const app = express()

// --- Validasi environment wajib (keamanan) ---
const requiredEnv = ['jwtSecret', 'webhookSecret']
const missing = requiredEnv.filter((k) => !config[k] || config[k].startsWith('ganti-'))
if (missing.length > 0) {
  throw new Error(
    `Environment variable wajib diisi dan tidak boleh menggunakan default: ${missing.join(', ')}. Edit .env terlebih dahulu.`
  )
}

// --- Security middleware ---
app.use(helmet())
app.use(
  helmet.crossOriginResourcePolicy({ policy: 'cross-origin' })
)
app.use(
  cors({
    origin: config.corsOrigin,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  })
)
app.use(morgan('dev'))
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
  await db.init()
  // Bind ke localhost secara default agar tidak ter-exposed ke jaringan publik
  const host = process.env.HOST || '127.0.0.1'
  const port = config.port
  server = app.listen(port, host, () => {
    console.log(`WhatsApp Gateway (tool mode) berjalan di http://${host}:${port}`)
  })
  return server
}

function stop() {
  if (server) {
    server.close()
    server = null
  }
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
