'use strict'

/**
 * Penegakan policy pada jalur kirim: kill switch, opt-out, cap
 * jam/hari, antrean serial + jeda, idempotency, dan log kirim.
 * Dipakai semua jalur kirim (teks, broadcast, media).
 */
const { v4: uuidv4 } = require('uuid')
const db = require('../db')
const config = require('../config')
const { evaluatePolicy } = require('../utils/policy')
const { createSendQueue } = require('./send-queue')

const queue = createSendQueue({
  minDelayMs: config.sendMinDelayMs,
  jitterMs: config.sendJitterMs,
})

class PolicyError extends Error {
  constructor(decision) {
    super(decision.error)
    this.status = decision.status
    this.code = decision.code
  }
}

function sentCounts(sessionId, now = Date.now()) {
  const hour = db.get(
    "SELECT COUNT(*) AS n FROM send_log WHERE session_id = ? AND status = 'terkirim' AND created_at >= ?",
    [sessionId, now - 60 * 60 * 1000]
  )
  const day = db.get(
    "SELECT COUNT(*) AS n FROM send_log WHERE session_id = ? AND status = 'terkirim' AND created_at >= ?",
    [sessionId, now - 24 * 60 * 60 * 1000]
  )
  return { sentLastHour: hour?.n || 0, sentLastDay: day?.n || 0 }
}

function isOptedOut(sessionId, jid) {
  return Boolean(db.get('SELECT jid FROM opt_outs WHERE session_id = ? AND jid = ?', [sessionId, jid]))
}

function checkPolicy(sessionId, jid) {
  const decision = evaluatePolicy({
    killSwitch: config.sendDisabled,
    optedOut: isOptedOut(sessionId, jid),
    ...sentCounts(sessionId),
    maxPerHour: config.sendMaxPerHour,
    maxPerDay: config.sendMaxPerDay,
  })
  if (!decision.allowed) throw new PolicyError(decision)
  return decision
}

function logSend(sessionId, jid, kind, status, messageId, idempotencyKey, error) {
  try {
    db.run(
      `INSERT INTO send_log (id, session_id, to_jid, kind, status, message_id, idempotency_key, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [uuidv4(), sessionId, jid, kind, status, messageId || null, idempotencyKey || null, error || null, Date.now()]
    )
  } catch (err) {
    console.error('[send-policy] gagal mencatat log kirim:', err.message)
  }
}

/**
 * Kirim lewat antrean + policy. taskFn mengembalikan response Baileys
 * (punya key.id). Bila idempotencyKey sama sudah pernah terkirim,
 * hasil lama dikembalikan tanpa mengirim ulang.
 */
async function guardedSend(sessionId, jid, kind, idempotencyKey, taskFn) {
  if (idempotencyKey) {
    const existing = db.get(
      "SELECT message_id FROM send_log WHERE session_id = ? AND idempotency_key = ? AND status = 'terkirim'",
      [sessionId, idempotencyKey]
    )
    if (existing) return { id: existing.message_id, duplicate: true }
  }
  checkPolicy(sessionId, jid)
  return queue.enqueue(sessionId, async () => {
    // Cek ulang di dalam antrean: hitungan cap bisa berubah selagi menunggu.
    checkPolicy(sessionId, jid)
    try {
      const response = await taskFn()
      const messageId = response?.key?.id || null
      logSend(sessionId, jid, kind, 'terkirim', messageId, idempotencyKey, null)
      return { id: messageId, response }
    } catch (err) {
      logSend(sessionId, jid, kind, 'gagal', null, idempotencyKey, err.message)
      throw err
    }
  })
}

function policyStatus(sessionId) {
  const counts = sentCounts(sessionId)
  return {
    kill_switch: config.sendDisabled,
    max_per_hour: config.sendMaxPerHour,
    max_per_day: config.sendMaxPerDay,
    sent_last_hour: counts.sentLastHour,
    sent_last_day: counts.sentLastDay,
    min_delay_ms: config.sendMinDelayMs,
    jitter_ms: config.sendJitterMs,
    queue_length: queue.queueLength(sessionId),
    opt_out_count: db.get('SELECT COUNT(*) AS n FROM opt_outs WHERE session_id = ?', [sessionId])?.n || 0,
  }
}

module.exports = { guardedSend, checkPolicy, policyStatus, isOptedOut, PolicyError }
