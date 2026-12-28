import { createStore } from './store'
import { isIos, isStandalone } from './push'

/** Chrome and Edge only. Not yet in TypeScript's DOM types. */
interface InstallEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
type Install = { event: InstallEvent | null; snoozed: boolean; installed: boolean }

const KEY = 'swovel-install-later', DAYS = 14
const store = createStore<Install>({ event: null, snoozed: Number(localStorage.getItem(KEY) ?? 0) > Date.now(), installed: isStandalone() })

// The browser may announce this before React starts, so it is caught as soon as this module loads.
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); store.set((s) => ({ ...s, event: e as InstallEvent })) })
window.addEventListener('appinstalled', () => store.set({ event: null, snoozed: false, installed: true }))

export function snoozeInstall() {
  localStorage.setItem(KEY, String(Date.now() + DAYS * 86_400_000))
  store.set((s) => ({ ...s, snoozed: true }))
}
/** Opens the browser's own install window. It can be used once; the browser sends a new event if it is dismissed. */
export async function install() {
  const { event } = store.get()
  if (!event) return
  store.set((s) => ({ ...s, event: null }))
  await event.prompt()
  if ((await event.userChoice).outcome === 'dismissed') snoozeInstall()
}
/** `button`: the browser can install directly. `steps`: iPhone and iPad, where only the Share menu can. */
export function useInstall() {
  const { event, snoozed, installed } = store.use()
  const way = installed ? null : event ? 'button' as const : isIos() ? 'steps' as const : null
  return { way, installed, offer: !!way && !snoozed }
}
