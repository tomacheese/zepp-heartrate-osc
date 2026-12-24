import { set } from '@zos/alarm'
import { getAllAppServices } from '@zos/app-service'
import { Time } from '@zos/sensor'
import { LocalStorage } from '@zos/storage'
import { log } from '@zos/utils'
import { HEARD_KEY, isStale, SERVICE_FILE, WATCHDOG_KEY } from '../shared/hr'

const logger = log.getLogger('hr-watchdog')

// Single execution, woken by the alarm: restart the heart rate service if it is gone or silent
AppService({
  onInit() {
    const time = new Time()
    const record = (patch) => {
      try {
        const storage = new LocalStorage()
        const old = storage.getItem(WATCHDOG_KEY) || { count: 0 }
        storage.setItem(WATCHDOG_KEY, { ...old, ...patch(old) })
      } catch (error) {
        logger.log(`save failed: ${error}`)
      }
    }
    const now = time.getTime()
    const running = getAllAppServices().some((file) =>
      String(file).includes(SERVICE_FILE)
    )
    let heard
    try {
      heard = new LocalStorage().getItem(HEARD_KEY)
    } catch (error) {
      logger.log(`read failed: ${error}`)
    }
    const stale = running && isStale(heard, now)
    logger.log(`woke, service running: ${running}, silent: ${stale}`)
    // A wake alarm set less than 125 s ago is still pending. A lost record only costs a spare alarm.
    // A silent service that got no reply since its last restart waits 10 min: the phone may be away
    let skip = false
    record((old) => {
      skip =
        now - old.restart < 125_000 ||
        (stale && now - old.kicked < 600_000 && !(heard.reply > old.kicked))
      return { count: old.count + 1, last: now }
    })
    if (skip || (running && !stale)) return
    // start() is refused here (error 255), so have a one-shot alarm open a page that calls it.
    // A service started soon after the system ended one is ended again within a second, so wait first.
    // A silent one has not sent for 2 minutes already
    const id = set({ url: 'page/wake', delay: stale ? 5 : 120 })
    logger.log(`asked for the page: ${id}`)
    record(() => ({
      restart: now,
      result: id ? 'opening' : 'alarm failed',
      ...(stale && { kicked: now }),
    }))
  },
})
