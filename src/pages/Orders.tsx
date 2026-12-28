import { useState } from 'react'
import { useParams } from 'react-router'
import { Copy, ExternalLink, Hash, History, MessageSquare, Plus } from 'lucide-react'
import { collection, doc, limit, orderBy, query, where } from 'firebase/firestore'
import { updateDoc } from '../lib/write'
import { addDays, formatDate, formatTime } from '../../shared/dates'
import { formatCents, formatPrice } from '../../shared/money'
import { compareToPlan, missingPo, ORDER_DISPLAY_LABEL, orderDisplay, orderMessage, orderTotals, plural, sortedLines, suggestQty, type OrderDisplay } from '../../shared/purchasing'
import { WEEK_STATUS_LABEL, type Delivery, type OrderLine, type SupplierOrder, type Week, type WeekRevision } from '../../shared/types'
import { db } from '../lib/firebase'
import { call, save, toast, useBusy, useDocument, useQuery, type WithId } from '../lib/data'
import { useMe, useShop } from '../lib/context'
import { dayLabel, stamp } from '../lib/format'
import { AutoText, Badge, Button, Card, Confirm, copyText, Empty, LinkButton, List, Notice, Page, QtyInput, Row, Section, SelectField, Sheet, Status, TextField, Toggle, type Tone } from '../components/ui'
import { ActivityLog, useWeek, useWeekOrders } from './Worksheet'

const ORDER_TONE: Record<OrderDisplay, Tone> = { draft: 'mute', awaiting_po: 'warn', ready: 'info', overdue: 'bad', ordered: 'ok', partial: 'warn', received: 'ok', skipped: 'mute' }
export function OrderBadge({ o }: { o: SupplierOrder }) {
  const { now, shop } = useShop()
  const d = orderDisplay(o, now, shop.timezone)
  return <Badge tone={ORDER_TONE[d]}>{ORDER_DISPLAY_LABEL[d]}</Badge>
}
export const useRecentOrders = () => { const s = useShop(); return useQuery<SupplierOrder>(`recent-orders/${s.weekStart}`, () => query(collection(db, 'orders'), where('weekStart', '>=', addDays(s.weekStart, -28)))) }

export function OrderRow({ o }: { o: WithId<SupplierOrder> }) {
  const s = useShop()
  const sub = o.status === 'open' ? `Due ${dayLabel(o.orderDate, s.today)} by ${formatTime(o.deadline)}` : o.status === 'skipped' ? (o.skippedReason || 'Skipped') : `Ordered ${stamp(o.orderedAt, s.shop.timezone)}${o.poNumber ? ` · PO ${o.poNumber}` : ''}`
  return <Row to={`/orders/order/${o.id}`} title={o.supplierName} sub={sub} right={<OrderBadge o={o} />} />
}

export function OrdersHome() {
  const me = useMe()
  const s = useShop()
  const [which, setWhich] = useState<'this' | 'next'>('this')
  const weekStart = which === 'this' ? s.weekStart : addDays(s.weekStart, 7)
  const week = useWeek(weekStart), orders = useWeekOrders(weekStart)
  const { busy, run } = useBusy()
  const manager = me.role === 'manager'
  const needPo = orders.data.filter(missingPo).length
  const sorted = [...orders.data].sort((a, b) => a.orderDate.localeCompare(b.orderDate))
  return (
    <Page title="Orders" sub={`Week of ${formatDate(weekStart, { month: 'long', day: 'numeric' })}`} actions={manager && <Button variant="ghost" onClick={() => setWhich(which === 'this' ? 'next' : 'this')}>{which === 'this' ? 'Plan next week' : 'Back to this week'}</Button>}>
      <Status of={week} empty={<Empty title="No worksheet yet" action={manager && <Button variant="primary" busy={busy} onClick={() => void run(() => call('ensureWeek', { weekStart }))}>Create the worksheet</Button>}>It is created automatically when the week begins.</Empty>}>
        <List><Row to={`/orders/week/${weekStart}`} title="Weekly worksheet" sub="Accounting paperwork and totals" right={week.data && <Badge tone="info">{WEEK_STATUS_LABEL[week.data.status]}</Badge>} />
          <Row to="/orders/po" icon={Hash} title="PO numbers" right={needPo > 0 ? <Badge tone="warn">{needPo} missing</Badge> : <Badge tone="ok">All set</Badge>} /></List>
        <List>{sorted.map((o) => <OrderRow key={o.id} o={o} />)}</List>
      </Status>
      <List><Row to="/orders/history" icon={History} title="Order history" /></List>
    </Page>
  )
}

