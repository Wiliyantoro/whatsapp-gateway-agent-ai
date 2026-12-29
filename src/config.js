require('dotenv').config()

function getCorsOrigin() {
  const raw = process.env.CORS_ORIGIN || 'http://localhost:3000'
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
}

function getBool(name, defaultValue = false) {
  const raw = process.env[name]
  if (raw === undefined) return defaultValue
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase())
}

function getInt(name, defaultValue, { allowZero = false } = {}) {
  const value = parseInt(process.env[name], 10)
  const valid = Number.isFinite(value) && (allowZero ? value >= 0 : value > 0)
  return valid ? value : defaultValue
}

module.exports = {
  port: getInt('PORT', 3000),
  host: process.env.HOST || '127.0.0.1',
  jwtSecret: process.env.JWT_SECRET || 'ganti-rahasia-ini',
  webhookSecret: process.env.WEBHOOK_SECRET || 'ganti-rahasia-webhook-ini',
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: getCorsOrigin(),
  rateLimitWindowMs: getInt('RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000),
  rateLimitMax: getInt('RATE_LIMIT_MAX', 600),
  authRateLimitMax: getInt('AUTH_RATE_LIMIT_MAX', 10),
  // Registrasi publik mati secara default: hanya user pertama yang boleh
  // daftar. Set ALLOW_REGISTRATION=true bila memang ingin membuka pendaftaran.
  allowRegistration: getBool('ALLOW_REGISTRATION', false),
  // Webhook wajib https dan tidak boleh menunjuk alamat privat. Dua flag ini
  // hanya untuk pengembangan lokal (mis. agen AI jalan di localhost).
  allowInsecureWebhooks: getBool('ALLOW_INSECURE_WEBHOOKS', false),
  allowPrivateWebhookUrls: getBool('ALLOW_PRIVATE_WEBHOOK_URLS', false),
  broadcastDelayMs: getInt('BROADCAST_DELAY_MS', 250, { allowZero: true }),
  // Policy anti-ban: cap kirim per sesi, jeda minimum antar kiriman
  // (lantai 500ms, env hanya bisa menaikkan), jitter acak, kill switch.
  sendMaxPerHour: getInt('WA_SEND_MAX_PER_HOUR', 60),
  sendMaxPerDay: getInt('WA_SEND_MAX_PER_DAY', 300),
  sendMinDelayMs: Math.max(500, getInt('WA_SEND_MIN_DELAY_MS', 1000, { allowZero: true })),
  sendJitterMs: getInt('WA_SEND_JITTER_MS', 1000, { allowZero: true }),
  sendDisabled: getBool('WA_SEND_DISABLED', false),
  trustProxy: getBool('TRUST_PROXY', false),
  // Nomor pemilik (pisah koma) untuk penanda is_owner/command_allowed
  // pada webhook pesan masuk (anti prompt-injection). Kosong = tidak
  // ada pengirim yang boleh memberi perintah ke agent/aplikasi.
  ownerNumbers: process.env.WA_OWNER_NUMBERS || '',
  // Identitas perangkat tertaut yang terlihat di WhatsApp (Perangkat
  // Tertaut). Default menyerupai WhatsApp Web di Chrome Windows.
  browserOs: process.env.WA_BROWSER_OS || 'Windows',
  browserName: process.env.WA_BROWSER_NAME || 'Chrome',
  browserVersion: process.env.WA_BROWSER_VERSION || '10.0.22631',
  rejectCalls: process.env.WA_REJECT_CALLS === 'true',
}
