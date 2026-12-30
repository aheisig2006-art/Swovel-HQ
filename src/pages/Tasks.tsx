import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Check, Plus, Repeat, RotateCcw } from 'lucide-react'
import { collection, doc, limit, orderBy, query, where } from 'firebase/firestore'
import { deleteDoc, setDoc, updateDoc } from '../lib/write'
import { localTime } from '../../shared/dates'
import { quickDue, taskGroup } from '../../shared/tasks'
import { TASK_CATEGORIES, type Recurrence, type StaffUser, type Task } from '../../shared/types'
import { db } from '../lib/firebase'
import { save, toast, useQuery, type WithId } from '../lib/data'
import { useMe, useShop } from '../lib/context'
import { dayLabel, stamp } from '../lib/format'
import { completeTask, reminderFields } from '../lib/tasks'
import { openQuickTask } from '../app/overlays'
import { Badge, Button, Chips, Confirm, cx, Empty, Loading, Notice, Page, Section, SelectField, Sheet, TextField, Toggle } from '../components/ui'

type T = WithId<Task>

/** Open tasks: the manager's own plus any another manager chose to share. */
export function useOpenTasks() {
  const me = useMe()
  const mine = useQuery<Task>(`tasks/${me.id}`, () => query(collection(db, 'tasks'), where('ownerUid', '==', me.id), where('status', '==', 'open')))
  const shared = useQuery<Task>(`shared/${me.id}`, () => query(collection(db, 'tasks'), where('sharedWith', 'array-contains', me.id)))
  const data = useMemo(() => [...mine.data, ...shared.data.filter((t) => t.status === 'open')].sort((a, b) =>
    (a.due ?? '9999').localeCompare(b.due ?? '9999') || Number(b.priority === 'high') - Number(a.priority === 'high') || (a.createdAt?.toMillis() ?? 0) - (b.createdAt?.toMillis() ?? 0)), [mine.data, shared.data])
  return { data, loading: mine.loading, error: mine.error }
}

export function TaskRow({ task }: { task: T }) {
  const { today, shop } = useShop()
  const late = !!task.due && task.due < today
  return (
    <div className="flex items-center">
      <button type="button" aria-label={`Complete ${task.title}`} onClick={() => completeTask(task, today, shop.timezone)} className="group flex size-14 shrink-0 items-center justify-center">
        <span className={cx('flex size-7 items-center justify-center rounded-full border-2 text-transparent transition-colors group-hover:text-accent', task.priority === 'high' ? 'border-warn' : 'border-accent-2')}><Check size={16} aria-hidden /></span>
      </button>
      <Link to={`/tasks/${task.id}`} className="flex min-h-14 min-w-0 flex-1 items-center gap-2 py-2 pr-4">
        <span className="min-w-0 flex-1"><span className="block break-words">{task.title}</span>
          {(task.category || task.due || task.recurrence) && <span className="mt-0.5 flex items-center gap-1.5 text-sm text-muted">{task.recurrence && <Repeat size={13} aria-label="Repeats" />}{[task.category, task.due && !late && dayLabel(task.due, today)].filter(Boolean).join(' · ')}</span>}</span>
        {late && <Badge tone="bad">{dayLabel(task.due!, today)}</Badge>}
        {task.priority === 'high' && !late && <Badge tone="warn">Priority</Badge>}
      </Link>
    </div>
  )
}

