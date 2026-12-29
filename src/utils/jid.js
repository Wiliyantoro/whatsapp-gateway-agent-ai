'use strict'

/**
 * Normalisasi nomor telepon / JID WhatsApp.
 *
 * Menerima:
 * - JID penuh: "628123456789@s.whatsapp.net", "...@lid", dan (bila
 *   allowGroup) "1234567890-1234567890@g.us"
 * - Nomor internasional: "+62 812-3456-789", "628123456789"
 * - Nomor lokal Indonesia: "08123456789" atau "8123456789" -> diawali 62
 *
 * Mengembalikan JID string, atau null bila tidak valid.
 */
function normalizeJid(input, { allowGroup = false } = {}) {
  if (typeof input !== 'string' && typeof input !== 'number') return null
  const raw = String(input).trim()
  if (!raw) return null

  if (raw.endsWith('@g.us')) {
    if (!allowGroup) return null
    return /^\d+(-\d+)?@g\.us$/.test(raw) ? raw : null
  }
  if (raw.endsWith('@s.whatsapp.net') || raw.endsWith('@lid')) {
    const user = raw.split('@')[0]
    return /^\d{5,20}$/.test(user) ? raw : null
  }
  if (raw.includes('@')) return null

  let digits = raw.replace(/\D/g, '')
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`
  } else if (digits.startsWith('8')) {
    digits = `62${digits}`
  }
  if (!/^[1-9]\d{8,14}$/.test(digits)) return null
  return `${digits}@s.whatsapp.net`
}

function normalizeParticipantJid(input) {
  return normalizeJid(input, { allowGroup: false })
}

module.exports = { normalizeJid, normalizeParticipantJid }
