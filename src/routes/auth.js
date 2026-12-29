const express = require('express')
const router = express.Router()
const db = require('../db')
const { v4: uuidv4 } = require('uuid')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const config = require('../config')
const { authenticate } = require('../middleware/auth')
const { generateApiKey, hashApiKey } = require('../utils/api-key')

const MIN_PASSWORD_LENGTH = 8
const MAX_PASSWORD_LENGTH = 128
// Hash dummy agar waktu respons login sama untuk user yang tidak ada
// maupun password yang salah (anti enumerasi username via timing).
const DUMMY_PASSWORD_HASH = `$2a$12$${'A'.repeat(53)}`

function validateCredentials(username, password) {
  if (typeof username !== 'string' || typeof password !== 'string') {
    return 'Username dan password wajib diisi'
  }
  if (!/^[A-Za-z0-9_.-]{3,64}$/.test(username)) {
    return 'Username 3-64 karakter (huruf, angka, titik, strip, underscore)'
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password minimal ${MIN_PASSWORD_LENGTH} karakter`
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password maksimal ${MAX_PASSWORD_LENGTH} karakter`
  }
  return null
}

router.post('/register', async (req, res) => {
  const { username, password } = req.body || {}
  const validationError = validateCredentials(username, password)
  if (validationError) {
    return res.status(400).json({ error: validationError })
  }

  // Registrasi hanya untuk user pertama, kecuali dibuka eksplisit lewat
  // ALLOW_REGISTRATION=true. Gateway yang ter-expose tidak boleh bisa
  // didaftari siapa saja.
  if (!config.allowRegistration) {
    const row = db.get('SELECT COUNT(*) AS total FROM users')
    if (row && row.total > 0) {
      return res.status(403).json({ error: 'Registrasi ditutup' })
    }
  }

  const id = uuidv4()
  const passwordHash = await bcrypt.hash(password, 12)
  const now = Date.now()
  const apiKey = generateApiKey()

  try {
    db.run(
      'INSERT INTO users (id, username, password_hash, api_key, created_at) VALUES (?, ?, ?, ?, ?)',
      [id, username, passwordHash, hashApiKey(apiKey), now]
    )
    return res.status(201).json({
      id,
      username,
      api_key: apiKey,
      message: 'Simpan API key ini, tidak akan ditampilkan kembali',
    })
  } catch (err) {
    return res.status(409).json({ error: 'Username sudah digunakan' })
  }
})

router.post('/login', async (req, res) => {
  const { username, password } = req.body || {}
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'Username dan password wajib diisi' })
  }

  const user = db.get('SELECT * FROM users WHERE username = ?', [username])
  let passwordMatch = false
  try {
    passwordMatch = await bcrypt.compare(password, user ? user.password_hash : DUMMY_PASSWORD_HASH)
  } catch (err) {
    return res.status(500).json({ error: 'Gagal memverifikasi password' })
  }

  if (!user || !passwordMatch) {
    return res.status(401).json({ error: 'Username atau password salah' })
  }

  const token = jwt.sign({ id: user.id, username: user.username }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: '7d',
  })
  // API key tidak dikembalikan di sini: hanya ditampilkan sekali saat
  // register/rotasi, dan database hanya menyimpan hash-nya.
  return res.json({
    token,
    expires_in: 7 * 24 * 60 * 60,
    user: { id: user.id, username: user.username },
  })
})

// Rotasi API key: key lama langsung tidak berlaku.
router.post('/api-key/rotate', authenticate, (req, res) => {
  const apiKey = generateApiKey()
  db.run('UPDATE users SET api_key = ? WHERE id = ?', [hashApiKey(apiKey), req.user.id])
  return res.json({
    api_key: apiKey,
    message: 'Simpan API key ini, tidak akan ditampilkan kembali. API key lama sudah tidak berlaku.',
  })
})

// API key per aplikasi: scope read/send/admin, bisa dicabut satu-satu.
router.post('/app-keys', authenticate, (req, res) => {
  const name = req.body?.name
  const scopes = Array.isArray(req.body?.scopes) ? req.body.scopes.filter((x) => ['read', 'send', 'admin'].includes(x)) : ['read']
  if (typeof name !== 'string' || !name.trim() || scopes.length === 0) {
    return res.status(400).json({ error: 'name dan scopes (read/send/admin) wajib valid' })
  }
  const { v4: uuidv4 } = require('uuid')
  const apiKey = generateApiKey()
  const id = uuidv4()
  db.run('INSERT INTO app_keys (id, user_id, name, key_hash, scopes, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, req.user.id, name.trim(), hashApiKey(apiKey), scopes.join(','), Date.now()])
  return res.status(201).json({ id, name: name.trim(), scopes, api_key: apiKey,
    message: 'Simpan API key ini, tidak akan ditampilkan kembali.' })
})
router.get('/app-keys', authenticate, (req, res) =>
  res.json(db.all('SELECT id, name, scopes, created_at, revoked_at FROM app_keys WHERE user_id = ?', [req.user.id])))
router.delete('/app-keys/:id', authenticate, (req, res) => {
  db.run('UPDATE app_keys SET revoked_at = ? WHERE id = ? AND user_id = ?', [Date.now(), req.params.id, req.user.id])
  return res.json({ status: 'revoked' })
})

module.exports = router
