'use strict'

const crypto = require('crypto')
const dns = require('dns').promises
const net = require('net')
const config = require('../config')

function isPrivateIp(ip) {
  const version = net.isIP(ip)
  if (version === 4) {
    const [a, b] = ip.split('.').map(Number)
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    )
  }
  if (version === 6) {
    const lower = ip.toLowerCase()
    if (lower === '::1' || lower === '::') return true
    if (lower.startsWith('::ffff:')) return isPrivateIp(lower.slice('::ffff:'.length))
    const first = parseInt(lower.split(':')[0] || '0', 16)
    return (first >= 0xfe80 && first <= 0xfebf) || (first >= 0xfc00 && first <= 0xfdff) || first >= 0xff00
  }
  return false
}

function isPrivateHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || isPrivateIp(host)
}

/**
 * Validasi sinkron URL webhook: skema + host literal. Pemeriksaan hasil
 * resolusi DNS dilakukan di assertWebhookUrlAllowed() sebelum pengiriman.
 */
function parseWebhookUrl(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('URL webhook tidak valid')
  }
  let url
  try {
    url = new URL(value)
  } catch (err) {
    throw new Error('URL webhook tidak valid')
  }
  if (url.protocol !== 'https:' && !(config.allowInsecureWebhooks && url.protocol === 'http:')) {
    throw new Error('URL webhook wajib https (set ALLOW_INSECURE_WEBHOOKS=true hanya untuk pengembangan lokal)')
  }
  if (url.username || url.password) {
    throw new Error('URL webhook tidak boleh berisi kredensial')
  }
  if (!config.allowPrivateWebhookUrls && isPrivateHostname(url.hostname)) {
    throw new Error(
      'URL webhook tidak boleh menunjuk alamat privat/lokal (set ALLOW_PRIVATE_WEBHOOK_URLS=true hanya untuk agen lokal)'
    )
  }
  return url
}

async function assertWebhookUrlAllowed(value) {
  const url = parseWebhookUrl(value)
  if (!config.allowPrivateWebhookUrls && !net.isIP(url.hostname.replace(/^\[|\]$/g, ''))) {
    let addresses
    try {
      addresses = await dns.lookup(url.hostname, { all: true, verbatim: true })
    } catch (err) {
      throw new Error('Host webhook tidak dapat diresolusi')
    }
    if (addresses.length === 0 || addresses.some((entry) => isPrivateIp(entry.address))) {
      throw new Error('URL webhook menunjuk alamat privat/lokal')
    }
  }
  return url
}

function signWebhook(rawBody, timestamp, secret = config.webhookSecret) {
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex')
  return `sha256=${signature}`
}

/**
 * Kirim payload webhook dengan tanda tangan HMAC atas
 * "<timestamp>.<raw body>" (anti-replay), timeout, dan tanpa mengikuti
 * redirect (redirect bisa mengarah ke alamat internal).
 */
async function deliverWebhook(webhookUrl, payload, { timeoutMs = 5000 } = {}) {
  const url = await assertWebhookUrlAllowed(webhookUrl)
  const rawBody = JSON.stringify(payload)
  const timestamp = Date.now()
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Webhook-Timestamp': String(timestamp),
      'X-Webhook-Signature': signWebhook(rawBody, timestamp),
    },
    body: rawBody,
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  })
  return response
}

module.exports = {
  isPrivateIp,
  isPrivateHostname,
  parseWebhookUrl,
  assertWebhookUrlAllowed,
  signWebhook,
  deliverWebhook,
}
