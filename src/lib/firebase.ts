import { initializeApp } from 'firebase/app'
import { connectAuthEmulator, getAuth } from 'firebase/auth'
import { connectFirestoreEmulator, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore'

const env = import.meta.env
export const usingEmulators = env.VITE_USE_EMULATORS === 'true'
export const configured = !!env.VITE_FIREBASE_API_KEY

export const app = initializeApp({
  apiKey: env.VITE_FIREBASE_API_KEY || 'missing', authDomain: env.VITE_FIREBASE_AUTH_DOMAIN, projectId: env.VITE_FIREBASE_PROJECT_ID || 'missing',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET, messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID, appId: env.VITE_FIREBASE_APP_ID,
})
export const auth = getAuth(app)
/** Reads work and edits queue while offline. Changes sync when the connection returns, even after a restart. */
export const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) })
const region = env.VITE_FUNCTIONS_REGION || 'us-west1', project = env.VITE_FIREBASE_PROJECT_ID || 'missing'
export const apiUrl = usingEmulators ? `http://127.0.0.1:5001/${project}/${region}/api` : `https://${region}-${project}.cloudfunctions.net/api`

if (usingEmulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(db, '127.0.0.1', 8080)
}
