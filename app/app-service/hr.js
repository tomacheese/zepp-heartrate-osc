import { appPlugin } from '@zeppos/zml/3.0/module/messaging/plugin/app'
import { exit } from '@zos/app-service'
import { connectStatus } from '@zos/ble'
import { notify } from '@zos/notification'
import { Battery, HeartRate, Time, Wear } from '@zos/sensor'
import { LocalStorage } from '@zos/storage'
import { log } from '@zos/utils'
import {
  DEBUG_KEY,
  describeLastRun,
  describeStopPress,
  HEARD_KEY,
  lastRun,
  readSensor,
  STATUS_KEY,
  STOP_PRESSED_KEY,
  USER_START_KEY,
  WATCHDOG_KEY,
} from '../shared/hr'
import {
  ACTIVE_MINUTES,
  cancelAlarms,
  IDLE_MINUTES,
  setAlarm,
} from '../shared/alarm'
import { readRecord, writeRecord } from '../shared/record'
import { VERSION } from '../shared/version'

const logger = log.getLogger('hr-service')
const errorText = (e) => String((e && e.message) || e)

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
    writeRecord(HEARD_KEY, {
      at: this.startedAt,
      reply: 0,
      sentAt: this.sentAt,
    })
    this.debug = !!load(DEBUG_KEY)
    // Record until the phone says debug mode is off
    this.recording = load(DEBUG_KEY) !== false
    if (this.debug) {
      this.prev = describeLastRun(lastRun(load(STATUS_KEY), before))
    }
    this.since = load(USER_START_KEY)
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
      // The alarm (ACTIVE_MINUTES ahead) is moved on every 2nd minute, so it fires only once the service is gone.
      // The sooner it fires after the service is gone, the shorter the gap
      if (this.n % 2 === 1) {
        try {
          if (!setAlarm(ACTIVE_MINUTES)) logger.log('alarm failed')
        } catch (error) {
          logger.log(`alarm failed: ${error}`)
        }
      }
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
      // Keep running while there is nothing to send to: an ended service may never come back.
      // With nothing to tell (no VRChat, or still no reading since the phone heard so), look again every
      // IDLE_MINUTES. The sensor is still read each minute: unless idle, a new reading is sent within a minute
      const connected = connectStatus()
      const quiet = this.idle || (hr === null && this.hr === null)
      if (!connected || (quiet && this.n % IDLE_MINUTES !== 0)) {
        if (!connected) this.link = 'phone'
        // Tells the alarm page that the service is alive
        writeRecord(HEARD_KEY, {
          ...readRecord(HEARD_KEY),
          at: this.time.getTime(),
          link: this.link,
          hr,
          idle: this.idle,
        })
        return
      }
      // A reply takes a second or so: one still missing after a minute means a new handshake
      const silent = this.pending >= 1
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
            since: this.since,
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
    const debug = !!data.debug
    if (this.debug !== debug) {
      try {
        new LocalStorage().setItem(DEBUG_KEY, debug)
        this.debug = debug
      } catch (error) {
        logger.log(`save failed: ${error}`)
      }
    }
    this.recording = debug
    const began = this.time.getTime()
    this.link = data.ok ? 'ok' : 'pc'
    this.idle = data.active === false
    if (data.ok && this.hr) this.sentAt = this.time.getTime()
    const now = this.time.getTime()
    writeRecord(HEARD_KEY, {
      at: now,
      reply: now,
      link: this.link,
      sentAt: this.sentAt,
      hr: this.hr,
      idle: this.idle,
    })
    this.report({ step: 'replied', hr: this.hr, error: data.error })
    this.replyMs = this.time.getTime() - began
    if (data.stop) this.stopFromPhone()
  },
  // Stop on the settings page.
  // The alarms go too, or the service would be started again
  stopFromPhone() {
    // Apart, so that a failure of one does not skip the other
    try {
      cancelAlarms()
    } catch (error) {
      logger.log(`stop: ${error}`)
    }
    try {
      new LocalStorage().setItem(STOP_PRESSED_KEY, this.time.getTime())
    } catch (error) {
      logger.log(`stop: ${error}`)
    }
    exit()
  },
  // What the relay logs about this run: which processing this is, and how the last restart went
  diag(extra) {
    const dog = readRecord(WATCHDOG_KEY)
    // wdr: how the last restart by the alarm went
    const result = dog?.result ? ` wdr=${dog.result}` : ''
    // wda: seconds since the alarm last opened its page
    const opened = dog?.opened
      ? ` wda=${Math.round((this.time.getTime() - dog.opened) / 1000)}`
      : ''
    // The relay drops the whole text for one other character, and a restart by the system
    // passes a `param` the app did not choose
    const by = String(this.by)
      // eslint-disable-next-line unicorn/prefer-string-replace-all -- the watch's QuickJS may lack it
      .replace(/[^\dA-Za-z-]/g, '-')
      .slice(0, 30)
    return `n=${this.n} by=${by}${result}${opened} ${extra}`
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
