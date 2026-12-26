import * as hmUI from '@zos/ui'
import { cancel, getAllAlarms } from '@zos/alarm'
import { push } from '@zos/router'
import { start, stop } from '@zos/app-service'
import { queryPermission, requestPermission } from '@zos/app'
import { LocalStorage } from '@zos/storage'
import { HeartRate, Time, Wear } from '@zos/sensor'
import { getDeviceInfo } from '@zos/device'
import {
  clock,
  DEBUG_KEY,
  describeLastRun,
  HEARD_KEY,
  readSensor,
  SERVICE_FILE,
  STARTED_KEY,
  STALE_MS,
  STATUS_KEY,
  STOP_PRESSED_KEY,
  WATCHDOG_KEY,
} from '../shared/hr'
import { cancelAlarms, IDLE_MINUTES, ownAlarms } from '../shared/alarm'
import { lifecycle } from '../shared/events'
import { readRecord, writeRecord } from '../shared/record'
import { VERSION } from '../shared/version'

const PERMISSIONS = ['device:os.bg_service']
// Stop cancels the alarms, so one is left exactly while the service should run
const wanted = () => ownAlarms().length > 0
const granted = () => queryPermission({ permissions: PERMISSIONS })[0] === 2
// The page and the service both write, and an instance caches the file, so create a new LocalStorage each time
const load = (key) => new LocalStorage().getItem(key)
const save = (key, value) => {
  try {
    new LocalStorage().setItem(key, value)
  } catch (error) {
    console.log(`save failed: ${error}`)
  }
}
// Laid out for 390 x 450 (Bip 6), then scaled and centred on other screens
const screen = getDeviceInfo()
const scale = Math.min(screen.width / 390, screen.height / 450)
const px = (v) => Math.round(v * scale)
const left = Math.round((screen.width - 390 * scale) / 2)
const top = Math.round((screen.height - 450 * scale) / 2)
const text = (y, h, size) => ({
  x: left + px(20),
  y: top + px(y),
  w: px(350),
  h: px(h),
  text_size: px(size),
  color: 0xff_ff_ff,
  align_h: hmUI.align.CENTER_H,
  align_v: hmUI.align.CENTER_V,
  text_style: hmUI.text_style.WRAP,
  text: '',
})
const button = (y, label, color, onClick) => ({
  x: left + px(55),
  y: top + px(y),
  w: px(280),
  h: px(70),
  text_size: px(32),
  radius: px(35),
  normal_color: color,
  press_color: 0x44_44_44,
  text: label,
  click_func: onClick,
})

