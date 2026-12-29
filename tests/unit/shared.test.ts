import { describe, expect, it } from 'vitest'
import { parseBody, readersOf, searchFile } from '../../shared/files'
import { closingDeadlineMs, closureBlocks, closingSummary, isClosedDay, itemsForDate, scheduleText, visibleInstructions } from '../../shared/closing'
import { parseCsv, toCsv } from '../../shared/csv'
import { datesBetween, addDays, addMonths, businessDate, dayInWeek, localDate, startOfWeek, weekday, zonedToMs } from '../../shared/dates'
import { DEFAULT_PURCHASING, DEFAULT_SHOP, INITIAL_SUPPLIERS } from '../../shared/defaults'
import { formatCents, formatPrice, lineCents, parsePrice, parseQty, priceToInput } from '../../shared/money'
import { approvalEstimate, approvalsFor, compareToPlan, freshness, newOrder, orderDisplay, orderLinesFromPlan, orderMessage, plural, stockLevel, suggestQty, worksheetTotals } from '../../shared/purchasing'
import { dueReminders, type ReminderContext } from '../../shared/reminders'
import { nextDue, quickDue, taskGroup } from '../../shared/tasks'
import type { Instruction, InstructionAck, Product, WorksheetLine } from '../../shared/types'
import { readProductCsv } from '../../src/lib/products-csv'

const LA = 'America/Los_Angeles'
const at = (date: string, time: string) => zonedToMs(date, time, LA)
const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) })

describe('dates', () => {
  it('converts local time on both sides of daylight saving changes', () => {
    expect(new Date(at('2027-01-06', '09:00')).toISOString()).toBe('2027-01-06T17:00:00.000Z')
    expect(new Date(at('2027-07-07', '09:00')).toISOString()).toBe('2027-07-07T16:00:00.000Z')
    // Spring forward is March 14, 2027; fall back is November 7, 2027.
    expect(new Date(at('2027-03-14', '09:00')).toISOString()).toBe('2027-03-14T16:00:00.000Z')
    expect(new Date(at('2027-11-07', '09:00')).toISOString()).toBe('2027-11-07T17:00:00.000Z')
  })
  it('counts work after midnight toward the previous business day', () => {
    expect(businessDate(at('2027-01-07', '00:30'), LA, 4)).toBe('2027-01-06')
    expect(businessDate(at('2027-01-07', '04:00'), LA, 4)).toBe('2027-01-07')
  })
  it('finds weeks and weekdays across year ends', () => {
    expect(startOfWeek('2027-01-01', 1)).toBe('2026-12-28')
    expect(dayInWeek('2026-12-28', 5)).toBe('2027-01-01')
    expect(weekday(dayInWeek('2026-12-28', 0))).toBe(0)
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28')
    expect(addMonths('2027-02-28', 1, 31)).toBe('2027-03-31')
    expect(localDate(at('2027-01-06', '23:59'), LA)).toBe('2027-01-06')
  })
})

describe('money', () => {
  it('avoids floating point errors', () => {
    expect(lineCents(parsePrice('0.1')!, 3)).toBe(30)
    expect(lineCents(parsePrice('1.005')!, 1)).toBe(101)
    expect(lineCents(parsePrice('19.99')!, 2.5)).toBe(4998)
    expect(lineCents(parsePrice('0.0425')!, 1000)).toBe(4250)
  })
  it('parses and prints prices', () => {
    expect(parsePrice('$1,234.5')).toBe(12_345_000)
    for (const bad of ['', 'abc', '-3', '1.2.3', '.']) expect(parsePrice(bad)).toBeNull()
    expect(parsePrice('0')).toBe(0)
    expect(priceToInput(12_345_000)).toBe('1234.50')
    expect(formatPrice(425)).toBe('$0.0425')
    expect(formatPrice(null)).toBe('No price')
    expect(formatCents(-123_456)).toBe('-$1,234.56')
  })
  it('separates zero from blank quantities', () => {
    expect(parseQty('0')).toBe(0)
    expect(parseQty('.5')).toBe(0.5)
    for (const bad of ['', '-1', '1e5', '1.2345']) expect(parseQty(bad)).toBeNull()
  })
})

