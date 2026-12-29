'use strict'

/**
 * Send queue serial per sesi dengan jeda minimum + jitter.
 * Pengiriman dari satu sesi tidak pernah paralel dan tidak pernah
 * beruntun tanpa jeda, supaya pola kirim tidak terlihat seperti spam.
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function createSendQueue({ minDelayMs = 1000, jitterMs = 1000, random = Math.random, now = Date.now, wait = sleep } = {}) {
  const chains = new Map() // sessionId -> Promise
  const lastSentAt = new Map() // sessionId -> timestamp
  const pending = new Map() // sessionId -> jumlah antre

  function enqueue(sessionId, task) {
    pending.set(sessionId, (pending.get(sessionId) || 0) + 1)
    const previous = chains.get(sessionId) || Promise.resolve()
    const run = previous.catch(() => {}).then(async () => {
      const last = lastSentAt.get(sessionId)
      if (last !== undefined) {
        const jitter = jitterMs > 0 ? Math.floor(random() * jitterMs) : 0
        const waitMs = last + minDelayMs + jitter - now()
        if (waitMs > 0) await wait(waitMs)
      }
      try {
        return await task()
      } finally {
        lastSentAt.set(sessionId, now())
        pending.set(sessionId, Math.max(0, (pending.get(sessionId) || 1) - 1))
      }
    })
    chains.set(sessionId, run)
    return run
  }

  function queueLength(sessionId) {
    return pending.get(sessionId) || 0
  }

  return { enqueue, queueLength }
}

module.exports = { createSendQueue }