export function Tasks() {
  const { id } = useParams()
  const navigate = useNavigate()
  const me = useMe()
  const { today, shop } = useShop()
  const open = useOpenTasks()
  const [showDone, setShowDone] = useState(false)
  const done = useQuery<Task>(showDone ? `done/${me.id}` : null, () => query(collection(db, 'tasks'), where('ownerUid', '==', me.id), orderBy('completedAt', 'desc'), limit(50)))
  const groups = { overdue: [] as T[], today: [] as T[], upcoming: [] as T[], unscheduled: [] as T[] }
  for (const t of open.data) groups[taskGroup(t, today)].push(t)
  const editing = id ? open.data.find((t) => t.id === id) : undefined
  const close = () => void navigate('/tasks')

  return (
    <Page title="My tasks" back="/" sub="Private to you unless you share one." actions={<Button variant="primary" icon={Plus} onClick={() => openQuickTask()}>New task</Button>}>
      {open.error && <Notice tone="bad">{open.error}</Notice>}
      {open.loading ? <Loading /> : !open.data.length ? <Empty title="Nothing on your list">Capture anything on your mind. A title is enough.</Empty> : <>
        {([['overdue', 'Overdue', 'bad'], ['today', 'Today', 'info'], ['upcoming', 'Upcoming', 'mute'], ['unscheduled', 'No date', 'mute']] as const).map(([k, label, tone]) => groups[k].length > 0 && (
          <Section key={k} title={label} count={groups[k].length} tone={tone}><div className="-mx-4 -my-3 divide-y divide-line/70">{groups[k].map((t) => <TaskRow key={t.id} task={t} />)}</div></Section>))}
      </>}
      {!showDone ? <Button variant="ghost" onClick={() => setShowDone(true)}>Show completed tasks</Button> : (
        <Section title="Completed">{done.loading ? <Loading /> : <ul className="-my-3 divide-y divide-line/70">{done.data.filter((t) => t.status !== 'open').map((t) => (
          <li key={t.id} className="flex min-h-14 items-center gap-3 py-2"><span className="min-w-0 flex-1"><span className="text-muted line-through">{t.title}</span><span className="block text-sm text-muted">{t.status === 'archived' ? 'Archived' : stamp(t.completedAt, shop.timezone)}</span></span>
            <Button variant="ghost" icon={RotateCcw} onClick={() => save(updateDoc(doc(db, 'tasks', t.id), { status: 'open', completedAt: null }))}>Reopen</Button></li>))}</ul>}</Section>)}
      {editing && <Sheet title="Edit task" onClose={close}><TaskForm initial={editing} existing={editing} onSave={(t) => { save(updateDoc(doc(db, 'tasks', editing.id), t)); toast('Saved'); close() }} onDone={close} /></Sheet>}
      {id && !editing && !open.loading && <Notice action={<Button onClick={close}>OK</Button>}>That task is already completed or no longer available.</Notice>}
    </Page>
  )
}

