// Checks what the settings page shows (Zepp UI components are stubbed)
import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from './resolve.mjs'
import { describeLine, urlProblem } from '../shared/view.js'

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
  assert.match(empty, /Not received yet/)
  assert.match(empty, /This is the default/)
  assert.match(empty, /Not tested yet/)

  const at = Date.now()
  const full = render({
    url: 'http://192.0.2.10:8787/hr',
    ping: '1',
    state: JSON.stringify({
      hr: 67,
      hrAt: at,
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
})
