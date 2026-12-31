import { z } from 'zod'
import { closingSummary, isClosedDay, itemsForDate, visibleInstructions } from '../../shared/closing'
import { businessDate, formatDate } from '../../shared/dates'
import type { ChecklistTemplate, Closing, ClosingDay, Instruction, InstructionAck, ItemProgress, StaffUser } from '../../shared/types'
import { action, audit, db, fail, notify, now, shopSettings, uidsWithRole } from './core'

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/** Tells the managers when the closer adds or changes a note on one item, or says it could not be done. */
export async function itemNoteChanged(date: string, item: string, before: ItemProgress | undefined, after: ItemProgress | undefined) {
  const text = after?.note.trim()
  if (!after || !text) return
  const unable = after.state === 'unable'
  if (text === before?.note.trim() && (!unable || before.state === 'unable')) return // Only the checkmark changed.
  const c = (await db.doc(`closings/${date}`).get()).data() as Closing | undefined
  if (!c?.items[item]) return
  await notify(await uidsWithRole(['manager']), {
    key: `closer-item-note:${date}:${item}:${unable}:${text}`, category: 'closer_message', link: `/operations/closing/${date}`,
    title: unable ? `${c.closerName} could not finish an item` : `${c.closerName} left a note`, body: `${c.items[item].title}: ${text.slice(0, 200)}`,
  })
}

/** "Notes for tomorrow" saves while the closer types, so wait for a pause and send the whole note, not pieces of it. */
const NOTE_SETTLED_MS = 2 * 60_000
export async function sendSettledNotes(dates: string[], nowMs: number, managers: string[]): Promise<number> {
  let sent = 0
  for (const snap of dates.length ? await db.getAll(...dates.map((d) => db.doc(`closings/${d}`))) : []) {
    const c = snap.data() as Closing | undefined
    const text = c?.closingNotes.trim()
    // After sign-off the finish alert has already carried the note.
    if (!c || !text || c.status !== 'in_progress' || nowMs - snap.updateTime!.toMillis() < NOTE_SETTLED_MS) continue
    sent += await notify(managers, { key: `closer-notes:${c.date}:${text}`, category: 'closer_message', link: `/operations/closing/${c.date}`, title: `${c.closerName} left a note for tomorrow`, body: text.slice(0, 200) })
  }
  return sent
}

