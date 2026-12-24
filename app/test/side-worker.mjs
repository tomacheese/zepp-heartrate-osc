// The phone side, in a worker so that its globals do not mix with the watch side
import { parentPort, workerData } from 'node:worker_threads'
import { EventEmitter } from 'node:events'
import { register } from './resolve.mjs'

register()
const socket = new EventEmitter() // the phone's peerSocket
socket.send = (buf) => parentPort.postMessage(new Uint8Array(buf))
const store = { url: workerData.url }
const listeners = []
const setItem = (key, value) => {
  const oldValue = store[key]
  store[key] = value
  if (key === 'diag' || key === 'events') parentPort.postMessage(value)
  if (key === 'state') parentPort.postMessage({ state: JSON.parse(value) })
  for (const f of listeners) f({ key, newValue: value, oldValue })
}
parentPort.on('message', (msg) => {
  if (Array.isArray(msg)) setItem(...msg)
  else socket.emit('message', msg.buffer)
})

const inbox = { on() {}, off() {}, getNextFile: () => null }
Object.assign(globalThis, {
  messaging: { peerSocket: socket },
  settings: {
    settingsStorage: {
      getItem: (key) => store[key],
      setItem,
      addListener: (_, f) => listeners.push(f),
      removeListener() {},
    },
  },
  sideService: { appInfo: { app: { appName: 'HR OSC' } }, launchReasons: {} },
  transferFile: {
    inbox,
    outbox: {},
    getInbox: () => inbox,
    getOutbox: () => ({}),
  },
  Logger: {
    getLogger: () => ({
      log() {},
      info() {},
      warn() {},
      error() {},
      debug() {},
    }),
  },
  getApp: () => ({ port2: 21 }),
})
// Zepp's fetch takes one argument: { url, method, ... }
const realFetch = fetch
globalThis.fetch = async ({ url, ...init }) => {
  const r = await realFetch(url, init)
  return { status: r.status, body: await r.text() }
}

let side
globalThis.AppSideService = (o) => (side = o)
await import('../app-side/index.js')
side.onInit()
parentPort.postMessage('ready')
