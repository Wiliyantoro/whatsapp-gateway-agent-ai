const jwt = require('jsonwebtoken')
const db = require('../db')
const config = require('../config')
const { hashApiKey } = require('../utils/api-key')

function authenticate(req, res, next) {
  const header = req.headers.authorization
  if (!header) {
    return res.status(401).json({ error: 'Token akses tidak tersedia' })
  }

  // JWT Bearer token
  if (header.startsWith('Bearer ')) {
    const token = header.slice(7)
    try {
      const decoded = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] })
      req.user = { id: decoded.id, username: decoded.username, authType: 'jwt' }
      return next()
    } catch (err) {
      return res.status(401).json({ error: 'Token akses tidak valid atau kadaluarsa' })
    }
  }

  // API Key — database hanya menyimpan hash SHA-256-nya.
  if (header.startsWith('ApiKey ')) {
    const apiKey = header.slice(7).trim()
    if (!apiKey) {
      return res.status(401).json({ error: 'API Key tidak valid' })
    }
    const hashed = hashApiKey(apiKey)
    let user = db.get('SELECT id, username FROM users WHERE api_key = ?', [hashed])
    if (!user) {
      // Migrasi sekali jalan untuk API key lama yang masih plaintext:
      // bila cocok, langsung ganti tersimpanannya menjadi hash.
      const legacy = db.get('SELECT id, username FROM users WHERE api_key = ?', [apiKey])
      if (legacy) {
        db.run('UPDATE users SET api_key = ? WHERE id = ?', [hashed, legacy.id])
        user = legacy
      }
    }
    if (!user) {
      return res.status(401).json({ error: 'API Key tidak valid' })
    }
    req.user = { id: user.id, username: user.username, authType: 'apiKey' }
    return next()
  }

  return res.status(401).json({ error: 'Format autentikasi tidak valid. Gunakan Bearer <token> atau ApiKey <key>' })
}

module.exports = { authenticate }
