import { z } from 'zod'
import { roundQty } from '../../shared/money'
import type { InventoryCount, Product, StockMovement } from '../../shared/types'
import { action, db, fail, now, Timestamp, type Actor } from './core'

export const qty = z.number().min(0).max(1_000_000)

/** One history row. The same rows feed future usage and forecasting features. */
export function movement(actor: Actor, productId: string, p: Product, m: Pick<StockMovement, 'type' | 'before' | 'after' | 'delta' | 'refId' | 'note'>) {
  return { ...m, productId, productName: p.name, supplierId: p.supplierId, unit: p.unit, at: now(), byUid: actor.uid, byName: actor.name, demo: p.demo }
}

export const stockActions = {
  submitCount: action(['manager', 'supervisor'], z.object({ countId: z.string().min(1) }), async (actor, { countId }) =>
    db.runTransaction(async (tx) => {
      const ref = db.doc(`counts/${countId}`)
      const count = (await tx.get(ref)).data() as InventoryCount | undefined
      if (!count) throw fail('That count was not found.', 'not-found')
      if (count.status === 'submitted') return { saved: count.results?.length ?? 0, conflicts: count.conflicts ?? [] } // Safe to retry.
      if (count.status !== 'open') throw fail('That count was discarded.')

      const counted = Object.entries(count.entries).filter(([, e]) => !e.skipped && e.qty != null)
      if (!counted.length) throw fail('Count at least one product before submitting.')
      const snaps = await tx.getAll(...counted.map(([id]) => db.doc(`products/${id}`)))
      const results: NonNullable<InventoryCount['results']> = []
      const conflicts: string[] = []
      counted.forEach(([id, e], i) => {
        const p = snaps[i].data() as Product | undefined
        if (!p) return
        if (!(qty.safeParse(e.qty).success)) throw fail(`The amount for ${p.name} is not valid.`, 'invalid-argument')
        const at = Math.min(e.at, Date.now())
        let after = roundQty(e.qty!)
        const changedSince = (p.qtyChangedAt?.toMillis() ?? 0) > at
        if (changedSince && p.lastChangeType === 'count') { conflicts.push(`${p.name}: a newer count was kept`); return }
        // Stock that arrived after this shelf was counted still belongs on top of the count.
        if (changedSince && p.qty != null && e.base != null) { after = Math.max(0, roundQty(after + p.qty - e.base)); conflicts.push(`${p.name}: combined with a change made after you counted it`) }
        tx.update(snaps[i].ref, { qty: after, lastCountedAt: Timestamp.fromMillis(at), lastCountedByName: actor.name, qtyChangedAt: now(), lastChangeType: 'count' })
        tx.create(db.collection('stockMovements').doc(), movement(actor, id, p, { type: 'count', before: p.qty, after, delta: p.qty == null ? null : roundQty(after - p.qty), refId: countId, note: '' }))
        results.push({ name: p.name, unit: p.unit, before: p.qty, after })
      })
      tx.update(ref, { status: 'submitted', submittedAt: now(), submittedByName: actor.name, results, conflicts })
      return { saved: results.length, conflicts }
    })),

  adjustStock: action(['manager'], z.object({ productId: z.string().min(1), qty, note: z.string().max(500), counted: z.boolean() }), async (actor, input) => {
    await db.runTransaction(async (tx) => {
      const ref = db.doc(`products/${input.productId}`)
      const p = (await tx.get(ref)).data() as Product | undefined
      if (!p) throw fail('That product was not found.', 'not-found')
      const after = roundQty(input.qty), type = input.counted ? 'count' : 'adjustment'
      tx.update(ref, { qty: after, qtyChangedAt: now(), lastChangeType: type, ...(input.counted && { lastCountedAt: now(), lastCountedByName: actor.name }) })
      tx.create(db.collection('stockMovements').doc(), movement(actor, input.productId, p, { type, before: p.qty, after, delta: p.qty == null ? null : roundQty(after - p.qty), refId: null, note: input.note }))
    })
  }),
}
