const jwt = require('jsonwebtoken')
const db = require('../db')
const config = require('../config')

function authenticate(req, res, next) {
  const header = req.headers.authorization
  if (!header) {
    return res.status(401).json({ error: 'Token akses tidak tersedia' })
  }

  // JWT Bearer token
  if (header.startsWith('Bearer ')) {
    const token = header.slice(7)
    try {
      const decoded = jwt.verify(token, config.jwtSecret)
      req.user = { id: decoded.id, username: decoded.username, authType: 'jwt' }
      return next()
    } catch (err) {
      return res.status(401).json({ error: 'Token akses tidak valid atau kadaluarsa' })
    }
  }

  // API Key
  if (header.startsWith('ApiKey ')) {
    const apiKey = header.slice(7)
    const user = db.get('SELECT id, username FROM users WHERE api_key = ?', [apiKey])
    if (!user) {
      return res.status(401).json({ error: 'API Key tidak valid' })
    }
    req.user = { id: user.id, username: user.username, authType: 'apiKey' }
    return next()
  }

  return res.status(401).json({ error: 'Format autentikasi tidak valid. Gunakan Bearer <token> atau ApiKey <key>' })
}

module.exports = { authenticate }