const REPEAT: { value: string; label: string }[] = [{ value: 'none', label: 'Does not repeat' }, { value: 'day', label: 'Every day' }, { value: 'week', label: 'Every week' }, { value: 'month', label: 'Every month' }, { value: 'custom', label: 'Custom…' }]
export function TaskForm({ initial, existing, onSave, onDone }: { initial: Partial<Task>; existing?: T; onSave: (t: Partial<Task> & { title: string }) => void; onDone?: () => void }) {
  const me = useMe()
  const { today, shop, prefs } = useShop()
  const staff = useQuery<StaffUser>('managers', () => query(collection(db, 'users'), where('role', '==', 'manager')))
  const [t, set] = useState({ title: '', description: '', notes: '', due: null as string | null, someday: false, priority: 'normal' as Task['priority'], category: '', recurrence: null as Recurrence | null, sharedWith: [] as string[], ...initial })
  const [time, setTime] = useState(initial.remindAt ? localTime(initial.remindAt.toMillis(), shop.timezone) : '')
  const [custom, setCustom] = useState(!!initial.recurrence && initial.recurrence.interval > 1)
  const [newCat, setNewCat] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  const mine = !existing || existing.ownerUid === me.id
  const up = (p: Partial<typeof t>) => set((x) => ({ ...x, ...p }))
  const cats = [...new Set([...TASK_CATEGORIES, ...prefs.taskCategories, ...(t.category ? [t.category] : [])])]
  const submit = () => {
    const category = newCat?.trim() || t.category
    if (newCat?.trim() && !cats.includes(category)) save(setDoc(doc(db, 'userPrefs', me.id), { taskCategories: [...prefs.taskCategories, category] }, { merge: true }))
    const due = t.recurrence && !t.due ? today : t.due
    const recurrence = t.recurrence ? { ...t.recurrence, ...(t.recurrence.every === 'month' && { anchorDay: Number(due!.slice(8)) }) } : null
    onSave({ title: t.title.trim(), description: t.description, notes: t.notes, due, someday: !due && t.someday, priority: t.priority, category, recurrence, sharedWith: t.sharedWith, ...reminderFields(due, time, shop.timezone) })
  }
  const others = staff.data.filter((s) => s.active && s.id !== me.id)
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (t.title.trim()) submit() }}>
      <TextField label="Task" value={t.title} onChange={(title) => up({ title })} maxLength={200} />
      <Chips label="When" value={null as string | null} onChange={(v) => up({ due: quickDue(v as 'today', today), someday: v === 'someday' })} options={[{ value: 'today', label: 'Today' }, { value: 'tomorrow', label: 'Tomorrow' }, { value: 'week', label: 'This week' }, { value: 'someday', label: 'Someday' }]} />
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Due date" type="date" value={t.due ?? ''} onChange={(v) => up({ due: v || null, someday: false })} />
        <TextField label="Remind me at" type="time" value={time} onChange={(v) => { setTime(v); if (v && !t.due) up({ due: today }) }} />
      </div>
      <SelectField label="Repeat" value={custom ? 'custom' : (t.recurrence?.every ?? 'none')} onChange={(v) => { setCustom(v === 'custom'); up({ recurrence: v === 'none' ? null : v === 'custom' ? { every: 'week', interval: 2 } : { every: v as 'day', interval: 1 } }) }} options={REPEAT} />
      {custom && t.recurrence && <div className="grid grid-cols-2 gap-3">
        <TextField label="Every" type="number" min={1} max={365} value={String(t.recurrence.interval)} onChange={(v) => up({ recurrence: { ...t.recurrence!, interval: Math.max(1, Math.min(365, Number(v) || 1)) } })} />
        <SelectField label="Unit" value={t.recurrence.every} onChange={(every) => up({ recurrence: { ...t.recurrence!, every } })} options={[{ value: 'day', label: 'days' }, { value: 'week', label: 'weeks' }, { value: 'month', label: 'months' }]} />
      </div>}
      {newCat == null ? <SelectField label="Category" value={t.category} onChange={(v) => (v === '+' ? setNewCat('') : up({ category: v }))} options={[{ value: '', label: 'None' }, ...cats.map((c) => ({ value: c, label: c })), { value: '+', label: 'Add a category…' }]} />
        : <TextField label="New category" value={newCat} onChange={setNewCat} maxLength={40} autoFocus />}
      <Toggle label="High priority" checked={t.priority === 'high'} onChange={(v) => up({ priority: v ? 'high' : 'normal' })} />
      <TextField label="Description" value={t.description} onChange={(description) => up({ description })} multiline />
      <TextField label="Notes" value={t.notes} onChange={(notes) => up({ notes })} multiline hint="Never store alarm codes, passwords or card numbers here." />
      {mine && others.map((s) => <Toggle key={s.id} label={`Share with ${s.name}`} checked={t.sharedWith.includes(s.id)} onChange={(v) => up({ sharedWith: v ? [...t.sharedWith, s.id] : t.sharedWith.filter((x) => x !== s.id) })} />)}
      <Button type="submit" variant="primary" big disabled={!t.title.trim()}>Save</Button>
      {existing && mine && <div className="flex gap-3"><Button className="flex-1" onClick={() => { save(updateDoc(doc(db, 'tasks', existing.id), { status: 'archived' })); toast('Archived', 'ok', () => save(updateDoc(doc(db, 'tasks', existing.id), { status: 'open' }))); onDone?.() }}>Archive</Button><Button variant="danger" className="flex-1" onClick={() => setConfirm(true)}>Delete</Button></div>}
      {confirm && existing && <Confirm title="Delete this task?" confirm="Delete" onClose={() => setConfirm(false)} onConfirm={() => { save(deleteDoc(doc(db, 'tasks', existing.id))); onDone?.() }}>This cannot be undone. Archive it instead if you might want it later.</Confirm>}
    </form>
  )
}
