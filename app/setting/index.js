import {
  DEFAULT_URL,
  DIAG_KEY,
  EVENTS_KEY,
  PING_KEY,
  STATE_KEY,
  URL_KEY,
} from '../shared/url'
import { describeError, describeLine, urlProblem } from '../shared/view'

// Sizes and type follow Material 3 list items and section headers; the blue is the accent of melianmiko/ZeppOS-Libraries
const INK = '#1d1b20'
const SUB = '#49454f'
const RULE = '1px solid #cac4d0'
const ACCENT = '#0099ff'
const BODY = { fontSize: '16px', lineHeight: '24px', fontWeight: '400' }
const SUPPORT = { fontSize: '12px', lineHeight: '16px', color: SUB }
// Same height and padding for every row
const ROW = { minHeight: '56px', boxSizing: 'border-box', padding: '12px 16px' }

const text = (value, style) =>
  View({ style: { ...BODY, color: INK, wordBreak: 'break-all', ...style } }, [
    value,
  ])
const row = (children) =>
  View(
    {
      style: {
        ...ROW,
        borderBottom: RULE,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
      },
    },
    children
  )
// Name on the left, value on the right, optional small supporting text below
const item = (name, value, support) =>
  row([
    View(
      {
        style: {
          display: 'flex',
          justifyContent: 'space-between',
          gap: '12px',
        },
      },
      [
        text(name, { flexShrink: '0' }),
        text(value, { color: SUB, textAlign: 'right' }),
      ]
    ),
    ...(support ? [text(support, { ...SUPPORT, marginTop: '4px' })] : []),
  ])
// Actions can be tapped anywhere on the row
const ACTION = {
  ...ROW,
  ...BODY,
  padding: '16px', // centers 24px text in a 56px row
  display: 'block',
  width: '100%',
  margin: '0',
  textAlign: 'left',
  color: ACCENT,
  fontFamily: 'inherit',
  background: 'none',
  border: 'none',
  borderRadius: '0',
  boxShadow: 'none',
}
const actionRow = (control) =>
  View({ style: { borderBottom: RULE } }, [control])
// A record shows its time above and its text below
const record = (recordLine) => {
  const [, time, body] = recordLine.match(
    /^((?:\d+\/\d+ )?\d\d:\d\d:\d\d) (.*)$/
  ) || [null, '', recordLine]
  return row([
    text(time, SUPPORT),
    text(body, { fontSize: '14px', lineHeight: '20px', marginTop: '4px' }),
  ])
}
const group = (title, children) =>
  View({}, [
    View({ style: { padding: '32px 16px 8px', borderBottom: RULE } }, [
      text(title, { ...SUPPORT, fontWeight: '500' }),
    ]),
    ...children,
  ])
const clock = (at) => new Date(at).toTimeString().slice(0, 8)

function statusRows(state) {
  const { hr, hrAt, send } = state
  // The watch sends every minute, so warn after a gap of more than 3 minutes
  const stale = hrAt && Date.now() - hrAt > 3 * 60 * 1000
  return [
    item('心拍', hr ? String(hr) : 'まだ届いていません'),
    ...(hrAt
      ? [
          item(
            '時計から受信',
            clock(hrAt),
            stale
              ? '3 分以上、時計から届いていません。時計の画面を確認してください'
              : ''
          ),
        ]
      : []),
    item(
      'PC への送信',
      send
        ? `${send.error ? '失敗' : '成功'} ${clock(send.at)}`
        : 'まだありません',
      send && send.error ? describeError(send.error) : ''
    ),
  ]
}

function testRow(test, ping) {
  if (ping && (!test || test.id !== ping)) {
    return Date.now() - Number(ping) < 20_000
      ? item(
          '結果',
          '確認中です…',
          '変わらないときは、この画面を開き直してください'
        )
      : item(
          '結果',
          '返事がありません',
          'Zepp アプリを開き直して、もう一度押してください'
        )
  }
  if (!test) return item('結果', 'まだ試していません')
  return item(
    '結果',
    `${test.error ? '失敗' : '成功'} ${clock(test.at)}`,
    test.error ? describeError(test.error) : 'PC に届きました'
  )
}

AppSettingsPage({
  build({ settingsStorage }) {
    const url = settingsStorage.getItem(URL_KEY) || DEFAULT_URL
    const urlNote =
      urlProblem(url) ||
      (url === DEFAULT_URL
        ? '初期値のままです。PC のアドレスに変えてください'
        : '保存されています')
    const state = JSON.parse(settingsStorage.getItem(STATE_KEY) || '{}')
    const records = (key, count) => {
      const lines = (settingsStorage.getItem(key) || '')
        .split('\n')
        .filter(Boolean)
        .slice(0, count)
      return lines.length > 0
        ? lines.map((l) => record(describeLine(l)))
        : [row([text('ありません', { color: SUB })])]
    }

    return View({ style: { background: '#ffffff', paddingBottom: '32px' } }, [
      group('現在の状態', statusRows(state)),
      group('接続先（PC の中継ソフト）', [
        row([
          text('URL'),
          text(url, { ...SUPPORT, marginTop: '4px' }),
          text(urlNote, { ...SUPPORT, marginTop: '4px' }),
        ]),
        actionRow(
          TextInput({
            label: 'URL を編集',
            value: url,
            placeholder: DEFAULT_URL,
            labelStyle: ACTION,
            // The URL is shown in the row above, so hide the value under the input
            subStyle: { display: 'none' },
            onChange: (value) => settingsStorage.setItem(URL_KEY, value.trim()),
          })
        ),
      ]),
      group('接続テスト（時計は使いません）', [
        actionRow(
          Button({
            label: 'PC につながるか試す',
            style: ACTION,
            onClick: () =>
              settingsStorage.setItem(PING_KEY, String(Date.now())),
          })
        ),
        testRow(state.test, settingsStorage.getItem(PING_KEY)),
      ]),
      group('停止と再開の記録', records(EVENTS_KEY, 8)),
      group('直近の動き', records(DIAG_KEY, 5)),
    ])
  },
})
