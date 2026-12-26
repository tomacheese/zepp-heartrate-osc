import { appPlugin } from '@zeppos/zml/3.0/module/messaging/plugin/app'
import { HEARD_KEY, STALE_MS } from './hr'
import { readRecord } from './record'

// From an alarm target straight to the phone. Not while the heart rate service reports:
// a second connection can cut off the one it sends through
export const sendNow = (at, text) => {
  const heard = readRecord(HEARD_KEY)
  if (heard && at - heard.at <= STALE_MS) return
  try {
    const zml = { ...appPlugin(), globalData: {}, onCall() {} }
    zml.onCreate()
    zml.messaging
      .call({ method: 'ALARM', events: [{ at, text: `${text} by=self` }] })
      .catch((error) => console.log(`send failed: ${error}`))
  } catch (error) {
    console.log(`send failed: ${error}`)
  }
}
