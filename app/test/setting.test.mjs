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
    '12/23 00:10:00 時計の常駐が再開。前回は 21:50 の「送信の途中」が最後で、終了の合図なしで止まっていました'
  )
  assert.match(
    describeLine('20:02:43 POST Invalid Request (10.0s)'),
    /PC から返事がありません/
  )
  assert.equal(
    describeLine('20:02:33 received hr=83'),
    '20:02:33 心拍 83 を受信'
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
  assert.match(empty, /まだ届いていません/)
  assert.match(empty, /初期値のままです/)
  assert.match(empty, /まだ試していません/)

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
    '"失敗 ',
    '番号 404',
    'PC に届きました',
    '時計の常駐が終了',
    '心拍 61 を受信',
    '"20:02:31"',
    'http://192.0.2.10:8787/hr',
  ]) {
    assert.ok(full.includes(text), text)
  }
  assert.ok(!full.includes('received') && !full.includes('destroyed'))
  assert.ok(full.includes('心拍 65 を受信') && !full.includes('心拍 66 を受信')) // only the latest 5
  assert.ok(!full.includes('"接続先"'))
  assert.match(render({ ping: String(at) }), /確認中です/)
})
