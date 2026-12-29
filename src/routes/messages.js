const express = require('express')
const router = express.Router({ mergeParams: true })
const db = require('../db')
const { v4: uuidv4 } = require('uuid')
const config = require('../config')
const { authenticate } = require('../middleware/auth')
const { requireOwnedSession } = require('../middleware/session')
const { sendMessage } = require('../sessions/manager')
const { normalizeJid } = require('../utils/jid')

const MAX_TEXT_LENGTH = 4096

function validateText(text) {
  if (typeof text !== 'string' || !text) return 'Field "text" wajib diisi'
  if (text.length > MAX_TEXT_LENGTH) return `Pesan terlalu panjang (maks ${MAX_TEXT_LENGTH} karakter)`
  return null
}

function saveOutgoing(sessionId, jid, text, messageId) {
  try {
    db.run(
    `INSERT INTO messages (id, session_id, direction, from_jid, to_jid, body, message_id, timestamp)
     VALUES (?, ?, 'out', ?, ?, ?, ?, ?)`,
      [uuidv4(), sessionId, null, jid, text, messageId, Date.now()]
    )
  } catch (err) {
    // Pesan sudah terkirim; kegagalan mencatat riwayat tidak boleh
    // membuat API menjawab gagal (client akan retry dan pesan dobel).
    console.error('[messages] gagal menyimpan riwayat:', err.message)
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Dipasang di: /api/sessions/:sessionId/messages
router.post('/', authenticate, requireOwnedSession, async (req, res) => {
  const { sessionId } = req.params
  const { to, text } = req.body || {}

  const textError = validateText(text)
  if (textError) return res.status(400).json({ error: textError })
  const jid = normalizeJid(to, { allowGroup: true })
  if (!jid) return res.status(400).json({ error: 'Field "to" bukan nomor/JID WhatsApp yang valid' })

  try {
    const response = await sendMessage(sessionId, jid, { text })
    const messageId = response.key.id
    saveOutgoing(sessionId, jid, text, messageId)
    return res.json({ id: messageId, to: jid, status: 'terkirim' })
  } catch (err) {
    return res.status(500).json({ error: 'Gagal mengirim pesan' })
  }
})

router.get('/history', authenticate, requireOwnedSession, (req, res) => {
  const { sessionId } = req.params
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100)
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0)
  const history = db.all(
    'SELECT * FROM messages WHERE session_id = ? ORDER BY timestamp DESC LIMIT ? OFFSET ?',
    [sessionId, limit, offset]
  )
  return res.json(history)
})

// Broadcast dipasang di: /api/messages/broadcast (sessionId di body)
router.post('/broadcast', authenticate, async (req, res) => {
  const { sessionId, recipients, text } = req.body || {}
  if (typeof sessionId !== 'string' || !Array.isArray(recipients) || recipients.length === 0) {
    return res.status(400).json({ error: 'sessionId dan recipients (array tidak kosong) wajib diisi' })
  }
  if (recipients.length > 100) {
    return res.status(400).json({ error: 'Maksimal 100 penerima per broadcast' })
  }
  const textError = validateText(text)
  if (textError) return res.status(400).json({ error: textError })

  const session = db.get('SELECT id FROM sessions WHERE id = ? AND user_id = ?', [sessionId, req.user.id])
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan' })

  const results = []
  for (let i = 0; i < recipients.length; i += 1) {
    const recipient = recipients[i]
    const target = typeof recipient === 'string' || typeof recipient === 'number' ? recipient : recipient?.to
    const jid = normalizeJid(target, { allowGroup: true })
    if (!jid) {
      results.push({ to: target ?? null, status: 'gagal', error: 'Nomor/JID tidak valid' })
      continue
    }
    try {
      const response = await sendMessage(sessionId, jid, { text })
      saveOutgoing(sessionId, jid, text, response.key.id)
      results.push({ to: jid, id: response.key.id, status: 'terkirim' })
    } catch (err) {
      results.push({ to: jid, status: 'gagal', error: 'Gagal mengirim' })
    }
    // Jeda antar kiriman agar tidak terlihat seperti spam oleh WhatsApp.
    if (i < recipients.length - 1 && config.broadcastDelayMs > 0) {
      await sleep(config.broadcastDelayMs)
    }
  }

  return res.json({ total: recipients.length, results })
})

module.exports = router
