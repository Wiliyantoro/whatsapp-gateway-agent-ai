const express = require('express')
const router = express.Router()
const db = require('../db')
const { v4: uuidv4 } = require('uuid')
const { authenticate } = require('../middleware/auth')
const { requireOwnedSession } = require('../middleware/session')
const { getOrCreateSession, removeSession, deleteSession } = require('../sessions/manager')

router.post('/', authenticate, (req, res) => {
  const { name } = req.body || {}
  if (name !== undefined && (typeof name !== 'string' || name.length > 100)) {
    return res.status(400).json({ error: 'Field "name" harus teks maksimal 100 karakter' })
  }
  const sessionId = uuidv4()
  const now = Date.now()
  const sessionName = name?.trim() || 'default'

  db.run(
    'INSERT INTO sessions (id, user_id, name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [sessionId, req.user.id, sessionName, 'disconnected', now, now]
  )

  return res.status(201).json({ id: sessionId, name: sessionName, status: 'disconnected' })
})

router.get('/', authenticate, (req, res) => {
  const sessions = db.all(
    'SELECT id, user_id, name, status, webhook_url, created_at, updated_at FROM sessions WHERE user_id = ?',
    [req.user.id]
  )
  return res.json(sessions)
})

router.get('/:id', authenticate, requireOwnedSession, (req, res) => {
  const { qr, ...session } = req.session
  return res.json(session)
})

router.get('/:id/qr', authenticate, requireOwnedSession, (req, res) => {
  return res.json({ qr: req.session.qr, status: req.session.status })
})

router.post('/:id/connect', authenticate, requireOwnedSession, async (req, res) => {
  const { id } = req.params
  try {
    await getOrCreateSession(id)
    if (req.session.status === 'connected') {
      return res.json({ id, status: 'connected', message: 'Sesi sudah terhubung.' })
    }
    return res.json({ id, status: 'connecting', message: 'Sesi dimulai. Silakan scan QR code.' })
  } catch (err) {
    return res.status(500).json({ error: 'Gagal memulai sesi WhatsApp' })
  }
})

router.post('/:id/disconnect', authenticate, requireOwnedSession, (req, res) => {
  const { id } = req.params
  removeSession(id)
  db.run('UPDATE sessions SET status = ?, qr = NULL, updated_at = ? WHERE id = ?', ['disconnected', Date.now(), id])
  return res.json({ id, status: 'disconnected' })
})

// Hapus sesi permanen: koneksi diputus, kredensial di disk dihapus,
// riwayat pesan & kontak sesi ikut dihapus.
router.delete('/:id', authenticate, requireOwnedSession, (req, res) => {
  const { id } = req.params
  try {
    deleteSession(id)
  } catch (err) {
    return res.status(500).json({ error: 'Gagal menghapus sesi WhatsApp' })
  }
  db.run('DELETE FROM messages WHERE session_id = ?', [id])
  db.run('DELETE FROM contacts WHERE session_id = ?', [id])
  db.run('DELETE FROM sessions WHERE id = ?', [id])
  return res.json({ id, status: 'deleted' })
})

module.exports = router
