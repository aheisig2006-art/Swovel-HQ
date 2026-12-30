import { createHash, randomBytes } from 'node:crypto'
import { getAuth } from 'firebase-admin/auth'
import { z } from 'zod'
import { ROLES, type Invite, type StaffUser } from '../../shared/types'
import { action, db, fail, Timestamp } from './core'

/**
 * A pass is a long random secret that signs one person in without typing anything.
 * - invite: travels in the invitation email, so holding it proves the inbox is theirs. It works for a week,
 *   more than once, because mail scanners open links and people have more than one device.
 * - install: an iPhone copies a site's cookies into its Home Screen app and nothing else, so this rides in
 *   a cookie to carry the sign-in across. It works once.
 * Only hashes are stored, in signInPasses, which no client can read. A pass grants nothing beyond the
 * person's own current access: a cancelled invitation or a deactivated account makes it useless.
 */
const DAY = 86_400_000, LIFE = { invite: 7 * DAY, install: 30 * DAY }
interface Pass { email: string; kind: keyof typeof LIFE; expires: Timestamp }
const ref = (token: string) => db.doc(`signInPasses/${createHash('sha256').update(token).digest('hex')}`)
const appUrl = () => (process.env.APP_URL || 'https://swovel-hq.web.app').replace(/\/+$/, '')

export async function createPass(email: string, kind: Pass['kind'], at = Date.now()): Promise<{ token: string }> {
  const token = randomBytes(32).toString('base64url')
  await ref(token).create({ email, kind, expires: Timestamp.fromMillis(at + LIFE[kind]) } satisfies Pass)
  return { token }
}

/** Runs before sign-in. Trades a pass for a fresh emailed-link code, which Firebase then checks as usual. */
export async function usePass(payload: unknown, at = Date.now()): Promise<{ email: string; oobCode: string }> {
  const gone = () => fail('This invitation has expired or was cancelled. Ask your manager to send it again.')
  const p = z.object({ token: z.string().regex(/^[\w-]{43}$/) }).safeParse(payload)
  if (!p.success) throw gone()
  const pass = await db.runTransaction(async (tx) => {
    const found = (await tx.get(ref(p.data.token))).data() as Pass | undefined
    if (!found || found.expires.toMillis() <= at) return null
    if (found.kind === 'install') tx.delete(ref(p.data.token))
    return found
  })
  if (!pass) throw gone()
  const [staff, invite] = await Promise.all([db.collection('users').where('email', '==', pass.email).limit(1).get(), db.doc(`invites/${pass.email}`).get()])
  const person = staff.docs[0]?.data() as StaffUser | undefined
  if (person ? !person.active : (invite.data() as Invite | undefined)?.status !== 'pending') throw gone()
  const link = await getAuth().generateSignInWithEmailLink(pass.email, { url: appUrl(), handleCodeInApp: true })
  return { email: pass.email, oobCode: new URL(link).searchParams.get('oobCode')! }
}

export const passActions = {
  installPass: action(ROLES, z.object({}), (actor) => createPass(actor.email, 'install')),
}

export async function clearOldPasses(nowMs: number) {
  const old = await db.collection('signInPasses').where('expires', '<=', Timestamp.fromMillis(nowMs)).limit(300).get()
  await Promise.all(old.docs.map((d) => d.ref.delete()))
}
