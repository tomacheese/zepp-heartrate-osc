import { appPlugin } from '@zeppos/zml/3.0/module/messaging/plugin/app'
import { notify } from '@zos/notification'
import { HeartRate, Time } from '@zos/sensor'
import { LocalStorage } from '@zos/storage'
import { log } from '@zos/utils'
import { describeLastRun, isValidHr, STATUS_KEY } from '../shared/hr'

const logger = log.getLogger('hr-service')
const errorText = (e) => String((e && e.message) || e)

AppService({
  onInit() {
    this.time = new Time()
    // Read how the previous run ended before overwriting it
    try {
      this.prev = describeLastRun(new LocalStorage().getItem(STATUS_KEY))
    } catch (error) {
      logger.log(`read failed: ${error}`)
    }
    try {
      this.start()
    } catch (error) {
      this.report(
        { hr: null, ok: false, error: errorText(error) },
        'start failed'
      )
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
    // An exception while receiving must not take the whole service down
    const transport = this.zml.messaging.transport
    const receive = transport.onFragmentData.bind(transport)
    transport.onFragmentData = (data) => {
      try {
        receive(data)
      } catch (error) {
        this.report(
          { hr: this.hr, ok: false, step: 'receive', error: errorText(error) },
          `receive error: ${errorText(error)}`
        )
      }
    }
    // Never use onCurrentChange: it starts continuous measurement. Only read the latest automatic measurement
    const heartRate = new HeartRate()
    const run = () => {
      const hr = heartRate.getLast()
      if (!isValidHr(hr))
        return this.report(
          { hr: null, ok: null, step: 'read', error: `invalid: ${hr}` },
          'no valid HR'
        )
      const silent = this.pending >= 2
      if (silent) {
        this.report(
          { hr, ok: false, step: 'calling', error: 'no reply' },
          'no reply from phone'
        )
        // ZML detects a failed handshake ("shake") with a timer. Timers may not run in an App Service, and a
        // pending shake is never resent, so reset it here (2 = waiting for the reply, 1 = not connected)
        if (transport.shakeStatus === 2) transport.shakeStatus = 1
      } else {
        this.report(
          { hr, ok: null, step: 'calling', error: '' },
          this.answered ? null : 'sending'
        )
      }
      this.hr = hr
      this.pending++
      const failed = (e) =>
        this.report(
          { hr, ok: false, step: 'call', error: errorText(e) },
          `watch NG: ${errorText(e)}`
        )
      try {
        // One-way send: do not wait for completion, the result arrives in onResult
        this.zml.messaging
          .call({ method: 'HR', hr, prev: this.prev })
          .catch(failed)
        // A step left at 'calling' means the service stopped inside call()
        if (!silent) this.report({ hr, ok: null, step: 'called', error: '' })
      } catch (error) {
        failed(error)
      }
    }
    // Whatever is thrown, run again next minute
    const tick = () => {
      try {
        run()
      } catch (error) {
        this.report(
          { hr: this.hr, ok: false, step: 'tick', error: errorText(error) },
          `tick error: ${errorText(error)}`
        )
      }
    }
    this.time.onPerMinute(tick)
    tick()
  },
  onResult(data) {
    if (!data || data.method !== 'HR_RESULT') return
    this.pending = 0
    this.answered = true
    this.prev = '' // the phone has received the previous state
    this.report(
      { hr: this.hr, ok: data.ok, step: 'replied', error: data.error },
      data.ok ? 'sent OK' : `phone NG: ${data.error}`
    )
  },
  onDestroy() {
    this.report({ ...this.last, destroyed: true }, 'service destroyed')
    if (!this.zml) return
    try {
      // The connection closes right after this, so send directly instead of call(), which waits for a shake (type 3 = one-way)
      this.zml.messaging.transport.sendJson({
        json: { method: 'STOPPED' },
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
  report(status, notice) {
    this.last = status
    logger.log(JSON.stringify(status))
    // File writes may be refused while the screen is on, so ignore a failed save
    try {
      new LocalStorage().setItem(STATUS_KEY, {
        ...status,
        at: this.time.getTime(),
      })
    } catch (error) {
      logger.log(`save failed: ${error}`)
    }
    // Notify only when the message changes, not every minute
    if (!notice || notice === this.notice) return
    this.notice = notice
    try {
      notify({ title: 'HR OSC', content: notice, actions: [] })
    } catch (error) {
      logger.log(`notify failed: ${error}`)
    }
  },
})
