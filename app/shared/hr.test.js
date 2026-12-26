import test from 'node:test'
import assert from 'node:assert/strict'
import {
  describeLastRun,
  describeStopPress,
  isValidHr,
  readSensor,
} from './hr.js'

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

test('readSensor drops readings that are not current', () => {
  const heart = (hr) => ({ getLast: () => hr })
  const worn = { getStatus: () => 1 }
  const minute = 60_000
  const first = readSensor(heart(70), worn, null, 0)
  assert.equal(first.hr, 70)
  // unchanged for too long
  assert.equal(readSensor(heart(70), worn, first.seen, 10 * minute).hr, 70)
  assert.equal(readSensor(heart(70), worn, first.seen, 11 * minute).hr, null)
  assert.equal(readSensor(heart(71), worn, first.seen, 11 * minute).hr, 71)
  // a new measurement with the same value is current
  const measured = (today) => ({ getLast: () => 70, getToday: () => today })
  const first70 = readSensor(measured([70]), worn, null, 0)
  // the baseline is read half way to the limit
  const old = readSensor(measured([70]), worn, first70.seen, 5 * minute)
  assert.equal(readSensor(measured([70]), worn, old.seen, 11 * minute).hr, null)
  assert.equal(
    readSensor(measured([70, 70]), worn, old.seen, 11 * minute).hr,
    70
  )
  // not worn, not measured, or no wear sensor
  assert.equal(readSensor(heart(70), { getStatus: () => 0 }, null, 0).hr, null)
  assert.equal(readSensor(heart(0), worn, null, 0).hr, null)
  assert.equal(readSensor(heart(70), undefined, null, 0).hr, 70)
})

test('describeStopPress', () => {
  const at = new Date(2026, 0, 1, 4, 22, 3).getTime()
  assert.equal(describeStopPress(at), 'last Stop press 04:22:03')
  assert.equal(describeStopPress(undefined), 'no Stop press found')
})

test('getToday is read only for a value that stays the same', () => {
  let reads = 0
  const worn = { getStatus: () => 1 }
  const sensor = (hr, today = [hr]) => ({
    getLast: () => hr,
    getToday: () => {
      reads++
      return today
    },
  })
  let seen
  const at = (minute, s) => {
    const r = readSensor(s, worn, seen, minute * 60_000)
    seen = r.seen
    return r.hr
  }
  for (let m = 0; m < 5; m++) assert.equal(at(m, sensor(70 + m)), 70 + m)
  assert.equal(reads, 0)
  for (let m = 5; m <= 14; m++) assert.equal(at(m, sensor(74)), 74)
  assert.equal(reads, 1) // the baseline
  assert.equal(at(15, sensor(74)), null) // no new measurement since
  assert.equal(at(16, sensor(74, [74, 74])), 74) // the same value, measured again
  assert.equal(at(17, sensor(74, [74, 74])), 74)
  assert.equal(reads, 3)
})
