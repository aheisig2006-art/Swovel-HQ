import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowDown, ArrowUp, ClipboardList, Clock, History, Plus, Settings, TriangleAlert } from 'lucide-react'
import { collection, doc, limit, orderBy, query, where } from 'firebase/firestore'
import { updateDoc, writeBatch } from '../lib/write'
import { parsePrice, parseQty, priceToInput } from '../../shared/money'
import { freshness, orderIdFor, plural, stockLevel } from '../../shared/purchasing'
import type { LowStockReport, StockMovement } from '../../shared/types'
import { db } from '../lib/firebase'
import { call, save, toast, useBusy, useQuery, type WithId } from '../lib/data'
import { useMe, useShop, type FullProduct } from '../lib/context'
import { ago, newId, stamp } from '../lib/format'
import { openQuickTask, openReport, setReport } from '../app/overlays'
import { Badge, Button, Chips, Confirm, DemoBadge, Empty, IconButton, LinkButton, List, Notice, Page, QtyInput, Row, Section, SelectField, Sheet, Status, TextField, Toggle, type Tone } from '../components/ui'
import { OrderHistoryList } from './Orders'

export const useReports = () => useQuery<LowStockReport>('reports', () => query(collection(db, 'lowStockReports'), orderBy('createdAt', 'desc'), limit(100)))
export const unresolved = (r: LowStockReport) => r.status === 'open' || r.status === 'acknowledged'

/** Zero, never counted, fresh and outdated are four different facts and must look different. */
export function StockBadge({ p }: { p: FullProduct }) {
  const { now, purchasing } = useShop()
  const level = stockLevel(p), fresh = freshness(p, now, purchasing.staleAfterDays)
  if (level === 'unknown') return <Badge>Not counted</Badge>
  const [tone, text]: [Tone, string] = level === 'out' ? ['bad', 'Out'] : level === 'low' ? ['warn', 'Low'] : fresh === 'fresh' ? ['ok', 'OK'] : ['mute', 'Outdated']
  return <Badge tone={tone}>{text}{fresh === 'stale' && level !== 'ok' ? ' · outdated' : ''}</Badge>
}
export function stockText(p: FullProduct, now: number, tz: string): string {
  if (p.qty == null) return 'Never counted'
  return `${p.qty} ${plural(p.unit, p.qty)}, ${p.lastCountedAt ? `counted ${ago(p.lastCountedAt, now, tz)}${p.lastCountedByName ? ` by ${p.lastCountedByName}` : ''}` : 'entered by hand, never counted'}`
}
const ProductRow = ({ p }: { p: FullProduct }) => {
  const { now, shop } = useShop()
  return <Row to={`/inventory/product/${p.id}`} title={<>{p.name} {p.demo && <DemoBadge />}</>} sub={stockText(p, now, shop.timezone)} right={<StockBadge p={p} />} />
}

export function InventoryHome() {
  const me = useMe()
  const s = useShop()
  const reports = useReports()
  const [q, setQ] = useState('')
  const open = reports.data.filter(unresolved)
  const active = s.products.filter((p) => p.active)
  const hits = q.trim() ? active.filter((p) => `${p.name} ${p.code} ${p.category} ${p.location}`.toLowerCase().includes(q.trim().toLowerCase())) : null
  return (
    <Page title="Inventory" sub="Amounts are from the last count, not live stock.">
      <LinkButton to="/inventory/count" variant="primary" big icon={ClipboardList}>Count inventory</LinkButton>
      <TextField label="Find a product" type="search" value={q} onChange={setQ} placeholder="Name, code, category or location" />
      {hits ? (hits.length ? <List>{hits.map((p) => <ProductRow key={p.id} p={p} />)}</List> : <Empty title="No matches" />) : (
        <Status of={{ ...s, data: s.suppliers }} empty={<Empty title="No suppliers yet" />}>
          <List>{s.suppliers.filter((x) => x.active).map((x) => {
            const mine = active.filter((p) => p.supplierId === x.id), low = mine.filter((p) => ['low', 'out'].includes(stockLevel(p))).length
            return <Row key={x.id} to={`/inventory/supplier/${x.id}`} title={x.name} sub={`${mine.length} product${mine.length === 1 ? '' : 's'}${x.description ? ` · ${x.description}` : ''}`} right={low > 0 && <Badge tone="warn">{low} low</Badge>} />
          })}</List>
          <List>
            <Row to="/inventory/reports" icon={TriangleAlert} title="Low-stock reports" right={open.length > 0 && <Badge tone="warn">{open.length} open</Badge>} />
            <Row to="/inventory/history" icon={History} title="Inventory history" />
            {me.role === 'manager' && <Row to="/inventory/product/new" icon={Plus} title="Add a product" />}
          </List>
          <Button icon={TriangleAlert} className="w-full" onClick={openReport}>Report low stock</Button>
        </Status>)}
    </Page>
  )
}

