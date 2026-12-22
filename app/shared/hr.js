export const SERVICE_FILE = 'app-service/hr'
export const STATUS_KEY = 'status'
export const WANTED_KEY = 'wanted' // true from Start until Stop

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