export function PoNumbers() {
  const s = useShop()
  const me = useMe()
  const recent = useRecentOrders()
  const [draft, setDraft] = useState<Record<string, string>>({})
  const { busy, run } = useBusy()
  const rank = (o: WithId<SupplierOrder>) => (missingPo(o) ? 0 : 1)
  const list = recent.data.filter((o) => o.status !== 'skipped' && (o.weekStart >= s.weekStart || missingPo(o))).sort((a, b) => a.weekStart.localeCompare(b.weekStart) || rank(a) - rank(b) || a.orderDate.localeCompare(b.orderDate))
  const changes = Object.entries(draft).filter(([id, v]) => { const o = recent.data.find((x) => x.id === id); return o && v.trim() !== o.poNumber }).map(([orderId, v]) => ({ orderId, poNumber: v.trim() }))
  return (
    <Page title="PO numbers" back={me.role === 'manager' ? '/orders' : '/'} sub="Type each number exactly as accounting gave it to you.">
      <Status of={{ ...recent, data: list }} empty={<Empty title="No orders are waiting for PO numbers" />}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(() => call('setPoNumbers', { entries: changes }), 'PO numbers saved').then((ok) => ok && setDraft({})) }}>
          {list.map((o) => <Card key={o.id}>
            <div className="mb-3 flex items-center gap-2"><div className="flex-1"><p className="font-medium">{o.supplierName}</p><p className="text-sm text-muted">Week of {formatDate(o.weekStart, { month: 'short', day: 'numeric' })}</p></div>{missingPo(o) ? <Badge tone="warn">Needed</Badge> : o.poNumber ? <Badge tone="ok">Saved</Badge> : <Badge>Optional</Badge>}</div>
            <TextField label={`PO number for ${o.supplierName}`} value={draft[o.id] ?? o.poNumber} onChange={(v) => setDraft({ ...draft, [o.id]: v })} maxLength={60} autoComplete="off" autoCapitalize="characters" spellCheck={false} hint={o.poByName ? `Entered by ${o.poByName}, ${stamp(o.poAt, s.shop.timezone)}` : undefined} />
            {o.poNumber && <Button className="mt-3" icon={Copy} onClick={() => void copyText(o.poNumber, 'PO number')}>Copy PO number</Button>}
          </Card>)}
          <Button type="submit" variant="primary" big busy={busy} disabled={!changes.length}>Save PO numbers</Button>
        </form>
      </Status>
    </Page>
  )
}

