import { addDays, localDate, startOfWeek } from '../../shared/dates'
import { dueReminders } from '../../shared/reminders'
import type { ClosingDay, SupplierOrder, Task, TrainingRecord, Week } from '../../shared/types'
import { allSuppliers, db, notify, purchasingSettings, shopSettings, Timestamp, uidsWithRole } from './core'
import { sendSettledNotes } from './closing'
import { ensureWeek } from './purchasing'
import { clearOldPasses } from './passes'
import { clearOldSignIns } from './signin'

/** Runs every five minutes on the server, so reminders never depend on the app being open. */
export async function runTick(nowMs: number): Promise<number> {
  if (!(await db.doc('settings/ownership').get()).exists) return 0 // Not set up yet.
  const [shop, purchasing, suppliers] = await Promise.all([shopSettings(), purchasingSettings(), allSuppliers()])
  const today = localDate(nowMs, shop.timezone)
  const weekStart = startOfWeek(today, purchasing.weekStartsOn)
  await ensureWeek(weekStart)

  const days = [0, 1, 2].map((n) => addDays(today, -n))
  const [week, orders, closings, training, dueTasks] = await Promise.all([
    db.doc(`weeks/${weekStart}`).get(),
    db.collection('orders').where('orderDate', 'in', [today, addDays(today, 1)]).get(),
    db.getAll(...days.map((d) => db.doc(`closingDays/${d}`))),
    db.collection('trainingRecords').where('nextDate', '==', today).get(),
    db.collection('tasks').where('reminderSent', '==', false).where('remindAt', '<=', Timestamp.fromMillis(nowMs)).limit(100).get(),
  ])
  const reminders = dueReminders({
    now: nowMs, shop, purchasing, suppliers, week: (week.data() as Week | undefined) ?? null, firstBusinessDate: shop.alertsFrom ?? today,
    orders: Object.fromEntries(orders.docs.map((d) => [d.id, d.data() as SupplierOrder])),
    closings: Object.fromEntries(closings.map((d) => [d.id, (d.data() as ClosingDay | undefined)?.status])),
    training: Object.fromEntries(training.docs.map((d) => [d.id, d.data() as TrainingRecord])),
  })
  let sent = 0
  if (reminders.length) {
    const [managers, purchasers] = await Promise.all([uidsWithRole(['manager']), uidsWithRole(['manager', 'supervisor'])])
    for (const r of reminders) sent += await notify(r.to === 'managers' ? managers : purchasers, r)
  }
  const openNights = closings.filter((d) => (d.data() as ClosingDay | undefined)?.status === 'in_progress').map((d) => d.id)
  if (openNights.length) sent += await sendSettledNotes(openNights, nowMs, await uidsWithRole(['manager']))
  for (const d of dueTasks.docs) {
    const t = d.data() as Task
    if (t.status === 'open') sent += await notify([t.ownerUid], { key: `task:${d.id}:${t.remindAt!.toMillis()}`, category: 'task', title: t.title, body: t.description || 'Task reminder', link: `/tasks/${d.id}` })
    await d.ref.update({ reminderSent: true })
  }
  await Promise.all([clearOldSignIns(nowMs), clearOldPasses(nowMs)])
  return sent
}
