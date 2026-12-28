import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { scheduleText } from '../../shared/closing'
import { HIGHLIGHTS, type ChecklistTemplate, type Highlight, type TemplateItem } from '../../shared/types'
import { toast } from '../lib/data'
import { newId } from '../lib/format'
import { Badge, Button, cx, DayPicker, Field, Empty, IconButton, Notice, SelectField, Sheet, TextField } from './ui'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const TINT: Record<Highlight, string> = { red: 'border-bad bg-bad/15', yellow: 'border-warn bg-warn/15', green: 'border-ok bg-ok/15', blue: 'border-accent-2 bg-accent-2/15' }
const DOT: Record<Highlight, string> = { red: 'bg-bad', yellow: 'bg-warn', green: 'bg-ok', blue: 'bg-accent-2' }
/** Row styling for a highlighted task, shared by the editor and the closer's list. */
export const highlightClass = (h: Highlight | null | undefined) => h && cx('border-l-4', TINT[h])
type Content = Pick<ChecklistTemplate, 'categories' | 'items'>
function swap<T>(list: T[], a: number, b: number): T[] { const n = [...list];[n[a], n[b]] = [n[b], n[a]]; return n }

/** Shared by the closing and training templates. Every change saves at once and only affects future checklists. */
export function TemplateEditor({ template: t, onChange, days }: { template: ChecklistTemplate; onChange: (c: Content) => void; days?: boolean }) {
  const [edit, setEdit] = useState<TemplateItem | null>(null)
  const [cat, setCat] = useState<{ id: string | null; name: string } | null>(null)
  const [archived, setArchived] = useState(false)
  const cats = t.categories
  const saveItem = (i: TemplateItem) => { onChange({ categories: cats, items: t.items.some((x) => x.id === i.id) ? t.items.map((x) => (x.id === i.id ? i : x)) : [...t.items, i] }); setEdit(null) }
  const setActive = (i: TemplateItem, active: boolean) => {
    const before = { categories: t.categories, items: t.items }
    onChange({ categories: cats, items: t.items.map((x) => (x.id === i.id ? { ...x, active } : x)) }); setEdit(null)
    toast(active ? 'Restored' : 'Archived', 'ok', () => onChange(before))
  }
  const hidden = t.items.filter((i) => !i.active)
  return (
    <div className="space-y-4">
      {!cats.length && <Empty title="Start with a category">For example: Espresso bar, Front of house, Before you leave.</Empty>}
      {cats.map((c, ci) => {
        const items = t.items.filter((i) => i.categoryId === c.id && i.active)
        return <section key={c.id} className="rounded-2xl border border-line bg-card">
          <div className="flex items-center border-b border-line/70 pl-4"><h2 className="min-w-0 flex-1 py-2 text-[15px] font-semibold tracking-wide break-words uppercase">{c.name}</h2>
            <IconButton label={`Move ${c.name} up`} icon={ArrowUp} disabled={!ci} onClick={() => onChange({ items: t.items, categories: swap(cats, ci, ci - 1) })} /><IconButton label={`Move ${c.name} down`} icon={ArrowDown} disabled={ci === cats.length - 1} onClick={() => onChange({ items: t.items, categories: swap(cats, ci, ci + 1) })} />
            <Button variant="ghost" onClick={() => setCat({ id: c.id, name: c.name })}>Edit</Button></div>
          <ul className="divide-y divide-line/70">{items.map((i, n) => {
            const at = (x: TemplateItem) => t.items.findIndex((y) => y.id === x.id)
            return <li key={i.id} className={cx('flex items-center pl-4', highlightClass(i.highlight))}><button type="button" onClick={() => setEdit(i)} className="min-h-14 min-w-0 flex-1 py-2 text-left"><span className="block break-words">{i.title}{i.highlight && <span className="sr-only"> (highlighted {i.highlight})</span>}</span>{(i.instructions || scheduleText(i)) && <span className="block text-sm break-words text-muted">{[scheduleText(i), i.instructions].filter(Boolean).join(' · ')}</span>}</button>
              <IconButton label={`Move ${i.title} up`} icon={ArrowUp} disabled={!n} onClick={() => onChange({ categories: cats, items: swap(t.items, at(i), at(items[n - 1])) })} /><IconButton label={`Move ${i.title} down`} icon={ArrowDown} disabled={n === items.length - 1} onClick={() => onChange({ categories: cats, items: swap(t.items, at(i), at(items[n + 1])) })} /></li>
          })}</ul>
          <div className="p-2"><Button variant="ghost" icon={Plus} onClick={() => setEdit({ id: newId(), categoryId: c.id, title: '', instructions: '', days: [], active: true })}>Add task</Button></div>
        </section>
      })}
      <Button icon={Plus} variant="outline" className="w-full" onClick={() => setCat({ id: null, name: '' })}>Add category</Button>
      {hidden.length > 0 && <Button variant="ghost" onClick={() => setArchived(!archived)}>{archived ? 'Hide' : 'Show'} archived tasks ({hidden.length})</Button>}
      {archived && <ul className="divide-y divide-line/70 rounded-2xl border border-line">{hidden.map((i) => <li key={i.id} className="flex items-center gap-3 px-4 py-1"><span className="flex-1 text-muted">{i.title}</span><Button variant="ghost" onClick={() => setActive(i, true)}>Restore</Button></li>)}</ul>}
      {edit && <ItemForm item={edit} isNew={!t.items.some((x) => x.id === edit.id)} categories={cats} days={days} onSave={saveItem} onArchive={() => setActive(edit, false)} onClose={() => setEdit(null)} />}
      {cat && <Sheet title={cat.id ? 'Edit category' : 'New category'} onClose={() => setCat(null)}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const name = cat.name.trim(); if (!name) return; onChange({ items: t.items, categories: cat.id ? cats.map((x) => (x.id === cat.id ? { ...x, name } : x)) : [...cats, { id: newId(), name }] }); setCat(null) }}>
        <TextField label="Name" value={cat.name} onChange={(name) => setCat({ ...cat, name })} maxLength={80} autoFocus /><Button type="submit" variant="primary" big disabled={!cat.name.trim()}>Save</Button>
        {cat.id && (t.items.some((i) => i.categoryId === cat.id && i.active) ? <Notice>Move or archive its tasks before removing this category.</Notice>
          : <Button variant="danger" className="w-full" onClick={() => { const rest = cats.filter((x) => x.id !== cat.id); onChange({ categories: rest, items: t.items.map((i) => (i.categoryId === cat.id && rest[0] ? { ...i, categoryId: rest[0].id } : i)) }); setCat(null) }}>Remove category</Button>)}</form></Sheet>}
    </div>
  )
}
function ItemForm({ item, isNew, categories, days, onSave, onArchive, onClose }: { item: TemplateItem; isNew: boolean; categories: { id: string; name: string }[]; days?: boolean; onSave: (i: TemplateItem) => void; onArchive: () => void; onClose: () => void }) {
  const [i, set] = useState(item)
  return <Sheet title={isNew ? 'New task' : 'Edit task'} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (i.title.trim()) onSave({ ...i, title: i.title.trim() }) }}>
    <TextField label="Task" value={i.title} onChange={(title) => set({ ...i, title })} maxLength={200} autoFocus={isNew} />
    <TextField label="Instructions (optional)" value={i.instructions} onChange={(instructions) => set({ ...i, instructions })} multiline maxLength={1000} hint="Never write alarm codes or passwords here." />
    <SelectField label="Category" value={i.categoryId} onChange={(categoryId) => set({ ...i, categoryId })} options={categories.map((c) => ({ value: c.id, label: c.name }))} />
    {days && <><DayPicker label="Only on certain days" value={i.days} onChange={(d) => set({ ...i, days: d })} />{!i.days.length && <Badge>Every day</Badge>}
      <Field label="Only in certain months"><div className="grid grid-cols-6 gap-1.5">{MONTHS.map((m, n) => { const on = !!i.months?.includes(n + 1); return <button key={m} type="button" aria-pressed={on} onClick={() => set({ ...i, months: on ? i.months!.filter((x) => x !== n + 1) : [...(i.months ?? []), n + 1].sort((a, b) => a - b) })} className={cx('min-h-11 rounded-lg border text-xs', on ? 'border-accent bg-accent/15 text-accent' : 'border-line text-muted')}>{m}</button> })}</div></Field>
      {!i.months?.length && <Badge>All year</Badge>}
      <Field label="Highlight for closers"><div role="radiogroup" aria-label="Highlight for closers" className="grid grid-cols-5 gap-1.5">{([null, ...HIGHLIGHTS] as const).map((h) => <button key={h ?? 'none'} type="button" role="radio" aria-checked={(i.highlight ?? null) === h} onClick={() => set({ ...i, highlight: h })} className={cx('flex min-h-14 flex-col items-center justify-center gap-1.5 rounded-lg border text-xs capitalize', (i.highlight ?? null) === h ? 'border-accent bg-accent/15 text-accent' : 'border-line text-muted')}><span aria-hidden className={cx('size-4 rounded-full', h ? DOT[h] : 'border border-muted')} />{h ?? 'None'}</button>)}</div></Field></>}
    <Button type="submit" variant="primary" big disabled={!i.title.trim()}>Save task</Button>
    {!isNew && <Button variant="danger" className="w-full" onClick={onArchive}>Archive task</Button>}
  </form></Sheet>
}
