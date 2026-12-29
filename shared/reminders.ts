import type { NotificationCategory, PurchasingSettings, ShopSettings, Supplier, SupplierOrder, TrainingRecord, Week } from './types'
import { addDays, formatDate, formatTime, localDate, spanText, weekday, zonedToMs } from './dates'
import { closingDeadlineMs, isClosedDay } from './closing'
import { missingPo } from './purchasing'

/** `key` identifies the event, so re-running the scheduler can never notify twice. */
export interface Reminder { key: string; category: NotificationCategory; to: 'managers' | 'purchasing'; title: string; body: string; link: string }

export interface ReminderContext {
  now: number
  shop: ShopSettings
  purchasing: PurchasingSettings
  suppliers: Record<string, Supplier>
  orders: Record<string, SupplierOrder>
  week: Week | null
  /** Closing status by business date, for today and the two days before. */
  closings: Record<string, 'in_progress' | 'submitted' | undefined>
  /** Nothing before this date can be reported missing (the app was not in use yet). */
  firstBusinessDate: string
  training: Record<string, Pick<TrainingRecord, 'employeeName' | 'nextDate' | 'nextNote' | 'status'>>
}

/** A reminder older than this is noise, not help (for example after an outage). */
const WINDOW = 45 * 60_000
const MORNING = '09:00'

export function dueReminders(c: ReminderContext): Reminder[] {
  const tz = c.shop.timezone
  const today = localDate(c.now, tz)
  const out: Reminder[] = []
  const justDue = (ms: number) => c.now >= ms && c.now - ms < WINDOW

  // On the last open day before a break, name every order the break swallows, while there is still time to act.
  const inBreak = (d: string) => c.shop.closures[d]?.type === 'closed' && [-1, 1].some((n) => c.shop.closures[addDays(d, n)]?.type === 'closed')
  if (!isClosedDay(today, c.shop) && justDue(zonedToMs(today, MORNING, tz))) {
    const off: string[] = []
    for (let d = addDays(today, 1); isClosedDay(d, c.shop) && off.length < 200; d = addDays(d, 1)) off.push(d)
    const missed = off.some(inBreak) ? off.flatMap((d) => Object.values(c.suppliers).filter((s) => s.active && s.orderDay === weekday(d)).map((s) => `${s.name} (${formatDate(d)})`)) : []
    if (missed.length) out.push({ key: `break:${off[0]}`, category: 'ordering', to: 'managers', link: '/orders', title: 'Orders to handle before the break', body: `The shop is closed ${spanText(off[0], off.at(-1)!)}. Order early or skip: ${missed.slice(0, 6).join(', ')}${missed.length > 6 ? ' and more' : ''}.` })
  }

  for (const [id, o] of Object.entries(c.orders)) {
    const s = c.suppliers[o.supplierId]
    if (!s?.active || o.status !== 'open') continue
    const link = `/orders/order/${id}`
    const first = [...s.reminderTimes].sort()[0] ?? MORNING
    const dayBefore = zonedToMs(addDays(o.orderDate, -1), first, tz)

    if (isClosedDay(o.orderDate, c.shop)) {
      if (!inBreak(o.orderDate) && justDue(dayBefore))
        out.push({ key: `order-closed:${id}:${o.orderDate}`, category: 'ordering', to: 'managers', link, title: `${s.name} order falls on a closed day`, body: `The shop is closed ${formatDate(o.orderDate)}. Place the order early, move its date, or skip it.` })
      continue
    }
    if (missingPo(o)) {
      if (justDue(dayBefore)) out.push({ key: `po:${id}:${o.orderDate}:before`, category: 'po', to: 'purchasing', link: '/orders/po', title: `PO number needed for ${s.name}`, body: `The order is due tomorrow by ${formatTime(o.deadline)}.` })
      if (justDue(zonedToMs(o.orderDate, first, tz))) out.push({ key: `po:${id}:${o.orderDate}:day`, category: 'po', to: 'purchasing', link: '/orders/po', title: `PO number still missing for ${s.name}`, body: `The order is due today by ${formatTime(o.deadline)}.` })
    }
    if (!s.remindersEnabled || o.orderDate !== today) continue
    const deadline = zonedToMs(o.orderDate, o.deadline, tz)
    if (c.now >= deadline) {
      out.push({ key: `overdue:${id}:${o.orderDate}:${o.deadline}`, category: 'overdue', to: 'managers', link, title: `${s.name} order is overdue`, body: `It was due at ${formatTime(o.deadline)}. Place it or mark it skipped.` })
      continue
    }
    const due = s.reminderTimes.filter((t) => t < o.deadline && justDue(zonedToMs(o.orderDate, t, tz))).sort().pop()
    if (due) {
      const mins = Math.round((deadline - c.now) / 60_000)
      const left = mins >= 90 ? `Due today by ${formatTime(o.deadline)}.` : mins > 30 ? `About ${mins > 50 ? 'one hour' : `${mins} minutes`} left. Due by ${formatTime(o.deadline)}.` : `Final reminder: ${mins} minutes left.`
      out.push({ key: `order:${id}:${o.orderDate}:${due}`, category: 'ordering', to: 'managers', link, title: `${s.name} order due today`, body: left })
    }
  }

  const wr = c.purchasing.worksheetReminder
  if (c.week && wr.enabled && weekday(today) === wr.day && ['draft', 'ready'].includes(c.week.status) && !isClosedDay(today, c.shop) && justDue(zonedToMs(today, wr.time, tz)))
    out.push({ key: `worksheet:${c.week.weekStart}`, category: 'worksheet', to: 'managers', link: `/orders/week/${c.week.weekStart}`, title: 'Weekly worksheet is ready to review', body: `Week of ${formatDate(c.week.weekStart)}.` })

  for (const back of [0, 1, 2]) {
    const date = addDays(today, -back)
    const deadline = closingDeadlineMs(date, c.shop)
    if (date < c.firstBusinessDate || deadline == null || c.now < deadline || c.closings[date] === 'submitted') continue
    const started = c.closings[date] === 'in_progress'
    out.push({ key: `missed:${date}`, category: 'missed_closing', to: 'managers', link: `/operations/closing/${date}`, title: started ? 'Closing checklist not signed off' : 'No closing checklist submitted', body: `${formatDate(date)}: ${started ? 'it was started but never completed.' : 'nobody started it.'}` })
  }

  for (const [id, t] of Object.entries(c.training))
    if (t.status === 'active' && t.nextDate === today && justDue(zonedToMs(today, MORNING, tz)))
      out.push({ key: `training:${id}:${today}`, category: 'training', to: 'managers', link: `/operations/training/${id}`, title: 'Training planned today', body: `${t.employeeName}${t.nextNote ? `: ${t.nextNote}` : ''}` })
  return out
}
