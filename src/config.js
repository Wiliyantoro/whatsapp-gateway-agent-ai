require('dotenv').config()

function getCorsOrigin() {
  const raw = process.env.CORS_ORIGIN || '*'
  return raw.split(',').map((o) => o.trim())
}

module.exports = {
  port: parseInt(process.env.PORT, 10) || 3000,
  jwtSecret: process.env.JWT_SECRET || 'ganti-rahasia-ini',
  webhookSecret: process.env.WEBHOOK_SECRET || 'ganti-rahasia-webhook-ini',
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: getCorsOrigin(),
  rateLimitWindowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 15 * 60 * 1000,
  rateLimitMax: parseInt(process.env.RATE_LIMIT_MAX, 10) || 100,
  authRateLimitMax: parseInt(process.env.AUTH_RATE_LIMIT_MAX, 10) || 10,
}
