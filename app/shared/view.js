// Messages for the settings page: URL problems, send errors and debug records
import { DIAG_KEY, EVENTS_KEY } from './url.js'

// Whole minutes in which nothing arrived from the same run of the watch service, before this message
export function missedMinutes(state, run, now) {
  return state.watchAt && state.run === run
    ? Math.max(0, Math.round((now - state.watchAt) / 60_000) - 1)
    : 0
}

export function urlProblem(url) {
  if (!url) return 'The URL is empty'
  if (/[^\x21-\x7E]/.test(url)) return 'Remove spaces and full-width characters'
  if (!/^https?:\/\//.test(url)) return 'Start the URL with http://'
  const m = url.match(/^https?:\/\/([^/:]+)(?::(\d+))?(\/.*)?$/)
  if (!m) return 'Enter a URL like http://192.0.2.10:8787/hr'
  if (
    /^[\d.]+$/.test(m[1]) &&
    !/^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/.test(m[1])
  ) {
    return 'Check the numbers of the IP address'
  }
  if (!m[2]) return 'The port number is missing (usually :8787)'
  if (Number(m[2]) < 1 || Number(m[2]) > 65_535)
    return 'The port number must be 1 to 65535'
  if (m[3] !== '/hr') return 'End the URL with /hr'
  return ''
}

// All records as plain text, oldest first
export function exportText(getItem) {
  // toReversed() is too new for the phone's engine
  const lines = (key) =>
    // eslint-disable-next-line unicorn/no-array-reverse
    (getItem(key) || '').split('\n').filter(Boolean).reverse()
  return [
    '== Stops and restarts',
    ...lines(EVENTS_KEY),
    '== Activity',
    ...lines(DIAG_KEY),
  ].join('\n')
}

export function describeError(error) {
  const waited = error.match(/\((\d+(?:\.\d+)?)s\)$/)
  if (waited && Number(waited[1]) >= 9) {
    return 'No answer from the PC. Check that the relay is running, the firewall, and that both are on the same Wi-Fi'
  }
  const http = error.match(/^HTTP (\d+)$/)
  return http
    ? `The PC was reached but rejected the request (HTTP ${http[1]}). Check the URL`
    : `Could not connect (${error.replace(/ \([\d.]+s\)$/, '')})`
}

const STEPS = {
  read: 'after reading the heart rate',
  calling: 'while sending',
  called: 'while waiting for a reply',
  replied: 'while waiting for the next send',
  call: 'after a failed send',
  receive: 'after a failed receive',
  tick: 'after a processing error',
}

export function describeLine(line) {
  const m = line.match(/^((?:\d+\/\d+ )?\d\d:\d\d:\d\d) (.*)$/)
  if (!m) return line
  const [, time, text] = m
  if (text === 'side service started') return `${time} The phone side started`
  const ended = text.match(
    /^watch service destroyed(?: by (Stop|the watch))?(?: \(run of ([^,)]+)(?:, ([^)]*))?\))?$/
  )
  if (ended) {
    const by = ended[1] === 'Stop' ? 'Stop was pressed' : 'Stop was not pressed'
    const run = ended[2] ? `, started ${ended[2]}` : ''
    const press = ended[3] ? `, ${ended[3]}` : ''
    return `${time} The watch service ended${ended[1] ? ` (${by})` : ''}${run}${press}`
  }
  let r
  if (
    (r = text.match(
      /^watch restarted: last (\d\d:\d\d) step=(\w+) (no )?onDestroy$/
    ))
  ) {
    const how = r[3]
      ? 'it stopped without an end signal'
      : 'it sent an end signal'
    return `${time} The watch service restarted. The previous run was last seen at ${r[1]} ${STEPS[r[2]] || 'at an unknown step'}, and ${how}`
  }
  if ((r = text.match(/^no measurement( \(.*\))?$/)))
    return `${time} The watch has no current measurement${r[1] || ''}`
  if ((r = text.match(/^CHECK (.*)$/))) {
    return `${time} ${r[1] === 'OK' ? 'The PC is reachable' : `Could not reach the PC: ${describeError(r[1])}`}`
  }
  if ((r = text.match(/^received hr=(\d+)( \(.*\))?$/)))
    return `${time} Received heart rate ${r[1]}${r[2] || ''}`
  if ((r = text.match(/^POST (.*)$/))) {
    return `${time} ${r[1] === 'OK' ? 'Sent to the PC' : `Could not send to the PC: ${describeError(r[1])}`}`
  }
  if ((r = text.match(/^GET "[^"]*" (.*)$/))) {
    return `${time} Connection test ${r[1] === 'OK' ? 'succeeded' : `failed: ${describeError(r[1])}`}`
  }
  return line
}
