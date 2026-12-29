'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { evaluatePolicy, isOptOutMessage } = require('../src/utils/policy')
const { createSendQueue } = require('../src/sessions/send-queue')

const caps = { maxPerHour: 60, maxPerDay: 300 }

test('policy mengizinkan kirim normal', () => {
  assert.equal(evaluatePolicy({ sentLastHour: 3, sentLastDay: 10, ...caps }).allowed, true)
})

test('kill switch dan opt-out menolak dengan 403', () => {
  assert.equal(evaluatePolicy({ killSwitch: true, ...caps }).code, 'send_disabled')
  assert.equal(evaluatePolicy({ killSwitch: true, ...caps }).status, 403)
  assert.equal(evaluatePolicy({ optedOut: true, ...caps }).code, 'opted_out')
})

test('cap jam dan hari menolak dengan 429', () => {
  assert.equal(evaluatePolicy({ sentLastHour: 60, sentLastDay: 60, ...caps }).code, 'hourly_cap')
  assert.equal(evaluatePolicy({ sentLastHour: 1, sentLastDay: 300, ...caps }).code, 'daily_cap')
  assert.equal(evaluatePolicy({ sentLastHour: 59, sentLastDay: 299, ...caps }).allowed, true)
})

test('kata STOP dikenali hanya bila isi pesan persis kata itu', () => {
  assert.equal(isOptOutMessage('STOP'), true)
  assert.equal(isOptOutMessage(' berhenti '), true)
  assert.equal(isOptOutMessage('tolong berhenti kirim promo ya'), false)
  assert.equal(isOptOutMessage(''), false)
  assert.equal(isOptOutMessage(null), false)
})

test('antrean serial per sesi dan memberi jeda minimum', async () => {
  let clock = 0
  const waits = []
  const queue = createSendQueue({
    minDelayMs: 1000,
    jitterMs: 0,
    now: () => clock,
    wait: async (ms) => { waits.push(ms); clock += ms },
  })
  const order = []
  const first = queue.enqueue('s1', async () => { order.push('a'); return 'a' })
  const second = queue.enqueue('s1', async () => { order.push('b'); return 'b' })
  assert.equal(queue.queueLength('s1'), 2)
  assert.deepEqual(await Promise.all([first, second]), ['a', 'b'])
  assert.deepEqual(order, ['a', 'b'])
  assert.deepEqual(waits, [1000])
  assert.equal(queue.queueLength('s1'), 0)
})

test('kegagalan satu kiriman tidak memblokir antrean berikutnya', async () => {
  const queue = createSendQueue({ minDelayMs: 0, jitterMs: 0, wait: async () => {} })
  await assert.rejects(queue.enqueue('s1', async () => { throw new Error('gagal') }))
  assert.equal(await queue.enqueue('s1', async () => 'ok'), 'ok')
})