Page({
  onInit() {
    lifecycle('page name=index ev=init')
  },
  build() {
    // The system status bar puts the time in the rounded corner, where it is cut off: draw it in the middle
    hmUI.setStatusBarVisible?.(false)
    this.clockText = hmUI.createWidget(hmUI.widget.TEXT, text(14, 40, 28))
    this.hrText = hmUI.createWidget(hmUI.widget.TEXT, text(58, 72, 56))
    this.statusText = hmUI.createWidget(hmUI.widget.TEXT, text(134, 138, 22))
    hmUI.createWidget(
      hmUI.widget.BUTTON,
      button(278, 'Start', 0x1a_7f_37, () => this.startService('button'))
    )
    hmUI.createWidget(hmUI.widget.BUTTON, {
      ...button(358, 'Stop', 0x9a_2b_2b, () => this.stopService()),
      w: px(135),
    })
    // Test build only
    hmUI.createWidget(hmUI.widget.BUTTON, {
      ...button(358, 'Test', 0x1a_4f_7f, () =>
        push({ url: 'page/alarm-test' })
      ),
      x: left + px(200),
      w: px(135),
    })
    this.heartRate = new HeartRate()
    this.time = new Time()
    try {
      this.wear = new Wear()
    } catch (error) {
      console.log(`wear sensor unavailable: ${error}`)
    }
    this.note = ''
    this.startError = ''
    // No connection to the phone from here: it can cut off the one the service sends through
    this.refresh()
    this.timer = setInterval(() => this.refresh(), 1000)
    lifecycle('page name=index ev=built')
    // Once Start was pressed, opening the page starts a silent service. After the screen is up, and
    // nothing at all while the service reports
    this.opening = setTimeout(() => {
      if (wanted() && !this.isAlive() && granted()) this.startService('open')
      lifecycle('page name=index ev=checked')
    }, 500)
  },
  onDestroy() {
    lifecycle('page name=index ev=destroy')
    clearTimeout(this.opening)
    clearInterval(this.timer)
  },
  // What the service recorded, if that is recent and from the current start. The OS list is not used: it is
  // wrong for a service that is sending
  heard() {
    const last = readRecord(HEARD_KEY)
    const started = readRecord(STARTED_KEY)?.at || 0
    const alive =
      !!last && this.time.getTime() - last.at <= STALE_MS && last.at >= started
    return { last, started, alive }
  },
  // Sending, or started so recently that nothing could be recorded yet
  isAlive() {
    const { alive, started } = this.heard()
    return alive || this.time.getTime() - started <= STALE_MS
  },
  // `by` reaches the service, which records who started it
  startService(by) {
    const run = () => {
      // Test build A: no alarm is registered, and any left over is cancelled
      for (const id of getAllAlarms()) cancel(id)
      // Leave a service alone while it reports
      if (this.isAlive()) return this.refresh()
      this.note = load(DEBUG_KEY) ? describeLastRun(load(STATUS_KEY)) : ''
      this.startError = ''
      writeRecord(STARTED_KEY, { at: this.time.getTime() })
      const code = start({
        file: SERVICE_FILE,
        param: by,
        complete_func: ({ result }) => {
          if (!result) {
            this.startError = 'start failed'
            writeRecord(STARTED_KEY, { at: 0 })
          }
          hmUI.showToast({
            text: result ? 'Service started' : this.startError,
          })
          this.refresh()
        },
      })
      if (code === 0) return
      this.startError = `start error ${code}`
      writeRecord(STARTED_KEY, { at: 0 })
      hmUI.showToast({ text: this.startError })
    }
    if (granted()) return run()
    requestPermission({
      permissions: PERMISSIONS,
      callback: ([result]) => {
        if (result === 2) run()
        else hmUI.showToast({ text: 'permission denied' })
      },
    })
  },
  stopService() {
    cancelAlarms()
    this.note = ''
    this.startError = ''
    writeRecord(STARTED_KEY, { at: 0 })
    save(STOP_PRESSED_KEY, this.time.getTime())
    stop({ file: SERVICE_FILE, complete_func: () => this.refresh() })
  },
  // What is wrong, if anything, in the order the user can act on it
  state({ last, started, alive }, measuring) {
    if (this.startError) return this.startError
    if (!wanted()) return 'Stopped. Press Start'
    // The service ended itself and looks again every IDLE_MINUTES
    if (
      last?.idle &&
      last.at >= started &&
      this.time.getTime() - last.at <= (IDLE_MINUTES + 2) * 60_000
    )
      return 'Waiting for VRChat'
    if (alive) {
      if (last.link === 'phone') return 'Phone not connected'
      if (last.link === 'pc') return 'PC not reachable'
      if (!measuring) return 'Not measuring'
      return last.link === 'ok' ? 'Sending' : 'Connecting'
    }
    if (this.time.getTime() - started <= STALE_MS)
      return `Started ${clock(started)}`
    return last
      ? `Not sending since ${clock(last.at)}`
      : 'Not sending. No report yet'
  },
  refresh() {
    const now = this.time.getTime()
    const reading = readSensor(this.heartRate, this.wear, null, now)
    this.clockText.setProperty(hmUI.prop.TEXT, `${clock(now)}  v${VERSION}`)
    const heard = this.heard()
    // Only the service knows that a value has not changed for too long
    const hr = heard.alive && heard.last.hr === null ? null : reading.hr
    this.hrText.setProperty(hmUI.prop.TEXT, `HR ${hr ?? '--'}`)
    const lines = [this.state(heard, hr !== null)]
    // For checking the screen from the logs
    if (lines[0] !== this.shown) console.log(`screen: ${lines[0]}`)
    this.shown = lines[0]
    if (heard.last?.sentAt) lines.push(`Last sent ${clock(heard.last.sentAt)}`)
    if (load(DEBUG_KEY)) {
      lines.push(
        `last=${reading.last} worn=${reading.worn}`,
        `heard ${heard.last ? clock(heard.last.at) : '--:--'} ${heard.last?.link || '-'}`,
        this.note
      )
      // Either field can be missing: the watchdog and the page it opens both write this record
      const dog = readRecord(WATCHDOG_KEY)
      if (dog?.count) lines.push(`Alarm x${dog.count} ${clock(dog.last)}`)
      if (dog?.restart)
        lines.push(`Restart ${clock(dog.restart)} ${dog.result}`)
    }
    this.statusText.setProperty(hmUI.prop.TEXT, lines.join('\n'))
  },
})
