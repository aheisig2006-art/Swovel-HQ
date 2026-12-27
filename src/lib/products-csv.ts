import { parseCsv, toCsv } from '../../shared/csv'
import { parsePrice, parseQty, priceToInput } from '../../shared/money'
import type { Product, ProductPurchasing, Supplier } from '../../shared/types'
import type { WithId } from './data'
import type { FullProduct } from './context'

export const CSV_COLUMNS = ['Supplier', 'Product', 'Code', 'Category', 'Location', 'Counted by', 'Ordered by', 'Counted units per order unit', 'Desired amount', 'Low at', 'Price per order unit', 'Usual weekly order', 'On weekly worksheet', 'Notes']
export const productsToCsv = (products: FullProduct[], name: (id: string) => string) => toCsv([CSV_COLUMNS, ...products.filter((p) => p.active).map((p) => [name(p.supplierId), p.name, p.code, p.category, p.location, p.unit, p.purchaseUnit, p.unitsPerPurchase, p.par, p.min, priceToInput(p.money?.priceE4 ?? null), p.money?.standardQty, p.money?.weekly ? 'yes' : 'no', p.money?.notes])])

export interface ImportRow {
  line: number
  existing: FullProduct | null
  product: Pick<Product, 'name' | 'supplierId' | 'code' | 'category' | 'location' | 'unit' | 'purchaseUnit' | 'unitsPerPurchase' | 'par' | 'min'>
  money: Pick<ProductPurchasing, 'priceE4' | 'standardQty' | 'weekly' | 'notes'>
  /** Must be fixed in the file. */
  errors: string[]
  /** Imported as shown, but a person should look. */
  questions: string[]
}
/** Reads a product file without writing anything, so a person can review it first. */
export function readProductCsv(text: string, suppliers: WithId<Supplier>[], products: FullProduct[]): { rows: ImportRow[]; problem?: string } {
  const table = parseCsv(text)
  const head = table[0]?.map((h) => h.toLowerCase()) ?? []
  const col = Object.fromEntries(CSV_COLUMNS.map((c) => [c, head.indexOf(c.toLowerCase())]))
  if (col.Supplier < 0 || col.Product < 0) return { rows: [], problem: 'The first row must contain at least the "Supplier" and "Product" columns. Download the template to see the format.' }
  const seen = new Set<string>()
  return { rows: table.slice(1).map((r, i) => {
    const cell = (c: string) => (col[c] >= 0 ? (r[col[c]] ?? '') : '')
    const errors: string[] = [], questions: string[] = []
    const num = (c: string) => { const v = cell(c); if (!v) return null; const n = parseQty(v); if (n == null) errors.push(`${c} "${v}" is not a number`); return n }
    const name = cell('Product'), supplier = suppliers.find((s) => s.name.toLowerCase() === cell('Supplier').toLowerCase())
    if (!name) errors.push('No product name')
    if (!supplier) errors.push(`Unknown supplier "${cell('Supplier')}"`)
    const priceText = cell('Price per order unit'), priceE4 = parsePrice(priceText)
    if (priceText && priceE4 == null) errors.push(`Price "${priceText}" is not valid`)
    const same = products.filter((p) => p.supplierId === supplier?.id && !p.demo)
    const code = cell('Code'), existing = (code && same.find((p) => p.code === code)) || same.find((p) => p.name.toLowerCase() === name.toLowerCase()) || null
    const key = `${supplier?.id}|${code || name.toLowerCase()}`
    if (seen.has(key)) errors.push('Listed twice in this file')
    seen.add(key)
    const unit = cell('Counted by'), purchaseUnit = cell('Ordered by'), per = num('Counted units per order unit')
    if (!unit || !purchaseUnit) questions.push('Unit missing, "item" will be used')
    if (per == null && unit.toLowerCase() !== purchaseUnit.toLowerCase()) questions.push(`How many ${unit || 'item'}s per ${purchaseUnit || 'item'}? 1 will be used`)
    if (per === 0) errors.push('Units per order unit cannot be 0')
    if (!priceText) questions.push('No price')
    if (existing && existing.name !== name) questions.push(`Will rename "${existing.name}"`)
    return { line: i + 2, existing, errors, questions,
      product: { name, supplierId: supplier?.id ?? '', code, category: cell('Category'), location: cell('Location'), unit: unit || 'item', purchaseUnit: purchaseUnit || unit || 'item', unitsPerPurchase: per ?? 1, par: num('Desired amount'), min: num('Low at') },
      money: { priceE4, standardQty: num('Usual weekly order'), weekly: /^(y|yes|true|1)$/i.test(cell('On weekly worksheet')), notes: cell('Notes') } }
  }) }
}