export const closingActions = {
  /** Claims tonight for the caller. One document per business date makes a second claim impossible. */
  startClosing: action(['closer', 'manager'], z.object({}), async (actor) => {
    const shop = await shopSettings()
    const today = businessDate(Date.now(), shop.timezone, shop.dayRolloverHour)
    if (isClosedDay(today, shop)) throw fail('The shop is marked closed today, so there is no checklist.')
    await db.runTransaction(async (tx) => {
      const dayRef = db.doc(`closingDays/${today}`)
      const [day, tpl] = await tx.getAll(dayRef, db.doc('closingTemplates/main'))
      if (day.exists) {
        const d = day.data() as ClosingDay
        if (d.closerUid === actor.uid) return // Safe to retry.
        throw fail(`${d.closerName} already started tonight's close. Ask your manager if that needs to change.`)
      }
      const t = tpl.data() as ChecklistTemplate | undefined
      const items = t ? itemsForDate(t, today) : {}
      if (!t || !Object.keys(items).length) throw fail('The closing checklist has not been set up yet. Please tell your manager.')
      tx.create(dayRef, { date: today, closerUid: actor.uid, closerName: actor.name, status: 'in_progress' })
      tx.create(db.doc(`closings/${today}`), { date: today, closerUid: actor.uid, closerName: actor.name, closerEmail: actor.email, status: 'in_progress', templateVersion: t.version, sampleTemplate: t.demo, items, startedAt: now(), closingNotes: '', notesHandled: false })
    })
    await notify(await uidsWithRole(['manager']), { key: `closing-start:${today}`, category: 'closing_start', link: `/operations/closing/${today}`, title: `${actor.name} started closing`, body: formatDate(today) })
    return { date: today }
  }),

  submitClosing: action(['closer', 'manager', 'supervisor'], z.object({ date }), async (actor, input) => {
    const ref = db.doc(`closings/${input.date}`)
    const [instructionSnap, ackSnap] = await Promise.all([db.collection('instructions').where('active', '==', true).get(), db.collection('instructionAcks').where('uid', '==', actor.uid).get()])
    const result = await db.runTransaction(async (tx) => {
      const closing = (await tx.get(ref)).data() as Closing | undefined
      if (!closing || closing.closerUid !== actor.uid) throw fail('This checklist belongs to someone else.', 'permission-denied')
      if (closing.status === 'submitted') return null // Safe to retry.
      const progress = Object.fromEntries((await tx.get(ref.collection('progress'))).docs.map((d) => [d.id, d.data() as ItemProgress]))
      const s = closingSummary(closing.items, progress)
      if (s.remaining.length) throw fail(`${s.remaining.length} item${s.remaining.length === 1 ? ' is' : 's are'} not finished yet. Check each one off or mark it "Unable to complete".`)
      const acks = ackSnap.docs.map((d) => d.data() as InstructionAck)
      const instructions = visibleInstructions(instructionSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Instruction) })), acks, actor.uid, input.date)
        .map((i) => ({ id: i.id, text: i.text, ackedAt: acks.filter((a) => a.instructionId === i.id).sort((a, b) => b.ackedAt.toMillis() - a.ackedAt.toMillis())[0]?.ackedAt ?? null }))
      tx.update(ref, { status: 'submitted', submittedAt: now(), progress, doneCount: s.done, unableCount: s.unable, totalCount: s.total, instructions, notesHandled: !closing.closingNotes.trim() && !s.unable && (!closing.messages?.length || closing.notesHandled) })
      tx.update(db.doc(`closingDays/${input.date}`), { status: 'submitted' })
      return { ...s, notes: closing.closingNotes.trim() }
    })
    if (result) await notify(await uidsWithRole(['manager']), {
      key: `closing:${input.date}`, category: 'closing', link: `/operations/closing/${input.date}`,
      title: `${actor.name} finished closing`, ...(result.notes && { privateText: 'The close is finished, and the closer left a note' }),
      body: [`${formatDate(input.date)}: ${result.done} of ${result.total} done`, result.unable && `${result.unable} could not be completed`, result.notes && `Notes: ${result.notes.slice(0, 200)}`].filter(Boolean).join('. '),
    })
    return {}
  }),

  /** Tells the managers something right away. The id makes a retry after a lost connection harmless. */
  notifyManager: action(['closer', 'manager', 'supervisor'], z.object({ date, id: z.string().min(8).max(40), text: z.string().trim().min(1).max(500) }), async (actor, input) => {
    await db.runTransaction(async (tx) => {
      const ref = db.doc(`closings/${input.date}`)
      const c = (await tx.get(ref)).data() as Closing | undefined
      if (!c || c.closerUid !== actor.uid) throw fail('This checklist belongs to someone else.', 'permission-denied')
      const messages = c.messages ?? []
      if (messages.some((m) => m.id === input.id)) return
      if (c.status !== 'in_progress') throw fail('This close is already signed off.')
      if (messages.length >= 30) throw fail('That is a lot of messages for one night. Please call your manager instead.')
      tx.update(ref, { messages: [...messages, { id: input.id, text: input.text, at: Date.now() }], notesHandled: false })
    })
    await notify(await uidsWithRole(['manager']), { key: `closer-message:${input.date}:${input.id}`, category: 'closer_message', link: `/operations/closing/${input.date}`, title: `Message from ${actor.name}`, body: input.text })
    return {}
  }),

  reassignClosing: action(['manager'], z.object({ date, uid: z.string().min(1) }), async (actor, input) => {
    await db.runTransaction(async (tx) => {
      const ref = db.doc(`closings/${input.date}`)
      const [snap, user] = await tx.getAll(ref, db.doc(`users/${input.uid}`))
      const c = snap.data() as Closing | undefined, u = user.data() as StaffUser | undefined
      if (!c || c.status !== 'in_progress') throw fail('Only a checklist in progress can be reassigned.')
      if (!u?.active) throw fail('Choose an active employee.')
      if (c.closerUid === input.uid) return
      tx.update(ref, { closerUid: input.uid, closerName: u.name, closerEmail: u.email, reassignments: [...(c.reassignments ?? []), { from: c.closerName, to: u.name, at: Date.now(), by: actor.name }] })
      tx.update(db.doc(`closingDays/${input.date}`), { closerUid: input.uid, closerName: u.name })
      audit(tx, actor, { scope: 'closing', type: 'reassign', date: input.date, summary: `Closing for ${input.date} moved from ${c.closerName} to ${u.name}` })
    })
  }),
}
