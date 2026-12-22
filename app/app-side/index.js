import { BaseSideService } from '@zeppos/zml/base-side'
import {
  DEBUG_KEY,
  DEFAULT_URL,
  DIAG_KEY,
  EVENTS_KEY,
  PING_KEY,
  SEND_LOG_KEY,
  STATE_KEY,
  URL_KEY,
} from '../shared/url'
import { exportText } from '../shared/view'

const errorText = (e) => String((e && e.message) || JSON.stringify(e))

AppSideService(
  BaseSideService({
    onInit() {
      this.record('side service started')
      this.ping()
    },
    onSettingsChange(event) {
      if (event && event.key === PING_KEY) this.ping()
      if (event && event.key === SEND_LOG_KEY) this.sendLog()
    },
    // The page asks what the watch service last told the phone. Ages avoid comparing the two clocks
    onRequest(data, res) {
      if (!data || data.method !== 'STATE') return res('unknown method')
      const s = JSON.parse(this.settings.getItem(STATE_KEY) || '{}')
      const ago = (at) => (at ? Date.now() - at : null)
      res(null, {
        heard: ago(s.watchAt),
        sent: ago(s.sentAt),
        // Matched by run: an earlier run's end signal can arrive after the next run's first report
        stopped: !!s.stoppedRun && s.stoppedRun === s.run,
        measuring: !!s.measuring,
        error: s.send?.error || '',
      })
    },
    onCall(data) {
      if (data && data.method === 'STOPPED') {
        // The same run can report its end twice
        if (data.run && data.run === this.lastStoppedRun) return
        this.lastStoppedRun = data.run
        this.update({ stoppedRun: data.run })
        return this.record(
          `watch service destroyed ${data.reason} (run of ${new Date(data.run).toTimeString().slice(0, 8)})`,
          EVENTS_KEY
        )
      }
      if (!data || data.method !== 'HR') return
      // The watch repeats this until it gets a reply, so record it once
      if (data.prev && data.prev !== this.lastPrev) {
        this.lastPrev = data.prev
        this.record(`watch restarted: ${data.prev}`, EVENTS_KEY)
      }
      const { hr } = data
      this.record(hr ? `received hr=${hr}` : 'no measurement')
      // The watch repeats lines until it gets a reply, so skip the ones already recorded
      const logs = data.logs || []
      for (const [at, line] of logs) {
        if (at <= (this.lastLogAt || 0)) continue
        this.lastLogAt = at
        this.record(line)
      }
      this.update({
        watchAt: Date.now(),
        run: data.run,
        measuring: !!hr,
        ...(hr && { hr, hrAt: Date.now() }),
      })
      // No retry on failure: the next minute sends a newer value. Without a reading, only check the PC
      const request = hr
        ? this.send(this.url(), 'POST', { hr, ts: Date.now() })
        : this.send(this.healthUrl(), 'GET')
      request.then((error) => {
        this.record(`${hr ? 'POST' : 'CHECK'} ${error || 'OK'}`)
        this.update({
          send: { error, at: Date.now() },
          ...(hr && !error && { sentAt: Date.now() }),
        })
        this.call({
          method: 'HR_RESULT',
          ok: !error,
          error,
          debug: this.isDebug(),
        })
      })
    },
    isDebug() {
      return this.settings.getItem(DEBUG_KEY) === 'on'
    },
    healthUrl() {
      return this.url().replace(/\/hr$/, '/health')
    },
    url() {
      return this.settings.getItem(URL_KEY) || DEFAULT_URL
    },
    // Check that the phone can reach the PC, without the watch
    ping() {
      const id = this.settings.getItem(PING_KEY) || ''
      const url = this.healthUrl()
      this.send(url, 'GET').then((error) => {
        this.record(`GET ${JSON.stringify(url)} ${error || 'OK'}`)
        this.update({ test: { id, error, at: Date.now() } })
      })
    },
    // Saves the records as a text file next to the relay
    sendLog() {
      const log = exportText((key) => this.settings.getItem(key))
      this.send(this.url().replace(/\/hr$/, '/log'), 'POST', { log }).then(
        (error) => this.update({ saved: { error, at: Date.now() } })
      )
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
    // Stops and restarts have their own key so that the per-minute entries do not push them out
    record(text, key = DIAG_KEY) {
      if (!this.isDebug()) return
      const now = new Date()
      const date = `${now.getMonth() + 1}/${now.getDate()} `
      const time = date + now.toTimeString().slice(0, 8)
      const old = this.settings.getItem(key)
      // Enough for more than a day: up to three lines a minute, and far fewer stops
      let lines = [`${time} ${text}`, ...(old ? old.split('\n') : [])].slice(
        0,
        key === EVENTS_KEY ? 200 : 5000
      )
      // The storage quota is not documented: drop the older half until it fits
      for (; lines.length > 0; lines = lines.slice(0, lines.length >> 1)) {
        try {
          return this.settings.setItem(key, lines.join('\n'))
        } catch (error) {
          console.log(`record failed: ${error}`)
        }
      }
    },
  })
)
