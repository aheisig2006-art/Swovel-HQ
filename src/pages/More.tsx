import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ArrowDown, ArrowUp, Bell, Building2, Calculator, Database, Eye, Plus, Truck, UserRound, Users, X } from 'lucide-react'
import { collection, deleteField, doc, getDocs, query, where } from 'firebase/firestore'
import { setDoc, updateDoc, writeBatch } from '../lib/write'
import { addDays, datesBetween, DAY_NAMES, daysBetween, formatDate, formatTime, spanText, weekday } from '../../shared/dates'
import { closureBlocks } from '../../shared/closing'
import { newSupplier } from '../../shared/defaults'
import { formatCents, parsePrice } from '../../shared/money'
import type { ApprovalTier, DayHours, Invite, Role, ShopSettings, StaffUser, Supplier, Weekday } from '../../shared/types'
import { ROLE_LABEL } from '../../shared/types'
import { db } from '../lib/firebase'
import { emailInvite } from '../lib/email-link'
import { call, save, toast, useBusy, useDocument, useQuery, type WithId } from '../lib/data'
import { useMe, useShop } from '../lib/context'
import { download, newId, stamp } from '../lib/format'
import { CSV_COLUMNS, productsToCsv, readProductCsv, type ImportRow } from '../lib/products-csv'
import { toCsv } from '../../shared/csv'
import { AutoText, Badge, Button, Chips, Confirm, cx, Empty, IconButton, Label, LinkButton, List, Notice, Page, Row, Section, SelectField, Sheet, Status, TextField, Toggle } from '../components/ui'

const dayOptions = DAY_NAMES.map((label, value) => ({ value: value as Weekday, label }))

export function More() {
  return (
    <Page title="More"><List>
      <Row to="/more/people" icon={Users} title="Employees" sub="Invite people and manage access" />
      <Row to="/more/suppliers" icon={Truck} title="Suppliers" sub="Schedules, contacts and order messages" />
      <Row to="/more/business" icon={Building2} title="Business settings" sub="Hours, days closed and closing deadline" />
      <Row to="/more/purchasing" icon={Calculator} title="Purchasing settings" sub="Approval limits and weekly worksheet" />
      <Row to="/account" icon={Bell} title="Notification preferences" />
      <Row to="/more/data" icon={Database} title="Import, export and sample data" />
      <Row to="/account" icon={UserRound} title="My account" />
      <div className="md:hidden"><Row to="/preview" icon={Eye} title="Preview" sub="See the app the way other people see it" /></div>
    </List></Page>
  )
}

