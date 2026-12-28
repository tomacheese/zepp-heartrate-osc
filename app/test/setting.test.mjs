// Checks what the settings page shows (Zepp UI components are stubbed)
import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from './resolve.mjs'
import { describeLine, missedMinutes, urlProblem } from '../shared/view.js'

register()

test('urlProblem', () => {
  assert.equal(urlProblem('http://192.0.2.10:8787/hr'), '')
  assert.equal(urlProblem('http://relay.local:8787/hr'), '')
  for (const bad of [
    '',
    '192.0.2.10:8787/hr',
    'http://192.0.2.10/hr',
    'http://192.0.2.10:8787',
    'http://192.0.2.300:8787/hr',
    'http://192.0.2.10:99999/hr',
    'http：//192.0.2.10:8787/hr',
  ])
    assert.notEqual(urlProblem(bad), '', bad)
})

test('records are shown in plain words', () => {
  assert.equal(
    describeLine(
      '12/23 00:10:00 watch restarted: last 21:50 step=calling no onDestroy'
    ),
    '12/23 00:10:00 The watch service restarted. The previous run was last seen at 21:50 while sending, and it stopped without an end signal'
  )
  assert.match(
    describeLine('20:02:43 POST Invalid Request (10.0s)'),
    /No answer from the PC/
  )
  assert.equal(
    describeLine('20:02:33 received hr=83'),
    '20:02:33 Received heart rate 83'
  )
})

test('settings page', async () => {
  let page
  const el = (...args) => args
  Object.assign(globalThis, {
    AppSettingsPage: (o) => (page = o),
    Section: el,
    View: el,
    Text: el,
    TextInput: el,
    Button: el,
  })
  await import('../setting/index.js')
  const render = (store) =>
    JSON.stringify(
      page.build({
        settingsStorage: { getItem: (k) => store[k], setItem() {} },
      })
    )

  const empty = render({})
  assert.match(empty, /Stop sending/)
  assert.ok(!empty.includes('Requested'))
  const asked = (ended) =>
    render({ stop: '2', state: JSON.stringify({ run: 1, ended }) })
  assert.match(asked(), /Requested/)
  assert.ok(!asked({ run: 1, byStop: true }).includes('Requested'))
  assert.match(empty, /This is the default/)
  assert.match(empty, /Not tested yet/)
  assert.match(empty, /Not started/)
  assert.match(empty, /Debug mode: Off/)
  assert.ok(!empty.includes('Recent activity'))

  const at = Date.now()
  const full = render({
    debug: 'on',
    url: 'http://192.0.2.10:8787/hr',
    ping: '1',
    state: JSON.stringify({
      hr: 67,
      hrAt: at,
      watchAt: at,
      measuring: true,
      send: { error: 'HTTP 404', at },
      test: { id: '1', error: '', at },
    }),
    events: '12/23 00:10:00 watch service destroyed',
    diag: [1, 2, 3, 4, 5, 6]
      .map((n) => `20:02:3${n} received hr=6${n}`)
      .join('\n'),
  })
  for (const text of [
    '"67"',
    '"Failed ',
    'HTTP 404',
    'The PC was reached',
    'The watch service ended',
    'Received heart rate 61',
    '"20:02:31"',
    'http://192.0.2.10:8787/hr',
  ]) {
    assert.ok(full.includes(text), text)
  }
  assert.ok(!full.includes('received') && !full.includes('destroyed'))
  assert.ok(
    full.includes('Received heart rate 65') &&
      !full.includes('Received heart rate 66')
  ) // only the latest 5
  assert.ok(!full.includes('"Destination"'))
  assert.match(render({ ping: String(at) }), /Checking/)
  const exported = render({
    debug: 'on',
    showLog: 'on',
    events: '12/23 00:10:00 watch service destroyed by the watch',
    diag: '12/23 00:11:00 POST OK\n12/23 00:10:30 received hr=70',
  })
  assert.match(exported, /Stop was not pressed/)
  assert.ok(
    exported.includes(String.raw`received hr=70\n12/23 00:11:00 POST OK`)
  )

  const old = at - 5 * 60 * 1000
  const gone = render({
    state: JSON.stringify({ hr: 67, hrAt: old, watchAt: old, measuring: true }),
  })
  assert.match(gone, /Lost contact/)
  assert.match(gone, /Last value 67/)
  const off = render({
    state: JSON.stringify({ hr: 67, hrAt: old, watchAt: at, measuring: false }),
  })
  assert.match(off, /Not measuring/)
  assert.match(off, /"--"/)
})

test('the watch row tells waiting for VRChat apart from an end', async () => {
  let page
  globalThis.AppSettingsPage = (o) => (page = o)
  await import('../setting/index.js?watch-row')
  const render = (state) =>
    JSON.stringify(
      page.build({
        settingsStorage: {
          getItem: (k) => (k === 'state' ? JSON.stringify(state) : undefined),
          setItem() {},
        },
      })
    )
  const ended = { watchAt: Date.now(), run: 1, ended: { run: 1 } }
  assert.match(render({ ...ended, idle: true }), /open the app on the watch/)
  assert.match(
    render({ watchAt: Date.now(), idle: true }),
    /Waiting for VRChat/
  )
  assert.match(render(ended), /open the app on the watch/)
})

test('missedMinutes counts the silent minutes of the same run', () => {
  const state = { run: 1, watchAt: 1_000_000 }
  const after = (ms, run = 1) => missedMinutes(state, run, state.watchAt + ms)
  assert.equal(after(70_000), 0)
  assert.equal(after(5 * 60_000 + 2000), 4)
  assert.equal(after(5 * 60_000, 2), 0)
  assert.equal(missedMinutes({}, 1, 1_000_000), 0)
})
