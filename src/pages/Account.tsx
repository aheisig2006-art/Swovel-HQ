import { useState } from 'react'
import { Link } from 'react-router'
import { Trash2 } from 'lucide-react'
import { doc, serverTimestamp } from 'firebase/firestore'
import { setDoc, updateDoc, writeBatch } from '../lib/write'
import { NOTIFICATION_CATEGORIES, ROLE_LABEL, type NotificationCategory, type Role, type UserPrefs } from '../../shared/types'
import { db } from '../lib/firebase'
import { call, save, toast, useBusy } from '../lib/data'
import { hasUnsynced, signOut, useMe, useShop } from '../lib/context'
import { ago } from '../lib/format'
import { preview, PREVIEW_BLOCKED } from '../lib/preview'
import { install, useInstall } from '../lib/install'
import { enablePush, forgetDevice, isIos, pushState, registerDevice, type PushState } from '../lib/push'
import { useNotifications } from '../app/Shell'
import { Badge, Button, Confirm, cx, Empty, IconButton, LinkButton, Notice, Page, Section, Status, Toggle } from '../components/ui'

export function Notifications() {
  const s = useShop()
  const list = useNotifications()
  const read = (id: string) => save(updateDoc(doc(db, 'notifications', id), { readAt: serverTimestamp() }))
  const unread = list.data.filter((n) => !n.readAt)
  const all = () => { const b = writeBatch(db); unread.forEach((n) => b.update(doc(db, 'notifications', n.id), { readAt: serverTimestamp() })); save(b.commit()) }
  const setDeleted = (ids: string[], gone: boolean) => { const b = writeBatch(db); ids.forEach((id) => b.update(doc(db, 'notifications', id), { deletedAt: gone ? serverTimestamp() : null })); save(b.commit()) }
  const remove = (ids: string[]) => { setDeleted(ids, true); toast(ids.length === 1 ? 'Notification deleted' : 'Notifications deleted', 'ok', () => setDeleted(ids, false)) }
  return (
    <Page title="Notifications" back="/">
      {list.data.length > 0 && <div className="flex justify-end gap-2">{unread.length > 0 && <Button variant="ghost" onClick={all}>Mark all read</Button>}<Button variant="ghost" onClick={() => remove(list.data.map((n) => n.id))}>Delete all</Button></div>}
      <Status of={list} empty={<Empty title="You are all caught up" />}>
        <ul className="divide-y divide-line/70 overflow-hidden rounded-2xl border border-line bg-card">{list.data.map((n) => <li key={n.id} className="flex items-center pr-1"><Link to={n.link} onClick={() => !n.readAt && read(n.id)} className="flex min-w-0 flex-1 items-start gap-3 py-3 pl-4 hover:bg-white/[0.03]"><span className={cx('mt-2 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-accent')}>{!n.readAt && <span className="sr-only">Unread</span>}</span><span className="min-w-0 flex-1"><span className={cx('block break-words', !n.readAt && 'font-medium')}>{n.title}</span><span className="block text-sm break-words text-muted">{n.body}</span><span className="mt-0.5 block text-xs text-muted">{ago(n.createdAt, s.now, s.shop.timezone)}</span></span></Link><IconButton label={`Delete ${n.title}`} icon={Trash2} onClick={() => remove([n.id])} /></li>)}</ul>
      </Status>
      <LinkButton to="/account">Notification settings</LinkButton>
    </Page>
  )
}

