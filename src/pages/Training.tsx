import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Plus } from 'lucide-react'
import { collection, doc, increment, orderBy, query, serverTimestamp } from 'firebase/firestore'
import { addDoc, setDoc, updateDoc } from '../lib/write'
import { formatDate } from '../../shared/dates'
import { TRAINING_LEVELS, type ChecklistTemplate, type StaffUser, type TrainingProgress, type TrainingRecord } from '../../shared/types'
import { db } from '../lib/firebase'
import { save, toast, useDocument, useQuery, type WithId } from '../lib/data'
import { useMe, useShop } from '../lib/context'
import { dayLabel } from '../lib/format'
import { TemplateEditor } from '../components/TemplateEditor'
import { AutoText, Badge, Button, Card, Chips, cx, DemoBadge, Empty, LinkButton, List, Notice, Page, Progress, Row, Section, SelectField, Sheet, Status, TextField, Toggle } from '../components/ui'

/** Each level is worth a third, so partial progress shows. */
export function trainingPercent(r: TrainingRecord, categoryId?: string): number {
  const items = r.items.filter((i) => !categoryId || i.categoryId === categoryId)
  return items.length ? Math.round((items.reduce((n, i) => n + (r.progress[i.id]?.level ?? 0), 0) / (items.length * 3)) * 100) : 0
}
export const useTraining = () => useQuery<TrainingRecord>('training', () => query(collection(db, 'trainingRecords'), orderBy('createdAt', 'desc')))

export function TrainingHome() {
  const s = useShop()
  const records = useTraining()
  const templates = useQuery<ChecklistTemplate>('training-templates', () => query(collection(db, 'trainingTemplates')))
  const [adding, setAdding] = useState(false), [show, setShow] = useState<TrainingRecord['status']>('active')
  const navigate = useNavigate()
  const rows = records.data.filter((r) => r.status === show)
  const newTemplate = () => { const ref = doc(collection(db, 'trainingTemplates')); save(setDoc(ref, { name: 'New training checklist', version: 1, categories: [], items: [], demo: false, updatedAt: serverTimestamp() })); void navigate(`/operations/training/templates/${ref.id}`) }
  return (
    <Page title="Employee training" back="/operations" sub="Only managers can see training records." actions={<Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>New trainee</Button>}>
      <Chips label="Show" value={show} onChange={setShow} options={[{ value: 'active', label: 'In training' }, { value: 'completed', label: 'Completed' }, { value: 'archived', label: 'Archived' }]} />
      <Status of={{ ...records, data: rows }} empty={<Empty title={show === 'active' ? 'Nobody is in training' : 'Nothing here'} />}>
        <List>{rows.map((r) => <Row key={r.id} to={`/operations/training/${r.id}`} title={r.employeeName} sub={`${r.templateName} · started ${formatDate(r.startDate)}${r.nextDate ? ` · next ${dayLabel(r.nextDate, s.today)}` : ''}`} right={<Badge tone={trainingPercent(r) === 100 ? 'ok' : 'info'}>{trainingPercent(r)}%</Badge>} />)}</List>
      </Status>
      <Section title="Training checklists" action={<Button icon={Plus} onClick={newTemplate}>New checklist</Button>}><div className="-mx-4 -my-3 divide-y divide-line/70">{templates.data.map((t) => <Row key={t.id} to={`/operations/training/templates/${t.id}`} title={<>{t.name} {t.demo && <DemoBadge />}</>} sub={`${t.items.filter((i) => i.active).length} tasks`} />)}{!templates.data.length && !templates.loading && <p className="px-4 py-3 text-muted">Create a checklist before adding a trainee.</p>}</div></Section>
      {adding && <NewTrainee templates={templates.data} onClose={() => setAdding(false)} />}
    </Page>
  )
}
function NewTrainee({ templates, onClose }: { templates: WithId<ChecklistTemplate>[]; onClose: () => void }) {
  const me = useMe()
  const s = useShop()
  const navigate = useNavigate()
  const staff = useQuery<StaffUser>('staff', () => query(collection(db, 'users')))
  const [name, setName] = useState(''), [trainer, setTrainer] = useState(me.name), [start, setStart] = useState(s.today), [tid, setTid] = useState('')
  // Templates can arrive after this form opens, so the default is derived, not stored.
  const t = templates.find((x) => x.id === tid) ?? templates[0]
  if (!templates.length) return <Sheet title="New trainee" onClose={onClose}><Notice>Create a training checklist first.</Notice></Sheet>
  const add = () => {
    const items = t!.items.filter((i) => i.active).map(({ id, categoryId, title, instructions }) => ({ id, categoryId, title, instructions }))
    const write = addDoc(collection(db, 'trainingRecords'), { employeeName: name.trim(), startDate: start, trainer: trainer.trim(), templateName: t!.name, categories: t!.categories, items, progress: {}, notes: '', practiceAreas: '', nextDate: null, nextNote: '', status: 'active', completedAt: null, createdAt: serverTimestamp(), demo: t!.demo })
    save(write); onClose(); void write.then((r) => navigate(`/operations/training/${r.id}`), () => undefined)
  }
  return <Sheet title="New trainee" onClose={onClose}>
    <TextField label="Employee name" value={name} onChange={setName} list="staff" maxLength={80} /><datalist id="staff">{staff.data.map((u) => <option key={u.id} value={u.name} />)}</datalist>
    <SelectField label="Training checklist" value={t.id} onChange={setTid} options={templates.map((x) => ({ value: x.id, label: x.name }))} />
    <div className="grid grid-cols-2 gap-3"><TextField label="Start date" type="date" value={start} onChange={setStart} /><TextField label="Trainer" value={trainer} onChange={setTrainer} maxLength={80} /></div>
    <Button variant="primary" big disabled={!name.trim() || !t || !start} onClick={add}>Start training</Button>
  </Sheet>
}

