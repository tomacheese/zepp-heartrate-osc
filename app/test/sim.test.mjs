// End to end without devices: App Service -> Side Service -> HTTP to the PC relay.
// Both sides run the real ZML; only BLE and the Zepp APIs are stubbed.
// It also mimics App Service limits: only get* from @zos/app, and no getApp on the watch side.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { Worker } from 'node:worker_threads'
import { register } from './resolve.mjs'
import { EventEmitter, once } from 'node:events'

const sim = (globalThis.sim = {
  hr: 88,
  notices: [],
  store: {},
  screenOn: true,
})

const stubs = {
  '@zos/sensor': `
    export class HeartRate { getLast() {
      if (globalThis.sim.sensorError) throw new Error('sensor error')
      return globalThis.sim.hr
    }
    }
    export class Time {
      getTime() { return Date.now() + (globalThis.sim.offset ?? 0) }
      onPerMinute(f) { globalThis.sim.tick = f }
    }
    export class Wear { getStatus() { return globalThis.sim.worn ?? 1 } }
    export class Battery { getCurrent() { return 80 } }`,
  // While screenOn is set, refuse writes like a watch with its screen on
  '@zos/fs': `
    export const readFileSync = ({ path }) => (globalThis.sim.files ??= {})[path]
    export const writeFileSync = ({ path, data }) => { (globalThis.sim.files ??= {})[path] = data }`,
  '@zos/storage': `
    export class LocalStorage {
      getItem(k) { return globalThis.sim.store[k] }
      setItem(k, v) {
        if (globalThis.sim.screenOn) throw new Error('screen on')
        globalThis.sim.store[k] = v
      }
    }`,
  '@zos/utils': 'export const log = { getLogger: () => ({ log() {} }) }',
  '@zos/alarm': `
    export const REPEAT_MINUTE = 1
    export const set = (o) => { globalThis.sim.alarm = o; return 7 }
    export const getAllAlarms = () => [7]
    export const cancel = () => {}`,
  '@zos/app-service':
    'export const exit = () => (globalThis.sim.exits = (globalThis.sim.exits ?? 0) + 1)',
  '@zos/ble':
    'export const connectStatus = () => globalThis.sim.connected ?? true',
  '@zos/notification':
    'export const notify = (n) => globalThis.sim.notices.push(n.content)',
}
register(stubs)

const quiet = { log() {}, info() {}, warn() {}, error() {}, debug() {} }
// On real devices the phone platform handles the 16-byte header and answers the shake
let phone
let toWatch
function frame(type, payload) {
  const head = Buffer.alloc(16)
  head.writeUInt8(1, 0)
  head.writeUInt8(1, 1)
  head.writeUInt16LE(type, 2)
  head.writeUInt16LE(20, 4) // watch port
  head.writeUInt16LE(21, 6) // phone port
  head.writeUInt32LE(1_000_872, 8)
  const buf = new Uint8Array(Buffer.concat([head, payload])).buffer
  setImmediate(() => toWatch(0, buf, buf.byteLength))
}
function fromWatch(buf, size) {
  const msg = Buffer.from(new Uint8Array(buf.slice(0, size)))
  const type = msg.readUInt16LE(2)
  if (sim.dropShake && type === 1) return
  if (type === 1) frame(1, msg.subarray(16)) // shake
  if (type === 4) phone.postMessage(new Uint8Array(msg.subarray(16)))
}
// ZML resolves @zos/* through this table, not through the loader hooks above
const zos = {
  '@zos/app': { getPackageInfo: () => ({ appId: 1_000_872 }) },
  '@zos/ble': {
    createConnect: (cb) => (toWatch = cb),
    disConnect() {},
    connectStatus: () => true,
    addListener() {},
    send: (buf, size) => {
      setImmediate(fromWatch, buf, size)
      return true
    },
  },
  '@zos/utils': {
    log: { getLogger: () => quiet },
    EventBus: class {
      e = new EventEmitter()
      on(k, f) {
        this.e.on(k, f)
      }
      off(k, f) {
        f ? this.e.off(k, f) : this.e.removeAllListeners(k)
      }
      emit(k, ...a) {
        this.e.emit(k, ...a)
      }
    },
    px: (v) => v,
  },
  // Assume the worst case: timers never fire in an App Service
  '@zos/timer': { setTimeout: () => undefined, clearTimeout() {} },
}
globalThis.__$$R$$__ = (name) => zos[name] ?? {}
globalThis.Logger = { getLogger: () => quiet }

