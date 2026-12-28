import { useMemo, useState, type ReactNode } from 'react'
import { BellRing, Check, TriangleAlert } from 'lucide-react'
import { collection, doc, query, serverTimestamp, Timestamp, where } from 'firebase/firestore'
import { setDoc, updateDoc } from '../lib/write'
import { closingSummary, isClosedDay, itemsForDate, visibleInstructions } from '../../shared/closing'
import { formatDate } from '../../shared/dates'
import type { ChecklistTemplate, Closing, ClosingDay, ClosingItem, Instruction, InstructionAck, ItemProgress } from '../../shared/types'
import { db } from '../lib/firebase'
import { call, save, useBusy, useDocument, useQuery } from '../lib/data'
import { useMe, useShop } from '../lib/context'
import { preview } from '../lib/preview'
import { clock, newId } from '../lib/format'
import { openReport } from '../app/overlays'
import { highlightClass } from '../components/TemplateEditor'
import { AutoText, Badge, Button, cx, Notice, Page, Progress, Sheet, Status, TextField } from '../components/ui'

const long = { weekday: 'long', month: 'long', day: 'numeric' } as const

export function CloserHome() {
  return preview.use() ? <PreviewClose /> : <LiveClose />
}
function LiveClose() {
  const me = useMe()
  const s = useShop()
  // An unfinished earlier night comes first, so it is never stranded when the date rolls over.
  const mine = useQuery<Closing>(`my-open/${me.id}`, () => query(collection(db, 'closings'), where('closerUid', '==', me.id), where('status', '==', 'in_progress')))
  const day = useDocument<ClosingDay>(`closingDays/${s.tonight}`)
  const { busy, run } = useBusy()
  const [older, tonight] = [mine.data.filter((c) => c.date < s.tonight).sort((a, b) => a.date.localeCompare(b.date))[0], mine.data.find((c) => c.date === s.tonight)]
  const [skipOlder, setSkipOlder] = useState(false)
  const current = older && !skipOlder ? older : tonight
  const d = day.data

  return (
    <Page title={current && current !== tonight ? `Closing for ${formatDate(current.date)}` : "Tonight's close"} sub={<>{me.name} · {formatDate(current?.date ?? s.tonight, long)}</>}>
      <Status of={{ loading: mine.loading || day.loading, error: mine.error || day.error }}>
        {current ? <>
          {current === older && <Notice tone="warn" title="This one was never signed off" action={<Button onClick={() => setSkipOlder(true)}>Go to tonight instead</Button>}>Finish it so your manager knows how the night went.</Notice>}
          <Checklist key={current.date} date={current.date} /></>
          : d?.status === 'submitted' ? <Notice tone="ok" title="Tonight's close is complete">{d.closerUid === me.id ? 'Thank you. You are all done.' : `${d.closerName} signed off.`}</Notice>
          : d && d.closerUid !== me.id ? <Notice title={`${d.closerName} is closing tonight`}>If you are closing instead, ask your manager to switch it to you.</Notice>
          : isClosedDay(s.tonight, s.shop) ? <Notice title="The shop is closed today">There is no checklist tonight.</Notice>
          : <><Instructions date={s.tonight} /><Button variant="primary" big busy={busy} onClick={() => void run(() => call('startClosing'))}>Start tonight's close</Button></>}
        <Button big icon={TriangleAlert} onClick={openReport}>Report low stock</Button>
      </Status>
    </Page>
  )
}

function Instructions({ date }: { date: string }) {
  const me = useMe()
  const all = useQuery<Instruction>('notes-all', () => query(collection(db, 'instructions'), where('audience', '==', 'all'), where('active', '==', true)))
  const own = useQuery<Instruction>(`notes/${me.id}`, () => query(collection(db, 'instructions'), where('targetUid', '==', me.id), where('active', '==', true)))
  const acks = useQuery<InstructionAck>(`acks/${me.id}`, () => query(collection(db, 'instructionAcks'), where('uid', '==', me.id)))
  if (acks.loading) return null
  const list = visibleInstructions([...own.data, ...all.data], acks.data, me.id, date)
  return <InstructionList list={list} onAck={(i) => save(setDoc(doc(db, 'instructionAcks', `${i.id}_${me.id}_${date}`), { instructionId: i.id, uid: me.id, name: me.name, date, ackedAt: serverTimestamp() }))} />
}
function InstructionList({ list, onAck }: { list: (Instruction & { id: string; acked: boolean })[]; onAck: (i: Instruction & { id: string }) => void }) {
  if (!list.length) return null
  return <section aria-label="Notes from your manager" className="space-y-3">{list.map((i) => (
    <div key={i.id} className={cx('rounded-2xl border bg-panel p-4', i.acked ? 'border-line' : 'border-accent/60')}>
      <p className="text-sm text-accent">{i.audience === 'user' ? 'Just for you' : 'From your manager'}</p>
      <p className="mt-1 text-[17px] break-words whitespace-pre-wrap">{i.text}</p>
      {i.acked ? <p className="mt-2 flex items-center gap-1.5 text-sm text-ok"><Check size={16} aria-hidden />Got it</p> : <Button variant="outline" className="mt-3 w-full" onClick={() => onAck(i)}>Got It</Button>}
    </div>))}</section>
}

function Checklist({ date }: { date: string }) {
  const me = useMe()
  const closing = useDocument<Closing>(`closings/${date}`)
  const progress = useQuery<ItemProgress>(`progress/${date}`, () => query(collection(db, `closings/${date}/progress`)))
  const c = closing.data
  const byId = useMemo(() => Object.fromEntries(progress.data.map((p) => [p.id, p])), [progress.data])
  if (!c || progress.error) return <Status of={{ ...closing, error: closing.error ?? progress.error }}>{null}</Status>
  return <ChecklistView c={c} byId={byId} notes={<Instructions date={date} />}
    onMark={(id, state, note) => save(setDoc(doc(db, `closings/${date}/progress/${id}`), { state, note, at: serverTimestamp(), deviceAt: Date.now(), byUid: me.id }), 'That check was not saved. This checklist may have been reassigned.')}
    onNotes={(closingNotes) => save(updateDoc(doc(db, 'closings', date), { closingNotes }), 'Your notes were not saved.')}
    onNotify={(id, text) => call('notifyManager', { date, id, text })}
    onSubmit={() => call('submitClosing', { date })} />
}

interface ChecklistActions {
  onMark: (id: string, state: ItemProgress['state'], note: string) => void
  onNotes: (text: string) => void
  onNotify: (id: string, text: string) => Promise<unknown>
  onSubmit: () => Promise<unknown>
}
function ChecklistView({ c, byId, notes, onMark, onNotes, onNotify, onSubmit }: { c: Closing; byId: Record<string, ItemProgress>; notes: ReactNode } & ChecklistActions) {
  const me = useMe()
  const s = useShop()
  const [help, setHelp] = useState<(ClosingItem & { id: string }) | null>(null), [review, setReview] = useState(false), [telling, setTelling] = useState(false)
  const { busy, run } = useBusy()
  const items = Object.entries(c.items).map(([id, i]) => ({ id, ...i })).sort((a, b) => a.sort - b.sort)
  const groups = [...new Set(items.map((i) => i.category))]
  const sum = closingSummary(c.items, byId)
  const mark = (id: string, state: ItemProgress['state'], note = byId[id]?.note ?? '') => onMark(id, state, note)

  return <>
    <div className="sticky top-(--head) z-10 -mx-4 space-y-2 border-b border-line/70 bg-bg px-4 pt-1 pb-3"><div className="flex justify-between text-sm"><span>{sum.done + sum.unable} of {sum.total} done</span><span className="text-muted">Started {clock(c.startedAt, s.shop.timezone)}</span></div><Progress value={sum.percent} label="Checklist progress" /></div>
    {c.sampleTemplate && <Notice tone="warn">This is a sample checklist. The real one has not been added yet.</Notice>}
    {notes}
    {groups.map((g) => <section key={g}><h2 className="mb-2 text-[15px] font-semibold tracking-wide uppercase">{g}</h2><ul className="divide-y divide-line/70 overflow-hidden rounded-2xl border border-line bg-card">{items.filter((i) => i.category === g).map((i) => {
      const p = byId[i.id], done = p?.state === 'done', unable = p?.state === 'unable'
      return <li key={i.id} className={cx('flex items-stretch', !done && highlightClass(i.highlight))}>
        <label className="flex min-h-16 min-w-0 flex-1 cursor-pointer items-center gap-4 py-3 pl-4">
          <input type="checkbox" checked={done} onChange={() => mark(i.id, done ? 'todo' : 'done')} className="peer sr-only" />
          <span aria-hidden className={cx('flex size-9 shrink-0 items-center justify-center rounded-lg border-2 transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent', done ? 'border-ok bg-ok text-bg' : unable ? 'border-warn text-warn' : 'border-accent-2 text-transparent')}>{unable ? '!' : <Check size={22} strokeWidth={3} />}</span>
          <span className="min-w-0"><span className={cx('block text-[17px] break-words', done ? 'text-muted' : i.highlight && 'font-semibold')}>{i.highlight && !done && <span className="sr-only">Highlighted by your manager: </span>}{i.title}</span>{i.instructions && <span className="block text-sm break-words whitespace-pre-line text-muted">{i.instructions}</span>}{unable && <span className="block text-sm break-words text-warn">Unable to complete: {p.note}</span>}{!unable && p?.note && <span className="block text-sm break-words text-muted">Note: {p.note}</span>}</span>
        </label>
        <button type="button" onClick={() => setHelp(i)} aria-label={`More options for ${i.title}`} className="min-w-16 px-3 text-sm text-accent">{unable || p?.note ? 'Edit' : 'More'}</button>
      </li> })}</ul></section>)}
    <section className="space-y-3">
      <Button variant="outline" big icon={BellRing} onClick={() => setTelling(true)}>Notify Manager</Button>
      {!!c.messages?.length && <ul className="space-y-1.5 text-sm text-muted">{c.messages.map((m) => <li key={m.id} className="flex gap-2 break-words"><Check size={16} className="mt-0.5 shrink-0 text-ok" aria-hidden /><span className="min-w-0">Sent {clock(Timestamp.fromMillis(m.at), s.shop.timezone)}: {m.text}</span></li>)}</ul>}
    </section>
    <AutoText label="Notes for tomorrow" value={c.closingNotes} placeholder="Anything the morning team or your manager should know?" onSave={onNotes} />
    <Button variant="primary" big onClick={() => setReview(true)}>Sign Off and Complete Close</Button>
    {help && <ItemSheet item={help} progress={byId[help.id]} onClose={() => setHelp(null)} onSave={(state, note) => { mark(help.id, state, note); setHelp(null) }} />}
    {telling && <NotifySheet onSend={onNotify} onClose={() => setTelling(false)} />}
    {review && <Sheet title={sum.remaining.length ? 'Not quite finished' : 'Ready to sign off?'} onClose={() => setReview(false)}>
      {sum.remaining.length ? <><p>Check these off, or tap <strong>More</strong> next to one to say why it could not be done.</p><ul className="max-h-[40dvh] list-disc space-y-1.5 overflow-y-auto pl-5">{items.filter((i) => sum.remaining.includes(i.id)).map((i) => <li key={i.id}>{i.title}</li>)}</ul><Button variant="primary" big onClick={() => setReview(false)}>Back to the checklist</Button></>
        : <><p>{sum.done} done{sum.unable ? `, ${sum.unable} could not be completed` : ''}. Signing off as <strong>{me.name}</strong> sends this to your manager, and it cannot be changed afterward.</p><Button variant="primary" big busy={busy} onClick={() => void run(onSubmit, 'Signed off. Good night!').then((ok) => ok && setReview(false))}>Sign Off and Complete Close</Button></>}
    </Sheet>}
  </>
}
const STARTERS = ['We are out of ', 'I could not finish ', 'This needs attention: ']
function NotifySheet({ onSend, onClose }: { onSend: (id: string, text: string) => Promise<unknown>; onClose: () => void }) {
  const [id] = useState(newId), [text, setText] = useState('')
  const { busy, run } = useBusy()
  return <Sheet title="Notify your manager" onClose={onClose}>
    <div className="flex flex-wrap gap-2">{STARTERS.map((t) => <Button key={t} onClick={() => setText((v) => (v.trim() ? `${v.trim()}\n${t}` : t))}>{t.trim().replace(':', '')}…</Button>)}</div>
    <TextField label="What should they know?" value={text} onChange={setText} multiline maxLength={500} />
    <Button variant="primary" big busy={busy} disabled={!text.trim()} onClick={() => void run(() => onSend(id, text.trim()), 'Your manager has been notified').then((ok) => ok && onClose())}>Send now</Button>
  </Sheet>
}
function ItemSheet({ item, progress, onSave, onClose }: { item: ClosingItem; progress?: ItemProgress; onSave: (state: ItemProgress['state'], note: string) => void; onClose: () => void }) {
  const [note, setNote] = useState(progress?.note ?? '')
  const state = progress?.state ?? 'todo'
  return <Sheet title={item.title} onClose={onClose}>
    {state === 'unable' && <Badge tone="warn">Marked unable to complete</Badge>}
    <TextField label="Note, or the reason it could not be done" value={note} onChange={setNote} multiline maxLength={1000} />
    <Button variant="outline" big disabled={!note.trim()} onClick={() => onSave('unable', note.trim())}>Unable to complete</Button>
    <Button big onClick={() => onSave(state === 'unable' ? 'todo' : state, note.trim())}>{state === 'unable' ? 'I can do it after all' : 'Save note'}</Button>
  </Sheet>
}

/** What a closer sees, driven by the real checklist and notes, with every tap kept on this screen only. */
function PreviewClose() {
  const me = useMe()
  const s = useShop()
  const template = useDocument<ChecklistTemplate>('closingTemplates/main')
  const all = useQuery<Instruction>('notes-all', () => query(collection(db, 'instructions'), where('audience', '==', 'all'), where('active', '==', true)))
  const [stage, setStage] = useState<'start' | 'open' | 'done'>('start')
  const [startedAt] = useState(() => Timestamp.now())
  const [byId, setById] = useState<Record<string, ItemProgress>>({}), [seen, setSeen] = useState<InstructionAck[]>([])
  const [closingNotes, setClosingNotes] = useState(''), [messages, setMessages] = useState<NonNullable<Closing['messages']>>([])
  const t = template.data
  const items = useMemo(() => (t ? itemsForDate(t, s.tonight) : {}), [t, s.tonight])
  const notes = <InstructionList list={visibleInstructions(all.data, seen, me.id, s.tonight)} onAck={(i) => setSeen((v) => [...v, { instructionId: i.id, uid: me.id, name: me.name, date: s.tonight, ackedAt: Timestamp.now() }])} />
  const c = { date: s.tonight, closerUid: me.id, closerName: me.name, closerEmail: '', status: 'in_progress', templateVersion: t?.version ?? 0, sampleTemplate: !!t?.demo, items, startedAt, closingNotes, messages, notesHandled: true } as Closing
  return (
    <Page title="Tonight's close" sub={<>{me.name} · {formatDate(s.tonight, long)}</>}>
      <Status of={{ loading: template.loading || all.loading, error: template.error || all.error }}>
        {stage === 'done' ? <Notice tone="ok" title="Tonight's close is complete" action={<Button onClick={() => { setStage('start'); setById({}); setSeen([]); setClosingNotes(''); setMessages([]) }}>Start the preview over</Button>}>Thank you. You are all done.</Notice>
          : stage === 'open' ? <ChecklistView c={c} byId={byId} notes={notes}
            onMark={(id, state, note) => setById((v) => ({ ...v, [id]: { state, note, at: Timestamp.now(), deviceAt: Date.now(), byUid: me.id } }))}
            onNotes={setClosingNotes} onNotify={async (id, text) => setMessages((v) => [...v, { id, text, at: Date.now() }])} onSubmit={async () => setStage('done')} />
          : <>{notes}<Button variant="primary" big disabled={!Object.keys(items).length} onClick={() => setStage('open')}>Start tonight's close</Button></>}
        <Button big icon={TriangleAlert} onClick={openReport}>Report low stock</Button>
      </Status>
    </Page>
  )
}
