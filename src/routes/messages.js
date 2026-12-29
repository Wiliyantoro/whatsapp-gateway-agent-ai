const express = require('express')
const router = express.Router({ mergeParams: true })
const db = require('../db')
const { authenticate } = require('../middleware/auth')
const { sendMessage } = require('../sessions/manager')

function toJid(number) {
  const cleaned = String(number).replace(/\D/g, '')
  return cleaned.endsWith('@s.whatsapp.net') ? cleaned : `${cleaned}@s.whatsapp.net`
}

// Dipasang di: /api/sessions/:sessionId/messages
router.post('/', authenticate, async (req, res) => {
  const { sessionId } = req.params
  const { to, text } = req.body

  const session = db.get('SELECT * FROM sessions WHERE id = ? AND user_id = ?', [sessionId, req.user.id])
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan' })
  if (!to || !text) return res.status(400).json({ error: 'Field "to" dan "text" wajib diisi' })
  if (text.length > 4096) return res.status(400).json({ error: 'Pesan terlalu panjang (maks 4096 karakter)' })

  try {
    const jid = toJid(to)
    const response = await sendMessage(sessionId, jid, { text })

    const messageId = response.key.id
    const now = Date.now()
    db.run(
      `INSERT INTO messages (id, session_id, direction, from_jid, to_jid, body, message_id, timestamp)
       VALUES (?, ?, 'out', ?, ?, ?, ?, ?)`,
      [messageId, sessionId, null, jid, text, messageId, now]
    )

    return res.json({ id: messageId, to: jid, status: 'terkirim' })
  } catch (err) {
    return res.status(500).json({ error: 'Gagal mengirim pesan' })
  }
})

router.get('/history', authenticate, (req, res) => {
  const { sessionId } = req.params
  const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100)
  const history = db.all(
    'SELECT * FROM messages WHERE session_id = ? ORDER BY timestamp DESC LIMIT ?',
    [sessionId, limit]
  )
  return res.json(history)
})

// Broadcast dipasang di: /api/messages (terpisah, butuh sessionId di body)
router.post('/broadcast', authenticate, async (req, res) => {
  const { sessionId, recipients, text } = req.body
  if (!sessionId || !recipients || !Array.isArray(recipients) || !text) {
    return res.status(400).json({ error: 'sessionId, recipients (array), dan text wajib diisi' })
  }
  if (recipients.length > 100) {
    return res.status(400).json({ error: 'Maksimal 100 penerima per broadcast' })
  }
  if (text.length > 4096) return res.status(400).json({ error: 'Pesan terlalu panjang (maks 4096 karakter)' })

  const session = db.get('SELECT * FROM sessions WHERE id = ? AND user_id = ?', [sessionId, req.user.id])
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan' })

  const results = []
  for (const recipient of recipients) {
    const target = typeof recipient === 'string' ? recipient : recipient.to
    const jid = toJid(target)
    try {
      const response = await sendMessage(sessionId, jid, { text })
      results.push({ to: jid, id: response.key.id, status: 'terkirim' })
    } catch (err) {
      results.push({ to: jid, status: 'gagal', error: 'Gagal mengirim' })
    }
  }

  return res.json({ total: recipients.length, results })
})

module.exports = router
