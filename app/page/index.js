import { appPlugin } from '@zeppos/zml/3.0/module/messaging/plugin/app'
import * as hmUI from '@zos/ui'
import { start, stop, getAllAppServices } from '@zos/app-service'
import { getPackageInfo, queryPermission, requestPermission } from '@zos/app'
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
      button(278, 'Start', 0x1a_7f_37, () => this.startService())
    )
    hmUI.createWidget(
      hmUI.widget.BUTTON,
      button(358, 'Stop', 0x9a_2b_2b, () => this.stopService())
    )
    this.heartRate = new HeartRate()
    this.time = new Time()
    try {
      this.wear = new Wear()
    } catch (error) {
      console.log(`wear sensor unavailable: ${error}`)
    }
    // Shows which build is installed
    const version = getPackageInfo()?.version?.name
    this.version = version ? `  v${version}` : ''
    this.note = ''
    this.startedAt = 0
    this.stopPressedAt = 0
    // What the phone last heard from the service: undefined until asked, null without an answer
    this.phone = undefined
    this.asking = false
    this.checkRestart = true
    this.ticks = 0
    // The service's saved status is not used to judge its state: it cannot save while the screen is on
    this.zml = { ...appPlugin(), globalData: {}, onCall: () => {} }
    this.zml.onCreate()
    // Never closed with zml.onDestroy(): the close message could end the service's connection too
    this.ask()
    this.refresh()
    this.timer = setInterval(() => {
      if (++this.ticks % 5 === 0) this.ask()
      this.refresh()
    }, 1000)
  },
  onDestroy() {
    clearInterval(this.timer)
  },
  ask() {
    if (this.asking) return
    this.asking = true
    const answered = (phone) => {
      const now = this.time.getTime()
      const at = (ago) => (ago === null ? 0 : now - ago)
      this.asking = false
      // Anything but an answer with these fields says nothing about the service
      this.phone =
        phone?.heard === undefined
          ? null
          : {
              ...phone,
              heardAt: at(phone.heard),
              sentAt: at(phone.sent),
            }
      // Once per opening: restart if Start was pressed and the service is no longer running
      if (this.checkRestart && load(WANTED_KEY) && granted()) {
        this.startService()
      }
      this.checkRestart = false
      this.refresh()
    }
    this.zml.messaging
      .request({ method: 'STATE' }, { timeout: 8000 })
      .then(answered)
      .catch(() => answered(null))
  },
  isRecent(at) {
    return this.time.getTime() - at <= STATUS_MAX_AGE_MS
  },
  // The phone heard from the service recently, and no end or Stop came after that
  isAlive() {
    const p = this.phone
    return (
      !!p &&
      !p.stopped &&
      this.isRecent(p.heardAt) &&
      p.heardAt > this.stopPressedAt
    )
  },
  startService() {
    const run = () => {
      save(WANTED_KEY, true)
      this.stopPressedAt = 0
      // Starting a service that is alive restarts it, so leave it alone
      if (this.isAlive() || isRunning()) return this.refresh()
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
    this.stopPressedAt = this.time.getTime()
    this.startedAt = 0
    this.note = ''
    stop({ file: SERVICE_FILE, complete_func: () => this.refresh() })
  },
  // What is wrong, if anything, in the order the user can act on it
  state(measuring) {
    const p = this.phone
    if (p === undefined) return 'Checking'
    if (p === null) return 'Phone not connected'
    if (this.isAlive()) {
      if (p.error) return 'PC not reachable'
      if (!measuring || !p.measuring) return 'Not measuring'
      return p.sentAt && this.isRecent(p.sentAt) ? 'Sending' : 'Connecting'
    }
    if (this.isRecent(this.startedAt)) return 'Connecting'
    // Say Stopped only on evidence: silence alone does not tell whether the service runs
    if (this.stopPressedAt) return 'Stopped'
    if (p.stopped) {
      return load(WANTED_KEY) ? 'Stopped by the watch. Press Start' : 'Stopped'
    }
    if (p.heard === null && !load(WANTED_KEY)) return 'Stopped'
    return 'No report from the watch'
  },
  refresh() {
    const now = this.time.getTime()
    const reading = readSensor(this.heartRate, this.wear, null, now)
    this.clockText.setProperty(hmUI.prop.TEXT, clock(now) + this.version)
    // Only the service knows that a value has not changed for too long
    const stale = this.isAlive() && !this.phone.measuring
    const hr = stale ? null : reading.hr
    this.hrText.setProperty(hmUI.prop.TEXT, `HR ${hr ?? '--'}`)
    const lines = [this.state(hr !== null)]
    if (this.phone?.sentAt) lines.push(`Last sent ${clock(this.phone.sentAt)}`)
    if (load(DEBUG_KEY)) {
      const s = load(STATUS_KEY) || {}
      lines.push(
        `last=${reading.last} worn=${reading.worn}`,
        `${s.at ? clock(s.at) : '--:--'} ${s.step || '-'}`,
        s.error || this.note
      )
    }
    this.statusText.setProperty(hmUI.prop.TEXT, lines.join('\n'))
  },
})
