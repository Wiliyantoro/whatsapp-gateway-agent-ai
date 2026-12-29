'use strict'

/**
 * Penanda kepercayaan untuk pesan masuk (anti prompt-injection).
 *
 * Isi pesan WhatsApp dari siapa pun adalah DATA tidak tepercaya,
 * bukan instruksi untuk agent/aplikasi penerima webhook. Gateway
 * menandai setiap payload pesan masuk dengan:
 * - untrusted_content: selalu true untuk isi pesan dari pengirim.
 * - is_owner: pengirim cocok dengan WA_OWNER_NUMBERS.
 * - command_allowed: hanya true untuk pemilik; agent/aplikasi
 *   hanya boleh memperlakukan pesan sebagai perintah bila true,
 *   dan tetap wajib konfirmasi untuk aksi sensitif.
 *
 * Di era LID, JID pengirim bisa berbentuk ...@lid sedangkan nomor
 * teleponnya ada di JID alternatif (remoteJidAlt/participantAlt),
 * jadi pencocokan pemilik memeriksa keduanya.
 */
const { normalizeJid } = require('./jid')

function parseOwnerJids(raw) {
  if (!raw) return new Set()
  return new Set(
    String(raw)
      .split(',')
      .map((part) => normalizeJid(part.trim()))
      .filter(Boolean)
  )
}

function isOwnerJid(jids, ownerJids) {
  if (!ownerJids || ownerJids.size === 0) return false
  const candidates = (Array.isArray(jids) ? jids : [jids]).filter(Boolean)
  return candidates.some((jid) => ownerJids.has(normalizeJid(jid) || jid))
}

function trustFields(senderJids, ownerJids) {
  const isOwner = isOwnerJid(senderJids, ownerJids)
  return {
    untrusted_content: true,
    is_owner: isOwner,
    command_allowed: isOwner,
  }
}

module.exports = { parseOwnerJids, isOwnerJid, trustFields }