const line = (f: Partial<WorksheetLine>): WorksheetLine => ({ productId: null, supplierId: 'urm', name: 'Milk', code: '', unit: 'case', priceE4: 100_000, standardQty: 1, qty: 1, included: true, notes: '', sort: 0, ...f })
describe('weekly worksheet', () => {
  it('totals included lines and flags unknowns instead of counting them as zero', () => {
    const t = worksheetTotals({ a: line({ qty: 2 }), b: line({ included: false, qty: 50 }), c: line({ supplierId: 'insight', priceE4: null }), d: line({ qty: null }) })
    expect(t.totalCents).toBe(2000)
    expect(t.bySupplier.urm).toEqual({ cents: 2000, included: 2 })
    expect(t.issues.map((i) => i.problem)).toEqual(['price', 'quantity'])
  })
  it('applies approval limits at the exact boundaries', () => {
    const n = (c: number) => approvalsFor(c, DEFAULT_PURCHASING.approvalTiers)
    expect([0, 50_000, 50_001, 100_000, 100_001].map(n)).toEqual([1, 1, 2, 2, 3])
  })
  it('estimates per supplier or combined', () => {
    const t = worksheetTotals({ a: line({ qty: 40 }), b: line({ supplierId: 'insight', qty: 40 }) })
    const s = [{ id: 'insight', name: 'Insight' }, { id: 'urm', name: 'URM' }]
    expect(approvalEstimate(t, s, { ...DEFAULT_PURCHASING, approvalBasis: 'supplier' }).map((e) => e.approvals)).toEqual([1, 1])
    expect(approvalEstimate(t, s, { ...DEFAULT_PURCHASING, approvalBasis: 'combined' }).map((e) => e.approvals)).toEqual([2])
  })
})

const product = (f: Partial<Product>): Product => ({ name: 'Milk', supplierId: 'urm', code: '', category: '', location: '', unit: 'gallon', purchaseUnit: 'case', unitsPerPurchase: 4, qty: 5, par: 24, min: 8, countOrder: 0, lastCountedAt: ts(at('2027-01-05', '08:00')), lastCountedByName: 'A', qtyChangedAt: null, lastChangeType: 'count', active: true, demo: false, ...f })
describe('stock and orders', () => {
  const now = at('2027-01-06', '08:00')
  it('tells zero, never counted and outdated apart', () => {
    expect([stockLevel(product({ qty: 0 })), stockLevel(product({ qty: null })), stockLevel(product({ qty: 8 })), stockLevel(product({ qty: 9 }))]).toEqual(['out', 'unknown', 'low', 'ok'])
    expect([freshness(product({ qty: null, lastCountedAt: null }), now, 7), freshness(product({}), now, 7), freshness(product({}), now + 10 * 86_400_000, 7)]).toEqual(['never', 'fresh', 'stale'])
  })
  it('suggests whole cases only when the count can be trusted', () => {
    expect(suggestQty(product({}), now, 7)).toBe(5)
    expect(suggestQty(product({ qty: 30 }), now, 7)).toBe(0)
    expect(suggestQty(product({ qty: null }), now, 7)).toBeNull()
    expect(suggestQty(product({ par: null }), now, 7)).toBeNull()
    expect(suggestQty(product({}), now + 10 * 86_400_000, 7)).toBeNull()
  })
  const base = newOrder('2027-01-04', 'urm', INITIAL_SUPPLIERS.urm)
  it('uses the supplier schedule', () => {
    expect(base).toMatchObject({ orderDate: '2027-01-08', deadline: '12:00', poRequired: true })
    expect(newOrder('2027-01-04', 'half-mile', INITIAL_SUPPLIERS['half-mile']).orderDate).toBe('2027-01-06')
  })
  it('derives the display status', () => {
    const lines = orderLinesFromPlan({ a: line({}) }, 'urm', {})
    expect(orderDisplay(base, now, LA)).toBe('draft')
    expect(orderDisplay({ ...base, lines }, now, LA)).toBe('awaiting_po')
    expect(orderDisplay({ ...base, lines, poNumber: '0042-A' }, now, LA)).toBe('ready')
    expect(orderDisplay({ ...base, lines }, at('2027-01-08', '12:00'), LA)).toBe('overdue')
    expect(orderDisplay({ ...base, status: 'ordered' }, at('2027-01-08', '13:00'), LA)).toBe('ordered')
  })
  it('writes the supplier message without empty lines or zero quantities', () => {
    const lines = orderLinesFromPlan({ a: line({ qty: 2 }), b: line({ name: 'Tea', qty: 0 }), c: line({ name: 'Cups', included: false }), d: line({ name: 'Oat', code: 'O-1', unit: 'box' , qty: 3, sort: 2 }) }, 'urm', {})
    expect(orderMessage({ ...base, lines, poNumber: '00123' }, { messageGreeting: 'Hi!', messageClosing: 'Thanks' })).toBe('Hi!\n\nPO number: 00123\n\n- 2 cases Milk\n- 3 boxes Oat (O-1)\n\nThanks')
    expect(plural('case', 1)).toBe('case')
  })
  it('highlights differences from the submitted plan', () => {
    const plan = { a: line({ qty: 2 }), b: line({ name: 'Tea', qty: 1 }) }
    const order = orderLinesFromPlan(plan, 'urm', {})
    expect(compareToPlan(order, plan, 'urm')).toEqual({ diffs: [], deltaCents: 0 })
    const r = compareToPlan({ a: { ...order.a, qty: 5 } }, plan, 'urm')
    expect(r.diffs).toHaveLength(2)
    expect(r.deltaCents).toBe(2000)
  })
})

