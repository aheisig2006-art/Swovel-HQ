import { useEffect, useState } from 'react'
import { doc, onSnapshot, waitForPendingWrites, type DocumentData, type Query } from 'firebase/firestore'
import { apiUrl, auth, db } from './firebase'
import { preview, PREVIEW_BLOCKED } from './preview'
import { createStore } from './store'

export type WithId<T> = T & { id: string }
export interface Live<T> { data: T; loading: boolean; error: string | null }

const friendly = (code: string) => (code === 'permission-denied' ? 'You do not have access to this.' : 'This could not be loaded. Check your connection and try again.')

/** Live query. `key` identifies the query; pass null to pause it. */
export function useQuery<T>(key: string | null, make: () => Query<DocumentData>): Live<WithId<T>[]> {
  const [state, setState] = useState<Live<WithId<T>[]> & { key: string | null }>({ data: [], loading: true, error: null, key })
  useEffect(() => {
    if (key == null) return
    // Metadata changes matter: "the server confirms this list is empty" arrives only as one.
    return onSnapshot(make(), { includeMetadataChanges: true },
      (s) => setState({ key, data: s.docs.map((d) => ({ id: d.id, ...(d.data({ serverTimestamps: 'estimate' }) as T) })), loading: s.metadata.fromCache && s.empty && navigator.onLine, error: null }),
      (e) => { console.error(key, e); setState({ key, data: [], loading: false, error: friendly(e.code) }) })
    // The key fully describes the query, so the factory is deliberately not a dependency.
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  if (key == null) return { data: [], loading: false, error: null }
  return state.key === key ? state : { data: [], loading: true, error: null }
}

export function useDocument<T>(path: string | null): Live<WithId<T> | null> {
  const [state, setState] = useState<Live<WithId<T> | null> & { path: string | null }>({ data: null, loading: true, error: null, path })
  useEffect(() => {
    if (path == null) return
    return onSnapshot(doc(db, path), { includeMetadataChanges: true },
      (s) => setState({ path, data: s.exists() ? { id: s.id, ...(s.data({ serverTimestamps: 'estimate' }) as T) } : null, loading: !s.exists() && s.metadata.fromCache && navigator.onLine, error: null }),
      (e) => { console.error(path, e); setState({ path, data: null, loading: false, error: friendly(e.code) }) })
  }, [path])
  if (path == null) return { data: null, loading: false, error: null }
  return state.path === path ? state : { data: null, loading: true, error: null }
}

// ---- Toasts ----
export interface Toast { id: number; text: string; tone: 'ok' | 'bad'; undo?: () => void; open?: () => void }
export const toasts = createStore<Toast[]>([])
let toastId = 0
export function toast(text: string, tone: Toast['tone'] = 'ok', undo?: () => void, open?: () => void) {
  const id = ++toastId
  toasts.set((t) => [...t.slice(-2), { id, text, tone, undo, open }])
  setTimeout(() => toasts.set((t) => t.filter((x) => x.id !== id)), tone === 'bad' ? 8000 : undo || open ? 6000 : 3000)
}

// ---- Sync status ----
export const sync = createStore({ online: navigator.onLine, pending: 0 })
window.addEventListener('online', () => sync.set((s) => ({ ...s, online: true })))
window.addEventListener('offline', () => sync.set((s) => ({ ...s, online: false })))
function pendingWhile(p: Promise<unknown>) {
  sync.set((s) => ({ ...s, pending: s.pending + 1 }))
  const done = () => sync.set((s) => ({ ...s, pending: s.pending - 1 }))
  p.then(done, done)
}
/** Edits left over from an earlier offline session still count as unsynced after a restart. */
export const watchLeftoverWrites = () => pendingWhile(waitForPendingWrites(db))

/**
 * Fire-and-track a Firestore write. The local cache updates at once; the promise only
 * settles when the server confirms, so callers must not await it.
 */
export function save(write: Promise<unknown>, failure = 'That change was not saved.') {
  pendingWhile(write)
  write.catch((e) => { console.error(e); toast(e?.code === 'permission-denied' ? `${failure} It may be locked, or your access changed.` : failure, 'bad') })
}

/** Error kinds whose message was written by us for the person to read. */
const EXPLAINED = ['FAILED_PRECONDITION', 'PERMISSION_DENIED', 'INVALID_ARGUMENT', 'NOT_FOUND', 'ALREADY_EXISTS', 'UNAUTHENTICATED']
/**
 * Calls the `api` callable function with plain fetch. Do not switch to httpsCallable: it quietly asks
 * for an old-style messaging token on every call, which cancels this device's push registration.
 * https://github.com/firebase/firebase-js-sdk/issues/10135
 */
export async function post(action: string, payload: unknown): Promise<unknown> {
  const token = await auth.currentUser?.getIdToken()
  const res = await fetch(apiUrl, { method: 'POST', signal: AbortSignal.timeout(70_000), headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify({ data: { action, payload } }) })
  const body = (await res.json()) as { result?: unknown; error?: { status?: string; message?: string } }
  if (res.ok && !body.error) return body.result
  throw Object.assign(new Error(body.error?.message), { status: body.error?.status })
}
/** Runs a privileged server action after local edits have reached the server. */
export async function call<T = Record<string, never>>(action: string, payload: unknown = {}): Promise<T> {
  if (preview.get()) throw new Error(PREVIEW_BLOCKED)
  if (!navigator.onLine) throw new Error('You are offline. This step needs a connection. Everything you entered is saved on this device.')
  await Promise.race([waitForPendingWrites(db), new Promise((_, no) => setTimeout(() => no(new Error('Still saving your changes. Check your connection and try again.')), 12_000))])
  try {
    return (await post(action, payload)) as T
  } catch (e) {
    const err = e as { status?: string; message?: string }
    console.error(action, e)
    const own = err.status && EXPLAINED.includes(err.status)
    throw new Error((own && err.message) || 'That did not go through. Please try again.')
  }
}
/** Runs an async step with a busy flag and shows any failure. Resolves true on success. */
export function useBusy() {
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>, success?: string) => {
    if (busy) return false
    setBusy(true)
    try { await fn(); if (success) toast(success); return true }
    catch (e) { toast((e as Error).message, 'bad'); return false }
    finally { setBusy(false) }
  }
  return { busy, run }
}
