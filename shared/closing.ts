import type { ChecklistTemplate, Closure, ClosingItem, Instruction, InstructionAck, ItemProgress, ShopSettings, TemplateItem } from './types'
import { addDays, weekday, zonedToMs } from './dates'

export function isClosedDay(date: string, s: ShopSettings): boolean {
  const ex = s.closures[date]
  if (ex) return ex.type === 'closed'
  return s.hoursConfirmed && !!s.hours[weekday(date)]?.closed
}
/** Neighbouring days with the same closure read as one break, such as Dec 24 to 26. */
export function closureBlocks(closures: Record<string, Closure>): (Closure & { start: string; end: string; days: number })[] {
  const out: (Closure & { start: string; end: string; days: number })[] = []
  for (const [d, c] of Object.entries(closures).sort(([a], [b]) => a.localeCompare(b))) {
    const last = out.at(-1)
    if (last && addDays(last.end, 1) === d && last.type === c.type && (last.note ?? '') === (c.note ?? '') && last.close === c.close) { last.end = d; last.days++ }
    else out.push({ ...c, start: d, end: d, days: 1 })
  }
  return out
}
/** When the checklist for `date` counts as missing, or null if we should never alert. */
export function closingDeadlineMs(date: string, s: ShopSettings): number | null {
  if (!s.hoursConfirmed || isClosedDay(date, s)) return null
  const close = s.closures[date]?.close || s.hours[weekday(date)]?.close
  if (!close) return null
  const day = +close.slice(0, 2) < s.dayRolloverHour ? addDays(date, 1) : date
  return zonedToMs(day, close, s.timezone) + s.closingGraceMinutes * 60_000
}

const DAY = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** Describes when a task shows, leaving out anything its own instructions already say. */
export function scheduleText(i: Pick<TemplateItem, 'days' | 'months' | 'instructions'>): string {
  const names = i.days.map((d) => DAY[d]), m = i.months ?? []
  const inRow = m.length > 2 && m.every((x, n) => !n || x === m[n - 1] + 1)
  return [names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0], inRow ? `${MONTH[m[0] - 1]}–${MONTH[m.at(-1)! - 1]}` : m.map((x) => MONTH[x - 1]).join(', ')]
    .filter((t) => t && !i.instructions.toLowerCase().includes(t.toLowerCase())).join(' · ')
}

export function itemsForDate(t: ChecklistTemplate, date: string): Record<string, ClosingItem> {
  const day = weekday(date), month = Number(date.slice(5, 7))
  const out: Record<string, ClosingItem> = {}
  let sort = 0
  for (const c of t.categories)
    for (const i of t.items)
      if (i.categoryId === c.id && i.active && (!i.days.length || i.days.includes(day)) && (!i.months?.length || i.months.includes(month)))
        out[i.id] = { title: i.title, category: c.name, instructions: i.instructions, highlight: i.highlight ?? null, sort: sort++ }
  return out
}

export function closingSummary(items: Record<string, ClosingItem>, progress: Record<string, Pick<ItemProgress, 'state' | 'note'> | undefined>) {
  const ids = Object.keys(items)
  let done = 0, unable = 0
  const remaining: string[] = []
  for (const id of ids) {
    const p = progress[id]
    if (p?.state === 'done') done++
    else if (p?.state === 'unable' && p.note.trim()) unable++
    else remaining.push(id)
  }
  return { total: ids.length, done, unable, remaining, percent: ids.length ? Math.round(((done + unable) / ids.length) * 100) : 0 }
}

/** Which instructions this person should see on this business date. */
export function visibleInstructions<T extends Instruction & { id: string }>(all: T[], acks: InstructionAck[], uid: string, date: string): (T & { acked: boolean })[] {
  const day = weekday(date)
  const out: (T & { acked: boolean })[] = []
  for (const i of all) {
    if (!i.active || (i.audience === 'user' && i.targetUid !== uid)) continue
    const mine = acks.filter((a) => a.instructionId === i.id && a.uid === uid)
    const ackedTonight = mine.some((a) => a.date === date)
    if (i.mode === 'once' && i.date !== date) continue
    if (i.mode === 'until_date' && (!i.date || date > i.date)) continue
    if (i.mode === 'recurring' && !i.weekdays.includes(day)) continue
    if (i.mode === 'until_ack' && mine.length && !ackedTonight) continue
    // Standing notes need one "Got it"; recurring ones ask again each night they appear.
    out.push({ ...i, acked: i.mode === 'recurring' || i.mode === 'once' ? ackedTonight : mine.length > 0 })
  }
  return out.sort((a, b) => Number(a.acked) - Number(b.acked))
}
