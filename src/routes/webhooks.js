const express = require('express')
const router = express.Router()
const db = require('../db')
const crypto = require('crypto')
const { authenticate } = require('../middleware/auth')
const config = require('../config')

function signWebhook(payload) {
  const signature = crypto
    .createHmac('sha256', config.webhookSecret)
    .update(JSON.stringify(payload))
    .digest('hex')
  return `sha256=${signature}`
}

router.get('/:sessionId', authenticate, (req, res) => {
  const session = db.get('SELECT webhook_url FROM sessions WHERE id = ? AND user_id = ?', [
    req.params.sessionId,
    req.user.id,
  ])
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan' })
  return res.json({ webhook_url: session.webhook_url })
})

router.post('/:sessionId', authenticate, (req, res) => {
  const { sessionId } = req.params
  const { webhook_url } = req.body

  const session = db.get('SELECT id FROM sessions WHERE id = ? AND user_id = ?', [sessionId, req.user.id])
  if (!session) return res.status(404).json({ error: 'Sesi tidak ditemukan' })

  if (webhook_url !== undefined) {
    try {
      new URL(webhook_url)
    } catch (err) {
      return res.status(400).json({ error: 'URL webhook tidak valid' })
    }
  }

  db.run('UPDATE sessions SET webhook_url = ?, updated_at = ? WHERE id = ?', [webhook_url || null, Date.now(), sessionId])
  return res.json({ webhook_url: webhook_url || null })
})

// POST /api/webhooks/test — kirim test payload ke webhook URL (untuk pengujian agen AI)
router.post('/test', authenticate, async (req, res) => {
  console.log('[webhook test] req.body:', JSON.stringify(req.body))
  console.log('[webhook test] req.user:', JSON.stringify(req.user))
  const { sessionId, body: customBody } = req.body

  if (!sessionId) {
    return res.status(400).json({ error: 'Field "sessionId" wajib diisi' })
  }

  const session = db.get('SELECT webhook_url FROM sessions WHERE id = ? AND user_id = ?', [sessionId, req.user.id])
  console.log('[webhook test] query sessionId:', sessionId, 'userId:', req.user?.id, 'found:', !!session)
  if (!session) return res.status(404).json({ error: 'DEBUG_TEST_SESI_TIDAK_DITEMUKAN', debug: { sessionId, userId: req.user?.id } })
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

  const signature = signWebhook(payload)

  try {
    await fetch(session.webhook_url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Signature': signature,
      },
      body: JSON.stringify(payload),
    })
    return res.json({ sent: true, webhook_url: session.webhook_url })
  } catch (err) {
    return res.status(500).json({ error: 'Gagal mengirim test webhook' })
  }
})

module.exports = router