const PUSH_TEXT: Record<PushState, { title: string; body: string; tone: 'ok' | 'warn' | 'info' }> = {
  on: { title: 'On for this device', body: 'Alerts appear on this device whether the app is open or closed.', tone: 'ok' },
  off: { title: 'Off for this device', body: 'Turn them on to get reminders when the app is closed.', tone: 'info' },
  blocked: { title: 'Blocked in your browser', body: 'Open your browser or phone settings, find Swovel HQ, and allow notifications. Then come back here.', tone: 'warn' },
  'install-first': { title: 'Add the app to your Home Screen first', body: 'On iPhone and iPad, notifications only work after you tap Share, then Add to Home Screen, and open Swovel HQ from there.', tone: 'warn' },
  'not-configured': { title: 'Not set up yet', body: 'Push notifications still need to be switched on in Firebase. Everything shows up in the app in the meantime.', tone: 'warn' },
  unsupported: { title: 'Not available in this browser', body: 'Everything still shows up under the bell in the app.', tone: 'warn' },
}
const FOR: Record<Role, NotificationCategory[]> = {
  manager: ['ordering', 'overdue', 'po', 'worksheet', 'lowstock', 'closing_start', 'closing', 'closer_message', 'missed_closing', 'task', 'training'], supervisor: ['po'], closer: ['instruction'], employee: [],
}
export function Account() {
  const me = useMe()
  const { prefs } = useShop()
  const [push, setPush] = useState(pushState), [leaving, setLeaving] = useState(false)
  const { busy, run: runLive } = useBusy()
  // These act on the manager's own device and sign-in, not through the guarded write functions.
  const run = (fn: () => Promise<unknown>, done?: string) => runLive(async () => { if (preview.get()) throw new Error(PREVIEW_BLOCKED); await fn() }, done)
  const { way, installed } = useInstall()
  const up = (f: Partial<UserPrefs>) => save(setDoc(doc(db, 'userPrefs', me.id), f, { merge: true }))
  const test = async () => {
    const send = async () => (await call<{ push: string }>('sendTestNotification')).push
    let result = await send()
    // Google had dropped this device. Sign it up again and give it one more try.
    if (result !== 'sent' && pushState() === 'on') { await registerDevice(true); result = await send() }
    setPush(pushState())
    if (result === 'sent') toast(pushState() === 'on' ? 'Sent. It should pop up on this device in a few seconds.' : 'Sent to your other device. Notifications are off on this one.')
    else throw new Error(result === 'none' ? 'It only reached the bell. No device has notifications turned on yet.' : 'It only reached the bell. The pop-up could not be delivered, so tell Claude this message appeared.')
  }
  const t = PUSH_TEXT[push]
  return (
    <Page title="Account" back={me.role === 'manager' ? '/more' : '/'}>
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-card p-4"><div className="min-w-0 flex-1"><p className="font-medium">{me.name}</p><p className="text-sm break-all text-muted">{me.email}</p></div><Badge tone="info">{ROLE_LABEL[me.role]}</Badge></div>
      {FOR[me.role].length > 0 && <Section title="Notifications"><div className="space-y-4">
        <Notice tone={t.tone} title={t.title} action={<>{push === 'off' && <Button variant="primary" busy={busy} onClick={() => void run(async () => setPush(await enablePush()))}>Turn on</Button>}{me.role === 'manager' && <Button busy={busy} onClick={() => void run(test)}>Send a test</Button>}{push === 'on' && <Button variant="ghost" onClick={() => void run(async () => { await forgetDevice(); setPush(pushState()) })}>Turn off here</Button>}</>}>{t.body}</Notice>
        <div className="divide-y divide-line/70">{FOR[me.role].map((c) => <Toggle key={c} label={NOTIFICATION_CATEGORIES[c]} checked={!prefs.pushOff.includes(c)} onChange={(on) => up({ pushOff: on ? prefs.pushOff.filter((x) => x !== c) : [...prefs.pushOff, c] })} />)}
          <Toggle label="Show details on the lock screen" sub="Off keeps names and notes private. You only see what kind of alert it is." checked={prefs.showDetails} onChange={(showDetails) => up({ showDetails })} /></div>
        <p className="text-sm text-muted">These switches control alerts on your devices. Everything still appears under the bell.</p>
      </div></Section>}
      {!installed && <Section title="Install the app">{way === 'button' ? <><p className="mb-3 text-muted">Get its own icon and window, like any other app.</p><Button variant="primary" onClick={() => void install()}>Install Swovel HQ</Button></>
        : <ol className="list-decimal space-y-1.5 pl-5">{isIos() ? <><li>Tap Share in your browser.</li><li>Tap Add to Home Screen.</li></> : <><li>Open your browser menu.</li><li>Choose Install, or Add to Home screen. If you do not see it, the app may already be installed, or this browser cannot install apps. Chrome and Edge can.</li></>}<li>Open Swovel HQ from its new icon.</li></ol>}</Section>}
      {me.role === 'manager' && <LinkButton to="/connect-claude" className="w-full">Claude connection</LinkButton>}
      <Button variant="danger" className="w-full" busy={busy} onClick={() => (hasUnsynced() ? setLeaving(true) : void run(signOut))}>Sign out</Button>
      {leaving && <Confirm title="Some changes have not synced" confirm="Sign out anyway" busy={busy} onClose={() => setLeaving(false)} onConfirm={() => void run(signOut)}>Signing out now will lose them. Connect to the internet and wait a moment first.</Confirm>}
    </Page>
  )
}
