import { useSyncExternalStore } from 'react'

/** Tiny observable value for app-wide UI state (toasts, sync status, open sheets). */
export function createStore<T>(value: T) {
  const listeners = new Set<() => void>()
  const get = () => value
  return {
    get,
    set(next: T | ((v: T) => T)) {
      value = typeof next === 'function' ? (next as (v: T) => T)(value) : next
      listeners.forEach((l) => l())
    },
    use: () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l) } }, get),
  }
}
