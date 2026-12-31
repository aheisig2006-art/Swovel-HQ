import { defineString } from 'firebase-functions/params'
import { onDocumentCreated, onDocumentWritten } from 'firebase-functions/firestore'
import { HttpsError, onCall, onRequest } from 'firebase-functions/https'
import { onSchedule } from 'firebase-functions/scheduler'
import { logger } from 'firebase-functions'
import type { Instruction, ItemProgress, LowStockReport, Supplier } from '../../shared/types'
import { closingActions, itemNoteChanged } from './closing'
import { connectorActions, handleConnector } from './connector'
import { action, notificationRef, notify, requireStaff, uidsWithRole, type Action } from './core'
import { demoActions } from './demo'
import { passActions, usePass } from './passes'
import { claimAccess, peopleActions } from './people'
import { purchasingActions, supplierChanged } from './purchasing'
import { approveSignIn, checkSignIn } from './signin'
import { stockActions } from './stock'
import { runTick } from './tick'
import { z } from 'zod'

const REGION = 'us-west1'
const bootstrapEmail = defineString('BOOTSTRAP_MANAGER_EMAIL', { default: '' })

export const actions: Record<string, Action> = {
  ...peopleActions, ...passActions, ...stockActions, ...purchasingActions, ...closingActions, ...demoActions, ...connectorActions,
  sendTestNotification: action(['manager'], z.object({}), async (actor) => {
    const key = `test:${Date.now()}`
    await notify([actor.uid], { key, category: 'test', title: 'Test notification', body: 'If you can see this, notifications reach you here.', link: '/notifications' })
    return { push: (await notificationRef(key, actor.uid).get()).data()?.push as string }
  }),
}

/** Single entry point for privileged changes. One function stays warm, so the closer rarely waits on a cold start. */
export const api = onCall({ region: REGION, maxInstances: 5 }, async (req) => {
  const { action: name, payload } = (req.data ?? {}) as { action?: string; payload?: unknown }
  try {
    // The only steps that run before someone is signed in.
    if (name === 'usePass') return await usePass(payload)
    if (name === 'approveSignIn') return await approveSignIn(payload)
    if (name === 'checkSignIn') return await checkSignIn(payload)
    if (!req.auth) throw new HttpsError('unauthenticated', 'Please sign in again.')
    if (name === 'claimAccess') {
      const t = req.auth.token
      const via = t.firebase?.sign_in_provider
      // Firebase reports an emailed link as 'password'. claimAccess makes sure no real password is involved.
      if (via !== 'google.com' && via !== 'password') return { access: 'none' }
      return await claimAccess({ uid: req.auth.uid, email: t.email, emailVerified: !!t.email_verified, name: t.name as string | undefined, google: via === 'google.com' }, bootstrapEmail.value())
    }
    const a = name && Object.hasOwn(actions, name) ? actions[name] : null
    if (!a) throw new HttpsError('invalid-argument', 'Unknown request.')
    return (await a.run(await requireStaff(req.auth.uid, a.roles), payload)) ?? {}
  } catch (e) {
    if (e instanceof HttpsError) throw e
    logger.error('Action failed', { name, error: e })
    throw new HttpsError('internal', 'Something went wrong. Nothing was changed. Please try again.')
  }
})

/** Lets the owner's own Claude account add a task. Reached through the Hosting rewrites in firebase.json. */
export const connector = onRequest({ region: REGION, maxInstances: 2 }, handleConnector)

export const tick = onSchedule({ region: REGION, schedule: '*/5 * * * *', timeZone: 'America/Los_Angeles', maxInstances: 1 }, async () => { await runTick(Date.now()) })

export const reportCreated = onDocumentCreated({ region: REGION, document: 'lowStockReports/{id}', maxInstances: 2 }, async (event) => {
  const r = event.data?.data() as LowStockReport | undefined
  if (!r) return
  await notify((await uidsWithRole(['manager'])).filter((u) => u !== r.byUid), { key: `report:${event.params.id}`, category: 'lowstock', link: '/inventory/reports', title: `${r.productName}: ${r.level === 'out' ? 'out of stock' : 'running low'}`, body: `Reported by ${r.byName}${r.notes ? `. ${r.notes.slice(0, 200)}` : ''}` })
})
export const instructionCreated = onDocumentCreated({ region: REGION, document: 'instructions/{id}', maxInstances: 2 }, async (event) => {
  const i = event.data?.data() as Instruction | undefined
  if (i?.audience === 'user' && i.targetUid) await notify([i.targetUid], { key: `instruction:${event.params.id}`, category: 'instruction', link: '/', title: 'New note from your manager', body: 'Open Swovel HQ to read it.' })
})
export const itemNoteWritten = onDocumentWritten({ region: REGION, document: 'closings/{date}/progress/{item}', maxInstances: 2 }, async (event) => {
  await itemNoteChanged(event.params.date, event.params.item, event.data?.before.data() as ItemProgress | undefined, event.data?.after.data() as ItemProgress | undefined)
})
export const supplierWritten = onDocumentWritten({ region: REGION, document: 'suppliers/{id}', maxInstances: 2 }, async (event) => {
  await supplierChanged(event.params.id, event.data?.before.data() as Supplier | undefined, event.data?.after.data() as Supplier | undefined)
})
