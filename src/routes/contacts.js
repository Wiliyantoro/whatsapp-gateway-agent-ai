const express = require('express')
const router = express.Router({ mergeParams: true })
const db = require('../db')
const { authenticate } = require('../middleware/auth')

router.get('/', authenticate, (req, res) => {
  const { sessionId } = req.params
  const session = db.get('SELECT id FROM sessions WHERE id = ? AND user_id = ?', [sessionId, req.user.id])
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan' })

  const contacts = db.all('SELECT jid, name, phone, updated_at FROM contacts WHERE session_id = ? ORDER BY name', [
    sessionId,
  ])
  return res.json(contacts)
})

module.exports = router
