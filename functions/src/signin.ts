import { z } from 'zod'
import { db, fail, Timestamp } from './core'

/**
 * Carries an emailed sign-in link from the browser it opened in to the app that asked for it. An iPhone
 * opens the link in Safari, which shares nothing with an installed app, so the person confirms in the
 * browser and the waiting app picks the link up by itself.
 *
 * These run before sign-in and grant nothing themselves: the app still redeems the link with Firebase for
 * the right email. Records live in signInRequests, which no client can read. The request id is known only
 * to the app that asked and to the email it sent.
 */
const LIVE_MS = 10 * 60_000
const request = z.string().regex(/^[\w-]{22}$/)
interface Held { oobCode: string; expires: Timestamp }
const ref = (id: string) => db.doc(`signInRequests/${id}`)

export async function approveSignIn(payload: unknown, at = Date.now()): Promise<Record<string, never>> {
  const p = z.object({ request, oobCode: z.string().regex(/^[\w-]{10,500}$/) }).safeParse(payload)
  if (!p.success) throw fail('This sign-in link is not complete. Ask for a new one.', 'invalid-argument')
  await ref(p.data.request).set({ oobCode: p.data.oobCode, expires: Timestamp.fromMillis(at + LIVE_MS) } satisfies Held)
  return {}
}

/** Asked every few seconds by the waiting app. Null until the person has confirmed. */
export async function checkSignIn(payload: unknown, at = Date.now()): Promise<{ oobCode: string | null }> {
  const p = z.object({ request }).safeParse(payload)
  if (!p.success) throw fail('Ask for a new email.', 'invalid-argument')
  const held = (await ref(p.data.request).get()).data() as Held | undefined
  return { oobCode: held && held.expires.toMillis() > at ? held.oobCode : null }
}

export async function clearOldSignIns(nowMs: number) {
  // signInCodes held the typed codes used for one day before this; the last of them clear themselves here.
  for (const name of ['signInRequests', 'signInCodes']) {
    const old = await db.collection(name).where('expires', '<=', Timestamp.fromMillis(nowMs)).limit(300).get()
    await Promise.all(old.docs.map((d) => d.ref.delete()))
  }
}
