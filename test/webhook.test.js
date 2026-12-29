'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { isPrivateIp, parseWebhookUrl, signWebhook } = require('../src/utils/webhook')
const { verifyWebhookSignature } = require('../src/integrations/agent-helper')

test('alamat privat terdeteksi', () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.1.1', '192.168.1.1', '169.254.169.254', '::1', 'fe80::1', 'fd00::1']) {
    assert.equal(isPrivateIp(ip), true, ip)
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateIp(ip), false, ip)
  }
})

test('URL webhook privat dan non-https ditolak secara default', () => {
  // Uji perilaku default (flag mati) tanpa tergantung .env lokal
  const config = require('../src/config')
  const prevInsecure = config.allowInsecureWebhooks
  const prevPrivate = config.allowPrivateWebhookUrls
  config.allowInsecureWebhooks = false
  config.allowPrivateWebhookUrls = false
  try {
    assert.throws(() => parseWebhookUrl('https://127.0.0.1/webhook'))
    assert.throws(() => parseWebhookUrl('https://localhost/webhook'))
    assert.throws(() => parseWebhookUrl('http://example.com/webhook'))
    assert.throws(() => parseWebhookUrl('bukan-url'))
    assert.equal(parseWebhookUrl('https://example.com/webhook').hostname, 'example.com')
  } finally {
    config.allowInsecureWebhooks = prevInsecure
    config.allowPrivateWebhookUrls = prevPrivate
  }
})

test('tanda tangan webhook valid dan anti-replay', () => {
  const secret = 'rahasia-uji-minimal-32-karakter-123456'
  const rawBody = JSON.stringify({ type: 'message', message: { body: 'Halo 👋' } })
  const timestamp = Date.now()
  const signature = signWebhook(rawBody, timestamp, secret)
  assert.equal(verifyWebhookSignature(rawBody, signature, timestamp, secret), true)
  assert.equal(verifyWebhookSignature(Buffer.from(rawBody), signature, String(timestamp), secret), true)
  // Body diubah -> gagal
  assert.equal(verifyWebhookSignature(rawBody.replace('Halo', 'Hai'), signature, timestamp, secret), false)
  // Signature kependekan tidak boleh melempar exception
  assert.equal(verifyWebhookSignature(rawBody, 'sha256=abc', timestamp, secret), false)
  // Timestamp lama (replay) -> gagal
  const old = timestamp - 10 * 60 * 1000
  assert.equal(verifyWebhookSignature(rawBody, signWebhook(rawBody, old, secret), old, secret), false)
})
