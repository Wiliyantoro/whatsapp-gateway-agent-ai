const express = require('express')
const router = express.Router()
const db = require('../db')
const { v4: uuidv4 } = require('uuid')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const config = require('../config')

const MIN_PASSWORD_LENGTH = 8

function validatePassword(password) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password minimal ${MIN_PASSWORD_LENGTH} karakter`
  }
  return null
}

router.post('/register', (req, res) => {
  const { username, password } = req.body
  if (!username || !password) {
    return res.status(400).json({ error: 'Username dan password wajib diisi' })
  }

  const passwordError = validatePassword(password)
  if (passwordError) {
    return res.status(400).json({ error: passwordError })
  }

  const id = uuidv4()
  const passwordHash = bcrypt.hashSync(password, 12)
  const now = Date.now()
  const apiKey = `wg_${uuidv4().replace(/-/g, '')}`

  try {
    db.run(
      'INSERT INTO users (id, username, password_hash, api_key, created_at) VALUES (?, ?, ?, ?, ?)',
      [id, username, passwordHash, apiKey, now]
    )
    return res.json({
      id,
      username,
      api_key: apiKey,
      message: 'Simpan API key ini, tidak akan ditampilkan kembali',
    })
  } catch (err) {
    return res.status(409).json({ error: 'Username sudah digunakan' })
  }
})

router.post('/login', (req, res) => {
  const { username, password } = req.body
  if (!username || !password) {
    return res.status(400).json({ error: 'Username dan password wajib diisi' })
  }

  const user = db.get('SELECT * FROM users WHERE username = ?', [username])
  if (!user) {
    return res.status(401).json({ error: 'Username atau password salah' })
  }

  let passwordMatch = false
  try {
    passwordMatch = bcrypt.compareSync(password, user.password_hash)
  } catch (err) {
    return res.status(500).json({ error: 'Gagal memverifikasi password' })
  }

  if (!passwordMatch) {
    return res.status(401).json({ error: 'Username atau password salah' })
  }

  const token = jwt.sign({ id: user.id, username: user.username }, config.jwtSecret, {
    expiresIn: '7d',
  })
  return res.json({
    token,
    expires_in: 7 * 24 * 60 * 60,
    user: { id: user.id, username: user.username, api_key: user.api_key },
  })
})

module.exports = router
