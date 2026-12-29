'use strict'

const crypto = require('crypto')
const { v4: uuidv4 } = require('uuid')

function generateApiKey() {
  return `wg_${uuidv4().replace(/-/g, '')}${crypto.randomBytes(16).toString('hex')}`
}

// API key hanya disimpan sebagai hash SHA-256 di database. Nilai plaintext
// hanya ditampilkan sekali saat dibuat/dirotasi.
function hashApiKey(apiKey) {
  return crypto.createHash('sha256').update(String(apiKey)).digest('hex')
}

module.exports = { generateApiKey, hashApiKey }
