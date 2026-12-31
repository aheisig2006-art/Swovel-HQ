import { ROLE_LABEL } from '../../shared/types'
import { getAuth, type UserRecord } from 'firebase-admin/auth'
import { z } from 'zod'
import { DEFAULT_PURCHASING, DEFAULT_SHOP, INITIAL_SUPPLIERS } from '../../shared/defaults'
import type { Invite, StaffUser } from '../../shared/types'
import { action, audit, db, fail, now } from './core'
import { createPass } from './passes'

const role = z.enum(['manager', 'supervisor', 'closer', 'employee'])
const name = z.string().trim().min(1).max(80)
const emailOf = (e: string) => e.trim().toLowerCase()

const orNull = (e: { code?: string }) => { if (e.code === 'auth/user-not-found') return null; throw e }
const onlyGoogle = (u: UserRecord) => u.emailVerified && u.providerData.length > 0 && u.providerData.every((p) => p.providerId === 'google.com')
/**
 * Reserves a sign-in account with no password for an invited email. Emailed links need Firebase's password
 * provider switched on, so a stranger could register an invited address with their own password and get in
 * once its owner confirmed the email. Holding the account first makes that impossible; one that already
 * exists and might carry a password is replaced.
 */
async function prepareAccount(email: string, knownUid?: string): Promise<string> {
  const found = await getAuth().getUserByEmail(email).catch(orNull)
  if (found) {
    if (found.uid === knownUid || onlyGoogle(found)) return found.uid
    if ((await db.doc(`users/${found.uid}`).get()).exists) throw fail('That person already has an account. Edit them in the list instead.', 'already-exists')
    await getAuth().deleteUser(found.uid)
  }
  return (await getAuth().createUser({ email })).uid
}

/**
 * Turns a verified sign-in into app access, but only for an invited email or the
 * bootstrap manager. Everyone else is refused and sees nothing. 'again' means the
 * account was replaced with a clean one, so the person signs in once more.
 */
export async function claimAccess(auth: { uid: string; email?: string; emailVerified: boolean; name?: string; google: boolean }, bootstrapEmail: string): Promise<{ access: 'ok' | 'again' | 'inactive' | 'none' }> {
  if (!auth.email || !auth.emailVerified) return { access: 'none' }
  const email = emailOf(auth.email)
  const [known, invited] = await db.getAll(db.doc(`users/${auth.uid}`), db.doc(`invites/${email}`))
  const open = invited.data() as Invite | undefined
  if (!known.exists && open?.status === 'pending' && open.uid !== auth.uid) {
    const account = await getAuth().getUser(auth.uid).catch(orNull)
    if (!auth.google || !account || !onlyGoogle(account)) {
      await invited.ref.update({ uid: await prepareAccount(email, open.uid) })
      return { access: 'again' }
    }
  }
  return db.runTransaction(async (tx) => {
    const userRef = db.doc(`users/${auth.uid}`), inviteRef = db.doc(`invites/${email}`), ownerRef = db.doc('settings/ownership')
    const [user, invite, owner] = await tx.getAll(userRef, inviteRef, ownerRef)
    if (user.exists) return { access: (user.data() as StaffUser).active ? 'ok' : 'inactive' }

    if (!owner.exists && auth.google && bootstrapEmail && email === emailOf(bootstrapEmail)) {
      const displayName = auth.name || 'Manager'
      tx.create(userRef, { email, name: displayName, role: 'manager', active: true, createdAt: now() })
      tx.create(ownerRef, { ownerUid: auth.uid, createdAt: now() })
      tx.set(db.doc('settings/shop'), DEFAULT_SHOP)
      tx.set(db.doc('settings/purchasing'), DEFAULT_PURCHASING)
      tx.set(db.doc('closingTemplates/main'), { name: 'Closing checklist', version: 1, categories: [], items: [], demo: false })
      for (const [id, s] of Object.entries(INITIAL_SUPPLIERS)) tx.set(db.doc(`suppliers/${id}`), s)
      audit(tx, { uid: auth.uid, name: displayName }, { scope: 'admin', type: 'bootstrap', summary: 'First manager account created' })
      return { access: 'ok' }
    }
    const inv = invite.data() as Invite | undefined
    if (inv?.status !== 'pending') return { access: 'none' }
    const who = inv.name || auth.name || email
    tx.create(userRef, { email, name: who, role: inv.role, active: true, createdAt: now() })
    tx.update(inviteRef, { status: 'accepted', acceptedAt: now() })
    audit(tx, { uid: auth.uid, name: who }, { scope: 'admin', type: 'joined', summary: `${who} joined as ${ROLE_LABEL[inv.role]}` })
    return { access: 'ok' }
  })
}

