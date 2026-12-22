import test from 'node:test'
import assert from 'node:assert/strict'
import { describeLastRun, isValidHr, latestReading } from './hr.js'

test('isValidHr', () => {
  for (const hr of [1, 72, 254]) assert.equal(isValidHr(hr), true, String(hr))
  for (const hr of [0, 255, -1, 72.5, undefined, null, '72'])
    assert.equal(isValidHr(hr), false, String(hr))
})

test('describeLastRun', () => {
  assert.equal(describeLastRun(undefined), '')
  const at = new Date(2026, 0, 1, 21, 50).getTime()
  assert.equal(
    describeLastRun({ at, step: 'calling' }),
    'last 21:50 step=calling no onDestroy'
  )
  assert.equal(
    describeLastRun({ at, step: 'called', destroyed: true }),
    'last 21:50 step=called onDestroy'
  )
})

test('latestReading ignores old and missing measurements', () => {
  const today = [60, 70, 0, 0, 255]
  assert.deepEqual(latestReading(today, 4), { hr: 70, age: 3 })
  assert.equal(latestReading(today, 5), null) // 4 minutes old
  assert.equal(latestReading([], 0), null)
})
