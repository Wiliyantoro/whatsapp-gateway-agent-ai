const express = require('express')
const router = express.Router({ mergeParams: true })
const db = require('../db')
const { authenticate } = require('../middleware/auth')
const { requireOwnedSession } = require('../middleware/session')
const { policyStatus } = require('../sessions/send-policy')
const { normalizeJid } = require('../utils/jid')

// Dipasang di: /api/sessions/:sessionId
router.get('/policy', authenticate, requireOwnedSession, (req, res) => {
  return res.json(policyStatus(req.params.sessionId))
})

router.get('/opt-outs', authenticate, requireOwnedSession, (req, res) => {
  const rows = db.all(
    'SELECT jid, reason, created_at FROM opt_outs WHERE session_id = ? ORDER BY created_at DESC',
    [req.params.sessionId]
  )
  return res.json(rows)
})

router.post('/opt-outs', authenticate, requireOwnedSession, (req, res) => {
  const jid = normalizeJid(req.body?.to)
  if (!jid) return res.status(400).json({ error: 'Field "to" bukan nomor/JID WhatsApp yang valid' })
  db.run(
    'INSERT OR REPLACE INTO opt_outs (session_id, jid, reason, created_at) VALUES (?, ?, ?, ?)',
    [req.params.sessionId, jid, typeof req.body.reason === 'string' ? req.body.reason.slice(0, 200) : 'manual', Date.now()]
  )
  return res.status(201).json({ jid, status: 'opted_out' })
})

router.delete('/opt-outs', authenticate, requireOwnedSession, (req, res) => {
  const jid = normalizeJid(req.body?.to || req.query.to)
  if (!jid) return res.status(400).json({ error: 'Field "to" bukan nomor/JID WhatsApp yang valid' })
  db.run('DELETE FROM opt_outs WHERE session_id = ? AND jid = ?', [req.params.sessionId, jid])
  return res.json({ jid, status: 'removed' })
})

module.exports = router
