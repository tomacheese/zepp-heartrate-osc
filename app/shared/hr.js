export const SERVICE_FILE = 'app-service/hr'
export const STATUS_KEY = 'status'
export const WANTED_KEY = 'wanted' // true from Start until Stop

export const clock = (at) => new Date(at).toTimeString().slice(0, 5)

// 0 means not measured, 255 means the measurement failed
export function isValidHr(hr) {
  return Number.isSafeInteger(hr) && hr > 0 && hr < 255
}
