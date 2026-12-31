import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { ChevronLeft, ChevronRight, ClipboardCheck, ClipboardList, GraduationCap, MessageSquareText, Moon, Plus } from 'lucide-react'
import { collection, doc, increment, limit, orderBy, query, serverTimestamp, Timestamp, where } from 'firebase/firestore'
import { addDoc, setDoc, updateDoc } from '../lib/write'
import { closingDeadlineMs, closingSummary, isClosedDay } from '../../shared/closing'
import { addDays, addMonths, DAY_NAMES, formatDate, weekday } from '../../shared/dates'
import type { ChecklistTemplate, Closing, Instruction, InstructionAck, InstructionMode, ItemProgress, ShopSettings, StaffUser } from '../../shared/types'
import { db } from '../lib/firebase'
import { call, save, toast, useBusy, useDocument, useQuery, type WithId } from '../lib/data'
import { useMe, useShop } from '../lib/context'
import { clock, stamp } from '../lib/format'
import { openQuickTask } from '../app/overlays'
import { TemplateEditor } from '../components/TemplateEditor'
import { Badge, Button, Card, Chips, cx, DayPicker, Empty, IconButton, LinkButton, List, Notice, Page, Row, Section, SelectField, Sheet, Status, TextField, type Tone } from '../components/ui'

export type DayStatus = 'completed' | 'exceptions' | 'in_progress' | 'missing' | 'closed' | 'none'
export const DAY_STATUS: Record<DayStatus, { label: string; tone: Tone; dot: string }> = {
  completed: { label: 'Completed', tone: 'ok', dot: 'bg-ok' }, exceptions: { label: 'Completed with exceptions', tone: 'warn', dot: 'bg-warn' }, in_progress: { label: 'In progress', tone: 'info', dot: 'bg-accent' },
  missing: { label: 'Missing', tone: 'bad', dot: 'bg-bad' }, closed: { label: 'Closed for business', tone: 'mute', dot: 'bg-line' }, none: { label: 'No record', tone: 'mute', dot: '' },
}
export function dayStatus(date: string, c: Closing | undefined, shop: ShopSettings, now: number): DayStatus {
  if (c?.status === 'submitted') return c.unableCount ? 'exceptions' : 'completed'
  const deadline = closingDeadlineMs(date, shop), late = deadline != null && now > deadline && date >= (shop.alertsFrom ?? '9999')
  if (c) return late ? 'missing' : 'in_progress'
  return isClosedDay(date, shop) ? 'closed' : late ? 'missing' : 'none'
}

export function Operations() {
  const s = useShop()
  const tonight = useDocument<Closing>(`closings/${s.tonight}`)
  const c = tonight.data
  const st = DAY_STATUS[dayStatus(s.tonight, c ?? undefined, s.shop, s.now)]
  return (
    <Page title="Operations">
      <List><Row to={c ? `/operations/closing/${s.tonight}` : undefined} icon={Moon} title="Tonight's close" sub={c ? `${c.closerName}, started ${clock(c.startedAt, s.shop.timezone)}` : 'Not started yet'} right={<Badge tone={st.tone}>{c ? st.label : st.label === 'No record' ? 'Not started' : st.label}</Badge>} /></List>
      <List>
        <Row to="/operations/history" icon={ClipboardCheck} title="Closing history" />
        <Row to="/operations/instructions" icon={MessageSquareText} title="Notes for closers" />
        <Row to="/operations/template" icon={ClipboardList} title="Edit the closing checklist" />
        <Row to="/operations/training" icon={GraduationCap} title="Employee training" />
      </List>
      <LinkButton to="/close" className="w-full">I am closing tonight</LinkButton>
    </Page>
  )
}

