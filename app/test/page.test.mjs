// Checks when the page restarts the service (Zepp APIs are stubbed)
import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from './resolve.mjs'

const sim = (globalThis.sim = {
  store: {},
  services: [],
  starts: 0,
  texts: [],
  hr: 67,
  worn: 1,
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
    export class HeartRate { getLast() { return globalThis.sim.hr } }
    export class Wear { getStatus() { return globalThis.sim.worn } }
    export class Time { getTime() { return globalThis.sim.now.getTime() } }`,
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
  sim.services = [] // stopped by the system
  const status = {
    at: sim.now.getTime(),
    step: 'calling',
    link: 'ok',
    hr: 67,
  }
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

  sim.store.status = { ...status, at: status.at - 10 * 60_000 }
  page.refresh()
  assert.equal(screen(), 'Connecting') // just started, the status is old
  page.startedAt = 0
  page.refresh()
  assert.equal(screen(), 'No update yet')

  sim.worn = 0
  sim.store.status = status
  page.refresh()
  assert.equal(screen(), 'Not measuring')
  assert.equal(sim.texts.at(-2), 'HR --')

  sim.worn = 1
  sim.store.status = { ...status, hr: null } // unchanged for too long
  page.refresh()
  assert.equal(screen(), 'Not measuring')

  sim.store.debug = true
  page.refresh()
  assert.equal(screen(), 'Not measuring\nlast=67 worn=true\n21:50 calling\n')

  // Not measuring never stops the service; only the watch or the user does
  assert.equal(sim.services.length, 1)
  sim.services = []
  page.refresh()
  assert.match(screen(), /^Stopped by the watch/)

  page.stopService()
  open()
  assert.equal(sim.starts, 2) // no restart after Stop
  assert.match(screen(), /^Stopped\n/)
})
