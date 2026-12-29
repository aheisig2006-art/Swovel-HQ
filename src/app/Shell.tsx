import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { collection, doc, limit, orderBy, query, serverTimestamp, where } from 'firebase/firestore'
import { updateDoc } from '../lib/write'
import { Bell, BookOpen, Boxes, ClipboardCheck, CloudOff, Ellipsis, Eye, Hash, House, Plus, RefreshCw, ShoppingCart, TriangleAlert, UserRound, X } from 'lucide-react'
import { ROLE_LABEL, type AppNotification, type Role } from '../../shared/types'
import { db } from '../lib/firebase'
import { save, sync, toast, useQuery, type Live, type WithId } from '../lib/data'
import { keepRegistered, pushState } from '../lib/push'
import { preview } from '../lib/preview'
import { useMe, useShop } from '../lib/context'
import { Wordmark } from '../components/Logo'
import { cx, type Icon } from '../components/ui'
import { openQuickTask, openReport } from './overlays'

const FILES = { to: '/files', label: 'Files', icon: BookOpen }
/** `wide` entries only fit in the sidebar. On a phone they are listed under More. */
const NAV: Record<Role, { to: string; label: string; icon: Icon; wide?: boolean }[]> = {
  manager: [{ to: '/', label: 'Home', icon: House }, { to: '/inventory', label: 'Inventory', icon: Boxes }, { to: '/orders', label: 'Orders', icon: ShoppingCart }, { to: '/operations', label: 'Operations', icon: ClipboardCheck }, FILES, { to: '/preview', label: 'Preview', icon: Eye, wide: true }, { to: '/more', label: 'More', icon: Ellipsis }],
  supervisor: [{ to: '/', label: 'Home', icon: House }, { to: '/orders/po', label: 'PO numbers', icon: Hash }, { to: '/inventory', label: 'Inventory', icon: Boxes }, { to: '/orders', label: 'Orders', icon: ShoppingCart }, FILES, { to: '/account', label: 'Account', icon: UserRound }],
  closer: [{ to: '/', label: 'Closing', icon: ClipboardCheck }, FILES],
  // Files are this role's home page, so there is nothing to switch between.
  employee: [],
}
export const useNotifications = () => {
  const me = useMe()
  // A preview must not show the manager's own alerts as if a closer would get them.
  const list = useQuery<AppNotification>(preview.use() ? null : `notifications/${me.id}`, () => query(collection(db, 'notifications'), where('uid', '==', me.id), orderBy('createdAt', 'desc'), limit(60)))
  return { ...list, data: list.data.filter((n) => !n.deletedAt) }
}

/** While the app is open, new alerts also appear on screen unless this device already shows them itself. */
function useArrivals({ data, loading }: Live<WithId<AppNotification>[]>) {
  const { prefs } = useShop()
  const navigate = useNavigate()
  const known = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (loading) return
    const fresh = known.current ? data.filter((n) => !known.current!.has(n.id) && !n.readAt && Date.now() - n.createdAt.toMillis() < 120_000) : []
    known.current = new Set([...(known.current ?? []), ...data.map((n) => n.id)])
    const n = fresh.find((x) => !prefs.pushOff.includes(x.category))
    if (n && pushState() !== 'on') toast(`${n.title}. ${n.body}`, 'ok', undefined, () => { save(updateDoc(doc(db, 'notifications', n.id), { readAt: serverTimestamp() })); void navigate(n.link) })
  }, [data.map((n) => n.id).join(), loading]) // eslint-disable-line react-hooks/exhaustive-deps
}

