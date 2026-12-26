import { Time } from '@zos/sensor'
import { readRecord, writeRecord } from './record'

// One file per writer. `page` holds the app and page lifecycle, the others one alarm target each
const FILES = ['page', 'once', 'repeat', 'fired']
const KEEP = 20

export const digits = (at) =>
  // eslint-disable-next-line unicorn/prefer-string-replace-all -- the watch's QuickJS may lack it
  new Date(at).toTimeString().slice(0, 8).replace(/:/g, '')

export const readEvents = (file) => readRecord(`log-${file}`) || []

export const addEvent = (file, at, text) =>
  writeRecord(`log-${file}`, [...readEvents(file), { at, text }].slice(-KEEP))

export const lifecycle = (text) => addEvent('page', new Time().getTime(), text)

// What the relay has not been given yet. The relay logs `text` as it is: letters, digits, space, = and -
export const pendingEvents = () => {
  const sent = readRecord('log-sent') || 0
  const events = FILES.flatMap((file) => readEvents(file)).filter(
    (e) => e.at > sent
  )
  // eslint-disable-next-line unicorn/no-array-sort -- the watch's QuickJS may lack toSorted
  return events.sort((a, b) => a.at - b.at).slice(0, KEEP)
}

export const markSent = (at) => writeRecord('log-sent', at)
