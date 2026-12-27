import type { Product, ProductPurchasing, TemplateCategory, TemplateItem } from './types'

/** Made-up sample data. Every record carries demo: true and an id starting "demo-". */
type Row = [supplier: string, name: string, category: string, location: string, unit: string, purchaseUnit: string, per: number, par: number, min: number, price: number | null, standard: number | null]
const ROWS: Row[] = [
  ['half-mile', 'Sample Espresso Blend', 'Coffee', 'Dry storage', 'bag', 'bag', 1, 12, 4, 725_000, 6],
  ['half-mile', 'Sample Drip Roast', 'Coffee', 'Dry storage', 'bag', 'bag', 1, 6, 2, 610_000, 3],
  ['half-mile', 'Sample Decaf', 'Coffee', 'Dry storage', 'bag', 'bag', 1, 3, 1, 680_000, null],
  ['insight', 'Sample 12 oz Hot Cups', 'Cups', 'Back shelf', 'sleeve', 'case', 20, 40, 10, 894_500, 1],
  ['insight', 'Sample Hot Cup Lids', 'Cups', 'Back shelf', 'sleeve', 'case', 10, 30, 8, 521_000, 1],
  ['insight', 'Sample Napkins', 'Paper', 'Back shelf', 'pack', 'case', 12, 24, 6, null, null],
  ['urm', 'Sample Whole Milk', 'Dairy', 'Walk-in fridge', 'gallon', 'case', 4, 24, 8, 158_800, 5],
  ['urm', 'Sample Oat Milk', 'Dairy', 'Walk-in fridge', 'carton', 'case', 12, 24, 6, 389_900, 2],
  ['urm', 'Sample Black Tea', 'Tea', 'Front counter', 'box', 'box', 1, 6, 2, 46_250, 2],
]
export function demoProducts() {
  return ROWS.map(([supplierId, name, category, location, unit, purchaseUnit, unitsPerPurchase, par, min, priceE4, standardQty], i) => ({
    id: `demo-${i + 1}`,
    product: { name, supplierId, code: '', category, location, unit, purchaseUnit, unitsPerPurchase, qty: null, par, min, countOrder: (i + 1) * 10, lastCountedAt: null, lastCountedByName: null, qtyChangedAt: null, lastChangeType: null, active: true, demo: true } satisfies Product,
    purchasing: { supplierId, priceE4, standardQty, weekly: standardQty != null, notes: '', demo: true } satisfies ProductPurchasing,
  }))
}
function template(groups: Record<string, string[]>): { categories: TemplateCategory[]; items: TemplateItem[] } {
  const categories = Object.keys(groups).map((name, i) => ({ id: `demo-c${i + 1}`, name }))
  let n = 0
  const items = Object.values(groups).flatMap((titles, i) => titles.map((title) => ({ id: `demo-i${++n}`, categoryId: categories[i].id, title, instructions: '', days: [] as number[], active: true })))
  return { categories, items }
}
export const demoClosing = template({
  'Sample: Espresso bar': ['Sample: Clean the espresso machine', 'Sample: Empty the knock box', 'Sample: Wipe down the counters'],
  'Sample: Front of house': ['Sample: Wipe tables', 'Sample: Sweep the floor'],
  'Sample: Before you leave': ['Sample: Take out the trash', 'Sample: Lock the doors'],
})
export const demoTraining = template({
  'Sample: Drinks': ['Sample: Pull an espresso shot', 'Sample: Steam milk'],
  'Sample: Register': ['Sample: Open the register', 'Sample: Take an order'],
})
