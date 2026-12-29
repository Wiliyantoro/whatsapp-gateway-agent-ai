const fetch = require('node-fetch') // built-in di Node 18+, gunakan require jika perlu
const crypto = require('crypto')
const path = require('path')
const fs = require('fs')

const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'ganti-rahasia-webhook-ini'

/**
 * Verifikasi tanda tangan HMAC dari WhatsApp Gateway
 * @param {object} body - Body request yang diterima
 * @param {string} signature - Header X-Webhook-Signature
 * @returns {boolean}
 */
function verifyWebhookSignature(body, signature) {
  if (!signature || !signature.startsWith('sha256=')) return false
  const expected = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(JSON.stringify(body))
    .digest('hex')
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(`sha256=${expected}`))
}

/**
 * Format payload pesan WhatsApp untuk dikirim ke agen AI
 * @param {object} webhookPayload - Payload dari gateway
 * @returns {object} Pesan standar untuk agen AI
 */
function normalizeForAgent(webhookPayload) {
  const { session_id, type, message } = webhookPayload
  return {
    source: 'whatsapp',
    session_id,
    type,
    user_id: message.from,
    text: message.body,
    timestamp: message.timestamp,
    message_id: message.id,
    received_at: Date.now(),
  }
}

/**
 * Kirim balasan dari agen AI kembali ke WhatsApp melalui gateway
 * @param {string} gatewayUrl - URL gateway (contoh: http://localhost:3000)
 * @param {string} token - JWT atau API Key
 * @param {string} sessionId - ID sesi WhatsApp
 * @param {string} to - Nomor tujuan (dengan atau tanpa @s.whatsapp.net)
 * @param {string} text - Teks balasan
 * @param {'jwt'|'apikey'} authType - Tipe autentikasi
 * @returns {Promise<object>}
 */
async function replyToWhatsApp(gatewayUrl, token, sessionId, to, text, authType = 'jwt') {
  const jid = to.endsWith('@s.whatsapp.net') ? to : `${to.replace(/\D/g, '')}@s.whatsapp.net`
  const headers = { 'Content-Type': 'application/json' }
  if (authType === 'jwt') {
    headers['Authorization'] = `Bearer ${token}`
  } else {
    headers['Authorization'] = `ApiKey ${token}`
  }

  const res = await fetch(`${gatewayUrl}/api/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ to: jid, text }),
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.error || `Gagal mengirim balasan (HTTP ${res.status})`)
  }

  return res.json()
}

module.exports = { verifyWebhookSignature, normalizeForAgent, replyToWhatsApp }
