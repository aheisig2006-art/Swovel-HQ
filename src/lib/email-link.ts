import { checkActionCode, isSignInWithEmailLink, sendSignInLinkToEmail, signInWithEmailLink } from 'firebase/auth'
import { auth } from './firebase'
import { post } from './data'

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

const params = new URLSearchParams(location.search)
/** Set when this page was opened from the link in a sign-in email. */
export const arrival = isSignInWithEmailLink(auth, location.href) ? { request: params.get('signin') ?? '', oobCode: params.get('oobCode') ?? '' } : null

export async function sendLink(email: string): Promise<Waiting> {
  const request = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
  await sendSignInLinkToEmail(auth, email, { url: `${location.origin}/?signin=${request}`, handleCodeInApp: true })
  const w = { email, request, at: Date.now() }
  localStorage.setItem(KEY, JSON.stringify(w))
  return w
}
async function redeem(email: string, oobCode: string) {
  await signInWithEmailLink(auth, email, `${location.origin}/?${new URLSearchParams({ apiKey: auth.app.options.apiKey!, mode: 'signIn', oobCode })}`)
  stopWaiting()
}
/** In the app: trades the typed code for the link the person opened elsewhere. */
export async function useCode(w: Waiting, code: string) {
  const { oobCode } = (await post('takeSignIn', { request: w.request, code })) as { oobCode: string }
  await redeem(w.email, oobCode)
}
/** In the browser the link opened in: signs in if this browser asked for it, otherwise returns the code to show. */
export const openLink = (a: NonNullable<typeof arrival>) => (opening ??= open(a))
let opening: Promise<string | null> | undefined // A link works once, so never redeem it twice.
async function open(a: NonNullable<typeof arrival>): Promise<string | null> {
  const w = waiting()
  if (w && w.request === a.request) { await redeem(w.email, a.oobCode); return null }
  await checkActionCode(auth, a.oobCode)
  return ((await post('holdSignIn', a)) as { code: string }).code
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