export const peopleActions = {
  inviteStaff: action(['manager'], z.object({ email: z.email().max(200), name, role }), async (actor, input) => {
    const email = emailOf(input.email)
    if (!(await db.collection('users').where('email', '==', email).limit(1).get()).empty) throw fail('That person already has an account. Edit them in the list instead.', 'already-exists')
    const uid = await prepareAccount(email, ((await db.doc(`invites/${email}`).get()).data() as Invite | undefined)?.uid)
    await db.runTransaction(async (tx) => {
      tx.set(db.doc(`invites/${email}`), { email, uid, name: input.name, role: input.role, status: 'pending', createdAt: now() })
      audit(tx, actor, { scope: 'admin', type: 'invite', summary: `Invited ${input.name} as ${ROLE_LABEL[input.role]}` })
    })
    return createPass(email, 'invite') // The manager's app puts this in the invitation email.
  }),
  resendInvite: action(['manager'], z.object({ email: z.string().max(200) }), async (_actor, input) => {
    const ref = db.doc(`invites/${emailOf(input.email)}`)
    const inv = (await ref.get()).data() as Invite | undefined
    if (inv?.status !== 'pending') throw fail('That invitation is no longer open.')
    await ref.update({ uid: await prepareAccount(inv.email, inv.uid) })
    return createPass(inv.email, 'invite')
  }),
  revokeInvite: action(['manager'], z.object({ email: z.string().max(200) }), async (actor, { email }) => {
    await db.runTransaction(async (tx) => {
      const ref = db.doc(`invites/${emailOf(email)}`)
      const inv = (await tx.get(ref)).data() as Invite | undefined
      if (inv?.status !== 'pending') throw fail('That invitation is no longer open.')
      tx.update(ref, { status: 'revoked' })
      audit(tx, actor, { scope: 'admin', type: 'invite', summary: `Cancelled the invitation for ${inv.name}` })
    })
  }),
  updateStaff: action(['manager'], z.object({ uid: z.string(), name: name.optional(), role: role.optional(), active: z.boolean().optional() }), async (actor, { uid, ...change }) => {
    await db.runTransaction(async (tx) => {
      const ref = db.doc(`users/${uid}`)
      const [snap, owner] = await tx.getAll(ref, db.doc('settings/ownership'))
      const u = snap.data() as StaffUser | undefined
      if (!u) throw fail('That person was not found.', 'not-found')
      const losesAccess = change.active === false || (change.role && change.role !== 'manager')
      if (losesAccess && owner.data()?.ownerUid === uid) throw fail('This person is the owner. Transfer ownership first.')
      if (losesAccess && uid === actor.uid) throw fail('You cannot remove your own manager access.')
      tx.update(ref, change)
      const what = [change.role && change.role !== u.role && `role changed to ${ROLE_LABEL[change.role]}`, change.active === false && 'deactivated', change.active === true && !u.active && 'reactivated', change.name && change.name !== u.name && `renamed to ${change.name}`].filter(Boolean).join(', ')
      if (what) audit(tx, actor, { scope: 'admin', type: 'staff', summary: `${u.name}: ${what}` })
    })
    if (change.active === false) await getAuth().revokeRefreshTokens(uid).catch(() => undefined)
  }),
  transferOwnership: action(['manager'], z.object({ uid: z.string() }), async (actor, { uid }) => {
    await db.runTransaction(async (tx) => {
      const ownerRef = db.doc('settings/ownership')
      const [owner, target] = await tx.getAll(ownerRef, db.doc(`users/${uid}`))
      if (owner.data()?.ownerUid !== actor.uid) throw fail('Only the current owner can transfer ownership.', 'permission-denied')
      const t = target.data() as StaffUser | undefined
      if (!t?.active || t.role !== 'manager') throw fail('The new owner must be an active manager.')
      tx.update(ownerRef, { ownerUid: uid, transferredAt: now() })
      audit(tx, actor, { scope: 'admin', type: 'ownership', summary: `Ownership transferred from ${actor.name} to ${t.name}` })
    })
  }),
}
