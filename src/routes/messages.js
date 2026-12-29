const express = require('express')
const router = express.Router({ mergeParams: true })
const db = require('../db')
const { v4: uuidv4 } = require('uuid')
const { authenticate } = require('../middleware/auth')
const { requireOwnedSession } = require('../middleware/session')
const { sendMessage } = require('../sessions/manager')
const { guardedSend, PolicyError } = require('../sessions/send-policy')

function idempotencyKey(req) {
  const key = req.get('Idempotency-Key') || req.body?.idempotency_key
  return typeof key === 'string' && key.length > 0 && key.length <= 128 ? key : null
}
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

// Dipasang di: /api/sessions/:sessionId/messages
router.post('/', authenticate, requireOwnedSession, async (req, res) => {
  const { sessionId } = req.params
  const { to, text } = req.body || {}

  const textError = validateText(text)
  if (textError) return res.status(400).json({ error: textError })
  const jid = normalizeJid(to, { allowGroup: true })
  if (!jid) return res.status(400).json({ error: 'Field "to" bukan nomor/JID WhatsApp yang valid' })

  try {
    const result = await guardedSend(sessionId, jid, 'text', idempotencyKey(req), () =>
      sendMessage(sessionId, jid, { text })
    )
    if (!result.duplicate) saveOutgoing(sessionId, jid, text, result.id)
    return res.json({ id: result.id, to: jid, status: 'terkirim', ...(result.duplicate ? { duplicate: true } : {}) })
  } catch (err) {
    if (err instanceof PolicyError) return res.status(err.status).json({ error: err.message, code: err.code })
    return res.status(500).json({ error: 'Gagal mengirim pesan' })
  }
})

router.get('/history', authenticate, requireOwnedSession, (req, res) => {
  const { sessionId } = req.params
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100)
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0)
  const chatId = typeof req.query.chat_id === 'string' ? req.query.chat_id : null
  const history = chatId
    ? db.all(
        'SELECT m.*, COALESCE(l.label, m.sender_name, c.name) AS sender_name, c.phone AS sender_phone FROM messages m LEFT JOIN contacts c ON c.session_id = m.session_id AND c.jid = m.from_jid LEFT JOIN participant_labels l ON l.session_id = m.session_id AND l.jid = m.from_jid WHERE m.session_id = ? AND m.to_jid = ? ORDER BY m.timestamp DESC LIMIT ? OFFSET ?',
        [sessionId, chatId, limit, offset]
      )
    : db.all(
        'SELECT m.*, COALESCE(l.label, m.sender_name, c.name) AS sender_name, c.phone AS sender_phone FROM messages m LEFT JOIN contacts c ON c.session_id = m.session_id AND c.jid = m.from_jid LEFT JOIN participant_labels l ON l.session_id = m.session_id AND l.jid = m.from_jid WHERE m.session_id = ? ORDER BY m.timestamp DESC LIMIT ? OFFSET ?',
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
      // Antrean serial + jeda + cap + opt-out ditegakkan send-policy.
      const result = await guardedSend(sessionId, jid, 'broadcast', null, () =>
        sendMessage(sessionId, jid, { text })
      )
      saveOutgoing(sessionId, jid, text, result.id)
      results.push({ to: jid, id: result.id, status: 'terkirim' })
    } catch (err) {
      results.push({ to: jid, status: 'gagal', error: err instanceof PolicyError ? err.message : 'Gagal mengirim' })
    }
  }

  return res.json({ total: recipients.length, results })
})

module.exports = router
