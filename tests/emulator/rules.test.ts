import { readFileSync } from 'node:fs'
import { assertFails as no, assertSucceeds as ok, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { readersOf, type Audience } from '../../shared/files'
import { Bytes, collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, setLogLevel, updateDoc, where, type Firestore } from 'firebase/firestore'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'

setLogLevel('silent')
let env: RulesTestEnvironment
const as = (uid: string) => env.authenticatedContext(uid).firestore() as unknown as Firestore
const PEOPLE: Record<string, [string, boolean]> = { mgr: ['manager', true], mgr2: ['manager', true], sup: ['supervisor', true], clo: ['closer', true], clo2: ['closer', true], emp: ['employee', true], gone: ['manager', false] }
const FILE = (audience: Audience, active = true) => ({ title: 'T', section: 'S', body: '', audience, readers: readersOf(audience, active), photos: [], active, updatedAt: null, updatedByName: 'mgr' })
const line = { name: 'Milk', qty: 1 }

beforeAll(async () => { env = await initializeTestEnvironment({ projectId: 'rules-swovel', firestore: { rules: readFileSync('firestore.rules', 'utf8') } }) })
afterAll(() => env.cleanup())
beforeEach(async () => {
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore() as unknown as Firestore
    const put = (path: string, data: object) => setDoc(doc(db, path), data)
    for (const [uid, [role, active]] of Object.entries(PEOPLE)) await put(`users/${uid}`, { email: `${uid}@example.test`, name: uid, role, active })
    await Promise.all([
      put('settings/shop', {}), put('settings/purchasing', {}), put('settings/ownership', { ownerUid: 'mgr' }), put('suppliers/urm', { name: 'URM' }), put('invites/x@example.test', { role: 'closer' }),
      put('products/p', { name: 'Milk', qty: 5, lastCountedAt: null, active: true }), put('productPurchasing/p', { priceE4: 100 }), put('stockMovements/m', { productId: 'p' }),
      put('counts/open', { status: 'open', entries: {}, startedBy: 'sup' }), put('counts/done', { status: 'submitted', entries: {} }),
      put('weeks/draft', { status: 'draft', lines: {} }), put('weeks/sent', { status: 'submitted', lines: {} }), put('weeks/sent/revisions/1', { totalCents: 1 }),
      put('orders/open', { status: 'open', lines: {}, poNumber: '', notes: '' }), put('orders/placed', { status: 'ordered', lines: {}, poNumber: '', notes: '' }), put('deliveries/d', { orderId: 'placed' }),
      put('audit/buy', { scope: 'purchasing' }), put('audit/staff', { scope: 'admin' }),
      put('tasks/mine', { ownerUid: 'mgr', sharedWith: [], title: 'secret', status: 'open' }), put('tasks/shared', { ownerUid: 'mgr', sharedWith: ['mgr2'], title: 'shared', status: 'open' }),
      put('closings/tonight', { closerUid: 'clo', status: 'in_progress', items: { a: {}, b: {} }, closingNotes: '' }), put('closings/past', { closerUid: 'clo', status: 'submitted', items: { a: {} }, closingNotes: '' }), put('closingDays/tonight', { closerUid: 'clo' }), put('closingTemplates/main', { items: [] }),
      put('instructions/all', { audience: 'all', targetUid: null, active: true }), put('instructions/private', { audience: 'user', targetUid: 'clo', active: true }), put('instructionAcks/z', { uid: 'clo' }),
      put('lowStockReports/r', { byUid: 'clo', status: 'open' }), put('trainingRecords/t', { employeeName: 'x' }), put('trainingTemplates/t', {}), put('files/all', FILE('everyone')), put('files/all/photos/p', { data: Bytes.fromUint8Array(new Uint8Array(3)) }), put('files/close', FILE('closers')), put('files/both', FILE('managers')), put('files/mgr', FILE('manager')), put('files/mgr/photos/p', { data: Bytes.fromUint8Array(new Uint8Array(3)) }), put('files/old', FILE('everyone', false)),
      put('notifications/n', { uid: 'clo', title: 'hi', readAt: null }), put('userPrefs/clo', {}),
    ])
  })
})
const read = (uid: string, path: string) => getDoc(doc(as(uid), path))
const EVERYTHING = ['settings/shop', 'settings/purchasing', 'settings/ownership', 'suppliers/urm', 'products/p', 'productPurchasing/p', 'stockMovements/m', 'counts/open', 'weeks/draft', 'weeks/sent/revisions/1', 'orders/open', 'deliveries/d', 'audit/buy', 'audit/staff', 'tasks/mine', 'closings/tonight', 'closingDays/tonight', 'closingTemplates/main', 'instructions/all', 'instructions/private', 'instructionAcks/z', 'lowStockReports/r', 'trainingRecords/t', 'trainingTemplates/t', 'notifications/n', 'invites/x@example.test', 'users/mgr', 'userPrefs/clo', 'files/all', 'files/all/photos/p', 'files/close', 'files/both', 'files/mgr', 'files/mgr/photos/p', 'files/old']

