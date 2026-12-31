import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { onAuthStateChanged, signOut as fbSignOut, type User } from 'firebase/auth'
import { clearIndexedDbPersistence, collection, terminate } from 'firebase/firestore'
import { DEFAULT_PREFS, DEFAULT_PURCHASING, DEFAULT_SHOP } from '../../shared/defaults'
import { businessDate, localDate, startOfWeek } from '../../shared/dates'
import { ROLE_LABEL } from '../../shared/types'
import type { Product, ProductPurchasing, PurchasingSettings, ShopSettings, StaffUser, Supplier, UserPrefs } from '../../shared/types'
import { auth, db } from './firebase'
import { call, sync, useDocument, useQuery, watchLeftoverWrites, type WithId } from './data'
import { preview } from './preview'
import { forgetDevice } from './push'
import { dropPass, keepPass } from './email-link'

export type Access = 'loading' | 'signed-out' | 'none' | 'again' | 'inactive' | 'offline' | 'ok'
interface Session { access: Access; user: User | null; me: WithId<StaffUser> | null; retry: () => void }
const SessionContext = createContext<Session>({ access: 'loading', user: null, me: null, retry: () => {} })
export const useSession = () => useContext(SessionContext)
export const useMe = () => useContext(SessionContext).me!

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [claim, setClaim] = useState<Access | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => onAuthStateChanged(auth, (u) => { setUser(u); setClaim(null); if (u) watchLeftoverWrites(); else if (localStorage.getItem(WIPE)) void wipeOfflineCopy() }), [])
  const me = useDocument<StaffUser>(user ? `users/${user.uid}` : null)
  const as = preview.use()
  const shown = useMemo(() => (as && me.data?.active && me.data.role === 'manager' ? { ...me.data, role: as, name: `Sample ${ROLE_LABEL[as]}` } : me.data), [as, me.data])
  const missing = !!user && !me.loading && !me.data
  useEffect(() => {
    if (!missing) return
    let live = true
    setClaim(null)
    call<{ access: Access }>('claimAccess').then((r) => live && setClaim(r.access === 'ok' ? null : r.access), () => live && setClaim('offline'))
    return () => { live = false }
  }, [missing, attempt])

  const access: Access = user === undefined ? 'loading' : !user ? 'signed-out' : me.data ? (me.data.active ? 'ok' : 'inactive') : (claim ?? 'loading')
  useEffect(() => { if (access === 'ok') keepPass().catch((e) => console.warn('Install pass', e)) }, [access])
  return <SessionContext value={{ access, user: user ?? null, me: shown, retry: () => setAttempt((n) => n + 1) }}>{children}</SessionContext>
}

const WIPE = 'swovel-wipe'
/** Only after a deliberate sign-out: if a session merely expires, unsynced work must survive to sync later. */
const wipeOfflineCopy = () => clearIndexedDbPersistence(db).then(() => localStorage.removeItem(WIPE), () => undefined)
/** Signs out and wipes the offline copy, so a shared phone keeps nothing behind. */
export async function signOut() {
  dropPass()
  await forgetDevice().catch(() => undefined)
  await fbSignOut(auth)
  // Another open tab can block the wipe. The flag makes the next signed-out start try again.
  localStorage.setItem(WIPE, '1')
  await terminate(db)
  await wipeOfflineCopy()
  location.replace('/')
}
export const hasUnsynced = () => sync.get().pending > 0

/** Re-renders periodically so deadlines, "today" and overdue labels stay honest on a phone left open. */
export function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const t = setInterval(tick, everyMs)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick) }
  }, [everyMs])
  return now
}

export type FullProduct = WithId<Product> & { money: ProductPurchasing | null }
interface Shop {
  shop: ShopSettings; purchasing: PurchasingSettings; prefs: UserPrefs
  suppliers: WithId<Supplier>[]; supplierName: (id: string | null) => string
  products: FullProduct[]; loading: boolean; error: string | null
  now: number; today: string; tonight: string; weekStart: string
}
const ShopContext = createContext<Shop | null>(null)
export const useShop = () => useContext(ShopContext)!

export function ShopProvider({ children }: { children: ReactNode }) {
  const me = useMe()
  const buys = me.role === 'manager' || me.role === 'supervisor'
  const now = useNow()
  const shopDoc = useDocument<ShopSettings>('settings/shop')
  const buyDoc = useDocument<PurchasingSettings>(buys ? 'settings/purchasing' : null)
  const prefsDoc = useDocument<UserPrefs>(`userPrefs/${me.id}`)
  const sup = useQuery<Supplier>(buys ? 'suppliers' : null, () => collection(db, 'suppliers'))
  const prod = useQuery<Product>(buys ? 'products' : null, () => collection(db, 'products'))
  const money = useQuery<ProductPurchasing>(buys ? 'productPurchasing' : null, () => collection(db, 'productPurchasing'))

  const suppliers = useMemo(() => [...sup.data].sort((a, b) => a.sortOrder - b.sortOrder), [sup.data])
  const products = useMemo(() => {
    const m = new Map(money.data.map((x) => [x.id, x]))
    return prod.data.map((p) => ({ ...p, money: m.get(p.id) ?? null })).sort((a, b) => a.countOrder - b.countOrder || a.name.localeCompare(b.name))
  }, [prod.data, money.data])
  const shop = { ...DEFAULT_SHOP, ...shopDoc.data }, purchasing = { ...DEFAULT_PURCHASING, ...buyDoc.data }
  const today = localDate(now, shop.timezone)
  const value: Shop = {
    shop, purchasing, prefs: { ...DEFAULT_PREFS, ...prefsDoc.data }, suppliers, products, now, today,
    supplierName: (id) => suppliers.find((s) => s.id === id)?.name ?? 'Other',
    loading: shopDoc.loading || buyDoc.loading || sup.loading || prod.loading, error: shopDoc.error || sup.error || prod.error,
    tonight: businessDate(now, shop.timezone, shop.dayRolloverHour), weekStart: startOfWeek(today, purchasing.weekStartsOn),
  }
  return <ShopContext value={value}>{children}</ShopContext>
}
