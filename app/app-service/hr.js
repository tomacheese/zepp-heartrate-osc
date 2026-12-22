import { appPlugin } from '@zeppos/zml/3.0/module/messaging/plugin/app'
import { notify } from '@zos/notification'
import { getAllAppServices } from '@zos/app-service'
import { HeartRate, Time, Wear } from '@zos/sensor'
import { LocalStorage } from '@zos/storage'
import { log } from '@zos/utils'
import {
  DEBUG_KEY,
  describeLastRun,
  describeStopPress,
  readSensor,
  STATUS_KEY,
  STOP_PRESSED_KEY,
  todayShape,
  UNSENT_KEY,
} from '../shared/hr'
import { VERSION } from '../shared/version'

const logger = log.getLogger('hr-service')
const errorText = (e) => String((e && e.message) || e)
const load = (key) => {
  try {
    return new LocalStorage().getItem(key)
  } catch (error) {
    logger.log(`read failed: ${error}`)
  }
}
// File writes may be refused while the screen is on, so a failed save is only logged
const save = (key, value) => {
  try {
    new LocalStorage().setItem(key, value)
  } catch (error) {
    logger.log(`save failed: ${error}`)
  }
}

// What getAllAppServices() says, for the debug records
const listed = () => {
  try {
    return JSON.stringify(getAllAppServices())
  } catch (error) {
    return `error: ${error}`
  }
}

