import { useMemo, useState } from 'react'
import { useParams } from 'react-router'
import { Download, Plus, Printer, RefreshCw, Share2 } from 'lucide-react'
import { collection, doc, orderBy, query, serverTimestamp, where } from 'firebase/firestore'
import { updateDoc, writeBatch } from '../lib/write'
import { formatDate } from '../../shared/dates'
import { formatCents, formatPrice, lineCents, parsePrice, priceToInput } from '../../shared/money'
import { approvalEstimate, plural, sortedLines, worksheetTotals } from '../../shared/purchasing'
import { EDITABLE_WEEK_STATUSES, WEEK_STATUSES, WEEK_STATUS_LABEL, type AuditEntry, type SupplierOrder, type Week, type WeekRevision, type WeekStatus, type WorksheetLine } from '../../shared/types'
import { db } from '../lib/firebase'
import { call, save, toast, useBusy, useDocument, useQuery, type WithId } from '../lib/data'
import { useMe, useShop } from '../lib/context'
import { download, newId, stamp } from '../lib/format'
import { buildWorksheetPdf, worksheetFileName, type WorksheetDoc } from '../lib/pdf'
import { AutoText, Badge, Button, Card, Confirm, cx, Empty, LinkButton, Notice, Page, QtyInput, Row, Section, SelectField, Sheet, Status, TextField } from '../components/ui'

export const useWeek = (week: string | null) => useDocument<Week>(week ? `weeks/${week}` : null)
export const useWeekOrders = (week: string) => useQuery<SupplierOrder>(`orders/${week}`, () => query(collection(db, 'orders'), where('weekStart', '==', week)))

/** PDF, print and share buttons for a live worksheet or a frozen version. */
export function PdfButtons({ week, revision, big }: { week: Week; revision?: WeekRevision; big?: boolean }) {
  const me = useMe()
  const s = useShop()
  const orders = useWeekOrders(week.weekStart)
  const { busy, run } = useBusy()
  const make = (): WorksheetDoc => {
    const lines = revision?.lines ?? week.lines, totals = worksheetTotals(lines)
    const suppliers = revision ? revision.suppliers : s.suppliers.filter((x) => totals.bySupplier[x.id]).map((x) => ({ id: x.id, name: x.name }))
    return {
      shopName: s.shop.name, weekStart: week.weekStart, timezone: s.shop.timezone, lines, notes: revision?.notes ?? week.notes, preparedBy: revision?.byName ?? me.name, showExcluded: true,
      status: revision ? `Version ${revision.number}, ${revision.kind === 'submitted' ? 'submitted to accounting' : 'shared with Bookstore Manager'}` : WEEK_STATUS_LABEL[week.status], draft: revision ? revision.kind !== 'submitted' : EDITABLE_WEEK_STATUSES.includes(week.status),
      suppliers: suppliers.map((x) => ({ ...x, poNumber: orders.data.find((o) => o.supplierId === x.id)?.poNumber ?? '' })),
      approvals: revision?.approvals ?? approvalEstimate(totals, suppliers, s.purchasing),
    }
  }
  const file = async () => { const d = make(); return new File([await buildWorksheetPdf(d)], worksheetFileName(d), { type: 'application/pdf' }) }
  const print = () => {
    // Opened before the await, or the browser treats it as a pop-up.
    const tab = window.open('', '_blank')
    void run(async () => { const url = URL.createObjectURL(await file()); if (tab) tab.location.href = url; else throw new Error('Allow pop-ups to print, or download the PDF instead.'); setTimeout(() => URL.revokeObjectURL(url), 120_000) })
  }
  const canShare = !!navigator.canShare?.({ files: [new File([''], 'x.pdf', { type: 'application/pdf' })] })
  return (
    <div className="flex flex-wrap gap-3">
      <Button variant={big ? 'primary' : 'outline'} icon={Download} busy={busy} big={big} className={big ? 'basis-full' : 'flex-1'} onClick={() => void run(async () => { const f = await file(); download(f.name, f, f.type) }, 'PDF downloaded')}>{big ? 'Download accounting PDF' : 'Download PDF'}</Button>
      <Button icon={Printer} className="flex-1" onClick={print}>Print</Button>
      {canShare && <Button icon={Share2} className="flex-1" onClick={() => void run(async () => { try { await navigator.share({ files: [await file()], title: 'Weekly purchasing worksheet' }) } catch (e) { if ((e as Error).name !== 'AbortError') throw new Error('Sharing did not work. Download the PDF instead.') } })}>Share</Button>}
    </div>
  )
}

