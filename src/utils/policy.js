'use strict'

/**
 * Policy anti-ban / penegakan teknis anti-spam.
 * Keputusan murni (tanpa DB) supaya mudah diuji:
 * - kill switch menghentikan semua pengiriman
 * - penerima yang opt-out tidak boleh dikirimi
 * - cap kirim per jam dan per hari per sesi
 */
function evaluatePolicy({ killSwitch = false, optedOut = false, sentLastHour = 0, sentLastDay = 0, maxPerHour, maxPerDay }) {
  if (killSwitch) {
    return { allowed: false, status: 403, code: 'send_disabled', error: 'Pengiriman dimatikan (kill switch WA_SEND_DISABLED)' }
  }
  if (optedOut) {
    return { allowed: false, status: 403, code: 'opted_out', error: 'Penerima sudah opt-out dan tidak boleh dikirimi pesan' }
  }
  if (maxPerHour > 0 && sentLastHour >= maxPerHour) {
    return { allowed: false, status: 429, code: 'hourly_cap', error: `Batas kirim per jam tercapai (${maxPerHour}/jam), coba lagi nanti` }
  }
  if (maxPerDay > 0 && sentLastDay >= maxPerDay) {
    return { allowed: false, status: 429, code: 'daily_cap', error: `Batas kirim per hari tercapai (${maxPerDay}/hari), coba lagi besok` }
  }
  return { allowed: true }
}

const OPT_OUT_KEYWORDS = new Set(['stop', 'berhenti', 'unsubscribe', 'opt-out', 'optout'])

/** Pesan masuk yang isinya persis kata opt-out (bukan kalimat panjang). */
function isOptOutMessage(body) {
  if (typeof body !== 'string') return false
  return OPT_OUT_KEYWORDS.has(body.trim().toLowerCase())
}

module.exports = { evaluatePolicy, isOptOutMessage, OPT_OUT_KEYWORDS }