export function SupplierPage() {
  const { id = '' } = useParams()
  const me = useMe()
  const s = useShop()
  const reports = useReports()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'inventory'
  const [filter, setFilter] = useState('all'), [category, setCategory] = useState(''), [reorder, setReorder] = useState(false)
  const supplier = s.suppliers.find((x) => x.id === id)
  if (!supplier) return <Page title="Supplier" back="/inventory"><Status of={s}><Empty title="Supplier not found" /></Status></Page>
  const all = s.products.filter((p) => p.supplierId === id)
  const list = all.filter((p) => (filter === 'archived' ? !p.active : p.active && (filter === 'all' || (filter === 'low' ? ['low', 'out'].includes(stockLevel(p)) : freshness(p, s.now, s.purchasing.staleAfterDays) !== 'fresh'))) && (!category || p.category === category))
  const open = reports.data.filter((r) => unresolved(r) && r.supplierId === id)
  const move = (i: number, d: number) => {
    const next = [...list];
    [next[i], next[i + d]] = [next[i + d], next[i]]
    const slots = list.map((p) => p.countOrder).sort((a, b) => a - b)
    // Equal or crowded slots are re-spaced so a move always has a visible effect.
    const usable = new Set(slots).size === slots.length ? slots : list.map((_, n) => slots[0] + n * 10)
    const batch = writeBatch(db)
    next.forEach((p, n) => { if (p.countOrder !== usable[n]) batch.update(doc(db, 'products', p.id), { countOrder: usable[n] }) })
    save(batch.commit())
  }
  return (
    <Page title={supplier.name} back="/inventory" sub={supplier.description} actions={me.role === 'manager' && <LinkButton to={`/more/suppliers/${id}`} icon={Settings}>Settings</LinkButton>}>
      <Chips label="Section" value={tab} onChange={(v) => setParams({ tab: v }, { replace: true })} options={[{ value: 'inventory', label: 'Inventory' }, { value: 'history', label: 'Order history' }]} />
      {tab === 'history' ? <OrderHistoryList supplierId={id} /> : <>
        <LinkButton to={`/orders/order/${orderIdFor(s.weekStart, id)}`} variant="outline" className="w-full">This week's order</LinkButton>
        {open.length > 0 && <Notice tone="warn" title={`${open.length} low-stock report${open.length === 1 ? '' : 's'}`} action={<LinkButton to="/inventory/reports">Review</LinkButton>}>{open.map((r) => r.productName).join(', ')}</Notice>}
        <Chips label="Show" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'low', label: 'Low' }, { value: 'needs', label: 'Needs a count' }, { value: 'archived', label: 'Archived' }]} />
        {new Set(all.map((p) => p.category).filter(Boolean)).size > 1 && <SelectField label="Category" value={category} onChange={setCategory} options={[{ value: '', label: 'All categories' }, ...[...new Set(all.map((p) => p.category).filter(Boolean))].sort().map((c) => ({ value: c, label: c }))]} />}
        {list.length ? <List>{list.map((p, i) => reorder
          ? <div key={p.id} className="flex min-h-14 items-center gap-1 pl-4"><span className="flex-1">{p.name}</span><IconButton label={`Move ${p.name} up`} icon={ArrowUp} disabled={i === 0} onClick={() => move(i, -1)} /><IconButton label={`Move ${p.name} down`} icon={ArrowDown} disabled={i === list.length - 1} onClick={() => move(i, 1)} /></div>
          : <ProductRow key={p.id} p={p} />)}</List> : <Empty title={filter === 'all' ? 'No products yet' : 'Nothing here'} />}
        {me.role === 'manager' && <div className="flex gap-3"><LinkButton to={`/inventory/product/new?supplier=${id}`} icon={Plus} className="flex-1">Add product</LinkButton>{list.length > 1 && <Button className="flex-1" onClick={() => setReorder(!reorder)}>{reorder ? 'Done' : 'Change count order'}</Button>}</div>}
      </>}
    </Page>
  )
}