export function ClosingHistory() {
  const s = useShop()
  const [month, setMonth] = useState(s.tonight.slice(0, 7)), [view, setView] = useState('calendar')
  const first = `${month}-01`, last = addDays(addMonths(first, 1), -1)
  const closings = useQuery<Closing>(`closings/${month}`, () => query(collection(db, 'closings'), where('date', '>=', first), where('date', '<=', last), orderBy('date', 'desc')))
  const by = new Map(closings.data.map((c) => [c.date, c]))
  const days = Array.from({ length: Number(last.slice(8)) }, (_, i) => addDays(first, i))
  const status = (d: string) => dayStatus(d, by.get(d), s.shop, s.now)
  const listed = days.filter((d) => d <= s.tonight && status(d) !== 'none').reverse()
  return (
    <Page title="Closing history" back="/operations">
      <Chips label="View" value={view} onChange={setView} options={[{ value: 'calendar', label: 'Calendar' }, { value: 'list', label: 'List' }]} />
      <div className="flex items-center justify-between"><IconButton label="Previous month" icon={ChevronLeft} onClick={() => setMonth(addMonths(first, -1).slice(0, 7))} /><h2 className="font-medium">{formatDate(first, { month: 'long', year: 'numeric' })}</h2><IconButton label="Next month" icon={ChevronRight} disabled={month >= s.tonight.slice(0, 7)} onClick={() => setMonth(addMonths(first, 1).slice(0, 7))} /></div>
      <Status of={closings}>
        {view === 'calendar' ? <>
          <div className="grid grid-cols-7 gap-1 text-center">{DAY_NAMES.map((d) => <span key={d} className="pb-1 text-xs text-muted" aria-hidden>{d[0]}</span>)}{Array.from({ length: weekday(first) }, (_, i) => <span key={`x${i}`} />)}
            {days.map((d) => { const st = status(d), info = DAY_STATUS[st], cell = <><span>{Number(d.slice(8))}</span><span className={cx('size-2 rounded-full', d <= s.tonight && info.dot)} aria-hidden /></>
              const cls = cx('flex min-h-13 flex-col items-center justify-center gap-1 rounded-xl border', d === s.tonight ? 'border-accent/60' : 'border-line/60')
              return by.has(d) ? <Link key={d} to={`/operations/closing/${d}`} aria-label={`${formatDate(d)}: ${info.label}`} className={cx(cls, 'bg-card hover:border-accent/50')}>{cell}</Link> : <span key={d} className={cx(cls, 'text-muted')} title={info.label}>{cell}</span> })}</div>
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-muted">{(['completed', 'exceptions', 'in_progress', 'missing', 'closed'] as const).map((k) => <li key={k} className="flex items-center gap-1.5"><span className={cx('size-2 rounded-full', DAY_STATUS[k].dot)} />{DAY_STATUS[k].label}</li>)}</ul>
        </> : listed.length ? <List>{listed.map((d) => { const c = by.get(d), info = DAY_STATUS[status(d)]; return <Row key={d} to={c ? `/operations/closing/${d}` : undefined} title={formatDate(d)} sub={c?.closerName} right={<Badge tone={info.tone}>{info.label}</Badge>} /> })}</List> : <Empty title="No closings this month" />}
        {!s.shop.hoursConfirmed && <Notice action={<LinkButton to="/more/business">Set hours</LinkButton>}>Missing nights are not flagged until your closing hours are set.</Notice>}
      </Status>
    </Page>
  )
}

