import { cancel, getAllAlarms, REPEAT_MINUTE, set } from '@zos/alarm'
import { releaseTestId, testIds } from './alarm-test'

export const ACTIVE_MINUTES = 1
export const IDLE_MINUTES = 10 // between checks while VRChat is not running
const WATCHDOG_FILE = 'app-service/watchdog'

// The alarm test's alarms are not the app's: they neither mean Start nor go away with Stop
export const ownAlarms = () => {
  const test = testIds()
  return getAllAlarms().filter((id) => !test.includes(id))
}

export const cancelAlarms = () => {
  for (const id of ownAlarms()) cancel(id)
}

// One repeating alarm, which also survives a reboot
export const setAlarm = (minutes) => {
  cancelAlarms()
  const id = set({
    url: WATCHDOG_FILE,
    delay: minutes * 60,
    store: true,
    repeat_type: REPEAT_MINUTE,
    repeat_period: minutes,
    repeat_duration: 1,
  })
  releaseTestId(id)
  return id
}