const UNITS = ['item', 'gallon', 'carton', 'bottle', 'bag', 'box', 'case', 'pack', 'sleeve', 'pound']
export function ProductPage() {
  const { id = 'new' } = useParams()
  const s = useShop()
  const p = s.products.find((x) => x.id === id)
  const me = useMe()
  if (id === 'new') return me.role === 'manager' ? <Page title="Add a product" back="/inventory"><ProductForm /></Page> : null
  if (!p) return <Page title="Product" back="/inventory"><Status of={s}><Empty title="Product not found" /></Status></Page>
  return <ProductDetail key={p.id} p={p} />
}
function ProductDetail({ p }: { p: FullProduct }) {
  const me = useMe()
  const s = useShop()
  const [adjust, setAdjust] = useState(false), [edit, setEdit] = useState(false), [archive, setArchive] = useState(false)
  const history = useQuery<StockMovement>(`moves/${p.id}`, () => query(collection(db, 'stockMovements'), where('productId', '==', p.id), orderBy('at', 'desc'), limit(30)))
  const manager = me.role === 'manager'
  const facts: [string, string][] = [['Supplier', s.supplierName(p.supplierId)], ['Product code', p.code], ['Category', p.category], ['Kept in', p.location], ['Desired amount', p.par == null ? '' : `${p.par} ${plural(p.unit, p.par)}`], ['Low at', p.min == null ? '' : `${p.min} ${plural(p.unit, p.min)}`], ['Ordered by the', `${p.purchaseUnit} (${p.unitsPerPurchase} ${plural(p.unit, p.unitsPerPurchase)})`], ['Price', p.money?.priceE4 == null ? 'Not set' : `$${priceToInput(p.money.priceE4)} per ${p.purchaseUnit}`], ['Usual weekly order', p.money?.standardQty == null ? '' : `${p.money.standardQty} ${plural(p.purchaseUnit, p.money.standardQty)}`], ['Notes', p.money?.notes ?? '']]
  if (edit) return <Page title={`Edit ${p.name}`} back={`/inventory/supplier/${p.supplierId}`}><ProductForm p={p} onDone={() => setEdit(false)} /></Page>
  return (
    <Page title={p.name} back={`/inventory/supplier/${p.supplierId}`} actions={p.demo && <DemoBadge />}>
      {!p.active && <Notice tone="warn" title="Archived">It no longer appears in counts or new worksheets. Its history is kept.</Notice>}
      <div className="rounded-2xl border border-line bg-card p-5"><div className="flex items-start justify-between gap-3"><p className="text-3xl font-semibold tabular-nums">{p.qty == null ? 'Not counted yet' : <>{p.qty} <span className="text-lg font-normal text-muted">{plural(p.unit, p.qty)}</span></>}</p><StockBadge p={p} /></div>
        <p className="mt-2 flex items-center gap-1.5 text-sm text-muted"><Clock size={14} aria-hidden />{p.lastCountedAt ? `Last counted ${stamp(p.lastCountedAt, s.shop.timezone)}${p.lastCountedByName ? ` by ${p.lastCountedByName}` : ''}` : 'Never counted'}</p>
        {p.lastChangeType === 'delivery' && <p className="mt-1 text-sm text-muted">Includes a delivery confirmed {stamp(p.qtyChangedAt, s.shop.timezone)}</p>}</div>
      {manager && <div className="flex gap-3"><Button variant="outline" className="flex-1" onClick={() => setAdjust(true)}>Update amount</Button><Button className="flex-1" onClick={() => setEdit(true)}>Edit details</Button></div>}
      <dl className="divide-y divide-line/70 rounded-2xl border border-line bg-card">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex gap-4 px-4 py-3"><dt className="w-36 shrink-0 text-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}</dl>
      <Section title="History" open={false}><Status of={history} empty={<p className="text-muted">No changes recorded yet.</p>}><MovementList rows={history.data} showName={false} /></Status></Section>
      {manager && <Button variant={p.active ? 'danger' : 'outline'} onClick={() => (p.active ? setArchive(true) : save(updateDoc(doc(db, 'products', p.id), { active: true })))}>{p.active ? 'Archive product' : 'Restore product'}</Button>}
      {archive && <Confirm title={`Archive ${p.name}?`} confirm="Archive" onClose={() => setArchive(false)} onConfirm={() => { save(updateDoc(doc(db, 'products', p.id), { active: false })); setArchive(false) }}>It will leave counts and future worksheets. All past counts and orders are kept, and you can restore it any time.</Confirm>}
      {adjust && <AdjustSheet p={p} onClose={() => setAdjust(false)} />}
    </Page>
  )
}
function AdjustSheet({ p, onClose }: { p: FullProduct; onClose: () => void }) {
  const [qty, setQty] = useState<number | null>(p.qty), [note, setNote] = useState(''), [counted, setCounted] = useState(true)
  const { busy, run } = useBusy()
  return <Sheet title={`Update ${p.name}`} onClose={onClose}>
    <QtyInput label={`Amount in ${p.unit}s`} value={qty} onChange={setQty} large />
    <p className="text-center text-sm text-muted">{plural(p.unit, qty ?? 2)}</p>
    <Toggle label="I just counted this" sub="Turn off if you are only correcting a mistake." checked={counted} onChange={setCounted} />
    <TextField label="Reason (optional)" value={note} onChange={setNote} maxLength={300} />
    <Button variant="primary" big busy={busy} disabled={qty == null} onClick={() => void run(() => call('adjustStock', { productId: p.id, qty, note, counted }), 'Amount updated').then((ok) => ok && onClose())}>Save</Button>
  </Sheet>
}
export function MovementList({ rows, showName = true }: { rows: WithId<StockMovement>[]; showName?: boolean }) {
  const { shop } = useShop()
  const verb = { count: 'Counted', adjustment: 'Corrected', delivery: 'Delivery' }
  return <ul className="divide-y divide-line/70">{rows.map((m) => <li key={m.id} className="flex items-start gap-3 py-2.5"><span className="min-w-0 flex-1">{showName && <span className="block">{m.productName}</span>}<span className={showName ? 'text-sm text-muted' : ''}>{verb[m.type]}{m.type === 'delivery' ? ` +${m.delta} ${plural(m.unit, m.delta ?? 2)}` : ''}</span><span className="block text-sm text-muted">{stamp(m.at, shop.timezone)} · {m.byName}{m.note && ` · ${m.note}`}</span></span><span className="text-right tabular-nums">{m.after ?? 'Not counted'}{m.before != null && m.after != null && <span className="block text-sm text-muted">was {m.before}</span>}</span></li>)}</ul>
}

