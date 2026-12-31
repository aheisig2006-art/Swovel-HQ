import { beforeEach, describe, expect, it } from 'vitest'

process.env.GCLOUD_PROJECT = 'demo-swovel'
const { db, Timestamp, requireStaff } = await import('../../functions/src/core')
const { claimAccess, peopleActions } = await import('../../functions/src/people')
const { stockActions } = await import('../../functions/src/stock')
const { ensureWeek, purchasingActions, supplierChanged } = await import('../../functions/src/purchasing')
const { closingActions, itemNoteChanged } = await import('../../functions/src/closing')
const { demoActions } = await import('../../functions/src/demo')
const { runTick } = await import('../../functions/src/tick')
const { businessDate, zonedToMs } = await import('../../shared/dates')
const { approveSignIn, checkSignIn, clearOldSignIns } = await import('../../functions/src/signin')
const { createPass, usePass, passActions, clearOldPasses } = await import('../../functions/src/passes')
const { getAuth } = await import('firebase-admin/auth')
const { clearAccounts, googleAccount } = await import('./accounts')
type Action = import('../../functions/src/core').Action

const LA = 'America/Los_Angeles', WEEK = '2027-01-04', URM = `${WEEK}_urm`
const actions: Record<string, Action> = { ...peopleActions, ...passActions, ...stockActions, ...purchasingActions, ...closingActions, ...demoActions }
/** Same path the deployed function takes: check the role, then run. */
const run = async (uid: string, name: string, payload: object = {}) => { const a = actions[name]; return (await a.run(await requireStaff(uid, a.roles), payload)) as Record<string, unknown> }
const get = async (path: string) => (await db.doc(path).get()).data()!
const google = (uid: string, email = `${uid}@example.test`, emailVerified = true) => ({ uid, email, emailVerified, name: uid, google: true })
const BOOT = 'mgr@example.test'

