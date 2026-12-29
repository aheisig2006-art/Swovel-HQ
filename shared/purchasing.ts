import type { ApprovalTier, OrderLine, Product, PurchasingSettings, Supplier, SupplierOrder, WorksheetLine } from './types'
import { dayInWeek, localDate, zonedToMs } from './dates'
import { lineCents, roundQty } from './money'

export interface LineIssue { lineId: string; name: string; supplierId: string; problem: 'price' | 'quantity' }
export interface WorksheetTotals {
  totalCents: number
  bySupplier: Record<string, { cents: number; included: number }>
  /** Included lines the total cannot account for. Never treated as $0. */
  issues: LineIssue[]
}
export function worksheetTotals(lines: Record<string, WorksheetLine>): WorksheetTotals {
  const out: WorksheetTotals = { totalCents: 0, bySupplier: {}, issues: [] }
  for (const [lineId, l] of Object.entries(lines)) {
    const s = (out.bySupplier[l.supplierId] ??= { cents: 0, included: 0 })
    if (!l.included) continue
    s.included++
    if (l.qty == null || l.qty <= 0) out.issues.push({ lineId, name: l.name, supplierId: l.supplierId, problem: 'quantity' })
    if (l.priceE4 == null) out.issues.push({ lineId, name: l.name, supplierId: l.supplierId, problem: 'price' })
    if (l.qty != null && l.priceE4 != null) {
      const cents = lineCents(l.priceE4, l.qty)
      s.cents += cents
      out.totalCents += cents
    }
  }
  return out
}

export function approvalsFor(cents: number, tiers: ApprovalTier[]): number {
  const sorted = [...tiers].sort((a, b) => (a.upToCents ?? Infinity) - (b.upToCents ?? Infinity))
  return (sorted.find((t) => t.upToCents == null || cents <= t.upToCents) ?? sorted[sorted.length - 1])?.approvals ?? 0
}
/** Estimate only. Accounting alone decides what is approved. */
export function approvalEstimate(totals: WorksheetTotals, suppliers: { id: string; name: string }[], settings: PurchasingSettings) {
  if (settings.approvalBasis === 'combined')
    return [{ label: 'Combined total', cents: totals.totalCents, approvals: approvalsFor(totals.totalCents, settings.approvalTiers) }]
  return suppliers
    .filter((s) => totals.bySupplier[s.id]?.included)
    .map((s) => ({ label: s.name, cents: totals.bySupplier[s.id].cents, approvals: approvalsFor(totals.bySupplier[s.id].cents, settings.approvalTiers) }))
}

export const orderIdFor = (weekStart: string, supplierId: string) => `${weekStart}_${supplierId}`

export function newOrder(weekStart: string, supplierId: string, s: Supplier): SupplierOrder {
  return {
    weekStart, supplierId, supplierName: s.name, status: 'open', poNumber: '', poRequired: s.poRequired,
    orderDate: dayInWeek(weekStart, s.orderDay), deadline: s.deadline, lines: {}, linesFrom: 'none', notes: '', received: {}, receiptCount: 0,
  }
}
export function orderLinesFromPlan(lines: Record<string, WorksheetLine>, supplierId: string, products: Record<string, Pick<Product, 'unitsPerPurchase'>>): Record<string, OrderLine> {
  const out: Record<string, OrderLine> = {}
  for (const [id, l] of Object.entries(lines)) {
    if (l.supplierId !== supplierId || !l.included) continue
    out[id] = { productId: l.productId, name: l.name, code: l.code, unit: l.unit, qty: l.qty, priceE4: l.priceE4, sort: l.sort, unitsPerPurchase: (l.productId && products[l.productId]?.unitsPerPurchase) || 1 }
  }
  return out
}

