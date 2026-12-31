import { useEffect, useState, type ReactNode } from 'react'
import { GoogleAuthProvider, signInWithCredential, signInWithPopup, signInWithRedirect } from 'firebase/auth'
import { auth, configured, usingEmulators } from '../lib/firebase'
import { signOut, useSession } from '../lib/context'
import { approve, carryOver, openLink, pickUp, sendLink, signInError, stopWaiting, waiting, type Arrival, type Waiting } from '../lib/email-link'
import { Button, Loading, Notice, TextField } from '../components/ui'
import { Logo } from '../components/Logo'

const Frame = ({ children }: { children: ReactNode }) => <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-6 py-10 text-center"><div className="flex flex-col items-center gap-4"><Logo size={72} /><h1 className="text-2xl font-semibold tracking-tight">Swovel HQ</h1></div>{children}</main>

export function Gate() {
  const { access, user, retry } = useSession()
  if (!configured) return <Frame><Notice tone="warn" title="Setup needed">The Firebase settings are missing. Follow docs/SETUP.md.</Notice></Frame>
  if (access === 'loading') return <Frame><Loading label="Opening" /></Frame>
  if (access === 'signed-out') return <SignIn />
  const other = <Button onClick={() => void signOut()}>Use a different account</Button>
  if (access === 'again') return <Frame><Notice title="Your invitation is ready">Sign in one more time with <strong className="break-all">{user?.email}</strong> to finish.</Notice><Button variant="primary" big onClick={() => void signOut()}>Sign in again</Button></Frame>
  if (access === 'inactive') return <Frame><Notice tone="warn" title="Your access is turned off">Ask your manager if you think this is a mistake.</Notice>{other}</Frame>
  if (access === 'offline') return <Frame><Notice tone="warn" title="We could not check your access">Check your internet connection, then try again.</Notice><Button variant="primary" onClick={retry}>Try again</Button>{other}</Frame>
  return <Frame><Notice tone="warn" title="You are not on the list yet">This app is private. Ask your manager to invite <strong className="break-all">{user?.email}</strong>, then try again.</Notice><Button variant="primary" onClick={retry}>Try again</Button>{other}</Frame>
}

function SignIn() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(waiting)
  const [carrying, setCarrying] = useState(carryOver)
  useEffect(() => { carrying?.catch((e) => { console.warn('Carrying the sign-in over', e); setCarrying(null) }) }, [carrying])
  const go = async () => {
    setBusy(true); setError('')
    const provider = new GoogleAuthProvider()
    provider.setCustomParameters({ prompt: 'select_account' })
    try { await signInWithPopup(auth, provider) }
    catch (e) {
      const code = (e as { code?: string }).code
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') return void signInWithRedirect(auth, provider)
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') setError(code === 'auth/network-request-failed' ? 'No internet connection. Try again when you are online.' : 'Sign-in did not work. Please try again.')
    } finally { setBusy(false) }
  }
  if (carrying) return <Frame><Loading label="Signing you in" /></Frame>
  if (sent) return <CheckEmail sent={sent} onBack={() => { stopWaiting(); setSent(null) }} onSent={setSent} />
  return (
    <Frame>
      <p className="text-muted">Use the email address your manager invited.</p>
      <EmailForm onSent={setSent} />
      <div className="flex items-center gap-3 text-sm text-muted" aria-hidden><span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" /></div>
      <Button big busy={busy} onClick={() => void go()}>Sign in with Google</Button>
      {error && <p role="alert" className="text-bad">{error}</p>}
      {usingEmulators && <DevSignIn />}
    </Frame>
  )
}
/** One async step with its own busy flag and message, since toasts are not on screen before sign-in. */
function useStep() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await fn() } catch (e) { console.warn('Sign-in', e); setError(signInError(e)) } finally { setBusy(false) }
  }
  return { busy, error, run }
}
const Problem = ({ text }: { text: string }) => text ? <p role="alert" className="text-bad">{text}</p> : null

function EmailForm({ onSent }: { onSent: (w: Waiting) => void }) {
  const [email, setEmail] = useState('')
  const { busy, error, run } = useStep()
  return <form className="space-y-3 text-left" onSubmit={(e) => { e.preventDefault(); void run(async () => onSent(await sendLink(email.trim()))) }}>
    <TextField label="Email" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={email} onChange={setEmail} required />
    <Button type="submit" variant="primary" big busy={busy} disabled={!email.trim()}>Email me a sign-in link</Button>
    <Problem text={error} />
  </form>
}

