export const SERVICE_FILE = 'app-service/hr'
export const STATUS_KEY = 'status'
export const WANTED_KEY = 'wanted' // true from Start until Stop
export const DEBUG_KEY = 'debug' // the watch's copy of the phone's debug switch

// A measurement older than this is not current any more (automatic monitoring runs every minute)
export const MAX_AGE_MINUTES = 3

export const clock = (at) => new Date(at).toTimeString().slice(0, 5)

// Last state of the previous run. Without `destroyed`, it stopped without onDestroy
export function describeLastRun(s) {
  if (!s || !s.at) return ''
  return `last ${clock(s.at)} step=${s.step} ${s.destroyed ? 'onDestroy' : 'no onDestroy'}`
}

// 0 means not measured, 255 means the measurement failed
export function isValidHr(hr) {
  return Number.isSafeInteger(hr) && hr > 0 && hr < 255
}

// `today` is HeartRate.getToday(): one value per minute since 0:00. Returns the newest recent measurement
export function latestReading(today, minuteOfDay) {
  for (let age = 0; age <= MAX_AGE_MINUTES; age++) {
    const hr = today[minuteOfDay - age]
    if (isValidHr(hr)) return { hr, age }
  }
  return null
}

// What the sensor returns, unprocessed, for debugging the freshness check
export function rawSensor(heartRate) {
  try {
    const last = heartRate.getLast()
    const today = heartRate.getToday()
    if (!today || !today.slice)
      return { last, today: `today=${JSON.stringify(today)}` }
    let i = today.length - 1
    // eslint-disable-next-line unicorn/no-computed-property-existence-check -- looks for a non-zero value
    while (i >= 0 && !today[i]) i--
    const tail = JSON.stringify(today.slice(-5))
    return {
      last,
      today: `len=${today.length} nonzero=${i < 0 ? 'none' : `${i}:${today[i]}`}`,
      tail: `tail=${tail}`,
    }
  } catch (error) {
    return { today: `sensor error: ${error}` }
  }
}
