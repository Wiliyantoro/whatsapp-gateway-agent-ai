const express = require('express')
const router = express.Router({ mergeParams: true })
const db = require('../db')
const { authenticate } = require('../middleware/auth')
const { requireOwnedSession } = require('../middleware/session')

router.get('/', authenticate, requireOwnedSession, (req, res) => {
  const { sessionId } = req.params
  const contacts = db.all('SELECT jid, name, phone, updated_at FROM contacts WHERE session_id = ? ORDER BY name', [
    sessionId,
  ])
  return res.json(contacts)
})

module.exports = router
