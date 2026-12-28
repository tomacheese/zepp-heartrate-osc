import { cancel, getAllAlarms, REPEAT_MINUTE, set } from '@zos/alarm'

// Minutes until the alarm fires unless the service moves it on. Every firing wakes the screen, also while
// the service runs, so a running service sets it again every few minutes
export const ACTIVE_MINUTES = 3
export const IDLE_MINUTES = 10 // between checks while VRChat is not running
// A page, not a service: on the Bip 6 (firmware 4.6.0.3) an alarm was never seen to run a service.
// The running service keeps moving the alarm ahead, so the page opens only once the service is gone
const WATCHDOG_FILE = 'page/wake'

export const ownAlarms = () => getAllAlarms()

export const cancelAlarms = () => {
  for (const id of ownAlarms()) cancel(id)
}

// One repeating alarm, which also survives a reboot
export const setAlarm = (minutes) => {
  const old = ownAlarms()
  const id = set({
    url: WATCHDOG_FILE,
    delay: minutes * 60,
    store: true,
    repeat_type: REPEAT_MINUTE,
    repeat_period: minutes,
    repeat_duration: 1,
  })
  // 0 means the alarm was not created: keep the old one then
  if (id) for (const alarm of old) cancel(alarm)
  return id
}
