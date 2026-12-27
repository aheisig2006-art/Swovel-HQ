import { addDays, formatDate, localDate } from '../../shared/dates'
import type { Ts } from '../../shared/types'

/** Timestamps always render in the shop's time zone, wherever the phone is. */
export function stamp(ts: Ts | null | undefined, tz: string): string {
  if (!ts) return 'Just now'
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ts.toDate())
}
export const clock = (ts: Ts | null | undefined, tz: string) => (ts ? new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(ts.toDate()) : 'Just now')
export function ago(ts: Ts | null | undefined, now: number, tz: string): string {
  if (!ts) return 'never'
  const mins = Math.max(0, Math.round((now - ts.toMillis()) / 60_000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  if (mins < 24 * 60) return `${Math.round(mins / 60)} hr ago`
  return stamp(ts, tz)
}
export function dayLabel(date: string, today: string): string {
  if (date === today) return 'Today'
  if (date === addDays(today, 1)) return 'Tomorrow'
  if (date === addDays(today, -1)) return 'Yesterday'
  return formatDate(date)
}
export const dateOf = (ts: Ts, tz: string) => localDate(ts.toMillis(), tz)
export const newId = () => crypto.randomUUID().slice(0, 13)
export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
