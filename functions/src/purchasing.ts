import { z } from 'zod'
import { dayInWeek, localDate, startOfWeek } from '../../shared/dates'
import { roundQty } from '../../shared/money'
import { approvalEstimate, missingPo, newOrder, orderIdFor, orderLinesFromPlan, orderTotals, worksheetTotals } from '../../shared/purchasing'
import { EDITABLE_WEEK_STATUSES, WEEK_STATUSES, WEEK_STATUS_LABEL, type Product, type ProductPurchasing, type Supplier, type SupplierOrder, type Week, type WorksheetLine } from '../../shared/types'
import { action, allSuppliers, audit, db, fail, notify, now, purchasingSettings, shopSettings, uidsWithRole, type Actor } from './core'
import { movement, qty } from './stock'

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const orderId = z.string().min(1).max(200)

async function productData() {
  const [products, purchasing] = await Promise.all([db.collection('products').where('active', '==', true).get(), db.collection('productPurchasing').get()])
  const money = new Map(purchasing.docs.map((d) => [d.id, d.data() as ProductPurchasing]))
  return products.docs.map((d) => ({ id: d.id, p: d.data() as Product, m: money.get(d.id) }))
}
function lineFor(id: string, p: Product, m: ProductPurchasing | undefined): WorksheetLine {
  return { productId: id, supplierId: p.supplierId, name: p.name, code: p.code, unit: p.purchaseUnit || p.unit, priceE4: m?.priceE4 ?? null, standardQty: m?.standardQty ?? null, qty: m?.standardQty ?? null, included: !!m?.weekly, notes: '', sort: p.countOrder }
}

/** Creates the week's worksheet and one order per supplier. Safe to run any number of times. */
export async function ensureWeek(weekStart: string): Promise<boolean> {
  const ref = db.doc(`weeks/${weekStart}`)
  if ((await ref.get()).exists) return false
  const [products, suppliers] = await Promise.all([productData(), allSuppliers()])
  return db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) return false
    const lines = Object.fromEntries(products.filter((x) => suppliers[x.p.supplierId]?.active).map((x) => [x.id, lineFor(x.id, x.p, x.m)]))
    tx.create(ref, { weekStart, status: 'draft', lines, notes: '', revision: 0, submittedRevision: null, createdAt: now() })
    for (const [id, s] of Object.entries(suppliers)) if (s.active) tx.set(db.doc(`orders/${orderIdFor(weekStart, id)}`), newOrder(weekStart, id, s), { merge: true })
    return true
  })
}

async function currentWeekStart() {
  const [shop, p] = await Promise.all([shopSettings(), purchasingSettings()])
  return startOfWeek(localDate(Date.now(), shop.timezone), p.weekStartsOn)
}

/** Keeps this week's unplaced order in step when a manager edits a supplier's schedule. */
export async function supplierChanged(id: string, before: Supplier | undefined, after: Supplier | undefined) {
  if (!after?.active) return
  const weekStart = await currentWeekStart()
  await db.runTransaction(async (tx) => {
    const ref = db.doc(`orders/${orderIdFor(weekStart, id)}`)
    const [week, snap] = await tx.getAll(db.doc(`weeks/${weekStart}`), ref)
    if (!week.exists) return
    if (!snap.exists) { tx.create(ref, newOrder(weekStart, id, after)); return }
    const o = snap.data() as SupplierOrder
    if (o.status !== 'open') return
    const change: Partial<SupplierOrder> = {}
    if (o.supplierName !== after.name) change.supplierName = after.name
    // Leave one-off exceptions alone: only follow values that still match the old defaults.
    if (before && o.orderDate === dayInWeek(weekStart, before.orderDay)) change.orderDate = dayInWeek(weekStart, after.orderDay)
    if (before && o.deadline === before.deadline) change.deadline = after.deadline
    if (before && o.poRequired === before.poRequired) change.poRequired = after.poRequired
    if (Object.keys(change).length) tx.update(ref, { ...change })
  })
}

function mustOrder(snap: FirebaseFirestore.DocumentSnapshot): SupplierOrder {
  if (!snap.exists) throw fail('That order was not found.', 'not-found')
  return snap.data() as SupplierOrder
}

