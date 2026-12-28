import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ChevronLeft, ChevronRight, SkipForward } from 'lucide-react'
import { collection, deleteField, doc, limit, orderBy, query, serverTimestamp } from 'firebase/firestore'
import { setDoc, updateDoc } from '../lib/write'
import { plural } from '../../shared/purchasing'
import type { CountEntry, InventoryCount } from '../../shared/types'
import { db } from '../lib/firebase'
import { call, save, useBusy, useDocument, useQuery } from '../lib/data'
import { useMe, useShop, type FullProduct } from '../lib/context'
import { ago, newId, stamp } from '../lib/format'
import { Badge, Button, Confirm, Empty, LinkButton, List, Notice, Page, Progress, QtyInput, Row, Section, Status, Toggle } from '../components/ui'

/** Physical walking order: by location, in the order each location first appears. */
function walkOrder(products: FullProduct[]): FullProduct[] {
  const places = [...new Set(products.map((p) => p.location))]
  return [...products].sort((a, b) => places.indexOf(a.location) - places.indexOf(b.location) || a.countOrder - b.countOrder)
}

export function CountStart() {
  const me = useMe()
  const s = useShop()
  const navigate = useNavigate()
  const counts = useQuery<InventoryCount>('counts', () => query(collection(db, 'counts'), orderBy('startedAt', 'desc'), limit(15)))
  const [picked, setPicked] = useState<string[]>([])
  const active = s.products.filter((p) => p.active)
  const open = counts.data.filter((c) => c.status === 'open'), done = counts.data.filter((c) => c.status === 'submitted')
  const start = (list: FullProduct[], title: string, scope: 'full' | 'partial') => {
    const id = newId()
    save(setDoc(doc(db, 'counts', id), { status: 'open', title, scope, productIds: walkOrder(list).map((p) => p.id), entries: {}, startedBy: me.id, startedByName: me.name, startedAt: serverTimestamp() }))
    void navigate(`/inventory/count/${id}`)
  }
  return (
    <Page title="Count inventory" back="/inventory">
      <Status of={s}>
        {open.map((c) => <Notice key={c.id} title={`${c.title} in progress`} action={<LinkButton to={`/inventory/count/${c.id}`} variant="primary">Continue</LinkButton>}>{Object.keys(c.entries).length} of {c.productIds.length} done. Started by {c.startedByName}, {ago(c.startedAt, s.now, s.shop.timezone)}.</Notice>)}
        {!active.length ? <Empty title="No products to count" action={me.role === 'manager' && <LinkButton to="/inventory/product/new" variant="primary">Add a product</LinkButton>} /> : <>
          <Button variant="primary" big onClick={() => start(active, 'Full count', 'full')}>Count everything ({active.length})</Button>
          <Section title="Or count part of the shop"><div className="-my-1">
            {s.suppliers.filter((x) => x.active).map((x) => { const n = active.filter((p) => p.supplierId === x.id).length; return n > 0 && <Toggle key={x.id} label={x.name} sub={`${n} product${n === 1 ? '' : 's'}`} checked={picked.includes(x.id)} onChange={(v) => setPicked(v ? [...picked, x.id] : picked.filter((i) => i !== x.id))} /> })}
            <Button variant="outline" className="mt-2 w-full" disabled={!picked.length} onClick={() => start(active.filter((p) => picked.includes(p.supplierId)), `${picked.map(s.supplierName).join(' and ')} count`, 'partial')}>Start partial count</Button></div></Section>
        </>}
        {done.length > 0 && <Section title="Past counts" open={false}><div className="-mx-4 -my-3 divide-y divide-line/70">{done.map((c) => <Row key={c.id} to={`/inventory/count/${c.id}`} title={c.title} sub={`${stamp(c.submittedAt, s.shop.timezone)} · ${c.submittedByName} · ${c.results?.length ?? 0} products`} />)}</div></Section>}
      </Status>
    </Page>
  )
}

