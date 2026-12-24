import { set } from '@zos/alarm'
import { getAllAppServices } from '@zos/app-service'
import { Time } from '@zos/sensor'
import { LocalStorage } from '@zos/storage'
import { log } from '@zos/utils'
import { SERVICE_FILE, WATCHDOG_KEY } from '../shared/hr'

const logger = log.getLogger('hr-watchdog')

// Single execution, woken by the alarm: start the heart rate service again if it is not running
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
    logger.log(`woke, service running: ${running}`)
    // A wake alarm set less than 125 s ago is still pending. A lost record only costs a spare alarm
    let pending = false
    record((old) => {
      pending = now - old.restart < 125_000
      return { count: old.count + 1, last: now }
    })
    if (running || pending) return
    // start() is refused here (error 255), so have a one-shot alarm open a page that calls it.
    // A service started soon after the system ended one is ended again within a second, so wait first
    const id = set({ url: 'page/wake', delay: 120 })
    logger.log(`asked for the page: ${id}`)
    record(() => ({ restart: now, result: id ? 'opening' : 'alarm failed' }))
  },
})
