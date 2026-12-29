import type { Weekday } from './types'

/** Calendar maths on plain YYYY-MM-DD strings, plus conversion to and from a named time zone. */

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const formatters = new Map<string, Intl.DateTimeFormat>()
function partsIn(ms: number, tz: string) {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    formatters.set(tz, f)
  }
  const p: Record<string, string> = {}
  for (const x of f.formatToParts(ms)) p[x.type] = x.value
  return p
}

export function localDate(ms: number, tz: string): string {
  const p = partsIn(ms, tz)
  return `${p.year}-${p.month}-${p.day}`
}
export function localTime(ms: number, tz: string): string {
  const p = partsIn(ms, tz)
  return `${p.hour}:${p.minute}`
}
function offsetAt(ms: number, tz: string): number {
  const p = partsIn(ms, tz)
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  return asUtc - Math.floor(ms / 1000) * 1000
}
/** Local wall-clock time to epoch ms. Correct across daylight saving changes. */
export function zonedToMs(date: string, time: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const guess = Date.UTC(y, m - 1, d, hh, mm)
  const first = guess - offsetAt(guess, tz)
  return guess - offsetAt(first, tz)
}
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}
/** Adds months, clamping to the last day of a short month. */
export function addMonths(date: string, months: number, anchorDay?: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + months, Math.min(anchorDay ?? d, last))).toISOString().slice(0, 10)
}
export function weekday(date: string): Weekday {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() as Weekday
}
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
}
/** Every date from `from` to `to`, both included. */
export const datesBetween = (from: string, to: string) => Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, i) => addDays(from, i))
export function startOfWeek(date: string, startsOn: Weekday): string {
  return addDays(date, -((weekday(date) - startsOn + 7) % 7))
}
/** The date of the given weekday inside the week that begins on `weekStart`. */
export function dayInWeek(weekStart: string, day: Weekday): string {
  return addDays(weekStart, (day - weekday(weekStart) + 7) % 7)
}
export function businessDate(ms: number, tz: string, rolloverHour: number): string {
  const date = localDate(ms, tz)
  return +localTime(ms, tz).slice(0, 2) < rolloverHour ? addDays(date, -1) : date
}
export function formatDate(date: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }): string {
  return new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' }).format(Date.parse(date))
}
export function formatTime(time: string): string {
  const [h, m] = time.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
export const spanText = (from: string, to: string) => (from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`)
