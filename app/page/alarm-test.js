import { getDeviceInfo } from '@zos/device'
import { Time } from '@zos/sensor'
import * as hmUI from '@zos/ui'
import { startTest } from '../shared/alarm-test'
import { lifecycle, readEvents } from '../shared/events'

// Registers the test alarms and shows what has fired
Page({
  build() {
    lifecycle('page name=test ev=built')
    const { width, height } = getDeviceInfo()
    const style = {
      x: 20,
      w: width - 40,
      text_size: 20,
      color: 0xff_ff_ff,
      align_h: hmUI.align.CENTER_H,
      text_style: hmUI.text_style.WRAP,
    }
    const list = hmUI.createWidget(hmUI.widget.TEXT, {
      ...style,
      y: 40,
      h: height - 140,
      text: '',
    })
    const show = () => {
      const events = ['once', 'repeat', 'fired'].flatMap((file) =>
        readEvents(file)
      )
      events.sort((a, b) => b.at - a.at)
      const lines = events
        .slice(0, 6)
        .map((e) => e.text.replace('alarmtest kind=', ''))
      list.setProperty(hmUI.prop.TEXT, lines.join('\n') || 'Nothing fired yet')
    }
    hmUI.createWidget(hmUI.widget.BUTTON, {
      x: 55,
      y: height - 90,
      w: width - 110,
      h: 70,
      radius: 35,
      text_size: 28,
      normal_color: 0x1a_4f_7f,
      press_color: 0x44_44_44,
      text: 'Set alarms',
      click_func: () => {
        const ids = startTest(new Time().getTime())
        const failed = Object.values(ids).includes(0)
        hmUI.showToast({ text: failed ? 'alarm failed' : 'Alarms set' })
      },
    })
    show()
  },
  onDestroy() {
    lifecycle('page name=test ev=destroy')
  },
})
