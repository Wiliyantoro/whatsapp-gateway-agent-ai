'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { generateApiKey, hashApiKey } = require('../src/utils/api-key')

test('api key acak dan hash-nya deterministik', () => {
  const a = generateApiKey()
  const b = generateApiKey()
  assert.notEqual(a, b)
  assert.match(a, /^wg_[0-9a-f]+$/)
  assert.equal(hashApiKey(a), hashApiKey(a))
  assert.notEqual(hashApiKey(a), a)
  assert.match(hashApiKey(a), /^[0-9a-f]{64}$/)
})
