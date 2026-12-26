import { BaseSideService } from '@zeppos/zml/base-side'
import {
  DEBUG_KEY,
  DEFAULT_URL,
  DIAG_KEY,
  EVENTS_KEY,
  PING_KEY,
  SEND_LOG_KEY,
  STATE_KEY,
  STOP_KEY,
  URL_KEY,
} from '../shared/url'
import { exportText, missedMinutes } from '../shared/view'

// The service is not ended for a missing VRChat this long after the person started it
const GRACE_MS = 10 * 60_000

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
    onCall(data) {
      // From an alarm test target itself
      if (data && data.method === 'ALARM') return this.forward(data.events)
      if (data && data.method === 'STOPPED') {
        // The same run can report its end twice
        if (data.run && data.run === this.lastStoppedRun) return
        this.lastStoppedRun = data.run
        this.update({
          ended: { run: data.run, byStop: data.reason === 'by Stop' },
        })
        // The relay keeps the end of each run, also when nobody reads the phone or the Bridge
        if (data.diag) {
          this.send(
            `${this.healthUrl()}?run=${data.run}&diag=${encodeURIComponent(data.diag)}`,
            'GET'
          )
        }
        return this.record(
          `watch service destroyed ${data.reason} (run of ${new Date(data.run).toTimeString().slice(0, 8)}, ${data.press})`,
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
      this.forward(
        (data.events || []).map((e) => ({ ...e, text: `${e.text} by=service` }))
      )
      // The phone's own note of which run sent it and why: the watch's lines can be lost
      const from = `(run ${new Date(data.run).toTimeString().slice(0, 8)} by ${data.by}, ${data.trigger})`
      this.record(`${hr ? `received hr=${hr}` : 'no measurement'} ${from}`)
      // The watch repeats lines until it gets a reply, so skip the ones already recorded
      const logs = data.logs || []
      for (const [at, line] of logs) {
        if (at <= (this.lastLogAt || 0)) continue
        this.lastLogAt = at
        this.record(line)
      }
      // The relay logs these: the same run before and after a gap means the service did not end
      const source = {
        run: data.run,
        missed: missedMinutes(this.state(), data.run, Date.now()),
        ...(Number.isSafeInteger(data.battery) && { battery: data.battery }),
        ...(data.diag && { diag: data.diag }),
      }
      this.update({
        watchAt: Date.now(),
        run: data.run,
        // A message proves that the service is alive, whatever end was reported before
        ended: undefined,
        measuring: !!hr,
        ...(hr && { hr, hrAt: Date.now() }),
      })
      // No retry on failure: the next minute sends a newer value. Without a reading, only check the PC
      const request = hr
        ? this.send(this.url(), 'POST', { hr, ts: Date.now(), ...source })
        : this.send(
            `${this.healthUrl()}?run=${source.run}&missed=${source.missed}${'battery' in source ? `&battery=${source.battery}` : ''}${data.diag ? `&diag=${encodeURIComponent(data.diag)}` : ''}`,
            'GET'
          )
      request.then((error) => {
        // Send only while VRChat runs. 3 failures in a row count as not running: the PC may be off
        const fails = error ? (this.state().fails || 0) + 1 : 0
        const started = data.by !== 'alarm' && Date.now() - data.run < GRACE_MS
        const active = started || (error ? fails < 3 : this.vrchat !== false)
        // Only for a run that was already going when Stop was pressed: a later Start is not undone
        const stop = Number(this.settings.getItem(STOP_KEY)) > data.run
        this.update({ fails, idle: !active && !stop })
        this.record(`${hr ? 'POST' : 'CHECK'} ${error || 'OK'}`)
        this.update({ send: { error, at: Date.now() } })
        this.call({
          method: 'HR_RESULT',
          ok: !error,
          active,
          stop,
          error,
          debug: this.isDebug(),
        })
      })
    },
    // One relay log line per event of the watch, dated with `run`
    forward(events) {
      for (const { at, text } of events) {
        this.send(
          `${this.healthUrl()}?run=${at}&diag=${encodeURIComponent(text)}`,
          'GET'
        )
      }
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
    state() {
      return JSON.parse(this.settings.getItem(STATE_KEY) || '{}')
    },
    update(patch) {
      this.settings.setItem(
        STATE_KEY,
        JSON.stringify({ ...this.state(), ...patch })
      )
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
        .then((r) => {
          if (r.status !== 200) return `HTTP ${r.status}`
          const reply = typeof r.body === 'string' ? JSON.parse(r.body) : r.body
          this.vrchat = reply?.vrchat
          return ''
        })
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
