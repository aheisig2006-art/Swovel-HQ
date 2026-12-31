import { createHash } from 'node:crypto'
import { getApps, initializeApp } from 'firebase-admin/app'
import { FieldValue, Timestamp, getFirestore, type Transaction } from 'firebase-admin/firestore'
import { getMessaging } from 'firebase-admin/messaging'
import { logger } from 'firebase-functions'
import { HttpsError } from 'firebase-functions/https'
import type { z } from 'zod'
import { DEFAULT_PREFS, DEFAULT_PURCHASING, DEFAULT_SHOP } from '../../shared/defaults'
import type { AuditEntry, NotificationCategory, PurchasingSettings, Role, ShopSettings, StaffUser, Supplier, UserPrefs } from '../../shared/types'

if (!getApps().length) initializeApp()
export const db = getFirestore()
export const now = () => FieldValue.serverTimestamp()
export { FieldValue, Timestamp }

export const fail = (message: string, code: 'failed-precondition' | 'permission-denied' | 'invalid-argument' | 'not-found' | 'already-exists' = 'failed-precondition') => new HttpsError(code, message)

export interface Actor { uid: string; name: string; email: string; role: Role }
export async function requireStaff(uid: string, roles: Role[]): Promise<Actor> {
  const u = (await db.doc(`users/${uid}`).get()).data() as StaffUser | undefined
  if (!u?.active || !roles.includes(u.role)) throw fail('You do not have permission to do that.', 'permission-denied')
  return { uid, name: u.name, email: u.email, role: u.role }
}
/** One privileged operation: who may call it, what it accepts, and what it does. */
export interface Action { roles: Role[]; run: (actor: Actor, payload: unknown) => Promise<unknown> }
export function action<S extends z.ZodType>(roles: Role[], schema: S, run: (actor: Actor, input: z.infer<S>) => Promise<unknown>): Action {
  return {
    roles,
    run: (actor, payload) => {
      const parsed = schema.safeParse(payload ?? {})
      if (!parsed.success) throw fail('Some of the information was missing or not valid.', 'invalid-argument')
      return run(actor, parsed.data)
    },
  }
}

type AuditInput = Omit<AuditEntry, 'at' | 'byUid' | 'byName'>
export function audit(tx: Transaction, actor: Pick<Actor, 'uid' | 'name'>, entry: AuditInput) {
  tx.create(db.collection('audit').doc(), { ...entry, at: now(), byUid: actor.uid, byName: actor.name })
}

export async function shopSettings(): Promise<ShopSettings> {
  return { ...DEFAULT_SHOP, ...(await db.doc('settings/shop').get()).data() }
}
export async function purchasingSettings(): Promise<PurchasingSettings> {
  return { ...DEFAULT_PURCHASING, ...(await db.doc('settings/purchasing').get()).data() }
}
export async function allSuppliers(): Promise<Record<string, Supplier>> {
  const snap = await db.collection('suppliers').get()
  return Object.fromEntries(snap.docs.map((d) => [d.id, d.data() as Supplier]))
}
export async function uidsWithRole(roles: Role[]): Promise<string[]> {
  const snap = await db.collection('users').where('active', '==', true).get()
  return snap.docs.filter((d) => roles.includes(d.data().role)).map((d) => d.id)
}

/** Neutral wording for lock screens unless the person opted in to details. */
const PRIVATE_TEXT: Record<NotificationCategory, string> = {
  worksheet: 'Weekly worksheet reminder', ordering: 'Ordering reminder', po: 'A PO number is needed', overdue: 'An order needs attention', lowstock: 'New low-stock report',
  closing_start: 'The close has started', closing: 'The close is finished', closer_message: 'New note from the closer', missed_closing: 'Closing checklist needs attention', instruction: 'New note from your manager', task: 'Task reminder', training: 'Training reminder', test: 'Test notification',
}
export interface Notice { key: string; category: NotificationCategory; title: string; body: string; link: string; privateText?: string }

export const notificationRef = (key: string, uid: string) => db.doc(`notifications/${createHash('sha256').update(`${key}|${uid}`).digest('hex').slice(0, 32)}`)
/** Writes the in-app notification (once per event per person), then attempts push. */
export async function notify(uids: string[], n: Notice): Promise<number> {
  const results = await Promise.all([...new Set(uids)].map(async (uid) => {
    const ref = notificationRef(n.key, uid)
    try {
      await ref.create({ uid, category: n.category, title: n.title, body: n.body, link: n.link, createdAt: now(), readAt: null, push: 'pending' })
    } catch (e) {
      if ((e as { code?: number }).code === 6) return 0 // ALREADY_EXISTS: this event was announced before.
      throw e
    }
    await ref.update({ push: await push(uid, n, ref.id) })
    return 1
  }))
  return results.reduce<number>((a, b) => a + b, 0)
}

async function push(uid: string, n: Notice, id: string): Promise<'sent' | 'none' | 'off' | 'failed'> {
  try {
    const [prefSnap, devices] = await Promise.all([db.doc(`userPrefs/${uid}`).get(), db.collection(`users/${uid}/devices`).get()])
    const prefs: UserPrefs = { ...DEFAULT_PREFS, ...prefSnap.data() }
    if (prefs.pushOff.includes(n.category)) return 'off'
    if (devices.empty) return 'none'
    // Data-only: the service worker draws the notification, so the wording stays under our control.
    const data = { id, link: n.link, tag: n.category, title: prefs.showDetails ? n.title : 'Swovel HQ', body: prefs.showDetails ? n.body : n.privateText ?? PRIVATE_TEXT[n.category] }
    const sent = await Promise.all(devices.docs.map(async (d) => {
      try {
        await getMessaging().send({ fid: d.id, data, webpush: { headers: { Urgency: 'high', TTL: '14400' } } })
        return true
      } catch (e) {
        const code = (e as { code?: string }).code ?? ''
        if (/not-registered|invalid-argument|invalid-registration/.test(code)) await d.ref.delete()
        logger.warn('Push failed', { code })
        return false
      }
    }))
    return sent.some(Boolean) ? 'sent' : 'failed'
  } catch (e) {
    logger.error('Push error', e)
    return 'failed'
  }
}
