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
  phone: null,
})
register({
  '@zeppos/zml/3.0/module/messaging/plugin/app': `
    export const appPlugin = () => ({ onCreate() { this.messaging = { request: async () => {
      if (!globalThis.sim.phone) throw new Error('timeout')
      return globalThis.sim.phone
    } } } })`,
  '@zos/ui': `
    export const widget = {}, align = {}, text_style = {}, prop = { TEXT: 'text' }
    export const createWidget = () => ({ setProperty: (_, v) => globalThis.sim.texts.push(v) })
    export const showToast = () => {}`,
  '@zos/app-service': `
    export const getAllAppServices = () => globalThis.sim.services
    export const start = ({ file }) => { globalThis.sim.starts++; globalThis.sim.services = [file]; return 0 }
    export const stop = () => { globalThis.sim.services = [] }`,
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

const heard = {
  heard: 1000,
  sent: 1000,
  stopped: false,
  measuring: true,
  error: '',
}

test('page shows what the phone heard from the service', async (t) => {
  let page
  globalThis.Page = (o) => (page = o)
  await import('../page/index.js')
  const settle = () => new Promise((r) => setImmediate(r))
  const open = async () => {
    if (page.timer) page.onDestroy()
    page.build()
    await settle()
  }
  const ask = async (phone) => {
    sim.phone = phone
    page.ask()
    await settle()
  }
  t.after(() => page.onDestroy())
  const screen = () => sim.texts.at(-1).split('\n', 1)[0]
  sim.now = new Date(2026, 0, 1, 21, 50)

  await open()
  assert.equal(screen(), 'Phone not connected')
  assert.equal(sim.starts, 0) // Start has not been pressed
  await ask({ ...heard, heard: null, sent: null })
  assert.equal(screen(), 'Stopped')
  page.startService()
  page.refresh()
  assert.equal(sim.starts, 1)
  assert.equal(screen(), 'Connecting')

  // The phone is the source: the watch's saved status and service list are not needed
  sim.services = []
  sim.store.status = { at: 0, destroyed: true }
  await ask(heard)
  assert.equal(sim.texts.at(-1), 'Sending\nLast sent 21:49')
  assert.equal(sim.texts.at(-2), 'HR 67')
  await open() // reopening does not restart a service the phone still hears from
  page.startService()
  assert.equal(sim.starts, 1)

  await ask({ ...heard, error: 'HTTP 404' })
  assert.equal(screen(), 'PC not reachable')
  await ask({ ...heard, measuring: false })
  assert.equal(screen(), 'Not measuring')
  assert.equal(sim.texts.at(-2), 'HR --')
  sim.worn = 0
  await ask(heard)
  assert.equal(screen(), 'Not measuring')
  sim.worn = 1

  // Silent for too long: not known to be stopped
  page.startedAt = 0
  await ask({ ...heard, heard: 10 * 60_000 })
  assert.equal(screen(), 'No report from the watch')
  await ask({ ...heard, stopped: true })
  assert.equal(screen(), 'Stopped by the watch. Press Start')
  await ask('unknown method')
  assert.equal(screen(), 'Phone not connected')
  await ask({ ...heard, heard: 10 * 60_000 })
  await open()
  assert.equal(sim.starts, 2) // restarted on opening

  page.stopService()
  await ask(heard) // heard before Stop was pressed
  sim.now = new Date(sim.now.getTime() + 500)
  page.refresh()
  assert.equal(screen(), 'Stopped')
  await open()
  assert.equal(sim.starts, 2) // no restart after Stop
  await ask({ ...heard, stopped: true })
  assert.equal(screen(), 'Stopped')
})