export type OrderDisplay = 'draft' | 'awaiting_po' | 'ready' | 'overdue' | 'ordered' | 'partial' | 'received' | 'skipped'
export const ORDER_DISPLAY_LABEL: Record<OrderDisplay, string> = {
  draft: 'Draft', awaiting_po: 'Awaiting PO', ready: 'Ready to order', overdue: 'Overdue', ordered: 'Ordered', partial: 'Partially received', received: 'Received', skipped: 'Skipped',
}
export const orderDeadlineMs = (o: Pick<SupplierOrder, 'orderDate' | 'deadline'>, tz: string) => zonedToMs(o.orderDate, o.deadline, tz)
export const missingPo = (o: SupplierOrder) => o.poRequired && !o.poNumber && o.status !== 'skipped'
export function orderDisplay(o: SupplierOrder, now: number, tz: string): OrderDisplay {
  if (o.status !== 'open') return o.status
  if (now >= orderDeadlineMs(o, tz)) return 'overdue'
  if (!Object.values(o.lines).some((l) => l.qty)) return 'draft'
  return missingPo(o) ? 'awaiting_po' : 'ready'
}
export function orderTotals(lines: Record<string, OrderLine>): { cents: number; unpriced: number } {
  let cents = 0, unpriced = 0
  for (const l of Object.values(lines)) {
    if (!l.qty) continue
    if (l.priceE4 == null) unpriced++
    else cents += lineCents(l.priceE4, l.qty)
  }
  return { cents, unpriced }
}

export interface PlanDiff { name: string; planned: number; ordered: number; unit: string }
/** What changed between the worksheet accounting received and the order about to be placed. */
export function compareToPlan(order: Record<string, OrderLine>, submitted: Record<string, WorksheetLine>, supplierId: string) {
  const plan = Object.fromEntries(Object.entries(submitted).filter(([, l]) => l.supplierId === supplierId && l.included))
  const diffs: PlanDiff[] = []
  let planCents = 0, orderCents = 0
  for (const id of new Set([...Object.keys(plan), ...Object.keys(order)])) {
    const p = plan[id], o = order[id]
    const planned = p?.qty ?? 0, ordered = o?.qty ?? 0
    if (p?.priceE4 != null) planCents += lineCents(p.priceE4, planned)
    if (o?.priceE4 != null) orderCents += lineCents(o.priceE4, ordered)
    if (planned !== ordered) diffs.push({ name: (o ?? p).name, planned, ordered, unit: (o ?? p).unit })
  }
  return { diffs, deltaCents: orderCents - planCents }
}

export const sortedLines = <T extends { sort: number; name: string }>(lines: Record<string, T>) =>
  Object.entries(lines).map(([id, l]) => ({ id, ...l })).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))

export function plural(unit: string, qty: number): string {
  if (qty === 1 || !unit || /(s|dozen)$/i.test(unit)) return unit
  return /(x|ch|sh)$/i.test(unit) ? `${unit}es` : `${unit}s`
}
export function orderMessage(o: SupplierOrder, s: Pick<Supplier, 'messageGreeting' | 'messageClosing'>): string {
  const items = sortedLines(o.lines).filter((l) => l.qty).map((l) => `- ${l.qty} ${plural(l.unit, l.qty!)} ${l.name}${l.code ? ` (${l.code})` : ''}`)
  return [s.messageGreeting.trim(), o.poNumber && `PO number: ${o.poNumber}`, items.join('\n'), s.messageClosing.trim()].filter(Boolean).join('\n\n')
}

export type Freshness = 'never' | 'fresh' | 'stale'
export function freshness(p: Pick<Product, 'qty' | 'lastCountedAt'>, now: number, staleAfterDays: number): Freshness {
  if (p.qty == null || !p.lastCountedAt) return 'never'
  return now - p.lastCountedAt.toMillis() > staleAfterDays * 86_400_000 ? 'stale' : 'fresh'
}
export function stockLevel(p: Pick<Product, 'qty' | 'min'>): 'out' | 'low' | 'ok' | 'unknown' {
  if (p.qty == null) return 'unknown'
  if (p.qty <= 0) return 'out'
  return p.min != null && p.qty <= p.min ? 'low' : 'ok'
}
/** Purchase units needed to reach par, or null when the data is too thin to trust. */
export function suggestQty(p: Product, now: number, staleAfterDays: number): number | null {
  if (p.par == null || p.unitsPerPurchase <= 0 || freshness(p, now, staleAfterDays) !== 'fresh') return null
  return Math.max(0, Math.ceil(roundQty((p.par - p.qty!) / p.unitsPerPurchase)))
}
export const todayIn = (now: number, tz: string) => localDate(now, tz)
