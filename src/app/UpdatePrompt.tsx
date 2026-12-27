import { useEffect, useState } from 'react'
import { Button } from '../components/ui'

/** Offers a new version instead of swapping code under someone mid-checklist. */
export function UpdatePrompt() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null)
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    let timer: ReturnType<typeof setInterval>
    void navigator.serviceWorker.register('/sw.js').then((reg) => {
      const check = () => { if (reg.waiting && navigator.serviceWorker.controller) setWaiting(reg.waiting) }
      check()
      reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', check))
      timer = setInterval(() => void reg.update().catch(() => undefined), 60 * 60_000)
    })
    return () => clearInterval(timer)
  }, [])
  if (!waiting) return null
  const update = () => { navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true }); waiting.postMessage({ type: 'SKIP_WAITING' }) }
  return <div className="fixed inset-x-4 top-[calc(4rem+env(safe-area-inset-top))] z-40 mx-auto flex max-w-md items-center gap-3 rounded-xl border border-accent/40 bg-panel p-3 shadow-lift"><span className="flex-1 text-sm">A new version is ready.</span><Button variant="ghost" onClick={() => setWaiting(null)}>Later</Button><Button variant="primary" onClick={update}>Update</Button></div>
}