const HIDDEN = ['signInPasses/x', 'signInRequests/x']
describe('who can get in', () => {
  it('refuses signed-out, uninvited and deactivated people everywhere', async () => {
    const anon = env.unauthenticatedContext().firestore() as unknown as Firestore
    for (const p of EVERYTHING) { await no(getDoc(doc(anon, p))); await no(read('stranger', p)); await no(read('gone', p)) }
  })
  it('hides sign-in passes and requests from everyone', async () => {
    await env.withSecurityRulesDisabled((c) => Promise.all(HIDDEN.map((p) => setDoc(doc(c.firestore() as unknown as Firestore, p), { email: 'x' }))).then(() => undefined))
    for (const uid of ['mgr', 'clo', 'stranger']) for (const p of HIDDEN) await no(read(uid, p))
  })
  it('never lets anyone grant themselves access or change a role', async () => {
    await no(setDoc(doc(as('stranger'), 'users/stranger'), { role: 'manager', active: true }))
    await no(updateDoc(doc(as('clo'), 'users/clo'), { role: 'manager' }))
    await no(updateDoc(doc(as('mgr'), 'users/clo'), { role: 'manager' }))
    await no(setDoc(doc(as('mgr'), 'invites/new@example.test'), { role: 'manager' }))
    await no(updateDoc(doc(as('mgr2'), 'settings/ownership'), { ownerUid: 'mgr2' }))
  })
})
describe('role boundaries', () => {
  const allowed: Record<string, string[]> = {
    sup: ['settings/shop', 'settings/purchasing', 'suppliers/urm', 'products/p', 'productPurchasing/p', 'stockMovements/m', 'counts/open', 'weeks/draft', 'weeks/sent/revisions/1', 'orders/open', 'deliveries/d', 'audit/buy', 'closingDays/tonight', 'instructions/all', 'lowStockReports/r', 'files/all', 'files/all/photos/p', 'files/close', 'files/both'],
    emp: ['settings/shop', 'files/all', 'files/all/photos/p'],
    clo: ['settings/shop', 'products/p', 'closings/tonight', 'closingDays/tonight', 'instructions/all', 'instructions/private', 'instructionAcks/z', 'lowStockReports/r', 'notifications/n', 'userPrefs/clo', 'files/all', 'files/all/photos/p', 'files/close'],
    mgr: EVERYTHING.filter((p) => !['notifications/n', 'userPrefs/clo'].includes(p)),
  }
  for (const [uid, paths] of Object.entries(allowed)) it(`${uid} reads exactly what the role allows`, async () => {
    for (const p of EVERYTHING) await (paths.includes(p) ? ok(read(uid, p)) : no(read(uid, p))).catch(() => { throw new Error(`${uid} ${p}: expected ${paths.includes(p) ? 'allow' : 'deny'}`) })
  })
  it('lists only files shared with the role, and lets only managers change them', async () => {
    const list = (uid: string, role: string) => getDocs(query(collection(as(uid), 'files'), where('readers', 'array-contains', role)))
    await ok(list('emp', 'employee')); await ok(list('clo', 'closer')); await ok(list('mgr', 'manager')); await ok(list('mgr', 'employee')); await no(list('emp', 'closer')); await no(list('clo', 'manager')); await no(list('stranger', 'employee')); await no(getDocs(collection(as('emp'), 'files')))
    for (const uid of ['emp', 'clo', 'sup']) { await no(updateDoc(doc(as(uid), 'files/all'), { body: 'x' })); await no(setDoc(doc(as(uid), 'files/new'), FILE('everyone'))); await no(deleteDoc(doc(as(uid), 'files/all/photos/p'))) }
    await ok(setDoc(doc(as('mgr'), 'files/new'), FILE('managers'))); await no(updateDoc(doc(as('mgr'), 'files/all'), { readers: ['employee'] })); await no(setDoc(doc(as('mgr'), 'files/new/photos/x'), { data: 'text' })); await ok(setDoc(doc(as('mgr'), 'files/new/photos/x'), { data: Bytes.fromUint8Array(new Uint8Array(9)) }))
  })
  it('keeps the Employee role out of closing and stock', async () => {
    await no(setDoc(doc(as('emp'), 'lowStockReports/e'), { productId: null, productName: 'Milk', supplierId: null, level: 'low', estimate: '', notes: '', byUid: 'emp', byName: 'emp', createdAt: serverTimestamp(), status: 'open' }))
    for (const c of ['users', 'products', 'orders', 'instructions', 'closings', 'lowStockReports']) await no(getDocs(collection(as('emp'), c)))
  })
  it('keeps closers out of every management list', async () => {
    for (const c of ['users', 'orders', 'weeks', 'productPurchasing', 'suppliers', 'closings', 'instructions', 'trainingRecords', 'tasks', 'audit', 'lowStockReports']) await no(getDocs(collection(as('clo'), c)))
  })
})
describe('inventory', () => {
  it('locks quantities away from every client, even managers', async () => {
    for (const u of ['mgr', 'sup', 'clo']) await no(updateDoc(doc(as(u), 'products/p'), { qty: 99 }))
    await ok(updateDoc(doc(as('mgr'), 'products/p'), { name: 'Whole milk' }))
    await no(updateDoc(doc(as('mgr'), 'products/p'), { priceE4: 5 }))
    for (const u of ['sup', 'clo']) await no(updateDoc(doc(as(u), 'products/p'), { name: 'x' }))
    await no(deleteDoc(doc(as('mgr'), 'products/p')))
  })
  it('lets supervisors count but not reopen a finished count', async () => {
    await ok(updateDoc(doc(as('sup'), 'counts/open'), { 'entries.p': { qty: 3 } }))
    await no(updateDoc(doc(as('sup'), 'counts/open'), { status: 'submitted' }))
    await no(updateDoc(doc(as('sup'), 'counts/done'), { 'entries.p': { qty: 3 } }))
    await no(updateDoc(doc(as('clo'), 'counts/open'), { 'entries.p': { qty: 3 } }))
  })
  it('accepts honest reports from anyone on staff and lets only managers resolve them', async () => {
    const report = (f = {}) => ({ productId: null, productName: 'Lids', supplierId: null, level: 'low', estimate: '', notes: '', byUid: 'clo', byName: 'clo', createdAt: serverTimestamp(), status: 'open', ...f })
    await ok(setDoc(doc(as('clo'), 'lowStockReports/a'), report()))
    await no(setDoc(doc(as('clo'), 'lowStockReports/b'), report({ byUid: 'clo2' })))
    await no(setDoc(doc(as('clo'), 'lowStockReports/c'), report({ byName: 'Someone else' })))
    await no(setDoc(doc(as('clo'), 'lowStockReports/d'), report({ status: 'resolved' })))
    await no(read('clo2', 'lowStockReports/r'))
    await no(updateDoc(doc(as('clo'), 'lowStockReports/r'), { status: 'resolved' }))
    await ok(updateDoc(doc(as('mgr'), 'lowStockReports/r'), { status: 'resolved' }))
  })
})
describe('purchasing', () => {
  it('locks worksheets once accounting has them, and revisions forever', async () => {
    await ok(updateDoc(doc(as('mgr'), 'weeks/draft'), { 'lines.a': line }))
    await no(updateDoc(doc(as('mgr'), 'weeks/draft'), { status: 'approved' }))
    await no(updateDoc(doc(as('mgr'), 'weeks/sent'), { 'lines.a': line }))
    await no(updateDoc(doc(as('sup'), 'weeks/draft'), { 'lines.a': line }))
    await no(updateDoc(doc(as('mgr'), 'weeks/sent/revisions/1'), { totalCents: 0 }))
    await no(deleteDoc(doc(as('mgr'), 'weeks/sent/revisions/1')))
  })
  it('protects PO numbers, statuses and placed orders', async () => {
    await ok(updateDoc(doc(as('mgr'), 'orders/open'), { 'lines.a': line, linesFrom: 'edited' }))
    await no(updateDoc(doc(as('mgr'), 'orders/open'), { status: 'ordered' }))
    await no(updateDoc(doc(as('sup'), 'orders/open'), { poNumber: '1' }))
    await no(updateDoc(doc(as('mgr'), 'orders/placed'), { 'lines.a': line }))
    await ok(updateDoc(doc(as('mgr'), 'orders/placed'), { notes: 'called' }))
    await no(setDoc(doc(as('mgr'), 'audit/fake'), { scope: 'purchasing' }))
  })
})
describe('tasks', () => {
  it('are private unless shared, and sharing does not give away ownership', async () => {
    await no(read('mgr2', 'tasks/mine'))
    await ok(read('mgr2', 'tasks/shared'))
    await ok(updateDoc(doc(as('mgr2'), 'tasks/shared'), { status: 'done' }))
    await no(updateDoc(doc(as('mgr2'), 'tasks/shared'), { ownerUid: 'mgr2' }))
    await no(updateDoc(doc(as('mgr2'), 'tasks/shared'), { title: 'x' }))
    await no(deleteDoc(doc(as('mgr2'), 'tasks/shared')))
    await no(getDocs(collection(as('mgr2'), 'tasks')))
    await ok(getDocs(query(collection(as('mgr'), 'tasks'), where('ownerUid', '==', 'mgr'), where('status', '==', 'open'))))
    await ok(getDocs(query(collection(as('mgr2'), 'tasks'), where('sharedWith', 'array-contains', 'mgr2'))))
  })
})
describe('closing', () => {
  const check = (uid: string, date: string, item: string, f = {}) => setDoc(doc(as(uid), `closings/${date}/progress/${item}`), { state: 'done', note: '', at: serverTimestamp(), deviceAt: 1, byUid: uid, ...f })
  it('lets only tonight\'s closer check items, with server timestamps', async () => {
    await ok(check('clo', 'tonight', 'a'))
    await ok(check('clo', 'tonight', 'a', { state: 'todo' }))
    await no(check('clo2', 'tonight', 'a')); await no(check('mgr', 'tonight', 'a'))
    await no(check('clo', 'tonight', 'made-up')); await no(check('clo', 'past', 'a'))
    await no(check('clo', 'tonight', 'a', { at: new Date(0) }))
    await no(check('clo', 'tonight', 'b', { state: 'unable' }))
    await ok(check('clo', 'tonight', 'b', { state: 'unable', note: 'Broken' }))
  })
  it('protects the record itself', async () => {
    await ok(updateDoc(doc(as('clo'), 'closings/tonight'), { closingNotes: 'Low on ice' }))
    await no(updateDoc(doc(as('clo'), 'closings/tonight'), { status: 'submitted' }))
    await no(updateDoc(doc(as('clo'), 'closings/past'), { closingNotes: 'changed' }))
    await no(read('clo2', 'closings/tonight'))
    await no(updateDoc(doc(as('mgr'), 'closings/past'), { closingNotes: 'changed' }))
    await ok(updateDoc(doc(as('mgr'), 'closings/past'), { notesHandled: true }))
    await ok(getDocs(query(collection(as('clo'), 'closings'), where('closerUid', '==', 'clo'), where('status', '==', 'in_progress'))))
  })
  it('keeps private instructions between the manager and one employee', async () => {
    await no(read('clo2', 'instructions/private')); await no(read('sup', 'instructions/private'))
    await ok(getDocs(query(collection(as('clo2'), 'instructions'), where('audience', '==', 'all'), where('active', '==', true))))
    await no(getDocs(query(collection(as('clo2'), 'instructions'), where('targetUid', '==', 'clo'))))
    const ack = (uid: string, i: string, f = {}) => setDoc(doc(as(uid), `instructionAcks/${i}_${uid}_2027-01-06`), { instructionId: i, uid, name: uid, date: '2027-01-06', ackedAt: serverTimestamp(), ...f })
    await ok(ack('clo', 'private')); await ok(ack('clo2', 'all'))
    await no(ack('clo2', 'private')); await no(ack('clo2', 'all', { uid: 'clo' })); await no(ack('clo', 'all', { ackedAt: new Date(0) }))
  })
  it('lets people register only their own devices', async () => {
    const device = { label: 'phone', updatedAt: serverTimestamp(), signUp: 2 }
    await ok(setDoc(doc(as('clo'), 'users/clo/devices/d'), device))
    await ok(getDoc(doc(as('clo'), 'users/clo/devices/missing')))
    await no(setDoc(doc(as('clo2'), 'users/clo/devices/d'), device))
    await no(setDoc(doc(as('clo'), 'users/clo/devices/d'), { ...device, extra: 1 }))
  })
  it('lets people mark only their own notifications read or deleted', async () => {
    await ok(updateDoc(doc(as('clo'), 'notifications/n'), { readAt: serverTimestamp() }))
    await ok(updateDoc(doc(as('clo'), 'notifications/n'), { deletedAt: serverTimestamp() }))
    await no(updateDoc(doc(as('clo2'), 'notifications/n'), { deletedAt: serverTimestamp() }))
    await no(updateDoc(doc(as('clo'), 'notifications/n'), { title: 'x' }))
    await no(updateDoc(doc(as('clo2'), 'notifications/n'), { readAt: serverTimestamp() }))
  })
})
