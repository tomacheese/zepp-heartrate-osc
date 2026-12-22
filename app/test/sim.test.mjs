// End to end without devices: App Service -> Side Service -> relay -> OSC.
// Both sides run the real ZML; only BLE and the Zepp APIs are stubbed.
// It also mimics App Service limits: only get* from @zos/app, and no getApp on the watch side.
import test from 'node:test'
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import { Worker } from 'node:worker_threads'
import { register } from './resolve.mjs'
import { spawn } from 'node:child_process'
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
    } }
    export class Time { getTime() { return Date.now() } onPerMinute(f) { globalThis.sim.tick = f } }`,
  // While screenOn is set, refuse writes like a watch with its screen on
  '@zos/storage': `
    export class LocalStorage {
      getItem(k) { return globalThis.sim.store[k] }
      setItem(k, v) {
        if (globalThis.sim.screenOn) throw new Error('screen on')
        globalThis.sim.store[k] = v
      }
    }`,
  '@zos/utils': 'export const log = { getLogger: () => ({ log() {} }) }',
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

test('heart rate reaches OSC', { timeout: 10_000 }, async (t) => {
  const udp = dgram.createSocket('udp4')
  udp.bind(0, '127.0.0.1')
  await once(udp, 'listening')
  t.after(() => udp.close())
  const packets = []
  udp.on('message', (m) => packets.push(m.readInt32BE(m.length - 4)))

  const relay = spawn(
    process.execPath,
    [new URL('../../relay/relay.js', import.meta.url).pathname],
    {
      env: {
        ...process.env,
        PORT: '0',
        OSC_HOST: '127.0.0.1',
        OSC_PORT: String(udp.address().port),
      },
    }
  )
  t.after(() => relay.kill())
  const [line] = await once(relay.stdout, 'data')
  const url = `http://127.0.0.1:${/listening on :(\d+)/.exec(String(line))[1]}/hr`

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
  const notice = (text) => until(() => sim.notices.at(-1) === text)

  // connection test without the watch
  phone.postMessage(['ping', '1'])
  await until(() => diag[0]?.includes('/health" OK'))

  // A lost first shake is resent after counting unanswered sends
  sim.dropShake = true
  const settle = () => new Promise((r) => setTimeout(r, 50)) // wait for the fake BLE to deliver
  service.onInit()
  await settle()
  sim.tick()
  await settle()
  sim.tick()
  await settle()
  assert.deepEqual(sim.notices, ['sending', 'no reply from phone'])
  assert.deepEqual(packets, [])
  sim.dropShake = false
  sim.tick()
  sim.tick()
  sim.tick()
  await notice('sent OK')
  assert.ok(packets.length > 0 && packets.every((hr) => hr === 88))
  assert.ok(diag[0].includes('POST') || diag[0].includes('received hr=88'))

  sim.hr = 255
  sim.tick()
  assert.equal(sim.notices.at(-1), 'no valid HR')

  phone.postMessage(['url', url + '-wrong'])
  sim.hr = 90
  sim.tick()
  await notice('phone NG: HTTP 404')
  assert.ok(!packets.includes(90))

  // When the PC is unreachable, the reason carries the elapsed seconds
  phone.postMessage(['url', 'http://127.0.0.1:1/hr'])
  sim.tick()
  await until(() => /^phone NG: .+ \(\d+\.\ds\)$/.test(sim.notices.at(-1)))

  // The next run happens even after an exception
  sim.screenOn = false
  phone.postMessage(['url', url])
  sim.sensorError = true
  sim.tick()
  assert.equal(sim.notices.at(-1), 'tick error: sensor error')
  sim.sensorError = false
  toWatch(0, new ArrayBuffer(3), 3) // broken frame
  assert.match(sim.notices.at(-1), /^receive error:/)
  sim.hr = 70
  sim.tick()
  await until(() => packets.includes(70) && sim.store.status.step === 'replied')

  // state shown at the top of the settings page
  assert.equal(state.hr, 70)
  assert.equal(state.send.error, '')
  assert.equal(state.test.error, '')

  // A stop is recorded on the phone, and the next start reports how the previous run ended
  service.onDestroy()
  await until(() => diag.some((d) => d.includes('watch service destroyed')))
  assert.equal(sim.store.status.destroyed, true)
  service.onInit()
  await until(() =>
    diag.some(
      (d) =>
        d.includes('watch restarted: last') &&
        d.includes('step=replied onDestroy')
    )
  )
})
