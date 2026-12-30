import { checkActionCode, isSignInWithEmailLink, sendSignInLinkToEmail, signInWithEmailLink } from 'firebase/auth'
import { auth } from './firebase'
import { post } from './data'
import { isIos, isStandalone } from './push'

/** The email sign-in this device is waiting on. Kept in storage because phones often reload an app while the person is reading their mail. */
export interface Waiting { email: string; request: string; at: number }
const KEY = 'swovel-email-sign-in', KEEP_MS = 60 * 60_000
export function waiting(): Waiting | null {
  try {
    const w = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Waiting | null
    return w && Date.now() - w.at < KEEP_MS ? w : null
  } catch { return null }
}
export const stopWaiting = () => localStorage.removeItem(KEY)

export type Arrival = { invite: string } | { request: string; oobCode: string }
const params = new URLSearchParams(location.search)
/** Set when this page was opened from one of our emails. An invitation outlives the Firebase link around it, so it is looked for first. */
export const arrival: Arrival | null = params.get('invite') ? { invite: params.get('invite')! }
  : isSignInWithEmailLink(auth, location.href) ? { request: params.get('signin') ?? '', oobCode: params.get('oobCode') ?? '' } : null

const send = (email: string, query: Record<string, string>) => sendSignInLinkToEmail(auth, email, { url: `${location.origin}/?${new URLSearchParams(query)}`, handleCodeInApp: true })
/** Sent from the manager's app. The link in it signs the person straight in. */
export const emailInvite = (email: string, token: string) => send(email, { invite: token }).catch((e) => { console.error(e); throw new Error(`The invitation is saved, but the email did not go out. ${signInError(e)}`) })
export async function sendLink(email: string): Promise<Waiting> {
  const request = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
  await send(email, { signin: request })
  const w = { email, request, at: Date.now() }
  localStorage.setItem(KEY, JSON.stringify(w))
  return w
}
async function redeem(email: string, oobCode: string) {
  await signInWithEmailLink(auth, email, `${location.origin}/?${new URLSearchParams({ apiKey: auth.app.options.apiKey!, mode: 'signIn', oobCode })}`)
  stopWaiting()
}

let tried = ''
/** In the waiting app: signs in once the person has confirmed in the browser their email opened. */
export async function pickUp(w: Waiting) {
  const { oobCode } = (await post('checkSignIn', { request: w.request })) as { oobCode: string | null }
  if (!oobCode || oobCode === tried) return
  tried = oobCode // A link works once, so never redeem it twice.
  await redeem(w.email, oobCode)
}

type Opened = { signedIn: true } | { confirm: true } | { otherAccount: string; invited: string }
let opening: Promise<Opened> | undefined
export const openLink = (a: Arrival) => (opening ??= open(a))
async function open(a: Arrival): Promise<Opened> {
  if ('invite' in a) {
    const { email, oobCode } = (await post('usePass', { token: a.invite })) as { email: string; oobCode: string }
    await auth.authStateReady()
    const current = auth.currentUser?.email
    if (current && current.toLowerCase() !== email) return { otherAccount: current, invited: email }
    await redeem(email, oobCode)
    return { signedIn: true }
  }
  const w = waiting()
  if (w && w.request === a.request) { await redeem(w.email, a.oobCode); return { signedIn: true } }
  await checkActionCode(auth, a.oobCode)
  return { confirm: true }
}
export const approve = (a: { request: string; oobCode: string }) => post('approveSignIn', a)

/**
 * Since iOS 17.2 an iPhone copies this site's cookies, and nothing else, into the app when someone taps Add to
 * Home Screen. A one-use pass kept in a cookie lets that app sign itself in on its first start.
 */
const COOKIE = 'swovel_pass'
const readCookie = () => document.cookie.split('; ').find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)
const writeCookie = (value: string, seconds: number) => { document.cookie = `${COOKIE}=${value}; path=/; max-age=${seconds}; SameSite=Strict${location.protocol === 'https:' ? '; Secure' : ''}` }
export const dropPass = () => writeCookie('', 0)
export async function keepPass() {
  if (!isIos() || isStandalone() || readCookie()) return
  const { token } = (await post('installPass', {})) as { token: string }
  writeCookie(token, 29 * 86_400)
}
let carrying: Promise<void> | undefined
/** In a freshly installed iPhone app: a promise that signs in with the copied pass, or null if there is none. */
export function carryOver(): Promise<void> | null {
  if (carrying) return carrying
  const token = isStandalone() ? readCookie() : undefined
  if (!token) return null
  return (carrying = (async () => {
    const { email, oobCode } = (await post('usePass', { token }).catch((e) => { if (e.status) dropPass(); throw e })) as { email: string; oobCode: string }
    dropPass()
    await redeem(email, oobCode)
  })())
}

export function signInError(e: unknown): string {
  const { code, status, message } = e as { code?: string; status?: string; message?: string }
  if (status && ['FAILED_PRECONDITION', 'INVALID_ARGUMENT'].includes(status) && message) return message
  if (code === 'auth/network-request-failed' || !navigator.onLine) return 'No internet connection. Try again when you are online.'
  if (code === 'auth/invalid-email' || code === 'auth/missing-email') return 'That email address does not look right. Check the spelling.'
  if (code === 'auth/invalid-action-code' || code === 'auth/expired-action-code') return 'This link was already used or has expired. Ask for a new email.'
  if (code === 'auth/too-many-requests' || code === 'auth/quota-exceeded') return 'Too many emails were requested. Wait a while, then try again.'
  return 'Sign-in did not work. Please try again.'
}
