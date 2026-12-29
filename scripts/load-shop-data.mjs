/**
 * Adds files, products and blank supplier details from a JSON file. Run in Google Cloud Shell:
 *   node scripts/load-shop-data.mjs data.json          shows what would change
 *   node scripts/load-shop-data.mjs data.json --write  saves it
 * It only adds: anything already in the app, matched by file id or by supplier and product name, is left alone.
 * Format: { files: [{ id, title, section, audience, body }], suppliers: { id: { field: value } },
 *   products: [[supplierId, name, category, unit, purchaseUnit, unitsPerPurchase, par, min, notes]] }
 * Keep the data file out of git.
 */
import { readFileSync } from 'node:fs'
import { applicationDefault, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { AUDIENCES, readersOf } from '../shared/files.ts'

const [file, flag] = process.argv.slice(2)
const data = JSON.parse(readFileSync(file, 'utf8'))
initializeApp(process.env.FIRESTORE_EMULATOR_HOST ? { projectId: 'demo-swovel' } : { credential: applicationDefault(), projectId: 'swovel-hq' })
const db = getFirestore(), batch = db.batch()
let skipped = 0

for (const f of data.files ?? []) {
  if (!AUDIENCES.includes(f.audience) || !f.title || f.body.length > 50_000) throw new Error(`Check the file "${f.title}"`)
  const ref = db.doc(`files/${f.id}`)
  if ((await ref.get()).exists) { skipped++; continue }
  batch.create(ref, { title: f.title, section: f.section, audience: f.audience, readers: readersOf(f.audience, true), body: f.body, photos: [], active: true, updatedAt: FieldValue.serverTimestamp(), updatedByName: 'Claude' })
  console.log(`+ file: ${f.title} (${f.audience})`)
}
for (const [id, fields] of Object.entries(data.suppliers ?? {})) {
  const now = (await db.doc(`suppliers/${id}`).get()).data()
  if (!now) throw new Error(`No supplier "${id}"`)
  const blank = Object.fromEntries(Object.entries(fields).filter(([k]) => now[k] === ''))
  if (Object.keys(blank).length) { batch.update(db.doc(`suppliers/${id}`), blank); console.log(`~ supplier ${id}: ${Object.keys(blank).join(', ')}`) }
}
const have = (await db.collection('products').get()).docs.map((d) => d.data())
console.log(`Products now: ${have.length}, of which sample: ${have.filter((p) => p.demo).length}`)
const key = (s, n) => `${s}|${n.toLowerCase()}`, taken = new Set(have.map((p) => key(p.supplierId, p.name)))
let order = Math.max(0, ...have.map((p) => p.countOrder))
for (const [supplierId, name, category, unit, purchaseUnit, unitsPerPurchase, par, min, notes] of data.products ?? []) {
  if (taken.has(key(supplierId, name))) { skipped++; continue }
  taken.add(key(supplierId, name))
  const ref = db.collection('products').doc()
  batch.create(ref, { name, supplierId, code: '', category, location: '', unit, purchaseUnit, unitsPerPurchase, qty: null, par, min, countOrder: (order += 10), lastCountedAt: null, lastCountedByName: null, qtyChangedAt: null, lastChangeType: null, active: true, demo: false })
  batch.create(db.doc(`productPurchasing/${ref.id}`), { supplierId, priceE4: null, standardQty: null, weekly: false, notes, demo: false })
  console.log(`+ ${supplierId}: ${name}`)
}
console.log(`${skipped} already there`)
if (flag === '--write') { await batch.commit(); console.log('Saved') } else console.log('Nothing saved. Add --write to save.')
