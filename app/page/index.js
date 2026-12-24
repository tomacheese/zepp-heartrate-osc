import * as hmUI from '@zos/ui'
import { cancel, getAllAlarms, REPEAT_MINUTE, set } from '@zos/alarm'
import { start, stop, getAllAppServices } from '@zos/app-service'
import { queryPermission, requestPermission } from '@zos/app'
import { LocalStorage } from '@zos/storage'
import { HeartRate, Time, Wear } from '@zos/sensor'
import { getDeviceInfo } from '@zos/device'
import {
  clock,
  DEBUG_KEY,
  describeLastRun,
  readSensor,
  SERVICE_FILE,
  STARTED_KEY,
  STATUS_KEY,
  STATUS_MAX_AGE_MS,
  STOP_PRESSED_KEY,
  WANTED_KEY,
  WATCHDOG_KEY,
} from '../shared/hr'
import { VERSION } from '../shared/version'

const WATCHDOG_FILE = 'app-service/watchdog'
const WATCHDOG_MINUTES = 1
const cancelAlarms = () => {
  for (const id of getAllAlarms()) cancel(id)
}
// One repeating alarm, which also survives a reboot
const setAlarm = () => {
  cancelAlarms()
  return set({
    url: WATCHDOG_FILE,
    delay: WATCHDOG_MINUTES * 60,
    store: true,
    repeat_type: REPEAT_MINUTE,
    repeat_period: WATCHDOG_MINUTES,
    repeat_duration: 1,
  })
}
const PERMISSIONS = ['device:os.bg_service']
const isRunning = () =>
  getAllAppServices().some((file) => String(file).includes(SERVICE_FILE))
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
    // Test build only: ends the service like the watch does, leaving the alarm to restart it
    hmUI.createWidget(hmUI.widget.BUTTON, {
      ...button(358, 'End', 0x55_55_55, () =>
        stop({ file: SERVICE_FILE, complete_func: () => this.refresh() })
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
    this.stopPressedAt = 0
    // No connection to the phone from here: it can cut off the one the service sends through
    this.refresh()
    this.timer = setInterval(() => this.refresh(), 1000)
    // Restart on opening the page if Start was pressed and the service is no longer running
    if (load(WANTED_KEY) && !isRunning() && granted()) this.startService('open')
  },
  onDestroy() {
    clearInterval(this.timer)
  },
  isRecent(at) {
    return this.time.getTime() - at <= STATUS_MAX_AGE_MS
  },
  // The service saved a status recently, and no end or Stop came after that
  isAlive(s) {
    const started = load(STARTED_KEY) || 0
    return (
      !s.destroyed &&
      this.isRecent(s.at || 0) &&
      s.at > this.stopPressedAt &&
      s.at >= started
    )
  },
  // `by` reaches the service, which records who started it
  startService(by) {
    const run = () => {
      save(WANTED_KEY, true)
      this.stopPressedAt = 0
      if (!setAlarm()) hmUI.showToast({ text: 'alarm failed' })
      // Leave a service alone while it reports
      if (this.isAlive(load(STATUS_KEY) || {})) return this.refresh()
      this.note = load(DEBUG_KEY) ? describeLastRun(load(STATUS_KEY)) : ''
      this.startError = ''
      save(STARTED_KEY, this.time.getTime())
      const code = start({
        file: SERVICE_FILE,
        param: by,
        complete_func: ({ result }) => {
          if (!result) this.startError = 'start failed'
          hmUI.showToast({
            text: result ? 'Service started' : this.startError,
          })
          this.refresh()
        },
      })
      if (code === 0) return
      this.startError = `start error ${code}`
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
    save(WANTED_KEY, false)
    this.stopPressedAt = this.time.getTime()
    this.note = ''
    save(STARTED_KEY, 0)
    save(STOP_PRESSED_KEY, this.stopPressedAt)
    stop({ file: SERVICE_FILE, complete_func: () => this.refresh() })
  },
  // What is wrong, if anything, in the order the user can act on it
  state(s, measuring) {
    if (this.isAlive(s)) {
      if (s.link === 'phone') return 'Phone not connected'
      if (s.link === 'pc') return 'PC not reachable'
      if (!measuring) return 'Not measuring'
      return s.link === 'ok' ? 'Sending' : 'Connecting'
    }
    if (this.startError) return this.startError
    // Silence is not taken as a stop: the service cannot save while the screen is on
    if (this.stopPressedAt) return 'Stopped. Press Start'
    // A status saved before the last start says nothing about the service now. Nothing newer arrives while the
    // screen stays on, so do not word this as waiting
    const started = load(STARTED_KEY)
    if (started && !(s.at >= started))
      return `Started ${clock(started)}\nSee the phone for sending`
    if (!s.at) return 'Not started. Press Start'
    if (!s.destroyed) return `No reports since ${clock(s.at)}\nPress Start`
    return load(WANTED_KEY)
      ? `Ended by the watch ${clock(s.at)}\nPress Start`
      : 'Stopped. Press Start'
  },
  refresh() {
    const s = load(STATUS_KEY) || {}
    const now = this.time.getTime()
    const reading = readSensor(this.heartRate, this.wear, null, now)
    this.clockText.setProperty(hmUI.prop.TEXT, `${clock(now)}  v${VERSION}`)
    // Only the service knows that a value has not changed for too long
    const stale = this.isAlive(s) && s.hr === null
    const hr = stale ? null : reading.hr
    this.hrText.setProperty(hmUI.prop.TEXT, `HR ${hr ?? '--'}`)
    const lines = [this.state(s, hr !== null)]
    if (s.sentAt) lines.push(`Last sent ${clock(s.sentAt)}`)
    if (load(DEBUG_KEY)) {
      lines.push(
        `last=${reading.last} worn=${reading.worn}`,
        `${s.at ? clock(s.at) : '--:--'} ${s.step || '-'}`,
        s.error || this.note
      )
    }
    const dog = load(WATCHDOG_KEY)
    if (dog) {
      lines.push(`Alarm x${dog.count} ${clock(dog.last)}`)
      if (dog.restart) lines.push(`Restart ${clock(dog.restart)} ${dog.result}`)
    }
    this.statusText.setProperty(hmUI.prop.TEXT, lines.join('\n'))
  },
})