/** Totals and approval estimate, shared by the manager and supervisor views. */
export function WeekSummary({ lines }: { lines: Record<string, WorksheetLine> }) {
  const s = useShop()
  const totals = useMemo(() => worksheetTotals(lines), [lines])
  const used = s.suppliers.filter((x) => totals.bySupplier[x.id]?.included)
  const est = approvalEstimate(totals, used, s.purchasing)
  return (
    <Card>
      <p className="text-sm text-muted">Combined estimated total</p>
      <p className="text-3xl font-semibold tabular-nums">{formatCents(totals.totalCents)}</p>
      {totals.issues.length > 0 && <p className="mt-1 text-sm text-warn">Not final: {totals.issues.length} missing price or quantity {totals.issues.length === 1 ? 'entry is' : 'entries are'} left out.</p>}
      <dl className="mt-3 space-y-2 border-t border-line/70 pt-3">{used.map((x) => <div key={x.id} className="flex justify-between gap-3"><dt>{x.name}</dt><dd className="tabular-nums">{formatCents(totals.bySupplier[x.id].cents)}</dd></div>)}</dl>
      {est.length > 0 && <div className="mt-3 border-t border-line/70 pt-3 text-sm"><p className="text-muted">Approvals this will probably need</p>{est.map((e) => <p key={e.label} className="mt-1 flex justify-between gap-3"><span>{e.label}</span><span>{e.approvals} approval{e.approvals === 1 ? '' : 's'}</span></p>)}
        <p className="mt-2 text-xs text-muted">An estimate only. Accounting decides.{!s.purchasing.approvalPolicyConfirmed && ' The college’s exact policy has not been confirmed in Settings yet.'}</p></div>}
    </Card>
  )
}