export const purchasingActions = {
  ensureWeek: action(['manager'], z.object({ weekStart: date }), async (_actor, { weekStart }) => {
    const p = await purchasingSettings()
    if (startOfWeek(weekStart, p.weekStartsOn) !== weekStart) throw fail('That date is not the first day of a business week.', 'invalid-argument')
    return { created: await ensureWeek(weekStart) }
  }),

  /** Pulls new products and current names, codes and prices into an editable worksheet. Quantities are kept. */
  refreshWeek: action(['manager'], z.object({ weekStart: date }), async (_actor, { weekStart }) => {
    const [products, suppliers] = await Promise.all([productData(), allSuppliers()])
    return db.runTransaction(async (tx) => {
      const ref = db.doc(`weeks/${weekStart}`)
      const week = (await tx.get(ref)).data() as Week | undefined
      if (!week || !EDITABLE_WEEK_STATUSES.includes(week.status)) throw fail('This worksheet is locked. Reopen it to make changes.')
      const lines = { ...week.lines }
      let added = 0, updated = 0
      for (const { id, p, m } of products) {
        if (!suppliers[p.supplierId]?.active) continue
        const fresh = lineFor(id, p, m), old = lines[id]
        if (!old) { lines[id] = fresh; added++; continue }
        const next = { ...old, name: fresh.name, code: fresh.code, unit: fresh.unit, supplierId: fresh.supplierId, priceE4: fresh.priceE4, standardQty: fresh.standardQty, sort: fresh.sort, qty: old.qty ?? fresh.standardQty }
        if (JSON.stringify(next) !== JSON.stringify(old)) { lines[id] = next; updated++ }
      }
      tx.update(ref, { lines, updatedAt: now() })
      return { added, updated }
    })
  }),

  setWeekStatus: action(['manager', 'supervisor'], z.object({ weekStart: date, status: z.enum(WEEK_STATUSES), from: z.enum(WEEK_STATUSES) }), async (actor, { weekStart, status, from }) => {
    if (actor.role === 'supervisor' && EDITABLE_WEEK_STATUSES.includes(status)) throw fail('Only a manager can reopen the worksheet.', 'permission-denied')
    const [settings, suppliers, products] = await Promise.all([purchasingSettings(), allSuppliers(), productData()])
    const byId = Object.fromEntries(products.map((x) => [x.id, x.p]))
    return db.runTransaction(async (tx) => {
      const ref = db.doc(`weeks/${weekStart}`)
      const week = (await tx.get(ref)).data() as Week | undefined
      if (!week) throw fail('That worksheet was not found.', 'not-found')
      if (week.status === status) return { revision: week.revision }
      if (week.status !== from) throw fail(`Someone already changed this to "${WEEK_STATUS_LABEL[week.status]}".`)
      const orders = (await tx.get(db.collection('orders').where('weekStart', '==', weekStart))).docs

      const wasEditable = EDITABLE_WEEK_STATUSES.includes(week.status)
      // Anything past "shared" implies the worksheet went to accounting, so it needs a frozen copy.
      const kind = wasEditable && !EDITABLE_WEEK_STATUSES.includes(status) ? 'submitted' : wasEditable && status === 'shared' ? 'shared' : null
      const change: Partial<Week> = { status }
      if (kind) {
        const totals = worksheetTotals(week.lines)
        const used = Object.entries(suppliers).filter(([id]) => totals.bySupplier[id]).sort((a, b) => a[1].sortOrder - b[1].sortOrder).map(([id, s]) => ({ id, name: s.name }))
        if (kind === 'submitted' && !Object.values(week.lines).some((l) => l.included)) throw fail('Include at least one product first.')
        change.revision = week.revision + 1
        if (kind === 'submitted') change.submittedRevision = change.revision
        tx.create(ref.collection('revisions').doc(String(change.revision)), {
          number: change.revision, kind, weekStart, lines: week.lines, notes: week.notes, totalCents: totals.totalCents, at: now(), byName: actor.name,
          suppliers: used.map((s) => ({ ...s, subtotalCents: totals.bySupplier[s.id].cents })), approvals: approvalEstimate(totals, used, settings),
        })
      }
      tx.update(ref, { ...change, updatedAt: now() })
      if (kind === 'submitted')
        for (const d of orders) {
          const o = d.data() as SupplierOrder
          if (o.status === 'open' && o.linesFrom !== 'edited') tx.update(d.ref, { lines: orderLinesFromPlan(week.lines, o.supplierId, byId), linesFrom: 'plan' })
        }
      audit(tx, actor, { scope: 'purchasing', type: 'week-status', weekStart, before: WEEK_STATUS_LABEL[week.status], after: WEEK_STATUS_LABEL[status], summary: `Worksheet marked "${WEEK_STATUS_LABEL[status]}"${change.revision ? ` (version ${change.revision})` : ''}` })
      return { revision: change.revision ?? week.revision }
    })
  }),

  setPoNumbers: action(['manager', 'supervisor'], z.object({ entries: z.array(z.object({ orderId, poNumber: z.string().trim().max(60) })).min(1).max(30) }), async (actor, { entries }) => {
    const changed = await db.runTransaction(async (tx) => {
      const snaps = await tx.getAll(...entries.map((e) => db.doc(`orders/${e.orderId}`)))
      const weeks = [...new Set(snaps.map((s) => mustOrder(s).weekStart))]
      const siblings = await Promise.all(weeks.map((w) => tx.get(db.collection('orders').where('weekStart', '==', w))))
      const weekSnaps = await tx.getAll(...weeks.map((w) => db.doc(`weeks/${w}`)))
      const next = new Map(entries.map((e) => [e.orderId, e.poNumber]))
      const names: string[] = []
      for (const s of snaps) {
        const o = mustOrder(s), po = next.get(s.id)!
        if (po === o.poNumber) continue
        if (o.status === 'skipped') throw fail(`${o.supplierName} was skipped this week.`)
        tx.update(s.ref, { poNumber: po, poByName: actor.name, poAt: now() })
        audit(tx, actor, { scope: 'purchasing', type: 'po', orderId: s.id, weekStart: o.weekStart, before: o.poNumber, after: po, summary: !po ? `${o.supplierName} PO number removed (was ${o.poNumber})` : o.poNumber ? `${o.supplierName} PO number changed from ${o.poNumber} to ${po}` : `${o.supplierName} PO number ${po} entered` })
        names.push(o.supplierName)
      }
      weekSnaps.forEach((w, i) => {
        const status = (w.data() as Week | undefined)?.status
        const complete = siblings[i].docs.every((d) => !missingPo({ ...(d.data() as SupplierOrder), poNumber: next.get(d.id) ?? d.data().poNumber }))
        if (names.length && complete && status && ['submitted', 'awaiting', 'approved'].includes(status)) tx.update(w.ref, { status: 'po_received' })
      })
      return names
    })
    if (changed.length) await notify((await uidsWithRole(['manager'])).filter((u) => u !== actor.uid), { key: `po-entered:${entries.map((e) => `${e.orderId}=${e.poNumber}`).join()}`, category: 'po', title: 'PO numbers entered', body: `${actor.name} updated ${changed.join(', ')}.`, link: '/orders/po' })
    return { changed: changed.length }
  }),

  fillOrderFromPlan: action(['manager'], z.object({ orderId }), async (_actor, input) => {
    const products = Object.fromEntries((await productData()).map((x) => [x.id, x.p]))
    await db.runTransaction(async (tx) => {
      const ref = db.doc(`orders/${input.orderId}`)
      const o = mustOrder(await tx.get(ref))
      if (o.status !== 'open') throw fail('This order was already handled.')
      const week = (await tx.get(db.doc(`weeks/${o.weekStart}`))).data() as Week | undefined
      if (!week) throw fail('This week has no worksheet.')
      tx.update(ref, { lines: orderLinesFromPlan(week.lines, o.supplierId, products), linesFrom: 'plan' })
    })
  }),

  placeOrder: action(['manager'], z.object({ orderId, withoutPo: z.boolean() }), async (actor, input) => {
    await db.runTransaction(async (tx) => {
      const ref = db.doc(`orders/${input.orderId}`)
      const o = mustOrder(await tx.get(ref))
      if (o.status !== 'open') throw fail(`This order was already marked ${o.status}${o.orderedByName ? ` by ${o.orderedByName}` : ''}.`)
      if (!Object.values(o.lines).some((l) => l.qty)) throw fail('Add at least one product with a quantity first.')
      if (missingPo(o) && !input.withoutPo) throw fail('This order still needs a PO number.')
      const { cents } = orderTotals(o.lines)
      tx.update(ref, { status: 'ordered', orderedAt: now(), orderedByName: actor.name, estimatedCents: cents })
      audit(tx, actor, { scope: 'purchasing', type: 'order', orderId: input.orderId, weekStart: o.weekStart, summary: `${o.supplierName} order marked as placed${missingPo(o) ? ' without a PO number' : ''}` })
    })
  }),
  skipOrder: action(['manager'], z.object({ orderId, reason: z.string().trim().max(300) }), async (actor, input) => {
    await db.runTransaction(async (tx) => {
      const ref = db.doc(`orders/${input.orderId}`)
      const o = mustOrder(await tx.get(ref))
      if (o.status !== 'open') throw fail('This order was already handled.')
      tx.update(ref, { status: 'skipped', skippedReason: input.reason })
      audit(tx, actor, { scope: 'purchasing', type: 'order', orderId: input.orderId, weekStart: o.weekStart, summary: `${o.supplierName} order skipped${input.reason ? `: ${input.reason}` : ''}` })
    })
  }),
  reopenOrder: action(['manager'], z.object({ orderId }), async (actor, input) => {
    await db.runTransaction(async (tx) => {
      const ref = db.doc(`orders/${input.orderId}`)
      const o = mustOrder(await tx.get(ref))
      if (o.receiptCount > 0) throw fail('Part of this order was already received, so it cannot be reopened.')
      if (o.status === 'open') return
      tx.update(ref, { status: 'open' })
      audit(tx, actor, { scope: 'purchasing', type: 'order', orderId: input.orderId, weekStart: o.weekStart, summary: `${o.supplierName} order reopened (was ${o.status})` })
    })
  }),

  /** `receiptNumber` must be the next one, so a double tap or a second phone cannot add stock twice. */
  receiveOrder: action(['manager'], z.object({ orderId, receiptNumber: z.int().min(1), lines: z.record(z.string(), qty), complete: z.boolean(), note: z.string().max(1000) }), async (actor: Actor, input) =>
    db.runTransaction(async (tx) => {
      const ref = db.doc(`orders/${input.orderId}`)
      const o = mustOrder(await tx.get(ref))
      if (input.receiptNumber <= o.receiptCount) return { duplicate: true, uncounted: [] as string[] }
      if (o.status !== 'ordered' && o.status !== 'partial') throw fail('Mark the order as placed before receiving it.')
      if (input.receiptNumber !== o.receiptCount + 1) throw fail('This order changed. Go back and open it again.')
      const got = Object.entries(input.lines).filter(([id, n]) => n > 0 && o.lines[id])
      if (!got.length && !input.complete) throw fail('Enter at least one quantity.')

      const add = new Map<string, number>()
      for (const [id, n] of got) {
        const l = o.lines[id]
        if (l.productId) add.set(l.productId, roundQty((add.get(l.productId) ?? 0) + n * l.unitsPerPurchase))
      }
      const snaps = add.size ? await tx.getAll(...[...add.keys()].map((id) => db.doc(`products/${id}`))) : []
      const deliveryId = `${input.orderId}_${input.receiptNumber}`
      const uncounted: string[] = []
      for (const s of snaps) {
        const p = s.data() as Product | undefined
        if (!p) continue
        const delta = add.get(s.id)!
        // Never counted means the starting amount is unknown, so the total stays unknown too.
        const after = p.qty == null ? null : roundQty(p.qty + delta)
        if (after == null) uncounted.push(p.name)
        else tx.update(s.ref, { qty: after, qtyChangedAt: now(), lastChangeType: 'delivery' })
        tx.create(db.collection('stockMovements').doc(), movement(actor, s.id, p, { type: 'delivery', before: p.qty, after, delta, refId: deliveryId, note: '' }))
      }
      const received = { ...o.received }
      for (const [id, n] of got) received[id] = roundQty((received[id] ?? 0) + n)
      const done = input.complete || Object.entries(o.lines).every(([id, l]) => (received[id] ?? 0) >= (l.qty ?? 0))
      tx.create(db.doc(`deliveries/${deliveryId}`), { orderId: input.orderId, supplierId: o.supplierId, supplierName: o.supplierName, lines: got.map(([id, n]) => ({ lineId: id, productId: o.lines[id].productId, name: o.lines[id].name, unit: o.lines[id].unit, qty: n })), at: now(), byUid: actor.uid, byName: actor.name, note: input.note })
      tx.update(ref, { received, receiptCount: input.receiptNumber, status: done ? 'received' : 'partial', ...(done && { receivedAt: now() }) })
      audit(tx, actor, { scope: 'purchasing', type: 'order', orderId: input.orderId, weekStart: o.weekStart, summary: `${o.supplierName} delivery ${input.receiptNumber} confirmed${done ? ', order complete' : ''}` })
      return { duplicate: false, uncounted }
    })),
}
