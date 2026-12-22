// Checks when the page restarts the service (Zepp APIs are stubbed)
import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from './resolve.mjs'

const sim = (globalThis.sim = {
  store: {},
  services: [],
  starts: 0,
  texts: [],
  today: [],
  now: new Date(),
})
register({
  '@zos/ui': `
    export const widget = {}, align = {}, text_style = {}, prop = { TEXT: 'text' }
    export const createWidget = () => ({ setProperty: (_, v) => globalThis.sim.texts.push(v) })
    export const showToast = () => {}`,
  '@zos/app-service': `
    export const getAllAppServices = () => globalThis.sim.services
    export const start = ({ file }) => { globalThis.sim.starts++; globalThis.sim.services = [file]; return 0 }
    export const stop = () => { globalThis.sim.services = [] }`,
  '@zos/app':
    'export const queryPermission = () => [2]\nexport const requestPermission = () => {}',
  '@zos/storage': `
    export class LocalStorage {
      getItem(k) { return globalThis.sim.store[k] }
      setItem(k, v) { globalThis.sim.store[k] = v }
    }`,
  '@zos/sensor': `
    export class HeartRate {
      getLast() { return 87 }
      getToday() { return globalThis.sim.today }
    }
    export class Time {
      getTime() { return globalThis.sim.now.getTime() }
      getHours() { return globalThis.sim.now.getHours() }
      getMinutes() { return globalThis.sim.now.getMinutes() }
    }`,
  '@zos/device':
    'export const getDeviceInfo = () => ({ width: 390, height: 450 })',
})

test('page restarts the service only while it is wanted', async (t) => {
  let page
  globalThis.Page = (o) => (page = o)
  await import('../page/index.js')
  const open = () => {
    if (page.timer) page.onDestroy()
    page.build()
  }
  t.after(() => page.onDestroy())

  open()
  assert.equal(sim.starts, 0) // Start has not been pressed
  page.startService()
  assert.equal(sim.starts, 1)
  page.startService()
  assert.equal(sim.starts, 1) // no second start while running

  const screen = () => sim.texts.at(-1)
  sim.now = new Date(2026, 0, 1, 21, 50)
  sim.today = []
  sim.today[21 * 60 + 49] = 67
  sim.services = [] // stopped by the system
  const status = { at: sim.now.getTime(), step: 'calling', link: 'ok' }
  sim.store.status = status
  open()
  assert.equal(sim.starts, 2)
  assert.equal(screen(), 'Sending') // no debug details by default
  assert.equal(sim.texts.at(-2), 'HR 67')

  for (const [link, expected] of [
    ['phone', 'Phone not connected'],
    ['pc', 'PC not reachable'],
  ]) {
    sim.store.status = { ...status, link }
    page.refresh()
    assert.equal(screen(), expected)
  }

  sim.store.status = status
  sim.now = new Date(2026, 0, 1, 21, 53) // the measurement is now 4 minutes old
  page.refresh()
  assert.equal(screen(), 'Not measuring')
  assert.equal(sim.texts.at(-2), 'HR --')

  sim.store.debug = true
  page.refresh()
  // Debug mode shows what the sensor returns, unprocessed
  assert.equal(
    screen(),
    'Not measuring\nlast=87 now=1313\nlen=1310 nonzero=1309:67\ntail=[null,null,null,null,67]\n21:50 calling\n'
  )

  page.stopService()
  open()
  assert.equal(sim.starts, 2) // no restart after Stop
  assert.match(screen(), /^Stopped/)
})