const EMPTY: TrainingProgress = { level: 0, verifiedOn: null, verifiedBy: '', note: '', needsPractice: false }
export function TrainingPage() {
  const { id = '' } = useParams()
  const me = useMe()
  const s = useShop()
  const rec = useDocument<TrainingRecord>(`trainingRecords/${id}`)
  const [item, setItem] = useState<string | null>(null)
  const r = rec.data
  if (!r) return <Page title="Training" back="/operations/training"><Status of={rec} empty={<Empty title="Record not found" />}>{null}</Status></Page>
  const up = (f: Record<string, unknown>) => save(updateDoc(doc(db, 'trainingRecords', id), f))
  const locked = r.status !== 'active'
  const get = (i: string) => r.progress[i] ?? EMPTY
  const put = (i: string, f: Partial<TrainingProgress>) => up({ [`progress.${i}`]: { ...get(i), ...f } })
  const level = (i: string, n: number) => put(i, { level: n, ...(n === 3 ? { verifiedOn: get(i).verifiedOn ?? s.today, verifiedBy: get(i).verifiedBy || me.name } : { verifiedOn: null, verifiedBy: '' }) })
  const cur = r.items.find((i) => i.id === item), pct = trainingPercent(r), practice = r.items.filter((i) => get(i.id).needsPractice)
  return (
    <Page title={r.employeeName} back="/operations/training" sub={`${r.templateName} · started ${formatDate(r.startDate)}`} actions={r.demo && <DemoBadge />}>
      {locked && <Notice tone="ok" title={r.status === 'completed' ? 'Training completed' : 'Archived'} action={<Button onClick={() => up({ status: 'active', completedAt: null })}>Reopen</Button>}>This record is kept as it was, whatever happens to the checklist later.</Notice>}
      <Card><div className="mb-2 flex justify-between"><span>Overall progress</span><span className="tabular-nums">{pct}%</span></div><Progress value={pct} label="Overall progress" /></Card>
      {practice.length > 0 && <Notice tone="warn" title="Needs more practice">{practice.map((i) => i.title).join(', ')}</Notice>}
      {r.categories.map((c) => { const items = r.items.filter((i) => i.categoryId === c.id); return items.length > 0 && <Section key={c.id} title={`${c.name} · ${trainingPercent(r, c.id)}%`}><div className="-mx-4 -my-3 divide-y divide-line/70">{items.map((i) => { const p = get(i.id); return <Row key={i.id} onClick={() => setItem(i.id)} title={i.title} sub={<><span className={cx(p.level === 3 ? 'text-ok' : p.level > 0 && 'text-accent')}>{TRAINING_LEVELS[p.level]}</span>{p.verifiedOn && ` · ${formatDate(p.verifiedOn)}`}{p.note && ` · ${p.note}`}</>} /> })}</div></Section> })}
      <Section title="Next session"><div className="space-y-3"><TextField label="Date" type="date" disabled={locked} value={r.nextDate ?? ''} onChange={(v) => up({ nextDate: v || null })} hint="You will get a reminder that morning." /><AutoText label="Plan" multiline={false} disabled={locked} value={r.nextNote} onSave={(nextNote) => up({ nextNote })} /></div></Section>
      <Section title="Notes"><div className="space-y-3"><AutoText label="Trainer" multiline={false} disabled={locked} value={r.trainer} onSave={(trainer) => up({ trainer })} /><AutoText label="Areas needing practice" disabled={locked} value={r.practiceAreas} onSave={(practiceAreas) => up({ practiceAreas })} /><AutoText label="General notes" disabled={locked} value={r.notes} onSave={(notes) => up({ notes })} /></div></Section>
      {!locked && <div className="flex gap-3"><Button variant="primary" className="flex-1" onClick={() => { up({ status: 'completed', completedAt: serverTimestamp(), nextDate: null }); toast('Training completed') }}>Complete training</Button><Button className="flex-1" onClick={() => up({ status: 'archived', nextDate: null })}>Archive</Button></div>}
      {cur && <Sheet title={cur.title} onClose={() => setItem(null)}>
        {cur.instructions && <p className="text-muted">{cur.instructions}</p>}
        <div role="radiogroup" aria-label="Progress" className="space-y-2">{TRAINING_LEVELS.map((l, n) => <button key={l} type="button" role="radio" aria-checked={get(cur.id).level === n} disabled={locked} onClick={() => level(cur.id, n)} className={cx('min-h-13 w-full rounded-xl border px-4 text-left', get(cur.id).level === n ? 'border-accent bg-accent/15 text-accent' : 'border-line')}>{l}</button>)}</div>
        {get(cur.id).level === 3 && <div className="grid grid-cols-2 gap-3"><TextField label="Verified on" type="date" disabled={locked} value={get(cur.id).verifiedOn ?? ''} onChange={(v) => put(cur.id, { verifiedOn: v || null })} /><AutoText label="Verified by" multiline={false} disabled={locked} value={get(cur.id).verifiedBy} onSave={(verifiedBy) => put(cur.id, { verifiedBy })} /></div>}
        <Toggle label="Needs more practice" disabled={locked} checked={get(cur.id).needsPractice} onChange={(needsPractice) => put(cur.id, { needsPractice })} />
        <AutoText label="Notes" disabled={locked} value={get(cur.id).note} onSave={(note) => put(cur.id, { note })} />
        <Button variant="primary" big onClick={() => setItem(null)}>Done</Button>
      </Sheet>}
    </Page>
  )
}
export function TrainingTemplate() {
  const { id = '' } = useParams()
  const t = useDocument<ChecklistTemplate>(`trainingTemplates/${id}`)
  const up = (f: Partial<ChecklistTemplate>) => save(updateDoc(doc(db, 'trainingTemplates', id), { ...f, demo: false, version: increment(1), updatedAt: serverTimestamp() }))
  return <Page title="Training checklist" back="/operations/training" sub="Changes only affect trainees you add later."><Status of={t} empty={<Empty title="Checklist not found" action={<LinkButton to="/operations/training">Back</LinkButton>} />}>{t.data && <>{t.data.demo && <Notice tone="warn">This is a sample. Editing it makes it yours.</Notice>}<AutoText label="Name" multiline={false} value={t.data.name} onSave={(name) => up({ name })} /><TemplateEditor template={t.data} onChange={up} /></>}</Status></Page>
}
