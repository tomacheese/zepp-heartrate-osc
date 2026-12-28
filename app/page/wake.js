import { getAllAppServices, start, stop } from '@zos/app-service'
import { getDeviceInfo } from '@zos/device'
import { exit } from '@zos/router'
import { LocalStorage } from '@zos/storage'
import { Time } from '@zos/sensor'
import * as hmUI from '@zos/ui'
import {
  HEARD_KEY,
  isStale,
  SERVICE_FILE,
  STARTED_KEY,
  STOP_PRESSED_KEY,
  WATCHDOG_KEY,
} from '../shared/hr'
import { cancelAlarms } from '../shared/alarm'
import { readRecord, writeRecord } from '../shared/record'

// Opened by the watchdog's alarm when the service is gone or silent: only a page is able to start it again
Page({
  build() {
    // Recorded first: the relay log then tells an alarm that never opened this page from a restart that failed
    writeRecord(WATCHDOG_KEY, {
      ...readRecord(WATCHDOG_KEY),
      opened: new Time().getTime(),
    })
    // Stop on the phone cancels the alarms from the service. Should that fail, finish the job here
    const stoppedAt = new LocalStorage().getItem(STOP_PRESSED_KEY) || 0
    if (stoppedAt > (readRecord(STARTED_KEY)?.at || 0)) {
      cancelAlarms()
      return exit()
    }
    const { width, height } = getDeviceInfo()
    const text = hmUI.createWidget(hmUI.widget.TEXT, {
      x: 0,
      y: 0,
      w: width,
      h: height,
      text_size: 32,
      color: 0xff_ff_ff,
      align_h: hmUI.align.CENTER_H,
      align_v: hmUI.align.CENTER_V,
      text: 'HR OSC\nRestarting',
    })
    const finish = (result, delay) => {
      console.log(`restart from the alarm: ${result}`)
      writeRecord(WATCHDOG_KEY, {
        ...readRecord(WATCHDOG_KEY),
        restart: new Time().getTime(),
        result,
      })
      text.setProperty(hmUI.prop.TEXT, `HR OSC\nRestart ${result}`)
      setTimeout(exit, delay)
    }
    const running = getAllAppServices().some((file) =>
      String(file).includes(SERVICE_FILE)
    )
    let restarted = false
    const restart = () => {
      if (restarted) return
      restarted = true
      writeRecord(STARTED_KEY, { at: new Time().getTime() })
      const code = start({
        file: SERVICE_FILE,
        param: 'alarm',
        complete_func: ({ result }) =>
          finish(result ? 'ok' : 'failed', result ? 2000 : 10_000),
      })
      if (code !== 0) finish(`error ${code}`, 10_000)
    }
    if (!running) return restart()
    const heard = readRecord(HEARD_KEY)
    if (!isStale(heard, new Time().getTime())) return finish('not needed', 1000)
    // Lets the service record that this page ended it, not the watch
    writeRecord(WATCHDOG_KEY, {
      ...readRecord(WATCHDOG_KEY),
      wakeStop: new Time().getTime(),
    })
    // The OS list can name a service that is gone, and stopping it is refused: start in any case
    const code = stop({ file: SERVICE_FILE, complete_func: restart })
    if (code !== 0) return restart()
    // A service that is already gone may never report that it stopped
    setTimeout(restart, 5000)
  },
})