const ROLE_TEXT: Record<Role, string> = { manager: `${ROLE_LABEL.manager}: everything`, supervisor: `${ROLE_LABEL.supervisor}: purchasing and inventory`, closer: 'Closer: closing checklist and files', employee: 'Employee: files only' }
const roles = (Object.keys(ROLE_TEXT) as Role[]).map((value) => ({ value, label: ROLE_TEXT[value] })).reverse()
export function People() {
  const me = useMe()
  const people = useQuery<StaffUser>('staff', () => query(collection(db, 'users')))
  const invites = useQuery<Invite>('invites', () => query(collection(db, 'invites')))
  const owner = useDocument<{ ownerUid: string }>('settings/ownership')
  const [adding, setAdding] = useState(false), [edit, setEdit] = useState<WithId<StaffUser> | null>(null)
  const { busy, run } = useBusy()
  const pending = invites.data.filter((i) => i.status === 'pending')
  const sorted = [...people.data].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
  return (
    <Page title="Employees" back="/more" actions={<Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Invite</Button>}>
      <Status of={people}><List>{sorted.map((p) => <Row key={p.id} onClick={() => setEdit(p)} title={p.name} sub={p.email} right={p.active ? <Badge tone={p.role === 'manager' ? 'info' : 'mute'}>{owner.data?.ownerUid === p.id ? 'Owner' : ROLE_TEXT[p.role].split(':')[0]}</Badge> : <Badge tone="bad">Deactivated</Badge>} />)}</List></Status>
      {pending.length > 0 && <section className="space-y-2"><Label>Waiting to join</Label><List>{pending.map((i) => <Row key={i.id} title={i.name} sub={`${i.email} · ${ROLE_LABEL[i.role]}`} right={<span className="flex shrink-0"><Button variant="ghost" className="px-2" disabled={busy} onClick={() => void run(() => invite('resendInvite', { email: i.email }), `Invitation sent to ${i.email}`)}>Resend</Button><Button variant="ghost" className="px-2" disabled={busy} onClick={() => void run(() => call('revokeInvite', { email: i.email }), 'Invitation cancelled')}>Cancel</Button></span>} />)}</List></section>}
      {adding && <InviteSheet onClose={() => setAdding(false)} />}
      {edit && <PersonSheet p={edit} self={edit.id === me.id} isOwner={owner.data?.ownerUid === edit.id} iOwn={owner.data?.ownerUid === me.id} onClose={() => setEdit(null)} />}
    </Page>
  )
}
/** Saves or renews an invitation, then emails the link that signs the person in. */
const invite = async (action: 'inviteStaff' | 'resendInvite', payload: { email: string; name?: string; role?: Role }) => {
  const { token } = await call<{ token: string }>(action, payload)
  await emailInvite(payload.email.toLowerCase(), token)
}
function InviteSheet({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [role, setRole] = useState<Role>('closer')
  const { busy, run } = useBusy()
  return <Sheet title="Invite someone" onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(() => invite('inviteStaff', { name, email: email.trim(), role }), `Invitation sent to ${email.trim()}`).then((ok) => ok && onClose()) }}>
    <TextField label="Name" value={name} onChange={setName} maxLength={80} required /><TextField label="Email" type="email" value={email} onChange={setEmail} required hint="Any email they can open on their phone. It does not have to be Gmail." />
    <SelectField label="Role" value={role} onChange={setRole} options={roles} /><p className="text-sm text-muted">They get an email with the subject "Sign in to Swovel HQ". Tapping its link lets them in. It works for 7 days.</p>
    <Button type="submit" variant="primary" big busy={busy} disabled={!name.trim() || !email.trim()}>Send invitation</Button></form></Sheet>
}
function PersonSheet({ p, self, isOwner, iOwn, onClose }: { p: WithId<StaffUser>; self: boolean; isOwner: boolean; iOwn: boolean; onClose: () => void }) {
  const [name, setName] = useState(p.name), [role, setRole] = useState(p.role), [ask, setAsk] = useState<'off' | 'owner' | null>(null)
  const { busy, run } = useBusy()
  const update = (f: object, done: string) => void run(() => call('updateStaff', { uid: p.id, ...f }), done).then((ok) => ok && onClose())
  return <Sheet title={p.name} onClose={onClose}><p className="text-sm break-all text-muted">{p.email}</p>
    <TextField label="Name" value={name} onChange={setName} maxLength={80} />
    {self || isOwner ? <Notice>{isOwner ? 'The owner always keeps full access. Transfer ownership to change this.' : 'You cannot change your own role.'}</Notice> : <SelectField label="Role" value={role} onChange={setRole} options={roles} />}
    <Button variant="primary" big busy={busy} disabled={!name.trim() || (name === p.name && role === p.role)} onClick={() => update({ name, role }, 'Saved')}>Save</Button>
    {!self && !isOwner && (p.active ? <Button variant="danger" className="w-full" onClick={() => setAsk('off')}>Deactivate</Button> : <Button className="w-full" busy={busy} onClick={() => update({ active: true }, 'Reactivated')}>Reactivate</Button>)}
    {iOwn && !self && p.active && p.role === 'manager' && <Button variant="ghost" className="w-full" onClick={() => setAsk('owner')}>Make this person the owner</Button>}
    {ask === 'off' && <Confirm title={`Deactivate ${p.name}?`} confirm="Deactivate" busy={busy} onClose={() => setAsk(null)} onConfirm={() => update({ active: false }, 'Deactivated')}>They lose access right away. Everything they recorded is kept, and you can reactivate them later.</Confirm>}
    {ask === 'owner' && <Confirm title={`Make ${p.name} the owner?`} confirm="Transfer" busy={busy} onClose={() => setAsk(null)} onConfirm={() => void run(() => call('transferOwnership', { uid: p.id }), 'Ownership transferred').then((ok) => ok && onClose())}>Only the owner can transfer ownership, so you will not be able to undo this yourself. You stay a manager, and all records are kept.</Confirm>}
  </Sheet>
}

