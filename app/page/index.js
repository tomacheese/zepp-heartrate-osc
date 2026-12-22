import * as hmUI from '@zos/ui'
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
  STATUS_KEY,
  STATUS_MAX_AGE_MS,
  WANTED_KEY,
} from '../shared/hr'

const PERMISSIONS = ['device:os.bg_service']
const isRunning = () => getAllAppServices().includes(SERVICE_FILE)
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
    this.hrText = hmUI.createWidget(hmUI.widget.TEXT, text(40, 80, 60))
    this.statusText = hmUI.createWidget(hmUI.widget.TEXT, text(115, 140, 24))
    hmUI.createWidget(
      hmUI.widget.BUTTON,
      button(260, 'Start', 0x1a_7f_37, () => this.startService())
    )
    hmUI.createWidget(
      hmUI.widget.BUTTON,
      button(345, 'Stop', 0x9a_2b_2b, () => this.stopService())
    )
    this.heartRate = new HeartRate()
    this.time = new Time()
    try {
      this.wear = new Wear()
    } catch (error) {
      console.log(`wear sensor unavailable: ${error}`)
    }
    this.note = ''
    // Restart on opening the page if Start was pressed and the service is no longer running
    if (load(WANTED_KEY) && !isRunning() && granted()) this.startService()
    this.refresh()
    this.timer = setInterval(() => this.refresh(), 1000)
  },
  onDestroy() {
    clearInterval(this.timer)
  },
  startService() {
    const run = () => {
      save(WANTED_KEY, true)
      if (isRunning()) return this.refresh()
      this.note = load(DEBUG_KEY) ? describeLastRun(load(STATUS_KEY)) : ''
      this.startedAt = this.time.getTime()
      const code = start({
        file: SERVICE_FILE,
        complete_func: ({ result }) => {
          if (!result) hmUI.showToast({ text: 'start failed' })
          this.refresh()
        },
      })
      if (code !== 0) hmUI.showToast({ text: `start error ${code}` })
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
    save(WANTED_KEY, false)
    this.note = ''
    stop({ file: SERVICE_FILE, complete_func: () => this.refresh() })
  },
  // What is wrong, if anything, in the order the user can act on it
  state(s, measuring) {
    if (!isRunning())
      return load(WANTED_KEY) ? 'Stopped by the watch. Press Start' : 'Stopped'
    const now = this.time.getTime()
    if (!s.at || now - s.at > STATUS_MAX_AGE_MS) {
      // Right after a start, the status is still the one of an earlier run
      return now - this.startedAt <= STATUS_MAX_AGE_MS
        ? 'Connecting'
        : 'No update yet'
    }
    if (s.link === 'phone') return 'Phone not connected'
    if (s.link === 'pc') return 'PC not reachable'
    if (!measuring) return 'Not measuring'
    return s.link === 'ok' ? 'Sending' : 'Connecting'
  },
  refresh() {
    const s = load(STATUS_KEY) || {}
    // Read the sensor here too: the service cannot always save while the screen is on
    const now = this.time.getTime()
    const reading = readSensor(this.heartRate, this.wear, null, now)
    // Only the service knows that a value has not changed for too long
    const stale =
      isRunning() && s.hr === null && now - s.at <= STATUS_MAX_AGE_MS
    const hr = stale ? null : reading.hr
    this.hrText.setProperty(hmUI.prop.TEXT, `HR ${hr ?? '--'}`)
    const lines = [this.state(s, hr !== null)]
    if (load(DEBUG_KEY)) {
      lines.push(
        `last=${reading.last} worn=${reading.worn}`,
        `${s.at ? clock(s.at) : '--:--'} ${s.step || '-'}`,
        s.error || this.note
      )
    }
    this.statusText.setProperty(hmUI.prop.TEXT, lines.join('\n'))
  },
})
