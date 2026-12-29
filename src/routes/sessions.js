const express = require('express')
const router = express.Router()
const db = require('../db')
const { v4: uuidv4 } = require('uuid')
const crypto = require('crypto')
const { authenticate } = require('../middleware/auth')
const { getOrCreateSession, removeSession } = require('../sessions/manager')
const config = require('../config')

router.post('/', authenticate, (req, res) => {
  const { name } = req.body
  const sessionId = uuidv4()
  const now = Date.now()

  db.run(
    'INSERT INTO sessions (id, user_id, name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [sessionId, req.user.id, name || 'default', 'disconnected', now, now]
  )

  return res.json({ id: sessionId, name: name || 'default', status: 'disconnected' })
})

router.get('/', authenticate, (req, res) => {
  const sessions = db.all('SELECT id, user_id, name, status, webhook_url, created_at, updated_at FROM sessions WHERE user_id = ?', [
    req.user.id,
  ])
  return res.json(sessions)
})

router.get('/:id', authenticate, (req, res) => {
  const session = db.get('SELECT * FROM sessions WHERE id = ? AND user_id = ?', [req.params.id, req.user.id])
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan' })
  return res.json(session)
})

router.get('/:id/qr', authenticate, (req, res) => {
  const session = db.get('SELECT qr, status FROM sessions WHERE id = ? AND user_id = ?', [req.params.id, req.user.id])
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan' })
  return res.json({ qr: session.qr, status: session.status })
})

router.post('/:id/connect', authenticate, async (req, res) => {
  const { id } = req.params
  const session = db.get('SELECT * FROM sessions WHERE id = ? AND user_id = ?', [id, req.user.id])
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan' })

  try {
    await getOrCreateSession(id)
    db.run('UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?', ['connecting', Date.now(), id])
    return res.json({ id, status: 'connecting', message: 'Sesi dimulai. Silakan scan QR code.' })
  } catch (err) {
    return res.status(500).json({ error: 'Gagal memulai sesi WhatsApp' })
  }
})

router.post('/:id/disconnect', authenticate, (req, res) => {
  const { id } = req.params
  const session = db.get('SELECT * FROM sessions WHERE id = ? AND user_id = ?', [id, req.user.id])
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan' })

  removeSession(id)
  db.run('UPDATE sessions SET status = ?, qr = NULL, updated_at = ? WHERE id = ?', ['disconnected', Date.now(), id])
  return res.json({ id, status: 'disconnected' })
})

module.exports = router
