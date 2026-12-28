import { useState } from 'react'
import { collection, doc, serverTimestamp } from 'firebase/firestore'
import { addDoc, updateDoc } from '../lib/write'
import { quickDue } from '../../shared/tasks'
import type { Product, Task } from '../../shared/types'
import { db } from '../lib/firebase'
import { save, toast, toasts, useQuery } from '../lib/data'
import { createStore } from '../lib/store'
import { useMe, useShop } from '../lib/context'
import { createTask } from '../lib/tasks'
import { Button, Chips, Sheet, TextField, cx } from '../components/ui'
import { TaskForm } from '../pages/Tasks'

/** Sheets that open over any page, so capturing a thought never loses the user's place. */
type Overlay = { type: 'task'; preset?: Partial<Task>; onCreated?: (id: string) => void } | { type: 'report' } | null
const overlay = createStore<Overlay>(null)
export const openQuickTask = (preset?: Partial<Task>, onCreated?: (id: string) => void) => overlay.set({ type: 'task', preset, onCreated })
export const openReport = () => overlay.set({ type: 'report' })

export function Overlays() {
  const o = overlay.use()
  const list = toasts.use()
  const close = () => overlay.set(null)
  return <>
    {o?.type === 'task' && <QuickTask preset={o.preset} onCreated={o.onCreated} onClose={close} />}
    {o?.type === 'report' && <ReportSheet onClose={close} />}
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 px-4 md:bottom-6">
      {list.map((t) => (
        <div key={t.id} role={t.tone === 'bad' ? 'alert' : 'status'} className={cx('pointer-events-auto flex max-w-md items-center gap-3 rounded-xl border bg-panel px-4 py-3 text-[15px] shadow-lift', t.tone === 'bad' ? 'border-bad/60' : 'border-accent/40')}>
          <span>{t.text}</span>
          {([['Undo', t.undo], ['Open', t.open]] as const).map(([label, act]) => act && <button key={label} type="button" className="-my-2 min-h-11 px-2 font-medium text-accent" onClick={() => { act(); toasts.set((l) => l.filter((x) => x.id !== t.id)) }}>{label}</button>)}
        </div>))}
    </div>
  </>
}

function QuickTask({ preset, onCreated, onClose }: { preset?: Partial<Task>; onCreated?: (id: string) => void; onClose: () => void }) {
  const me = useMe()
  const { today } = useShop()
  const [title, setTitle] = useState(preset?.title ?? '')
  const [when, setWhen] = useState<'today' | 'tomorrow' | 'week' | 'someday' | null>(null)
  const [more, setMore] = useState(false)
  const start = { ...preset, title: title.trim(), due: when ? quickDue(when, today) : null, someday: when === 'someday' }
  const create = (t: Partial<Task> & { title: string }) => {
    const id = createTask(me.id, t) // On its own line: `onCreated?.(createTask())` would skip saving when there is no callback.
    onCreated?.(id)
    onClose()
  }
  if (more) return <Sheet title="New task" onClose={onClose}><TaskForm initial={start} onSave={create} /></Sheet>
  return (
    <Sheet title="New task" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (title.trim()) create(start) }}>
        <TextField label="What needs doing?" value={title} onChange={setTitle} autoFocus maxLength={200} autoComplete="off" />
        <Chips label="When" value={when} onChange={(v) => setWhen(v === when ? null : v)} options={[{ value: 'today', label: 'Today' }, { value: 'tomorrow', label: 'Tomorrow' }, { value: 'week', label: 'This week' }, { value: 'someday', label: 'Someday' }]} />
        <Button type="submit" variant="primary" big disabled={!title.trim()}>Save task</Button>
        <Button variant="ghost" className="w-full" onClick={() => setMore(true)}>Add details</Button>
      </form>
    </Sheet>
  )
}

function ReportSheet({ onClose }: { onClose: () => void }) {
  const me = useMe()
  const products = useQuery<Product>('report-products', () => collection(db, 'products'))
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState<{ id: string | null; name: string; supplierId: string | null } | null>(null)
  const [level, setLevel] = useState<'low' | 'out' | null>(null)
  const [estimate, setEstimate] = useState('')
  const [notes, setNotes] = useState('')
  const q = search.trim().toLowerCase()
  const matches = products.data.filter((p) => p.active && (!q || p.name.toLowerCase().includes(q))).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 30)

  if (!picked) return (
    <Sheet title="What is running low?" onClose={onClose}>
      <TextField label="Search products" value={search} onChange={setSearch} type="search" autoComplete="off" maxLength={120} />
      <ul className="max-h-[45dvh] divide-y divide-line/70 overflow-y-auto rounded-xl border border-line">
        {matches.map((p) => <li key={p.id}><button type="button" className="min-h-13 w-full px-4 py-3 text-left hover:bg-white/5" onClick={() => setPicked({ id: p.id, name: p.name, supplierId: p.supplierId })}>{p.name}</button></li>)}
        {!matches.length && <li className="px-4 py-3 text-sm text-muted">{products.loading ? 'Loading products…' : 'No product matches.'}</li>}
      </ul>
      {search.trim() && <Button variant="outline" className="w-full" onClick={() => setPicked({ id: null, name: search.trim(), supplierId: null })}>Not listed? Report “{search.trim()}”</Button>}
    </Sheet>
  )
  const submit = () => {
    save(addDoc(collection(db, 'lowStockReports'), { productId: picked.id, productName: picked.name, supplierId: picked.supplierId, level, estimate: estimate.trim(), notes: notes.trim(), byUid: me.id, byName: me.name, createdAt: serverTimestamp(), status: 'open' }), 'Your report was not sent.')
    toast(navigator.onLine ? 'Report sent. Thank you!' : 'Report saved. It will send when you are back online.')
    onClose()
  }
  return (
    <Sheet title={picked.name} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="How low is it?">
        {([['low', 'Low stock', 'border-warn text-warn bg-warn/10'], ['out', 'Out of stock', 'border-bad text-bad bg-bad/10']] as const).map(([v, l, on]) => (
          <button key={v} type="button" role="radio" aria-checked={level === v} onClick={() => setLevel(v)} className={cx('min-h-16 rounded-xl border text-base font-medium', level === v ? on : 'border-line')}>{l}</button>))}
      </div>
      <TextField label="About how much is left? (optional)" value={estimate} onChange={setEstimate} maxLength={60} placeholder="For example: half a box" />
      <TextField label="Notes (optional)" value={notes} onChange={setNotes} multiline maxLength={1000} />
      <Button variant="primary" big disabled={!level} onClick={submit}>Send report</Button>
      <Button variant="ghost" className="w-full" onClick={() => setPicked(null)}>Choose a different product</Button>
    </Sheet>
  )
}
export const setReport = (id: string, fields: Record<string, unknown>, by: string) => save(updateDoc(doc(db, 'lowStockReports', id), { ...fields, handledByName: by, handledAt: serverTimestamp() }))
