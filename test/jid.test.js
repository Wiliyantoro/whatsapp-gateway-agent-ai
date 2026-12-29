'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { normalizeJid, normalizeParticipantJid } = require('../src/utils/jid')

test('nomor lokal Indonesia dinormalisasi ke 62', () => {
  assert.equal(normalizeJid('0812-3456-7890'), '6281234567890@s.whatsapp.net')
  assert.equal(normalizeJid('81234567890'), '6281234567890@s.whatsapp.net')
  assert.equal(normalizeJid('+62 812 3456 7890'), '6281234567890@s.whatsapp.net')
})

test('JID penuh diterima apa adanya', () => {
  assert.equal(normalizeJid('6281234567890@s.whatsapp.net'), '6281234567890@s.whatsapp.net')
  assert.equal(normalizeJid('1234567890-1234567890@g.us', { allowGroup: true }), '1234567890-1234567890@g.us')
})

test('JID grup ditolak untuk participant', () => {
  assert.equal(normalizeParticipantJid('1234567890-1234567890@g.us'), null)
})

test('input tidak valid menghasilkan null', () => {
  assert.equal(normalizeJid(''), null)
  assert.equal(normalizeJid('abc'), null)
  assert.equal(normalizeJid('123'), null)
  assert.equal(normalizeJid(null), null)
  assert.equal(normalizeJid({ to: '6281234567890' }), null)
  assert.equal(normalizeJid('6281234567890@evil.example'), null)
})