beforeEach(async () => {
  await clearAccounts()
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-swovel/databases/(default)/documents`, { method: 'DELETE' })
  await claimAccess(google('mgr'), BOOT)
  for (const [uid, role] of [['sup', 'supervisor'], ['clo', 'closer'], ['clo2', 'closer']]) { await googleAccount(uid); await run('mgr', 'inviteStaff', { email: `${uid}@example.test`, name: uid, role }); await claimAccess(google(uid), BOOT) }
  await run('mgr', 'loadDemo')
})

describe('access', () => {
  it('admits only the bootstrap manager and invited, verified emails', async () => {
    expect((await get('users/mgr')).role).toBe('manager')
    expect((await get('users/clo')).role).toBe('closer')
    expect(await claimAccess(google('stranger'), BOOT)).toEqual({ access: 'none' })
    expect(await claimAccess(google('fake', 'mgr@example.test', false), BOOT)).toEqual({ access: 'none' })
    expect(await claimAccess(google('second-boss', BOOT), BOOT)).toEqual({ access: 'none' }) // The bootstrap seat works once.
    expect((await db.collection('suppliers').get()).size).toBe(3)
  })
  it('matches invitations regardless of letter case, and honors cancellation', async () => {
    await googleAccount('new', 'new.person@example.test')
    await run('mgr', 'inviteStaff', { email: 'New.Person@Example.test', name: 'New', role: 'closer' })
    await run('mgr', 'revokeInvite', { email: 'new.person@example.test' })
    expect(await claimAccess(google('new', 'New.Person@example.test'), BOOT)).toEqual({ access: 'none' })
    await run('mgr', 'inviteStaff', { email: 'new.person@example.test', name: 'New', role: 'closer' })
    expect(await claimAccess(google('new', 'New.Person@example.test'), BOOT)).toEqual({ access: 'ok' })
  })
  it('blocks lower roles, cuts off deactivated staff, and protects the owner', async () => {
    await expect(run('sup', 'inviteStaff', { email: 'a@example.test', name: 'a', role: 'manager' })).rejects.toThrow(/permission/)
    await expect(run('clo', 'setPoNumbers', { entries: [{ orderId: 'x', poNumber: '1' }] })).rejects.toThrow(/permission/)
    await run('mgr', 'updateStaff', { uid: 'clo', active: false })
    await expect(run('clo', 'startClosing')).rejects.toThrow(/permission/)
    expect(await claimAccess(google('clo'), BOOT)).toEqual({ access: 'inactive' })
    await run('mgr', 'updateStaff', { uid: 'sup', role: 'manager' })
    await expect(run('sup', 'updateStaff', { uid: 'mgr', active: false })).rejects.toThrow(/owner/)
    await expect(run('sup', 'transferOwnership', { uid: 'sup' })).rejects.toThrow(/owner/)
    await run('mgr', 'transferOwnership', { uid: 'sup' })
    await run('sup', 'updateStaff', { uid: 'mgr', active: false })
    expect((await get('users/mgr')).active).toBe(false)
  })
})

describe('signing in with an emailed link', () => {
  const link = (uid: string, email: string, emailVerified = true) => ({ uid, email, emailVerified, google: false })
  const invite = async (email: string) => { await run('mgr', 'inviteStaff', { email, name: 'Pat', role: 'closer' }); return (await get(`invites/${email}`)).uid as string }
  it('admits an invited, verified person with any email provider', async () => {
    const uid = await invite('pat@college.test')
    expect(await claimAccess(link(uid, 'pat@college.test', false), BOOT)).toEqual({ access: 'none' })
    expect(await claimAccess(link(uid, 'Pat@college.test'), BOOT)).toEqual({ access: 'ok' })
    expect(await get(`users/${uid}`)).toMatchObject({ role: 'closer', email: 'pat@college.test' })
    expect(await claimAccess(link('x', 'nobody@college.test'), BOOT)).toEqual({ access: 'none' })
  })
  it('never lets an account registered with a password claim an invitation', async () => {
    const early = await getAuth().createUser({ email: 'pat@college.test', password: 'attacker-chose-this', emailVerified: true })
    const uid = await invite('pat@college.test')
    expect(uid).not.toBe(early.uid)
    await expect(getAuth().getUser(early.uid)).rejects.toThrow()
    // Holding the address first means nobody can register it afterwards.
    await expect(getAuth().createUser({ email: 'pat@college.test', password: 'attacker-chose-this' })).rejects.toThrow()
    expect(await claimAccess(link(early.uid, 'pat@college.test'), BOOT)).toEqual({ access: 'again' })
    expect(await claimAccess(link(uid, 'pat@college.test'), BOOT)).toEqual({ access: 'ok' })
  })
  it('replaces the account for invitations made before accounts were reserved', async () => {
    await db.doc('invites/old@college.test').set({ email: 'old@college.test', name: 'Old', role: 'closer', status: 'pending' })
    const early = await getAuth().createUser({ email: 'old@college.test', password: 'attacker-chose-this', emailVerified: true })
    expect(await claimAccess({ ...link(early.uid, 'old@college.test'), google: true }, BOOT)).toEqual({ access: 'again' })
    const uid = (await get('invites/old@college.test')).uid as string
    expect(uid).not.toBe(early.uid)
    expect(await claimAccess(link(uid, 'old@college.test'), BOOT)).toEqual({ access: 'ok' })
  })
  const R = 'r'.repeat(22), OOB = 'o'.repeat(40)
  it('hands a confirmed link to the app that is waiting, for ten minutes', async () => {
    expect(await checkSignIn({ request: R })).toEqual({ oobCode: null })
    await approveSignIn({ request: R, oobCode: OOB })
    expect(await checkSignIn({ request: R })).toEqual({ oobCode: OOB })
    expect(await checkSignIn({ request: 's'.repeat(22) })).toEqual({ oobCode: null })
    expect(await checkSignIn({ request: R }, Date.now() + 11 * 60_000)).toEqual({ oobCode: null })
    await expect(approveSignIn({ request: '../users/x', oobCode: OOB })).rejects.toThrow()
    await clearOldSignIns(Date.now() + 11 * 60_000)
    expect((await db.collection('signInRequests').get()).size).toBe(0)
  })
})

describe('sign-in passes', () => {
  const invite = async (email = 'pat@college.test') => (await run('mgr', 'inviteStaff', { email, name: 'Pat', role: 'closer' })).token as string
  const DAY = 86_400_000
  it('lets an invitation sign its person in for a week, more than once', async () => {
    const token = await invite('Pat@College.test')
    expect(await usePass({ token })).toMatchObject({ email: 'pat@college.test', oobCode: expect.any(String) })
    await usePass({ token }, Date.now() + 6 * DAY)
    await expect(usePass({ token }, Date.now() + 8 * DAY)).rejects.toThrow(/expired or was cancelled/)
    await expect(usePass({ token: 'x'.repeat(43) })).rejects.toThrow(/expired/)
    expect(JSON.stringify((await db.collection('signInPasses').get()).docs.map((d) => [d.id, d.data()]))).not.toContain(token)
  })
  it('stops working when the invitation is cancelled or the person is deactivated', async () => {
    const token = await invite()
    await run('mgr', 'revokeInvite', { email: 'pat@college.test' })
    await expect(usePass({ token })).rejects.toThrow(/cancelled/)
    await expect(run('mgr', 'resendInvite', { email: 'pat@college.test' })).rejects.toThrow(/no longer open/)
    const { token: theirs } = await run('clo', 'installPass') as { token: string }
    await run('mgr', 'updateStaff', { uid: 'clo', active: false })
    await expect(usePass({ token: theirs })).rejects.toThrow(/cancelled/)
  })
  it('renews an invitation, reserving an account if it predates that', async () => {
    await db.doc('invites/old@college.test').set({ email: 'old@college.test', name: 'Old', role: 'closer', status: 'pending' })
    await expect(run('clo', 'resendInvite', { email: 'old@college.test' })).rejects.toThrow(/permission/)
    const { token } = await run('mgr', 'resendInvite', { email: 'old@college.test' }) as { token: string }
    expect((await get('invites/old@college.test')).uid).toBeTruthy()
    expect((await usePass({ token })).email).toBe('old@college.test')
  })
  it('carries a sign-in into an installed app once', async () => {
    const { token } = await run('clo', 'installPass') as { token: string }
    expect((await usePass({ token })).email).toBe('clo@example.test')
    await expect(usePass({ token })).rejects.toThrow()
    await createPass('clo@example.test', 'install', Date.now() - 31 * DAY)
    await clearOldPasses(Date.now())
    expect((await db.collection('signInPasses').where('kind', '==', 'install').get()).size).toBe(0)
  })
})

const count = (id: string, entries: object) => db.doc(`counts/${id}`).set({ status: 'open', title: 'Count', scope: 'full', productIds: [], entries, startedBy: 'sup', startedByName: 'sup', startedAt: Timestamp.now() })
const entry = (qty: number | null, f = {}) => ({ qty, skipped: false, at: Date.now(), base: null, ...f })
describe('inventory', () => {
  it('records only what was counted, once', async () => {
    await count('c', { 'demo-7': entry(6.5), 'demo-8': entry(0), 'demo-9': entry(null, { skipped: true }) })
    expect(await run('sup', 'submitCount', { countId: 'c' })).toMatchObject({ saved: 2 })
    await run('sup', 'submitCount', { countId: 'c' })
    expect([(await get('products/demo-7')).qty, (await get('products/demo-8')).qty, (await get('products/demo-9')).qty]).toEqual([6.5, 0, null])
    expect((await db.collection('stockMovements').get()).size).toBe(2)
    expect((await get('products/demo-7')).lastCountedByName).toBe('sup')
  })
  it('keeps stock that arrived while a count was still open', async () => {
    await run('mgr', 'adjustStock', { productId: 'demo-7', qty: 10, note: '', counted: true })
    await count('c', { 'demo-7': entry(8, { at: Date.now(), base: 10 }) })
    await new Promise((r) => setTimeout(r, 20))
    await run('mgr', 'adjustStock', { productId: 'demo-7', qty: 14, note: 'found a case', counted: false })
    await run('sup', 'submitCount', { countId: 'c' })
    expect((await get('products/demo-7')).qty).toBe(12)
  })
  it('does not let an older count replace a newer one', async () => {
    await count('old', { 'demo-7': entry(3, { at: Date.now() - 60_000 }) })
    await run('mgr', 'adjustStock', { productId: 'demo-7', qty: 9, note: '', counted: true })
    expect((await run('sup', 'submitCount', { countId: 'old' })).conflicts).toHaveLength(1)
    expect((await get('products/demo-7')).qty).toBe(9)
  })
})

describe('purchasing', () => {
  beforeEach(async () => { await ensureWeek(WEEK) })
  const set = (uid: string, from: string, status: string) => run(uid, 'setWeekStatus', { weekStart: WEEK, from, status })
  it('builds the week from standing quantities, one worksheet however many times it runs', async () => {
    expect(await Promise.all([ensureWeek(WEEK), ensureWeek(WEEK)])).toEqual([false, false])
    const w = await get(`weeks/${WEEK}`)
    expect(w.lines['demo-7']).toMatchObject({ included: true, qty: 5, priceE4: 158_800 })
    expect(w.lines['demo-6']).toMatchObject({ included: false, priceE4: null })
    expect((await db.collection('orders').get()).size).toBe(3)
  })
  it('freezes what accounting received even if prices change later', async () => {
    await set('mgr', 'draft', 'shared')
    await set('sup', 'shared', 'submitted')
    await db.doc('productPurchasing/demo-7').update({ priceE4: 999_999 })
    const rev = await get(`weeks/${WEEK}/revisions/2`)
    expect(rev).toMatchObject({ kind: 'submitted', number: 2 })
    expect(rev.lines['demo-7'].priceE4).toBe(158_800)
    // 6x72.50 + 3x61.00 + 89.45 + 52.10 + 5x15.88 + 2x38.99 + 2x4.625
    expect(rev.totalCents).toBe(43_500 + 18_300 + 8_945 + 5_210 + 7_940 + 7_798 + 925)
    expect((await get(`orders/${URM}`)).lines['demo-7'].qty).toBe(5)
    await expect(set('sup', 'submitted', 'draft')).rejects.toThrow(/manager/)
    await expect(set('mgr', 'draft', 'approved')).rejects.toThrow(/already changed/)
    await expect(run('mgr', 'refreshWeek', { weekStart: WEEK })).rejects.toThrow(/locked/)
    await set('mgr', 'submitted', 'draft')
    await run('mgr', 'refreshWeek', { weekStart: WEEK })
    expect((await get(`weeks/${WEEK}`)).lines['demo-7'].priceE4).toBe(999_999)
    expect((await get(`weeks/${WEEK}/revisions/2`)).lines['demo-7'].priceE4).toBe(158_800)
  })
  it('keeps PO text exactly, logs changes and tells the manager once', async () => {
    await set('mgr', 'draft', 'submitted')
    const po = (poNumber: string, s = 'urm') => run('sup', 'setPoNumbers', { entries: [{ orderId: `${WEEK}_${s}`, poNumber }] })
    await po('00420-A/7')
    expect((await get(`orders/${URM}`))).toMatchObject({ poNumber: '00420-A/7', poByName: 'sup' })
    expect((await get(`weeks/${WEEK}`)).status).toBe('submitted')
    await po('00421'); await po('00421', 'insight'); await po('00421', 'half-mile')
    expect((await get(`weeks/${WEEK}`)).status).toBe('po_received')
    const log = (await db.collection('audit').where('type', '==', 'po').get()).docs.map((d) => d.data())
    expect(log.find((l) => l.before === '00420-A/7')?.after).toBe('00421')
    expect((await db.collection('notifications').where('uid', '==', 'mgr').where('category', '==', 'po').get()).size).toBe(4)
  })
  it('will not place an order twice, or without a PO unless told to', async () => {
    await expect(run('mgr', 'placeOrder', { orderId: URM, withoutPo: false })).rejects.toThrow(/at least one product/)
    await run('mgr', 'fillOrderFromPlan', { orderId: URM })
    await expect(run('mgr', 'placeOrder', { orderId: URM, withoutPo: false })).rejects.toThrow(/PO number/)
    await expect(run('sup', 'placeOrder', { orderId: URM, withoutPo: true })).rejects.toThrow(/permission/)
    const tries = await Promise.allSettled([1, 2, 3].map(() => run('mgr', 'placeOrder', { orderId: URM, withoutPo: true })))
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(1)
  })
  it('adds a delivery to stock exactly once, converting cases to units', async () => {
    await run('mgr', 'adjustStock', { productId: 'demo-7', qty: 3, note: '', counted: true })
    await run('mgr', 'fillOrderFromPlan', { orderId: URM })
    await run('mgr', 'placeOrder', { orderId: URM, withoutPo: true })
    const receive = (receiptNumber: number, lines: object, complete = false) => run('mgr', 'receiveOrder', { orderId: URM, receiptNumber, lines, complete, note: '' })
    const both = await Promise.all([receive(1, { 'demo-7': 2, 'demo-8': 1 }), receive(1, { 'demo-7': 2, 'demo-8': 1 })])
    expect(both.filter((r) => r.duplicate)).toHaveLength(1)
    expect((await get('products/demo-7')).qty).toBe(3 + 2 * 4)
    expect((await get('products/demo-8')).qty).toBeNull() // Never counted stays unknown.
    expect((await get(`orders/${URM}`))).toMatchObject({ status: 'partial', receiptCount: 1 })
    await receive(2, { 'demo-7': 3 }, true)
    expect((await get('products/demo-7')).qty).toBe(23)
    expect((await get(`orders/${URM}`)).status).toBe('received')
    await expect(run('mgr', 'reopenOrder', { orderId: URM })).rejects.toThrow(/received/)
  })
  it('follows supplier schedule edits but keeps one-off exceptions', async () => {
    const { localDate, startOfWeek, addDays } = await import('../../shared/dates')
    const week = startOfWeek(localDate(Date.now(), LA), 1)
    await ensureWeek(week)
    const before = await get('suppliers/urm') as never as import('../../shared/types').Supplier
    await supplierChanged('urm', before, { ...before, orderDay: 2, deadline: '10:00' })
    expect(await get(`orders/${week}_urm`)).toMatchObject({ orderDate: addDays(week, 1), deadline: '10:00' })
    await db.doc(`orders/${week}_urm`).update({ orderDate: addDays(week, 5) })
    await supplierChanged('urm', { ...before, orderDay: 2, deadline: '10:00' }, { ...before, orderDay: 3, deadline: '10:00' })
    expect((await get(`orders/${week}_urm`)).orderDate).toBe(addDays(week, 5))
  })
})

describe('closing', () => {
  const tonight = businessDate(Date.now(), LA, 4)
  const check = (id: string, state = 'done', note = '') => db.doc(`closings/${tonight}/progress/${id}`).set({ state, note, at: Timestamp.now(), deviceAt: Date.now(), byUid: 'clo' })
  it('gives each night to one closer, even in a race', async () => {
    const r = await Promise.allSettled([run('clo', 'startClosing'), run('clo2', 'startClosing')])
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    await expect(run('sup', 'startClosing')).rejects.toThrow(/permission/)
  })
  it('requires every item, then freezes the record and notifies once', async () => {
    await run('clo', 'startClosing')
    await db.doc('instructions/i').set({ text: 'Clean the knock box', audience: 'all', targetUid: null, mode: 'permanent', date: null, weekdays: [], active: true, createdAt: Timestamp.now(), byName: 'mgr' })
    await db.doc('instructionAcks/a').set({ instructionId: 'i', uid: 'clo', name: 'clo', date: tonight, ackedAt: Timestamp.now() })
    const items = Object.keys((await get(`closings/${tonight}`)).items)
    expect(items).toHaveLength(7)
    for (const id of items.slice(1)) await check(id)
    const say = (who: string, id: string, text: string) => run(who, 'notifyManager', { date: tonight, id, text })
    await say('clo', 'message-1', 'Out of oat milk'); await say('clo', 'message-1', 'Out of oat milk')
    await expect(say('clo2', 'message-2', 'Not mine')).rejects.toThrow(/someone else/)
    await expect(say('clo', 'message-3', '   ')).rejects.toThrow()
    expect((await get(`closings/${tonight}`)).messages).toMatchObject([{ id: 'message-1', text: 'Out of oat milk' }])
    const told = (await db.collection('notifications').where('category', '==', 'closer_message').get()).docs.map((d) => d.data())
    expect(told.map((n) => [n.uid, n.title, n.body])).toEqual([['mgr', 'Message from clo', 'Out of oat milk']])
    await expect(run('clo', 'submitClosing', { date: tonight })).rejects.toThrow(/1 item is/)
    await check(items[0], 'unable', 'Machine is broken')
    await expect(run('clo2', 'submitClosing', { date: tonight })).rejects.toThrow(/someone else/)
    await run('clo', 'submitClosing', { date: tonight }); await run('clo', 'submitClosing', { date: tonight })
    await expect(say('clo', 'message-4', 'Too late')).rejects.toThrow(/signed off/)
    const c = await get(`closings/${tonight}`)
    expect(c).toMatchObject({ status: 'submitted', doneCount: 6, unableCount: 1, notesHandled: false, closerEmail: 'clo@example.test' })
    expect(c.instructions[0].ackedAt).toBeTruthy()
    expect((await db.collection('notifications').where('category', '==', 'closing').get()).size).toBe(1)
    await db.doc('closingTemplates/main').update({ items: [] })
    expect(Object.keys((await get(`closings/${tonight}`)).items)).toHaveLength(7)
  })
  const alerts = async (category: string) => (await db.collection('notifications').where('category', '==', category).get()).docs.map((d) => d.data()).map((n) => [n.uid, n.title, n.body])
  it('tells only the manager when the close starts, once', async () => {
    await run('clo', 'startClosing'); await run('clo', 'startClosing')
    expect(await alerts('closing_start')).toEqual([['mgr', 'clo started closing', expect.any(String)]])
  })
  it('tells the manager about a note on an item, but not about checkmarks', async () => {
    await run('clo', 'startClosing')
    const title = (await get(`closings/${tonight}`)).items['demo-i1'].title
    const p = (state: 'todo' | 'done' | 'unable', note = '') => ({ state, note, at: Timestamp.now(), deviceAt: 0, byUid: 'clo' }) as never
    const change = (before: never | undefined, after: never | undefined) => itemNoteChanged(tonight, 'demo-i1', before, after)
    await change(undefined, p('done')); await change(p('done', 'Leaking'), p('todo', 'Leaking')); await change(p('done', 'Leaking'), undefined)
    expect(await alerts('closer_message')).toEqual([])
    await change(undefined, p('done', 'Leaking')); await change(undefined, p('done', 'Leaking')) // Delivered twice, sent once.
    expect(await alerts('closer_message')).toEqual([['mgr', 'clo left a note', `${title}: Leaking`]])
    await change(p('done', 'Leaking'), p('unable', 'Leaking'))
    expect(await alerts('closer_message')).toContainEqual(['mgr', 'clo could not finish an item', `${title}: Leaking`])
  })
  it('sends the note for tomorrow once the closer stops typing', async () => {
    await run('clo', 'startClosing')
    const ref = db.doc(`closings/${tonight}`), later = () => Date.now() + 3 * 60_000
    const sent = async () => (await alerts('closer_message')).map((n) => n[2]).sort()
    await ref.update({ closingNotes: 'Oat milk' })
    await runTick(Date.now()); expect(await sent()).toEqual([])
    await ref.update({ closingNotes: 'Oat milk is low' })
    await runTick(later()); await runTick(later()); expect(await sent()).toEqual(['Oat milk is low'])
    await ref.update({ closingNotes: 'Oat milk is low. Lids too' })
    await runTick(later()); expect(await sent()).toEqual(['Oat milk is low', 'Oat milk is low. Lids too'])
    await ref.update({ closingNotes: 'Signed off with this', status: 'submitted' }); await db.doc(`closingDays/${tonight}`).update({ status: 'submitted' })
    await runTick(later()); expect(await sent()).toHaveLength(2)
  })
  it('can be reassigned without losing progress', async () => {
    await run('clo', 'startClosing'); await check('demo-i1')
    await run('mgr', 'reassignClosing', { date: tonight, uid: 'clo2' })
    expect(await get(`closings/${tonight}`)).toMatchObject({ closerUid: 'clo2', reassignments: [{ from: 'clo', to: 'clo2' }] })
    expect((await db.collection(`closings/${tonight}/progress`).get()).size).toBe(1)
    await expect(run('clo', 'submitClosing', { date: tonight })).rejects.toThrow(/someone else/)
  })
  it('does not start on a closed day', async () => {
    await db.doc('settings/shop').set({ closures: { [tonight]: { type: 'closed' } } }, { merge: true })
    await expect(run('clo', 'startClosing')).rejects.toThrow(/closed today/)
  })
})

describe('scheduled reminders', () => {
  const at = (time: string, date = '2027-01-06') => zonedToMs(date, time, LA)
  const mine = async (category: string) => (await db.collection('notifications').where('uid', '==', 'mgr').where('category', '==', category).get()).size
  it('creates the week and sends each reminder once until the order is handled', async () => {
    for (const t of ['09:00', '09:05', '09:10']) await runTick(at(t))
    expect((await db.doc(`weeks/${WEEK}`).get()).exists).toBe(true)
    expect(await mine('ordering')).toBe(1)
    await run('mgr', 'skipOrder', { orderId: `${WEEK}_half-mile`, reason: 'stocked' })
    for (const t of ['11:00', '11:45', '12:00']) await runTick(at(t))
    expect([await mine('ordering'), await mine('overdue')]).toEqual([1, 0])
  })
  it('sends the overdue alert when nobody ordered, and only to managers', async () => {
    await runTick(at('12:00')); await runTick(at('12:05'))
    expect(await mine('overdue')).toBe(1)
    expect((await db.collection('notifications').where('uid', 'in', ['clo', 'clo2']).get()).size).toBe(0)
  })
  it('fires personal task reminders once', async () => {
    await db.doc('tasks/t').set({ ownerUid: 'mgr', title: 'Fix sink', description: '', status: 'open', remindAt: Timestamp.fromMillis(at('08:00')), reminderSent: false })
    await runTick(at('07:55')); expect(await mine('task')).toBe(0)
    await runTick(at('08:00')); await runTick(at('08:05')); expect(await mine('task')).toBe(1)
  })
})

describe('sample data', () => {
  it('removes only untouched samples', async () => {
    await ensureWeek(WEEK)
    await db.doc('products/real').set({ name: 'Real syrup', demo: false, active: true, supplierId: 'urm' })
    await db.doc('products/demo-1').update({ name: 'Our espresso', demo: false })
    await db.doc('productPurchasing/demo-1').update({ demo: false })
    await run('mgr', 'removeDemo')
    expect((await db.collection('products').get()).docs.map((d) => d.id).sort()).toEqual(['demo-1', 'real'])
    expect((await get('closingTemplates/main')).items).toEqual([])
    expect(Object.keys((await get(`weeks/${WEEK}`)).lines)).toEqual(['demo-1'])
    expect((await get('users/clo')).active).toBe(true)
  })
})
