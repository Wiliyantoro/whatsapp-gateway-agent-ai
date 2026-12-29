'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { parseOwnerJids, isOwnerJid, trustFields } = require('../src/utils/trust')

test('WA_OWNER_NUMBERS dinormalisasi ke JID', () => {
  const owners = parseOwnerJids('081234567890, +62 813-0000-1111, bukan-nomor')
  assert.deepEqual(
    [...owners].sort(),
    ['6281234567890@s.whatsapp.net', '6281300001111@s.whatsapp.net']
  )
})

test('pemilik dikenali dari JID nomor maupun JID alternatif LID', () => {
  const owners = parseOwnerJids('081234567890')
  assert.equal(isOwnerJid('6281234567890@s.whatsapp.net', owners), true)
  // Pengirim era LID: JID utama @lid, nomor ada di JID alternatif.
  assert.equal(isOwnerJid(['123456789012345@lid', '6281234567890@s.whatsapp.net'], owners), true)
  assert.equal(isOwnerJid('6289999999999@s.whatsapp.net', owners), false)
  assert.equal(isOwnerJid('123456789012345@lid', owners), false)
})

test('tanpa daftar pemilik, tidak ada yang boleh memberi perintah', () => {
  const owners = parseOwnerJids('')
  assert.deepEqual(trustFields('6281234567890@s.whatsapp.net', owners), {
    untrusted_content: true,
    is_owner: false,
    command_allowed: false,
  })
})

test('isi pesan selalu ditandai tidak tepercaya, termasuk dari pemilik', () => {
  const owners = parseOwnerJids('081234567890')
  assert.deepEqual(trustFields('6281234567890@s.whatsapp.net', owners), {
    untrusted_content: true,
    is_owner: true,
    command_allowed: true,
  })
})
