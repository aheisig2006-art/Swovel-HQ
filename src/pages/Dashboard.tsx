import { type ReactNode } from 'react'
import { AlarmClock, FileText, GraduationCap, Hash, PackageX } from 'lucide-react'
import { collection, doc, limit, orderBy, query } from 'firebase/firestore'
import { updateDoc } from '../lib/write'
import { closingDeadlineMs } from '../../shared/closing'
import { addDays, formatDate, formatTime, localTime } from '../../shared/dates'
import { freshness, missingPo, orderDisplay, stockLevel } from '../../shared/purchasing'
import { WEEK_STATUS_LABEL, type Closing, type Invite, type StaffUser } from '../../shared/types'
import { db } from '../lib/firebase'
import { save, useDocument, useQuery } from '../lib/data'
import { useMe, useShop } from '../lib/context'
import { dayLabel, stamp } from '../lib/format'
import { openQuickTask } from '../app/overlays'
import { Badge, Button, LinkButton, List, Notice, Page, Row, Section, Status } from '../components/ui'
import { DAY_STATUS, dayStatus } from './ClosingAdmin'
import { ReportCard, unresolved, useReports } from './Inventory'
import { OrderBadge, useRecentOrders } from './Orders'
import { TaskRow, useOpenTasks } from './Tasks'
import { useTraining } from './Training'
import { useWeek } from './Worksheet'

