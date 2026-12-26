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
  WATCHDOG_KEY,
} from '../shared/hr'
import { cancelAlarms } from '../shared/alarm'
import { markSent, pendingEvents } from '../shared/events'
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
    const before = readRecord(HEARD_KEY)
    this.sentAt = before?.sentAt
    // `idle` is carried over, so that the watchdog keeps its slow pace until a reply says otherwise
    writeRecord(HEARD_KEY, {
      at: this.startedAt,
      reply: 0,
      sentAt: this.sentAt,
      idle: before?.idle,
    })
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
      const reading = readSensor(
        heartRate,
        wear,
        this.seen,
        this.time.getTime()
      )
      this.seen = reading.seen
      const { hr } = reading
      if (this.recording) {
        this.keep(
          `${trigger}: last=${reading.last} worn=${reading.worn} same=${reading.age}m -> ${reading.reason}, pending=${this.pending} shake=${this.zml.messaging.transport.shakeStatus}`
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
      const events = pendingEvents()
      // eslint-disable-next-line unicorn/prefer-at -- the watch's QuickJS may lack at()
      this.sentEvents = events[events.length - 1]?.at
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
            events,
          })
          .catch(failed)
        // A step left at 'calling' means the service stopped inside call()
        if (!silent) this.report({ step: 'called', hr })
      } catch (error) {
        failed(error)
      }
      this.tickMs = this.time.getTime() - began
    }
    this.time.onPerMinute(() => tick('minute'))
    tick('start')
  },
  onResult(data) {
    if (!data || data.method !== 'HR_RESULT') return
    this.pending = 0
    this.answered = true
    this.unsent = []
    this.prev = ''
    // Saved only when it changes: every storage write counts against how long the watch lets us run
    if (this.debug !== !!data.debug) {
      try {
        new LocalStorage().setItem(DEBUG_KEY, !!data.debug)
      } catch (error) {
        logger.log(`save failed: ${error}`)
      }
    }
    this.debug = !!data.debug
    this.recording = this.debug
    const began = this.time.getTime()
    this.link = data.ok ? 'ok' : 'pc'
    const idle = data.active === false
    if (data.ok && this.hr) this.sentAt = this.time.getTime()
    if (data.ok && this.sentEvents) markSent(this.sentEvents)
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
    if (data.stop) return this.stopFromPhone()
    this.pace(idle)
  },
  // Stop on the settings page: the watch screen cannot be opened while the service runs.
  // The alarms go too, or the service would be started again
  stopFromPhone() {
    try {
      new LocalStorage().setItem(STOP_PRESSED_KEY, this.time.getTime())
      cancelAlarms()
    } catch (error) {
      logger.log(`stop: ${error}`)
    }
    exit()
  },
  // What the relay logs about this run: which processing this is, and how often the watchdog has woken
  diag(extra) {
    const dog = readRecord(WATCHDOG_KEY)
    // wdr: how the watchdog's last restart went. wda: seconds since it last woke
    const woke = dog?.last
      ? ` wda=${Math.round((this.time.getTime() - dog.last) / 1000)}`
      : ''
    const result = dog?.result ? ` wdr=${dog.result}` : ''
    // The relay drops the whole text for one other character, and a restart by the system
    // passes a `param` the app did not choose
    const by = String(this.by)
      // eslint-disable-next-line unicorn/prefer-string-replace-all -- the watch's QuickJS may lack it
      .replace(/[^\dA-Za-z-]/g, '-')
      .slice(0, 30)
    return `n=${this.n} by=${by} wd=${dog?.count || 0}${woke}${result} al=${getAllAlarms().length} ${extra}`
  },
  // Without VRChat, end the service: the watchdog looks again 10 minutes later.
  // Alarms are left alone here: one registered by this service was never seen to fire
  pace(idle) {
    if (!idle) return
    this.idled = true
    exit()
  },
  // Only runs once the watch is already ending the service: it tells the page and the phone
  onDestroy() {
    this.report({ step: this.step, hr: this.hr, destroyed: true })
    if (!this.zml) return
    try {
      const pressedAt = new LocalStorage().getItem(STOP_PRESSED_KEY)
      const byStop = this.time.getTime() - pressedAt < 10_000
      const { wakeStop } = readRecord(WATCHDOG_KEY) || {}
      let end = this.time.getTime() - wakeStop < 10_000 ? 'wake' : 'watch'
      if (byStop) end = 'stop'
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
    const status = {
      link: this.link,
      sentAt: this.sentAt,
      ...fields,
      at: this.time.getTime(),
    }
    logger.log(JSON.stringify(status))
    const news = !!notice && notice !== this.notice
    // Saved only for the end of a run and for a new problem, not every minute
    if (news || fields.destroyed) {
      try {
        new LocalStorage().setItem(STATUS_KEY, status)
      } catch (error) {
        logger.log(`save failed: ${error}`)
      }
    }
    if (!news) return
    this.notice = notice
    try {
      notify({ title: 'HR OSC', content: notice, actions: [] })
    } catch (error) {
      logger.log(`notify failed: ${error}`)
    }
  },
})