function CheckEmail({ sent, onBack, onSent }: { sent: Waiting; onBack: () => void; onSent: (w: Waiting) => void }) {
  const [resent, setResent] = useState(false), [failed, setFailed] = useState('')
  const { busy, error, run } = useStep()
  useEffect(() => {
    // A missed check is not worth a message: the next one follows in seconds.
    const look = () => { if (!document.hidden) pickUp(sent).catch((e) => { console.warn('Waiting for the link', e); if ((e as { code?: string }).code) setFailed(signInError(e)) }) }
    look()
    const t = setInterval(look, 3000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', look) }
  }, [sent])
  return (
    <Frame>
      <div className="space-y-2 text-muted"><h2 className="text-lg font-semibold text-ink">Check your email</h2><p>We sent a link to <strong className="break-all text-ink">{sent.email}</strong>. Tap it and you are in.</p><p className="text-sm">Not there after a minute? Look in spam or junk.</p></div>
      <Problem text={error || failed} />
      {resent && !error && !failed && <p role="status" className="text-sm text-ok">New email sent. Use the newest one.</p>}
      <div className="flex flex-col gap-1"><Button variant="ghost" busy={busy} onClick={() => void run(async () => { setResent(false); setFailed(''); onSent(await sendLink(sent.email)); setResent(true) })}>Send a new email</Button><Button variant="ghost" onClick={onBack}>Go back</Button></div>
    </Frame>
  )
}

/** Where the links in our emails land. An invitation signs in right here. A requested link may have opened outside the app that asked for it. */
export function EmailLinkPage({ link }: { link: Arrival }) {
  const [state, setState] = useState<'opening' | 'confirm' | 'approved' | { otherAccount: string; invited: string }>('opening')
  const [failed, setFailed] = useState('')
  const { busy, error, run } = useStep()
  const home = () => location.replace('/')
  useEffect(() => { openLink(link).then((r) => ('signedIn' in r ? home() : setState('confirm' in r ? 'confirm' : r)), (e) => { console.warn('Sign-in link', e); setFailed(signInError(e)) }) }, [link])
  if (failed) return <Frame><Notice tone="warn" title="This link did not work">{failed}</Notice><Button variant="primary" big onClick={home}>Open Swovel HQ</Button></Frame>
  if (state === 'opening') return <Frame><Loading label="Signing you in" /></Frame>
  if (typeof state === 'object') return <Frame><Notice tone="warn" title="Someone else is signed in here">This invitation is for <strong className="break-all">{state.invited}</strong>, but this device is signed in as <strong className="break-all">{state.otherAccount}</strong>. Open the invitation on their own phone.</Notice><Button variant="primary" big onClick={home}>Open Swovel HQ</Button></Frame>
  if (state === 'approved') return <Frame><Notice tone="ok" title="You are signed in">Go back to the Swovel HQ app. It opens by itself.</Notice></Frame>
  return (
    <Frame>
      <p className="text-muted">Sign in to the Swovel HQ app that is waiting for you?</p>
      <Button variant="primary" big busy={busy} onClick={() => 'request' in link && void run(async () => { await approve(link); setState('approved') })}>Yes, sign me in</Button>
      <Problem text={error} />
      <p className="text-sm text-muted">Only say yes if you asked for this email just now. If you did not, close this page.</p>
    </Frame>
  )
}

/** Local emulator only: fake Google accounts for development and automated tests. */
function DevSignIn() {
  const [email, setEmail] = useState('manager@example.test')
  const go = () => signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, email_verified: true, name: email.split('@')[0].replace(/^./, (c) => c.toUpperCase()) })))
  return <form className="space-y-2 rounded-2xl border border-dashed border-line p-4" onSubmit={(e) => { e.preventDefault(); void go() }}><label className="block text-sm text-muted" htmlFor="dev-email">Emulator account</label><input id="dev-email" value={email} onChange={(e) => setEmail(e.target.value)} className="min-h-11 w-full rounded-xl border border-line bg-panel px-3" /><Button type="submit" className="w-full">Emulator sign-in</Button></form>
}
