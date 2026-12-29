'use strict'
/**
 * Client Node.js untuk WhatsApp Gateway (fetch bawaan Node 18+).
 * Salin file ini ke aplikasi Anda. API key hanya boleh dipakai dari
 * sisi server aplikasi, jangan pernah dikirim ke browser/frontend.
 *
 * Contoh:
 *   const { WaGatewayClient } = require('./wa-gateway-client')
 *   const wa = new WaGatewayClient({
 *     baseUrl: process.env.WA_GATEWAY_URL || 'http://127.0.0.1:3000',
 *     apiKey: process.env.WA_GATEWAY_API_KEY,
 *     sessionId: process.env.WA_GATEWAY_SESSION_ID,
 *   })
 *   await wa.sendText('081234567890', 'Halo dari aplikasi kami')
 */
const crypto = require('crypto')

class WaGatewayError extends Error {
  constructor(message, status = 0) {
    super(message)
    this.status = status
  }
}

class WaGatewayClient {
  constructor({ baseUrl = 'http://127.0.0.1:3000', apiKey, sessionId, timeoutMs = 15000 }) {
    this.baseUrl = baseUrl.replace(/\/$/, '')
    this.apiKey = apiKey
    this.sessionId = sessionId
    this.timeoutMs = timeoutMs
  }

  health() {
    return this.request('GET', '/health', null, { auth: false })
  }

  /** Detail sesi termasuk status: connected/connecting/disconnected. */
  sessionStatus() {
    return this.request('GET', `/api/sessions/${this.sessionId}`)
  }

  /**
   * Kirim pesan teks. `to` boleh nomor lokal (08...), internasional
   * (628...), atau JID penuh (628...@s.whatsapp.net, grup 123-456@g.us).
   */
  sendText(to, text) {
    return this.request('POST', `/api/sessions/${this.sessionId}/messages`, { to, text })
  }

  /** Broadcast maks 100 penerima; kegagalan per penerima dilaporkan. */
  broadcast(recipients, text) {
    return this.request('POST', `/api/sessions/${this.sessionId}/messages/broadcast`, {
      sessionId: this.sessionId,
      recipients,
      text,
    })
  }

  history(limit = 50) {
    return this.request('GET', `/api/sessions/${this.sessionId}/messages/history?limit=${limit}`)
  }

  /**
   * Verifikasi webhook pesan masuk. Gateway menandatangani
   * "<timestamp>.<raw body>"; verifikasi harus memakai raw body
   * persis seperti diterima.
   */
  static verifyWebhook(rawBody, signature, timestamp, secret) {
    if (!secret || typeof signature !== 'string' || !signature.startsWith('sha256=')) return false
    const ts = Number(timestamp)
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60 * 1000) return false
    const raw = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody)
    const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex')
    const a = Buffer.from(expected)
    const b = Buffer.from(signature)
    return a.length === b.length && crypto.timingSafeEqual(a, b)
  }

  async request(method, path, body, { auth = true } = {}) {
    let res
    try {
      res = await fetch(this.baseUrl + path, {
        method,
        headers: {
          Accept: 'application/json',
          ...(auth ? { Authorization: `ApiKey ${this.apiKey}` } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch (err) {
      throw new WaGatewayError(`Tidak bisa menghubungi gateway: ${err.message}`)
    }
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new WaGatewayError(data.error || `HTTP ${res.status}`, res.status)
    return data
  }
}

module.exports = { WaGatewayClient, WaGatewayError }
