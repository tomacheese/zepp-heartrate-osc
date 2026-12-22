import test from 'node:test'
import assert from 'node:assert/strict'
import { isValidHr } from './hr.js'

test('isValidHr', () => {
  for (const hr of [1, 72, 254]) assert.equal(isValidHr(hr), true, String(hr))
  for (const hr of [0, 255, -1, 72.5, undefined, null, '72'])
    assert.equal(isValidHr(hr), false, String(hr))
})
