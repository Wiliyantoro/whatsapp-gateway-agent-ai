const express = require('express')
const router = express.Router()
const db = require('../db')
const { authenticate } = require('../middleware/auth')
const { requireOwnedSession } = require('../middleware/session')
const { parseWebhookUrl, deliverWebhook } = require('../utils/webhook')

// POST /api/webhooks/test — kirim test payload ke webhook URL (untuk pengujian agen AI)
// PENTING: route ini harus didaftarkan SEBELUM /:sessionId, kalau tidak
// kata "test" akan tertangkap sebagai sessionId.
router.post('/test', authenticate, async (req, res) => {
  const { sessionId, body: customBody } = req.body || {}

  if (typeof sessionId !== 'string' || !sessionId) {
    return res.status(400).json({ error: 'Field "sessionId" wajib diisi' })
  }

  const session = db.get('SELECT webhook_url FROM sessions WHERE id = ? AND user_id = ?', [sessionId, req.user.id])
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan' })
  if (!session.webhook_url) {
    return res.status(400).json({ error: 'Webhook URL belum diatur untuk sesi ini' })
  }

  const payload = customBody || {
    session_id: sessionId,
    type: 'test',
    message: {
      id: 'test_' + Date.now(),
      from: '628123456789@s.whatsapp.net',
      body: 'Ini pesan tes dari WhatsApp Gateway',
      timestamp: Date.now(),
    },
  }

  try {
    const response = await deliverWebhook(session.webhook_url, payload)
    if (!response.ok) {
      return res.status(502).json({
        sent: false,
        status: response.status,
        webhook_url: session.webhook_url,
        error: 'Webhook agen membalas dengan status error',
      })
    }
    return res.json({ sent: true, status: response.status, webhook_url: session.webhook_url })
  } catch (err) {
    return res.status(502).json({ sent: false, error: 'Gagal mengirim test webhook' })
  }
})

router.get('/:sessionId', authenticate, requireOwnedSession, (req, res) => {
  return res.json({ webhook_url: req.session.webhook_url })
})

router.post('/:sessionId', authenticate, requireOwnedSession, (req, res) => {
  const { sessionId } = req.params
  const { webhook_url } = req.body || {}

  let normalizedUrl = null
  if (webhook_url !== undefined && webhook_url !== null && webhook_url !== '') {
    try {
      normalizedUrl = parseWebhookUrl(webhook_url).toString()
    } catch (err) {
      return res.status(400).json({ error: err.message })
    }
  }

  db.run('UPDATE sessions SET webhook_url = ?, updated_at = ? WHERE id = ?', [normalizedUrl, Date.now(), sessionId])
  return res.json({ webhook_url: normalizedUrl })
})

module.exports = router
