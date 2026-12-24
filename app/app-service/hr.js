import { appPlugin } from '@zeppos/zml/3.0/module/messaging/plugin/app'
import { getAllAlarms } from '@zos/alarm'
import { exit } from '@zos/app-service'
import { notify } from '@zos/notification'
import { Battery, HeartRate, Time, Wear } from '@zos/sensor'
import { LocalStorage } from '@zos/storage'
import { log } from '@zos/utils'
import {
  DEBUG_KEY,
  describeLastRun,
  describeStopPress,
  HEARD_KEY,
  readSensor,
  STATUS_KEY,
  STOP_PRESSED_KEY,
  todayShape,
  WATCHDOG_KEY,
} from '../shared/hr'
import { ACTIVE_MINUTES, IDLE_MINUTES, setAlarm } from '../shared/alarm'
import { readRecord, writeRecord } from '../shared/record'
import { VERSION } from '../shared/version'

const logger = log.getLogger('hr-service')
const errorText = (e) => String((e && e.message) || e)

// Diagnostic build: start, per-minute work and sending of the first prototype
// Percent. A failed read must not stop the heart rate
const batteryLevel = () => {
  try {
    return new Battery().getCurrent()
  } catch (error) {
    console.log(`battery read failed: ${error}`)
  }
}

AppService({
  onInit(param = 'unknown') {
    this.by = param
    this.time = new Time()
    this.startedAt = this.time.getTime()
    this.link = 'wait'
    // Test build: each run draws how often it sends and how much it does each time
    const draw = Math.floor(Math.random() * 4)
    this.every = 1 + (draw % 2)
    this.light = draw >= 2
    this.mode = `${this.every}m-${this.light ? 'light' : 'full'}`
    this.n = 0
    this.tickMs = 0
    this.replyMs = 0
    const load = (key) => {
      try {
        return new LocalStorage().getItem(key)
      } catch (error) {
        logger.log(`read failed: ${error}`)
      }
    }
    this.sentAt = load(STATUS_KEY)?.sentAt
    writeRecord(HEARD_KEY, { at: this.startedAt, reply: 0 })
    this.debug = !!load(DEBUG_KEY)
    // B: record until the phone says debug mode is off
    this.recording = load(DEBUG_KEY) !== false
    if (this.debug) this.prev = describeLastRun(load(STATUS_KEY))
    try {
      this.start()
    } catch (error) {
      this.report({ hr: null, error: errorText(error) }, 'start failed')
    }
  },
  start() {
    this.pending = 0
    this.zml = {
      ...appPlugin(),
      globalData: {},
      onCall: (data) => this.onResult(data),
    }
    this.zml.onCreate()
    this.unsent = []
    this.keep(
      `service started v${VERSION} by ${this.by}, ${describeStopPress(new LocalStorage().getItem(STOP_PRESSED_KEY))}`
    )
    const { transport } = this.zml.messaging
    const receive = transport.onFragmentData.bind(transport)
    transport.onFragmentData = (data) => {
      try {
        receive(data)
      } catch (error) {
        this.report(
          { step: 'receive', error: errorText(error) },
          `receive error: ${errorText(error)}`
        )
      }
    }
    const heartRate = new HeartRate()
    let wear
    try {
      wear = new Wear()
    } catch (error) {
      logger.log(`wear sensor unavailable: ${error}`)
    }
    const tick = (trigger) => {
      const began = this.time.getTime()
      const lastMs = this.tickMs + this.replyMs
      this.n++
      // Taken back from the current build: getToday tells whether the reading is current.
      // A light run has no getToday, so only a changed value counts as a new measurement
      const reading = readSensor(
        this.light ? { getLast: () => heartRate.getLast() } : heartRate,
        wear,
        this.seen,
        this.time.getTime()
      )
      this.seen = reading.seen
      const { hr } = reading
      if (this.recording && !this.light) {
        this.keep(
          `${trigger}: last=${reading.last} worn=${reading.worn} same=${reading.age}m ${todayShape(heartRate)} -> ${reading.reason}, pending=${this.pending} shake=${this.zml.messaging.transport.shakeStatus}`
        )
      }
      const silent = this.pending >= 2
      if (silent) {
        this.link = 'phone'
        if (transport.shakeStatus === 2) transport.shakeStatus = 1
      }
      this.report(
        { step: 'calling', hr, error: silent ? 'no reply' : '' },
        hr === null ? 'no valid HR' : null
      )
      this.hr = hr
      this.pending++
      const failed = (e) => this.report({ hr, error: errorText(e) })
      try {
        this.zml.messaging
          .call({
            method: 'HR',
            hr,
            run: this.startedAt,
            by: this.by,
            trigger,
            battery: batteryLevel(),
            diag: this.diag(`ms=${lastMs}`),
            prev: this.prev,
            logs: this.unsent,
          })
          .catch(failed)
        // A step left at 'calling' means the service stopped inside call()
        if (!silent) this.report({ step: 'called', hr })
      } catch (error) {
        failed(error)
      }
      this.tickMs = this.time.getTime() - began
    }
    let minutes = 0
    this.time.onPerMinute(() => {
      if (++minutes % this.every === 0) tick('minute')
    })
    tick('start')
  },
  onResult(data) {
    if (!data || data.method !== 'HR_RESULT') return
    this.pending = 0
    this.answered = true
    this.unsent = []
    this.prev = ''
    this.debug = !!data.debug
    this.recording = this.debug
    try {
      new LocalStorage().setItem(DEBUG_KEY, !!data.debug)
    } catch (error) {
      logger.log(`save failed: ${error}`)
    }
    const began = this.time.getTime()
    this.link = data.ok ? 'ok' : 'pc'
    const idle = data.active === false
    if (data.ok && this.hr) this.sentAt = this.time.getTime()
    const now = this.time.getTime()
    writeRecord(HEARD_KEY, {
      at: now,
      reply: now,
      link: this.link,
      sentAt: this.sentAt,
      hr: this.hr,
      idle,
    })
    this.report({ step: 'replied', hr: this.hr, error: data.error })
    this.replyMs = this.time.getTime() - began
    this.pace(idle)
  },
  // What the relay logs about this run: which processing this is, and how often the watchdog has woken
  diag(extra) {
    const wd = readRecord(WATCHDOG_KEY)?.count || 0
    return `n=${this.n} mode=${this.mode} by=${this.by} wd=${wd} ${extra}`
  },
  // Without VRChat, end the service and have the watchdog look again later.
  // No alarm left means that Stop was pressed, so none is registered then
  pace(idle) {
    if (getAllAlarms().length === 0) return
    if (idle) {
      setAlarm(IDLE_MINUTES)
      this.idled = true
      exit()
      return
    }
    // Once a run is enough: the alarm may still be at the idle interval
    if (!this.paced) setAlarm(ACTIVE_MINUTES)
    this.paced = true
  },
  // Only runs once the watch is already ending the service: it tells the page and the phone
  onDestroy() {
    this.report({ step: this.step, hr: this.hr, destroyed: true })
    if (!this.zml) return
    try {
      const pressedAt = new LocalStorage().getItem(STOP_PRESSED_KEY)
      const byStop = this.time.getTime() - pressedAt < 10_000
      let end = byStop ? 'stop' : 'watch'
      if (this.idled) end = 'idle'
      this.zml.messaging.transport.sendJson({
        json: {
          method: 'STOPPED',
          reason: byStop ? 'by Stop' : 'by the watch',
          diag: this.diag(`end=${end}`),
          press: describeStopPress(pressedAt),
          run: this.startedAt,
        },
        type: 3,
        contentType: 2,
        dataType: 0,
      })
      this.zml.onDestroy()
    } catch (error) {
      logger.log(`stop failed: ${error}`)
    }
  },
  keep(line) {
    if (!this.recording) return
    const at = this.time.getTime()
    const clock = new Date(at).toTimeString().slice(0, 8)
    this.unsent = [...this.unsent, [at, `watch ${clock} ${line}`]].slice(-60)
  },
  report(fields, notice) {
    if (fields.step) this.step = fields.step
    // A light run writes nothing but the record the watchdog needs
    if (!notice && this.light && !fields.destroyed) return
    const status = {
      link: this.link,
      sentAt: this.sentAt,
      ...fields,
      at: this.time.getTime(),
    }
    logger.log(JSON.stringify(status))
    try {
      new LocalStorage().setItem(STATUS_KEY, status)
    } catch (error) {
      logger.log(`save failed: ${error}`)
    }
    if (!notice || notice === this.notice) return
    this.notice = notice
    try {
      notify({ title: 'HR OSC', content: notice, actions: [] })
    } catch (error) {
      logger.log(`notify failed: ${error}`)
    }
  },
})
