import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore'
import { app, auth, db } from './firebase'

export type PushState = 'unsupported' | 'install-first' | 'not-configured' | 'blocked' | 'off' | 'on'
const KEY = 'swovel-device'
const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY

export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || !!(navigator as { standalone?: boolean }).standalone
export const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1)

export function pushState(): PushState {
  // iPhones only offer web push to apps added to the Home Screen.
  if (isIos() && !isStandalone()) return 'install-first'
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported'
  if (!vapidKey) return 'not-configured'
  if (Notification.permission === 'denied') return 'blocked'
  return Notification.permission === 'granted' && localStorage.getItem(KEY) ? 'on' : 'off'
}

/** Registers this device. Must be called from a tap, or browsers refuse the permission prompt. */
export async function enablePush(): Promise<PushState> {
  if ((await Notification.requestPermission()) !== 'granted') return pushState()
  await registerDevice()
  return pushState()
}
export async function registerDevice() {
  const { getMessaging, isSupported, onRegistered, register } = await import('firebase/messaging')
  if (!(await isSupported())) return
  const messaging = getMessaging(app)
  const serviceWorkerRegistration = await navigator.serviceWorker.ready
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('This device could not be registered for notifications. Try again in a minute.')), 20_000)
    onRegistered(messaging, (fid) => {
      const uid = auth.currentUser?.uid
      if (!uid) return
      setDoc(doc(db, `users/${uid}/devices/${fid}`), { label: navigator.userAgent.slice(0, 200), updatedAt: serverTimestamp() })
        .then(() => { localStorage.setItem(KEY, fid); clearTimeout(timer); resolve() }, reject)
    })
    register(messaging, { vapidKey, serviceWorkerRegistration }).catch(reject)
  })
}
export async function forgetDevice() {
  const fid = localStorage.getItem(KEY), uid = auth.currentUser?.uid
  localStorage.removeItem(KEY)
  if (fid && uid && navigator.onLine) await deleteDoc(doc(db, `users/${uid}/devices/${fid}`))
}