export function Suppliers() {
  const s = useShop()
  const navigate = useNavigate()
  const move = (i: number, d: number) => { const n = [...s.suppliers];[n[i], n[i + d]] = [n[i + d], n[i]]; const b = writeBatch(db); n.forEach((x, k) => b.update(doc(db, 'suppliers', x.id), { sortOrder: k })); save(b.commit()) }
  const add = () => { const id = newId(); save(setDoc(doc(db, 'suppliers', id), newSupplier({ name: 'New supplier', sortOrder: s.suppliers.length }))); void navigate(`/more/suppliers/${id}`) }
  return <Page title="Suppliers" back="/more" actions={<Button variant="primary" icon={Plus} onClick={add}>Add</Button>}><Status of={{ ...s, data: s.suppliers }} empty={<Empty title="No suppliers yet" />}><List>{s.suppliers.map((x, i) => <div key={x.id} className="flex items-center"><div className="min-w-0 flex-1"><Row to={`/more/suppliers/${x.id}`} title={x.name} sub={`${DAY_NAMES[x.orderDay]} by ${formatTime(x.deadline)}`} right={!x.active && <Badge>Archived</Badge>} /></div><IconButton label={`Move ${x.name} up`} icon={ArrowUp} disabled={!i} onClick={() => move(i, -1)} /><IconButton label={`Move ${x.name} down`} icon={ArrowDown} disabled={i === s.suppliers.length - 1} onClick={() => move(i, 1)} /></div>)}</List></Status></Page>
}
export function SupplierSettings() {
  const { id = '' } = useParams()
  const s = useShop()
  const x = s.suppliers.find((y) => y.id === id)
  if (!x) return <Page title="Supplier" back="/more/suppliers"><Status of={s}><Empty title="Supplier not found" /></Status></Page>
  const up = (f: Partial<Supplier>) => save(updateDoc(doc(db, 'suppliers', id), f))
  const text = (k: 'name' | 'description' | 'contactName' | 'phone' | 'email' | 'website' | 'deliverySchedule' | 'messageGreeting' | 'messageClosing' | 'instructions', label: string, multiline = false, hint?: string) => <AutoText label={label} hint={hint} multiline={multiline} value={x[k]} onSave={(v) => (k !== 'name' || v.trim()) && up({ [k]: v })} />
  const badSite = x.website && !/^https?:\/\//i.test(x.website)
  return (
    <Page title={x.name} back="/more/suppliers" sub="Changes save as you go." actions={!x.active && <Badge>Archived</Badge>}>
      <Section title="Ordering schedule"><div className="space-y-4">
        <div className="grid grid-cols-2 gap-3"><SelectField label="Order day" value={x.orderDay} onChange={(orderDay) => up({ orderDay })} options={dayOptions} /><TextField label="Deadline" type="time" value={x.deadline} onChange={(v) => v && up({ deadline: v })} /></div>
        <Toggle label="Send reminders" checked={x.remindersEnabled} onChange={(remindersEnabled) => up({ remindersEnabled })} />
        {x.remindersEnabled && <div className="space-y-2"><Label>Remind managers at</Label>{x.reminderTimes.map((t, i) => <div key={i} className="flex items-center gap-2"><input type="time" aria-label={`Reminder ${i + 1}`} value={t} onChange={(e) => e.target.value && up({ reminderTimes: x.reminderTimes.map((y, n) => (n === i ? e.target.value : y)) })} className="min-h-11 flex-1 rounded-xl border border-line bg-panel px-3" /><IconButton label="Remove this reminder" icon={X} onClick={() => up({ reminderTimes: x.reminderTimes.filter((_, n) => n !== i) })} /></div>)}<Button variant="ghost" icon={Plus} onClick={() => up({ reminderTimes: [...x.reminderTimes, '08:00'] })}>Add a reminder</Button><p className="text-sm text-muted">An overdue alert is also sent at the deadline. All reminders stop once the order is placed or skipped.</p></div>}
        <Toggle label="Needs a PO number" checked={x.poRequired} onChange={(poRequired) => up({ poRequired })} />
        {text('deliverySchedule', 'Delivery schedule')}
      </div></Section>
      <Section title="How you order"><div className="space-y-4">
        <Chips label="Ordering method" value={x.orderMethod} onChange={(orderMethod) => up({ orderMethod })} options={[{ value: 'text', label: 'Text message' }, { value: 'website', label: 'Website' }, { value: 'other', label: 'Other' }]} />
        {text('website', 'Ordering website')}{badSite && <p className="text-sm text-warn">Start the address with https:// so the button works.</p>}
        {x.orderMethod !== 'website' && <>{text('messageGreeting', 'Message greeting', true)}{text('messageClosing', 'Message closing', true)}</>}
        {text('instructions', 'Ordering notes', true, 'Never store website passwords here.')}
      </div></Section>
      <Section title="Details"><div className="space-y-4">{text('name', 'Name')}{text('description', 'What they supply')}{text('contactName', 'Contact name')}{text('phone', 'Phone number')}{text('email', 'Email')}</div></Section>
      <Button variant={x.active ? 'danger' : 'outline'} onClick={() => { up({ active: !x.active }); toast(x.active ? 'Supplier archived' : 'Supplier restored', 'ok', () => up({ active: x.active })) }}>{x.active ? 'Archive supplier' : 'Restore supplier'}</Button>
    </Page>
  )
}

export function Business() {
  const s = useShop()
  const up = (f: Partial<ShopSettings>) => save(setDoc(doc(db, 'settings/shop'), f, { merge: true }))
  const day = (d: number, f: Partial<DayHours>) => up({ hours: { ...s.shop.hours, [d]: { ...s.shop.hours[d], ...f } } })
  const ready = Object.values(s.shop.hours).every((h) => h.closed || h.close)
  const [date, setDate] = useState(''), [type, setType] = useState<'closed' | 'adjusted'>('closed'), [close, setClose] = useState(''), [note, setNote] = useState('')
  const [last, setLast] = useState('')
  const closures = closureBlocks(s.shop.closures).filter((c) => c.end >= addDays(s.today, -30))
  const end = last || date, wrong = !!date && end < date ? 'The last day is before the first day.' : !!date && daysBetween(date, end) > 180 ? 'That is more than six months. Check the dates.' : ''
  const dates = date && !wrong ? datesBetween(date, end) : []
  const orders = type === 'closed' ? s.suppliers.filter((x) => x.active).flatMap((x) => dates.filter((d) => weekday(d) === x.orderDay).map((d) => `${x.name} on ${formatDate(d)}`)) : []
  const addClosure = () => { up({ closures: Object.fromEntries(dates.map((d) => [d, { type, ...(type === 'adjusted' && { close }), note }])) }); toast(`${spanText(date, end)} added`); setDate(''); setLast(''); setNote('') }
  return (
    <Page title="Business settings" back="/more" sub="Changes save as you go.">
      <Section title="Business hours"><div className="space-y-3">
        {[1, 2, 3, 4, 5, 6, 0].map((d) => { const h = s.shop.hours[d]; return <div key={d} className="flex flex-wrap items-center gap-2"><span className="w-24">{DAY_NAMES[d]}</span>{h.closed ? <span className="flex-1 text-muted">Closed</span> : <span className="flex flex-1 items-center gap-1.5"><input type="time" aria-label={`${DAY_NAMES[d]} opens`} value={h.open} onChange={(e) => day(d, { open: e.target.value })} className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-panel px-2" /><span className="text-muted">to</span><input type="time" aria-label={`${DAY_NAMES[d]} closes`} value={h.close} onChange={(e) => day(d, { close: e.target.value })} className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-panel px-2" /></span>}<Button variant="ghost" onClick={() => day(d, { closed: !h.closed })}>{h.closed ? 'Open' : 'Closed'}</Button></div> })}
        {!s.shop.hoursConfirmed ? <Notice tone="warn" title="Missing-checklist alerts are off" action={<Button variant="primary" disabled={!ready} onClick={() => { up({ hoursConfirmed: true, alertsFrom: s.tonight }); toast('Hours confirmed. Alerts are on.') }}>These hours are right</Button>}>{ready ? 'Confirm the hours to turn them on, starting tonight.' : 'Fill in a closing time for every open day first.'}</Notice> : <Button variant="ghost" onClick={() => up({ hoursConfirmed: false })}>Turn off missing-checklist alerts</Button>}
      </div></Section>
      <Section title="Closing checklist timing"><div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Alert me if nothing is submitted" value={s.shop.closingGraceMinutes} onChange={(closingGraceMinutes) => up({ closingGraceMinutes })} options={[30, 60, 90, 120, 180, 240].map((m) => ({ value: m, label: `${m < 60 ? `${m} minutes` : `${m / 60} hour${m === 60 ? '' : 's'}`} after closing` }))} />
        <SelectField label="A new business day starts at" value={s.shop.dayRolloverHour} onChange={(dayRolloverHour) => up({ dayRolloverHour })} options={[2, 3, 4, 5].map((h) => ({ value: h, label: `${h}:00 AM` }))} hint="A checklist finished after midnight still counts for the night before." /></div></Section>
      <Section title="Days closed"><div className="space-y-4">
        {closures.map((c) => <div key={c.start} className="flex items-center gap-2"><span className="flex-1">{spanText(c.start, c.end)}{c.days > 1 && <span className="text-muted"> · {c.days} days</span>}<span className="block text-sm text-muted">{c.type === 'closed' ? 'Closed' : `Closes at ${formatTime(c.close!)}`}{c.note && ` · ${c.note}`}</span></span><IconButton label={`Remove ${spanText(c.start, c.end)}`} icon={X} onClick={() => save(updateDoc(doc(db, 'settings/shop'), Object.fromEntries(datesBetween(c.start, c.end).map((d) => [`closures.${d}`, deleteField()]))))} /></div>)}
        <Chips label="Type" value={type} onChange={setType} options={[{ value: 'closed', label: 'Closed all day' }, { value: 'adjusted', label: 'Different hours' }]} />
        <div className="grid grid-cols-2 gap-3"><TextField label="First day" type="date" value={date} onChange={setDate} /><TextField label="Last day" type="date" min={date} value={last} onChange={setLast} hint="Leave empty for one day." />{type === 'adjusted' && <TextField label="Closes at" type="time" value={close} onChange={setClose} />}</div>
        {wrong && <p role="alert" className="text-sm text-bad">{wrong}</p>}
        <TextField label="Note (optional)" value={note} onChange={setNote} maxLength={100} placeholder="Christmas break" />
        {orders.length > 0 && <Notice tone="warn" title={orders.length === 1 ? 'An order falls in this time' : `${orders.length} orders fall in this time`}>{orders.slice(0, 6).join(', ')}{orders.length > 6 && ', and more'}. Order early or skip them.</Notice>}
        <Button disabled={!dates.length || (type === 'adjusted' && !close)} onClick={addClosure}>{dates.length > 1 ? `Add ${dates.length} days` : 'Add day'}</Button>
        <p className="text-sm text-muted">No closing checklist is expected on closed days. If orders fall on them, you get a reminder on the last open day before.</p>
      </div></Section>
      <Section title="Shop details" open={false}><div className="space-y-4"><AutoText label="Shop name" multiline={false} value={s.shop.name} onSave={(name) => name.trim() && up({ name })} /><SelectField label="Time zone" value={s.shop.timezone} onChange={(timezone) => up({ timezone })} options={['America/Los_Angeles', 'America/Denver', 'America/Phoenix', 'America/Chicago', 'America/New_York', 'America/Anchorage', 'Pacific/Honolulu'].map((v) => ({ value: v, label: v.split('/')[1].replace('_', ' ') }))} /></div></Section>
    </Page>
  )
}

export function PurchasingRules() {
  const s = useShop()
  const p = s.purchasing
  const up = (f: Partial<typeof p>) => save(setDoc(doc(db, 'settings/purchasing'), f, { merge: true }))
  const [draft, setDraft] = useState<{ upTo: string; approvals: string }[] | null>(null)
  const tiers = draft ?? p.approvalTiers.map((t) => ({ upTo: t.upToCents == null ? '' : String(t.upToCents / 100), approvals: String(t.approvals) }))
  const saveTiers = () => {
    const out: ApprovalTier[] = tiers.map((t, i) => ({ upToCents: i === tiers.length - 1 ? null : (() => { const e4 = parsePrice(t.upTo); return e4 == null ? -1 : Math.round(e4 / 100) })(), approvals: Number(t.approvals) }))
    if (out.some((t, i) => t.upToCents === -1 || !Number.isInteger(t.approvals) || t.approvals < 0 || (i > 0 && t.upToCents != null && t.upToCents <= out[i - 1].upToCents!))) return toast('Each limit must be a dollar amount larger than the one above it.', 'bad')
    up({ approvalTiers: out }); setDraft(null); toast('Limits saved')
  }
  return (
    <Page title="Purchasing settings" back="/more">
      <Section title="Accounting approvals"><div className="space-y-4">
        {!p.approvalPolicyConfirmed && <Notice tone="warn" title="Not confirmed yet" action={<Button onClick={() => { up({ approvalPolicyConfirmed: true }); toast('Marked as confirmed') }}>I checked with accounting</Button>}>These limits are a starting point. Check whether the college applies them to each supplier or to the combined total.</Notice>}
        <Chips label="Limits apply to" value={p.approvalBasis} onChange={(approvalBasis) => up({ approvalBasis })} options={[{ value: 'supplier', label: 'Each supplier' }, { value: 'combined', label: 'Combined total' }]} />
        {tiers.map((t, i) => <div key={i} className="grid grid-cols-2 gap-3">{i === tiers.length - 1 ? <p className="self-end pb-3">Anything above that</p> : <TextField label="Up to ($)" inputMode="decimal" value={t.upTo} onChange={(upTo) => setDraft(tiers.map((x, n) => (n === i ? { ...x, upTo } : x)))} />}<TextField label="Approvals" inputMode="numeric" value={t.approvals} onChange={(approvals) => setDraft(tiers.map((x, n) => (n === i ? { ...x, approvals } : x)))} /></div>)}
        <div className="flex flex-wrap gap-2"><Button onClick={() => setDraft([...tiers.slice(0, -1), { upTo: '', approvals: tiers.at(-1)!.approvals }, tiers.at(-1)!])}>Add a limit</Button>{tiers.length > 2 && <Button onClick={() => setDraft([...tiers.slice(0, -2), tiers.at(-1)!])}>Remove a limit</Button>}{draft && <Button variant="primary" onClick={saveTiers}>Save limits</Button>}</div>
        <p className="text-sm text-muted">Now: {p.approvalTiers.map((t) => `${t.upToCents == null ? 'above that' : `up to ${formatCents(t.upToCents)}`}, ${t.approvals}`).join('; ')}. These are estimates; accounting decides.</p>
      </div></Section>
      <Section title="Weekly worksheet"><div className="space-y-4">
        <SelectField label="Business week starts on" value={p.weekStartsOn} onChange={(weekStartsOn) => up({ weekStartsOn })} options={dayOptions} hint="Change this only between weeks, so a week is not split across two worksheets." />
        <Toggle label="Remind managers to review it" checked={p.worksheetReminder.enabled} onChange={(enabled) => up({ worksheetReminder: { ...p.worksheetReminder, enabled } })} />
        {p.worksheetReminder.enabled && <div className="grid grid-cols-2 gap-3"><SelectField label="Day" value={p.worksheetReminder.day} onChange={(d) => up({ worksheetReminder: { ...p.worksheetReminder, day: d } })} options={dayOptions} /><TextField label="Time" type="time" value={p.worksheetReminder.time} onChange={(time) => time && up({ worksheetReminder: { ...p.worksheetReminder, time } })} /></div>}
      </div></Section>
      <Section title="Inventory freshness"><SelectField label="Treat a count as outdated after" value={p.staleAfterDays} onChange={(staleAfterDays) => up({ staleAfterDays })} options={[3, 5, 7, 10, 14, 21, 30].map((n) => ({ value: n, label: `${n} days` }))} /></Section>
    </Page>
  )
}

const BACKUP = ['users', 'invites', 'settings/shop', 'settings/purchasing', 'suppliers', 'products', 'productPurchasing', 'stockMovements', 'counts', 'lowStockReports', 'weeks', 'orders', 'deliveries', 'closingTemplates', 'closings', 'closingDays', 'instructions', 'instructionAcks', 'trainingTemplates', 'trainingRecords', 'audit', 'files']
export function DataTools() {
  const me = useMe()
  const s = useShop()
  const { busy, run } = useBusy()
  const [ask, setAsk] = useState(false), [rows, setRows] = useState<ImportRow[] | null>(null)
  const demo = s.products.filter((p) => p.demo).length
  const stampText = s.today
  const json = (_k: string, v: unknown) => (v && typeof v === 'object' && 'seconds' in v && 'nanoseconds' in v ? new Date((v as { seconds: number }).seconds * 1000).toISOString() : v)
  const backup = async () => {
    const out: Record<string, unknown> = { exportedAt: new Date().toISOString(), shop: s.shop, purchasing: s.purchasing }
    for (const c of BACKUP.filter((x) => !x.includes('/'))) out[c] = Object.fromEntries((await getDocs(collection(db, c))).docs.map((d) => [d.id, d.data()]))
    out.weekRevisions = Object.fromEntries(await Promise.all(Object.keys(out.weeks as object).map(async (w) => [w, (await getDocs(collection(db, `weeks/${w}/revisions`))).docs.map((d) => d.data())])))
    out.myTasks = (await getDocs(query(collection(db, 'tasks'), where('ownerUid', '==', me.id)))).docs.map((d) => ({ id: d.id, ...d.data() }))
    download(`swovel-hq-backup-${stampText}.json`, JSON.stringify(out, json, 2), 'application/json')
  }
  const history = async () => {
    const d = (await getDocs(collection(db, 'stockMovements'))).docs.map((x) => x.data()).sort((a, b) => b.at.toMillis() - a.at.toMillis())
    download(`inventory-history-${stampText}.csv`, toCsv([['When', 'Product', 'Supplier', 'Type', 'Before', 'After', 'Change', 'Unit', 'By', 'Note'], ...d.map((m) => [stamp(m.at, s.shop.timezone), m.productName, s.supplierName(m.supplierId), m.type, m.before, m.after, m.delta, m.unit, m.byName, m.note])]), 'text/csv')
  }
  const orders = async () => {
    const d = (await getDocs(collection(db, 'orders'))).docs.map((x) => x.data()).sort((a, b) => b.weekStart.localeCompare(a.weekStart))
    download(`orders-${stampText}.csv`, toCsv([['Week', 'Supplier', 'Status', 'PO number', 'Product', 'Quantity', 'Unit', 'Unit price', 'Received'], ...d.flatMap((o) => Object.entries(o.lines as Record<string, { name: string; qty: number; unit: string; priceE4: number | null }>).map(([id, l]) => [o.weekStart, o.supplierName, o.status, o.poNumber, l.name, l.qty, l.unit, l.priceE4 == null ? '' : (l.priceE4 / 10_000).toFixed(4), o.received[id] ?? 0]))]), 'text/csv')
  }
  const pick = async (f: File | undefined) => { if (!f) return; if (f.size > 1_000_000) return toast('That file is too large.', 'bad'); const r = readProductCsv(await f.text(), s.suppliers, s.products); if (r.problem) toast(r.problem, 'bad'); else setRows(r.rows) }
  return (
    <Page title="Import, export and sample data" back="/more">
      <Section title="Import products"><div className="space-y-3"><p className="text-sm text-muted">Use a CSV file from Excel or Google Sheets. You review every row before anything is saved, and counts are never touched.</p>
        <label className="flex min-h-12 cursor-pointer items-center justify-center rounded-xl border border-accent/50 text-accent focus-within:outline-2 focus-within:outline-accent">Choose a CSV file<input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} /></label>
        <Button className="w-full" onClick={() => download('product-template.csv', toCsv([CSV_COLUMNS]), 'text/csv')}>Download a blank template</Button></div></Section>
      <Section title="Export"><div className="grid gap-3 sm:grid-cols-2">
        <Button onClick={() => download(`products-${stampText}.csv`, productsToCsv(s.products, s.supplierName), 'text/csv')}>Products (CSV)</Button><Button busy={busy} onClick={() => void run(orders)}>Orders (CSV)</Button><Button busy={busy} onClick={() => void run(history)}>Inventory history (CSV)</Button><Button busy={busy} variant="outline" onClick={() => void run(backup, 'Backup downloaded')}>Full backup (JSON)</Button></div>
        <p className="mt-3 text-sm text-muted">The backup includes private notes and employee records. Keep it somewhere safe.</p></Section>
      <Section title="Sample data"><div className="space-y-3"><p className="text-sm text-muted">{demo ? `${demo} sample products are loaded. Anything you edited is now yours and will not be removed.` : 'Try the app with made-up products and checklists. Everything is labeled "Sample".'}</p>
        <div className="flex flex-wrap gap-3"><Button busy={busy} onClick={() => void run(() => call('loadDemo'), 'Sample data loaded')}>Load sample data</Button><Button variant="danger" onClick={() => setAsk(true)}>Remove sample data</Button></div></div></Section>
      {ask && <Confirm title="Remove all sample data?" confirm="Remove" busy={busy} onClose={() => setAsk(false)} onConfirm={() => void run(() => call('removeDemo'), 'Sample data removed').then((ok) => ok && setAsk(false))}>This permanently deletes the sample products, their count history and the sample checklists. Records you created or edited stay.</Confirm>}
      {rows && <ImportReview rows={rows} onClose={() => setRows(null)} />}
      <LinkButton to="/more" variant="ghost">Done</LinkButton>
    </Page>
  )
}
function ImportReview({ rows, onClose }: { rows: ImportRow[]; onClose: () => void }) {
  const s = useShop()
  const good = rows.filter((r) => !r.errors.length), bad = rows.length - good.length
  const apply = () => {
    let order = Math.max(0, ...s.products.map((p) => p.countOrder))
    // Batches are limited to 500 writes; each product uses two.
    for (let i = 0; i < good.length; i += 200) {
      const b = writeBatch(db)
      for (const r of good.slice(i, i + 200)) {
        const id = r.existing?.id ?? newId()
        if (r.existing) b.update(doc(db, 'products', id), { ...r.product, demo: false })
        else b.set(doc(db, 'products', id), { ...r.product, qty: null, countOrder: (order += 10), lastCountedAt: null, lastCountedByName: null, qtyChangedAt: null, lastChangeType: null, active: true, demo: false })
        b.set(doc(db, 'productPurchasing', id), { ...r.money, supplierId: r.product.supplierId, demo: false })
      }
      save(b.commit(), 'Part of the import was not saved.')
    }
    toast(`${good.length} products imported`); onClose()
  }
  return <Sheet title="Review before importing" onClose={onClose}>
    <p>{good.filter((r) => !r.existing).length} new, {good.filter((r) => r.existing).length} updated{bad > 0 && <span className="text-bad">, {bad} skipped because of problems</span>}.</p>
    <ul className="max-h-[50dvh] divide-y divide-line/70 overflow-y-auto rounded-xl border border-line">{rows.map((r) => <li key={r.line} className={cx('px-3 py-2.5', r.errors.length > 0 && 'bg-bad/5')}><span className="flex justify-between gap-2"><span>{r.product.name || `Row ${r.line}`}</span><Badge tone={r.errors.length ? 'bad' : r.existing ? 'info' : 'ok'}>{r.errors.length ? 'Skipped' : r.existing ? 'Update' : 'New'}</Badge></span>{r.errors.map((e) => <span key={e} className="block text-sm text-bad">{e}</span>)}{r.questions.map((q) => <span key={q} className="block text-sm text-warn">{q}</span>)}</li>)}</ul>
    <Button variant="primary" big disabled={!good.length} onClick={apply}>Import {good.length} products</Button>
  </Sheet>
}