describe('tasks', () => {
  it('rolls repeating tasks past today', () => {
    expect(nextDue('2027-01-01', { every: 'day', interval: 1 }, '2027-01-06')).toBe('2027-01-07')
    expect(nextDue('2027-01-04', { every: 'week', interval: 2 }, '2027-01-04')).toBe('2027-01-18')
    expect(nextDue('2027-02-28', { every: 'month', interval: 1, anchorDay: 31 }, '2027-02-28')).toBe('2027-03-31')
  })
  it('groups and schedules quickly', () => {
    expect([taskGroup({ due: null }, '2027-01-06'), taskGroup({ due: '2027-01-05' }, '2027-01-06')]).toEqual(['unscheduled', 'overdue'])
    expect([quickDue('tomorrow', '2027-01-06'), quickDue('week', '2027-01-06'), quickDue('week', '2027-01-10'), quickDue('someday', '2027-01-06')]).toEqual(['2027-01-07', '2027-01-10', '2027-01-10', null])
  })
})

const SHOP = { ...DEFAULT_SHOP, hoursConfirmed: true, hours: { ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((d) => [d, { closed: false, open: '07:00', close: '20:00' }])), 0: { closed: true, open: '', close: '' } } }
describe('closing', () => {
  it('knows closed days and deadlines', () => {
    expect(isClosedDay('2027-01-10', SHOP)).toBe(true)
    expect(closingDeadlineMs('2027-01-10', SHOP)).toBeNull()
    expect(closingDeadlineMs('2027-01-06', SHOP)).toBe(at('2027-01-06', '21:30'))
    expect(closingDeadlineMs('2027-01-06', DEFAULT_SHOP)).toBeNull()
    expect(closingDeadlineMs('2027-01-06', { ...SHOP, closures: { '2027-01-06': { type: 'closed' } } })).toBeNull()
    expect(closingDeadlineMs('2027-01-06', { ...SHOP, closures: { '2027-01-06': { type: 'adjusted', close: '15:00' } } })).toBe(at('2027-01-06', '16:30'))
    // A 1 AM closing belongs to the next calendar day.
    expect(closingDeadlineMs('2027-01-06', { ...SHOP, closures: { '2027-01-06': { type: 'adjusted', close: '01:00' } } })).toBe(at('2027-01-07', '02:30'))
  })
  it('builds the list for the day and requires reasons for skipped items', () => {
    const t = { name: '', version: 1, demo: false, categories: [{ id: 'c', name: 'Bar' }], items: [{ id: 'a', categoryId: 'c', title: 'A', instructions: '', days: [], active: true }, { id: 'b', categoryId: 'c', title: 'B', instructions: '', days: [1], active: true }, { id: 'z', categoryId: 'c', title: 'Z', instructions: '', days: [], active: false }] }
    expect(Object.keys(itemsForDate(t, '2027-01-04'))).toEqual(['a', 'b'])
    const items = itemsForDate(t, '2027-01-04')
    expect(Object.keys(itemsForDate(t, '2027-01-05'))).toEqual(['a'])
    const summer = { ...t, items: [{ ...t.items[0], months: [4, 10], highlight: 'red' as const }] }
    expect(['2027-03-31', '2027-04-01', '2027-10-31', '2027-11-01'].map((d) => Object.keys(itemsForDate(summer, d)).length)).toEqual([0, 1, 1, 0])
    expect(itemsForDate(summer, '2027-04-01').a.highlight).toBe('red')
    const says = (days: number[], months: number[], instructions = '') => scheduleText({ days, months, instructions })
    expect([says([2, 5], []), says([2, 5], [], 'Tuesdays and Fridays, more as needed'), says([], [4, 5, 6, 7, 8, 9, 10]), says([], [4, 5, 6, 7, 8, 9, 10], 'April–October only'), says([1], [1, 12]), says([], [])]).toEqual(['Tuesdays and Fridays', '', 'April–October', '', 'Mondays · January, December', ''])
    expect(closingSummary(items, { a: { state: 'done', note: '' }, b: { state: 'unable', note: ' ' } }).remaining).toEqual(['b'])
    expect(closingSummary(items, { a: { state: 'done', note: '' }, b: { state: 'unable', note: 'Broken' } })).toMatchObject({ remaining: [], done: 1, unable: 1, percent: 100 })
  })
  it('shows each instruction on the right nights to the right person', () => {
    const note = (f: Partial<Instruction> & { id: string }) => ({ text: '', audience: 'all' as const, targetUid: null, targetName: null, mode: 'once' as const, date: null, weekdays: [], active: true, createdAt: ts(0), byName: '', ...f })
    const list = [note({ id: 'tonight', date: '2027-01-06' }), note({ id: 'other', date: '2027-01-07' }), note({ id: 'private', audience: 'user', targetUid: 'x', mode: 'permanent' }), note({ id: 'ack', mode: 'until_ack' }), note({ id: 'wed', mode: 'recurring', weekdays: [3] }), note({ id: 'until', mode: 'until_date', date: '2027-01-05' })]
    const ids = (uid: string, acks: InstructionAck[], date: string) => visibleInstructions(list, acks, uid, date).map((i) => i.id).sort()
    expect(ids('me', [], '2027-01-06')).toEqual(['ack', 'tonight', 'wed'])
    expect(ids('x', [], '2027-01-06')).toContain('private')
    const ack = [{ instructionId: 'ack', uid: 'me', name: '', date: '2027-01-06', ackedAt: ts(0) }]
    expect(ids('me', ack, '2027-01-06')).toContain('ack')
    expect(ids('me', ack, '2027-01-08')).not.toContain('ack')
    expect(ids('x', ack, '2027-01-08')).toContain('ack')
  })
})

