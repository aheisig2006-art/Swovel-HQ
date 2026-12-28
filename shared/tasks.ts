import type { Recurrence, Task } from './types'
import { addDays, addMonths, startOfWeek } from './dates'

/** Starting values for every new task, whether typed in the app or added through Claude. */
export const BLANK_TASK = { description: '', notes: '', due: null, someday: false, remindAt: null, reminderSent: true, priority: 'normal', category: '', recurrence: null, sharedWith: [], source: null } as const

/** Next due date strictly after `today`, so finishing a late task never spawns another late one. */
export function nextDue(due: string, r: Recurrence, today: string): string {
  let next = due
  const step = Math.max(1, r.interval)
  do {
    next = r.every === 'day' ? addDays(next, step) : r.every === 'week' ? addDays(next, 7 * step) : addMonths(next, step, r.anchorDay)
  } while (next <= today)
  return next
}
export type TaskGroup = 'overdue' | 'today' | 'upcoming' | 'unscheduled'
export function taskGroup(t: Pick<Task, 'due'>, today: string): TaskGroup {
  if (!t.due) return 'unscheduled'
  return t.due < today ? 'overdue' : t.due === today ? 'today' : 'upcoming'
}
export function quickDue(choice: 'today' | 'tomorrow' | 'week' | 'someday', today: string): string | null {
  if (choice === 'today') return today
  if (choice === 'tomorrow') return addDays(today, 1)
  // End of the current Monday-to-Sunday week.
  return choice === 'week' ? addDays(startOfWeek(today, 1), 6) : null
}