test('heart rate reaches the relay', { timeout: 10_000 }, async (t) => {
  // Stands in for the PC relay, which has its own tests
  const received = []
  const sources = []
  const checks = []
  const relay = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      const { pathname, search } = new URL(req.url, 'http://relay')
      if (pathname === '/hr') received.push(JSON.parse(body).hr)
      if (req.url === '/hr') sources.push(JSON.parse(body))
      if (pathname === '/health' && search) checks.push(search)
      res.statusCode = ['/hr', '/health'].includes(pathname) ? 200 : 404
      res.end(JSON.stringify({ vrchat: sim.vrchat }))
    })
  })
  relay.listen(0, '127.0.0.1')
  await once(relay, 'listening')
  t.after(() => relay.close())
  const url = `http://127.0.0.1:${relay.address().port}/hr`

  phone = new Worker(new URL('side-worker.mjs', import.meta.url), {
    workerData: { url },
  })
  t.after(() => phone.terminate())
  await once(phone, 'message') // 'ready'
  const diag = []
  let state = {}
  phone.on('message', (msg) => {
    if (typeof msg === 'string') diag.unshift(msg)
    else if (msg.state) state = msg.state
    else frame(4, Buffer.from(msg))
  })

  let service
  globalThis.AppService = (o) => (service = o)
  await import('../app-service/hr.js')
  t.after(() => service.onDestroy())

  const until = async (cond) => {
    while (!cond()) await new Promise((r) => setTimeout(r, 10))
  }

  // connection test without the watch
  phone.postMessage(['ping', '1'])
  await until(() => state.test?.error === '')
  assert.deepEqual(diag, [])

  // A lost first shake is resent after counting unanswered sends
  sim.dropShake = true
  const settle = () => new Promise((r) => setTimeout(r, 50)) // wait for the fake BLE to deliver
  service.onInit('button')
  // A fresh watch does not know the debug switch yet, and records until the phone answers
  assert.match(service.unsent[0][1], / service started v0\.0\.0 by button, /)
  await settle()
  sim.tick()
  await settle()
  sim.tick()
  await settle()
  assert.equal(service.link, 'phone')
  assert.deepEqual(sim.notices, []) // sending is not announced
  assert.deepEqual(received, [])
  sim.dropShake = false
  sim.tick()
  sim.tick()
  sim.tick()
  await until(() => service.pending === 0)
  assert.ok(received.length > 0 && received.every((hr) => hr === 88))
  assert.deepEqual(diag, [])
  assert.equal(state.measuring, true)
  assert.equal(sources.at(-1).run, service.startedAt)
  assert.equal(sources.at(-1).missed, 0)
  assert.equal(sources.at(-1).battery, 80)
  assert.deepEqual(service.unsent, []) // debug mode is off
  assert.equal(service.recording, false)

  // Without a current reading nothing is sent, the phone is told, and the service keeps running
  for (const lose of [
    () => (sim.worn = 0),
    () => (sim.offset = 11 * 60_000), // the value has not changed for too long
  ]) {
    lose()
    const sent = received.length
    sim.tick()
    await until(() => state.measuring === false && service.pending === 0)
    assert.equal(received.length, sent)
    assert.equal(service.link, 'ok') // the PC is still checked
    // Nothing new to say: the next minute is not sent
    if ((service.n + 1) % 10 !== 0) {
      sim.tick()
      assert.equal(service.pending, 0)
    }
    sim.worn = 1
    sim.offset = 0
    sim.hr = 89
    sim.tick()
    await until(() => state.measuring === true && service.pending === 0)
  }
  assert.ok(sim.notices.includes('no valid HR'))
  assert.ok(
    checks[0].startsWith(
      `?run=${service.startedAt}&missed=0&battery=80&diag=n%3D`
    )
  )

  // A send that fails is shown on the phone, without a notification on the watch
  phone.postMessage(['url', url + '-wrong'])
  sim.hr = 90
  sim.tick()
  await until(() => state.send.error === 'HTTP 404' && service.pending === 0)
  assert.ok(!received.includes(90))

  // When the PC is unreachable, the reason carries the elapsed seconds
  phone.postMessage(['url', 'http://127.0.0.1:1/hr'])
  sim.tick()
  await until(() => /.+ \(\d+\.\ds\)$/.test(state.send.error))

  sim.screenOn = false
  phone.postMessage(['url', url])
  toWatch(0, new ArrayBuffer(3), 3) // broken frame
  assert.match(sim.notices.at(-1), /^receive error:/)
  sim.hr = 70
  sim.tick()
  await until(() => received.includes(70) && service.link === 'ok')

  // state shown at the top of the settings page
  assert.equal(state.hr, 70)
  assert.equal(state.send.error, '')
  assert.equal(state.test.error, '')

  // Debug mode, switched on from the phone, reaches the watch with the next reply
  assert.deepEqual(diag, [])
  phone.postMessage(['debug', 'on'])
  sim.tick()
  // Each tick waits for its reply: a late one would answer the next tick
  await until(
    () => diag.some((d) => d.includes('POST OK')) && service.pending === 0
  )
  assert.ok(
    diag.some((d) =>
      / received hr=70 \(run [\d:]{8} by button, minute\)$/.test(d)
    )
  )
  // The raw sensor values are recorded from the next run on
  sim.tick()
  await until(
    () =>
      diag.some((d) => d.includes('last=70 worn=true')) && service.pending === 0
  )
  sim.tick()
  await until(() => service.pending === 0 && service.step === 'replied')

  // Without VRChat the service keeps running and asks only every 10th minute
  const ask = async () => {
    sim.tick()
    await until(() => service.pending === 0)
  }
  sim.vrchat = false
  service.by = 'alarm'
  await ask()
  assert.equal(service.idle, true)
  const posted = received.length
  while ((service.n + 1) % 10 !== 0) await ask()
  assert.equal(received.length, posted)
  assert.equal(JSON.parse(sim.files['heard.json']).idle, true)
  sim.vrchat = true
  await ask() // the 10th minute
  assert.equal(service.idle, false)
  assert.equal(sim.exits, undefined)
  // The alarm is moved ahead while the service runs
  assert.equal(sim.alarm.delay, 3 * 60)

  // Nothing is sent while the phone is disconnected
  sim.connected = false
  const before = received.length
  sim.tick()
  assert.equal(service.pending, 0)
  assert.equal(service.link, 'phone')
  assert.equal(received.length, before)
  sim.connected = true
  await ask()

  // A stop is recorded on the phone, and the next start reports how the previous run ended
  service.onDestroy()
  service.onDestroy() // the same run ending twice is recorded once
  // Without a Stop press the end is not put down to Stop
  await until(() =>
    diag.some((d) =>
      / watch service destroyed by the watch \(run of [\d:]{8}, no Stop press found\)$/m.test(
        d
      )
    )
  )
  assert.equal(state.ended.byStop, false)
  assert.equal(sim.store.status.destroyed, true)
  await until(() => state.ended?.run === state.run)
  service.onInit()
  await until(() =>
    diag.some(
      (d) =>
        d.includes('watch restarted: last') &&
        d.includes('step=replied onDestroy')
    )
  )

  // An end right after a Stop press is put down to Stop
  sim.store.stopPressed = Date.now()
  service.onDestroy()
  await until(() =>
    diag.some((d) =>
      / destroyed by Stop \(run of [\d:]{8}, last Stop press [\d:]{8}\)$/m.test(
        d
      )
    )
  )

  // Stop on the settings page reaches the running service with the next reply
  delete sim.store.stopPressed
  service.onInit('button')
  phone.postMessage(['stop', String(Date.now() + 60_000)])
  await until(() => service.pending === 0)
  assert.equal(sim.exits, 1)
  assert.ok(sim.store.stopPressed)
})
