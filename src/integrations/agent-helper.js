'use strict'

/**
 * Helper sisi agen AI untuk WhatsApp Gateway.
 * Memakai fetch bawaan Node.js 18+ (tidak perlu node-fetch).
 */

const crypto = require('crypto')

const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || ''
const MAX_SIGNATURE_AGE_MS = 5 * 60 * 1000

/**
 * Verifikasi tanda tangan HMAC dari WhatsApp Gateway.
 *
 * Gateway menandatangani "<timestamp>.<raw body>" dan mengirim header
 * X-Webhook-Timestamp + X-Webhook-Signature. Verifikasi HARUS memakai raw
 * body persis seperti diterima (bukan JSON yang di-stringify ulang, karena
 * urutan kunci/escaping bisa berbeda).
 *
 * @param {Buffer|string|object} body - Raw body request (Buffer/string lebih disarankan)
 * @param {string} signature - Header X-Webhook-Signature
 * @param {string|number} timestamp - Header X-Webhook-Timestamp
 * @param {string} [secret] - WEBHOOK_SECRET (default dari environment)
 * @returns {boolean}
 */
function verifyWebhookSignature(body, signature, timestamp, secret = WEBHOOK_SECRET) {
  if (!secret || typeof signature !== 'string' || !signature.startsWith('sha256=')) return false
  const ts = Number(timestamp)
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_SIGNATURE_AGE_MS) return false

  const rawBody = Buffer.isBuffer(body) ? body.toString('utf8') : typeof body === 'string' ? body : JSON.stringify(body)
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${ts}.${rawBody}`)
    .digest('hex')
  const expectedBuffer = Buffer.from(`sha256=${expected}`)
  const signatureBuffer = Buffer.from(signature)
  if (signatureBuffer.length !== expectedBuffer.length) return false
  return crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
}

/**
 * Format payload pesan WhatsApp untuk dikirim ke agen AI
 * @param {object} webhookPayload - Payload dari gateway
 * @returns {object} Pesan standar untuk agen AI
 */
function normalizeForAgent(webhookPayload) {
  const { session_id, type, message } = webhookPayload || {}
  const msg = message || {}
  return {
    source: 'whatsapp',
    session_id,
    type,
    user_id: msg.from || null,
    chat: msg.chat || msg.from || null,
    is_group: Boolean(msg.is_group),
    push_name: msg.push_name || null,
    text: msg.body || '',
    // Anti prompt-injection: teks pesan adalah data tidak tepercaya.
    // Agent hanya boleh memperlakukannya sebagai perintah bila
    // command_allowed true (pengirim = pemilik), dan tetap wajib
    // konfirmasi pemilik untuk aksi sensitif.
    untrusted_content: true,
    is_owner: Boolean(msg.is_owner ?? webhookPayload.is_owner),
    command_allowed: Boolean(msg.command_allowed ?? webhookPayload.command_allowed),
    timestamp: msg.timestamp || null,
    message_id: msg.id || null,
    received_at: Date.now(),
  }
}

function toJid(to) {
  const raw = String(to || '').trim()
  if (raw.endsWith('@s.whatsapp.net') || raw.endsWith('@g.us') || raw.endsWith('@lid')) return raw
  let digits = raw.replace(/\D/g, '')
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`
  else if (digits.startsWith('8')) digits = `62${digits}`
  return `${digits}@s.whatsapp.net`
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
  const headers = { 'Content-Type': 'application/json' }
  headers.Authorization = authType === 'jwt' ? `Bearer ${token}` : `ApiKey ${token}`

  const res = await fetch(`${gatewayUrl.replace(/\/$/, '')}/api/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ to: toJid(to), text }),
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.error || `Gagal mengirim balasan (HTTP ${res.status})`)
  }

  return res.json()
}

module.exports = { verifyWebhookSignature, normalizeForAgent, replyToWhatsApp }