export function OrderPage() {
  const { id = '' } = useParams()
  const me = useMe()
  const s = useShop()
  const order = useDocument<SupplierOrder>(`orders/${id}`)
  const o = order.data
  const week = useWeek(o?.weekStart ?? null)
  const plan = useDocument<WeekRevision>(o && week.data?.submittedRevision ? `weeks/${o.weekStart}/revisions/${week.data.submittedRevision}` : null)
  const deliveries = useQuery<Delivery>(o ? `deliveries/${id}` : null, () => query(collection(db, 'deliveries'), where('orderId', '==', id)))
  const [sheet, setSheet] = useState<'place' | 'skip' | 'receive' | 'date' | 'add' | 'refill' | null>(null)
  const { busy, run } = useBusy()
  if (!o) return <Page title="Order" back="/orders"><Status of={order} empty={<Empty title="No order for this week yet" action={<LinkButton to="/orders" variant="primary">Go to Orders</LinkButton>} />}>{null}</Status></Page>

  const supplier = s.suppliers.find((x) => x.id === o.supplierId)
  const manager = me.role === 'manager', open = o.status === 'open', editable = manager && open
  const lines = sortedLines(o.lines), totals = orderTotals(o.lines), needPo = missingPo(o)
  const compare = plan.data ? compareToPlan(o.lines, plan.data.lines, o.supplierId) : null
  const fill = () => void run(() => call('fillOrderFromPlan', { orderId: id })).then((ok) => ok && setSheet(null))
  const patchLines = (f: Record<string, unknown>) => save(updateDoc(doc(db, 'orders', id), { ...f, linesFrom: 'edited' }), 'That change was not saved.')
  const text = supplier ? orderMessage(o, supplier) : ''
  const site = supplier?.website && /^https?:\/\//i.test(supplier.website) ? supplier.website : null
  const act = (name: string, payload: object, done: string) => void run(() => call(name, { orderId: id, ...payload }), done).then((ok) => ok && setSheet(null))
  const products = s.products.filter((p) => p.active && p.supplierId === o.supplierId && !o.lines[p.id])

  return (
    <Page title={`${o.supplierName} order`} back="/orders" sub={`Week of ${formatDate(o.weekStart, { month: 'long', day: 'numeric' })}`} actions={<OrderBadge o={o} />}>
      {open && <div className="flex items-center gap-3 rounded-2xl border border-line bg-card px-4 py-3"><span className="flex-1">Due {dayLabel(o.orderDate, s.today)} by {formatTime(o.deadline)}</span>{manager && <Button variant="ghost" onClick={() => setSheet('date')}>Change</Button>}</div>}
      {needPo ? <Notice tone="warn" title="PO number missing" action={<LinkButton to="/orders/po" variant="primary">Enter PO number</LinkButton>}>This order should not be placed until accounting gives you a PO number.</Notice>
        : o.poNumber && <Card className="flex items-center gap-3"><div className="min-w-0 flex-1"><p className="text-sm text-muted">PO number</p><p className="text-xl font-semibold break-all">{o.poNumber}</p></div><Button variant="outline" icon={Copy} onClick={() => void copyText(o.poNumber, 'PO number')}>Copy PO number</Button></Card>}
      {supplier?.instructions && <Notice title="Ordering notes"><p className="whitespace-pre-wrap">{supplier.instructions}</p></Notice>}
      {compare && compare.diffs.length > 0 && o.status !== 'skipped' && <Notice tone="warn" title="Different from what accounting received"><ul className="space-y-1">{compare.diffs.map((d) => <li key={d.name}>{d.name}: planned {d.planned}, now {d.ordered}</li>)}</ul>{compare.deltaCents !== 0 && <p className="mt-2">The estimate is {formatCents(Math.abs(compare.deltaCents))} {compare.deltaCents > 0 ? 'higher' : 'lower'}. Additional approval may be needed.</p>}</Notice>}
      {o.status === 'skipped' && <Notice title="This order was skipped">{o.skippedReason || 'No reason was given.'}</Notice>}

      {!lines.length ? <Empty title="Nothing on this order yet" action={editable && <Button variant="primary" busy={busy} onClick={fill}>Start from this week's worksheet</Button>}>Quantities come from the weekly worksheet, and you can change them here.</Empty> : (
        <Section title="Products">
          <ul className="-my-3 divide-y divide-line/70">{lines.map((l) => {
            const p = s.products.find((x) => x.id === l.productId), hint = editable && p ? suggestQty(p, s.now, s.purchasing.staleAfterDays) : null
            return <li key={l.id} className="py-3"><div className="flex items-center gap-3"><span className="min-w-0 flex-1"><span className="block break-words">{l.name}</span><span className="block text-sm text-muted">{l.code && `${l.code} · `}{formatPrice(l.priceE4)} per {l.unit}</span></span>
              {editable ? <QtyInput label={`${l.name} order quantity`} value={l.qty} onChange={(qty) => patchLines({ [`lines.${l.id}.qty`]: qty })} /> : <span className="text-right tabular-nums">{l.qty ?? 0} {plural(l.unit, l.qty ?? 0)}{o.receiptCount > 0 && <span className="block text-sm text-muted">received {o.received[l.id] ?? 0}</span>}</span>}</div>
              {hint != null && hint !== l.qty && <button type="button" className="mt-1 min-h-11 text-sm text-accent" onClick={() => patchLines({ [`lines.${l.id}.qty`]: hint })}>Suggested {hint}, to reach your desired amount from the last count. Tap to use.</button>}</li>
          })}</ul>
        </Section>)}
      {lines.length > 0 && <Card className="flex items-center justify-between"><span className="text-muted">Estimated total{totals.unpriced > 0 && <span className="block text-sm text-warn">{totals.unpriced} without a price</span>}</span><span className="text-xl font-semibold tabular-nums">{formatCents(o.status === 'open' ? totals.cents : (o.estimatedCents ?? totals.cents))}</span></Card>}
      {editable && lines.length > 0 && <div className="flex flex-wrap gap-3">{products.length > 0 && <Button icon={Plus} className="flex-1" onClick={() => setSheet('add')}>Add product</Button>}<Button className="flex-1" onClick={() => setSheet('refill')}>Reset to worksheet</Button></div>}

      {manager && open && lines.length > 0 && <Section title={supplier?.orderMethod === 'website' ? 'Order on their website' : 'Send the order'}>
        <div className="space-y-3">{supplier?.orderMethod === 'website' ? <>
          {site ? <a href={site} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-accent/50 text-accent"><ExternalLink size={18} aria-hidden />Open ordering website</a> : <Notice tone="warn" action={<LinkButton to={`/more/suppliers/${o.supplierId}`}>Add the website</LinkButton>}>No ordering website is saved for this supplier.</Notice>}
          <Button icon={Copy} className="w-full" onClick={() => void copyText(text, 'Order')}>Copy order list</Button>
        </> : <>
          <pre className="rounded-xl border border-line bg-panel p-3 font-sans text-[15px] break-words whitespace-pre-wrap">{text}</pre>
          <div className="flex flex-wrap gap-3"><Button variant="outline" icon={Copy} className="flex-1" onClick={() => void copyText(text, 'Order')}>Copy order</Button>
            {supplier?.phone && <a href={`sms:${supplier.phone.replace(/[^\d+]/g, '')}?&body=${encodeURIComponent(text)}`} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-accent/50 px-4 text-accent"><MessageSquare size={18} aria-hidden />Open Messages</a>}</div>
          {!supplier?.phone && <p className="text-sm text-muted">Save a phone number in supplier settings to open Messages from here.</p>}
        </>}<p className="text-sm text-muted">Swovel HQ never sends orders for you. Once you have sent it, mark it as placed.</p></div>
      </Section>}
      {editable && <div className="space-y-3">{lines.length > 0 && <Button variant="primary" big onClick={() => setSheet('place')}>I placed this order</Button>}<Button className="w-full" onClick={() => setSheet('skip')}>Skip this week</Button></div>}
      {manager && (o.status === 'ordered' || o.status === 'partial') && <Button variant="primary" big onClick={() => setSheet('receive')}>Confirm a delivery</Button>}

      <AutoText label="Order notes" value={o.notes} disabled={!manager} onSave={(notes) => save(updateDoc(doc(db, 'orders', id), { notes }))} />
      {deliveries.data.length > 0 && <Section title="Deliveries">{deliveries.data.map((d) => <div key={d.id} className="py-1.5"><p>{stamp(d.at, s.shop.timezone)} · {d.byName}</p><p className="text-sm text-muted">{d.lines.map((l) => `${l.qty} ${plural(l.unit, l.qty)} ${l.name}`).join(', ') || 'Closed without more items'}{d.note && `. ${d.note}`}</p></div>)}</Section>}
      <Section title="Activity" open={false}><ActivityLog orderId={id} /></Section>
      {manager && (o.status === 'skipped' || (o.status === 'ordered' && !o.receiptCount)) && <Button variant="ghost" busy={busy} onClick={() => act('reopenOrder', {}, 'Order reopened')}>{o.status === 'skipped' ? 'Undo skip' : 'Not actually placed? Reopen it'}</Button>}

      {sheet === 'refill' && <Confirm title="Reset to the worksheet?" tone="primary" confirm="Reset" busy={busy} onClose={() => setSheet(null)} onConfirm={fill}>Your quantity changes on this order will be replaced with the worksheet's.</Confirm>}
      {sheet === 'place' && <Confirm title="Did you already send this order?" tone="primary" confirm={needPo ? 'Yes, without a PO' : 'Yes, it is placed'} busy={busy} onClose={() => setSheet(null)} onConfirm={() => act('placeOrder', { withoutPo: needPo }, 'Marked as placed. Reminders are off.')}>{needPo && <p className="mb-2 text-warn">There is no PO number on this order. Only continue if you really placed it without one.</p>}This records the order and stops today's reminders.</Confirm>}
      {sheet === 'skip' && <SkipSheet busy={busy} onClose={() => setSheet(null)} onSkip={(reason) => act('skipOrder', { reason }, 'Order skipped')} />}
      {sheet === 'date' && <DateSheet o={o} onClose={() => setSheet(null)} />}
      {sheet === 'receive' && <ReceiveSheet o={o} onClose={() => setSheet(null)} />}
      {sheet === 'add' && <Sheet title="Add a product" onClose={() => setSheet(null)}><List>{products.map((p) => <Row key={p.id} title={p.name} chevron={false} onClick={() => { const line: OrderLine = { productId: p.id, name: p.name, code: p.code, unit: p.purchaseUnit, unitsPerPurchase: p.unitsPerPurchase, qty: 1, priceE4: p.money?.priceE4 ?? null, sort: p.countOrder }; patchLines({ [`lines.${p.id}`]: line }); setSheet(null) }} />)}</List></Sheet>}
    </Page>
  )
}
function SkipSheet({ busy, onSkip, onClose }: { busy: boolean; onSkip: (r: string) => void; onClose: () => void }) {
  const [reason, setReason] = useState('')
  return <Sheet title="Skip this week's order?" onClose={onClose}><TextField label="Reason (optional)" value={reason} onChange={setReason} maxLength={300} placeholder="For example: still fully stocked" /><Button variant="primary" big busy={busy} onClick={() => onSkip(reason)}>Skip order</Button></Sheet>
}
function DateSheet({ o, onClose }: { o: WithId<SupplierOrder>; onClose: () => void }) {
  const [date, setDate] = useState(o.orderDate), [time, setTime] = useState(o.deadline)
  return <Sheet title="Change this week's deadline" onClose={onClose}><p className="text-sm text-muted">This only affects this week. Change the regular schedule in supplier settings.</p><TextField label="Order day" type="date" value={date} onChange={setDate} /><TextField label="Deadline" type="time" value={time} onChange={setTime} />
    <Button variant="primary" big disabled={!date || !time} onClick={() => { save(updateDoc(doc(db, 'orders', o.id), { orderDate: date, deadline: time })); onClose() }}>Save</Button></Sheet>
}
function ReceiveSheet({ o, onClose }: { o: WithId<SupplierOrder>; onClose: () => void }) {
  // Pinned when the sheet opens, so a second tap repeats the same receipt instead of creating another.
  const [receiptNumber] = useState(o.receiptCount + 1)
  const lines = sortedLines(o.lines).filter((l) => l.qty)
  const [got, setGot] = useState<Record<string, number | null>>(() => Object.fromEntries(lines.map((l) => [l.id, Math.max(0, (l.qty ?? 0) - (o.received[l.id] ?? 0))])))
  const [note, setNote] = useState(''), [complete, setComplete] = useState(false)
  const { busy, run } = useBusy()
  const short = lines.some((l) => (o.received[l.id] ?? 0) + (got[l.id] ?? 0) < (l.qty ?? 0))
  const submit = () => run(async () => {
    const r = await call<{ duplicate: boolean; uncounted: string[] }>('receiveOrder', { orderId: o.id, receiptNumber, lines: Object.fromEntries(Object.entries(got).filter(([, n]) => n)), complete, note })
    toast(r.duplicate ? 'This delivery was already confirmed. Nothing was added twice.' : r.uncounted.length ? `Delivery saved. Count ${r.uncounted.join(', ')} to start tracking stock.` : 'Delivery added to inventory')
  }).then((ok) => { if (ok) onClose() })
  return <Sheet title="What arrived?" onClose={onClose}>
    <ul className="divide-y divide-line/70">{lines.map((l) => <li key={l.id} className="flex items-center gap-3 py-2.5"><span className="min-w-0 flex-1"><span className="block break-words">{l.name}</span><span className="text-sm text-muted">Ordered {l.qty} {plural(l.unit, l.qty!)}{o.received[l.id] ? `, already received ${o.received[l.id]}` : ''}</span></span><QtyInput label={`${l.name} received`} value={got[l.id]} onChange={(n) => setGot({ ...got, [l.id]: n })} /></li>)}</ul>
    {short && <Toggle label="Nothing else is coming" sub="Closes the order even though some items are short." checked={complete} onChange={setComplete} />}
    <TextField label="Notes (optional)" value={note} onChange={setNote} maxLength={500} />
    <Button variant="primary" big busy={busy} onClick={() => void submit()}>Add to inventory</Button>
  </Sheet>
}

export function OrderHistoryList({ supplierId }: { supplierId: string }) {
  const [max, setMax] = useState(20)
  const orders = useQuery<SupplierOrder>(`order-history/${supplierId}/${max}`, () => query(collection(db, 'orders'), ...(supplierId ? [where('supplierId', '==', supplierId)] : []), orderBy('weekStart', 'desc'), limit(max)))
  return <Status of={orders} empty={<Empty title="No orders yet" />}><List>{orders.data.map((o) => <Row key={o.id} to={`/orders/order/${o.id}`} title={supplierId ? `Week of ${formatDate(o.weekStart, { month: 'short', day: 'numeric', year: 'numeric' })}` : o.supplierName} sub={[!supplierId && `Week of ${formatDate(o.weekStart, { month: 'short', day: 'numeric' })}`, o.poNumber && `PO ${o.poNumber}`, o.estimatedCents != null && formatCents(o.estimatedCents)].filter(Boolean).join(' · ')} right={<OrderBadge o={o} />} />)}</List>{orders.data.length === max && <Button onClick={() => setMax(max + 20)}>Show more</Button>}</Status>
}
export function OrderHistory() {
  const s = useShop()
  const [supplier, setSupplier] = useState(''), [view, setView] = useState('orders')
  const weeks = useQuery<Week>(view === 'weeks' ? 'weeks' : null, () => query(collection(db, 'weeks'), orderBy('weekStart', 'desc'), limit(60)))
  return (
    <Page title="Order history" back="/orders">
      <SelectField label="Show" value={view} onChange={setView} options={[{ value: 'orders', label: 'Supplier orders' }, { value: 'weeks', label: 'Weekly worksheets' }]} />
      {view === 'weeks' ? <Status of={weeks} empty={<Empty title="No worksheets yet" />}><List>{weeks.data.map((w) => <Row key={w.id} to={`/orders/week/${w.id}`} title={`Week of ${formatDate(w.weekStart, { month: 'long', day: 'numeric', year: 'numeric' })}`} right={<Badge tone={w.status === 'completed' ? 'ok' : 'info'}>{WEEK_STATUS_LABEL[w.status]}</Badge>} />)}</List></Status> : <>
        <SelectField label="Supplier" value={supplier} onChange={setSupplier} options={[{ value: '', label: 'All suppliers' }, ...s.suppliers.map((x) => ({ value: x.id, label: x.name }))]} />
        <OrderHistoryList supplierId={supplier} /></>}
    </Page>
  )
}
