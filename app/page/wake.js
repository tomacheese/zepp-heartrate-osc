import { getAllAppServices, start } from '@zos/app-service'
import { getDeviceInfo } from '@zos/device'
import { exit } from '@zos/router'
import { Time } from '@zos/sensor'
import { LocalStorage } from '@zos/storage'
import * as hmUI from '@zos/ui'
import { SERVICE_FILE, WATCHDOG_KEY } from '../shared/hr'

// Opened by the watchdog's alarm when the service is gone: only a page is able to start it again
Page({
  build() {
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
      try {
        const storage = new LocalStorage()
        storage.setItem(WATCHDOG_KEY, {
          ...storage.getItem(WATCHDOG_KEY),
          restart: new Time().getTime(),
          result,
        })
      } catch (error) {
        console.log(`save failed: ${error}`)
      }
      text.setProperty(hmUI.prop.TEXT, `HR OSC\nRestart ${result}`)
      setTimeout(exit, delay)
    }
    const running = getAllAppServices().some((file) =>
      String(file).includes(SERVICE_FILE)
    )
    if (running) return finish('not needed', 1000)
    const code = start({
      file: SERVICE_FILE,
      param: 'alarm',
      complete_func: ({ result }) =>
        finish(result ? 'ok' : 'failed', result ? 2000 : 10_000),
    })
    if (code !== 0) finish(`error ${code}`, 10_000)
  },
})