AppService({
  onInit(param = 'unknown') {
    this.by = param
    this.time = new Time()
    // Identifies this run to the phone
    const now = this.time.getTime()
    this.startedAt = now
    this.destroyed = false
    this.sentAt = load(STATUS_KEY)?.sentAt
    this.hr = null
    this.link = 'wait' // wait, ok, phone (no reply), pc (the phone cannot reach it)
    this.debug = !!load(DEBUG_KEY)
    // Record until the phone says debug mode is off, so that the first run after an install leaves lines too
    this.recording = load(DEBUG_KEY) !== false
    // Read how the previous run ended before overwriting it
    if (this.debug) this.prev = describeLastRun(load(STATUS_KEY))
    try {
      this.start()
    } catch (error) {
      this.report({ error: errorText(error) }, 'start failed')
    }
  },
  start() {
    // ZML's page plugin relies on the App's globalData and on onMessage from @zos/app, neither of which
    // is guaranteed to work in an App Service, so the messaging object is created inside this service
    this.pending = 0 // sends that have not been answered yet
    this.zml = {
      ...appPlugin(),
      globalData: {},
      onCall: (data) => this.onResult(data),
    }
    this.zml.onCreate()
    // Debug records that the phone has not confirmed yet, saved so that a later run can still deliver them
    this.unsent = load(UNSENT_KEY) || []
    this.keep(
      `service started v${VERSION} by ${this.by}, ${describeStopPress(load(STOP_PRESSED_KEY))}, listed ${listed()}`
    )
    // An exception while receiving must not take the whole service down
    const transport = this.zml.messaging.transport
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
    // Never use onCurrentChange: it starts continuous measurement. Only read the automatic measurements
    const heartRate = new HeartRate()
    let wear
    try {
      wear = new Wear()
    } catch (error) {
      logger.log(`wear sensor unavailable: ${error}`)
    }
    const run = (trigger) => {
      const reading = readSensor(
        heartRate,
        wear,
        this.seen,
        this.time.getTime()
      )
      this.seen = reading.seen
      const lost = reading.hr === null && this.measuring !== false
      this.measuring = reading.hr !== null
      this.hr = reading.hr
      if (this.recording) {
        this.keep(
          `${trigger}: last=${reading.last} worn=${reading.worn} same=${reading.age}m ${todayShape(heartRate)} -> ${reading.reason}, pending=${this.pending} shake=${transport.shakeStatus} listed ${listed()}`
        )
      }
      const silent = this.pending >= 2
      let notice = lost ? 'no valid HR' : null
      if (silent) {
        this.link = 'phone'
        notice = 'no reply from phone'
        // ZML detects a failed handshake ("shake") with a timer. Timers may not run in an App Service, and a
        // pending shake is never resent, so reset it here (2 = waiting for the reply, 1 = not connected).
        // An established connection is left alone: a new shake that gets no answer would stop all sending
        if (transport.shakeStatus === 2) transport.shakeStatus = 1
      } else if (this.measuring && !this.answered && this.debug) {
        notice = 'sending'
      }
      this.report({ step: 'calling' }, notice)
      this.pending++
      const failed = (e) => {
        this.link = 'phone'
        this.report(
          { step: 'call', error: errorText(e) },
          `watch NG: ${errorText(e)}`
        )
      }
      try {
        // One-way send: do not wait for completion, the result arrives in onResult.
        // Sent without a reading too, so that the phone knows the watch is connected
        this.zml.messaging
          .call({
            method: 'HR',
            hr: this.hr,
            run: this.startedAt,
            by: this.by,
            trigger,
            prev: this.prev,
            logs: this.unsent,
          })
          .catch(failed)
        // A step left at 'calling' means the service stopped inside call()
        if (!silent) this.report({ step: 'called' })
      } catch (error) {
        failed(error)
      }
    }
    // Whatever is thrown, run again next minute
    const tick = (trigger) => {
      try {
        run(trigger)
      } catch (error) {
        this.report(
          { step: 'tick', error: errorText(error) },
          `tick error: ${errorText(error)}`
        )
      }
    }
    this.time.onPerMinute(() => tick('minute'))
    // A new measurement arrives a little after the minute starts: send it at once rather than a minute late.
    // This only listens; unlike onCurrentChange it is not documented to start a measurement
    try {
      heartRate.onLastChange(() => tick('changed'))
    } catch (error) {
      this.keep(`onLastChange unavailable: ${errorText(error)}`)
    }
    tick('start')
  },
  onResult(data) {
    if (!data || data.method !== 'HR_RESULT') return
    this.pending = 0
    this.answered = true
    this.unsent = []
    save(UNSENT_KEY, this.unsent)
    if (data.ok && this.hr) this.sentAt = this.time.getTime()
    this.prev = '' // the phone has received the previous state
    this.debug = !!data.debug
    save(DEBUG_KEY, this.debug)
    this.recording = this.debug
    this.link = data.ok ? 'ok' : 'pc'
    let notice = `phone NG: ${data.error}`
    // '' forgets the last error so that it is notified again if it comes back
    if (data.ok) notice = this.hr ? (this.debug ? 'sent OK' : '') : null
    this.report({ step: 'replied', error: data.error }, notice)
  },
  onDestroy() {
    if (this.destroyed) return
    this.destroyed = true
    // Always saved, so that the page knows at once
    this.report(
      { step: this.step, destroyed: true },
      this.debug ? 'service destroyed' : null
    )
    if (!this.zml) return
    // Sent without debug mode too: the settings page tells a stop from lost contact by it
    const pressedAt = load(STOP_PRESSED_KEY)
    try {
      // The connection closes right after this, so send directly instead of call(), which waits for a shake (type 3 = one-way)
      this.zml.messaging.transport.sendJson({
        json: {
          method: 'STOPPED',
          // The Stop button saves the time right before it stops the service
          reason:
            this.time.getTime() - pressedAt < 10_000
              ? 'by Stop'
              : 'by the watch',
          press: describeStopPress(pressedAt),
          run: this.startedAt,
        },
        type: 3,
        contentType: 2,
        dataType: 0,
      })
    } catch (error) {
      logger.log(`stop message failed: ${error}`)
    }
    try {
      this.zml.onDestroy()
    } catch (error) {
      logger.log(`close failed: ${error}`)
    }
  },
  keep(line) {
    if (!this.recording) return
    const at = this.time.getTime()
    const clock = new Date(at).toTimeString().slice(0, 8)
    // Lines pile up while the phone does not answer, so keep only the last hour
    this.unsent = [...this.unsent, [at, `watch ${clock} ${line}`]].slice(-60)
    save(UNSENT_KEY, this.unsent)
  },
  report({ step, ...fields }, notice) {
    if (step) this.step = step
    const status = {
      hr: this.hr,
      link: this.link,
      sentAt: this.sentAt,
      ...fields,
      // The step is only kept for debugging
      ...(step && this.debug && { step }),
      at: this.time.getTime(),
    }
    logger.log(JSON.stringify(status))
    save(STATUS_KEY, status)
    if (notice === '') this.notice = ''
    if (!notice) return
    // Notify only when the message changes, not every minute. The elapsed seconds do not count as a change
    const key = notice.replace(/ \([\d.]+s\)$/, '')
    if (key === this.notice) return
    this.notice = key
    try {
      notify({ title: 'HR OSC', content: notice, actions: [] })
    } catch (error) {
      logger.log(`notify failed: ${error}`)
    }
  },
})
