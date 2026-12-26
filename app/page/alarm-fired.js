import { getDeviceInfo } from '@zos/device'
import { exit } from '@zos/router'
import { Time } from '@zos/sensor'
import * as hmUI from '@zos/ui'
import { fired } from '../shared/alarm-test'
import { lifecycle } from '../shared/events'
import { sendNow } from '../shared/send-now'

// Page target of the alarm test
Page({
  build() {
    const now = new Time().getTime()
    const line = fired('fired', now)
    const { width, height } = getDeviceInfo()
    hmUI.createWidget(hmUI.widget.TEXT, {
      x: 0,
      y: 0,
      w: width,
      h: height,
      text_size: 32,
      color: 0xff_ff_ff,
      align_h: hmUI.align.CENTER_H,
      align_v: hmUI.align.CENTER_V,
      text: 'HR OSC\nAlarm test',
    })
    sendNow(now, line)
    setTimeout(exit, 8000)
  },
  onDestroy() {
    lifecycle('page name=fired ev=destroy')
  },
})
