import { useEffect, useState, type ReactNode } from 'react'
import { GoogleAuthProvider, signInWithCredential, signInWithPopup, signInWithRedirect } from 'firebase/auth'
import { auth, configured, usingEmulators } from '../lib/firebase'
import { signOut, useSession } from '../lib/context'
import { openLink, sendLink, signInError, stopWaiting, useCode as redeemCode, waiting, type Waiting } from '../lib/email-link'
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
  if (sent) return <EnterCode sent={sent} onBack={() => { stopWaiting(); setSent(null) }} onSent={setSent} />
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

function EnterCode({ sent, onBack, onSent }: { sent: Waiting; onBack: () => void; onSent: (w: Waiting) => void }) {
  const [code, setCode] = useState(''), [resent, setResent] = useState(false)
  const { busy, error, run } = useStep()
  const enter = (typed: string) => {
    const digits = typed.replace(/\D/g, '').slice(0, 6)
    setCode(digits)
    if (digits.length === 6 && digits !== code) submit(digits)
  }
  const submit = (digits: string) => void run(() => redeemCode(sent, digits))
  return (
    <Frame>
      <div className="space-y-2 text-muted"><h2 className="text-lg font-semibold text-ink">Check your email</h2><p>We sent a link to <strong className="break-all text-ink">{sent.email}</strong>. Open it, then type the 6-digit code it shows you here.</p><p className="text-sm">Not there after a minute? Look in spam or junk.</p></div>
      <form className="space-y-3 text-left" onSubmit={(e) => { e.preventDefault(); submit(code) }}>
        <TextField label="6-digit code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={enter} required />
        <Button type="submit" variant="primary" big busy={busy} disabled={code.length < 6}>Sign in</Button>
        <Problem text={error} />
        {resent && !error && <p role="status" className="text-sm text-ok">New email sent. Use the newest one.</p>}
      </form>
      <div className="flex flex-col gap-1"><Button variant="ghost" disabled={busy} onClick={() => void run(async () => { setResent(false); onSent(await sendLink(sent.email)); setCode(''); setResent(true) })}>Send a new email</Button><Button variant="ghost" onClick={onBack}>Go back</Button></div>
    </Frame>
  )
}

/** Where the link in the email lands. It may be a different browser from the one that asked, so it may only show a code. */
export function EmailLinkPage({ link }: { link: { request: string; oobCode: string } }) {
  const [code, setCode] = useState(''), [error, setError] = useState('')
  useEffect(() => { openLink(link).then((c) => (c ? setCode(c) : location.replace('/')), (e) => { console.warn('Sign-in link', e); setError(signInError(e)) }) }, [link])
  if (error) return <Frame><Notice tone="warn" title="This link did not work">{error}</Notice><Button variant="primary" big onClick={() => location.replace('/')}>Open Swovel HQ</Button></Frame>
  if (!code) return <Frame><Loading label="Checking your link" /></Frame>
  return (
    <Frame>
      <div className="space-y-3"><p className="text-muted">Your sign-in code</p><p className="text-5xl font-semibold tracking-[0.15em] tabular-nums">{code}</p></div>
      <p className="text-muted">Go back to Swovel HQ where you asked for this email, and type this code. It works for 10 minutes.</p>
      <p className="text-sm text-muted">Did not ask to sign in? Close this page, and never give this code to anyone.</p>
    </Frame>
  )
}

/** Local emulator only: fake Google accounts for development and automated tests. */
function DevSignIn() {
  const [email, setEmail] = useState('manager@example.test')
  const go = () => signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, email_verified: true, name: email.split('@')[0].replace(/^./, (c) => c.toUpperCase()) })))
  return <form className="space-y-2 rounded-2xl border border-dashed border-line p-4" onSubmit={(e) => { e.preventDefault(); void go() }}><label className="block text-sm text-muted" htmlFor="dev-email">Emulator account</label><input id="dev-email" value={email} onChange={(e) => setEmail(e.target.value)} className="min-h-11 w-full rounded-xl border border-line bg-panel px-3" /><Button type="submit" className="w-full">Emulator sign-in</Button></form>
}
