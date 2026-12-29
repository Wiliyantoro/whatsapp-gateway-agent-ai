'use strict'

const db = require('../db')

/**
 * Pastikan sesi pada parameter route (:sessionId atau :id) milik user yang
 * sedang login. Dipakai semua route per-sesi agar tidak ada endpoint yang
 * terlewat memeriksa kepemilikan (IDOR).
 */
function requireOwnedSession(req, res, next) {
  const sessionId = req.params.sessionId || req.params.id
  const session = db.get('SELECT * FROM sessions WHERE id = ? AND user_id = ?', [sessionId, req.user.id])
  if (!session) {
    return res.status(404).json({ error: 'Sesi tidak ditemukan' })
  }
  req.session = session
  return next()
}

module.exports = { requireOwnedSession }