/** One question: what needs me today? Anything calm is left out or folded away. */
export function Dashboard() {
  const me = useMe()
  const s = useShop()
  const tz = s.shop.timezone
  const tasks = useOpenTasks(), reports = useReports(), orders = useRecentOrders(), week = useWeek(s.weekStart), training = useTraining()
  const closings = useQuery<Closing>('recent-closings', () => query(collection(db, 'closings'), orderBy('date', 'desc'), limit(8)))

  const urgent: { key: string; row: ReactNode }[] = []
  const upcoming: { key: string; row: ReactNode }[] = []
  for (const o of [...orders.data].sort((a, b) => a.orderDate.localeCompare(b.orderDate))) {
    const d = orderDisplay(o, s.now, tz)
    const row = <Row to={`/orders/order/${o.id}`} icon={d === 'overdue' ? PackageX : AlarmClock} title={`${o.supplierName} order`} sub={`${d === 'overdue' ? 'Was due' : 'Due'} ${dayLabel(o.orderDate, s.today)} by ${formatTime(o.deadline)}`} right={<OrderBadge o={o} />} />
    if (d === 'overdue' || (o.status === 'open' && o.orderDate === s.today)) urgent.push({ key: o.id, row })
    else if (o.status === 'open' && o.orderDate <= addDays(s.today, 7)) upcoming.push({ key: o.id, row })
  }
  const needPo = orders.data.filter((o) => missingPo(o) && o.orderDate <= addDays(s.today, 2))
  if (needPo.length) urgent.push({ key: 'po', row: <Row to="/orders/po" icon={Hash} title="PO numbers needed" sub={needPo.map((o) => o.supplierName).join(', ')} right={<Badge tone="warn">{needPo.length}</Badge>} /> })
  if (s.shop.alertsFrom) for (const date of [1, 2, 3].map((n) => addDays(s.tonight, -n))) {
    if (dayStatus(date, closings.data.find((c) => c.date === date), s.shop, s.now) === 'missing' && !closings.loading)
      urgent.push({ key: date, row: <Row to={`/operations/closing/${date}`} icon={AlarmClock} title={`${dayLabel(date, s.today)}: closing checklist missing`} sub="It was never signed off." right={<Badge tone="bad">Missing</Badge>} /> })
  }
  for (const r of training.data.filter((x) => x.status === 'active' && x.nextDate && x.nextDate <= addDays(s.today, 7)))
    (r.nextDate! <= s.today ? urgent : upcoming).push({ key: r.id, row: <Row to={`/operations/training/${r.id}`} icon={GraduationCap} title={`Training: ${r.employeeName}`} sub={r.nextNote} right={<Badge tone={r.nextDate! < s.today ? 'warn' : 'info'}>{dayLabel(r.nextDate!, s.today)}</Badge>} /> })
  const paperwork = week.data && !['po_received', 'completed'].includes(week.data.status)

  const todays = tasks.data.filter((t) => t.due && t.due <= s.today), later = tasks.data.filter((t) => !t.due || t.due > s.today)
  const open = reports.data.filter(unresolved)
  const active = s.products.filter((p) => p.active)
  const stale = active.filter((p) => freshness(p, s.now, s.purchasing.staleAfterDays) !== 'fresh'), low = active.filter((p) => ['low', 'out'].includes(stockLevel(p)))
  const last = closings.data.find((c) => c.status === 'submitted'), attention = closings.data.filter((c) => !c.notesHandled && (c.status === 'submitted' || !!c.messages?.length))
  const tonight = closings.data.find((c) => c.date === s.tonight)
  const hour = Number(localTime(s.now, tz).slice(0, 2))
  const failed = [tasks, reports, orders, week, training, closings].find((x) => x.error)

  return (
    <Page title={`Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, ${me.name.split(' ')[0]}`} sub={formatDate(s.today, { weekday: 'long', month: 'long', day: 'numeric' })}>
      {failed && <Notice tone="bad" title="Some of this did not load">{failed.error}</Notice>}
      <SetupCard />
      {urgent.length > 0 ? <section className="space-y-2"><h2 className="text-sm font-medium text-warn">Needs you now</h2><List className="border-warn/40">{urgent.map((u) => <div key={u.key}>{u.row}</div>)}</List></section>
        : !orders.loading && !todays.length && <Notice tone="ok" title="Nothing is urgent right now" />}

      <Section title="Today's tasks" count={todays.length} action={<div className="flex gap-2"><Button onClick={() => openQuickTask()}>Add a task</Button><LinkButton to="/tasks" variant="ghost">All tasks</LinkButton></div>}>
        <Status of={tasks}>{todays.length ? <div className="-mx-4 -my-3 divide-y divide-line/70">{todays.map((t) => <TaskRow key={t.id} task={t} />)}</div> : <p className="text-muted">Nothing due today.</p>}</Status>
      </Section>
      {open.length > 0 && <Section title="Low-stock reports" count={open.length} tone="warn"><div className="space-y-3">{open.slice(0, 5).map((r) => <ReportCard key={r.id} r={r} manager />)}{open.length > 5 && <LinkButton to="/inventory/reports">See all {open.length}</LinkButton>}</div></Section>}
      {attention.length > 0 && <Section title="Closing notes to look at" count={attention.length} tone="warn"><div className="-mx-4 -my-3 divide-y divide-line/70">{attention.map((c) => <div key={c.id} className="px-4 py-3">
        <p className="font-medium">{dayLabel(c.date, s.today)}, {c.closerName}</p>{c.messages?.map((m) => <p key={m.id} className="mt-1 break-words whitespace-pre-wrap">{m.text}</p>)}{c.closingNotes && <p className="mt-1 break-words whitespace-pre-wrap">{c.closingNotes}</p>}{!!c.unableCount && <p className="mt-1 text-sm text-warn">{c.unableCount} could not be completed</p>}
        <div className="mt-2 flex gap-2"><LinkButton to={`/operations/closing/${c.date}`}>Open</LinkButton><Button variant="ghost" onClick={() => save(updateDoc(doc(db, 'closings', c.id), { notesHandled: true }))}>Handled</Button></div></div>)}</div></Section>}
      {(upcoming.length > 0 || paperwork) && <Section title="Coming up"><div className="-mx-4 -my-3 divide-y divide-line/70">
        {paperwork && <Row to={`/orders/week/${s.weekStart}`} icon={FileText} title="Weekly worksheet" sub={WEEK_STATUS_LABEL[week.data!.status]} />}{upcoming.map((u) => <div key={u.key}>{u.row}</div>)}</div></Section>}
      <Section title="Closing"><div className="-mx-4 -my-3 divide-y divide-line/70">
        <Row to={tonight ? `/operations/closing/${s.tonight}` : '/operations'} title="Tonight" sub={tonight ? tonight.closerName : closingDeadlineMs(s.tonight, s.shop) == null && s.shop.hoursConfirmed ? 'Closed today' : 'Not started yet'} right={tonight && <Badge tone={DAY_STATUS[dayStatus(s.tonight, tonight, s.shop, s.now)].tone}>{DAY_STATUS[dayStatus(s.tonight, tonight, s.shop, s.now)].label}</Badge>} />
        {last && <Row to={`/operations/closing/${last.date}`} title={`${dayLabel(last.date, s.today)}, ${last.closerName}`} sub={`${last.doneCount} of ${last.totalCount} done, signed off ${stamp(last.submittedAt, tz)}`} right={<Badge tone={last.unableCount ? 'warn' : 'ok'}>{last.unableCount ? `${last.unableCount} exception${last.unableCount === 1 ? '' : 's'}` : 'Completed'}</Badge>} />}</div></Section>
      {(stale.length > 0 || low.length > 0) && <Section title="Inventory" open={false}><div className="-mx-4 -my-3 divide-y divide-line/70">
        {low.length > 0 && <Row to="/inventory" title="At or below the low-stock level" sub={low.slice(0, 4).map((p) => p.name).join(', ')} right={<Badge tone="warn">{low.length}</Badge>} />}
        {stale.length > 0 && <Row to="/inventory/count" title="Needs a fresh count" sub={`Never counted, or older than ${s.purchasing.staleAfterDays} days`} right={<Badge>{stale.length}</Badge>} />}</div></Section>}
      {later.length > 0 && <Section title="Everything else on my list" count={later.length} tone="mute" open={false}><div className="-mx-4 -my-3 divide-y divide-line/70">{later.slice(0, 12).map((t) => <TaskRow key={t.id} task={t} />)}</div></Section>}
    </Page>
  )
}

/** First-run steps the software cannot guess. Disappears once they are done. */
function SetupCard() {
  const s = useShop()
  const template = useDocument<{ items: unknown[]; demo: boolean }>('closingTemplates/main')
  const people = useQuery<StaffUser>('staff', () => query(collection(db, 'users')))
  const invites = useQuery<Invite>('invites', () => query(collection(db, 'invites')))
  if (s.loading || template.loading || people.loading) return null
  const steps = [
    { done: s.shop.hoursConfirmed, to: '/more/business', label: 'Set your closing hours' },
    { done: s.products.some((p) => p.active && !p.demo), to: '/more/data', label: 'Add your real products' },
    { done: !!template.data?.items.length && !template.data.demo, to: '/operations/template', label: 'Add your real closing checklist' },
    { done: s.purchasing.approvalPolicyConfirmed, to: '/more/purchasing', label: "Confirm the college's approval policy" },
    { done: people.data.length > 1 || invites.data.length > 0, to: '/more/people', label: 'Invite your team' },
  ]
  const left = steps.filter((x) => !x.done)
  if (!left.length) return null
  return <Section title={`Finish setting up · ${steps.length - left.length} of ${steps.length} done`}><div className="-mx-4 -my-3 divide-y divide-line/70">{left.map((x) => <Row key={x.to} to={x.to} title={x.label} />)}</div></Section>
}
