import { BaseSideService } from '@zeppos/zml/base-side'
import { DEFAULT_URL, PING_KEY, STATE_KEY, URL_KEY } from '../shared/url'

const errorText = (e) => String((e && e.message) || JSON.stringify(e))

AppSideService(
  BaseSideService({
    onInit() {
      this.ping()
    },
    onSettingsChange(event) {
      if (event && event.key === PING_KEY) this.ping()
    },
    onCall(data) {
      if (!data || data.method !== 'HR') return
      this.update({ hr: data.hr, hrAt: Date.now() })
      // No retry on failure: the next minute sends a newer value
      this.send(this.url(), 'POST', { hr: data.hr, ts: Date.now() }).then(
        (error) => {
          this.update({ send: { error, at: Date.now() } })
          this.call({ method: 'HR_RESULT', ok: !error, error })
        }
      )
    },
    url() {
      return this.settings.getItem(URL_KEY) || DEFAULT_URL
    },
    // Check that the phone can reach the PC, without the watch
    ping() {
      const id = this.settings.getItem(PING_KEY) || ''
      const url = this.url().replace(/\/hr$/, '/health')
      this.send(url, 'GET').then((error) => {
        this.update({ test: { id, error, at: Date.now() } })
      })
    },
    update(patch) {
      const state = JSON.parse(this.settings.getItem(STATE_KEY) || '{}')
      this.settings.setItem(STATE_KEY, JSON.stringify({ ...state, ...patch }))
    },
    // Resolves to an empty string on success, or to the reason of the failure
    send(url, method, body) {
      const options = { url, method }
      if (body) {
        options.headers = { 'Content-Type': 'application/json' }
        options.body = JSON.stringify(body)
      }
      const started = Date.now()
      // Zepp does not document Promise.try support for the Side Service
      // eslint-disable-next-line unicorn/prefer-promise-try
      return new Promise((resolve) => resolve(this.fetch(options)))
        .then((r) => (r.status === 200 ? '' : `HTTP ${r.status}`))
        .catch(
          // Zepp reports "Invalid Request" even when the PC simply does not answer, so include the elapsed time
          (error) =>
            `${errorText(error)} (${((Date.now() - started) / 1000).toFixed(1)}s)`
        )
    },
  })
)
