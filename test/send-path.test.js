'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { isSendPath } = require('../src/utils/send-path')

test('kirim teks satuan: router terpasang di .../messages, path tinggal /', () => {
  assert.equal(isSendPath({ baseUrl: '/api/sessions/abc/messages', path: '/' }), true)
})

test('broadcast dan reply tetap aksi kirim', () => {
  assert.equal(isSendPath({ baseUrl: '/api/sessions/abc/messages', path: '/broadcast' }), true)
  assert.equal(isSendPath({ baseUrl: '/api/sessions/abc', path: '/reply' }), true)
})

test('aksi tulis lain bukan aksi kirim', () => {
  assert.equal(isSendPath({ baseUrl: '/api/sessions/abc', path: '/reply-mode' }), false)
  assert.equal(isSendPath({ baseUrl: '/api/sessions/abc/groups', path: '/' }), false)
  assert.equal(isSendPath({ baseUrl: '/api/auth', path: '/app-keys' }), false)
  assert.equal(isSendPath({}), false)
})
