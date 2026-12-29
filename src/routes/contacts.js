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

// Label nama participant: sekali diberi label, riwayat tampil dengan nama itu.
router.post('/labels', authenticate, requireOwnedSession, (req, res) => {
  const { jid, label } = req.body || {}
  if (typeof jid !== 'string' || !jid.includes('@') || typeof label !== 'string' || !label.trim() || label.length > 80) {
    return res.status(400).json({ error: 'jid dan label (maks 80 karakter) wajib valid' })
  }
  const { sessionId } = req.params
  // Terapkan juga ke alias lain (LID/nomor) yang berbagi nomor telepon sama.
  const contact = db.get('SELECT phone FROM contacts WHERE session_id = ? AND jid = ?', [sessionId, jid])
  const aliases = new Set([jid])
  if (contact?.phone) {
    for (const row of db.all('SELECT jid FROM contacts WHERE session_id = ? AND phone = ?', [sessionId, contact.phone])) {
      aliases.add(row.jid)
    }
  }
  db.batch(() => {
    for (const alias of aliases) {
      db.run('INSERT OR REPLACE INTO participant_labels (session_id, jid, label, created_at) VALUES (?, ?, ?, ?)',
        [sessionId, alias, label.trim(), Date.now()])
    }
  })
  return res.status(201).json({ label: label.trim(), aliases: [...aliases] })
})
router.get('/labels', authenticate, requireOwnedSession, (req, res) =>
  res.json(db.all('SELECT jid, label FROM participant_labels WHERE session_id = ? ORDER BY label', [req.params.sessionId])))
router.delete('/labels/:jid', authenticate, requireOwnedSession, (req, res) => {
  db.run('DELETE FROM participant_labels WHERE session_id = ? AND jid = ?', [req.params.sessionId, req.params.jid])
  return res.json({ status: 'deleted' })
})

module.exports = router