describe('reminders', () => {
  const order = newOrder('2027-01-04', 'urm', INITIAL_SUPPLIERS.urm)
  const ctx = (date: string, time: string, f: Partial<ReminderContext> = {}): ReminderContext => ({ now: at(date, time), shop: SHOP, purchasing: DEFAULT_PURCHASING, suppliers: INITIAL_SUPPLIERS, orders: { o: { ...order, poNumber: '1' } }, week: null, closings: { '2027-01-08': 'submitted', '2027-01-07': 'submitted', '2027-01-06': 'submitted', '2027-01-05': 'submitted' }, firstBusinessDate: '2027-01-01', training: {}, ...f })
  const keys = (c: ReminderContext) => dueReminders(c).map((r) => r.key)
  it('sends 9:00, 11:00, 11:45 and overdue at noon', () => {
    expect(keys(ctx('2027-01-08', '08:55'))).toEqual([])
    expect(keys(ctx('2027-01-08', '09:00'))).toEqual(['order:o:2027-01-08:09:00'])
    expect(keys(ctx('2027-01-08', '11:02'))).toEqual(['order:o:2027-01-08:11:00'])
    expect(keys(ctx('2027-01-08', '11:45'))).toEqual(['order:o:2027-01-08:11:45'])
    expect(keys(ctx('2027-01-08', '12:00'))).toEqual(['overdue:o:2027-01-08:12:00'])
    expect(dueReminders(ctx('2027-01-08', '11:00'))[0].body).toContain('one hour')
  })
  it('stops once placed or skipped', () => {
    for (const status of ['ordered', 'skipped'] as const) expect(keys(ctx('2027-01-08', '12:05', { orders: { o: { ...order, status } } }))).toEqual([])
  })
  it('asks for a missing PO the day before and the day of', () => {
    expect(keys(ctx('2027-01-07', '09:00', { orders: { o: order } }))).toEqual(['po:o:2027-01-08:before'])
    expect(keys(ctx('2027-01-08', '09:00', { orders: { o: order } }))).toContain('po:o:2027-01-08:day')
  })
  it('warns ahead of a closed order day instead of nagging on it', () => {
    const shop = { ...SHOP, closures: { '2027-01-08': { type: 'closed' as const } } }
    expect(keys(ctx('2027-01-07', '09:00', { shop }))).toEqual(['order-closed:o:2027-01-08'])
    expect(keys(ctx('2027-01-08', '12:00', { shop }))).toEqual([])
  })
  it('names every order a break swallows, once, on the last open day', () => {
    const closed = { type: 'closed' as const, note: 'Break' }
    const shop = { ...SHOP, closures: { '2027-01-07': closed, '2027-01-08': closed } }
    const out = dueReminders(ctx('2027-01-06', '09:00', { shop, orders: {}, firstBusinessDate: '2027-01-06' }))
    expect(out.map((r) => r.key)).toEqual(['break:2027-01-07'])
    expect(out[0].body).toContain('URM (Fri, Jan 8)')
    expect(keys(ctx('2027-01-07', '09:00', { shop }))).toEqual([])
    expect(keys(ctx('2027-01-08', '12:00', { shop }))).toEqual([])
  })
  it('reports missing closings only on open days after the grace period', () => {
    const none = { closings: {}, orders: {} }
    expect(keys(ctx('2027-01-06', '21:29', { ...none, firstBusinessDate: '2027-01-06' }))).toEqual([])
    expect(keys(ctx('2027-01-06', '21:30', { ...none, firstBusinessDate: '2027-01-06' }))).toEqual(['missed:2027-01-06'])
    expect(keys(ctx('2027-01-10', '23:00', { ...none, firstBusinessDate: '2027-01-10' }))).toEqual([])
    expect(keys(ctx('2027-01-06', '23:00', { ...none, shop: DEFAULT_SHOP }))).toEqual([])
  })
})

