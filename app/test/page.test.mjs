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
    export const stop = ({ complete_func }) => { globalThis.sim.services = []; complete_func?.({ result: true }) }`,
  '@zos/app':
    "export const getPackageInfo = () => ({ version: { name: '1.2.3' } })\nexport const queryPermission = () => [2]\nexport const requestPermission = () => {}",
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

test('page shows what the service saved, and unknown when it saved nothing', async (t) => {
  let page
  globalThis.Page = (o) => (page = o)
  await import('../page/index.js')
  const open = () => {
    if (page.timer) page.onDestroy()
    page.build()
  }
  t.after(() => page.onDestroy())
  const screen = () => sim.texts.at(-1).split('\n', 1)[0]
  sim.now = new Date(2026, 0, 1, 21, 50)
  const now = sim.now.getTime()
  const status = { at: now, link: 'ok', hr: 67, sentAt: now - 60_000 }
  const save = (s) => {
    sim.store.status = s
    page.refresh()
  }

  open()
  assert.equal(screen(), 'Not started. Press Start')
  assert.equal(sim.starts, 0) // Start has not been pressed
  page.startService()
  page.refresh()
  assert.equal(sim.starts, 1)
  assert.equal(screen(), 'Connecting')

  sim.services = [] // a service that saves is alive even if it is not listed
  save(status)
  assert.equal(sim.texts.at(-1), 'Sending\nLast sent 21:49')
  assert.equal(sim.texts.at(-2), 'HR 67')
  open()
  page.startService()
  assert.equal(sim.starts, 1)

  save({ ...status, link: 'pc' })
  assert.equal(screen(), 'PC not reachable')
  save({ ...status, link: 'phone' })
  assert.equal(screen(), 'Phone not connected')
  save({ ...status, hr: null })
  assert.equal(screen(), 'Not measuring')
  assert.equal(sim.texts.at(-2), 'HR --')

  // Nothing saved for too long: not known to be stopped
  page.startedAt = 0
  save({ ...status, at: now - 10 * 60_000 })
  assert.equal(screen(), 'No reports since 21:40')
  save({ ...status, destroyed: true })
  assert.equal(screen(), 'Ended by the watch 21:50')
  save(undefined)
  assert.equal(screen(), 'No report from the watch')
  save({ ...status, at: now - 10 * 60_000 })
  open()
  assert.equal(sim.starts, 2) // restarted on opening

  // A listed service that reports nothing does not block Start
  sim.services = ['app-service/hr']
  page.startService()
  assert.equal(sim.starts, 3)

  page.stopService()
  save(status)
  sim.now = new Date(now + 500)
  page.refresh()
  assert.equal(screen(), 'Stopped. Press Start')
  open()
  assert.equal(sim.starts, 3) // no restart after Stop
})
