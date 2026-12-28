import { collection, doc, serverTimestamp, Timestamp } from 'firebase/firestore'
import { setDoc, updateDoc, writeBatch } from './write'
import { zonedToMs } from '../../shared/dates'
import { nextDue } from '../../shared/tasks'
import type { Task } from '../../shared/types'
import { db } from './firebase'
import { save, toast, type WithId } from './data'

const blank = { description: '', notes: '', due: null, someday: false, remindAt: null, reminderSent: true, priority: 'normal', category: '', recurrence: null, sharedWith: [], source: null } as const

export function createTask(ownerUid: string, fields: Partial<Task> & { title: string }, quiet = false): string {
  const ref = doc(collection(db, 'tasks'))
  save(setDoc(ref, { ...blank, ...fields, ownerUid, status: 'open', createdAt: serverTimestamp(), completedAt: null }), 'That task was not saved.')
  if (!quiet) toast('Task saved')
  return ref.id
}
export const reminderFields = (due: string | null, time: string, tz: string) => (due && time ? { remindAt: Timestamp.fromMillis(zonedToMs(due, time, tz)), reminderSent: false } : { remindAt: null, reminderSent: true })

/** Repeating tasks roll forward and leave a completed copy behind for history. */
export function completeTask(t: WithId<Task>, today: string) {
  const ref = doc(db, 'tasks', t.id)
  if (t.recurrence && t.due) {
    const { id, ...rest } = t
    const due = nextDue(t.due, t.recurrence, today)
    const shift = Date.parse(due) - Date.parse(t.due)
    const done = doc(collection(db, 'tasks'))
    const batch = writeBatch(db)
    batch.set(done, { ...rest, recurrence: null, sharedWith: [], status: 'done', completedAt: serverTimestamp(), reminderSent: true })
    batch.update(ref, { due, ...(t.remindAt && { remindAt: Timestamp.fromMillis(t.remindAt.toMillis() + shift), reminderSent: false }) })
    save(batch.commit())
    toast('Done. The next one is scheduled.', 'ok', () => {
      const undo = writeBatch(db)
      undo.delete(done)
      undo.update(ref, { due: t.due, remindAt: t.remindAt, reminderSent: t.reminderSent })
      save(undo.commit())
    })
    return
  }
  save(updateDoc(ref, { status: 'done', completedAt: serverTimestamp() }))
  toast('Task done', 'ok', () => save(updateDoc(ref, { status: 'open', completedAt: null })))
}
