const express = require('express')
const router = express.Router({ mergeParams: true })
const db = require('../db')
const { authenticate } = require('../middleware/auth')
const { requireOwnedSession } = require('../middleware/session')
const { syncContacts } = require('../sessions/manager')

router.get('/', authenticate, requireOwnedSession, (req, res) => {
  const { sessionId } = req.params
  const contacts = db.all('SELECT jid, name, phone, updated_at FROM contacts WHERE session_id = ? ORDER BY name', [
    sessionId,
  ])
  return res.json(contacts)
})

// POST /api/sessions/:sessionId/contacts/sync — sinkron nama dari grup + LID.
router.post('/sync', authenticate, requireOwnedSession, async (req, res) => {
  try {
    return res.json(await syncContacts(req.params.sessionId))
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Gagal sinkron kontak' })
  }
})

module.exports = router
