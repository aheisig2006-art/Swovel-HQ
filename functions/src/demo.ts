import { z } from 'zod'
import { demoClosing, demoProducts, demoTraining } from '../../shared/demo'
import { EDITABLE_WEEK_STATUSES, type ChecklistTemplate, type SupplierOrder, type Week } from '../../shared/types'
import { action, db, now } from './core'

const without = <T extends { productId: string | null }>(lines: Record<string, T>, gone: Set<string>) => Object.fromEntries(Object.entries(lines).filter(([, l]) => !l.productId || !gone.has(l.productId)))

export const demoActions = {
  loadDemo: action(['manager'], z.object({}), async () => {
    const batch = db.batch()
    const existing = new Set((await db.collection('products').where('demo', '==', true).get()).docs.map((d) => d.id))
    for (const { id, product, purchasing } of demoProducts()) {
      if (existing.has(id) || (await db.doc(`products/${id}`).get()).exists) continue // Never overwrite something a person edited.
      batch.set(db.doc(`products/${id}`), product)
      batch.set(db.doc(`productPurchasing/${id}`), purchasing)
    }
    const main = (await db.doc('closingTemplates/main').get()).data() as ChecklistTemplate | undefined
    if (!main?.items.length) batch.set(db.doc('closingTemplates/main'), { name: 'Closing checklist', version: (main?.version ?? 0) + 1, ...demoClosing, demo: true, updatedAt: now() })
    batch.set(db.doc('trainingTemplates/demo-training'), { name: 'Sample: Barista training', version: 1, ...demoTraining, demo: true, updatedAt: now() })
    await batch.commit()
  }),

  /** Deletes only records still flagged demo. Editing a sample record clears its flag, so real work survives. */
  removeDemo: action(['manager'], z.object({}), async () => {
    const [products, moves, weeks, orders, counts, main, training] = await Promise.all([
      db.collection('products').where('demo', '==', true).get(), db.collection('stockMovements').where('demo', '==', true).get(),
      db.collection('weeks').where('status', 'in', EDITABLE_WEEK_STATUSES).get(), db.collection('orders').where('status', '==', 'open').get(),
      db.collection('counts').where('status', '==', 'open').get(), db.doc('closingTemplates/main').get(), db.collection('trainingTemplates').where('demo', '==', true).get(),
    ])
    const gone = new Set(products.docs.map((d) => d.id))
    const w = db.bulkWriter()
    for (const d of products.docs) { void w.delete(d.ref); void w.delete(db.doc(`productPurchasing/${d.id}`)) }
    for (const d of [...moves.docs, ...training.docs]) void w.delete(d.ref)
    for (const d of weeks.docs) void w.update(d.ref, { lines: without((d.data() as Week).lines, gone) })
    for (const d of orders.docs) void w.update(d.ref, { lines: without((d.data() as SupplierOrder).lines, gone) })
    for (const d of counts.docs) void w.update(d.ref, { productIds: (d.data().productIds as string[]).filter((id) => !gone.has(id)), entries: Object.fromEntries(Object.entries(d.data().entries).filter(([id]) => !gone.has(id))) })
    if (main.data()?.demo) void w.update(main.ref, { categories: [], items: [], demo: false, version: main.data()!.version + 1 })
    await w.close()
    return { products: gone.size }
  }),
}
