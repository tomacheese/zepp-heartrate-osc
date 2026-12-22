// Checks what the settings page shows (Zepp UI components are stubbed)
import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from './resolve.mjs'
import { describeError, urlProblem } from '../shared/view.js'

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

test('describeError', () => {
  assert.match(
    describeError('Invalid Request (10.0s)'),
    /No answer from the PC/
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
  })
  for (const text of [
    '"67"',
    '"Failed ',
    'HTTP 404',
    'The PC was reached',
    'http://192.0.2.10:8787/hr',
  ]) {
    assert.ok(full.includes(text), text)
  }
  assert.ok(!full.includes('"Destination"'))
  assert.match(render({ ping: String(at) }), /Checking/)
})