const NEXT: Partial<Record<WeekStatus, { to: WeekStatus; label: string }>> = {
  draft: { to: 'shared', label: 'Share with Bookstore Manager' }, ready: { to: 'shared', label: 'Share with Bookstore Manager' }, shared: { to: 'submitted', label: 'Mark as submitted to accounting' },
  submitted: { to: 'awaiting', label: 'Mark as awaiting approval' }, awaiting: { to: 'approved', label: 'Accounting approved it' }, approved: { to: 'po_received', label: 'PO numbers received' }, po_received: { to: 'completed', label: 'Mark week as completed' },
}
export function Worksheet() {
  const { week: weekId = '' } = useParams()
  const me = useMe()
  const s = useShop()
  const week = useWeek(weekId)
  const revisions = useQuery<WeekRevision>(week.data ? `rev/${weekId}` : null, () => query(collection(db, `weeks/${weekId}/revisions`), orderBy('number', 'desc')))
  const [adding, setAdding] = useState(false), [ask, setAsk] = useState<WeekStatus | null>(null), [view, setView] = useState<WithId<WeekRevision> | null>(null)
  const { busy, run } = useBusy()
  const w = week.data, manager = me.role === 'manager'
  if (!w) return <Page title="Weekly worksheet" back="/orders"><Status of={week} empty={<Empty title="No worksheet for this week yet" action={manager && <Button variant="primary" busy={busy} onClick={() => void run(() => call('ensureWeek', { weekStart: weekId }))}>Create it</Button>}>One is created automatically at the start of each business week.</Empty>}>{null}</Status></Page>

  const editable = manager && EDITABLE_WEEK_STATUSES.includes(w.status)
  const totals = worksheetTotals(w.lines), next = NEXT[w.status]
  const setStatus = (status: WeekStatus) => void run(() => call('setWeekStatus', { weekStart: weekId, status, from: w.status }), `Marked "${WEEK_STATUS_LABEL[status]}"`).then((ok) => ok && setAsk(null))
  const change = (status: WeekStatus) => (EDITABLE_WEEK_STATUSES.includes(w.status) !== EDITABLE_WEEK_STATUSES.includes(status) ? setAsk(status) : setStatus(status))
  const canSet = (x: WeekStatus) => manager || (!EDITABLE_WEEK_STATUSES.includes(x) && !EDITABLE_WEEK_STATUSES.includes(w.status)) || (w.status === 'shared' && x === 'submitted')
  return (
    <Page title={`Week of ${formatDate(w.weekStart, { month: 'long', day: 'numeric' })}`} back={manager ? '/orders' : '/'} sub="Weekly purchasing worksheet" actions={<Badge tone={w.status === 'completed' ? 'ok' : 'info'}>{WEEK_STATUS_LABEL[w.status]}</Badge>}>
      <WeekSummary lines={w.lines} />
      <PdfButtons week={w} />
      {next && canSet(next.to) && <Button variant="primary" big busy={busy} onClick={() => change(next.to)}>{next.label}</Button>}
      {totals.issues.length > 0 && <Notice tone="warn" title="Needs attention"><ul className="list-disc space-y-1 pl-5">{totals.issues.map((x) => <li key={x.lineId + x.problem}>{x.name}: {x.problem === 'price' ? 'no price' : 'no quantity'}</li>)}</ul></Notice>}
      {!editable && manager && <Notice title="This worksheet is locked" action={<Button busy={busy} onClick={() => setAsk('draft')}>Reopen to make changes</Button>}>Accounting already has it, so the products and prices are frozen.</Notice>}

      {s.suppliers.filter((x) => totals.bySupplier[x.id]).map((x) => (
        <Section key={x.id} title={`${x.name} · ${formatCents(totals.bySupplier[x.id].cents)}`}>
          <ul className="-my-3 divide-y divide-line/70">{sortedLines(w.lines).filter((l) => l.supplierId === x.id).map((l) => <Line key={l.id} week={weekId} line={l} editable={editable} />)}</ul>
        </Section>))}
      {!Object.keys(w.lines).length && <Empty title="No products on this worksheet">{manager ? 'Add products in Inventory, then pull them in here.' : 'Your manager has not added products yet.'}</Empty>}
      {editable && <div className="flex flex-wrap gap-3"><Button icon={Plus} className="flex-1" onClick={() => setAdding(true)}>Add an item</Button><Button icon={RefreshCw} className="flex-1" busy={busy} onClick={() => void run(async () => { const r = await call<{ added: number; updated: number }>('refreshWeek', { weekStart: weekId }); toast(r.added || r.updated ? `${r.added} added, ${r.updated} updated` : 'Already up to date') })}>Update from inventory</Button></div>}
      <AutoText label="Notes for the Bookstore Manager and accounting" value={w.notes} disabled={!editable} onSave={(notes) => save(updateDoc(doc(db, 'weeks', weekId), { notes, updatedAt: serverTimestamp() }))} />
      <LinkButton to="/orders/po" variant="outline" className="w-full">PO numbers</LinkButton>

      <Section title="Status and versions" open={false}>
        <SelectField label="Set the status by hand" value={w.status} onChange={(v) => v !== w.status && change(v)} options={WEEK_STATUSES.filter((x) => x === w.status || canSet(x)).map((x) => ({ value: x, label: WEEK_STATUS_LABEL[x] }))} />
        <div className="-mx-4 mt-3 divide-y divide-line/70">{revisions.data.map((r) => <Row key={r.id} onClick={() => setView(r)} title={`Version ${r.number}: ${formatCents(r.totalCents)}`} sub={`${r.kind === 'submitted' ? 'Submitted' : 'Shared'} ${stamp(r.at, s.shop.timezone)} by ${r.byName}`} />)}</div>
        <ActivityLog weekStart={weekId} />
      </Section>
      {adding && <AddItem week={w} onClose={() => setAdding(false)} />}
      {ask && (EDITABLE_WEEK_STATUSES.includes(ask)
        ? <Confirm title="Reopen this worksheet?" tone="primary" confirm="Reopen" busy={busy} onClose={() => setAsk(null)} onConfirm={() => setStatus(ask)}>The submitted version stays on file. If the total changes, accounting may need to approve it again.</Confirm>
        : <Confirm title={`Mark as "${WEEK_STATUS_LABEL[ask]}"?`} tone="primary" confirm="Yes, continue" busy={busy} onClose={() => setAsk(null)} onConfirm={() => setStatus(ask)}><p>This saves a permanent copy at {formatCents(totals.totalCents)} and locks the worksheet. It does not send anything: give the PDF to accounting yourself.</p>{totals.issues.length > 0 && <p className="mt-2 text-warn">{totals.issues.length} price or quantity {totals.issues.length === 1 ? 'entry is' : 'entries are'} still missing and not in the total.</p>}</Confirm>)}
      {view && <Sheet title={`Version ${view.number}`} onClose={() => setView(null)}><p className="text-sm text-muted">{stamp(view.at, s.shop.timezone)} by {view.byName}. This copy never changes.</p><p className="text-2xl font-semibold tabular-nums">{formatCents(view.totalCents)}</p>
        {view.suppliers.map((x) => <div key={x.id}><p className="flex justify-between font-medium"><span>{x.name}</span><span className="tabular-nums">{formatCents(x.subtotalCents)}</span></p><ul className="mt-1 text-sm text-muted">{sortedLines(view.lines).filter((l) => l.supplierId === x.id && l.included).map((l) => <li key={l.id} className="flex justify-between gap-3"><span>{l.name}</span><span className="tabular-nums">{l.qty ?? '?'} × {formatPrice(l.priceE4)}</span></li>)}</ul></div>)}
        <PdfButtons week={w} revision={view} /></Sheet>}
    </Page>
  )
}

