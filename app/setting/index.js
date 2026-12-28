import {
  DEBUG_KEY,
  DEFAULT_URL,
  DIAG_KEY,
  EVENTS_KEY,
  PING_KEY,
  SEND_LOG_KEY,
  SHOW_LOG_KEY,
  STATE_KEY,
  STOP_KEY,
  URL_KEY,
} from '../shared/url'
import {
  describeError,
  describeLine,
  exportText,
  urlProblem,
} from '../shared/view'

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
  View({ style: { ...BODY, color: INK, wordBreak: 'break-word', ...style } }, [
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

// What the watch service is doing, as far as the phone has heard, and what to do about it
function watchStatus({ watchAt, run, ended, idle, measuring, send }) {
  if (!watchAt) return ['Not started', 'Press Start on the watch']
  const last = `Last contact ${clock(watchAt)}`
  // Matched by run: an earlier run's end signal can arrive after the next run's first report
  if (ended && ended.run === run) {
    return ended.byStop
      ? ['Stopped', `Stop was pressed. ${last}`]
      : [
          'Ended by the watch',
          `If it does not come back within a few minutes, open the app on the watch. ${last}`,
        ]
  }
  // Without VRChat the watch sends only every 10 minutes, so this silence is not a lost contact
  if (idle && Date.now() - watchAt <= 12 * 60 * 1000) {
    return ['Waiting for VRChat', `The watch checks every 10 minutes. ${last}`]
  }
  // With a reading the watch reports every minute, without one only every 10 minutes
  if (Date.now() - watchAt > (measuring === false ? 12 : 3) * 60 * 1000) {
    return [
      'Lost contact',
      `${last}. Check Bluetooth. If it does not come back, press Start on the watch`,
    ]
  }
  if (!measuring) return ['Not measuring', last]
  return [send && !send.error ? 'Sending' : 'Connected', last]
}

function statusRows(state) {
  const { hr, hrAt, send } = state
  const [watch, watchNote] = watchStatus(state)
  const current = (watch === 'Sending' || watch === 'Connected') && hr
  return [
    item(
      'Heart rate',
      current ? String(hr) : '--',
      hrAt
        ? `${current ? 'Received' : `Last value ${hr} at`} ${clock(hrAt)}`
        : ''
    ),
    item('Watch', watch, watchNote),
    item(
      'Send to PC',
      send
        ? `${send.error ? 'Failed' : 'OK'} ${clock(send.at)}`
        : 'Nothing sent yet',
      send && send.error ? describeError(send.error) : ''
    ),
  ]
}

// Stop without reaching for the watch
function stopRows(settingsStorage, { run, since = run, ended }) {
  const pressed = Number(settingsStorage.getItem(STOP_KEY))
  const pending = pressed > since && !(ended && ended.run === run)
  return [
    actionRow(
      Button({
        label: 'Stop sending',
        style: ACTION,
        onClick: () => settingsStorage.setItem(STOP_KEY, String(Date.now())),
      })
    ),
    ...(pending
      ? [
          item(
            'Stop',
            'Requested',
            'The watch stops within a minute, or within 10 while there is nothing to send'
          ),
        ]
      : []),
  ]
}

function testRow(test, ping) {
  if (ping && (!test || test.id !== ping)) {
    return Date.now() - Number(ping) < 20_000
      ? item('Result', 'Checking…', 'If this does not change, reopen this page')
      : item('Result', 'No answer', 'Reopen the Zepp app and try again')
  }
  if (!test) return item('Result', 'Not tested yet')
  return item(
    'Result',
    `${test.error ? 'Failed' : 'OK'} ${clock(test.at)}`,
    test.error ? describeError(test.error) : 'The PC was reached'
  )
}

AppSettingsPage({
  build({ settingsStorage }) {
    const url = settingsStorage.getItem(URL_KEY) || DEFAULT_URL
    const urlNote =
      urlProblem(url) ||
      (url === DEFAULT_URL
        ? 'This is the default. Change it to the address of your PC'
        : 'Saved')
    const state = JSON.parse(settingsStorage.getItem(STATE_KEY) || '{}')
    const debug = settingsStorage.getItem(DEBUG_KEY) === 'on'
    const records = (key, count) => {
      const lines = (settingsStorage.getItem(key) || '')
        .split('\n')
        .filter(Boolean)
        .slice(0, count)
      return lines.length > 0
        ? lines.map((l) => record(describeLine(l)))
        : [row([text('None', { color: SUB })])]
    }

    const showLog = settingsStorage.getItem(SHOW_LOG_KEY) === 'on'
    const exportRows = () => [
      actionRow(
        Button({
          label: 'Save the records on the PC',
          style: ACTION,
          onClick: () =>
            settingsStorage.setItem(SEND_LOG_KEY, String(Date.now())),
        })
      ),
      ...(state.saved
        ? [
            item(
              'Saved on the PC',
              `${state.saved.error ? 'Failed' : 'OK'} ${clock(state.saved.at)}`,
              state.saved.error
                ? describeError(state.saved.error)
                : 'watch-records.log, next to the relay'
            ),
          ]
        : []),
      actionRow(
        Button({
          label: showLog ? 'Hide the text' : 'Show the records as text',
          style: ACTION,
          onClick: () =>
            settingsStorage.setItem(SHOW_LOG_KEY, showLog ? 'off' : 'on'),
        })
      ),
      ...(showLog
        ? [
            actionRow(
              TextInput({
                label: 'Open, select all and copy',
                value: exportText((key) => settingsStorage.getItem(key)),
                labelStyle: ACTION,
              })
            ),
          ]
        : []),
    ]

    return View({ style: { background: '#ffffff', paddingBottom: '32px' } }, [
      group('Current status', [
        ...statusRows(state),
        ...stopRows(settingsStorage, state),
      ]),
      group('Destination (relay on the PC)', [
        row([
          text('URL'),
          text(url, { ...SUPPORT, marginTop: '4px' }),
          text(urlNote, { ...SUPPORT, marginTop: '4px' }),
        ]),
        actionRow(
          TextInput({
            label: 'Edit URL',
            value: url,
            placeholder: DEFAULT_URL,
            labelStyle: ACTION,
            // The URL is shown in the row above, so hide the value under the input
            subStyle: { display: 'none' },
            onChange: (value) => settingsStorage.setItem(URL_KEY, value.trim()),
          })
        ),
      ]),
      group('Connection test (without the watch)', [
        actionRow(
          Button({
            label: 'Test the connection to the PC',
            style: ACTION,
            onClick: () =>
              settingsStorage.setItem(PING_KEY, String(Date.now())),
          })
        ),
        testRow(state.test, settingsStorage.getItem(PING_KEY)),
      ]),
      ...(debug
        ? [
            group('Stops and restarts', records(EVENTS_KEY, 8)),
            group('Recent activity', records(DIAG_KEY, 5)),
            group('Export', exportRows()),
          ]
        : []),
      group('Troubleshooting', [
        actionRow(
          Button({
            label: `Debug mode: ${debug ? 'On' : 'Off'}`,
            style: ACTION,
            onClick: () =>
              settingsStorage.setItem(DEBUG_KEY, debug ? 'off' : 'on'),
          })
        ),
      ]),
    ])
  },
})