export function SyncBadge() {
  const s = sync.use()
  const [slow, setSlow] = useState(false)
  // Healthy saves finish in a blink; only mention the ones that are actually waiting.
  useEffect(() => { if (!s.pending) return setSlow(false); const t = setTimeout(() => setSlow(true), 1500); return () => clearTimeout(t) }, [s.pending > 0])
  const text = !s.online ? (s.pending ? 'Offline, will sync' : 'Offline') : s.pending && slow ? 'Syncing…' : null
  return <span role="status" className="text-xs">{text && <span className={cx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1', s.online ? 'border-accent/40 text-accent' : 'border-warn/50 text-warn')}>{s.online ? <RefreshCw size={13} className="animate-spin" aria-hidden /> : <CloudOff size={13} aria-hidden />}{text}</span>}</span>
}

export function Shell() {
  const me = useMe()
  const nav = NAV[me.role]
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const alerts = useNotifications()
  useArrivals(alerts)
  const unread = alerts.data.filter((n) => !n.readAt).length
  useEffect(() => { void keepRegistered().then((ok) => ok || toast('Notifications stopped working on this device. Open Account to turn them on again.', 'bad')) }, [])
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  useEffect(() => {
    const open = (e: MessageEvent) => { if (e.data?.type === 'OPEN' && typeof e.data.link === 'string' && e.data.link.startsWith('/')) void navigate(e.data.link) }
    navigator.serviceWorker?.addEventListener('message', open)
    return () => navigator.serviceWorker?.removeEventListener('message', open)
  }, [navigate])
  // The longest match wins, so "PO numbers" does not also light up "Orders".
  const active = nav.filter((n) => (n.to === '/' ? pathname === '/' : pathname.startsWith(n.to))).sort((a, b) => b.to.length - a.to.length)[0]?.to
  const side = nav.length > 0, tabs = nav.filter((n) => !n.wide)
  const as = preview.use()

  return (
    <div className={cx('min-h-dvh', side && 'md:pl-60')} style={{ '--head': `calc(${as ? '6.25rem' : '3.5rem'} + env(safe-area-inset-top))` } as CSSProperties}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-bg">Skip to content</a>
      {side && <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col gap-1 border-r border-line bg-panel p-4 md:flex">
        <div className="px-2 pt-1 pb-6"><Wordmark /></div>
        <nav aria-label="Main" className="space-y-1">{nav.map(({ to, label, icon: I }) => <NavLink key={to} to={to} aria-current={active === to ? 'page' : undefined} className={cx('flex min-h-11 items-center gap-3 rounded-xl px-3', active === to ? 'bg-accent/10 text-accent' : 'text-muted hover:text-ink')}><I size={20} aria-hidden />{label}</NavLink>)}</nav>
      </aside>}
      <header className="sticky top-0 z-20 border-b border-line/70 bg-bg pt-[env(safe-area-inset-top)]">
        {as && <div role="region" aria-label="Preview" className="flex h-11 items-center gap-1 bg-accent px-3 text-sm text-bg md:justify-center">
          <span className="mr-2 hidden sm:inline">Preview, nothing is saved:</span>
          {(['closer', 'supervisor', 'employee'] as const).map((r) => <button key={r} type="button" aria-pressed={as === r} onClick={() => { preview.set(r); void navigate('/') }} className={cx('min-h-9 rounded-full px-2 sm:px-3', as === r ? 'bg-bg font-medium text-ink' : 'underline')}>{ROLE_LABEL[r]}</button>)}
          <button type="button" className="ml-auto min-h-11 px-2 font-semibold underline md:ml-4" onClick={() => { preview.set(null); void navigate('/preview') }} aria-label="Exit preview"><span className="hidden sm:inline">Exit preview</span><X size={20} className="sm:hidden" aria-hidden /></button></div>}
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-2 px-4">
          <span className={cx(side && 'md:hidden')}><Wordmark size={26} /></span>
          <span className="flex-1" />
          <SyncBadge />
          {(me.role === 'manager' || me.role === 'supervisor') && <button type="button" aria-label="Report low stock" title="Report low stock" onClick={openReport} className="inline-flex size-11 items-center justify-center rounded-xl text-muted hover:text-ink"><TriangleAlert size={20} aria-hidden /></button>}
          {me.role !== 'employee' && <NavLink to="/notifications" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className="relative inline-flex size-11 items-center justify-center rounded-xl text-muted hover:text-ink">
            <Bell size={20} aria-hidden />{unread > 0 && <span className="absolute top-1.5 right-1.5 min-w-4.5 rounded-full bg-accent px-1 text-center text-[11px] leading-4.5 font-semibold text-bg">{unread > 9 ? '9+' : unread}</span>}
          </NavLink>}
          {(me.role === 'closer' || me.role === 'employee') && <NavLink to="/account" aria-label="Account" className="inline-flex size-11 items-center justify-center rounded-xl text-muted hover:text-ink"><UserRound size={20} aria-hidden /></NavLink>}
        </div>
      </header>
      <main id="main" className={cx('px-4 pt-5', side ? 'pb-40 md:pb-24' : 'pb-12')}><Outlet /></main>
      {me.role === 'manager' && <button type="button" onClick={() => openQuickTask()} aria-label="Add a task" className="fixed right-4 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30 flex size-14 items-center justify-center rounded-full bg-accent text-bg shadow-lift md:right-8 md:bottom-8"><Plus size={26} aria-hidden /></button>}
      {side && <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 grid auto-cols-fr grid-flow-col border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] md:hidden">
        {tabs.map(({ to, label, icon: I }) => <NavLink key={to} to={to} aria-current={active === to ? 'page' : undefined} className={cx('flex min-h-16 flex-col items-center justify-center gap-1', tabs.length > 5 ? 'text-[11px]' : 'text-xs', active === to ? 'text-accent' : 'text-muted')}><I size={22} aria-hidden />{label}</NavLink>)}
      </nav>}
    </div>
  )
}