describe('closures', () => {
  it('groups neighbouring days into one break, across a month end', () => {
    const c = { type: 'closed' as const, note: 'Break' }
    expect(datesBetween('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
    expect(closureBlocks({ '2027-01-01': c, '2026-12-31': c, '2027-01-02': { type: 'adjusted', close: '15:00' }, '2027-01-05': c }).map((b) => [b.start, b.end, b.days])).toEqual([['2026-12-31', '2027-01-01', 2], ['2027-01-02', '2027-01-02', 1], ['2027-01-05', '2027-01-05', 1]])
  })
})

describe('files', () => {
  it('reads headings, steps, bullets and tables', () => {
    const b = parseBody('# Hot\n1. One\n2. Two\n\n- a\n- b\n\nSize | Shots\n8oz | 2\n\nPlain\ntext')
    expect(b.map((x) => x.type)).toEqual(['heading', 'steps', 'bullets', 'table', 'text'])
    expect(b[3]).toEqual({ type: 'table', head: ['Size', 'Shots'], rows: [['8oz', '2']] })
  })
  it('finds files by words anywhere and shows the matching line', () => {
    const f = { title: 'Amounts', section: 'Drinks', body: '# Sauce\n16oz | 2' }
    expect(searchFile(f, 'sauce 16oz')).toBe('Sauce'); expect(searchFile(f, '16OZ')).toBe('16oz · 2'); expect(searchFile(f, 'tea')).toBeNull(); expect(searchFile(f, 'amounts')).toBe('')
  })
  it('hides archived files from everyone but the manager', () => {
    expect(readersOf('everyone', false)).toEqual(['manager']); expect(readersOf('closers', true)).not.toContain('employee')
  })
})

describe('csv', () => {
  it('round-trips awkward text and defuses formulas', () => {
    const rows = [['a,b', 'say "hi"', 'two\nlines'], ['=SUM(A1)', '', '3']]
    expect(toCsv(rows)).toContain("'=SUM(A1)")
    expect(parseCsv(toCsv(rows))).toEqual(rows)
  })
  it('flags import problems instead of guessing', () => {
    const suppliers = [{ id: 'urm', ...INITIAL_SUPPLIERS.urm }]
    const { rows } = readProductCsv('Supplier,Product,Counted by,Ordered by,Price per order unit\nURM,Milk,gallon,case,abc\nNobody,Tea,box,box,1\nurm,Oat,carton,case,\nurm,oat,carton,case,2', suppliers, [])
    expect(rows[0].errors[0]).toContain('abc')
    expect(rows[1].errors[0]).toContain('Nobody')
    expect(rows[2].errors).toEqual([])
    expect(rows[2].questions).toHaveLength(2)
    expect(rows[2].money.priceE4).toBeNull()
    expect(rows[3].errors).toEqual(['Listed twice in this file'])
    expect(readProductCsv('x,y', suppliers, []).problem).toBeTruthy()
  })
})