export function ClosingRecord() {
  const { date = '' } = useParams()
  const me = useMe()
  const s = useShop()
  const closing = useDocument<Closing>(`closings/${date}`)
  const c = closing.data
  const live = useQuery<ItemProgress>(c?.status === 'in_progress' ? `progress/${date}` : null, () => query(collection(db, `closings/${date}/progress`)))
  const acks = useQuery<InstructionAck>(c?.status === 'in_progress' ? `day-acks/${date}` : null, () => query(collection(db, 'instructionAcks'), where('date', '==', date)))
  const staff = useQuery<StaffUser>(c?.status === 'in_progress' ? 'staff' : null, () => query(collection(db, 'users')))
  const [moving, setMoving] = useState(false), [to, setTo] = useState('')
  const { busy, run } = useBusy()
  const title = date ? formatDate(date, { weekday: 'long', month: 'long', day: 'numeric' }) : 'Closing'
  if (!c) { const st = DAY_STATUS[dayStatus(date, undefined, s.shop, s.now)]; return <Page title={title} back="/operations/history"><Status of={closing} empty={<Empty title={st.label === 'No record' ? 'No checklist was started' : st.label} />}>{null}</Status></Page> }

  const progress: Record<string, ItemProgress | undefined> = c.progress ?? Object.fromEntries(live.data.map((p) => [p.id, p]))
  const sum = closingSummary(c.items, progress), info = DAY_STATUS[dayStatus(date, c, s.shop, s.now)]
  const items = Object.entries(c.items).map(([id, i]) => ({ id, ...i, p: progress[id] })).sort((a, b) => a.sort - b.sort)
  const unable = items.filter((i) => i.p?.state === 'unable'), done = items.filter((i) => i.p?.state === 'done'), left = items.filter((i) => sum.remaining.includes(i.id))
  const messages = c.messages ?? []
  const attention = !c.notesHandled && (c.status === 'submitted' || messages.length > 0)
  return (
    <Page title={title} back="/operations/history" sub={c.closerName} actions={<Badge tone={info.tone}>{info.label}</Badge>}>
      {c.sampleTemplate && <Notice tone="warn">This night used the sample checklist.</Notice>}
      <Card><dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">{[['Started', stamp(c.startedAt, s.shop.timezone)], ['Signed off', c.submittedAt ? stamp(c.submittedAt, s.shop.timezone) : 'Not yet'], ['Accounted for', `${sum.percent}%`], ['Done', `${sum.done} of ${sum.total}`]].map(([k, v]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd>{v}</dd></div>)}</dl><p className="mt-3 border-t border-line/70 pt-3 text-sm break-all text-muted">{c.closerEmail} · Checklist version {c.templateVersion}</p></Card>
      {messages.length > 0 && <Notice title="Messages to you"><ul className="space-y-1.5">{messages.map((m) => <li key={m.id} className="break-words whitespace-pre-wrap">{m.text} <span className="text-sm text-muted">{clock(Timestamp.fromMillis(m.at), s.shop.timezone)}</span></li>)}</ul></Notice>}
      {c.closingNotes && <Notice title="Notes for tomorrow"><p className="break-words whitespace-pre-wrap">{c.closingNotes}</p></Notice>}
      {(c.closingNotes || attention) && <div className="flex flex-wrap gap-3"><Button variant="outline" onClick={() => openQuickTask({ title: '', description: [...messages.map((m) => m.text), c.closingNotes, ...unable.map((i) => `${i.title}: ${i.p!.note}`)].filter(Boolean).join('\n'), source: { type: 'closing', id: date } }, () => save(updateDoc(doc(db, 'closings', date), { notesHandled: true })))}>Make a task from this</Button>{attention && <Button onClick={() => { save(updateDoc(doc(db, 'closings', date), { notesHandled: true })); toast('Marked as handled') }}>Handled</Button>}</div>}
      {unable.length > 0 && <Section title="Could not be completed" count={unable.length} tone="warn"><ul className="space-y-3">{unable.map((i) => <li key={i.id}>{i.title}<span className="block text-warn">{i.p!.note}</span></li>)}</ul></Section>}
      {left.length > 0 && <Section title="Not finished" count={left.length}><ul className="space-y-2">{left.map((i) => <li key={i.id}>{i.title}{i.p?.note && <span className="block text-sm text-muted">{i.p.note}</span>}</li>)}</ul></Section>}
      <Section title="Completed" count={done.length} tone="ok" open={false}><ul className="space-y-2">{done.map((i) => <li key={i.id} className="flex justify-between gap-3"><span>{i.title}{i.p!.note && <span className="block text-sm text-muted">{i.p!.note}</span>}</span><span className="shrink-0 text-sm text-muted">{clock(i.p!.at, s.shop.timezone)}</span></li>)}</ul></Section>
      <Section title="Manager notes seen" open={false}>{c.instructions ? (c.instructions.length ? <ul className="space-y-3">{c.instructions.map((i) => <li key={i.id}>{i.text}<span className={cx('block text-sm', i.ackedAt ? 'text-muted' : 'text-warn')}>{i.ackedAt ? `Got it, ${stamp(i.ackedAt, s.shop.timezone)}` : 'Not acknowledged'}</span></li>)}</ul> : <p className="text-muted">There were no notes that night.</p>) : acks.data.length ? <p>{acks.data.length} acknowledged so far.</p> : <p className="text-muted">None acknowledged yet.</p>}</Section>
      {c.reassignments && <Section title="Reassignments" open={false}><ul className="space-y-1.5 text-sm">{c.reassignments.map((r) => <li key={r.at}>{r.from} to {r.to}, by {r.by}</li>)}</ul></Section>}
      {c.status === 'in_progress' && <Button onClick={() => setMoving(true)}>Give this checklist to someone else</Button>}
      {c.status === 'in_progress' && c.closerUid === me.id && <LinkButton to="/close" variant="primary" className="ml-3">Continue closing</LinkButton>}
      {moving && <Sheet title="Who is closing?" onClose={() => setMoving(false)}><p className="text-sm text-muted">Finished items are kept. {c.closerName} will no longer be able to change this checklist.</p><SelectField label="Employee" value={to} onChange={setTo} options={[{ value: '', label: 'Choose someone' }, ...staff.data.filter((u) => u.active && u.id !== c.closerUid).map((u) => ({ value: u.id, label: u.name }))]} /><Button variant="primary" big disabled={!to} busy={busy} onClick={() => void run(() => call('reassignClosing', { date, uid: to }), 'Checklist reassigned').then((ok) => ok && setMoving(false))}>Reassign</Button></Sheet>}
    </Page>
  )
}

