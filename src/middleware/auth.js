const jwt = require('jsonwebtoken')
const db = require('../db')
const config = require('../config')
const { hashApiKey } = require('../utils/api-key')
const { isSendPath } = require('../utils/send-path')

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
      // API key per aplikasi (scope read/send/admin, bisa dicabut).
      const appKey = db.get(
        `SELECT a.scopes, u.id, u.username FROM app_keys a JOIN users u ON u.id = a.user_id
         WHERE a.key_hash = ? AND a.revoked_at IS NULL`, [hashed])
      if (!appKey) return res.status(401).json({ error: 'API Key tidak valid' })
      const scopes = String(appKey.scopes || 'read').split(',')
      const isWrite = req.method !== 'GET'
      const isSend = isSendPath(req)
      if (!scopes.includes('admin') && isWrite && !(isSend && scopes.includes('send'))) {
        return res.status(403).json({ error: 'API key aplikasi ini tidak punya scope untuk aksi itu' })
      }
      req.user = { id: appKey.id, username: appKey.username, authType: 'appKey', scopes }
      return next()
    }
    req.user = { id: user.id, username: user.username, authType: 'apiKey' }
    return next()
  }

  return res.status(401).json({ error: 'Format autentikasi tidak valid. Gunakan Bearer <token> atau ApiKey <key>' })
}

module.exports = { authenticate }
