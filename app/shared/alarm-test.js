import { cancel, REPEAT_MINUTE, set } from '@zos/alarm'
import { addEvent, digits, readEvents } from './events'
import { readRecord, writeRecord } from './record'

// Test build: does an alarm of this app fire on this watch, and does its target run?
const PLAN = 'alarm-test'
const REPEATS = 10
const MINUTE = 60_000

export const testIds = () => Object.values(readRecord(PLAN)?.ids || {})

// An id can be handed out again: it then no longer belongs to the test
export const releaseTestId = (id) => {
  const plan = readRecord(PLAN)
  if (!plan) return
  const ids = Object.entries(plan.ids).filter(([, used]) => used !== id)
  writeRecord(PLAN, { ...plan, ids: Object.fromEntries(ids) })
}

export const startTest = (now) => {
  for (const id of testIds()) cancel(id)
  const alarm = (url, delay, repeat) =>
    set({ url, delay, store: true, ...repeat })
  const ids = {
    once: alarm('app-service/alarm-once', 120),
    page: alarm('page/alarm-fired', 300),
    // Registered like the watchdog's alarm
    repeat: alarm('app-service/alarm-repeat', 60, {
      repeat_type: REPEAT_MINUTE,
      repeat_period: 1,
      repeat_duration: 1,
    }),
  }
  writeRecord(PLAN, { at: now, ids })
  addEvent(
    'page',
    now,
    `alarmtest set once=${ids.once} page=${ids.page} repeat=${ids.repeat} at=${digits(now)}`
  )
  return ids
}

// Called by each target. `file` is once, repeat or fired (the page). Returns the line for the relay
export const fired = (file, now) => {
  const plan = readRecord(PLAN)
  const since = plan?.at || 0
  const n = readEvents(file).filter((e) => e.at > since).length + 1
  const slot = Math.round((now - since) / MINUTE)
  const minutes = { once: 2, fired: 5, repeat: slot }[file]
  const due = plan ? digits(since + minutes * MINUTE) : 'unknown'
  const kind = file === 'fired' ? 'page' : file
  const line = `alarmtest kind=${kind} n=${n} due=${due} at=${digits(now)}`
  addEvent(file, now, line)
  if (file === 'repeat' && plan && (n >= REPEATS || slot >= REPEATS))
    cancel(plan.ids.repeat)
  return line
}
