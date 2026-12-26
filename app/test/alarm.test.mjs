// The alarm test stays apart from Start and Stop (Zepp APIs are stubbed)
import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from './resolve.mjs'

const sim = (globalThis.sim = { files: {}, alarms: new Map(), next: 1 })
register({
  '@zos/alarm': `
    export const REPEAT_MINUTE = 1
    export const set = (o) => { const id = globalThis.sim.next++; globalThis.sim.alarms.set(id, o); return id }
    export const getAllAlarms = () => [...globalThis.sim.alarms.keys()]
    export const cancel = (id) => { globalThis.sim.alarms.delete(id) }`,
  '@zos/fs': `
    export const readFileSync = ({ path }) => globalThis.sim.files[path]
    export const writeFileSync = ({ path, data }) => { globalThis.sim.files[path] = data }`,
  '@zos/sensor': 'export class Time { getTime() { return Date.now() } }',
})

test('test alarms are recorded and are not the alarms of Start and Stop', async () => {
  const { startTest, fired } = await import('../shared/alarm-test.js')
  const { cancelAlarms, ownAlarms, setAlarm } =
    await import('../shared/alarm.js')
  const { pendingEvents, markSent } = await import('../shared/events.js')
  const at = new Date(2026, 0, 1, 12, 0).getTime()

  startTest(at)
  assert.equal(sim.alarms.size, 3)
  assert.deepEqual(ownAlarms(), [])
  setAlarm(1)
  cancelAlarms()
  assert.equal(sim.alarms.size, 3)

  assert.equal(
    fired('once', at + 121_000),
    'alarmtest kind=once n=1 due=120200 at=120201'
  )
  assert.equal(
    fired('fired', at + 300_000),
    'alarmtest kind=page n=1 due=120500 at=120500'
  )
  for (let n = 1; n <= 9; n++) fired('repeat', at + n * 60_000)
  assert.equal(sim.alarms.size, 3)
  assert.equal(
    fired('repeat', at + 600_000),
    'alarmtest kind=repeat n=10 due=121000 at=121000'
  )
  assert.equal(sim.alarms.size, 2) // the repeating one ends after 10

  const events = pendingEvents()
  assert.match(
    events[0].text,
    /^alarmtest set once=1 page=2 repeat=3 at=120000$/
  )
  assert.equal(events.length, 13)
  markSent(events.at(-1).at)
  assert.deepEqual(pendingEvents(), [])
})
