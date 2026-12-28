export const SERVICE_FILE = 'app-service/hr'
export const STATUS_KEY = 'status'
export const STARTED_KEY = 'started' // file of the pages: {at: when start() was last called}
export const STOP_PRESSED_KEY = 'stopPressed' // written by the Stop button only
export const WATCHDOG_KEY = 'watchdog' // file: what the alarm-woken check did
// File of the service: {at: its start or the last reply, reply: last reply from the phone, link, sentAt, hr}
export const HEARD_KEY = 'heard'
export const STALE_MS = 2 * 60_000
// The watchdog waits longer before it restarts a silent service: a service can write only while the screen is off
export const RESTART_AFTER_MS = 2 * 60_000
export const isStale = (heard, now) =>
  !!heard && now - heard.at > RESTART_AFTER_MS
export const WANTED_KEY = 'wanted' // true from Start until Stop
export const DEBUG_KEY = 'debug' // the watch's copy of the phone's debug switch

// getLast() has no timestamp, so this long without a new measurement is taken as no longer measuring
export const MAX_UNCHANGED_MINUTES = 10
// The service saves every minute; an older status is out of date
export const STATUS_MAX_AGE_MS = 3 * 60_000

export const clock = (at) => new Date(at).toTimeString().slice(0, 5)

// Last state of the previous run. Without `destroyed`, it stopped without onDestroy
export function describeLastRun(s) {
  if (!s || !s.at) return ''
  return `last ${clock(s.at)} step=${s.step} ${s.destroyed ? 'onDestroy' : 'no onDestroy'}`
}

// For the debug records. An absent time may also mean that it could not be read
export function describeStopPress(at) {
  return at
    ? `last Stop press ${new Date(at).toTimeString().slice(0, 8)}`
    : 'no Stop press found'
}

// 0 means not measured, 255 means the measurement failed
export function isValidHr(hr) {
  return Number.isSafeInteger(hr) && hr > 0 && hr < 255
}

// Assume the watch is worn when the sensor cannot tell (0 means not worn)
function isWorn(wear) {
  try {
    return wear.getStatus() !== 0
  } catch {
    return true
  }
}

// Position of the newest measurement in getToday(), which moves on even when the value repeats; -1 if unknown.
// It lags the clock, so it is not a time of measurement
function newestIndex(heartRate) {
  try {
    const today = heartRate.getToday()
    let i = today.length - 1
    // eslint-disable-next-line unicorn/no-computed-property-existence-check -- looks for a non-zero value
    while (i >= 0 && !today[i]) i--
    return i
  } catch {
    return -1
  }
}

// `seen` remembers since when there has been no new measurement. `hr` is null without a current reading
export function readSensor(heartRate, wear, seen, now) {
  const last = heartRate.getLast()
  const worn = isWorn(wear)
  let next =
    !isValidHr(last) || seen?.hr === last ? seen : { hr: last, since: now }
  const minutes = () => (next ? Math.floor((now - next.since) / 60_000) : 0)
  // getToday() is too heavy to read every minute: only for a value that has stayed the same,
  // once to take a baseline and then when it is about to count as stopped
  const unchanged = isValidHr(last) && minutes() >= MAX_UNCHANGED_MINUTES / 2
  if (
    unchanged &&
    (next.index === undefined || minutes() > MAX_UNCHANGED_MINUTES)
  ) {
    const index = newestIndex(heartRate)
    const moved = next.index !== undefined && index !== next.index
    next = { hr: last, index, since: moved ? now : next.since }
  }
  const age = minutes()
  let reason = 'send'
  if (!worn) reason = 'skip: not worn'
  else if (!isValidHr(last)) reason = 'skip: no measurement'
  else if (age > MAX_UNCHANGED_MINUTES) reason = 'skip: value unchanged'
  const hr = reason === 'send' ? last : null
  return { last, worn, age, reason, seen: next, hr }
}
