import { randomInt } from 'node:crypto'
import { z } from 'zod'
import { db, fail, Timestamp } from './core'

/**
 * Carries an emailed sign-in link from the browser it opened in to the app that asked for it. An iPhone
 * opens the link in Safari, which shares nothing with an installed app, so the browser shows a short code
 * and the person types it into the app.
 *
 * These run before sign-in, so they grant nothing themselves: the app still has to redeem the link with
 * Firebase for the right email. Records live in signInCodes, which no client can read.
 */
const LIVE_MS = 10 * 60_000, TRIES = 5
const request = z.string().regex(/^[\w-]{22}$/)
interface Held { code: string; oobCode: string; tries: number; expires: Timestamp }
const ref = (id: string) => db.doc(`signInCodes/${id}`)

export async function holdSignIn(payload: unknown, at = Date.now()): Promise<{ code: string }> {
  const p = z.object({ request, oobCode: z.string().regex(/^[\w-]{10,500}$/) }).safeParse(payload)
  if (!p.success) throw fail('This sign-in link is not complete. Ask for a new one.', 'invalid-argument')
  const { request: id, oobCode } = p.data
  return db.runTransaction(async (tx) => {
    const old = (await tx.get(ref(id))).data() as Held | undefined
    // Opening the same link again shows the same code and does not hand out more guesses.
    const same = old?.oobCode === oobCode && old.expires.toMillis() > at
    const code = same ? old.code : String(randomInt(1_000_000)).padStart(6, '0')
    tx.set(ref(id), { code, oobCode, tries: same ? old.tries : 0, expires: Timestamp.fromMillis(at + LIVE_MS) } satisfies Held)
    return { code }
  })
}

export async function takeSignIn(payload: unknown, at = Date.now()): Promise<{ oobCode: string }> {
  const p = z.object({ request, code: z.string().regex(/^\d{6}$/) }).safeParse(payload)
  if (!p.success) throw fail('Enter the 6 numbers shown after you open the email link.', 'invalid-argument')
  // The wrong-guess count has to be saved, so the refusal is thrown after the transaction.
  const result = await db.runTransaction(async (tx) => {
    const held = (await tx.get(ref(p.data.request))).data() as Held | undefined
    if (!held || held.expires.toMillis() <= at) return 'none'
    if (held.tries >= TRIES) return 'locked'
    if (held.code === p.data.code) return held
    tx.update(ref(p.data.request), { tries: held.tries + 1 })
    return 'wrong'
  })
  if (result === 'none') throw fail('Open the link in the email first. If you already did, open it again for a fresh code.')
  if (result === 'locked') throw fail('Too many wrong codes. Ask for a new email.')
  if (result === 'wrong') throw fail('That code does not match. Check the numbers and try again.')
  return { oobCode: (result as Held).oobCode }
}

export async function clearOldSignIns(nowMs: number) {
  const old = await db.collection('signInCodes').where('expires', '<=', Timestamp.fromMillis(nowMs)).limit(300).get()
  await Promise.all(old.docs.map((d) => d.ref.delete()))
}
