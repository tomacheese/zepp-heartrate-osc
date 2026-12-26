import { cancel, getAllAlarms, REPEAT_MINUTE, set } from '@zos/alarm'

export const ACTIVE_MINUTES = 1
export const IDLE_MINUTES = 10 // between checks while VRChat is not running
const WATCHDOG_FILE = 'app-service/watchdog'

export const cancelAlarms = () => {
  for (const id of getAllAlarms()) cancel(id)
}

// One repeating alarm, which also survives a reboot
export const setAlarm = (minutes) => {
  cancelAlarms()
  return set({
    url: WATCHDOG_FILE,
    delay: minutes * 60,
    store: true,
    repeat_type: REPEAT_MINUTE,
    repeat_period: minutes,
    repeat_duration: 1,
  })
}