function Line({ week, line: l, editable }: { week: string; line: WorksheetLine & { id: string }; editable: boolean }) {
  const [open, setOpen] = useState(false)
  const [price, setPrice] = useState<string | null>(null)
  const set = (f: Partial<WorksheetLine>) => save(updateDoc(doc(db, 'weeks', week), { ...Object.fromEntries(Object.entries(f).map(([k, v]) => [`lines.${l.id}.${k}`, v])), updatedAt: serverTimestamp() }), 'That change was not saved.')
  const savePrice = () => {
    if (price == null) return
    const e4 = parsePrice(price)
    if (price.trim() && e4 == null) return toast('That is not a valid price.', 'bad')
    setPrice(null)
    if (e4 === l.priceE4) return
    const batch = writeBatch(db)
    batch.update(doc(db, 'weeks', week), { [`lines.${l.id}.priceE4`]: e4, updatedAt: serverTimestamp() })
    if (l.productId) batch.update(doc(db, 'productPurchasing', l.productId), { priceE4: e4 })
    save(batch.commit(), 'That price was not saved.')
  }
  const total = l.included && l.qty != null && l.priceE4 != null ? formatCents(lineCents(l.priceE4, l.qty)) : null
  return (
    <li className="py-2.5">
      <div className="flex items-start gap-3">
        <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center"><input type="checkbox" checked={l.included} disabled={!editable} aria-label={`Order ${l.name}`} onChange={(e) => set({ included: e.target.checked, ...(e.target.checked && l.qty == null && l.standardQty != null && { qty: l.standardQty }) })} className="size-6 accent-accent" /></label>
        <button type="button" className="min-h-11 min-w-0 flex-1 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className={cx('block break-words', !l.included && 'text-muted line-through')}>{l.name}</span>
          <span className="block text-sm text-muted">{l.priceE4 == null ? <span className={l.included ? 'text-warn' : ''}>No price</span> : `${formatPrice(l.priceE4)} per ${l.unit}`}{l.notes && ` · ${l.notes}`}</span>
        </button>
        <span className="pt-2.5 text-right tabular-nums">{l.included ? (total ?? <span className="text-sm text-warn">Incomplete</span>) : <span className="text-sm text-muted">Excluded</span>}</span>
      </div>
      {l.included && <div className="mt-1.5 flex items-center gap-3 pl-14">{editable ? <QtyInput label={`${l.name} quantity`} value={l.qty} onChange={(qty) => set({ qty })} /> : <span className="tabular-nums">{l.qty ?? 'No quantity'}</span>}<span className="text-sm text-muted">{plural(l.unit, l.qty ?? 2)}{l.standardQty != null && l.qty !== l.standardQty && ` (usually ${l.standardQty})`}</span></div>}
      {open && editable && <div className="mt-3 space-y-3 pl-14">
        <div onBlur={savePrice}><TextField label={`Price per ${l.unit}`} inputMode="decimal" value={price ?? priceToInput(l.priceE4)} onChange={setPrice} hint={l.productId ? 'Also updates the price saved in Inventory.' : undefined} /></div>
        <AutoText label="Note" multiline={false} value={l.notes} onSave={(notes) => set({ notes })} />
      </div>}
    </li>
  )
}

