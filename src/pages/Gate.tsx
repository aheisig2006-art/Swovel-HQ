import { useState, type ReactNode } from 'react'
import { GoogleAuthProvider, signInWithCredential, signInWithPopup, signInWithRedirect } from 'firebase/auth'
import { auth, configured, usingEmulators } from '../lib/firebase'
import { signOut, useSession } from '../lib/context'
import { Button, Loading, Notice } from '../components/ui'
import { Logo } from '../components/Logo'

const Frame = ({ children }: { children: ReactNode }) => <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-6 py-10 text-center"><div className="flex flex-col items-center gap-4"><Logo size={72} /><h1 className="text-2xl font-semibold tracking-tight">Swovel HQ</h1></div>{children}</main>

export function Gate() {
  const { access, user, retry } = useSession()
  if (!configured) return <Frame><Notice tone="warn" title="Setup needed">The Firebase settings are missing. Follow docs/SETUP.md.</Notice></Frame>
  if (access === 'loading') return <Frame><Loading label="Opening" /></Frame>
  if (access === 'signed-out') return <SignIn />
  const other = <Button onClick={() => void signOut()}>Use a different account</Button>
  if (access === 'inactive') return <Frame><Notice tone="warn" title="Your access is turned off">Ask your manager if you think this is a mistake.</Notice>{other}</Frame>
  if (access === 'offline') return <Frame><Notice tone="warn" title="We could not check your access">Check your internet connection, then try again.</Notice><Button variant="primary" onClick={retry}>Try again</Button>{other}</Frame>
  return <Frame><Notice tone="warn" title="You are not on the list yet">This app is private. Ask your manager to invite <strong className="break-all">{user?.email}</strong>, then try again.</Notice><Button variant="primary" onClick={retry}>Try again</Button>{other}</Frame>
}

function SignIn() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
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
  return (
    <Frame>
      <p className="text-muted">Sign in with the Google account your manager invited.</p>
      <Button variant="primary" big busy={busy} onClick={() => void go()}>Sign in with Google</Button>
      {error && <p role="alert" className="text-bad">{error}</p>}
      {usingEmulators && <DevSignIn />}
    </Frame>
  )
}
/** Local emulator only: fake Google accounts for development and automated tests. */
function DevSignIn() {
  const [email, setEmail] = useState('manager@example.test')
  const go = () => signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, email_verified: true, name: email.split('@')[0].replace(/^./, (c) => c.toUpperCase()) })))
  return <form className="space-y-2 rounded-2xl border border-dashed border-line p-4" onSubmit={(e) => { e.preventDefault(); void go() }}><label className="block text-sm text-muted" htmlFor="dev-email">Emulator account</label><input id="dev-email" value={email} onChange={(e) => setEmail(e.target.value)} className="min-h-11 w-full rounded-xl border border-line bg-panel px-3" /><Button type="submit" className="w-full">Emulator sign-in</Button></form>
}