const blankProduct = { name: '', supplierId: '', code: '', category: '', location: '', unit: 'item', purchaseUnit: 'case', perPurchase: '1', par: '', min: '', price: '', standard: '', weekly: true, notes: '' }
function ProductForm({ p, onDone }: { p?: FullProduct; onDone?: () => void }) {
  const s = useShop()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [f, set] = useState(() => p ? { name: p.name, supplierId: p.supplierId, code: p.code, category: p.category, location: p.location, unit: p.unit, purchaseUnit: p.purchaseUnit, perPurchase: String(p.unitsPerPurchase), par: p.par?.toString() ?? '', min: p.min?.toString() ?? '', price: priceToInput(p.money?.priceE4 ?? null), standard: p.money?.standardQty?.toString() ?? '', weekly: p.money?.weekly ?? false, notes: p.money?.notes ?? '' } : { ...blankProduct, supplierId: params.get('supplier') ?? s.suppliers.find((x) => x.active)?.id ?? '' })
  const [error, setError] = useState('')
  const up = (k: keyof typeof f) => (v: string | boolean) => set((x) => ({ ...x, [k]: v }))
  const opts = (k: 'category' | 'location') => [...new Set(s.products.map((x) => x[k]).filter(Boolean))]
  const submit = () => {
    const nums = { par: f.par, min: f.min, standard: f.standard }
    if (!f.name.trim()) return setError('Give the product a name.')
    if (!f.supplierId) return setError('Choose a supplier.')
    if (!f.unit.trim() || !f.purchaseUnit.trim()) return setError('Fill in how it is counted and ordered.')
    for (const [k, v] of Object.entries(nums)) if (v.trim() && parseQty(v) == null) return setError(`"${v}" is not a valid number for ${k === 'par' ? 'the desired amount' : k === 'min' ? 'the low-stock level' : 'the usual order'}.`)
    const per = parseQty(f.perPurchase)
    if (!per) return setError('Enter how many come in each order unit. Use 1 if they are the same.')
    if (f.price.trim() && parsePrice(f.price) == null) return setError(`"${f.price}" is not a valid price.`)
    const id = p?.id ?? newId(), batch = writeBatch(db)
    const product = { name: f.name.trim(), supplierId: f.supplierId, code: f.code.trim(), category: f.category.trim(), location: f.location.trim(), unit: f.unit.trim(), purchaseUnit: f.purchaseUnit.trim(), unitsPerPurchase: per, par: parseQty(f.par), min: parseQty(f.min), demo: false }
    if (p) batch.update(doc(db, 'products', id), product)
    else batch.set(doc(db, 'products', id), { ...product, qty: null, countOrder: Math.max(0, ...s.products.map((x) => x.countOrder)) + 10, lastCountedAt: null, lastCountedByName: null, qtyChangedAt: null, lastChangeType: null, active: true })
    batch.set(doc(db, 'productPurchasing', id), { supplierId: f.supplierId, priceE4: parsePrice(f.price), standardQty: parseQty(f.standard), weekly: f.weekly, notes: f.notes, demo: false })
    save(batch.commit()); toast('Product saved')
    if (onDone) onDone(); else void navigate(`/inventory/supplier/${f.supplierId}`)
  }
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit() }}>
      <TextField label="Product name" value={f.name} onChange={up('name')} maxLength={120} />
      <SelectField label="Supplier" value={f.supplierId} onChange={up('supplierId')} options={s.suppliers.filter((x) => x.active || x.id === f.supplierId).map((x) => ({ value: x.id, label: x.name }))} />
      <div className="grid grid-cols-2 gap-3"><TextField label="Counted by the" value={f.unit} onChange={up('unit')} list="units" maxLength={30} hint="For example: gallon, bag, sleeve" /><TextField label="Ordered by the" value={f.purchaseUnit} onChange={up('purchaseUnit')} list="units" maxLength={30} hint="For example: case, box" /></div>
      <TextField label={`How many ${plural(f.unit || 'item', 2)} in one ${f.purchaseUnit || 'case'}?`} value={f.perPurchase} onChange={up('perPurchase')} inputMode="decimal" />
      <div className="grid grid-cols-2 gap-3"><TextField label="Desired amount on hand" value={f.par} onChange={up('par')} inputMode="decimal" /><TextField label="Low-stock level" value={f.min} onChange={up('min')} inputMode="decimal" /></div>
      <div className="grid grid-cols-2 gap-3"><TextField label={`Price per ${f.purchaseUnit || 'case'}`} value={f.price} onChange={up('price')} inputMode="decimal" placeholder="Leave blank if unknown" /><TextField label="Usual weekly order" value={f.standard} onChange={up('standard')} inputMode="decimal" hint={`In ${plural(f.purchaseUnit || 'case', 2)}`} /></div>
      <Toggle label="Add to every weekly worksheet" checked={f.weekly} onChange={up('weekly')} />
      <div className="grid grid-cols-2 gap-3"><TextField label="Category" value={f.category} onChange={up('category')} list="cats" maxLength={60} /><TextField label="Where it is kept" value={f.location} onChange={up('location')} list="locs" maxLength={60} /></div>
      <TextField label="Product code" value={f.code} onChange={up('code')} maxLength={60} />
      <TextField label="Notes" value={f.notes} onChange={up('notes')} multiline maxLength={1000} hint="Closers cannot see this." />
      <datalist id="units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist><datalist id="cats">{opts('category').map((u) => <option key={u} value={u} />)}</datalist><datalist id="locs">{opts('location').map((u) => <option key={u} value={u} />)}</datalist>
      {error && <p role="alert" className="text-bad">{error}</p>}
      <div className="flex gap-3">{onDone && <Button className="flex-1" onClick={onDone}>Cancel</Button>}<Button type="submit" variant="primary" className="flex-1">Save product</Button></div>
    </form>
  )
}