function AddItem({ week, onClose }: { week: WithId<Week>; onClose: () => void }) {
  const s = useShop()
  const [name, setName] = useState(''), [supplierId, setSupplier] = useState(s.suppliers.find((x) => x.active)?.id ?? ''), [unit, setUnit] = useState('case'), [price, setPrice] = useState(''), [qty, setQty] = useState<number | null>(1), [error, setError] = useState('')
  const add = () => {
    if (!name.trim()) return setError('Give the item a name.')
    if (price.trim() && parsePrice(price) == null) return setError('That is not a valid price.')
    const line: WorksheetLine = { productId: null, supplierId, name: name.trim(), code: '', unit: unit.trim() || 'item', priceE4: parsePrice(price), standardQty: null, qty, included: true, notes: '', sort: 100_000 + Object.keys(week.lines).length }
    save(updateDoc(doc(db, 'weeks', week.id), { [`lines.x${newId()}`]: line, updatedAt: serverTimestamp() })); onClose()
  }
  return <Sheet title="Add a one-time item" onClose={onClose}>
    <TextField label="Item" value={name} onChange={setName} maxLength={120} autoFocus />
    <SelectField label="Supplier" value={supplierId} onChange={setSupplier} options={s.suppliers.filter((x) => x.active).map((x) => ({ value: x.id, label: x.name }))} />
    <div className="grid grid-cols-2 gap-3"><TextField label="Unit" value={unit} onChange={setUnit} maxLength={30} /><TextField label="Price per unit" value={price} onChange={setPrice} inputMode="decimal" placeholder="Leave blank if unknown" /></div>
    <div><p className="mb-1.5 text-sm text-muted">Quantity</p><QtyInput label="Quantity" value={qty} onChange={setQty} /></div>
    {error && <p role="alert" className="text-bad">{error}</p>}
    <Button variant="primary" big onClick={add}>Add to worksheet</Button>
  </Sheet>
}
export function ActivityLog({ weekStart, orderId }: { weekStart?: string; orderId?: string }) {
  const { shop } = useShop()
  const log = useQuery<AuditEntry>(`log/${weekStart ?? ''}/${orderId ?? ''}`, () => query(collection(db, 'audit'), where('scope', '==', 'purchasing'), orderId ? where('orderId', '==', orderId) : where('weekStart', '==', weekStart), orderBy('at', 'desc')))
  if (log.error) return <p className="text-sm text-bad">{log.error}</p>
  return <ul className="mt-3 space-y-2 text-sm">{log.data.map((a) => <li key={a.id}><span>{a.summary}</span><span className="block text-muted">{stamp(a.at, shop.timezone)} · {a.byName}</span></li>)}</ul>
}