const MODES: { value: InstructionMode; label: string }[] = [
  { value: 'once', label: 'One night only' }, { value: 'until_ack', label: 'Every night until they tap Got It' }, { value: 'until_date', label: 'Every night until a date' }, { value: 'recurring', label: 'On certain days, every week' }, { value: 'permanent', label: 'Always, until I remove it' },
]
export function Instructions() {
  const s = useShop()
  const list = useQuery<Instruction>('instructions', () => query(collection(db, 'instructions'), orderBy('createdAt', 'desc'), limit(100)))
  const acks = useQuery<InstructionAck>('all-acks', () => query(collection(db, 'instructionAcks'), orderBy('ackedAt', 'desc'), limit(300)))
  const [adding, setAdding] = useState(false), [old, setOld] = useState(false)
  // A dated note that has passed is over even though nobody removed it.
  const live = (i: Instruction) => i.active && !((i.mode === 'once' || i.mode === 'until_date') && i.date && i.date < s.tonight)
  const rows = list.data.filter((i) => live(i) !== old)
  const when = (i: Instruction) => i.mode === 'once' ? formatDate(i.date!) : i.mode === 'until_date' ? `Until ${formatDate(i.date!)}` : i.mode === 'recurring' ? `Every ${i.weekdays.map((d) => DAY_NAMES[d]).join(', ')}` : i.mode === 'permanent' ? 'Always' : 'Until acknowledged'
  return (
    <Page title="Notes for closers" back="/operations" sub="They appear at the top of the closing checklist." actions={<Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>New note</Button>}>
      <Chips label="Show" value={old ? 'past' : 'live'} onChange={(v) => setOld(v === 'past')} options={[{ value: 'live', label: 'Showing' }, { value: 'past', label: 'Past' }]} />
      <Status of={{ ...list, data: rows }} empty={<Empty title={old ? 'No past notes' : 'No notes right now'} />}><div className="space-y-3">{rows.map((i) => {
        const seen = acks.data.filter((a) => a.instructionId === i.id)
        return <Card key={i.id}><div className="mb-2 flex flex-wrap gap-2"><Badge tone={i.audience === 'user' ? 'warn' : 'info'}>{i.audience === 'user' ? `Private: ${i.targetName}` : 'All closers'}</Badge><Badge>{when(i)}</Badge></div><p className="break-words whitespace-pre-wrap">{i.text}</p>
          <p className="mt-2 text-sm text-muted">{seen.length ? `Got it: ${seen.slice(0, 5).map((a) => `${a.name}, ${stamp(a.ackedAt, s.shop.timezone)}`).join('; ')}` : 'Nobody has acknowledged this yet.'}</p>
          {live(i) && <Button className="mt-3" onClick={() => { save(updateDoc(doc(db, 'instructions', i.id), { active: false })); toast('Note removed', 'ok', () => save(updateDoc(doc(db, 'instructions', i.id), { active: true }))) }}>Remove</Button>}</Card>
      })}</div></Status>
      {adding && <NewInstruction onClose={() => setAdding(false)} />}
    </Page>
  )
}
function NewInstruction({ onClose }: { onClose: () => void }) {
  const me = useMe()
  const s = useShop()
  const staff = useQuery<StaffUser>('staff', () => query(collection(db, 'users')))
  const [text, setText] = useState(''), [who, setWho] = useState(''), [mode, setMode] = useState<InstructionMode>('once'), [date, setDate] = useState(s.tonight), [weekdays, setWeekdays] = useState<number[]>([])
  const target = staff.data.find((u) => u.id === who)
  const dated = mode === 'once' || mode === 'until_date'
  const ready = text.trim() && (!dated || date) && (mode !== 'recurring' || weekdays.length)
  const add = () => { save(addDoc(collection(db, 'instructions'), { text: text.trim(), audience: target ? 'user' : 'all', targetUid: target?.id ?? null, targetName: target?.name ?? null, mode, date: dated ? date : null, weekdays: mode === 'recurring' ? weekdays : [], active: true, createdAt: serverTimestamp(), byName: me.name })); toast('Note saved'); onClose() }
  return <Sheet title="New note" onClose={onClose}>
    <TextField label="Message" value={text} onChange={setText} multiline maxLength={2000} placeholder="Please remember to…" hint="Never write alarm codes or passwords here." />
    <SelectField label="Who sees it" value={who} onChange={setWho} options={[{ value: '', label: 'Whoever is closing' }, ...staff.data.filter((u) => u.active && u.role === 'closer').map((u) => ({ value: u.id, label: `Only ${u.name}` }))]} hint={target ? `Only you and ${target.name} can ever see this.` : undefined} />
    <SelectField label="When it shows" value={mode} onChange={setMode} options={MODES} />
    {dated && <TextField label={mode === 'once' ? 'Which night' : 'Last night to show it'} type="date" value={date} min={s.tonight} onChange={setDate} />}
    {mode === 'recurring' && <DayPicker label="Days" value={weekdays} onChange={setWeekdays} />}
    <Button variant="primary" big disabled={!ready} onClick={add}>Save note</Button>
  </Sheet>
}

export function ClosingTemplate() {
  const t = useDocument<ChecklistTemplate>('closingTemplates/main')
  const change = (c: Partial<ChecklistTemplate>) => save(setDoc(doc(db, 'closingTemplates/main'), { name: 'Closing checklist', ...c, demo: false, version: increment(1), updatedAt: serverTimestamp() }, { merge: true }))
  const template = t.data ?? ({ name: '', version: 0, categories: [], items: [], demo: false } as unknown as WithId<ChecklistTemplate>)
  return (
    <Page title="Closing checklist" back="/operations" sub="Changes apply from the next close onward. Past records never change.">
      <Status of={t}>{template.demo && <Notice tone="warn" title="Sample checklist">These tasks are placeholders. Once you edit anything here, the checklist counts as yours.</Notice>}<TemplateEditor template={template} days onChange={change} /></Status>
    </Page>
  )
}
