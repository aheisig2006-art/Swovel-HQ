import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui'

/** Offers a new version instead of swapping code under someone mid-checklist. */
export function UpdatePrompt() {
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false)
  const reg = useRef<ServiceWorkerRegistration | null>(null)
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    const sw = navigator.serviceWorker, stop = new AbortController(), { signal } = stop
    let controlled = !!sw.controller
    // Another window (say, a Chrome tab beside the installed app) can switch this one to the new version.
    // This page still runs the old code then, so keep offering. The first install also lands here: not an update.
    sw.addEventListener('controllerchange', () => { if (controlled) setReady(true); controlled = true }, { signal })
    const refresh = () => { if (document.visibilityState === 'visible') void reg.current?.update().catch(() => undefined) }
    void sw.register('/sw.js').then((r) => {
      if (signal.aborted) return
      reg.current = r
      const check = () => { if (r.waiting && sw.controller) setReady(true) }
      const watch = () => r.installing?.addEventListener('statechange', check, { signal })
      check()
      watch() // The download may have started before this ran.
      r.addEventListener('updatefound', watch, { signal })
    }).catch(() => undefined)
    // Phones pause timers in the background, so also look when the app is opened again.
    document.addEventListener('visibilitychange', refresh, { signal })
    const timer = setInterval(refresh, 60 * 60_000)
    return () => { stop.abort(); clearInterval(timer) }
  }, [])
  if (!ready) return null
  const update = () => {
    setBusy(true)
    // Ask for the waiting worker now: the one that raised this offer may have been replaced or already be in charge.
    const waiting = reg.current?.waiting
    if (!waiting) return location.reload()
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
    waiting.postMessage({ type: 'SKIP_WAITING' })
    setTimeout(() => location.reload(), 5000) // Never leave the button doing nothing.
  }
  return <div className="fixed inset-x-4 top-[calc(4rem+env(safe-area-inset-top))] z-40 mx-auto flex max-w-md items-center gap-3 rounded-xl border border-accent/40 bg-panel p-3 shadow-lift"><span className="flex-1 text-sm">A new version is ready.</span><Button variant="ghost" disabled={busy} onClick={() => setReady(false)}>Later</Button><Button variant="primary" busy={busy} onClick={update}>Update</Button></div>
}