export function CountMode() {
  const { id = '' } = useParams()
  const s = useShop()
  const navigate = useNavigate()
  const count = useDocument<InventoryCount>(`counts/${id}`)
  const [index, setIndex] = useState<number | null>(null), [review, setReview] = useState(false), [discard, setDiscard] = useState(false)
  const { busy, run } = useBusy()
  const c = count.data
  const items = useMemo(() => { const m = new Map(s.products.map((p) => [p.id, p])); return (c?.productIds ?? []).flatMap((x) => m.get(x) ?? []) }, [c?.productIds, s.products])

  if (!c || !items.length) return <Page title="Count" back="/inventory/count"><Status of={{ ...count, loading: count.loading || s.loading, data: items }} empty={<Empty title="This count has no products" />}>{null}</Status></Page>
  if (c.status !== 'open') return <CountResult c={c} tz={s.shop.timezone} />

  const isDone = (p: FullProduct) => { const e = c.entries[p.id]; return !!e && (e.skipped || e.qty != null) }
  const counted = items.filter((p) => c.entries[p.id]?.qty != null && !c.entries[p.id].skipped).length
  const skipped = items.filter((p) => c.entries[p.id]?.skipped).length, left = items.length - counted - skipped
  // Resume at the first untouched product, then hold that position. Recomputing it on
  // every edit would move to the next product while someone is still typing a number.
  const resumeAt = Math.max(0, items.findIndex((p) => !isDone(p)))
  if (index === null) setIndex(resumeAt)
  const i = Math.min(index ?? resumeAt, items.length - 1)
  const p = items[i], entry = c.entries[p.id]
  const write = (e: Partial<CountEntry> | null) => save(updateDoc(doc(db, 'counts', id), { [`entries.${p.id}`]: e ? { qty: null, skipped: false, at: Date.now(), base: p.qty, ...e } : deleteField() }), 'That number was not saved. This count may already be finished.')
  const go = (n: number) => (n >= items.length ? setReview(true) : setIndex(Math.max(0, n)))

  if (review) return (
    <Page title="Review count" sub={c.title}>
      <Notice tone={left ? 'warn' : 'ok'} title={left ? `${left} not counted yet` : 'Everything is accounted for'}>{counted} counted{skipped ? `, ${skipped} skipped` : ''}. {left + skipped > 0 && 'Anything not counted keeps its old amount.'}</Notice>
      <List>{items.map((x, n) => { const e = c.entries[x.id]; return <Row key={x.id} onClick={() => { setIndex(n); setReview(false) }} title={x.name} sub={x.location} right={e?.skipped ? <Badge>Skipped</Badge> : e?.qty != null ? <span className="tabular-nums">{e.qty} {plural(x.unit, e.qty)}</span> : <Badge tone="warn">Not counted</Badge>} /> })}</List>
      <Button variant="primary" big busy={busy} disabled={!counted} onClick={() => void run(async () => { await call('submitCount', { countId: id }) }, 'Count submitted')}>Submit count</Button>
      <Button className="w-full" onClick={() => setReview(false)}>Keep counting</Button>
    </Page>
  )
  return (
    <div className="mx-auto max-w-md space-y-5">
      <div className="space-y-2"><div className="flex items-center justify-between text-sm text-muted"><h1>{c.title}</h1><span>{counted + skipped} of {items.length}</span></div><Progress value={Math.round(((counted + skipped) / items.length) * 100)} label="Count progress" /></div>
      <div className="rounded-2xl border border-line bg-card p-5">
        <p className="text-sm font-medium text-accent-2">{p.location || 'No location set'}</p>
        <h2 className="mt-1 min-h-14 text-2xl leading-tight font-semibold break-words">{p.name}</h2>
        <p className="mt-1 text-sm text-muted">{p.qty == null ? 'Never counted before' : `Last known: ${p.qty} ${plural(p.unit, p.qty)}, ${ago(p.lastCountedAt, s.now, s.shop.timezone)}`}</p>
        <div className="mt-5"><QtyInput key={p.id} large label={`${p.name} amount`} value={entry?.skipped ? null : (entry?.qty ?? null)} onChange={(q) => write(q == null ? null : { qty: q })} /></div>
        <p className="mt-2 text-center text-muted">{plural(p.unit, 2)}{entry?.skipped ? ' · skipped' : ''}</p>
        <div className="mt-4 grid grid-cols-2 gap-3"><Button onClick={() => { write({ qty: 0 }); go(i + 1) }}>None left</Button><Button icon={SkipForward} onClick={() => { write({ skipped: true }); go(i + 1) }}>Skip</Button></div>
      </div>
      <div className="grid grid-cols-[auto_1fr] gap-3"><Button icon={ChevronLeft} disabled={i === 0} onClick={() => go(i - 1)} className="min-h-14">Back</Button><Button variant="primary" onClick={() => go(i + 1)} className="min-h-14 text-base">{i === items.length - 1 ? 'Review' : 'Next'}<ChevronRight size={20} aria-hidden /></Button></div>
      <div className="flex justify-between"><Button variant="ghost" onClick={() => setReview(true)}>Review all</Button><Button variant="ghost" onClick={() => void navigate('/inventory')}>Pause</Button><Button variant="ghost" className="text-bad" onClick={() => setDiscard(true)}>Discard</Button></div>
      <p className="text-center text-xs text-muted">Every number saves as you go.</p>
      {discard && <Confirm title="Discard this count?" confirm="Discard" onClose={() => setDiscard(false)} onConfirm={() => { save(updateDoc(doc(db, 'counts', id), { status: 'discarded' })); void navigate('/inventory/count') }}>The numbers you entered will not be used. Inventory stays as it was.</Confirm>}
    </div>
  )
}
function CountResult({ c, tz }: { c: InventoryCount; tz: string }) {
  return <Page title={c.title} back="/inventory/count" sub={c.status === 'discarded' ? 'Discarded' : `${stamp(c.submittedAt, tz)} by ${c.submittedByName}`}>
    {c.conflicts && c.conflicts.length > 0 && <Notice tone="warn" title="Worth a second look">{c.conflicts.map((x) => <p key={x}>{x}</p>)}</Notice>}
    <List>{(c.results ?? []).map((r) => <Row key={r.name} title={r.name} sub={r.before == null ? 'First count' : `Was ${r.before}`} right={<span className="tabular-nums">{r.after} {plural(r.unit, r.after)}</span>} />)}</List>
  </Page>
}
