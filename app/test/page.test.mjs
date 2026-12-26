// Checks when the page restarts the service (Zepp APIs are stubbed)
import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from './resolve.mjs'

const sim = (globalThis.sim = {
  store: {},
  files: {},
  services: [],
  starts: 0,
  texts: [],
  hr: 67,
  worn: 1,
  now: new Date(),
})
register({
  '@zos/alarm': `
    export const REPEAT_MINUTE = 1
    export const set = (o) => { globalThis.sim.alarms = [o]; return 7 }
    export const getAllAlarms = () => (globalThis.sim.alarms ?? []).map(() => 7)
    export const cancel = () => { globalThis.sim.alarms = [] }`,
  '@zos/fs': `
    export const readFileSync = ({ path }) => globalThis.sim.files[path]
    export const writeFileSync = ({ path, data }) => { globalThis.sim.files[path] = data }`,
  '@zos/router':
    'export const exit = () => globalThis.sim.exit()\nexport const push = () => {}',
  '@zos/ui': `
    export const widget = {}, align = {}, text_style = {}, prop = { TEXT: 'text' }
    export const createWidget = () => ({ setProperty: (_, v) => globalThis.sim.texts.push(v) })
    export const showToast = () => {}`,
  '@zos/app-service': `
    export const getAllAppServices = () => globalThis.sim.services
    export const start = ({ file, complete_func }) => { globalThis.sim.starts++; globalThis.sim.services = [file]; complete_func({ result: true }); return 0 }
    export const stop = ({ complete_func }) => {
      if (globalThis.sim.stopError) return globalThis.sim.stopError
      globalThis.sim.services = []; complete_func?.({ result: true }); return 0 }`,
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
  '@zos/utils': 'export const log = { getLogger: () => ({ log() {} }) }',
  '@zos/device':
    'export const getDeviceInfo = () => ({ width: 390, height: 450 })',
})

test('the screen follows what the service recorded, not the OS service list', async (t) => {
  let page
  globalThis.Page = (o) => (page = o)
  await import('../page/index.js')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const open = () => {
    if (page.timer) page.onDestroy()
    page.build()
    t.mock.timers.tick(500) // the start work follows the drawing
  }
  t.after(() => page.onDestroy())
  const screen = () => sim.texts.at(-1).split('\n', 1)[0]
  const now = new Date(2026, 0, 1, 21, 50).getTime()
  const at = (ms) => (sim.now = new Date(now + ms))
  const heard = (value) => {
    sim.files['heard.json'] = JSON.stringify(value)
    page.refresh()
  }
  const sending = { at: now, reply: now, link: 'ok', sentAt: now, hr: 67 }

  at(0)
  open()
  assert.equal(screen(), 'Stopped. Press Start')
  page.startService('button')
  page.refresh()
  assert.equal(sim.starts, 1)
  assert.equal(sim.alarms[0].repeat_period, 1)
  assert.equal(screen(), 'Started 21:50') // nothing can be recorded while the screen is on

  sim.services = [] // the OS list is wrong for a service that sends
  heard(sending)
  assert.equal(sim.texts.at(-1), 'Sending\nLast sent 21:50')
  open()
  assert.equal(sim.starts, 1)
  assert.equal(screen(), 'Sending')
  heard({ ...sending, link: 'pc' })
  assert.equal(screen(), 'PC not reachable')
  heard({ ...sending, link: 'phone' })
  assert.equal(screen(), 'Phone not connected')
  heard({ ...sending, hr: null })
  assert.equal(screen(), 'Not measuring')

  sim.services = ['app-service/hr'] // listed, but silent
  at(4 * 60_000)
  heard(sending)
  assert.equal(screen(), 'Not sending since 21:50')
  open()
  assert.equal(sim.starts, 1) // opening starts nothing, also for a silent service
  assert.equal(screen(), 'Not sending since 21:50')
  page.startService('button')
  page.refresh()
  assert.equal(sim.starts, 2)
  assert.equal(screen(), 'Started 21:54') // the older record is from before this start

  heard({ ...sending, at: sim.now.getTime(), idle: true })
  assert.equal(screen(), 'Waiting for VRChat')

  // The watchdog's record is for debug mode, and may lack its count
  sim.files['watchdog.json'] = JSON.stringify({ restart: now, result: 'ok' })
  page.refresh()
  assert.doesNotMatch(sim.texts.at(-1), /Alarm|Restart/)
  sim.store.debug = true
  page.refresh()
  assert.doesNotMatch(sim.texts.at(-1), /Alarm|undefined/)
  assert.match(sim.texts.at(-1), /Restart 21:50 ok/)
  sim.store.debug = false

  page.stopService()
  heard({ ...sending, at: sim.now.getTime() })
  assert.equal(screen(), 'Stopped. Press Start')
  open()
  assert.equal(sim.starts, 2) // no restart after Stop
})

test('the alarm-woken check opens a page only when the service is gone, and the page starts it', async (t) => {
  let watchdog
  let wake
  let exits = 0
  globalThis.AppService = (o) => (watchdog = o)
  globalThis.sim.exit = () => exits++
  globalThis.Page = (o) => (wake = o)
  await import('../app-service/watchdog.js')
  await import('../page/wake.js')
  sim.store = {}
  sim.files = {}
  sim.starts = 0
  sim.alarms = []
  sim.services = ['app-service/hr']
  watchdog.onInit()
  assert.deepEqual(sim.alarms, [])
  sim.services = []
  watchdog.onInit()
  assert.deepEqual(sim.alarms, [{ url: 'page/wake', delay: 120 }])
  assert.equal(sim.starts, 0)
  // Without VRChat the service ends itself: looked at again 10 minutes later, not every minute
  const idleSince = (ms) => {
    sim.files = {
      'heard.json': JSON.stringify({
        at: sim.now.getTime() - ms,
        idle: true,
      }),
    }
    sim.alarms = []
    watchdog.onInit()
    return sim.alarms
  }
  assert.deepEqual(idleSince(9 * 60_000), [])
  assert.deepEqual(idleSince(10 * 60_000), [{ url: 'page/wake', delay: 5 }])
  sim.files = {}
  sim.alarms = []
  watchdog.onInit()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  wake.build()
  assert.equal(sim.starts, 1)
  assert.equal(JSON.parse(sim.files['watchdog.json']).result, 'ok')
  t.mock.timers.tick(2000)
  assert.equal(exits, 1)

  // A service that is listed but silent is stopped and started, also when the stop is refused
  for (const [stopError, starts] of [
    [0, 2],
    [1, 3],
  ]) {
    sim.stopError = stopError
    sim.files = {
      'heard.json': JSON.stringify({ at: sim.now.getTime() - 10 * 60_000 }),
    }
    sim.services = ['app-service/hr']
    wake.build()
    assert.equal(sim.starts, starts)
    assert.ok(JSON.parse(sim.files['watchdog.json']).wakeStop)
  }
})