export function Reports() {
  const me = useMe()
  const reports = useReports()
  const [all, setAll] = useState(false)
  const rows = reports.data.filter((r) => all || unresolved(r))
  return (
    <Page title="Low-stock reports" back="/inventory" sub="Reports never change your counts." actions={<Button icon={Plus} onClick={openReport}>Report</Button>}>
      <Chips label="Show" value={all ? 'all' : 'open'} onChange={(v) => setAll(v === 'all')} options={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} />
      <Status of={{ ...reports, data: rows }} empty={<Empty title="No open reports">Anything the team flags will show up here.</Empty>}><div className="space-y-3">{rows.map((r) => <ReportCard key={r.id} r={r} manager={me.role === 'manager'} />)}</div></Status>
    </Page>
  )
}
export function ReportCard({ r, manager }: { r: WithId<LowStockReport>; manager: boolean }) {
  const me = useMe()
  const { now, shop, products } = useShop()
  const label = { open: 'New', acknowledged: 'Seen', resolved: 'Resolved', dismissed: 'Dismissed' }[r.status]
  return (
    <article className="rounded-2xl border border-line bg-card p-4">
      <div className="flex items-start gap-2"><h3 className="flex-1 font-medium">{r.productId && products.some((p) => p.id === r.productId) ? <Link to={`/inventory/product/${r.productId}`} className="underline decoration-line underline-offset-4">{r.productName}</Link> : r.productName}</h3><Badge tone={r.level === 'out' ? 'bad' : 'warn'}>{r.level === 'out' ? 'Out of stock' : 'Low stock'}</Badge></div>
      {(r.estimate || r.notes) && <p className="mt-1.5 break-words">{[r.estimate && `About ${r.estimate} left`, r.notes].filter(Boolean).join('. ')}</p>}
      <p className="mt-1.5 text-sm text-muted">{r.byName}, {ago(r.createdAt, now, shop.timezone)} · {label}{r.handledByName && r.status !== 'open' ? ` by ${r.handledByName}` : ''}{r.taskId ? ' · Task created' : ''}</p>
      {manager && unresolved(r) && <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => { setReport(r.id, { status: 'resolved' }, me.name); toast('Resolved', 'ok', () => setReport(r.id, { status: r.status }, me.name)) }}>Resolved</Button>
        {!r.taskId && <Button onClick={() => openQuickTask({ title: `Restock ${r.productName}`, category: 'Ordering', source: { type: 'report', id: r.id } }, (taskId) => setReport(r.id, { taskId, status: 'acknowledged' }, me.name))}>Make a task</Button>}
        {r.status === 'open' && <Button onClick={() => setReport(r.id, { status: 'acknowledged' }, me.name)}>Seen it</Button>}
        <Button variant="ghost" onClick={() => setReport(r.id, { status: 'dismissed' }, me.name)}>Dismiss</Button>
      </div>}
    </article>
  )
}

export function StockHistory() {
  const s = useShop()
  const [supplier, setSupplier] = useState('')
  const [max, setMax] = useState(50)
  const moves = useQuery<StockMovement>(`history/${supplier}/${max}`, () => query(collection(db, 'stockMovements'), ...(supplier ? [where('supplierId', '==', supplier)] : []), orderBy('at', 'desc'), limit(max)))
  return (
    <Page title="Inventory history" back="/inventory">
      <SelectField label="Supplier" value={supplier} onChange={setSupplier} options={[{ value: '', label: 'All suppliers' }, ...s.suppliers.map((x) => ({ value: x.id, label: x.name }))]} />
      <Status of={moves} empty={<Empty title="No history yet">Counts, corrections and deliveries will be listed here.</Empty>}><div className="rounded-2xl border border-line bg-card px-4"><MovementList rows={moves.data} /></div>{moves.data.length === max && <Button onClick={() => setMax(max + 50)}>Show more</Button>}</Status>
    </Page>
  )
}
