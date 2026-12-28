import { Share } from 'lucide-react'
import { install, snoozeInstall, useInstall } from '../lib/install'
import { Button } from '../components/ui'
import { Logo } from '../components/Logo'

/** Offers to install the app. Not a blocking dialog, so it never stops someone mid-checklist. */
export function InstallPrompt() {
  const { way, offer } = useInstall()
  if (!offer) return null
  return (
    <section aria-label="Install Swovel HQ" className="fixed inset-x-4 top-[calc(4rem+env(safe-area-inset-top))] z-30 mx-auto max-w-md rounded-2xl md:top-auto md:right-28 md:bottom-8 md:left-auto md:w-96 border border-accent/40 bg-panel p-4 text-left shadow-lift">
      <div className="flex items-start gap-3">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-line bg-bg"><Logo size={30} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">Install Swovel HQ</h2>
          {way === 'button' ? <p className="mt-0.5 text-sm text-muted">Get its own icon and window, like any other app.</p>
            : <p className="mt-0.5 text-sm text-muted">Tap Share <Share size={15} className="inline align-[-2px] text-accent" aria-hidden />, then <strong className="font-medium text-ink">Add to Home Screen</strong>. Notifications on iPhone need this.</p>}
        </div>
      </div>
      <div className="mt-3 flex gap-3">
        <Button className="flex-1" onClick={snoozeInstall}>Not now</Button>
        {way === 'button' && <Button variant="primary" className="flex-1" onClick={() => void install()}>Install</Button>}
      </div>
    </section>
  )
}
