import { Time } from '@zos/sensor'
import { fired } from '../shared/alarm-test'
import { sendNow } from '../shared/send-now'

// Target of the alarm test: records that it ran, before anything that can fail
AppService({
  onInit() {
    const now = new Time().getTime()
    sendNow(now, fired('repeat', now))
  },
})
